//Entry point: Join_Zoom, one macro for joining Zoom meetings from the touch panel (form or prompts, personal room, Zoom controls)
import { config } from './config.js';
import xapi from 'xapi';
import { createStorage } from '../shared/storage.js';
import { createI18n } from '../shared/i18n.js';
import { createLogger } from '../shared/log.js';
import { createPanelKit } from '../shared/panel.js';
import { createWidgets } from '../shared/widgets.js';
import { createPinGate } from '../shared/pin.js';
import { createJoin } from '../shared/join.js';
import { historyIds, clearLatest, userOf, HISTORY_READ_TIMEOUT_MS } from '../shared/callHistory.js';
import { listen, guarded } from '../shared/listen.js';
import { isPlainObject } from '../shared/xapi.js';
import { texts } from './texts.js';
import { macroName, STORAGE_MACRO, STORAGE_TEMPLATE, PREFIX, FB, LOCATIONS, ADVANCED, MAX_MEETING_ID_DIGITS, MAX_FLAVOR_TEXT } from './constants.js';
import { createRules, isHostname } from './rules.js';
import { createPrompts } from './prompts.js';
import { createDialer } from './dial.js';
import { createForm } from './form.js';
import { createPersonal } from './personal.js';
import { createUi } from './ui.js';
import { createTools } from './tools.js';
import { migrateLegacy, handleLegacyPanels, applyJoinWebex } from './legacy.js';

const log = createLogger(macroName);

