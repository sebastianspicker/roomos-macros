//Entry point: Image_Tuning, a panel with the image settings of the cameras (spinners, Auto toggles, Backlight, black and white),
//looks, a reset to the values of the first start and an optional reset on standby
import { config } from './config.js';
import xapi from 'xapi';
import { createStorage } from '../shared/storage.js';
import { createI18n } from '../shared/i18n.js';
import { createLogger } from '../shared/log.js';
import { createPanelKit, listPanelIds, removePanel } from '../shared/panel.js';
import { createWidgets } from '../shared/widgets.js';
import { createCapabilities, docUsable } from '../shared/capabilities.js';
import { isPlainObject, sleep } from '../shared/xapi.js';
import { listen, guarded } from '../shared/listen.js';
import { createUserLooks, waitForDoc } from '../shared/tuningState.js';
import { configWarn, checkOneOf, checkIcon, checkFlags, checkNumbers, checkLanguageAndTexts, warnUnknownKeys } from '../shared/validate.js';
import { texts } from './texts.js';
import { macroName, STORAGE_MACRO, STORAGE_TEMPLATE, PREFIX, PANEL_ID, LOCATIONS, SETTINGS, MAX_LOOKS, MAX_USER_LOOKS, RETRY_MS, RETRY_MAX, LOOKS_KEY, CAMERA_SETTLE_MS } from './constants.js';
import { resolveCameras } from './settings.js';
import { createTuning } from './tuning.js';
import { prepareLooks } from './looks.js';
import { createUi } from './ui.js';

const log = createLogger(macroName);

const KEYS = ['location', 'icon', 'settings', 'cameras', 'paths', 'looks', 'userLooks', 'resetOnStandby', 'language', 'texts'];
//A configuration path: words and numbers separated by single spaces, {n} for the camera id
const PATH_REGEX = /^[A-Za-z][A-Za-z0-9]*( ([A-Za-z0-9]+|\{n\}))+$/;

//The settings to offer, in the order given; unknown ones are dropped, an empty list means all
function checkSettings(warn) {
  if (!Array.isArray(config.settings)) {
    warn('settings must be a list, all settings are used');
    return SETTINGS.slice();
  }
  const list = [];
  for (const key of config.settings) {
    if (!SETTINGS.includes(key)) {
      warn(`settings: ${JSON.stringify(key)} is not a setting of Image_Tuning, it is ignored`);
    } else if (!list.includes(key)) {
      list.push(key);
    }
  }
  if (list.length === 0) {
    warn('settings is empty, all settings are used');
    return SETTINGS.slice();
  }
  return list;
}

function checkCameras(warn) {
  if (!Array.isArray(config.cameras)) {
    warn('cameras must be a list of camera ids, every connected camera is used');
    return [];
  }
  const ids = [];
  for (const id of config.cameras) {
    if (!/^[1-9]\d?$/.test(String(id)) || (typeof id !== 'string' && typeof id !== 'number')) {
      warn(`cameras: ${JSON.stringify(id)} is not a camera id, it is ignored`);
    } else if (!ids.includes(String(id))) {
      ids.push(String(id));
    }
  }
  return ids;
}

function checkPaths(warn) {
  if (!isPlainObject(config.paths)) {
    warn('paths must be an object, the paths are found on the device');
    return {};
  }
  const paths = {};
  for (const key of Object.keys(config.paths)) {
    if (!SETTINGS.includes(key)) {
      warn(`paths.${key} is not a setting of Image_Tuning, it is ignored`);
    } else if (typeof config.paths[key] !== 'string' || !PATH_REGEX.test(config.paths[key])) {
      warn(`paths.${key} must be a configuration path such as 'Cameras Camera {n} ${key} Level', the path is found on the device`);
    } else {
      paths[key] = config.paths[key];
    }
  }
  return paths;
}

//A wrong value in the configuration falls back to the default instead of breaking the panel
function checkConfig() {
  const warn = configWarn(log);
  warnUnknownKeys(config, KEYS, warn, 'Image_Tuning');
  checkOneOf(config, 'location', LOCATIONS, 'ControlPanel', warn);
  checkIcon(config, 'Lightbulb', warn);
  config.settings = checkSettings(warn);
  config.cameras = checkCameras(warn);
  config.paths = checkPaths(warn);
  if (!Array.isArray(config.looks)) {
    warn('looks must be a list, no looks of the administrator are offered');
    config.looks = [];
  }
  if (config.looks.length > MAX_LOOKS) {
    warn(`looks has ${config.looks.length} entries, only the first ${MAX_LOOKS} are used`);
    config.looks = config.looks.slice(0, MAX_LOOKS);
  }
  checkNumbers(config, [['userLooks', 3, 0, MAX_USER_LOOKS]], warn);
  checkFlags(config, [['resetOnStandby', true]], warn);
  checkLanguageAndTexts(config, warn);
}

