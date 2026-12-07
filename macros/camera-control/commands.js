//The xAPI commands of Camera_Control. Each resolves true when the command worked; a failure is logged and resolves false
import xapi from 'xapi';
import { withTimeout } from '../shared/xapi.js';
import { createCameraCommands } from '../shared/camera.js';
import { COMMAND_TIMEOUT_MS } from './constants.js';

const shared = createCameraCommands('Camera_Control', COMMAND_TIMEOUT_MS);
const { run } = shared;
export const { activatePreset, listPresets, setSpeakerTrack, showAlert } = shared;

//params: { Pan: 'Left', PanSpeed: 7 } | { Tilt: 'Up', TiltSpeed: 7 } | { Zoom: 'In', ZoomSpeed: 7 } | { Pan: 'Stop' } ...
export const ramp = (cameraId, params) => run('Camera Ramp', () => xapi.Command.Camera.Ramp({ CameraId: Number(cameraId), ...params }));

export const resetPosition = (cameraId) => run('Camera PositionReset', () => xapi.Command.Camera.PositionReset({ CameraId: Number(cameraId) }));

//connectors: one connector id, or several for the composite (with a layout, unless it is undefined)
export const setMainVideoSource = (connectors, layout) => run('Video Input SetMainVideoSource', () => xapi.Command.Video.Input.SetMainVideoSource(
  connectors.length === 1 ? { ConnectorId: Number(connectors[0]) } : { ConnectorId: connectors.map(Number), ...(layout === undefined ? {} : { Layout: layout }) }));

//ASSUMPTION, to verify on a device: xapi.doc('Command Video Input SetMainVideoSource') resolves an object with the parameters as keys,
//Layout: { ValueSpace: { type: 'Literal', Value: [...] } }. Resolves true / false when the layout is / is not in the value space,
//undefined when that cannot be read
export async function layoutAllowed(layout) {
  if (typeof xapi.doc !== 'function') {
    return undefined;
  }
  try {
    const doc = await withTimeout(Promise.resolve().then(() => xapi.doc('Command Video Input SetMainVideoSource')), COMMAND_TIMEOUT_MS, 'doc SetMainVideoSource');
    const space = doc && doc.Layout && doc.Layout.ValueSpace;
    if (space && space.type === 'Literal') {
      return [].concat(space.Value).map(String).includes(layout);
    }
  } catch {
    //No documentation of the command
  }
  return undefined;
}
