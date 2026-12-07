//Constants shared by the Camera_Control modules
import { detectMacroName } from '../shared/macroName.js';

//The name is the key in Camera_Control_Storage, so detectMacroName only accepts plain names (else the shipped name is used)
export const macroName = detectMacroName('Camera_Control');

export const STORAGE_MACRO = 'Camera_Control_Storage';
export const STORAGE_TEMPLATE = `var memory = {
	"./_$Info": "Storage of the Camera_Control macro, do not edit"
}`;

export const PREFIX = 'prjCAM_';
export const PANEL_ID = 'prjCAM_panel';
export const PAGE_PRESETS = 'prjCAM_page_presets';
export const PAGE_CONTROL = 'prjCAM_page_control';
export const W = {
  presets: 'prjCAM_presets',
  camera: 'prjCAM_camera',
  dpad: 'prjCAM_dpad',
  zoomIn: 'prjCAM_zoom_in',
  zoomOut: 'prjCAM_zoom_out',
  speed: 'prjCAM_speed',
  tracking: 'prjCAM_tracking',
  info: 'prjCAM_info'
};
//The key of the camera selector for both cameras in one picture
export const COMPOSITE = 'composite';

export const SPEED_KEY = 'speed';
export const PAUSE_KEY = 'trackingPause';

//A Stop of a ramp that failed is sent once more after this long
export const STOP_RETRY_MS = 500;
//The deadline of a tracking pause is kept in the storage at most this often while the camera is moved
export const PAUSE_STORE_MS = 2000;
//A resume of SpeakerTrack that failed is tried again after this long, at most RESUME_RETRIES times
export const RESUME_RETRY_MS = 30000;
export const RESUME_RETRIES = 3;
//A panel that could not be saved is saved again after this long
export const INSTALL_RETRY_MS = 60000;
export const COMMAND_TIMEOUT_MS = 15000;
export const ALERT_SECONDS = 10;
//The speed of the slider is kept in the storage at most this often while it is dragged
export const SPEED_STORE_MS = 1500;
//Connectors 1..N are asked for their CameraControl CameraId
export const CONNECTOR_PROBE = 8;
export const LOCATIONS = ['HomeScreen', 'HomeScreenAndCallControls', 'CallControls', 'ControlPanel'];
export const MAX_PRESETS_LIMIT = 50;
