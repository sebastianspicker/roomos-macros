//Start-up: platform detection, UI recovery after a restart, the first time setup and the fail-safe
import xapi from 'xapi';
import { config } from './config.js';
import { macroName, version, connect, PIN_REGEX, EXAMPLE_PIN } from './constants.js';
import { PROFILES, SUPPORTED_PROFILES, NATIVE_USB_DOCS, looksLikeUsbMode, validResolution } from './profiles.js';
import { state } from './state.js';
import { startBus, publishUsbState } from './bus.js';
import { detectLanguage } from './i18n.js';
import { mem, memoryInit } from './storage.js';
import { savePanels, setUsbUi, setHideAll, hideUsbPanels, showSavedHiddenPanels, showSetupAlert, showAlert, showMonitorsAutoAlert, updateLanguage } from './ui.js';
import {
  currentPresentationSource, stopUsbMode, saveDefaults, markUsbModeOn, runUsbMode, startUsbSession, runDefaults,
  applyAvatarCorrection, applySafeRestore, readLiveConfig, readSavedDefaults, loadPinState
} from './usbMode.js';
import { sleep, attempt, getConfig, configNode, queueTransition, withTimeout } from './xapiUtils.js';

const STATUS_READ_ATTEMPTS = 3;
const READ_RETRY_MS = 2000;
//A read at the start that does not answer would keep init() pending for good
const START_READ_TIMEOUT_MS = 15000;
const NATIVE_PASSTHROUGH_PATH = 'Video Output HDMI Passthrough Allowed';

//*****[Init]***********************************/
export async function init() {
  try {
    await begin();
  } finally {
    //The state is recovered (or the start gave up), so the first answer to a query is correct
    startBus();
  }
}

async function begin() {
  state.language = await detectLanguage();
  await memoryInit();
  await loadPinState();
  const platform = await readPlatform();
  const profile = PROFILES[platform];
  console.log(`System Detected: "${platform}". Assigning the "${profile}" profile for USB Mode`);
  if (!SUPPORTED_PROFILES.includes(profile)) {
    reportUnsupported(platform, profile);
    await failSafe('unsupported-platform');
    return;
  }
  state.platform = platform;
  state.profile = profile;
  if (await monitorsAuto()) {
    await endUsbModeOfLastRun();
    if (await monitorsAuto()) {
      await failSafe('monitors-auto');
      return;
    }
  }
  checkPinConfig();
  checkCaptureResolution();
  if (await nativePassthroughAllowed()) {
    await idleForNativePassthrough();
    return;
  }
  state.activeSource = await currentPresentationSource();
  await recoverUi();
}

const monitorsAuto = async () => await getConfig('Video Monitors', 'init()') === 'Auto';

//One failed read while the device starts must not leave the room without USB mode, or in it
async function readPlatform() {
  for (let tries = 1; ; tries++) {
    try {
      return await withTimeout(xapi.Status.SystemUnit.ProductPlatform.get(), START_READ_TIMEOUT_MS, 'Status SystemUnit ProductPlatform');
    } catch (e) {
      if (tries >= STATUS_READ_ATTEMPTS) {
        throw e;
      }
      console.warn({ 'Error': e, 'Message': 'The platform cannot be read, trying again', 'Associated_Function': 'readPlatform()' });
      await sleep(READ_RETRY_MS);
    }
  }
}

//Video Monitors was set to Auto while USB mode was on: the macro gives up on it, but not before the room has its settings back
async function endUsbModeOfLastRun() {
  try {
    const status = await mem.read('usbMode_Status');
    //After an incomplete restore only a room that is still set for USB mode, as in recoverUi(): the rest was changed since.
    //Video Monitors is Auto here, so the hidden user interface alone counts too
    if (status && (status.state || (status.restoreIncomplete && (await stillUsbConfig() || await getConfig('UserInterface Features HideAll', 'init()') === 'True')))) {
      await runDefaults(await readSavedDefaultsOrLog('init()'));
    }
  } catch (e) {
    if (!e || e.code !== 'NOT_FOUND') {
      console.error({ 'Error': e, 'Message': 'The last state of USB mode cannot be restored', 'Associated_Function': 'init()' });
    }
  }
}

