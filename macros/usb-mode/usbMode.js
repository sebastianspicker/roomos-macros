//Enabling and disabling USB mode, the saved defaults and the screen share
import xapi from 'xapi';
import { config } from './config.js';
import { CALLS_TIMEOUT_MS, OWN_STOP_WINDOW_MS, RESTORE_RETRY_MS, PIN_REGEX, PIN_MAX_ATTEMPTS, PIN_LOCKOUT_MS, PIN_LOCKOUT_MAX_MS } from './constants.js';
import { SAVED_SETTINGS, MISSING_FALLBACKS, USB_SETTINGS, safeValues, isCriticalSetting, avatarSettings, selfviewMonitorRole, captureConnector, validResolution, validateSetting, looksLikeUsbMode } from './profiles.js';
import { state } from './state.js';
import { publishUsbState, privacyOn } from './bus.js';
import { t } from './i18n.js';
import { mem, storageError } from './storage.js';
import { showPinPrompt, showPinUnlocked, showWelcomePrompt, clearWelcomePrompt, showAlert, setUsbUi, setHideAll, setPanels, setPanelVisibility, listOtherPanels, showSavedHiddenPanels } from './ui.js';
import { sleep, withTimeout, getKey, setKey, attempt, getConfig, applyConfig, queueTransition, currentTransition, isPlainObject, hasOwn } from './xapiUtils.js';

//*****[USB Mode]***********************************/
export async function currentPresentationSource() {
  const instances = await attempt('currentPresentationSource()', 'Reading Conference Presentation LocalInstance',
    () => xapi.Status.Conference.Presentation.LocalInstance.get());
  if (Array.isArray(instances) && instances.length > 0) {
    return instances[0].Source;
  }
  console.debug('No active local presentation found. Defaulting active source to 0');
  return 0;
}

//*****[PIN]***********************************/
export function pinConfigValid() {
  return PIN_REGEX.test(String(config.pinProtection.pin));
}

//The wrong entries and the lockout are kept in the storage, so a restart of the macro does not clear them
const PIN_KEY = 'usbMode_Pin';

function storePinState() {
  mem.write(PIN_KEY, { failures: state.pinFailures, lockouts: state.pinLockouts, lockedUntil: state.pinLockedUntil })
    .catch((e) => console.warn({ 'Error': e, 'Message': 'The PIN lockout cannot be stored', 'Associated_Function': 'storePinState()' }));
}

//Reads the stored lockout at the start. A lockout is cut to the longest one, so a wrong clock cannot lock Enable for good
export async function loadPinState() {
  if (!config.pinProtection.enabled) {
    return;
  }
  let stored;
  try {
    stored = await mem.read(PIN_KEY);
  } catch (e) {
    if (!e || e.code !== 'NOT_FOUND') {
      console.warn({ 'Error': e, 'Message': 'The PIN lockout cannot be read', 'Associated_Function': 'loadPinState()' });
    }
    return;
  }
  if (!isPlainObject(stored)) {
    return;
  }
  const count = (value, max) => (Number.isInteger(value) && value > 0 ? Math.min(value, max) : 0);
  state.pinFailures = count(stored.failures, PIN_MAX_ATTEMPTS - 1);
  state.pinLockouts = count(stored.lockouts, 20);
  if (typeof stored.lockedUntil === 'number' && isFinite(stored.lockedUntil)) {
    state.pinLockedUntil = Math.min(stored.lockedUntil, Date.now() + PIN_LOCKOUT_MAX_MS);
  }
}

export function pinLocked() {
  //A clock that was stepped back must not stretch the lockout beyond its maximum
  state.pinLockedUntil = Math.min(state.pinLockedUntil, Date.now() + PIN_LOCKOUT_MAX_MS);
  return Date.now() < state.pinLockedUntil;
}

function showPinLocked() {
  showAlert('pinLockedTitle', 'pinLockedText', 10);
}

//Resolves like startUsbMode() when USB mode is started, otherwise undefined
export function requestUsbMode() {
  if (!config.pinProtection.enabled) {
    return startUsbMode();
  }
  if (!pinConfigValid()) {
    showAlert('pinConfigInvalidTitle', 'pinConfigInvalidText', 10);
  } else if (pinLocked()) {
    showPinLocked();
  } else {
    showPinPrompt(t('pinTitle'));
  }
  return undefined;
}

