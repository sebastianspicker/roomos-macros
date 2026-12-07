//Constants shared by the Audio_Tuning modules
import { detectMacroName } from '../shared/macroName.js';

//The name is the key in Audio_Tuning_Storage, so detectMacroName only accepts plain names (else the shipped name is used)
export const macroName = detectMacroName('Audio_Tuning');

export const STORAGE_MACRO = 'Audio_Tuning_Storage';
export const STORAGE_TEMPLATE = `var memory = {
	"./_$Info": "Storage of the Audio_Tuning macro, do not edit"
}`;

export const PREFIX = 'prjAUD_';
export const PANEL_ID = 'prjAUD_panel';
export const PIN_FEEDBACK_ID = 'prjAUD_pin';
//The pages in the order of the panel (a page without rows is left out)
export const PAGES = ['output', 'mics', 'inputs', 'eq'];
export const pageId = (page) => `${PREFIX}page_${page}`;
export const PAGE_LOOKS = pageId('looks');
export const W = {
  musicMode: 'prjAUD_musicmode',
  reset: 'prjAUD_reset',
  status: 'prjAUD_status'
};
//The widget of a setting: 'MicLevel.2' -> prjAUD_miclevel_2
export const widgetId = (key) => `${PREFIX}${key.toLowerCase().replace('.', '_')}`;
export const adminLookId = (i) => `${PREFIX}look_a${i}`;
export const userApplyId = (i) => `${PREFIX}look_u${i}_apply`;
export const userSaveId = (i) => `${PREFIX}look_u${i}_save`;

//The group of the tuning engine (one: the device)
export const GROUP = 'device';
export const MUSIC_MODE = 'MusicMode';

//Storage keys: the values of the first start, the user looks (+ '.u' + slot), an equalizer band (+ '.' + band)
export const BASELINE_KEY = 'baseline';
export const LOOKS_KEY = 'looks';
export const EQ_KEY = 'eq';

export const COMMAND_TIMEOUT_MS = 15000;
//When xapi.doc does not answer, the settings are looked up again this often, at most RETRY_MAX times
export const RETRY_MS = 5 * 60000;
export const RETRY_MAX = 12;
//The panel is saved again this often after a failed save
export const INSTALL_RETRY_MS = 60000;
export const MAX_ROWS = 20;
//Switching between the pages of the panel closes one page and opens the next: the PIN gate locks only when no page of it opens within this time
export const TAB_SWITCH_MS = 1000;
//Discovery stops looking for further settings after this long (a device whose xapi.doc hangs)
export const DISCOVERY_MS = 60000;
export const MAX_LOOKS = 6;
export const MAX_USER_LOOKS = 6;
export const LOCATIONS = ['HomeScreen', 'HomeScreenAndCallControls', 'CallControls', 'ControlPanel', 'Hidden'];
