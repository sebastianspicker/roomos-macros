//Constants shared by the Image_Tuning modules
import { detectMacroName } from '../shared/macroName.js';

//The name is the key in Image_Tuning_Storage, so detectMacroName only accepts plain names (else the shipped name is used)
export const macroName = detectMacroName('Image_Tuning');

export const STORAGE_MACRO = 'Image_Tuning_Storage';
export const STORAGE_TEMPLATE = `var memory = {
	"./_$Info": "Storage of the Image_Tuning macro, do not edit"
}`;

export const PREFIX = 'prjIMG_';
export const PANEL_ID = 'prjIMG_panel';
export const PAGE_IMAGE = 'prjIMG_page_image';
export const PAGE_LOOKS = 'prjIMG_page_looks';
export const W = {
  camera: 'prjIMG_camera',
  backlight: 'prjIMG_backlight',
  bw: 'prjIMG_bw',
  reset: 'prjIMG_reset',
  status: 'prjIMG_status'
};
//The spinner of a level setting, its Auto toggle and the text next to that toggle
export const spinnerId = (key) => `${PREFIX}${key.toLowerCase()}`;
export const autoId = (key) => `${spinnerId(key)}_auto`;
export const autoTextId = (key) => `${spinnerId(key)}_autotext`;
export const adminLookId = (i) => `${PREFIX}look_a${i}`;
export const userApplyId = (i) => `${PREFIX}look_u${i}_apply`;
export const userSaveId = (i) => `${PREFIX}look_u${i}_save`;

//The settings in the order of the panel; all but Backlight are levels (a spinner), Backlight is a toggle
export const SATURATION = 'ColorSaturation';
export const BACKLIGHT = 'Backlight';
export const SETTINGS = [SATURATION, 'ExposureCompensation', 'Brightness', 'Whitebalance', 'Gamma', BACKLIGHT];

//Storage keys: the values of the first start per camera and path, the saturation before black and white (+ '.' + camera id),
//the user looks (+ '.u' + slot)
export const BASELINE_KEY = 'baseline';
export const BW_KEY = 'bw';
export const LOOKS_KEY = 'looks';

export const COMMAND_TIMEOUT_MS = 15000;
//Without a connected camera the cameras are looked for again this often, at most RETRY_MAX times
export const RETRY_MS = 5 * 60000;
export const RETRY_MAX = 12;
//The panel is saved again this often after a failed save
//Switching between the pages of the panel closes one page and opens the next, in either order
export const TAB_SWITCH_MS = 1000;
//A camera that is connected reports several values one after the other: it is looked at this long after the last one
export const CAMERA_SETTLE_MS = 5000;
export const INSTALL_RETRY_MS = 60000;
export const MAX_LOOKS = 6;
export const MAX_USER_LOOKS = 6;
export const LOCATIONS = ['HomeScreen', 'HomeScreenAndCallControls', 'CallControls', 'ControlPanel', 'Hidden'];
