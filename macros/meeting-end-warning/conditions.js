//Whether the room is in use, read from the device when a warning is due
import xapi from 'xapi';
import { attempt, withTimeout } from '../shared/xapi.js';
import { isSharing, parsePresence } from '../shared/common.js';
import { COMMAND_TIMEOUT_MS } from './constants.js';

export function createConditions({ log }) {
  let notedPresence = false;

  const read = (what, task) => attempt('createConditions()', `Reading ${what}`, () => withTimeout(task(), COMMAND_TIMEOUT_MS, what));

  async function inCall() {
    return Number(await read('NumberOfActiveCalls', () => xapi.Status.SystemUnit.State.NumberOfActiveCalls.get())) > 0;
  }

  //ASSUMPTION, to verify on a device: Status Conference Presentation LocalInstance is an empty list when nothing is shared
  //and a list (or object) with the instance otherwise
  async function presenting() {
    return isSharing(await read('Conference Presentation LocalInstance', () => xapi.Status.Conference.Presentation.LocalInstance.get()));
  }

  //ASSUMPTION, to verify on a device: Status RoomAnalytics PeoplePresence is 'Yes' or 'No' and is only filled when presence detection
  //is on; true or false, undefined when the status is not available
  async function presence() {
    try {
      const value = await withTimeout(xapi.Status.RoomAnalytics.PeoplePresence.get(), COMMAND_TIMEOUT_MS, 'PeoplePresence');
      return parsePresence(value);
    } catch {
      return undefined;
    }
  }

  //mode: the option "when". The status is read now, not remembered from earlier
  async function inUse(mode) {
    if (mode === 'always') {
      return true;
    }
    if (await inCall()) {
      return true;
    }
    if (mode === 'call') {
      return false;
    }
    if (await presenting()) {
      return true;
    }
    const people = await presence();
    if (people === undefined && !notedPresence) {
      notedPresence = true;
      log.info({ 'Message': 'RoomAnalytics PeoplePresence is not available, only a call or a presentation counts as use of the room', 'Associated_Function': 'inUse()' });
    }
    return people === true;
  }

  return { inCall, inUse };
}
