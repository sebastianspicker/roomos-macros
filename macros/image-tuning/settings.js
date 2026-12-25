//The cameras and the configuration path of every setting per camera (found through xapi.doc)
import xapi from 'xapi';
import { withTimeout, isPlainObject, hasOwn } from '../shared/xapi.js';
import { config } from './config.js';
import { BACKLIGHT, COMMAND_TIMEOUT_MS } from './constants.js';

//Status Cameras Camera answers an array of { id, Connected, ... } on a device and an object keyed by the camera id in other
//shapes; both are accepted. Returns the ids (texts) of the connected cameras, lowest first
function parseCameras(answer) {
  const found = [];
  if (Array.isArray(answer)) {
    for (const item of answer) {
      if (isPlainObject(item) && item.id !== undefined && String(item.Connected) === 'True') {
        found.push(String(item.id));
      }
    }
  } else if (isPlainObject(answer)) {
    for (const id of Object.keys(answer)) {
      if (/^\d+$/.test(id) && isPlainObject(answer[id]) && String(answer[id].Connected) === 'True') {
        found.push(id);
      }
    }
  }
  return found.sort((a, b) => Number(a) - Number(b));
}

//Resolves the ids of the connected cameras, undefined when they cannot be read
async function discoverCameras(log) {
  try {
    const answer = await withTimeout(Promise.resolve().then(() => xapi.Status.Cameras.Camera.get()), COMMAND_TIMEOUT_MS, 'Status Cameras Camera');
    return parseCameras(answer);
  } catch (e) {
    log.warn({ 'Error': e, 'Message': 'The cameras cannot be read, the device is treated as one with camera 1', 'Associated_Function': 'discoverCameras()' });
    return undefined;
  }
}

//A level needs a number range or at least two values to step through; Backlight needs On and Off
const isLevelSpace = (space) => Boolean(space) && (space.type === 'Integer' || (space.type === 'Literal' && space.values.length >= 2));
const hasValues = (space, values) => Boolean(space) && space.type === 'Literal' && values.every((value) => space.values.includes(value));
const isOnOff = (space) => hasValues(space, ['On', 'Off']);

//The paths tried for a setting of camera id, in this order. single: exactly one camera is in use.
//ASSUMPTION, to verify on a device: where a setting is documented without the camera index (for example Cameras Camera ExposureCompensation Level on a Desk Pro), that path is also the one to get and set
//ASSUMPTION, to verify on a device: a level is named <setting> DefaultLevel (Room series: Brightness), <setting> Level or <setting>; Backlight DefaultMode is a Literal with On and Off (Backlight Mode or Backlight elsewhere)
function candidates(key, id, single) {
  const tails = key === BACKLIGHT ? ['Backlight DefaultMode', 'Backlight Mode', 'Backlight'] : [`${key} DefaultLevel`, `${key} Level`, key];
  const paths = tails.map((tail) => `Cameras Camera ${id} ${tail}`);
  return single ? paths.concat(tails.map((tail) => `Cameras Camera ${tail}`)) : paths;
}

async function firstUsable(paths, caps, usable) {
  for (const path of paths) {
    const space = await caps.valueSpace(path);
    if (usable(space)) {
      return { path, space };
    }
  }
  return undefined;
}

//The path of config.paths for the camera, undefined when the candidates decide. A path without {n} while several cameras are in use belongs
//to the camera of its index (the first camera when it has none); warned: the keys that were warned about already
function overrideFor(key, id, ids, warned, log) {
  if (!hasOwn(config.paths, key)) {
    return undefined;
  }
  const path = config.paths[key];
  if (path.includes('{n}') || ids.length === 1) {
    return path.replace(/\{n\}/g, id);
  }
  const index = /^Cameras Camera (\d+) /.exec(path);
  const owner = index ? index[1] : ids[0];
  if (!warned.includes(key)) {
    warned.push(key);
    log.warn({ 'Message': `paths.${key} has no {n}, so it is used for camera ${owner} only; the other cameras use the paths found on the device`, 'Associated_Function': 'overrideFor()' });
  }
  return id === owner ? path : undefined;
}

//{ key, kind: 'level' | 'toggle', path, space, modePath?, modeSpace? } or undefined when the camera does not have the setting.
//override (config.paths) wins over the candidates; it still needs a value space
async function resolveSetting(key, id, single, caps, log, override) {
  const usable = key === BACKLIGHT ? isOnOff : isLevelSpace;
  let found;
  if (override !== undefined) {
    found = await firstUsable([override], caps, usable);
    if (!found) {
      log.warn({ 'Message': `paths.${key}: "${override}" has no usable value space on this device (xapi.doc), the setting is skipped for camera ${id}`, 'Associated_Function': 'resolveSetting()' });
      return undefined;
    }
  } else {
    found = await firstUsable(candidates(key, id, single), caps, usable);
    if (!found) {
      return undefined;
    }
  }
  const setting = { key, kind: key === BACKLIGHT ? 'toggle' : 'level', path: found.path, space: found.space };
  if (setting.kind === 'level') {
    //ASSUMPTION, to verify on a device: a Mode with Auto and Manual next to the Level (or DefaultLevel) decides whether the Level has an effect (Manual) or the camera chooses (Auto)
    const modePath = `${found.path.replace(/ (Default)?Level$/, '')} Mode`;
    const modeSpace = await caps.valueSpace(modePath);
    if (hasValues(modeSpace, ['Auto', 'Manual'])) {
      setting.modePath = modePath;
      setting.modeSpace = modeSpace;
    }
  }
  return setting;
}

//Resolves { cameras: [{ id, settings }], connected } of the cameras to tune: config.cameras, or every connected camera. A camera without
//any setting is left out; connected is false when no camera to tune is connected (the start waits for one)
//known: ids that were looked at already (a later look): they are left out, and nothing is said about cameras that are not connected.
//ids: the cameras that were looked at now
export async function resolveCameras({ caps, log, known = [] }) {
  const connected = await discoverCameras(log);
  let ids;
  if (connected === undefined && known.length > 0) {
    //A later look that cannot read the cameras found nothing
    return { cameras: [], ids: [], connected: false };
  }
  if (connected === undefined) {
    ids = config.cameras.length > 0 ? config.cameras : ['1'];
  } else if (config.cameras.length > 0) {
    ids = config.cameras.filter((id) => {
      if (!connected.includes(id) && known.length === 0) {
        log.warn({ 'Message': `cameras: camera ${id} is not connected, it is skipped`, 'Associated_Function': 'resolveCameras()' });
      }
      return connected.includes(id);
    });
  } else {
    ids = connected;
  }
  const cameras = [];
  const warned = [];
  const wanted = ids.filter((id) => !known.includes(id));
  for (const id of wanted) {
    const settings = [];
    for (const key of config.settings) {
      const setting = await resolveSetting(key, id, ids.length === 1, caps, log, overrideFor(key, id, ids, warned, log));
      if (setting) {
        settings.push(setting);
      }
    }
    if (settings.length > 0) {
      cameras.push({ id, settings });
    } else {
      log.info({ 'Message': `Camera ${id} has no image setting that this macro can change, it is left out` });
    }
  }
  return { cameras, ids: wanted, connected: ids.length > 0 };
}