export function reportUnsupported(platform, profile) {
  const report = {
    'Error': `This system "${platform}" is not compatible with "${macroName}"`,
    'Message': {
      'NOTE': 'USB mode will be deactivated. The UI will not populate and/or be removed',
      'TIP': `Please contact your Cisco Rep, Vendor Partner, Admin or review the Installation Material for USB mode version ${version}`,
      'Connect': connect
    }
  };
  if (profile === 'native') {
    report.Message.Reason = `The "${platform}" supports USB Passthrough functionality Natively. No need to add 3rd party hardware`;
    report.Message.Documentation = NATIVE_USB_DOCS[platform] || '';
  }
  console.warn(report);
}

export function checkPinConfig() {
  if (config.pinProtection.enabled && !PIN_REGEX.test(String(config.pinProtection.pin))) {
    console.error({
      'Error': 'Pin set at the top of this script under configuration has failed the regex check',
      'TIP': 'Make sure the pin set in this file is a string of 4 to 8 numeric digits, e.g. \'0123\'',
      'Connect': connect
    });
  } else if (config.pinProtection.enabled && String(config.pinProtection.pin) === EXAMPLE_PIN) {
    console.warn({ 'Message': `The PIN is still the example "${EXAMPLE_PIN}" that anybody can read, choose your own` });
  }
}

export function checkCaptureResolution() {
  if (config.captureOutputResolution && !validResolution(config.captureOutputResolution)) {
    console.warn({ 'Message': `captureOutputResolution "${config.captureOutputResolution}" is ignored, use 'Auto' or e.g. '1920_1080_60'` });
  }
}

//*****[Native HDMI passthrough]***********************************/
//Cisco's "Call from laptop" uses the same converter and outputs, so the macro stays idle while it is on.
//A configuration that cannot be read counts as not available
async function nativePassthroughAllowed() {
  try {
    return await withTimeout(configNode(NATIVE_PASSTHROUGH_PATH).get(), START_READ_TIMEOUT_MS, NATIVE_PASSTHROUGH_PATH) === 'True';
  } catch (e) {
    console.debug({ 'Message': `${NATIVE_PASSTHROUGH_PATH} cannot be read, USB mode starts as usual`, 'Error': e });
    return false;
  }
}

//The room microphones are still on the line output
function micOnLineOut(current) {
  return current['Audio Output Line 1 OutputType'] === 'Microphone' && current['Audio Output Line 1 Mode'] === 'On';
}

//The stored defaults, or undefined when they are not stored or cannot be read (logged)
async function readSavedDefaultsOrLog(context) {
  try {
    return await readSavedDefaults();
  } catch (e) {
    console.error({ 'Error': e, 'Message': 'The saved defaults cannot be read', 'Associated_Function': context });
    return undefined;
  }
}

//A USB configuration that is still on (e.g. USB mode was on before the native mode was enabled) is restored first
async function restoreForNativePassthrough() {
  try {
    if (looksLikeUsbMode(state.profile, await readLiveConfig())) {
      const saved = await readSavedDefaultsOrLog('restoreForNativePassthrough()') || state.savedDefaults;
      if (saved) {
        await runDefaults(saved);
      } else {
        await applySafeRestore();
      }
    }
  } catch (e) {
    console.error({ 'Error': e, 'Message': 'Restoring before the native HDMI passthrough failed', 'Associated_Function': 'restoreForNativePassthrough()' });
  }
}

async function idleForNativePassthrough() {
  state.nativePassthrough = true;
  state.ready = false;
  console.warn({ 'Message': `The native HDMI passthrough ("${NATIVE_PASSTHROUGH_PATH}: True") is in use, USB mode stays idle`, 'Associated_Function': 'init()' });
  await restoreForNativePassthrough();
  await hideUsbPanels();
}

//Configuration change at runtime. True: an active USB mode ends with a restore and the panels are hidden
export function onNativePassthroughChange(value) {
  if (value !== 'True') {
    if (state.nativePassthrough) {
      console.log({ 'Message': 'The native HDMI passthrough is off again. Restart the macros to use USB mode again' });
    }
    return undefined;
  }
  state.nativePassthrough = true;
  state.ready = false;
  console.warn({ 'Message': `The native HDMI passthrough ("${NATIVE_PASSTHROUGH_PATH}: True") was turned on, USB mode ends and stays idle` });
  const ending = stopUsbMode();
  return ending.then(() => queueTransition('Hiding the USB panels', hideUsbPanels));
}

