//Constants shared by the Macro_Manager modules
import { detectMacroName, rawMacroName } from '../shared/macroName.js';

//The name is the key in Macro_Manager_Storage, so detectMacroName only accepts plain names (else the shipped name is used)
export const macroName = detectMacroName('Macro_Manager');
//The name on the device; it differs from macroName when it is not a plain one ('Macro Manager')
export const deviceName = rawMacroName() || macroName;

//Protected when protectedMacros is not usable
export const DEFAULT_PROTECTED = ['USB_Mode_Version_2', 'Settings_Pro'];

export const STORAGE_MACRO = 'Macro_Manager_Storage';
export const STORAGE_TEMPLATE = `var memory = {
	"./_$Info": "Storage of the Macro_Manager macro, do not edit"
}`;

export const PREFIX = 'prjMM_';
export const PANEL_ID = 'prjMM_panel';
export const PAGES = {
  overview: 'prjMM_page_overview',
  macros: 'prjMM_page_macros'
};
export const W = {
  runtime: 'prjMM_runtime',
  count: 'prjMM_count',
  usage: 'prjMM_usage',
  warning: 'prjMM_warning',
  pending: 'prjMM_pending',
  notice: 'prjMM_notice',
  hint: 'prjMM_hint',
  refresh: 'prjMM_refresh',
  apply: 'prjMM_apply'
};
//Index-based ids of the rows of the Macros page; the index belongs to the list that the panel was saved with
export const macroWidgetId = (index) => `prjMM_macro_${index}`;
export const sizeWidgetId = (index) => `prjMM_size_${index}`;
export const PIN_FEEDBACK_ID = 'prjMM_pin';
export const APPLY_FEEDBACK_ID = 'prjMM_confirm';

//Key in Macro_Manager_Storage: the rows the panel was saved with (names and whether a toggle is shown, no content)
export const KEY_ROWS = 'rows';

export const LOCATIONS = ['HomeScreen', 'HomeScreenAndCallControls', 'CallControls', 'ControlPanel'];

export const COMMAND_TIMEOUT_MS = 15000;
export const ALERT_SECONDS = 10;
//The question "apply the changes?" is forgotten after this long
export const PROMPT_SECONDS = 120;
//One check of the usage, this long after the start
export const STARTUP_CHECK_MS = 60000;
//A panel that could not be saved is tried again after this long
export const INSTALL_RETRY_MS = 60000;
//Switching between the pages of the panel closes one page and opens the next: the panel locks only when no page of it opens within this time
export const TAB_SWITCH_MS = 1000;
export const MAX_ROWS_LIMIT = 100;
