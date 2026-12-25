//Entry point: the Camera_Control panel with camera presets, pan/tilt/zoom, an optional composite and pausing of tracking
import { config } from './config.js';
import { createStorage } from '../shared/storage.js';
import { createI18n } from '../shared/i18n.js';
import { createLogger } from '../shared/log.js';
import { createPanelKit } from '../shared/panel.js';
import { createBus, TOPICS } from '../shared/bus.js';
import { createWidgets } from '../shared/widgets.js';
import { createCapabilities } from '../shared/capabilities.js';
import { isPlainObject } from '../shared/xapi.js';
import { configWarn, checkFlags, checkNumbers, checkOneOf, checkIcon } from '../shared/validate.js';
import { texts } from './texts.js';
import { macroName, STORAGE_MACRO, STORAGE_TEMPLATE, PREFIX, LOCATIONS, SPEED_KEY, MAX_PRESETS_LIMIT } from './constants.js';
import { createLive } from './live.js';
import { readCameras } from './cameras.js';
import { createSupported } from '../shared/camera.js';
import { createTracking } from './tracking.js';
import { createUi } from './ui.js';

const log = createLogger(macroName);

//A wrong value in the configuration falls back to the default instead of breaking the panel
function checkConfig() {
  const warn = configWarn(log);
  checkOneOf(config, 'location', LOCATIONS, 'HomeScreenAndCallControls', warn);
  checkIcon(config, 'Camera', warn);
  if (!isPlainObject(config.presetLabels)) {
    warn('presetLabels must be an object, the names of the presets are used');
    config.presetLabels = {};
  }
  checkNumbers(config, [
    ['maxPresets', 20, 1, MAX_PRESETS_LIMIT],
    ['speed', 7, 1, 15],
    ['rampSafetyStopSeconds', 30, 1, 60]
  ], warn);
  checkFlags(config, [['pauseTracking', true]], warn);
  checkNumbers(config, [['resumeTrackingSeconds', 120, 0, 86400]], warn);
  if (!isPlainObject(config.composite)) {
    log.warn({ 'Message': 'composite must be an object, the composite is switched off', 'Associated_Function': 'checkConfig()' });
    config.composite = { enabled: false, layout: 'Equal' };
  }
  config.composite.enabled = config.composite.enabled === true;
  if (typeof config.composite.layout !== 'string' || !/^[A-Za-z0-9_-]+$/.test(config.composite.layout)) {
    log.warn({ 'Message': 'composite.layout must be a text such as \'Equal\', \'Equal\' is used', 'Associated_Function': 'checkConfig()' });
    config.composite.layout = 'Equal';
  }
}

//The speed kept in the storage, else the one of the configuration
async function readSpeed(storage) {
  try {
    const stored = await storage.read(SPEED_KEY);
    if (Number.isInteger(stored) && stored >= 1 && stored <= 15) {
      return stored;
    }
  } catch {
    //Nothing stored yet
  }
  return config.speed;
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
  //let: a listener may read it before it is assigned (a const would throw)
  let ui = undefined;
  const { supported, init: initSupported, update: updateSupported } = createSupported(caps, live.snapshot);
  const tracking = createTracking({ storage, snapshot: live.snapshot, refresh: live.refresh, supported, log });
  //The listeners of the live state come before its first read
  live.onChange((key) => tracking.onLive(key));
  live.onChange((key, payload) => ui && ui.onLive(key, payload));
  await live.start();
  await initSupported();
  await tracking.start();
  //Room_Control switched SpeakerTrack (its toggle or a scene): that decision stays, a pause of this macro ends without a command
  const bus = createBus({ from: macroName, log });
  bus.subscribe(TOPICS.TRACKING_SET, (data) => {
    if (data && typeof data.on === 'boolean') {
      tracking.manualChange();
    }
  });
  bus.start();
  const speed = await readSpeed(storage);
  //undefined: the read failed (the ui reads again when a page opens); [] is a device without a camera
  const cameras = await readCameras(log);
  //No await between reading the cameras and the ui, so no camera event is missed
  ui = createUi({ kit, widgets, storage, i18n, log, snapshot: live.snapshot, refresh: live.refresh, supported, updateSupported, tracking, cameras, speed });
  ui.registerHandlers();
  i18n.onChange(() => ui.rebuild());
  await ui.start();
}

init().catch((e) => log.error({ 'Error': e, 'Message': 'Camera_Control stopped working (fail-safe), the cameras keep their state', 'Associated_Function': 'init()' }));