//After PIN_MAX_ATTEMPTS wrong entries Enable is locked, 60 s doubling with every further lockout up to 15 min
export function submitPin(text) {
  if (pinLocked()) {
    showPinLocked();
    return undefined;
  }
  if (pinConfigValid() && PIN_REGEX.test(text) && text === String(config.pinProtection.pin)) {
    const dirty = state.pinFailures > 0 || state.pinLockouts > 0;
    state.pinFailures = 0;
    state.pinLockouts = 0;
    if (dirty) {
      storePinState();
    }
    showPinUnlocked();
    return startUsbMode();
  }
  console.debug({ 'Error': PIN_REGEX.test(text) ? 'Incorrect Pin entered' : 'Pin entered is not between 4 and 8 numeric digits' });
  state.pinFailures++;
  if (state.pinFailures < PIN_MAX_ATTEMPTS) {
    storePinState();
    showPinPrompt(t('pinFailTitle'));
    return undefined;
  }
  const lockout = Math.min(PIN_LOCKOUT_MS * Math.pow(2, state.pinLockouts), PIN_LOCKOUT_MAX_MS);
  state.pinFailures = 0;
  state.pinLockouts++;
  state.pinLockedUntil = Date.now() + lockout;
  storePinState();
  console.warn({ 'Message': `Too many wrong PIN entries, USB mode is locked for ${lockout / 1000} seconds` });
  showPinLocked();
  return undefined;
}

//A call that runs, rings or is being dialled. A status that cannot be read counts as no call, or USB mode could never start
async function callRunning() {
  for (const name of ['NumberOfActiveCalls', 'NumberOfInProgressCalls']) {
    const calls = await withTimeout(xapi.Status.SystemUnit.State[name].get(), CALLS_TIMEOUT_MS, `Status SystemUnit State ${name}`).catch((e) => {
      console.debug({ 'Error': e, 'Message': `SystemUnit State ${name} cannot be read`, 'Associated_Function': 'callRunning()' });
    });
    if (Number(calls) > 0) {
      return true;
    }
  }
  return false;
}

//Resolves false when the presentation could not be started, so the caller can wait for the HDMI signal
export function startUsbMode() {
  if (state.usbActive) {
    return currentTransition();
  }
  //Privacy owns the microphones and Do Not Disturb: USB mode would store them as the room defaults and put them back afterwards
  if (privacyOn()) {
    showAlert('privacyActiveTitle', 'privacyActiveText', 10);
    return undefined;
  }
  state.usbActive = true;
  state.usbSession++;
  const session = state.usbSession;
  const isCurrent = () => state.usbSession === session && state.usbActive;
  //Nothing was changed yet. Another macro may have asked meanwhile and got "on" as the answer, so the state is published
  const refuse = (title, text) => {
    state.usbActive = false;
    publishUsbState();
    showAlert(title, text, 10);
  };
  return queueTransition('Enabling USB mode', async () => {
    //USB mode unmutes the microphones and presents the laptop, both would go into the call
    const inCall = await callRunning();
    if (!isCurrent()) {
      return undefined;
    }
    if (inCall) {
      refuse('callActiveTitle', 'callActiveText');
      return undefined;
    }
    //Again: it may have been switched on while this start waited
    if (privacyOn()) {
      refuse('privacyActiveTitle', 'privacyActiveText');
      return undefined;
    }
    publishUsbState();
    let saved;
    try {
      saved = await saveDefaults();
      if (!isCurrent()) {
        return undefined;
      }
      state.touchedSession = session;
      await markUsbModeOn();
    } catch (e) {
      //Only this session: a Disable and a new Enable pressed meanwhile own the state now
      if (state.usbSession === session) {
        //Nothing was changed yet, so the button "Meeting on my laptop" can simply be pressed again
        state.usbActive = false;
        publishUsbState();
        showAlert('storageErrorTitle', 'storageErrorText', 30);
      }
      throw e;
    }
    //The queue gave up on this transition (timeout) and later ones may be running: do not apply USB mode in parallel
    if (!isCurrent()) {
      return undefined;
    }
    await setUsbUi(true);
    const { shared, failed, camera } = await runUsbMode(saved);
    if (!camera || !await criticalSettingsApplied(saved, failed)) {
      //Only this session: a Disable (and a new Enable) pressed meanwhile has its own transition
      if (state.usbActive && state.usbSession === session) {
        //Not awaited: the restore is queued after this transition
        stopUsbMode({ stopPresentation: !config.continuousShare });
        showAlert('usbFailedTitle', 'usbFailedText', 30);
      }
      return undefined;
    }
    return shared;
  });
}