//The platform could not be read: the stored defaults name the profile they were saved for
async function recallProfile() {
  const stored = await mem.read('usbMode_Defaults').catch(() => undefined);
  if (stored && stored.info && SUPPORTED_PROFILES.includes(stored.info.compatibilityLevel)) {
    state.platform = stored.info.platform;
    state.profile = stored.info.compatibilityLevel;
  }
}

//The macro gives up but leaves the room usable: a USB configuration that no running USB session explains is undone,
//both USB panels are hidden and the admin is told. state.ready stays false, the macro is never deactivated or restarted
export async function failSafe(reason, error) {
  try {
    state.ready = false;
    console.error({ 'Error': error, 'Message': `USB mode is unavailable (${reason})`, 'Associated_Function': 'failSafe()', 'Connect': connect });
    if (reason === 'unsupported-platform') {
      await hideUsbPanels();
      return;
    }
    if (reason === 'monitors-auto') {
      await showMonitorsAutoAlert();
      await hideUsbPanels();
      return;
    }
    //The macro stops handling USB mode, so a session that is still on counts as gone
    state.usbActive = false;
    publishUsbState();
    if (!SUPPORTED_PROFILES.includes(state.profile)) {
      await recallProfile();
    }
    if (SUPPORTED_PROFILES.includes(state.profile)) {
      const current = await readLiveConfig();
      if (looksLikeUsbMode(state.profile, current) || micOnLineOut(current)) {
        await applySafeRestore();
      }
    } else {
      await setHideAll(false);
    }
    await showSavedHiddenPanels();
    await hideUsbPanels();
    await showAlert('storageErrorTitle', 'storageErrorText', 30);
  } catch (e) {
    console.error({ 'Error': e, 'Message': 'The fail-safe failed', 'Associated_Function': 'failSafe()' });
  }
}

//Restores the UI of the last known state, or runs the first time setup when there is none
export async function recoverUi() {
  await savePanels();
  console.log(`Checking USB Mode's last known state...`);
  let status;
  //A save of the storage may be in progress just now, so a failed read is retried before the macro gives up
  for (let tries = 1; ; tries++) {
    try {
      status = await mem.read('usbMode_Status');
      break;
    } catch (e) {
      if (e.code === 'NOT_FOUND') {
        break;
      }
      if (tries >= STATUS_READ_ATTEMPTS) {
        await failSafe('storage', e);
        return;
      }
      await sleep(READ_RETRY_MS);
    }
  }
  if (!status || status.fts) {
    //Without a stored state the live configuration would be saved as the defaults
    if (looksLikeUsbMode(state.profile, await readLiveConfig())) {
      await failSafe('usb-config-without-state');
      return;
    }
    try {
      await firstTimeSetup();
    } catch (e) {
      state.firstTimeSetup = false;
      await attempt('recoverUi()', 'Clearing alert', () => xapi.Command.UserInterface.Message.Alert.Clear());
      await failSafe('first-time-setup', e);
      return;
    }
  } else {
    state.usbActive = Boolean(status.state);
    //The first answer to a query is right from here on, before the restore work below; the start publishes the state itself
    if (!startBus()) {
      publishUsbState();
    }
    if (status.restoreIncomplete) {
      await retryIncompleteRestore();
    }
  }
  if (state.usbActive) {
    await resumeUsbMode();
  } else {
    console.log('USB mode is "disabled", recovering Default UI and applying any UI configuration changes.');
    await applyAvatarCorrection(true);
    await setUsbUi(false);
  }
  //The native passthrough was turned on while the UI was recovered: the panels the recovery showed are hidden again
  if (state.nativePassthrough) {
    state.ready = false;
    //A USB mode that was resumed just now would leave the room without any button
    await stopUsbMode();
    await hideUsbPanels();
    return;
  }
  state.ready = true;
  if (state.languagePending) {
    state.languagePending = false;
    await updateLanguage();
  }
}

