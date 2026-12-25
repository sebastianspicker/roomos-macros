//Entry point: the PIN-protected Macro Manager panel (macro runtime status, every macro with its size, the storage used by all macros,
//macros on or off with one restart of the macro runtime)
import { config } from './config.js';
import { createStorage } from '../shared/storage.js';
import { createI18n } from '../shared/i18n.js';
import { createLogger } from '../shared/log.js';
import { createPanelKit, listPanelIds, removePanel } from '../shared/panel.js';
import { createWidgets } from '../shared/widgets.js';
import { createPinGate, checkPanelPin } from '../shared/pin.js';
import { configWarn, checkFlags, checkNumbers, checkOneOf, checkIcon } from '../shared/validate.js';
import { texts } from './texts.js';
import {
  macroName, STORAGE_MACRO, STORAGE_TEMPLATE, PREFIX, PANEL_ID, LOCATIONS, PIN_FEEDBACK_ID, MAX_ROWS_LIMIT, DEFAULT_PROTECTED, deviceName
} from './constants.js';
import { createUi } from './ui.js';
import { startCheck } from './check.js';
import { SHIPPED_NAME, safeName } from './device.js';

const log = createLogger(macroName);

//A wrong value in the configuration falls back to the default instead of breaking the panel. Resolves false when the PIN is not usable
function checkConfig() {
  const warn = configWarn(log);
  checkOneOf(config, 'location', LOCATIONS, 'ControlPanel', warn);
  checkIcon(config, 'Disc', warn);
  checkNumbers(config, [
    ['unlockMinutes', 5, 1, 60],
    ['storageLimitKb', 2048, 1, 1048576],
    ['warnPercent', 80, 1, 100],
    ['maxRows', 30, 1, MAX_ROWS_LIMIT]
  ], warn);
  checkFlags(config, [['startupCheck', true]], warn);
  //A single name as text counts as one more; a list without a usable entry must not protect less than the default. [] protects none
  const list = [].concat(config.protectedMacros);
  let names = list.filter((name) => typeof name === 'string' && name !== '');
  if (!Array.isArray(config.protectedMacros) || (names.length === 0 && list.length > 0)) {
    names = [...new Set([...DEFAULT_PROTECTED, ...names])];
    log.warn({ 'Message': `protectedMacros must be a list of macro names; ${names.map(safeName).join(', ')} are protected`, 'Associated_Function': 'checkConfig()' });
  } else if (names.length !== list.length) {
    log.warn({ 'Message': 'protectedMacros must be a list of macro names; entries that are not are ignored', 'Associated_Function': 'checkConfig()' });
  }
  config.protectedMacros = names;
  return checkPanelPin(config.pin, log);
}

//The macro parts that need a valid PIN: widgets, texts, the gate and the panel
async function setUpPanel(storage) {
  //Widget events are listened to from the start; the handlers are registered before the panel exists
  const widgets = createWidgets({ log });
  widgets.start();
  const i18n = createI18n({ texts, overrides: config.texts, language: config.language });
  await i18n.init();
  const kit = createPanelKit(PREFIX);
  const gate = createPinGate({
    feedbackId: PIN_FEEDBACK_ID, pin: config.pin, t: i18n.t, log, storage, unlockWindowMs: config.unlockMinutes * 60000
  });
  const ui = createUi({ kit, widgets, gate, storage, i18n, log });
  ui.registerHandlers();
  await ui.loadRows();
  i18n.onChange(() => ui.install());
  await ui.install();
}

async function init() {
  const pinOk = checkConfig();
  if (deviceName !== SHIPPED_NAME) {
    log.warn({ 'Message': `This macro runs as "${safeName(deviceName)}", not as "${SHIPPED_NAME}". Both names are protected: neither can be switched here`, 'Associated_Function': 'init()' });
  }
  //Only logs, so it also runs without a PIN
  if (config.startupCheck) {
    startCheck(log);
  }
  if (!pinOk) {
    //A panel saved by an earlier start would stay without a macro behind it
    try {
      if ((await listPanelIds()).includes(PANEL_ID)) {
        await removePanel(PANEL_ID);
      }
    } catch (e) {
      log.error({ 'Error': e, 'Message': 'The panel could not be removed', 'Associated_Function': 'init()' });
    }
    return;
  }
  const storage = createStorage({ storageMacro: STORAGE_MACRO, template: STORAGE_TEMPLATE, localScript: macroName, logValues: false });
  try {
    await storage.memoryInit();
  } catch (e) {
    log.error({ 'Error': e, 'Message': `${STORAGE_MACRO} is not available, the PIN gate stays closed and the panel is saved on every start`, 'Associated_Function': 'init()' });
  }
  try {
    await setUpPanel(storage);
  } catch (e) {
    log.error({ 'Error': e, 'Message': 'The panel could not be set up', 'Associated_Function': 'init()' });
  }
}

init().catch((e) => log.error({ 'Error': e, 'Message': 'Macro_Manager stopped working (fail-safe), the macros of the device are unchanged', 'Associated_Function': 'init()' }));