//A setting USB mode cannot work without that failed is tried once more; false when it still fails. After a retry that
//worked the camera image is set again, as it must come last
async function criticalSettingsApplied(saved, failed) {
  const critical = failed.filter(isCriticalSetting);
  if (critical.length === 0) {
    return true;
  }
  const values = new Map([...USB_SETTINGS[state.profile](saved), ...USB_SETTINGS.all(saved)]);
  await sleep(1000);
  const still = await applyConfig(critical.map(path => [path, values.get(path)]), 'startUsbMode()');
  if (still.length > 0) {
    console.error({ 'Message': 'USB mode cannot work without these settings, it ends', 'Settings': still, 'Associated_Function': 'startUsbMode()' });
    return false;
  }
  await setUsbSelfview();
  return true;
}

//stopPresentation is queued with the restore, so a Disable pressed while USB mode is still starting
//stops the presentation that start-up shares, not one that is not running yet
export function stopUsbMode({ stopPresentation = false } = {}) {
  if (!state.usbActive) {
    return currentTransition();
  }
  state.usbActive = false;
  publishUsbState();
  const session = state.usbSession;
  return queueTransition('Disabling USB mode', async () => {
    //Ended while the start was still checking: the stored defaults are those of an earlier session
    if (state.touchedSession !== session) {
      return;
    }
    const failedSettings = [];
    clearWelcomePrompt();
    try {
      await setUsbUi(false);
      await runDefaults(undefined, failedSettings);
    } catch (e) {
      //USB mode stays off: the room UI is shown again so the room stays usable
      console.error({ 'Error': e, 'Message': 'Restoring the default configuration failed', 'Associated_Function': 'stopUsbMode()' });
      //HideAll is only reset when the original was not True
      if (!state.savedDefaults || state.savedDefaults.userInterface_HideAll !== 'True') {
        await setHideAll(false);
      }
      await setPanels(false);
    }
    if (stopPresentation) {
      //Enable is visible again by now; the stop event must not end a USB mode that was enabled in the meantime.
      //Only a running presentation sends that event, otherwise a later, real stop would be ignored
      if (Number(state.activeSource) !== 0) {
        state.ownStopUntil = Date.now() + OWN_STOP_WINDOW_MS;
      }
      await attempt('stopUsbMode()', 'Presentation Stop', () => xapi.Command.Presentation.Stop());
    }
    if (failedSettings.length > 0) {
      //Not awaited: one more try of the failed settings later, unless a new session changed the room meanwhile (its stop schedules its own)
      sleep(RESTORE_RETRY_MS).then(() => queueTransition('Retrying the restore', async () => {
        if (state.touchedSession === session) {
          if ((await applyConfig(failedSettings, 'stopUsbMode()')).length === 0) {
            await mem.write('usbMode_Status', { state: false, fts: false });
          }
        }
      }));
    }
  });
}

//Resolution of the capture output, only when config.captureOutputResolution is set and valid
function captureResolutionPath() {
  if (!config.captureOutputResolution || !validResolution(config.captureOutputResolution)) {
    return undefined;
  }
  return `Video Output Connector ${captureConnector(state.profile, state.platform, config.sx80_Mx700_800_selfviewOutput)} Resolution`;
}

//[key in saved_Defaults, xConfiguration path] of the capture output resolution; empty when it is left untouched
function captureSavedSettings() {
  const path = captureResolutionPath();
  return path ? [['outputResolution_capture', path]] : [];
}

