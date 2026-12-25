//Constants shared by the Settings_Pro modules
import { detectMacroName } from '../shared/macroName.js';

//The name is the key in Settings_Pro_Storage, so detectMacroName only accepts plain names (else the shipped name is used)
export const macroName = detectMacroName('Settings_Pro');

export const STORAGE_MACRO = 'Settings_Pro_Storage';
export const STORAGE_TEMPLATE = `var memory = {
	"./_$Info": "Storage of the Settings_Pro macro, do not edit"
}`;

export const PREFIX = 'prjSP_';
export const PANEL_ID = 'prjSP_panel';
export const PAGES = {
  general: 'prjSP_page_general',
  audio: 'prjSP_page_audio',
  immersive: 'prjSP_page_immersive',
  web: 'prjSP_page_web'
};
export const W = {
  ultrasound: 'prjSP_ultrasound',
  hideAll: 'prjSP_hideall',
  halfwake: 'prjSP_halfwake',
  stStart: 'prjSP_st_start',
  stStop: 'prjSP_st_stop',
  usbc: 'prjSP_usbc',
  usbcText: 'prjSP_usbc_text',
  shareAudio: 'prjSP_shareaudio',
  fgPreset: 'prjSP_fg_preset',
  fgScale: 'prjSP_fg_scale',
  fgX: 'prjSP_fg_x',
  fgY: 'prjSP_fg_y',
  fgOpacity: 'prjSP_fg_opacity',
  webOpen: 'prjSP_web_open',
  webRecent: 'prjSP_web_recent',
  keepWebData: 'prjSP_keepwebdata',
  webClear: 'prjSP_web_clear',
  debugging: 'prjSP_debugging'
};
export const PIN_FEEDBACK_ID = 'prjSP_pin';
export const URL_FEEDBACK_ID = 'prjSP_url';
export const RECENT_FEEDBACK_ID = 'prjSP_recent';
export const HIDE_FEEDBACK_ID = 'prjSP_hide';

//Keys in Settings_Pro_Storage
export const KEY_ULTRASOUND = 'ultrasoundOn';
export const KEY_FOREGROUND = 'foreground';
export const KEY_HISTORY = 'webHistory';
export const KEY_HIDEALL = 'hideAllDuringCall';
//true: the user interface was hidden with the toggle of this panel (see restoreUiOnStandby)
export const KEY_HIDDEN_HERE = 'hideAllByPanel';
export const KEY_DEBUGGING_UNTIL = 'remoteDebuggingUntil';
//What the device supported when a probe last gave a definitive answer (kept when a later probe is inconclusive)
export const KEY_SUPPORT = 'support';

export const LOCATIONS = ['HomeScreen', 'HomeScreenAndCallControls', 'CallControls', 'ControlPanel'];
export const ICON_REGEX = /^[A-Za-z0-9_-]+$/;
export const DEFAULT_SEARCH_URL = 'https://duckduckgo.com/?q={q}';

export const COMMAND_TIMEOUT_MS = 15000;
export const ALERT_SECONDS = 10;
//Sliders send at most this often while they are dragged
export const SLIDER_THROTTLE_MS = 200;
//After the last slider event the widget may not be written to (widgets.js guard, 1.5 s); the resync waits a little longer
export const SLIDER_RESYNC_MS = 1700;
//A slider drag whose release was lost does not keep its PIN verdict longer than this
export const DRAG_VERDICT_MS = 1500;
//An open question (web address, recent list) is forgotten after this long
export const PROMPT_SECONDS = 120;
//The question before the user interface is hidden goes away after this time, and nothing is hidden
export const HIDE_SECONDS = 60;
export const CLEAR_ECHO_MS = 500;
export const HISTORY_MAX = 5;
export const MAX_URL_LENGTH = 2000;
export const REMOTE_DEBUGGING_RETRY_MS = 60000;
//A panel that could not be saved is tried again after this long
export const INSTALL_RETRY_MS = 60000;
//Switching between the pages of the panel closes one page and opens the next: the panel locks only when no page of it opens within this time
export const TAB_SWITCH_MS = 1000;
//Used only when the value space of Audio Ultrasound MaxVolume cannot be read and no level was remembered
export const ULTRASOUND_FALLBACK = 70;

//Immersive share (Cameras Background ForegroundParameters Set): ASSUMED values 0..100 for X, Y, Scale and Opacity, unless
//xapi.doc() of the command says otherwise. The Scale minimum is 1 when it is unknown
export const FG_MIN = 0;
export const FG_MAX = 100;
export const FG_SCALE_MIN = 1;
export const FG_DEFAULT = { scale: 40, x: 50, y: 50, opacity: 100 };
export const FG_PRESETS = {
  center: { scale: 40, x: 50, y: 50 },
  bottomLeft: { scale: 25, x: 20, y: 80 },
  bottomRight: { scale: 25, x: 80, y: 80 }
};
