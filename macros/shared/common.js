//Helpers that many macros repeat (not in xapi.js, which USB Mode bundles whole)
import xapi from 'xapi';
import { attempt, withTimeout, isPlainObject } from './xapi.js';

//Resolves true when the command worked, false after a logged failure; label is what a timeout says
export function runCommand(description, task, { context = 'runCommand()', timeoutMs = 15000, label = description } = {}) {
  return attempt(context, description, async () => {
    await withTimeout(task(), timeoutMs, label);
    return true;
  }).then(Boolean);
}

//Resolves true when the alert was shown; description is what the log says when it fails
export function showAlert(title, text, seconds, context, description = 'Showing the alert') {
  return runCommand(description, () => xapi.Command.UserInterface.Message.Alert.Display({
    Title: title, Text: text, Duration: seconds
  }), { context, label: 'Alert Display' });
}

//Whether an error says that a path does not exist (pattern: how broad)
export function isMissing(e, pattern = /no match|not found|unknown/i) {
  return pattern.test(String(e && e.message !== undefined ? e.message : e));
}

//A status read without an entry ("No match on address expression"): no call, an empty list
export const isNoEntry = (e) => isMissing(e, /no match/i);

//Status Call as the calls that still exist (a single call may come as an object; an ended one is a ghost)
export function liveCalls(answer) {
  const list = Array.isArray(answer) ? answer : (isPlainObject(answer) ? [answer] : []);
  return list.filter((call) => call && call.id !== undefined && call.ghost !== 'True');
}

//Status Conference Presentation LocalInstance: a filled list or an object
export function isSharing(value) {
  return Array.isArray(value) ? value.length > 0 : isPlainObject(value);
}

//Status RoomAnalytics PeoplePresence
export function parsePresence(value) {
  return value === 'Yes' ? true : (value === 'No' ? false : undefined);
}

export function sameType(a, b) {
  return String(a).toLowerCase() === String(b).toLowerCase();
}
