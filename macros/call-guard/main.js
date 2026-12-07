//Entry point: Call_Guard, a call policy that hangs up outgoing calls to destinations that are not on the allow list
import { config } from './config.js';
import { createStorage } from '../shared/storage.js';
import { createI18n } from '../shared/i18n.js';
import { createLogger } from '../shared/log.js';
import { createPanelKit } from '../shared/panel.js';
import { createWidgets } from '../shared/widgets.js';
import { texts } from './texts.js';
import { macroName, STORAGE_MACRO, STORAGE_TEMPLATE, PREFIX } from './constants.js';
import { checkConfig } from './validate.js';
import { createGuard } from './guard.js';
import { createBypass, removeStalePanel } from './bypass.js';

const log = createLogger(macroName);

//The bypass button, set up after the guard is running
async function startBypass(bypassPin, i18n) {
  const storage = createStorage({ storageMacro: STORAGE_MACRO, template: STORAGE_TEMPLATE, localScript: macroName, logValues: false });
  try {
    await storage.memoryInit();
  } catch (e) {
    log.error({ 'Error': e, 'Message': `${STORAGE_MACRO} is not available, the PIN bypass stays locked until it can be read`, 'Associated_Function': 'startBypass()' });
  }
  const widgets = createWidgets({ log });
  widgets.start();
  const bypass = createBypass({ pin: bypassPin, kit: createPanelKit(PREFIX), widgets, storage, i18n, log });
  //The bypass counts from here on, whatever happens to its button
  await bypass.start().catch((e) => log.error({ 'Error': e, 'Message': 'The bypass button failed to start, the bypass may not work', 'Associated_Function': 'startBypass()' }));
  return bypass;
}

async function init() {
  const configured = config.allow;
  const { allow, alwaysAllow, bypassPin } = checkConfig(log);
  //A mistyped allow (a text, null) fails closed
  if (configured === undefined || (Array.isArray(configured) && configured.length === 0)) {
    log.warn({ 'Message': 'There is no allow list, Call_Guard does nothing', 'Associated_Function': 'init()' });
    await removeStalePanel();
    return;
  }
  if (allow.length === 0) {
    log.error({ 'Message': 'Every entry of allow is invalid: all calls are blocked except alwaysAllow and the PIN bypass', 'Associated_Function': 'init()' });
  }
  const i18n = createI18n({ texts, overrides: config.texts, language: config.language });
  //The guard starts first, so the time without a check is as short as possible; the bypass is added later through the getter
  let bypass;
  const guard = createGuard({ lists: { allow, alwaysAllow }, bypass: { isActive: () => (bypass ? bypass.isActive() : false) }, i18n, log });
  await guard.start();
  //Without the device language the texts are English
  try {
    await i18n.init();
  } catch (e) {
    log.error({ 'Error': e, 'Message': 'The language cannot be read, English is used', 'Associated_Function': 'init()' });
  }
  if (bypassPin === '') {
    //A button of an earlier configuration goes away
    await removeStalePanel();
    return;
  }
  try {
    bypass = await startBypass(bypassPin, i18n);
  } catch (e) {
    //Without the button the guard still works, with no bypass
    log.error({ 'Error': e, 'Message': 'The bypass button failed to start, the guard works without it', 'Associated_Function': 'init()' });
  }
}

init().catch((e) => log.error({ 'Error': e, 'Message': 'Call_Guard stopped working (fail-safe), calls are not checked', 'Associated_Function': 'init()' }));
