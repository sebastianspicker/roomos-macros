//Constants shared by the Quick_Help modules
import { detectMacroName } from '../shared/macroName.js';

//The name is the key in Quick_Help_Storage, so detectMacroName only accepts plain names (else the shipped name is used)
export const macroName = detectMacroName('Quick_Help');

export const STORAGE_MACRO = 'Quick_Help_Storage';
export const STORAGE_TEMPLATE = `var memory = {
	"./_$Info": "Storage of the Quick_Help macro, do not edit"
}`;

export const PREFIX = 'prjQH_';
export const PANEL_ID = 'prjQH_panel';
export const PAGE_PREFIX = 'prjQH_page_';
export const GUIDE_PREFIX = 'prjQH_guide_';
export const CLOSE_PREFIX = 'prjQH_close_';
export const TEXT_PREFIX = 'prjQH_text_';
export const URL_TEXT_SUFFIX = '_url';

export const LOCATIONS = ['HomeScreen', 'HomeScreenAndCallControls', 'ControlPanel'];
export const TARGETS = ['', 'Controller', 'OSD'];
export const ID_REGEX = /^[a-z0-9_]{1,20}$/;
export const MAX_TOPICS = 8;
export const MAX_LINES = 8;
//ASSUMPTION: a Text widget shows about this many characters
export const MAX_LINE_LENGTH = 200;
export const MAX_URL_LENGTH = 500;
//The address of a guide as shown on its page: without 'https://', cut to this many characters (the last one is '…' when cut)
export const MAX_SHOWN_URL_LENGTH = 60;
export const COMMAND_TIMEOUT_MS = 15000;
export const INSTALL_RETRY_MS = 60000;
//Other macros may save their buttons after this macro started: one look after a minute, then one every 10 minutes
export const FIRST_SCAN_MS = 60000;
export const SCAN_INTERVAL_MS = 600000;
