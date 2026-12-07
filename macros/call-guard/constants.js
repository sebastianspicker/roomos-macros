//Constants shared by the Call_Guard modules
import { detectMacroName } from '../shared/macroName.js';

//The name is the key in Call_Guard_Storage, so detectMacroName only accepts plain names (else the shipped name is used)
export const macroName = detectMacroName('Call_Guard');

export const STORAGE_MACRO = 'Call_Guard_Storage';
export const STORAGE_TEMPLATE = `var memory = {
	"./_$Info": "Storage of the Call_Guard macro, do not edit"
}`;

export const PREFIX = 'prjCG_';
export const PANEL_ID = 'prjCG_bypass';
export const PIN_FEEDBACK_ID = 'prjCG_fb_pin';
export const END_FEEDBACK_ID = 'prjCG_fb_end';

export const LOCATIONS = ['HomeScreen', 'HomeScreenAndCallControls', 'CallControls', 'ControlPanel'];
export const COMMAND_TIMEOUT_MS = 15000;
export const ALERT_SECONDS = 10;
//The bypass is counted in ticks of this length (the clock of the device is only used to notice a clock that went back)
export const TICK_MS = 5000;
//A label that could not be set is tried again after this long
export const LABEL_RETRY_MS = 15000;
//Hang-up attempts of one round, the pause before the next one is attempt number times this
export const HANGUP_ATTEMPTS = 3;
export const HANGUP_BACKOFF_MS = 1000;
//At most one alert in this time
export const ALERT_GAP_MS = 3000;
export const PROMPT_SECONDS = 30;

export const MAX_ENTRIES = 200;
export const UNKNOWN_ACTIONS = ['disconnect', 'allow'];
export const DEFAULT_ALWAYS_ALLOW = ['112', '110'];
