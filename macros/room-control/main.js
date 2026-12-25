//Entry point: the Room_Control panel with volume, selfview, standby, SpeakerTrack and scenes
import { config } from './config.js';
import { createStorage } from '../shared/storage.js';
import { createI18n } from '../shared/i18n.js';
import { createLogger } from '../shared/log.js';
import { createPanelKit } from '../shared/panel.js';
import { createWidgets } from '../shared/widgets.js';
import { createCapabilities } from '../shared/capabilities.js';
import { createPinGate, PIN_REGEX } from '../shared/pin.js';
import { createBus, TOPICS } from '../shared/bus.js';
import { isPlainObject } from '../shared/xapi.js';
import { createSupported } from '../shared/camera.js';
import { texts } from './texts.js';
import { macroName, STORAGE_MACRO, STORAGE_TEMPLATE, PREFIX, LOCATIONS, PIN_FEEDBACK_ID } from './constants.js';
import { createLive } from './live.js';
import * as commands from './commands.js';
import { normalizeScenes, createSceneRunner } from './scenes.js';
import { createLecture } from './lecture.js';
import { createUi } from './ui.js';

const log = createLogger(macroName);
const ROW_KEYS = ['volume', 'selfview', 'standby', 'speakerTrack'];

//A wrong value in the configuration falls back to the default instead of breaking the panel
function checkConfig() {
  if (!LOCATIONS.includes(config.location)) {
    log.warn({ 'Message': `location "${config.location}" is not valid, 'HomeScreen' is used`, 'Associated_Function': 'checkConfig()' });
    config.location = 'HomeScreen';
  }
  if (typeof config.icon !== 'string' || !/^[A-Za-z0-9_-]+$/.test(config.icon)) {
    log.warn({ 'Message': `icon "${config.icon}" is not valid, 'Sliders' is used`, 'Associated_Function': 'checkConfig()' });
    config.icon = 'Sliders';
  }
  if (!isPlainObject(config.rows)) {
    log.warn({ 'Message': 'rows must be an object, all rows are shown', 'Associated_Function': 'checkConfig()' });
    config.rows = {};
  }
  //Only false leaves a row out
  config.rows = Object.fromEntries(ROW_KEYS.map((key) => [key, config.rows[key] !== false]));
  const range = config.volumeRange;
  const valid = isPlainObject(range) && Number.isInteger(range.min) && Number.isInteger(range.max) && range.min >= 0 && range.max <= 100 && range.min < range.max;
  if (!valid) {
    log.warn({ 'Message': 'volumeRange must be { min, max } with 0 <= min < max <= 100, 0 to 100 is used', 'Associated_Function': 'checkConfig()' });
    config.volumeRange = { min: 0, max: 100 };
  }
  if (!Number.isInteger(config.doNotDisturbMinutes) || config.doNotDisturbMinutes < 1 || config.doNotDisturbMinutes > 1440) {
    log.warn({ 'Message': 'doNotDisturbMinutes must be a whole number from 1 to 1440, 1440 is used', 'Associated_Function': 'checkConfig()' });
    config.doNotDisturbMinutes = 1440;
  }
  //A PIN that is set but not 4 to 8 digits keeps the scenes locked (fail-closed); the value of the PIN is never logged
  if (typeof config.scenesPin === 'number') {
    config.scenesPin = String(config.scenesPin);
  } else if (config.scenesPin === undefined || config.scenesPin === null) {
    config.scenesPin = '';
  } else if (typeof config.scenesPin !== 'string') {
    config.scenesPin = 'invalid';
  }
  if (config.scenesPin !== '' && !PIN_REGEX.test(config.scenesPin)) {
    log.error({ 'Message': 'scenesPin must be 4 to 8 digits as text (for example \'1234\'), so the scenes stay locked', 'Associated_Function': 'checkConfig()' });
  }
}

//The range of the slider: volumeRange, narrowed to what the device allows (the range of Audio DefaultVolume is used for Audio Volume)
async function resolveRange(caps) {
  const range = { min: config.volumeRange.min, max: config.volumeRange.max };
  const space = await caps.valueSpace('Audio DefaultVolume');
  if (space && space.type === 'Integer') {
    const min = Math.max(range.min, space.min);
    const max = Math.min(range.max, space.max);
    if (min < max) {
      return { min, max };
    }
    log.warn({ 'Message': `volumeRange ${range.min} to ${range.max} does not fit the device range ${space.min} to ${space.max}, the device range is used`, 'Associated_Function': 'resolveRange()' });
    return { min: space.min, max: space.max };
  }
  return range;
}

async function init() {
  checkConfig();
  //Widget events are listened to from the start; the handlers are registered before the panel exists
  const widgets = createWidgets({ log });
  widgets.start();
  const storage = createStorage({ storageMacro: STORAGE_MACRO, template: STORAGE_TEMPLATE, localScript: macroName, logValues: false });
  try {
    await storage.memoryInit();
  } catch (e) {
    log.error({ 'Error': e, 'Message': `${STORAGE_MACRO} is not available, the panel is saved on every start`, 'Associated_Function': 'init()' });
  }
  const i18n = createI18n({ texts, overrides: config.texts, language: config.language });
  await i18n.init();
  const kit = createPanelKit(PREFIX);
  const caps = createCapabilities();
  const live = createLive({ log });
  //The listeners of the live state come before its first read
  await live.start();
  const { supported, init: initSupported, update: updateSupported } = createSupported(caps, live.snapshot);
  await initSupported();
  const range = await resolveRange(caps);
  const scenes = normalizeScenes(config.scenes, log);
  const pinGate = config.scenesPin === '' ? undefined : createPinGate({ feedbackId: PIN_FEEDBACK_ID, pin: config.scenesPin, t: i18n.t, log, storage });
  //The lecture is created before the runner and the ui, which it needs later: it asks them through these functions
  //The bus is only used to send (the End button asks Room_Reset for a reset), so it does not listen
  const bus = createBus({ from: macroName, log });
  //Camera_Control must not switch SpeakerTrack on again at the end of its own pause when the user or a scene decided here
  const setSpeakerTrack = async (on) => {
    const ok = await commands.setSpeakerTrack(on);
    if (ok) {
      bus.publish(TOPICS.TRACKING_SET, { on });
    }
    return ok;
  };
  const lecture = createLecture({
    scenes,
    snapshot: live.snapshot,
    i18n,
    bus,
    log,
    isBusy: () => runner.isBusy(),
    highlightedId: () => ui.currentSceneId()
  });
  const runner = createSceneRunner({ scenes, range, supported, snapshot: live.snapshot, i18n, pinGate, log, onApplied: lecture.onApplied, setSpeakerTrack });
  const ui = createUi({ kit, widgets, storage, i18n, log, snapshot: live.snapshot, refresh: live.refresh, range, supported, updateSupported, scenes, runner, lecture, setSpeakerTrack });
  ui.registerHandlers();
  ui.watchPages();
  live.onChange(ui.onLive);
  i18n.onChange(() => ui.rebuild());
  await ui.rebuild();
}

init().catch((e) => log.error({ 'Error': e, 'Message': 'Room_Control stopped working (fail-safe), the settings of the device are unchanged', 'Associated_Function': 'init()' }));
