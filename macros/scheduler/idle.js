//Whether the room is idle: every enabled condition of config.idle holds. Every condition is read from the device right now
//(USB mode and privacy come from the bus, see shared/peers.js). Resolves undefined for an idle room, else the reason as text
import xapi from 'xapi';
import { attempt, withTimeout } from '../shared/xapi.js';
import { isMissing } from '../shared/common.js';
import { config } from './config.js';
import { COMMAND_TIMEOUT_MS } from './constants.js';

const ACTIVE_CALLS = 'SystemUnit State NumberOfActiveCalls';
//ASSUMPTION, to verify on a device: Status SystemUnit State NumberOfInProgressCalls counts calls that are dialling or ringing
const IN_PROGRESS_CALLS = 'SystemUnit State NumberOfInProgressCalls';
const PRESENTATION = 'Conference Presentation LocalInstance';
const PRESENCE = 'RoomAnalytics PeoplePresence';
const NO_MATCH_REGEX = /no match on address expression/i;

//ASSUMPTION, to verify on a device: Status Conference Presentation LocalInstance is an empty list when nothing is shared.
//Only an empty list counts as nothing shared; anything else (a filled list, an object, a text, undefined, null) counts as a presentation
const isIdlePresentation = (value) => Array.isArray(value) && value.length === 0;

export function createIdle({ peers, caps, log }) {
  let presenceNoted = false;

  const read = (path) => attempt('read()', `Reading Status ${path}`, () => withTimeout(xapi.status.get(path), COMMAND_TIMEOUT_MS, `Status ${path}`));

  async function readNumber(path) {
    const value = await read(path);
    const number = Number(value);
    return value === undefined || value === '' || !isFinite(number) ? undefined : number;
  }

  async function callsReason() {
    const active = await readNumber(ACTIVE_CALLS);
    if (active === undefined) {
      return 'the number of calls cannot be read';
    }
    //Only a definitive "missing" means the device has no such status; an unsure probe or a failing read is not idle
    const probe = await caps.probeStatus(IN_PROGRESS_CALLS);
    if (!probe.value && !probe.definitive) {
      return 'the number of calls cannot be read';
    }
    let progressing = 0;
    if (probe.value) {
      progressing = await readNumber(IN_PROGRESS_CALLS);
      if (progressing === undefined) {
        return 'the number of calls cannot be read';
      }
    }
    return active + progressing > 0 ? 'a call is running' : undefined;
  }

  //ASSUMPTION, to verify on a device: without a local presentation the status may be missing ("No match on address expression");
  //that counts as no presentation, any other failure as unknown
  async function presentationReason() {
    let value;
    try {
      value = await withTimeout(xapi.status.get(PRESENTATION), COMMAND_TIMEOUT_MS, `Status ${PRESENTATION}`);
    } catch (e) {
      if (isMissing(e, NO_MATCH_REGEX)) {
        return undefined;
      }
      log.debug({ 'Error': e, 'Message': `Reading Status ${PRESENTATION} failed`, 'Associated_Function': 'presentationReason()' });
      return 'the presentation state cannot be read';
    }
    return isIdlePresentation(value) ? undefined : 'a presentation is running';
  }

  //ASSUMPTION, to verify on a device: Status RoomAnalytics PeoplePresence is 'Yes' when somebody is in the room, and exists only with presence detection on
  async function peopleReason() {
    const probe = await caps.probeStatus(PRESENCE);
    if (!probe.value) {
      if (!probe.definitive) {
        return 'the presence status cannot be checked';
      }
      if (!presenceNoted) {
        presenceNoted = true;
        log.info(`Status ${PRESENCE} is not available, the room counts as idle for the people condition`);
      }
      return undefined;
    }
    const value = await read(PRESENCE);
    if (value === undefined) {
      return 'the presence cannot be read';
    }
    //Only 'No' is idle: 'Yes', 'Unknown' and anything else counts as people
    if (value === 'No') {
      return undefined;
    }
    return value === 'Yes' ? 'people are in the room' : 'the presence is unknown (is presence detection on?)';
  }

  //The reason the room is not idle, or undefined. USB mode and privacy are looked at before and after the device is read,
  //because a message may arrive meanwhile
  async function check() {
    const peerReason = () => (peers.blocked() || {}).text;
    //Only when nothing blocks now: a message that said so may not have come from USB mode or privacy
    if (peers.blocked() === undefined) {
      await peers.refresh();
    }
    let reason = peerReason();
    if (reason === undefined && config.idle.noCall) {
      reason = await callsReason();
    }
    if (reason === undefined && config.idle.noPresentation) {
      reason = await presentationReason();
    }
    if (reason === undefined && config.idle.noPeople) {
      reason = await peopleReason();
    }
    return reason === undefined ? peerReason() : reason;
  }

  return { check };
}
