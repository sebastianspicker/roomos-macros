//Entry point: a help button with one page per topic (built in for the installed macros, plus the topics of the administrator)
import { config } from './config.js';
import { createStorage } from '../shared/storage.js';
import { createI18n } from '../shared/i18n.js';
import { createLogger } from '../shared/log.js';
import { createPanelKit } from '../shared/panel.js';
import { createWidgets } from '../shared/widgets.js';
import { createCapabilities } from '../shared/capabilities.js';
import { guarded } from '../shared/listen.js';
import { getConfig } from '../shared/xapi.js';
import { configWarn, checkFlags, checkOneOf, checkLanguageAndTexts } from '../shared/validate.js';
import { texts } from './texts.js';
import { macroName, STORAGE_MACRO, STORAGE_TEMPLATE, PREFIX, LOCATIONS, TARGETS, FIRST_SCAN_MS, SCAN_INTERVAL_MS } from './constants.js';
import { prepareTopics, buildTopics } from './topics.js';
import { readActiveMacros, readPanelIds } from './scan.js';
import { createHelpPanel } from './panel.js';

const log = createLogger(macroName);

//A wrong value in the configuration falls back to the default instead of breaking the panel
function checkConfig() {
  const warn = configWarn(log);
  checkOneOf(config, 'location', LOCATIONS, 'HomeScreen', warn);
  checkFlags(config, [['builtInTopics', true]], warn);
  if (!Array.isArray(config.hideTopics) || config.hideTopics.some((id) => typeof id !== 'string')) {
    log.warn({ 'Message': 'hideTopics must be a list of ids, no topic is hidden', 'Associated_Function': 'checkConfig()' });
    config.hideTopics = [];
  }
  if (!Array.isArray(config.topics)) {
    log.warn({ 'Message': 'topics must be a list, no own topics are used', 'Associated_Function': 'checkConfig()' });
    config.topics = [];
  }
  checkFlags(config, [['showUrl', true]], warn);
  if (!TARGETS.includes(config.webViewTarget)) {
    log.warn({ 'Message': `webViewTarget "${config.webViewTarget}" is not valid, the device default is used`, 'Associated_Function': 'checkConfig()' });
    config.webViewTarget = '';
  }
  checkLanguageAndTexts(config, warn);
}

//ASSUMPTION, to verify on a device: the command UserInterface WebView Display exists on this device and WebEngine Mode is not 'Off'
async function webViewSupport(capabilities) {
  const display = await capabilities.probeCommand('UserInterface WebView Display', { fallback: false });
  if (!display.value || !display.definitive) {
    return { display: false, clear: false };
  }
  if (await getConfig('WebEngine Mode', 'webViewSupport()') === 'Off') {
    log.info({ 'Message': 'WebEngine Mode is Off, the guide buttons are left out' });
    return { display: false, clear: false };
  }
  return { display: true, clear: await capabilities.hasCommand('UserInterface WebView Clear', { fallback: false }) };
}

async function init() {
  checkConfig();
  const storage = createStorage({ storageMacro: STORAGE_MACRO, template: STORAGE_TEMPLATE, localScript: macroName, logValues: false });
  try {
    await storage.memoryInit();
  } catch (e) {
    log.error({ 'Error': e, 'Message': `${STORAGE_MACRO} is not available, the panel is saved on every start`, 'Associated_Function': 'init()' });
  }
  const i18n = createI18n({ texts, overrides: config.texts, language: config.language });
  await i18n.init();
  const widgets = createWidgets({ log });
  widgets.start();

  const prepared = prepareTopics(config, log);
  //Built-in topics for other macros need the macro to be active and its button to exist
  const look = async (quiet) => {
    const macros = config.builtInTopics ? await readActiveMacros() : [];
    const panels = config.builtInTopics ? await readPanelIds() : [];
    //A look that failed changes nothing (at the start the topics of the macros are left out)
    if (!quiet || (macros && panels)) {
      return buildTopics({ config, prepared, installed: { macros: macros || [], panels: panels || [] }, log, quiet });
    }
    return undefined;
  };
  const topics = await look(false);
  const web = topics.some((topic) => topic.url) ? await webViewSupport(createCapabilities()) : { display: false, clear: false };
  const help = createHelpPanel({ web, widgets, kit: createPanelKit(PREFIX), storage, i18n, log });
  await help.start(topics);

  //Other macros may save their buttons after this one started: look again after a minute, then every 10 minutes
  let known = JSON.stringify(topics);
  const recheck = guarded(log, 'Looking for the macros again', async () => {
    const next = await look(true);
    if (next && JSON.stringify(next) !== known) {
      known = JSON.stringify(next);
      await help.setTopics(next);
    }
  });
  setTimeout(() => {
    recheck();
    setInterval(recheck, SCAN_INTERVAL_MS);
  }, FIRST_SCAN_MS);
}

init().catch((e) => log.error({ 'Error': e, 'Message': 'Quick_Help stopped working (fail-safe)', 'Associated_Function': 'init()' }));
