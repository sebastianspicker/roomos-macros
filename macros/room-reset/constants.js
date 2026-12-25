//Constants shared by the Room_Reset modules
import { detectMacroName } from '../shared/macroName.js';

//The name is the key in Room_Reset_Storage, so detectMacroName only accepts plain names (else the shipped name is used)
export const macroName = detectMacroName('Room_Reset');

export const STORAGE_MACRO = 'Room_Reset_Storage';
export const STORAGE_TEMPLATE = `var memory = {
	"./_$Info": "Storage of the Room_Reset macro, do not edit"
}`;

export const PREFIX = 'prjRR_';
export const PANEL_ID = 'prjRR_panel';
export const FB_CONFIRM = 'prjRR_fb_confirm';
//The numbers of the options of the confirmation prompt (Option.1, Option.2)
export const OPTION_RESET = '2';

export const LAST_RESET_KEY = 'lastReset';
export const COMMAND_TIMEOUT_MS = 15000;
export const PROMPT_SECONDS = 30;
export const ALERT_SECONDS = 5;
//The reason a reset of the button did not happen -> the key of the alert text
export const ALERT_TEXTS = {
  call: 'alertCall', usb: 'alertUsb', privacy: 'alertPrivacy', running: 'alertRunning', unknown: 'alertUnknown', stopped: 'alertStopped',
  done: 'alertDone', partly: 'alertPartly'
};
//A booking timer sleeps at most this long and then looks again
export const BOOKING_MAX_SLEEP_MS = 3600000;
export const BOOKING_DAYS = 1;
//A booking end that is noticed later than this (the calendar could not be read) does not reset the room
export const BOOKING_LATE_MS = 600000;

export const STANDBY_MODES = ['Halfwake', 'Standby', 'Off'];
export const MAX_DEBOUNCE_SECONDS = 300;
export const MAX_IDLE_MINUTES = 1440;
export const MAX_PRESET = 35;
//At most one request of another macro is accepted in this time
export const REQUEST_INTERVAL_MS = 60000;
export const REASON_REGEX = /^[a-z0-9_-]{1,32}$/;
//A reset that was skipped for USB mode or privacy runs without a further look when that mode ends within this time
export const DEFERRED_FRESH_MS = 600000;
