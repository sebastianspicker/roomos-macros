//The connected cameras and the video input connector of each
import xapi from 'xapi';
import { withTimeout, isPlainObject } from '../shared/xapi.js';
import { COMMAND_TIMEOUT_MS, CONNECTOR_PROBE } from './constants.js';

//Status Cameras Camera answers an array of { id, Connected, ... } on a device and an object keyed by the camera id in other
//shapes; both are accepted. Resolves [{ id, connected }]
function parseCameras(answer) {
  const found = [];
  if (Array.isArray(answer)) {
    for (const item of answer) {
      if (isPlainObject(item) && item.id !== undefined) {
        found.push({ id: String(item.id), connected: String(item.Connected) === 'True' });
      }
    }
  } else if (isPlainObject(answer)) {
    for (const id of Object.keys(answer)) {
      if (/^\d+$/.test(id) && isPlainObject(answer[id])) {
        found.push({ id, connected: String(answer[id].Connected) === 'True' });
      }
    }
  }
  return found;
}

const read = (node, label) => withTimeout(Promise.resolve().then(() => node.get()), COMMAND_TIMEOUT_MS, label);

//What a camera can do: Status Cameras Camera <n> Capabilities Options holds 'p' / 't' for pan / tilt and 'z' for zoom.
//Where Options cannot be read, a camera that reports a position (Position Pan) counts as one that can pan, tilt and zoom
async function capabilitiesOf(id, log) {
  try {
    const value = await read(xapi.Status.Cameras.Camera[Number(id)].Capabilities.Options, `Status Cameras Camera ${id} Capabilities Options`);
    if (value === undefined || value === null) {
      throw new Error('no value');
    }
    const options = [].concat(value).join('').toLowerCase();
    return { canMove: options.includes('p') || options.includes('t'), canZoom: options.includes('z') };
  } catch (e) {
    log.debug({ 'Error': e, 'Message': `Status Cameras Camera ${id} Capabilities Options cannot be read, Position Pan decides`, 'Associated_Function': 'capabilitiesOf()' });
  }
  try {
    await read(xapi.Status.Cameras.Camera[Number(id)].Position.Pan, `Status Cameras Camera ${id} Position Pan`);
    return { canMove: true, canZoom: true };
  } catch {
    return { canMove: false, canZoom: false };
  }
}

//{ lowest, claimed } of the connectors 1..CONNECTOR_PROBE: lowest: camera id -> the lowest connector whose CameraControl CameraId is
//that camera; claimed: connector -> the camera id it names (any camera, also a connector that is not the lowest)
async function connectorMap(log) {
  const named = [];
  const ids = [];
  for (let n = 1; n <= CONNECTOR_PROBE; n++) {
    ids.push(n);
  }
  await Promise.all(ids.map(async (n) => {
    try {
      const value = await read(xapi.Config.Video.Input.Connector[n].CameraControl.CameraId, `Config Video Input Connector ${n} CameraControl CameraId`);
      const camera = String(value);
      if (/^\d+$/.test(camera)) {
        named.push({ connector: n, camera });
      }
    } catch (e) {
      log.debug({ 'Error': e, 'Message': `Video Input Connector ${n} CameraControl CameraId cannot be read`, 'Associated_Function': 'connectorMap()' });
    }
  }));
  named.sort((a, b) => a.connector - b.connector);
  const lowest = new Map();
  const claimed = new Map();
  for (const { connector, camera } of named) {
    claimed.set(connector, camera);
    if (lowest.has(camera)) {
      log.warn({ 'Message': `CameraId ${camera} is set on the connectors ${lowest.get(camera)} and ${connector} (CameraControl CameraId), the lowest (${lowest.get(camera)}) is used`, 'Associated_Function': 'connectorMap()' });
    } else {
      lowest.set(camera, connector);
    }
  }
  return { lowest, claimed };
}

//Resolves [{ id, connector, canMove, canZoom }] of the connected cameras by id, undefined when the cameras cannot be read.
//connector (text): the connector whose CameraControl CameraId is the camera, else the connector with the number of the camera, unless
//another camera has that connector (then undefined: the camera cannot be selected). canMove: pan or tilt, canZoom: zoom
export async function readCameras(log) {
  let answer;
  try {
    answer = await read(xapi.Status.Cameras.Camera, 'Status Cameras Camera');
  } catch (e) {
    log.warn({ 'Error': e, 'Message': 'The cameras cannot be read', 'Associated_Function': 'readCameras()' });
    return undefined;
  }
  const connected = parseCameras(answer).filter((camera) => camera.connected).sort((a, b) => Number(a.id) - Number(b.id));
  const { lowest, claimed } = await connectorMap(log);
  const cameras = [];
  for (const { id } of connected) {
    let connector = lowest.get(id);
    if (connector === undefined) {
      const owner = claimed.get(Number(id));
      if (owner !== undefined && owner !== id) {
        log.warn({ 'Message': `Camera ${id} has no connector: connector ${id} belongs to camera ${owner} (CameraControl CameraId), so camera ${id} is not offered in the selector`, 'Associated_Function': 'readCameras()' });
      } else {
        connector = Number(id);
        log.debug({ 'Message': `No connector has CameraControl CameraId ${id}, connector ${id} is used for camera ${id}`, 'Associated_Function': 'readCameras()' });
      }
    }
    cameras.push({ id, connector: connector === undefined ? undefined : String(connector), ...await capabilitiesOf(id, log) });
  }
  return cameras;
}

export const signature = (cameras) => JSON.stringify(cameras.map((camera) => [camera.id, camera.connector, camera.canMove, camera.canZoom]));