//A wrong value in the configuration falls back to the default instead of breaking the macro
function checkConfig() {
  const whole = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;
  const warn = (message) => log.warn({ 'Message': message, 'Associated_Function': 'checkConfig()' });
  const oneOf = (key, allowed, fallback) => {
    if (!allowed.includes(config[key])) {
      warn(`${key} "${config[key]}" is not valid, '${fallback}' is used`);
      config[key] = fallback;
    }
  };
  const flag = (owner, key, fallback, name) => {
    if (typeof owner[key] !== 'boolean') {
      warn(`${name} must be true or false, ${fallback} is used`);
      owner[key] = fallback;
    }
  };

  if (!isHostname(config.sipDomain)) {
    warn(`sipDomain "${config.sipDomain}" is not a host name, 'zoomcrc.com' is used`);
    config.sipDomain = 'zoomcrc.com';
  }
  config.sipDomain = config.sipDomain.toLowerCase();
  if (Array.isArray(config.extraDomains)) {
    const valid = config.extraDomains.filter(isHostname).map((domain) => domain.toLowerCase());
    if (valid.length !== config.extraDomains.length) {
      warn('extraDomains may only hold host names, the others are left out');
    }
    config.extraDomains = valid;
  } else {
    warn('extraDomains must be a list of host names, none are used');
    config.extraDomains = [];
  }
  oneOf('style', ['panel', 'prompts'], 'panel');
  oneOf('location', LOCATIONS, 'HomeScreen');
  if (typeof config.icon !== 'string' || !/^[A-Za-z0-9_-]+$/.test(config.icon)) {
    warn(`icon "${config.icon}" is not valid, 'Handset' is used`);
    config.icon = 'Handset';
  }
  const digits = config.meetingIdDigits;
  if (!isPlainObject(digits) || !whole(digits.min, 1, MAX_MEETING_ID_DIGITS) || !whole(digits.max, 1, MAX_MEETING_ID_DIGITS) || digits.min > digits.max) {
    warn(`meetingIdDigits must be { min, max } of whole numbers from 1 to ${MAX_MEETING_ID_DIGITS} with min not above max, { min: 5, max: 40 } is used`);
    config.meetingIdDigits = { min: 5, max: 40 };
  }
  oneOf('passcodeRule', ['digits', 'alphanumeric'], 'digits');
  if (typeof config.additionalFlavorText !== 'string') {
    warn('additionalFlavorText must be a text, none is used');
    config.additionalFlavorText = '';
  } else if (config.additionalFlavorText.length > MAX_FLAVOR_TEXT) {
    warn(`additionalFlavorText has more than ${MAX_FLAVOR_TEXT} characters, it is cut`);
    config.additionalFlavorText = config.additionalFlavorText.slice(0, MAX_FLAVOR_TEXT);
  }
  flag(config, 'errorSound', true, 'errorSound');
  if (!whole(config.formTimeoutSeconds, 10, 86400)) {
    warn('formTimeoutSeconds must be a whole number from 10 to 86400, 300 is used');
    config.formTimeoutSeconds = 300;
  }
  //'on', 'ON' ... are accepted like the upstream macro did
  const dual = String(config.dualScreen).toLowerCase();
  const dualName = { on: 'On', off: 'Off', auto: 'Auto' }[dual];
  if (dualName === undefined) {
    warn(`dualScreen "${config.dualScreen}" is not valid, 'Auto' is used`);
  }
  config.dualScreen = dualName || 'Auto';
  if (!isPlainObject(config.advancedOptions)) {
    warn('advancedOptions must be an object, the defaults are used');
    config.advancedOptions = {};
  }
  for (const option of ADVANCED.filter((entry) => !entry.dual)) {
    if (typeof config.advancedOptions[option.key] !== 'boolean') {
      if (config.advancedOptions[option.key] !== undefined) {
        warn(`advancedOptions.${option.key} must be true or false, ${option.on} is used`);
      }
      config.advancedOptions[option.key] = option.on;
    }
  }
  for (const key of Object.keys(config.advancedOptions)) {
    if (!ADVANCED.some((entry) => entry.key === key && !entry.dual)) {
      warn(key === 'enableDualStream'
        ? 'advancedOptions.enableDualStream is ignored: the option 308 follows dualScreen'
        : `advancedOptions.${key} is not an advanced option of Zoom, it is ignored`);
    }
  }
  flag(config, 'dtmfTools', true, 'dtmfTools');
  oneOf('dtmfFeedback', ['Off', 'On', 'Tone', 'Soften'], 'Off');
  if (!whole(config.softenVolume, 0, 100)) {
    warn('softenVolume must be a whole number from 0 to 100, 25 is used');
    config.softenVolume = 25;
  }
  //A wrong value must not leave passcodes in the call history
  flag(config, 'clearCallHistory', true, 'clearCallHistory');
  if (!isPlainObject(config.personal)) {
    warn('personal must be an object, the personal room is switched off');
    config.personal = { enabled: false, pin: '' };
  }
  flag(config.personal, 'enabled', false, 'personal.enabled');
  if (typeof config.personal.pin !== 'string') {
    if (config.personal.enabled) {
      //Fail closed: a PIN that is meant to protect the room must not be dropped
      log.error({ 'Message': "personal.pin must be a text like '1234'; the personal room is switched off", 'Associated_Function': 'checkConfig()' });
      config.personal.enabled = false;
    } else {
      warn('personal.pin must be a text, no PIN is used');
    }
    config.personal.pin = '';
  }
  if (config.personal.enabled && config.style === 'prompts') {
    warn("The personal room page exists only with style 'panel'");
  }
  oneOf('language', ['auto', 'en', 'de'], 'auto');
  oneOf('joinWebexButton', ['keep', 'Auto', 'Hidden'], 'keep');
  flag(config, 'removeLegacyPanels', false, 'removeLegacyPanels');
  if (typeof config.legacyScriptName !== 'string' || !/^[A-Za-z0-9_.-]{0,64}$/.test(config.legacyScriptName)) {
    warn('legacyScriptName must be a plain macro name, the shipped name is used');
    config.legacyScriptName = '';
  }
}

//Registers listeners and guards handlers with the shared module; a handler always gets an object
const watch = (root, path, handler) => listen(root, path, handler, log);
const guard = (what, handler) => guarded(log, what, (event) => handler(event || {}));