//The cameras with their settings; without a connected camera they are looked for again every RETRY_MS (at most RETRY_MAX times),
//a panel of an earlier start stays. Resolves { cameras, ids } (cameras is empty when no connected camera has a setting, ids: the ones
//that were looked at), undefined when no camera was connected
async function findCameras(caps) {
  for (let attempt = 0; ; attempt++) {
    const { cameras, ids, connected } = await resolveCameras({ caps, log });
    if (connected) {
      return { cameras, ids };
    }
    if (attempt >= RETRY_MAX) {
      log.warn({ 'Message': `Still no camera is connected after ${RETRY_MAX} tries, Image_Tuning stops until the next start`, 'Associated_Function': 'findCameras()' });
      return undefined;
    }
    log.warn({ 'Message': `No camera is connected, the cameras are looked for again in ${RETRY_MS / 60000} minutes`, 'Associated_Function': 'findCameras()' });
    await sleep(RETRY_MS);
  }
}

//A camera that is connected after the start (switched on late) gets its rows too. ids: the cameras that were looked at already
function watchCameras({ caps, ids, tuning, looks, ui }) {
  let timer;
  let looking = false;
  let again = false;
  const lookOnce = async () => {
    const found = await resolveCameras({ caps, log, known: ids });
    ids.push(...found.ids);
    for (const camera of found.cameras) {
      await tuning.addCamera(camera);
      //The looks were checked at the start, so only what is new for this camera counts
      prepareLooks(config.looks, [camera], { ...log, warn: () => {} }).forEach((entry, i) => Object.assign(looks[i].entries, entry.entries));
      log.info({ 'Message': `Camera ${camera.id} was connected, it is on the panel now` });
    }
    if (found.cameras.length > 0) {
      await ui.rebuild();
    }
  };
  //One look at a time: two would both find the same new camera
  const look = async () => {
    if (looking) {
      again = true;
      return;
    }
    looking = true;
    try {
      do {
        again = false;
        await lookOnce();
      } while (again);
    } finally {
      looking = false;
    }
  };
  const schedule = () => {
    clearTimeout(timer);
    timer = setTimeout(guarded(log, 'Looking for a new camera', look), CAMERA_SETTLE_MS);
  };
  listen(xapi.Status, ['Cameras', 'Camera'], schedule, log);
  //A camera that was connected since the first look, before the listener
  schedule();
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
    log.error({ 'Error': e, 'Message': `${STORAGE_MACRO} is not available: the baseline is kept for this run only, black and white is not kept and there are no user looks`, 'Associated_Function': 'init()' });
  }
  const i18n = createI18n({ texts, overrides: config.texts, language: config.language });
  await i18n.init();

  if (!(await waitForDoc({ log, name: 'Image_Tuning', what: 'camera', retryMs: RETRY_MS, retryMax: RETRY_MAX }))) {
    return;
  }
  const caps = createCapabilities();
  const found = await findCameras(caps);
  if (found === undefined) {
    return;
  }
  const { cameras } = found;
  if (cameras.length === 0) {
    //A failed lookup looks like a camera without settings
    if (!(await docUsable())) {
      log.warn({ 'Message': 'xapi.doc does not answer, so the camera settings cannot be looked up; Image_Tuning stops until the next start, the panel of an earlier start is kept', 'Associated_Function': 'init()' });
      return;
    }
    log.info({ 'Message': 'No camera has an image setting that this macro can change, so no panel is installed' });
    //A panel saved by an earlier start would offer settings the device does not have
    if ((await listPanelIds()).includes(PANEL_ID)) {
      await removePanel(PANEL_ID);
    }
    return;
  }

  //let: a value may change before the panel exists (a const would throw)
  let ui = undefined;
  const tuning = createTuning({ cameras, storage, log, onChange: (id) => ui && ui.sync(id), onWriteFailed: () => ui && ui.writeFailed() });
  await tuning.start();
  const looks = prepareLooks(config.looks, cameras, log);
  const userLooks = createUserLooks({ storage, count: config.userLooks, log, key: LOOKS_KEY });
  await userLooks.load();
  ui = createUi({ kit: createPanelKit(PREFIX), widgets, storage, i18n, log, cameras, tuning, looks, userLooks });
  ui.registerHandlers();
  i18n.onChange(() => ui.rebuild());
  if (config.resetOnStandby) {
    listen(xapi.Status, ['Standby', 'State'], (value) => tuning.onStandby(value), log);
  }
  await ui.start();
  watchCameras({ caps, ids: found.ids, tuning, looks, ui });
}

init().catch((e) => log.error({ 'Error': e, 'Message': 'Image_Tuning stopped working (fail-safe), the camera settings are unchanged', 'Associated_Function': 'init()' }));
