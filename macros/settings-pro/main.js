//Entry point: the PIN-protected Settings Pro panel (ultrasound, hide all UI, halfwake, SpeakerTrack diagnostics, USB-C level,
//audio sharing, immersive share, web view and web data, remote debugging)
import { config } from './config.js';
import { createStorage } from '../shared/storage.js';
import { createI18n } from '../shared/i18n.js';
import { createLogger } from '../shared/log.js';
import { createPanelKit, listPanelIds, removePanel } from '../shared/panel.js';
import { createWidgets } from '../shared/widgets.js';
import { createCapabilities } from '../shared/capabilities.js';
import { createPinGate, checkPanelPin } from '../shared/pin.js';
import { texts } from './texts.js';
import {
  macroName, STORAGE_MACRO, STORAGE_TEMPLATE, PREFIX, PANEL_ID, LOCATIONS, ICON_REGEX, PIN_FEEDBACK_ID, DEFAULT_SEARCH_URL, KEY_SUPPORT
} from './constants.js';
import { PATHS, createSettings, detectSupport } from './device.js';
import { createDebugging } from './debugging.js';
import { createHideAll } from './hideAll.js';
import { createUi } from './ui.js';
import { validSearchUrl, parseUrl, hostAllowed } from './web.js';

const log = createLogger(macroName);

