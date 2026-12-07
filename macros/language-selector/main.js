//Entry point: a panel with the languages of the device, and the revert to the default language
import { config } from './config.js';
import { createStorage } from '../shared/storage.js';
import { createI18n } from '../shared/i18n.js';
import { createLogger } from '../shared/log.js';
import { createPanelKit, listPanelIds, removePanel } from '../shared/panel.js';
import { createWidgets } from '../shared/widgets.js';
import { createCapabilities } from '../shared/capabilities.js';
import { isPlainObject, createTransitionQueue } from '../shared/xapi.js';
import { texts } from './texts.js';
import { macroName, STORAGE_MACRO, STORAGE_TEMPLATE, PREFIX, PANEL_ID, LOCATIONS, ICON_REGEX, MAX_REVERT_MINUTES, TRANSITION_TIMEOUT_MS } from './constants.js';
import { resolveLanguages, literalSpace, readLanguage, setLanguage } from './languages.js';
import { createSelector } from './selector.js';
import { resolveDefault, storeDefault, createRevert } from './revert.js';

const log = createLogger(macroName);

//A wrong value in the configuration falls back to the default instead of breaking the panel
function checkConfig() {
  if (!LOCATIONS.includes(config.location)) {
    log.warn({ 'Message': `location "${config.location}" is not valid, 'HomeScreen' is used`, 'Associated_Function': 'checkConfig()' });
    config.location = 'HomeScreen';
  }
  if (typeof config.icon !== 'string' || !ICON_REGEX.test(config.icon)) {
    log.warn({ 'Message': `icon "${config.icon}" is not valid, 'Language' is used`, 'Associated_Function': 'checkConfig()' });
    config.icon = 'Language';
  }
  config.closeAfterSelect = config.closeAfterSelect === true;
  config.confirm = config.confirm === true;
  const revert = isPlainObject(config.revert) ? config.revert : {};
  if (!isPlainObject(config.revert)) {
    log.warn({ 'Message': 'revert must be an object, reverting is switched off', 'Associated_Function': 'checkConfig()' });
  }
  config.revert = {
    onStandby: revert.onStandby === true,
    onHalfwake: revert.onHalfwake === true,
    onCallEnd: revert.onCallEnd === true,
    afterMinutes: Number(revert.afterMinutes) > 0 ? Number(revert.afterMinutes) : 0
  };
  if (config.revert.afterMinutes > MAX_REVERT_MINUTES) {
    log.warn({ 'Message': `revert.afterMinutes is limited to ${MAX_REVERT_MINUTES}`, 'Associated_Function': 'checkConfig()' });
    config.revert.afterMinutes = MAX_REVERT_MINUTES;
  }
}

async function init() {
  checkConfig();
  const storage = createStorage({ storageMacro: STORAGE_MACRO, template: STORAGE_TEMPLATE, localScript: macroName, logValues: false });
  try {
    await storage.memoryInit();
  } catch (e) {
    log.error({ 'Error': e, 'Message': `${STORAGE_MACRO} is not available, the panel is saved on every start and no default language is kept`, 'Associated_Function': 'init()' });
  }
  const i18n = createI18n({ texts, overrides: config.texts, language: config.language });
  await i18n.init();
  const widgets = createWidgets({ log });
  widgets.start();
  const kit = createPanelKit(PREFIX);

  const space = literalSpace(await createCapabilities().valueSpace('UserInterface Language'));
  const languages = resolveLanguages(config.languages, space, log);
  if (languages.length === 0) {
    log.error({ 'Message': 'No language is left in "languages", so no panel is installed', 'Associated_Function': 'init()' });
    //A panel saved by an earlier start would offer languages the configuration no longer allows
    if ((await listPanelIds()).includes(PANEL_ID)) {
      await removePanel(PANEL_ID);
    }
    return;
  }

  //A selection, a revert and the re-install of the panel run one at a time
  const queue = createTransitionQueue({ timeoutMs: TRANSITION_TIMEOUT_MS, logDetails: { 'Macro': macroName, 'Associated_Function': 'queueTransition()' } });
  //let: a listener may read it before it is assigned (a const would throw)
  let revert = undefined;
  //Set while the default language waits for the first language event ('store': keep it, 'run': use it for this run only)
  let capture;

  function adopt(language) {
    if (!capture || !revert || typeof language !== 'string' || language === '') {
      return;
    }
    const how = capture;
    capture = undefined;
    revert.setDefault(language);
    log.info({ 'Message': `The default language is "${language}" (first language event)` });
    if (how === 'store') {
      storeDefault({ language, storage, log });
    }
  }

  const selector = createSelector({
    widgets, kit, storage, i18n, languages, queue, log,
    onSelected: (language) => revert && revert.noteSelection(language),
    onLanguage: adopt
  });
  await selector.start();
  const resolved = await resolveDefault({ current: selector.getCurrent(), space, storage, log });
  //The language of the device now (a revert must not rely on an event that may still be on its way)
  const getCurrent = async () => (await readLanguage()) ?? selector.getCurrent();
  revert = createRevert({ defaultLanguage: resolved.language, getCurrent, setLanguage, queue, storage, onTrigger: selector.cancelPending, log });
  capture = resolved.capture;
  adopt(selector.getCurrent());
  await revert.start();
  await selector.install();
}

init().catch((e) => log.error({ 'Error': e, 'Message': 'Language_Selector stopped working (fail-safe), the language of the device is unchanged', 'Associated_Function': 'init()' }));
