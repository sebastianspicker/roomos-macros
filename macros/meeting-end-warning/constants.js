//Constants shared by the Meeting_End_Warning modules
import { detectMacroName } from '../shared/macroName.js';

//Only the name in the log lines; the macro has no storage
export const macroName = detectMacroName('Meeting_End_Warning');
export const FB_END = 'prjMEW_fb_end';
//The numbers of the options of the prompt (Option.1, Option.2)
export const OPTION_END = '1';

export const COMMAND_TIMEOUT_MS = 15000;
export const MINUTE_MS = 60000;
//The prompt at the end stays this long
export const PROMPT_SECONDS = 30;
//The next booking counts as "right after" when it starts within this long after the end
export const NEXT_BOOKING_MS = 15 * MINUTE_MS;
//A timer sleeps at most this long and then checks the time again
export const MAX_SLEEP_MS = 3600000;
//A timer that is due within this long after a look at the bookings still fires
export const GRACE_MS = 2000;
//A timer that fires later than this after its time (the device was busy or the clock was set) is skipped
export const LATE_MS = 2 * MINUTE_MS;
//ASSUMPTION, to verify on a device: the name of a sound for Audio Sound Play
export const SOUND = 'Alert';

export const WHEN_MODES = ['call', 'callOrPresence', 'always'];
export const MAX_WARNINGS = 4;
export const MAX_WARNING_MINUTES = 60;
export const MIN_ALERT_SECONDS = 5;
export const MAX_ALERT_SECONDS = 60;