async function init() {
  checkConfig();
  //Widget events are listened to from the start; the handlers are registered before the panel exists
  const widgets = createWidgets({ log });
  widgets.start();
  const storage = createStorage({ storageMacro: STORAGE_MACRO, template: STORAGE_TEMPLATE, localScript: macroName, logValues: false });
  try {
    await storage.memoryInit();
  } catch (e) {
    log.error({ 'Error': e, 'Message': `${STORAGE_MACRO} is not available, the panels are saved on every start`, 'Associated_Function': 'init()' });
  }
  const i18n = createI18n({ texts, overrides: config.texts, language: config.language });
  await i18n.init();
  const kit = createPanelKit(PREFIX);
  const rules = createRules({
    domains: [config.sipDomain, ...config.extraDomains.filter((domain) => domain !== config.sipDomain)],
    meetingIdDigits: config.meetingIdDigits,
    passcodeRule: config.passcodeRule
  });
  const join = createJoin({ log });
  const prompts = createPrompts({ log });
  //The entry of a Zoom call holds the dial string; before: the newest id from before the call
  const history = {
    newest: () => historyIds(HISTORY_READ_TIMEOUT_MS),
    //address: the address of the call. The device can show a call under another domain (Zoom X), so the meeting ID counts as well
    clear: (before, address) => {
      const meeting = userOf(address).split('.')[0];
      const match = (entry) => rules.isZoomDomain(entry.CallbackNumber) || (meeting !== '' && userOf(entry.CallbackNumber).split('.')[0] === meeting);
      return clearLatest({ match, before, log });
    }
  };
  const dialer = createDialer({ join, rules, i18n, log, history });
  const onChange = () => ui.sync();
  const gate = config.personal.enabled && config.personal.pin !== ''
    ? createPinGate({ feedbackId: FB.pin, pin: config.personal.pin, t: i18n.t, log, storage })
    : undefined;
  //Every reset of the form takes the personal inputs down too, so they are disarmed
  const form = createForm({ prompts, rules, dialer, i18n, log, onChange, onReset: () => personal.disarm() });
  const personal = createPersonal({ storage, prompts, rules, dialer, gate, i18n, log, onChange, onAsk: form.touch });
  const ui = createUi({ kit, widgets, storage, i18n, log, form, personal });
  ui.registerHandlers();

  //ASSUMPTION, to verify on a device: Event UserInterface Message TextInput Response has { FeedbackId, Text }, TextInput Clear has { FeedbackId }
  //(also sent as the echo of an answer or of a display, see CLEAR_ECHO_MS) and Prompt Response has { FeedbackId, OptionId } (the number of the option)
  watch(xapi.Event, ['UserInterface', 'Message', 'TextInput', 'Response'], guard('Handling a text input', async (event) => {
    await form.onInput(event.FeedbackId, event.Text) || await personal.onInput(event.FeedbackId, event.Text);
  }));
  watch(xapi.Event, ['UserInterface', 'Message', 'TextInput', 'Clear'], guard('Handling a dismissed text input', (event) => {
    form.onClear(event.FeedbackId) || personal.onClear(event.FeedbackId);
  }));
  const tools = createTools({ join, rules, dialer, history, kit, widgets, storage, i18n, log });
  watch(xapi.Event, ['UserInterface', 'Message', 'Prompt', 'Response'], guard('Handling a prompt answer', async (event) => {
    await form.onChoice(event.FeedbackId, event.OptionId) || await personal.onChoice(event.FeedbackId, event.OptionId);
    await tools.onChoice(event.FeedbackId, event.OptionId);
  }));

  //The form is cleared at standby or halfwake and when the last call ends
  watch(xapi.Status, ['Standby', 'State'], guard('Clearing the form at standby', (value) => {
    //The status feedback passes the value itself
    return value === 'Standby' || value === 'Halfwake' || value === 'EnteringStandby' ? form.reset() : undefined;
  }));
  let calls = 0;
  watch(xapi.Status, ['SystemUnit', 'State', 'NumberOfActiveCalls'], guard('Clearing the form after a call', (value) => {
    const next = Number(value) || 0;
    const ended = calls > 0 && next === 0;
    calls = next;
    return ended ? form.reset() : undefined;
  }));

  await handleLegacyPanels({ log });
  if (config.personal.enabled) {
    await migrateLegacy({ storage, rules, log });
    await personal.load();
  }
  await applyJoinWebex({ log });
  await ui.start();
  await tools.start();
}

init().catch((e) => log.error({ 'Error': e, 'Message': 'Join_Zoom stopped working (fail-safe), running calls are not touched', 'Associated_Function': 'init()' }));