//The capture output resolution of the saved defaults, on the connector it was read from: it is restored also when
//captureOutputResolution was taken out of the configuration meanwhile
function storedCaptureSettings(saved) {
  if (saved.outputResolution_capture === undefined) {
    return [];
  }
  const connector = [2, 3].includes(saved.outputResolution_connector) ? saved.outputResolution_connector
    : captureConnector(state.profile, state.platform, config.sx80_Mx700_800_selfviewOutput);
  return [['outputResolution_capture', `Video Output Connector ${connector} Resolution`]];
}

//[key in saved_Defaults, xConfiguration path] of every setting USB mode saves for the current profile
export function savedSettings() {
  return [...SAVED_SETTINGS[state.profile], ...SAVED_SETTINGS.all, ...captureSavedSettings()];
}

//xConfiguration path -> live value of every saved setting; undefined when it could not be read
export async function readLiveConfig() {
  const current = {};
  for (const [, path] of savedSettings()) {
    current[path] = await getConfig(path, 'readLiveConfig()');
  }
  return current;
}

//Resolves undefined only when no defaults are stored (not found). A storage error or an entry that is not an
//object is thrown, so it never looks like "no stored defaults"
export async function readSavedDefaults() {
  let stored;
  try {
    stored = await mem.read('usbMode_Defaults');
  } catch (e) {
    if (e && e.code === 'NOT_FOUND') {
      console.warn({ 'Error': e, 'Message': 'No saved defaults found', 'Associated_Function': 'readSavedDefaults()' });
      return undefined;
    }
    throw e;
  }
  if (!isPlainObject(stored)) {
    throw storageError(`The stored defaults of "${mem.localScript}" are not an object`);
  }
  const saved = isPlainObject(stored.defaults) ? stored.defaults.saved_Defaults : undefined;
  if (saved === undefined) {
    console.warn({ 'Message': 'No saved defaults found', 'Associated_Function': 'readSavedDefaults()' });
    return undefined;
  }
  if (!isPlainObject(saved)) {
    throw storageError(`The stored saved_Defaults of "${mem.localScript}" are not an object`);
  }
  return saved;
}

//Only a status that is not stored counts as complete; a storage error is thrown
async function restoreWasIncomplete() {
  let status;
  try {
    status = await mem.read('usbMode_Status');
  } catch (e) {
    if (e && e.code === 'NOT_FOUND') {
      return false;
    }
    throw e;
  }
  return Boolean(status && status.restoreIncomplete);
}

export async function saveDefaults() {
  const saved = {};
  const current = await readLiveConfig();
  for (const [key, path] of savedSettings()) {
    if (current[path] !== undefined) {
      setKey(saved, key, current[path]);
    }
  }
  if (saved.outputResolution_capture !== undefined) {
    saved.outputResolution_connector = captureConnector(state.profile, state.platform, config.sx80_Mx700_800_selfviewOutput);
  }
  const selfview = await attempt('saveDefaults()', 'Reading Video Selfview', () => xapi.Status.Video.Selfview.get());
  if (selfview) {
    saved.selfView = {
      fullscreenMode: selfview.FullscreenMode,
      onMonitorRole: selfview.OnMonitorRole,
      pipPosition: selfview.PIPPosition,
      mode: selfview.Mode
    };
  }
  const doNotDisturb = await attempt('saveDefaults()', 'Reading Conference DoNotDisturb', () => xapi.Status.Conference.DoNotDisturb.get());
  if (doNotDisturb !== undefined) {
    saved.doNotDisturb = doNotDisturb;
  }
  const micMute = await attempt('saveDefaults()', 'Reading Audio Microphones Mute', () => xapi.Status.Audio.Microphones.Mute.get());
  if (micMute !== undefined) {
    saved.micMute = micMute;
  }
  if (config.hideCustomPanels.inUsbMode === 'all') {
    const hiddenPanels = await listOtherPanels();
    if (hiddenPanels.length > 0) {
      saved.hiddenPanels = hiddenPanels;
    }
  }
  //The room is still (or again) configured for USB mode: the live values are not the originals
  const inUsbMode = looksLikeUsbMode(state.profile, current);
  if (inUsbMode || await restoreWasIncomplete()) {
    const stored = await readSavedDefaults();
    if (stored && !inUsbMode) {
      //Only a part was not restored: a value that USB mode left behind comes from the stored defaults, any other one is what the
      //room uses now, perhaps changed since then
      const usbValues = new Map([...USB_SETTINGS[state.profile](stored), ...USB_SETTINGS.all(stored),
        ...avatarSettings(state.profile, undefined, false, config.touchAvatarCorrection),
        ['UserInterface Features HideAll', 'True'], ...captureSavedSettings().map(([, path]) => [path, config.captureOutputResolution])]);
      //A restore that could not read the defaults set the safe values: they are no choice of the room either
      const safe = safeValues(state.profile);
      for (const [key, path] of savedSettings()) {
        const original = getKey(stored, key);
        const leftBehind = [usbValues.get(path), safe[path]].some((value) => value !== undefined && value === current[path]);
        if (original !== undefined && leftBehind) {
          setKey(saved, key, original);
        }
      }
    } else if (stored) {
      console.warn({ 'Message': 'The room still looks like USB mode, the stored defaults are kept', 'Associated_Function': 'saveDefaults()' });
      state.savedDefaults = stored;
      return stored;
    } else {
      console.warn({ 'Message': 'The room still looks like USB mode and no defaults are stored, saving safe values', 'Associated_Function': 'saveDefaults()' });
      const safe = safeValues(state.profile);
      for (const [key, path] of savedSettings()) {
        if (safe[path] !== undefined) {
          setKey(saved, key, safe[path]);
        }
      }
    }
  }
  await mem.write('usbMode_Defaults', {
    'info': {
      'platform': state.platform,
      'compatibilityLevel': state.profile
    },
    'defaults': {
      'info': 'defaults collected every time USB mode is enabled. The "saved_Defaults" the most recent defaults found for USB mode.',
      'saved_Defaults': saved
    }
  });
  console.debug({ 'saved_Defaults': saved });
  state.savedDefaults = saved;
  return saved;
}

