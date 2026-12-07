//Constants shared by the Health_Monitor modules
import { detectMacroName } from '../shared/macroName.js';

//The name is the key in Health_Monitor_Storage, so detectMacroName only accepts plain names (else the shipped name is used)
export const macroName = detectMacroName('Health_Monitor');

export const STORAGE_MACRO = 'Health_Monitor_Storage';
export const STORAGE_TEMPLATE = `var memory = {
	"./_$Info": "Storage of the Health_Monitor macro, do not edit"
}`;

export const READ_TIMEOUT_MS = 15000;
//The storage keys
export const STATE_KEY = 'state';
export const KNOWN_KEY = 'peripherals';
export const REGISTERED_KEY = 'registered';
export const REBOOT_KEY = 'reboot';

//Levels of Status Diagnostics Message, lowest first
export const LEVELS = ['Info', 'Warning', 'Error', 'Critical'];
export const MAX_DIAGNOSTICS = 20;
export const MAX_KNOWN_DEVICES = 50;
export const MAX_NAME_LENGTH = 100;
//A waiting alert is dropped after this long
export const OUTBOX_TTL_MS = 24 * 3600000;
export const MAX_KEY_LENGTH = 200;

export const SIP_PATHS = ['SIP Registration 1 Status', 'SIP Registration Status'];
export const WEBEX_PATHS = ['Webex Status'];
export const UPTIME_PATH = 'SystemUnit Uptime';

//An alert is not sent later than this after the timer was set (a timer sleeps at most this long and then looks again)
export const MAX_SLEEP_MS = 3600000;
//The last seen uptime is stored this often
export const UPTIME_STORE_MS = 3600000;
//A device whose uptime is less than this much below what the stored uptime and the clock predict has restarted
export const UPTIME_TOLERANCE_S = 120;
//The clock and the uptime differ by more than this: the clock was changed
export const CLOCK_JUMP_S = 600;
//A restart this long after the end of reboot.quietWindow still counts as planned
export const QUIET_AFTER_MS = 30 * 60000;
//The Scheduler macro: its storage macro, the key of its entry, and how long before the detection its lastReboot may be
export const SCHEDULER_STORAGE = 'Scheduler_Storage';
export const SCHEDULER_ENTRY = 'Scheduler';
export const SCHEDULER_RECORD_MS = 60 * 60000;
export const MAX_OPEN_SHOWN = 5;
//The list of versions in the summary is cut to this many characters
export const MAX_VERSIONS_CHARS = 1000;
//One field of the summary holds at most this many characters of it (the notification target shortens a longer value to 300)
export const MAX_VERSION_FIELD_CHARS = 300;

export const MAX_GRACE_SECONDS = 86400;
export const MAX_COOLDOWN_MINUTES = 10080;
export const MAX_STARTUP_SECONDS = 3600;
export const MAX_INPUTS = 8;
export const PERIPHERAL_TYPES_MAX = 10;
