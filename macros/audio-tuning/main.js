//Entry point: Audio_Tuning, a panel with the audio settings of the device (volumes, levels per connector, noise reduction and
//removal, music mode, equalizer), looks, a reset to the values of the first start and an optional reset on standby.
//Risky settings are offered only with a PIN and every change asks for it
import { config } from './config.js';
import xapi from 'xapi';
import { createStorage } from '../shared/storage.js';
import { createI18n } from '../shared/i18n.js';
import { createLogger } from '../shared/log.js';
import { createPanelKit, listPanelIds, removePanel } from '../shared/panel.js';
import { createWidgets } from '../shared/widgets.js';
import { createCapabilities, docUsable } from '../shared/capabilities.js';
import { createPinGate, PIN_REGEX } from '../shared/pin.js';
import { isPlainObject } from '../shared/xapi.js';
import { listen } from '../shared/listen.js';
import { createTuningState, createUserLooks, waitForDoc } from '../shared/tuningState.js';
import { configWarn, checkOneOf, checkIcon, checkFlags, checkNumbers, checkLanguageAndTexts, warnUnknownKeys, isWhole } from '../shared/validate.js';
import { texts } from './texts.js';
import {
  macroName, STORAGE_MACRO, STORAGE_TEMPLATE, PREFIX, PANEL_ID, PIN_FEEDBACK_ID, LOCATIONS, GROUP, BASELINE_KEY, LOOKS_KEY, COMMAND_TIMEOUT_MS,
  MAX_LOOKS, MAX_USER_LOOKS, RETRY_MS, RETRY_MAX
} from './constants.js';
import { CATALOGUE, KEYS, EVERYDAY, CONNECTORS } from './catalogue.js';
import { resolveSettings, NOISE_REMOVAL_MODE } from './discovery.js';
import { prepareLooks } from './looks.js';
import { nameOf } from '../shared/looks.js';
import { createUi } from './ui.js';

const log = createLogger(macroName);

const OPTIONS = ['location', 'icon', 'settings', 'pin', 'unlockMinutes', 'maxConnectors', 'connectors', 'connectorNames', 'eqEditor', 'looks', 'userLooks',
  'resetOnStandby', 'language', 'texts'];

//The settings to offer, in the order given; unknown ones are dropped, an empty list means the everyday ones. A risky setting needs
//a valid pin (the value of the pin is never logged)
function checkSettings(warn) {
  if (!Array.isArray(config.settings)) {
    warn('settings must be a list, the everyday settings are used');
    return EVERYDAY.slice();
  }
  const pinOk = typeof config.pin === 'string' && PIN_REGEX.test(config.pin);
  const list = [];
  for (const key of config.settings) {
    if (!KEYS.includes(key)) {
      warn(`settings: ${JSON.stringify(key)} is not a setting of Audio_Tuning, it is ignored`);
    } else if (CATALOGUE[key].risky && !pinOk) {
      warn(`settings: ${key} is a risky setting and needs pin (4 to 8 digits as text), it is left out`);
    } else if (!list.includes(key)) {
      list.push(key);
    }
  }
  if (list.length === 0) {
    warn('settings has no usable entry, the everyday settings are used');
    return EVERYDAY.slice();
  }
  return list;
}

//{ Microphone: ['2', '3'], ... }: the connector numbers per type, as texts
function checkConnectors(warn) {
  const result = {};
  if (!isPlainObject(config.connectors)) {
    warn('connectors must be an object, every connector that is found is used');
    return result;
  }
  for (const type of Object.keys(config.connectors)) {
    const list = config.connectors[type];
    if (!CONNECTORS.includes(type)) {
      warn(`connectors.${type} is not a connector type of Audio_Tuning, it is ignored`);
    } else if (!Array.isArray(list) || !list.every((n) => (typeof n === 'number' || typeof n === 'string') && /^[1-9]\d?$/.test(String(n)) && Number(n) <= 16)) {
      warn(`connectors.${type} must be a list of connector numbers (1 to 16), every connector that is found is used`);
    } else {
      result[type] = list.map(String);
    }
  }
  return result;
}

function checkConnectorNames(warn) {
  const result = {};
  if (!isPlainObject(config.connectorNames)) {
    warn('connectorNames must be an object, the default names are used');
    return result;
  }
  for (const key of Object.keys(config.connectorNames)) {
    const [type, n] = key.split('.');
    if (!CONNECTORS.includes(type) || !/^[1-9]\d?$/.test(String(n)) || !nameOf(config.connectorNames[key])) {
      warn(`connectorNames.${key} must be named like 'Microphone.2' and be a text or { en, de }, it is ignored`);
    } else {
      result[key] = config.connectorNames[key];
    }
  }
  return result;
}

function checkEqEditor(warn) {
  const eq = config.eqEditor;
  if (!isPlainObject(eq) || !isWhole(eq.equalizerId, 0, 8) || !Array.isArray(eq.sections) || eq.sections.length !== 3
    || !eq.sections.every((section, i) => isWhole(section, 1, 6) && eq.sections.indexOf(section) === i)) {
    if (eq !== undefined) {
      warn('eqEditor must be { equalizerId: 0 to 8, sections: three different numbers from 1 to 6 }, the equalizer editor is off');
    }
    return { equalizerId: 0, sections: [1, 2, 3] };
  }
  return { equalizerId: eq.equalizerId, sections: eq.sections.slice() };
}