//saved: the defaults saveDefaults() just stored; share: false runs without starting a presentation (first time setup).
//Resolves { shared, failed, camera }: shared is false when the presentation could not be started, failed lists the
//settings that could not be set, camera is false when the laptop gets no camera picture
export async function runUsbMode(saved, { share = true } = {}) {
  console.log('Entering USB Mode, loading USB mode configuration');
  showWelcomePrompt();
  const failed = await applyConfig([...USB_SETTINGS[state.profile](saved), ...captureSavedSettings().map(([, path]) => [path, config.captureOutputResolution])], 'runUsbMode()');
  let shared = true;
  if (share) {
    await sleep(100);
    shared = await shareScreen();
  }
  await sleep(100);
  failed.push(...await applyConfig(USB_SETTINGS.all(saved), 'runUsbMode()'));
  const camera = await startUsbSession();
  return { shared, failed, camera };
}

//Stored before USB mode changes anything (the UI included), so a restart in the middle of enabling
//finds USB mode on and restores the saved defaults instead of leaving a half-enabled room
export function markUsbModeOn() {
  return mem.write('usbMode_Status', { state: true, fts: false });
}

//The parts of USB mode that do not survive a reboot. Resolves false when the camera image cannot be shown on the capture output
export async function startUsbSession() {
  await attempt('startUsbSession()', 'Conference DoNotDisturb Activate', () => xapi.Command.Conference.DoNotDisturb.Activate({ Timeout: 1440 }));
  await attempt('startUsbSession()', 'Audio VuMeter Start', () => xapi.Command.Audio.VuMeter.Start({ ConnectorId: 2, ConnectorType: 'Microphone' }));
  //Users mute in Zoom/Teams; HideAll hides the room mute button, so a muted room would stay muted
  await attempt('startUsbSession()', 'Audio Microphones Unmute', () => xapi.Command.Audio.Microphones.Unmute());
  await applyAvatarCorrection(false);
  await sleep(500);
  //Changing self-view should always run last, it is the camera image sent to the USB capture device
  if (await setUsbSelfview()) {
    return true;
  }
  await sleep(1000);
  return setUsbSelfview();
}

