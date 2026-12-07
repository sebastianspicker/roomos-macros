//Constants shared by the Language_Selector modules
import { detectMacroName } from '../shared/macroName.js';

//The name is the key in Language_Selector_Storage, so detectMacroName only accepts plain names (else the shipped name is used)
export const macroName = detectMacroName('Language_Selector');

export const STORAGE_MACRO = 'Language_Selector_Storage';
export const STORAGE_TEMPLATE = `var memory = {
	"./_$Info": "Storage of the Language_Selector macro, do not edit"
}`;

export const PREFIX = 'prjLANG_';
export const PANEL_ID = 'prjLANG_panel';
export const PAGE_ID = 'prjLANG_page';
export const WIDGET_LIST = 'prjLANG_list';
//The FeedbackId of a confirmation is CONFIRM_FEEDBACK + '_' + the language, so an answer belongs to exactly one question
export const CONFIRM_FEEDBACK = 'prjLANG_confirm';

export const DEFAULT_KEY = 'defaultLanguage';
//The deadline (epoch ms) of the afterMinutes revert, kept so a restart of the macro does not forget it
export const DEADLINE_KEY = 'revertAt';
export const COMMAND_TIMEOUT_MS = 15000;
//A selection, a revert or a panel install may take a few commands one after the other
export const TRANSITION_TIMEOUT_MS = 60000;
export const CONFIRM_SECONDS = 30;
//The prompt disappears after CONFIRM_SECONDS; an answer later than this is not accepted
export const CONFIRM_GRACE_SECONDS = 5;
export const INSTALL_RETRY_MS = 60000;
export const REVERT_RETRY_MS = 60000;
export const REVERT_MAX_ATTEMPTS = 3;
//The highlight is set again this long after it was skipped (the user is pressing the button), at most RESYNC_MAX times
export const RESYNC_MS = 2000;
export const RESYNC_MAX = 8;
//setTimeout cannot take much more than 24 days
export const MAX_REVERT_MINUTES = 10080;
export const LOCATIONS = ['HomeScreen', 'HomeScreenAndCallControls', 'CallControls', 'ControlPanel', 'Hidden'];
export const ICON_REGEX = /^[A-Za-z0-9_.#-]+$/;