async function stillUsbConfig() {
  const current = await readLiveConfig();
  return looksLikeUsbMode(state.profile, current) || micOnLineOut(current);
}

//The last restore did not finish. When the room is still configured for USB mode or the microphones are still on
//the line output, the restore is tried again (its alert and status handling are the ones of runDefaults())
async function retryIncompleteRestore() {
  try {
    if (!await stillUsbConfig()) {
      return;
    }
    console.warn({ 'Message': 'The last restore was incomplete and the room is still configured for USB mode, restoring again', 'Associated_Function': 'recoverUi()' });
    await runDefaults(await readSavedDefaultsOrLog('recoverUi()') || state.savedDefaults);
  } catch (e) {
    console.error({ 'Error': e, 'Message': 'Restoring again after an incomplete restore failed', 'Associated_Function': 'recoverUi()' });
  }
}

//After a macro restart the presentation is still running and USB mode carries on. After a reboot it is not,
//and the session settings (self-view, Do Not Disturb) are gone, so USB mode ends instead of leaving the UI hidden.
//The live configuration is checked before the UI is touched, so the HideAll value is the one USB mode left
export async function resumeUsbMode() {
  state.savedDefaults = await readSavedDefaultsOrLog('resumeUsbMode()');
  const usbConfig = looksLikeUsbMode(state.profile, await readLiveConfig());
  if (Number(state.activeSource) === 0 || !usbConfig) {
    console.warn({ 'Message': 'USB mode was on, but no presentation is running (e.g. after a reboot) or the configuration changed. Restoring the default configuration' });
    await stopUsbMode();
    return;
  }
  console.log('USB mode is "enabled", recovering USB UI and applying any UI configuration changes.');
  await setUsbUi(true);
  if (!await startUsbSession()) {
    stopUsbMode();
    await showAlert('usbFailedTitle', 'usbFailedText', 30);
  }
}

//Runs USB mode once without a presentation and restores the defaults, so the saved defaults and the storage are
//tried before first use. A setting that cannot be set is logged, it does not stop the setup
export async function firstTimeSetup() {
  state.firstTimeSetup = true;
  console.warn({ 'Message': 'First Time Setup Initiated', 'Action': 'Running tests for USB mode..' });
  showSetupAlert();
  await mem.write('usbMode_Status', { state: false, fts: true });
  await setUsbUi(false);
  await applyAvatarCorrection(true);
  await sleep(500);
  const saved = await saveDefaults();
  await markUsbModeOn();
  try {
    await sleep(500);
    const { failed } = await runUsbMode(saved, { share: false });
    if (failed.length > 0) {
      console.error({ 'Message': 'These USB settings could not be set during the test run', 'Settings': failed, 'Associated_Function': 'firstTimeSetup()' });
    }
    await setUsbUi(true);
    await sleep(3000);
    //Reads the defaults back from USB_Mode_Storage, which checks the storage as well
    await runDefaults();
    await setUsbUi(false);
    await sleep(3000);
    //Only finish when the result was stored, otherwise the next start would run the setup again
    const status = await mem.read('usbMode_Status');
    if (status.fts) {
      throw new Error('First Time Setup could not store its result in USB_Mode_Storage');
    }
    //An incomplete restore leaves the room configured for USB mode: the catch restores the in-memory defaults
    if (status.restoreIncomplete) {
      throw new Error('First Time Setup could not restore the default configuration');
    }
  } catch (e) {
    //The room is (partly) in USB mode: restore what was saved at the start of the setup
    await runDefaults(saved).catch((restoreError) => {
      console.error({ 'Error': restoreError, 'Message': 'Restoring after the failed First Time Setup failed', 'Associated_Function': 'firstTimeSetup()' });
    });
    await setUsbUi(false);
    throw e;
  }
  await attempt('firstTimeSetup()', 'Clearing alert', () => xapi.Command.UserInterface.Message.Alert.Clear());
  state.firstTimeSetup = false;
  //Presentation events are ignored during the setup, so the active source is read again
  state.activeSource = await currentPresentationSource();
  console.warn({ 'Message': 'First Time Setup Complete! USB Mode is Ready!' });
}