//The camera image on the capture output; set after the share, also again when the presentation is back after a dropout.
//Resolves true when the device took it
export function setUsbSelfview() {
  return attempt('setUsbSelfview()', 'Video Selfview Set', () => xapi.Command.Video.Selfview.Set({
    Mode: 'On',
    FullscreenMode: 'On',
    OnMonitorRole: selfviewMonitorRole(state.profile, state.platform, config.sx80_Mx700_800_selfviewOutput)
  }).then(() => true)).then(Boolean);
}

//Takes the room out of USB mode when the original values are unknown: room UI visible, microphones off the
//line output, camera image off output 2
export async function applySafeRestore() {
  console.warn({ 'Message': 'Applying the safe default configuration', 'Associated_Function': 'applySafeRestore()' });
  const safe = safeValues(state.profile);
  const failed = await applyConfig(Object.keys(safe).map(path => [path, safe[path]]), 'applySafeRestore()');
  await attempt('applySafeRestore()', 'Video Selfview Set', () => xapi.Command.Video.Selfview.Set({ Mode: 'Off', FullscreenMode: 'Off' }));
  await attempt('applySafeRestore()', 'Conference DoNotDisturb Deactivate', () => xapi.Command.Conference.DoNotDisturb.Deactivate());
  await attempt('applySafeRestore()', 'Audio VuMeter Stop', () => xapi.Command.Audio.VuMeter.Stop({ ConnectorId: 2, ConnectorType: 'Microphone' }));
  //The original is unknown; On is the device default
  if (state.profile === 'room55' && await getConfig('Audio Output HDMI 2 Mode', 'applySafeRestore()') === 'Off') {
    failed.push(...await applyConfig([['Audio Output HDMI 2 Mode', 'On']], 'applySafeRestore()'));
  }
  await showSavedHiddenPanels();
  return failed;
}

async function markRestoreIncomplete() {
  console.error({ 'Message': 'The default configuration could not be fully restored', 'Associated_Function': 'runDefaults()' });
  showAlert('restoreIncompleteTitle', 'restoreIncompleteText', 30);
  await mem.write('usbMode_Status', { state: false, fts: false, restoreIncomplete: true });
}