//A wrong value in the configuration falls back to the default instead of breaking the panel
function checkConfig() {
  const warn = configWarn(log);
  warnUnknownKeys(config, OPTIONS, warn, 'Audio_Tuning');
  checkOneOf(config, 'location', LOCATIONS, 'ControlPanel', warn);
  checkIcon(config, 'Media', warn);
  if (config.pin !== undefined && config.pin !== '' && (typeof config.pin !== 'string' || !PIN_REGEX.test(config.pin))) {
    warn('pin must be 4 to 8 digits as text, the risky settings are left out');
  }
  config.settings = checkSettings(warn);
  checkNumbers(config, [['unlockMinutes', 5, 0, 60], ['maxConnectors', 8, 1, 16], ['userLooks', 3, 0, MAX_USER_LOOKS]], warn);
  config.connectors = checkConnectors(warn);
  config.connectorNames = checkConnectorNames(warn);
  config.eqEditor = checkEqEditor(warn);
  if (!Array.isArray(config.looks)) {
    warn('looks must be a list, no looks of the administrator are offered');
    config.looks = [];
  }
  if (config.looks.length > MAX_LOOKS) {
    warn(`looks has ${config.looks.length} entries, only the first ${MAX_LOOKS} are used`);
    config.looks = config.looks.slice(0, MAX_LOOKS);
  }
  checkFlags(config, [['resetOnStandby', true]], warn);
  checkLanguageAndTexts(config, warn);
}

async function init() {
  checkConfig();
  //Widget events are listened to from the start; the handlers are registered before the panel exists
  const widgets = createWidgets({ log });
  widgets.start();
  let storage = createStorage({ storageMacro: STORAGE_MACRO, template: STORAGE_TEMPLATE, localScript: macroName, logValues: false });
  try {
    await storage.memoryInit();
  } catch (e) {
    storage = undefined;
    log.error({ 'Error': e, 'Message': `${STORAGE_MACRO} is not available: the baseline is kept for this run only, the equalizer bands are not kept and there are no user looks`, 'Associated_Function': 'init()' });
  }
  const i18n = createI18n({ texts, overrides: config.texts, language: config.language });
  await i18n.init();

  if (!(await waitForDoc({ log, name: 'Audio_Tuning', what: 'audio', retryMs: RETRY_MS, retryMax: RETRY_MAX }))) {
    return;
  }
  const { settings, music, noiseRemovalDisabled } = await resolveSettings({ caps: createCapabilities(), storage, log });
  if (settings.length === 0 && !music) {
    //A failed lookup looks like a device without audio settings
    if (!(await docUsable())) {
      log.warn({ 'Message': 'xapi.doc does not answer, so the audio settings cannot be looked up; Audio_Tuning stops until the next start, the panel of an earlier start is kept', 'Associated_Function': 'init()' });
      return;
    }
    log.info({ 'Message': 'The device has no audio setting of the configuration, so no panel is installed' });
    //A panel saved by an earlier start would offer settings the device does not have
    if ((await listPanelIds()).includes(PANEL_ID)) {
      await removePanel(PANEL_ID);
    }
    return;
  }

  let disabled = noiseRemovalDisabled;
  //let: a value may change before the panel exists (a const would throw)
  let ui = undefined;
  //A reset (also on standby) never touches a risky setting (those change only with the PIN), nor noise removal while its mode is
  //Disabled (Activate would fail)
  //While it is Disabled its status says Off whatever the room uses, so that is no start value either
  const resetOps = (setting, baselineOf) => {
    const value = setting.risky || (setting.key === 'NoiseRemoval' && disabled) ? undefined : baselineOf(setting.path);
    return value === undefined ? [] : [{ path: setting.path, value }];
  };
  const tuning = createTuningState({
    groups: [{ id: GROUP, settings }], storage, log, timeoutMs: COMMAND_TIMEOUT_MS, baselineKey: BASELINE_KEY, 
    hooks: { resetOps, skipBaseline: (path) => disabled && path === CATALOGUE.NoiseRemoval.path },
    onChange: () => ui && ui.sync(), onWriteFailed: () => ui && ui.writeFailed(),
    messages: { standby: (id, count) => `Standby: the audio settings went back to their baseline (${count} values)`, readFailed: 'Reading the audio settings failed' }
  });
  await tuning.start();
  const gate = settings.some((setting) => setting.risky)
    ? createPinGate({ feedbackId: PIN_FEEDBACK_ID, pin: config.pin, t: i18n.t, log, storage, unlockWindowMs: config.unlockMinutes * 60000 })
    : undefined;
  const userLooks = createUserLooks({ storage, count: config.userLooks, log, key: LOOKS_KEY });
  await userLooks.load();
  ui = createUi({
    kit: createPanelKit(PREFIX), widgets, storage, i18n, log, settings, tuning, music, gate, looks: prepareLooks(config.looks, log), userLooks,
    hidden: (setting) => setting.key === 'NoiseRemoval' && disabled
  });
  ui.registerHandlers();
  i18n.onChange(() => ui.rebuild());
  if (settings.some((setting) => setting.key === 'NoiseRemoval')) {
    //Noise removal is hidden while its mode is Disabled
    listen(xapi.Config, NOISE_REMOVAL_MODE.split(' '), (value) => {
      if ((value === 'Disabled') !== disabled) {
        disabled = value === 'Disabled';
        ui.rebuild();
      }
    }, log);
  }
  if (config.resetOnStandby) {
    listen(xapi.Status, ['Standby', 'State'], (value) => tuning.onStandby(value), log);
  }
  await ui.start();
}

init().catch((e) => log.error({ 'Error': e, 'Message': 'Audio_Tuning stopped working (fail-safe), the audio settings are unchanged', 'Associated_Function': 'init()' }));