//webAllowedHosts: host names, or '.suffix'. A list that is not usable blocks every address (fail-closed), never allows all
function checkAllowedHosts() {
  if (config.webAllowedHosts === undefined || (Array.isArray(config.webAllowedHosts) && config.webAllowedHosts.length === 0)) {
    config.webAllowedHosts = [];
    return;
  }
  const valid = Array.isArray(config.webAllowedHosts)
    ? config.webAllowedHosts.filter((entry) => typeof entry === 'string' && /^\.?[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/i.test(entry)).map((entry) => entry.toLowerCase())
    : [];
  if (!Array.isArray(config.webAllowedHosts) || valid.length !== config.webAllowedHosts.length) {
    log.warn({ 'Message': 'webAllowedHosts must be a list of host names like \'example.com\' or \'.example.com\'; entries that are not are ignored, and a list without a usable entry allows no address', 'Associated_Function': 'checkConfig()' });
  }
  //'.invalid' can never be a real host: with it nothing matches
  config.webAllowedHosts = valid.length > 0 ? valid : ['.invalid'];
  const searchUrl = parseUrl(config.searchUrl.replace('{q}', 'x'));
  if (searchUrl && !hostAllowed(config.searchUrl.replace('{q}', 'x'), config.webAllowedHosts)) {
    log.warn({ 'Message': `The host of searchUrl (${searchUrl.host}) is not in webAllowedHosts, so searching is refused`, 'Associated_Function': 'checkConfig()' });
  }
}

//A wrong value in the configuration falls back to the default instead of breaking the panel. Resolves false when the PIN is not usable
function checkConfig() {
  if (!LOCATIONS.includes(config.location)) {
    log.warn({ 'Message': `location "${config.location}" is not valid, 'ControlPanel' is used`, 'Associated_Function': 'checkConfig()' });
    config.location = 'ControlPanel';
  }
  if (typeof config.icon !== 'string' || !ICON_REGEX.test(config.icon)) {
    log.warn({ 'Message': `icon "${config.icon}" is not valid, 'Sliders' is used`, 'Associated_Function': 'checkConfig()' });
    config.icon = 'Sliders';
  }
  if (!Number.isInteger(config.unlockMinutes) || config.unlockMinutes < 1 || config.unlockMinutes > 60) {
    log.warn({ 'Message': 'unlockMinutes must be a whole number from 1 to 60, 5 is used', 'Associated_Function': 'checkConfig()' });
    config.unlockMinutes = 5;
  }
  if (!Number.isInteger(config.remoteDebuggingMinutes) || config.remoteDebuggingMinutes < 5 || config.remoteDebuggingMinutes > 240) {
    log.warn({ 'Message': 'remoteDebuggingMinutes must be a whole number from 5 to 240, 30 is used', 'Associated_Function': 'checkConfig()' });
    config.remoteDebuggingMinutes = 30;
  }
  if (!validSearchUrl(config.searchUrl)) {
    log.warn({ 'Message': `searchUrl must start with https:// or http://, have a host without user:password@ and contain {q} after the host, ${DEFAULT_SEARCH_URL} is used`, 'Associated_Function': 'checkConfig()' });
    config.searchUrl = DEFAULT_SEARCH_URL;
  }
  checkAllowedHosts();
  config.showUiDuringCalls = config.showUiDuringCalls === true;
  config.restoreUiOnStandby = config.restoreUiOnStandby === true;
  return checkPanelPin(config.pin, log);
}

//The macro parts that need a valid PIN: widgets, texts, the gate and the panel. Registers the handlers; resolves what main needs next
async function setUpPanel(storage, settings, debugging) {
  //Widget events are listened to from the start; the handlers are registered before the panel exists
  const widgets = createWidgets({ log });
  widgets.start();
  const i18n = createI18n({ texts, overrides: config.texts, language: config.language });
  await i18n.init();
  const kit = createPanelKit(PREFIX);
  //What the device supported at the last start decides when a probe is inconclusive (a row must not come and go)
  let known = {};
  try {
    known = (await storage.read(KEY_SUPPORT)) || {};
  } catch (e) {
    if (!e || e.code !== 'NOT_FOUND') {
      log.error({ 'Error': e, 'Message': 'The remembered capabilities cannot be read', 'Associated_Function': 'setUpPanel()' });
    }
  }
  const { support, record } = await detectSupport(createCapabilities(), known);
  if (JSON.stringify(record) !== JSON.stringify(known)) {
    try {
      await storage.write(KEY_SUPPORT, record);
    } catch (e) {
      log.error({ 'Error': e, 'Message': 'The capabilities cannot be remembered', 'Associated_Function': 'setUpPanel()' });
    }
  }
  if (support.clearWebData) {
    log.info({ 'Message': support.clearWebDataType === undefined ? 'WebEngine DeleteStorage is sent without arguments' : `WebEngine DeleteStorage is sent with Type "${support.clearWebDataType}"`, 'Associated_Function': 'setUpPanel()' });
  }
  const gate = createPinGate({
    feedbackId: PIN_FEEDBACK_ID, pin: config.pin, t: i18n.t, log, storage, unlockWindowMs: config.unlockMinutes * 60000
  });
  const hideAll = support.hideAll ? createHideAll({ settings, storage, log }) : undefined;
  const ui = createUi({ kit, widgets, gate, storage, i18n, log, settings, support, debugging, hideAll });
  //The listeners come before the first reads
  ui.registerHandlers();
  //Remote debugging is read by the debugging module itself
  return { i18n, ui, hideAll, support, keys: Object.keys(PATHS).filter((key) => key !== 'debugging' && Boolean(support[key])) };
}

async function init() {
  const pinOk = checkConfig();
  const storage = createStorage({ storageMacro: STORAGE_MACRO, template: STORAGE_TEMPLATE, localScript: macroName, logValues: false });
  try {
    await storage.memoryInit();
  } catch (e) {
    log.error({ 'Error': e, 'Message': `${STORAGE_MACRO} is not available, the PIN gate stays closed and the panel is saved on every start`, 'Associated_Function': 'init()' });
  }
  const settings = createSettings({ log });
  const debugging = createDebugging({ settings, storage, log });
  let panel;
  if (pinOk) {
    try {
      panel = await setUpPanel(storage, settings, debugging);
    } catch (e) {
      log.error({ 'Error': e, 'Message': 'The panel could not be set up', 'Associated_Function': 'init()' });
    }
  }
  //Remote debugging is always limited in time, with or without a PIN or a panel, and whatever failed before
  try {
    settings.watch(panel ? panel.keys : []);
    settings.watch(['debugging'], { quiet: !(panel && panel.support.debugging) });
    await settings.load(panel ? panel.keys : []);
  } catch (e) {
    log.error({ 'Error': e, 'Message': 'The settings could not be read', 'Associated_Function': 'init()' });
  }
  try {
    await debugging.start();
  } catch (e) {
    log.error({ 'Error': e, 'Message': 'Remote debugging could not be checked', 'Associated_Function': 'init()' });
  }
  if (!pinOk || !panel) {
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
  await panel.ui.loadForeground();
  if (panel.hideAll) {
    await panel.hideAll.start();
  }
  panel.i18n.onChange(() => panel.ui.install());
  await panel.ui.install();
}

init().catch((e) => log.error({ 'Error': e, 'Message': 'Settings_Pro stopped working (fail-safe), the settings of the device are unchanged', 'Associated_Function': 'init()' }));
