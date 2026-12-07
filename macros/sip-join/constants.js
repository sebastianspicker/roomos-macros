//Constants shared by the SIP_Join modules
import { detectMacroName } from '../shared/macroName.js';

//The name is the key in SIP_Join_Storage, so detectMacroName only accepts plain names (else the shipped name is used)
export const macroName = detectMacroName('SIP_Join');

export const STORAGE_MACRO = 'SIP_Join_Storage';
export const STORAGE_TEMPLATE = `var memory = {
	"./_$Info": "Storage of the SIP_Join macro, do not edit"
}`;

export const PREFIX = 'prjSIP_';
export const PANEL_ID = 'prjSIP_join';
export const PAGE_ID = 'prjSIP_page';
//The widgets of the panel with favourites: one button per favourite (FAVOURITE_PREFIX + its id) and one for any other number
export const FAVOURITE_PREFIX = 'prjSIP_fav_';
export const OTHER_WIDGET = 'prjSIP_other';
//The FeedbackIds get the number of the flow as a suffix (prjSIP_fb_number_3), so a late answer of an earlier flow is not taken
export const FB = {
  provider: 'prjSIP_fb_provider',
  number: 'prjSIP_fb_number',
  pin: 'prjSIP_fb_pin'
};

export const LOCATIONS = ['HomeScreen', 'HomeScreenAndCallControls', 'CallControls', 'ControlPanel'];
export const COMMAND_TIMEOUT_MS = 15000;
//An abandoned flow is dropped after this long
export const FLOW_TIMEOUT_MS = 300000;
export const ALERT_SECONDS = 10;
export const CONNECTING_SECONDS = 5;

export const MAX_PROVIDERS = 4;
export const MAX_FAVOURITES = 6;
export const MAX_NAME_LENGTH = 40;
export const MAX_DIGITS = 20;
export const MAX_DELAY_SECONDS = 60;
export const MAX_TEMPLATE_LENGTH = 100;
export const MAX_DTMF_LENGTH = 64;
export const PIN_ASK = ['never', 'optional', 'required'];
export const CLEAR_HISTORY = ['auto', true, false];
