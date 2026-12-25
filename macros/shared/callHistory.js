//Clearing the entry of a call from the call history (the entry of a call holds the dial string, which can hold a PIN)
import xapi from 'xapi';
import { attempt, sleep, withTimeout } from './xapi.js';
import { createLogger } from './log.js';

//The entry is written shortly after the call ended, so it is looked for a few times
const DELAYS_MS = [500, 1500, 3000];
const COMMAND_TIMEOUT_MS = 15000;
//How many entries are looked through for the one of the call: other calls can end or be missed meanwhile
const LOOK_BACK = 20;
//For the read before a dial: short, so that a slow history does not hold up the dial
export const HISTORY_READ_TIMEOUT_MS = 3000;

//The newest entries of the call history, [] when the history is empty, undefined when it cannot be read
//ASSUMPTION, to verify on a device: CallHistory Get { Limit: 1 } answers { Entry: [{ CallHistoryId, CallbackNumber }] } with the latest call first
async function newestEntries(what, timeoutMs, limit) {
  const answer = await attempt(what, 'Reading the call history', () => withTimeout(
    xapi.Command.CallHistory.Get({ Limit: limit }), timeoutMs, 'CallHistory Get'));
  return answer ? [].concat(answer.Entry || []) : undefined;
}

//The user part of a SIP address (123.45@host -> 123.45). It stays the same when the device shows another host for a call
export const userOf = (address) => String(address || '').trim().replace(/^sips?:/i, '').split(/[@;]/)[0];

//The CallHistoryIds of the newest entries as texts, [] when the history is empty, undefined when it cannot be read.
//Read them before the call starts and give them to clearLatest() as before. Never rejects.
//timeoutMs: how long the read may take; before a dial it is short, so that the dial is not held up
export async function historyIds(timeoutMs = COMMAND_TIMEOUT_MS) {
  try {
    const list = await newestEntries('historyIds()', timeoutMs, LOOK_BACK);
    return list && list.filter((entry) => entry && entry.CallHistoryId !== undefined).map((entry) => String(entry.CallHistoryId));
  } catch {
    return undefined;
  }
}

//Removes the entry of the call: one that is newer than every entry of before (historyIds() from before the call) and for which
//match(entry) is true, so an older call is never removed, also when the newest one of before is gone meanwhile.
//before unknown (undefined): the newest entry if it matches, as a dial string with a PIN must not stay.
//Resolves true when an entry was removed. Never rejects
export async function clearLatest({ match, before, log = createLogger('callHistory') }) {
  try {
    if (before === undefined) {
      log.info({ 'Message': 'The call history was not readable before the call, the newest entry is removed when it matches the call', 'Associated_Function': 'clearLatest()' });
    }
    for (const delay of DELAYS_MS) {
      await sleep(delay);
      //A call that ended just after this one can be the newest
      const list = await newestEntries('clearLatest()', COMMAND_TIMEOUT_MS, before === undefined ? 1 : LOOK_BACK) || [];
      const newer = [];
      for (const item of list) {
        if (!item || item.CallHistoryId === undefined || (before && before.includes(String(item.CallHistoryId)))) {
          break;
        }
        newer.push(item);
      }
      if (newer.length === 0) {
        //Not written yet (or not readable): look again
        continue;
      }
      const entry = newer.find(match);
      if (!entry) {
        //The newer entries are other calls: the entry of this call may still be written
        continue;
      }
      const removed = await attempt('clearLatest()', 'Removing the call history entry', () => withTimeout(
        xapi.Command.CallHistory.DeleteEntry({ CallHistoryId: entry.CallHistoryId, DeleteConsecutiveDuplicates: 'True' }),
        COMMAND_TIMEOUT_MS, 'CallHistory DeleteEntry').then(() => true));
      return Boolean(removed);
    }
  } catch (e) {
    log.error({ 'Error': e, 'Message': 'Clearing the call history failed', 'Associated_Function': 'clearLatest()' });
  }
  return false;
}
