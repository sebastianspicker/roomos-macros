//Constants shared by the Call_Feedback modules
import { detectMacroName } from '../shared/macroName.js';

//The name is the key in Call_Feedback_Storage, so detectMacroName only accepts plain names (else the shipped name is used)
export const macroName = detectMacroName('Call_Feedback');

export const STORAGE_MACRO = 'Call_Feedback_Storage';
export const STORAGE_TEMPLATE = `var memory = {
	"./_$Info": "Storage of the Call_Feedback macro, do not edit"
}`;

//The FeedbackIds of the two questions; only the answer to the question that is open counts
export const FB_RATING = 'prjCF_rating';
export const FB_PROBLEM = 'prjCF_problem';
//The options of the problem question, in the order shown; the English word is what is sent
export const PROBLEMS = ['audio', 'video', 'connection', 'sharing', 'other'];

export const LAST_ASKED_KEY = 'lastAsked';
export const COMMAND_TIMEOUT_MS = 15000;
//Delivering takes longer than this: the answer is queued and the delivery goes on in the background
export const FLUSH_WAIT_MS = 12000;
//A waiting answer is dropped after this long
export const OUTBOX_TTL_MS = 24 * 3600000;
export const ALERT_SECONDS = 4;
//A Clear event this soon after a question was shown belongs to the question itself, not to a dismissal
export const CLEAR_ECHO_MS = 500;
//The question is taken as unanswered this long after the device should have removed it
export const PROMPT_SLACK_MS = 1000;
export const BUS_QUERY_MS = 2000;
//A call longer than this is not plausible (the duration of the device is then ignored)
export const MAX_CALL_SECONDS = 86400;
//The duration of the device may exceed the measured one by this much (seconds) before it is taken as implausible
export const DURATION_TOLERANCE_SECONDS = 120;
//Looked at again this long after the device still counted a call or could not be read
export const RECHECK_MS = 10000;