//Resolves true when everything was restored.
//saved: the defaults to restore; without it the stored defaults are used, else the copy kept in state.savedDefaults.
//Missing defaults, or storage that cannot be read, never throw, the safe configuration is applied instead.
//failedSettings (optional array) receives the [path, value] pairs that still failed
export async function runDefaults(saved, failedSettings = []) {
  console.log('Exiting USB mode, loading system default system configuration');
  if (!saved) {
    try {
      saved = await readSavedDefaults();
    } catch (e) {
      console.error({ 'Error': e, 'Message': 'The saved defaults cannot be read, the copy of this session is used', 'Associated_Function': 'runDefaults()' });
    }
    saved = saved || state.savedDefaults;
  }
  if (!saved) {
    console.error({ 'Message': 'No saved defaults, the original configuration is unknown', 'Associated_Function': 'runDefaults()' });
    await applySafeRestore();
    await markRestoreIncomplete();
    return false;
  }
  //A fallback for a value that was not saved is only used where the device has the setting: a path it lacks (undefined
  //here) is left out, otherwise every restore would fail on it
  const missing = {};
  for (const [path, fallback] of Object.entries(MISSING_FALLBACKS[state.profile] || {})) {
    missing[path] = await getConfig(path, 'runDefaults()') === undefined ? undefined : fallback;
  }
  const safe = safeValues(state.profile);
  //hzOffset_1 is saved for USB mode but never changed by it, so it is left as it is.
  //Invalid or missing values fall back to the safe values, without one the setting is skipped
  const restore = (settings, fallbacks = {}) => settings
    .filter(([key]) => key !== 'hzOffset_1')
    .map(([key, path]) => {
      const stored = getKey(saved, key);
      const value = validateSetting(path, stored);
      if (value === undefined && stored !== undefined) {
        console.warn({ 'Message': `Saved value ${JSON.stringify(stored)} for "${path}" is invalid`, 'Associated_Function': 'runDefaults()' });
      }
      if (value === undefined && stored === undefined && hasOwn(fallbacks, path)) {
        return fallbacks[path] === undefined ? undefined : [path, fallbacks[path]];
      }
      return [path, value === undefined ? safe[path] : value];
    })
    .filter(Boolean);
  const profileSettings = restore([...SAVED_SETTINGS[state.profile], ...storedCaptureSettings(saved)], missing);
  const allSettings = restore(SAVED_SETTINGS.all);
  //Each value may be plausible on its own while together they describe USB mode (saved while the room was in it):
  //the UI and the microphones on the line output then get the safe values
  const restoredValues = {};
  [...profileSettings, ...allSettings].forEach(([path, value]) => { restoredValues[path] = value; });
  if (looksLikeUsbMode(state.profile, restoredValues)) {
    console.warn({ 'Message': 'The saved defaults describe USB mode, the safe values are restored instead', 'Associated_Function': 'runDefaults()' });
    [profileSettings, allSettings].forEach(settings => settings.forEach((setting) => {
      if (safe[setting[0]] !== undefined) {
        setting[1] = safe[setting[0]];
      }
    }));
  }
  let failed = await applyConfig(profileSettings, 'runDefaults()');
  await sleep(100);
  failed.push(...await applyConfig(allSettings, 'runDefaults()'));
  if (failed.length > 0) {
    const settings = [...profileSettings, ...allSettings];
    await sleep(1000);
    failed = await applyConfig(settings.filter(([path]) => failed.includes(path)), 'runDefaults()');
  }
  if (saved.doNotDisturb !== 'Active') {
    await attempt('runDefaults()', 'Conference DoNotDisturb Deactivate', () => xapi.Command.Conference.DoNotDisturb.Deactivate());
  }
  await attempt('runDefaults()', 'Audio VuMeter Stop', () => xapi.Command.Audio.VuMeter.Stop({ ConnectorId: 2, ConnectorType: 'Microphone' }));
  if (saved.micMute === 'On') {
    await attempt('runDefaults()', 'Audio Microphones Mute', () => xapi.Command.Audio.Microphones.Mute());
  }
  if (Array.isArray(saved.hiddenPanels)) {
    for (const panelId of saved.hiddenPanels) {
      await setPanelVisibility(panelId, 'Auto');
    }
  }
  await applyAvatarCorrection(true);
  await sleep(500);
  //Changing self-view should always run last
  let selfview = { Mode: 'Off', FullscreenMode: 'Off' };
  if (saved.selfView) {
    selfview = {
      Mode: saved.selfView.mode,
      FullscreenMode: saved.selfView.fullscreenMode,
      OnMonitorRole: saved.selfView.onMonitorRole,
      PIPPosition: saved.selfView.pipPosition
    };
    Object.keys(selfview).forEach(key => selfview[key] === undefined && delete selfview[key]);
  }
  await attempt('runDefaults()', 'Video Selfview Set', () => xapi.Command.Video.Selfview.Set(selfview));
  if (failed.length > 0) {
    failedSettings.push(...[...profileSettings, ...allSettings].filter(([path]) => failed.includes(path)));
    console.error({ 'Message': 'Restoring failed for these settings', 'Settings': failed, 'Associated_Function': 'runDefaults()' });
    await markRestoreIncomplete();
    return false;
  }
  await mem.write('usbMode_Status', { state: false, fts: false });
  return true;
}

//Resolves true when Presentation Start succeeded
export async function shareScreen() {
  const defaultSource = await getConfig('Video Presentation DefaultSource', 'shareScreen()');
  let started;
  if (config.screenShareMode === 'auto' && Number(state.activeSource) !== 0) {
    started = await attempt('shareScreen()', 'Presentation Start', () => xapi.Command.Presentation.Start({ ConnectorId: state.activeSource }).then(() => true));
    console.info({ 'Message': `screenShareMode set to "auto". active input found, sharing: ${state.activeSource}` });
  } else {
    started = await attempt('shareScreen()', 'Presentation Start', () => xapi.Command.Presentation.Start().then(() => true));
    console.info({ 'Message': `screenShareMode set to "${config.screenShareMode}", sharing system default source: ${defaultSource}` });
  }
  return Boolean(started);
}

export async function applyAvatarCorrection(defaultMode) {
  const monitors = await getConfig('Video Monitors', 'applyAvatarCorrection()');
  await applyConfig(avatarSettings(state.profile, monitors, defaultMode, config.touchAvatarCorrection), 'applyAvatarCorrection()');
}
