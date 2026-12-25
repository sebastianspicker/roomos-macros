//Entry point: starts the mute button, the privacy mode and the clean-up of the upstream button
import { config } from './config.js';
import { createStorage } from '../shared/storage.js';
import { createI18n } from '../shared/i18n.js';
import { createLogger } from '../shared/log.js';
import { createPanelKit, removePanel, listPanelIds } from '../shared/panel.js';
import { createWidgets } from '../shared/widgets.js';
import { isPlainObject } from '../shared/xapi.js';
import { configWarn, checkOneOf, checkFlags } from '../shared/validate.js';
import { texts } from './texts.js';
import { macroName, STORAGE_MACRO, STORAGE_TEMPLATE, PREFIX, UPSTREAM_PANEL_ID, LOCATIONS, COLOR_REGEX, GUARD_DEFAULTS } from './constants.js';
import { createMute } from './mute.js';
import { createPrivacy } from './privacy.js';
import { createGuard } from './guard.js';

const log = createLogger(macroName);

//Mute_Guard: every wrong value falls back to its default
function checkGuard(value) {
  const guard = { ...GUARD_DEFAULTS };
  if (!isPlainObject(value)) {
    log.warn({ 'Message': 'muteGuard must be an object, Mute_Guard is switched off', 'Associated_Function': 'checkGuard()' });
    return guard;
  }
  guard.enabled = value.enabled === true;
  guard.onlyInCall = value.onlyInCall !== false;
  guard.offerUnmute = value.offerUnmute !== false;
  const ranges = { levelThreshold: [1, 69], holdSeconds: [0.1, 3600], cooldownSeconds: [0, 86400] };
  for (const key of Object.keys(ranges)) {
    const number = typeof value[key] === 'number' ? value[key] : Number.NaN;
    if (isFinite(number) && number >= ranges[key][0] && number <= ranges[key][1]) {
      guard[key] = number;
    } else if (value[key] !== undefined) {
      log.warn({ 'Message': `muteGuard.${key} is not valid, ${GUARD_DEFAULTS[key]} is used`, 'Associated_Function': 'checkGuard()' });
    }
  }
  if (Array.isArray(value.connectors) && value.connectors.length > 0 && value.connectors.every((id) => Number.isInteger(id) && id > 0)) {
    guard.connectors = [...value.connectors];
  } else if (value.connectors !== undefined && value.connectors !== 'auto') {
    log.warn({ 'Message': "muteGuard.connectors must be 'auto' or a list of connector numbers, 'auto' is used", 'Associated_Function': 'checkGuard()' });
  }
  return guard;
}

//A wrong value in the configuration falls back to the default instead of breaking the buttons
function checkConfig() {
  checkOneOf(config, 'location', LOCATIONS, 'HomeScreen', configWarn(log));
  if (isPlainObject(config.privacy)) {
    config.privacy.enabled = config.privacy.enabled === true;
    config.privacy.muteVideo = config.privacy.muteVideo !== false;
    config.privacy.doNotDisturb = config.privacy.doNotDisturb !== false;
    config.privacy.endOnStandby = config.privacy.endOnStandby !== false;
  } else {
    log.warn({ 'Message': 'privacy must be an object, privacy mode is switched off', 'Associated_Function': 'checkConfig()' });
    config.privacy = { enabled: false, muteVideo: true, doNotDisturb: true, endOnStandby: true };
  }
  checkFlags(config, [['keepMutedAfterCall', false], ['muteOnWake', false], ['muteOnCallStart', false], ['removeUpstreamPanel', true]], configWarn(log));
  config.muteGuard = checkGuard(config.muteGuard);
  const defaults = { muted: '#d43b52', unmuted: '#148579' };
  config.colors = config.colors || {};
  for (const key of Object.keys(defaults)) {
    if (typeof config.colors[key] !== 'string' || !COLOR_REGEX.test(config.colors[key])) {
      log.warn({ 'Message': `colors.${key} must be '#RRGGBB', "${defaults[key]}" is used`, 'Associated_Function': 'checkConfig()' });
      config.colors[key] = defaults[key];
    }
  }
}

//Removes the button of the upstream "Soft Mute" sample (exactly this PanelId, nothing else) when it exists
async function removeUpstream() {
  if ((await listPanelIds()).includes(UPSTREAM_PANEL_ID)) {
    if (await removePanel(UPSTREAM_PANEL_ID)) {
      log.info(`The button "${UPSTREAM_PANEL_ID}" of the upstream Soft Mute sample was removed. Disable that macro as well`);
    }
  }
}

async function init() {
  checkConfig();
  const storage = createStorage({ storageMacro: STORAGE_MACRO, template: STORAGE_TEMPLATE, localScript: macroName, logValues: false });
  try {
    await storage.memoryInit();
  } catch (e) {
    log.error({ 'Error': e, 'Message': `${STORAGE_MACRO} is not available, the buttons are saved on every start`, 'Associated_Function': 'init()' });
  }
  const i18n = createI18n({ texts, overrides: config.texts, language: config.language });
  await i18n.init();
  const widgets = createWidgets({ log });
  const kit = createPanelKit(PREFIX);

  if (config.removeUpstreamPanel) {
    await removeUpstream();
  }
  const mute = createMute({ widgets, kit, storage, i18n, log });
  await mute.start();
  //The mute button works while privacy starts or retires
  widgets.start();
  const privacy = createPrivacy({ widgets, kit, storage, i18n, mute, log });
  try {
    if (config.privacy.enabled) {
      await privacy.start();
    } else {
      await privacy.retire();
    }
  } catch (e) {
    log.error({ 'Error': e, 'Message': 'Privacy mode failed to start, the mute button keeps working', 'Associated_Function': 'init()' });
  }
  try {
    await createGuard({ mute, privacy, storage, i18n, log }).start();
  } catch (e) {
    log.error({ 'Error': e, 'Message': 'Mute_Guard failed to start, the mute button keeps working', 'Associated_Function': 'init()' });
  }
}

init().catch((e) => log.error({ 'Error': e, 'Message': 'Soft_Mute stopped working (fail-safe), the microphones keep their state', 'Associated_Function': 'init()' }));
