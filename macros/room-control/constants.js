//Constants shared by the Room_Control modules
import { detectMacroName } from '../shared/macroName.js';

//The name is the key in Room_Control_Storage, so detectMacroName only accepts plain names (else the shipped name is used)
export const macroName = detectMacroName('Room_Control');

export const STORAGE_MACRO = 'Room_Control_Storage';
export const STORAGE_TEMPLATE = `var memory = {
	"./_$Info": "Storage of the Room_Control macro, do not edit"
}`;

export const PREFIX = 'prjRC_';
export const PANEL_ID = 'prjRC_panel';
export const PAGE_CONTROLS = 'prjRC_page_controls';
export const PAGE_SCENES = 'prjRC_page_scenes';
export const W = {
  volume: 'prjRC_volume',
  volumeText: 'prjRC_volume_text',
  selfview: 'prjRC_selfview',
  standby: 'prjRC_standby',
  speakerTrack: 'prjRC_speakertrack',
  scenes: 'prjRC_scenes',
  sceneEnd: 'prjRC_scene_end'
};
export const PIN_FEEDBACK_ID = 'prjRC_pin';

export const COMMAND_TIMEOUT_MS = 15000;
//The volume is sent at most this often while the slider is dragged
export const VOLUME_THROTTLE_MS = 200;
//After the last slider event the device may still send older volume status; it must not move the slider back in that time
export const VOLUME_QUIET_MS = 1500;
//After Standby Deactivate a scene waits this long for Status Standby State to be Off
export const WAKE_WAIT_MS = 5000;
//After a scene was applied its highlight is checked against the live state again after this time (late status events)
export const SCENE_SETTLE_MS = 2000;
export const ALERT_SECONDS = 10;
//A panel that could not be saved is saved again after this long
export const INSTALL_RETRY_MS = 60000;
export const LOCATIONS = ['HomeScreen', 'HomeScreenAndCallControls', 'CallControls', 'ControlPanel'];
export const SCENE_ID_REGEX = /^[A-Za-z0-9_-]{1,32}$/;
//Presentation connector numbers and the longest share reminder (minutes)
export const MAX_CONNECTOR = 8;
export const MAX_REMINDER_MINUTES = 30;
export const SELFVIEW_MODES = ['off', 'pip', 'fullscreen'];
export const STANDBY_MODES = ['awake', 'halfwake', 'standby'];
