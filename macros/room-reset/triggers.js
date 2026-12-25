//The triggers that watch the device: the end of the last call, standby or halfwake, and an empty room.
//They only ask reset.request(); whether a reset runs is decided there
import xapi from 'xapi';
import { attempt, withTimeout } from '../shared/xapi.js';
import { createCapabilities } from '../shared/capabilities.js';
import { config } from './config.js';
import { COMMAND_TIMEOUT_MS } from './constants.js';
import { listen, guarded } from '../shared/listen.js';

const PRESENCE_PATH = 'RoomAnalytics PeoplePresence';

export function createTriggers({ reset, log }) {
  //The calls are known to the call trigger and to the idle trigger
  let calls;
  let previousCalls;
  const callListeners = [];

  function onCalls(value) {
    const next = Number(value) || 0;
    previousCalls = calls;
    calls = next;
    if (config.triggers.callEnded && previousCalls > 0 && next === 0) {
      reset.request('callEnded', { delayMs: config.debounceSeconds * 1000 });
    }
    for (const listener of callListeners) {
      listener();
    }
  }

  async function watchCalls() {
    //The listener comes first; an event that arrives while the initial value is read is newer and wins
    let seen = false;
    listen(xapi.Status, ['SystemUnit', 'State', 'NumberOfActiveCalls'], guarded(log, 'Handling the number of calls', (value) => {
      seen = true;
      onCalls(value);
    }), log);
    const initial = await attempt('watchCalls()', 'Reading the number of calls', () => withTimeout(
      xapi.Status.SystemUnit.State.NumberOfActiveCalls.get(), COMMAND_TIMEOUT_MS, 'Status SystemUnit State NumberOfActiveCalls'));
    if (!seen) {
      calls = initial === undefined ? 0 : Number(initial) || 0;
    }
  }

  //'Halfwake' resets on halfwake and on standby, 'Standby' on standby only. Halfwake right after Standby is somebody who comes in, not
  //the end of a use; after EnteringStandby it can still be the way down
  async function watchStandby() {
    const mode = config.triggers.standby;
    if (mode === 'Off') {
      return;
    }
    let state;
    listen(xapi.Status, ['Standby', 'State'], guarded(log, 'Handling standby', (value) => {
      const wakingUp = state === 'Standby';
      state = value;
      if (value === 'Standby' || (mode === 'Halfwake' && value === 'Halfwake' && !wakingUp)) {
        reset.request('standby');
      }
    }), log);
    const initial = await attempt('watchStandby()', 'Reading Status Standby State', () => withTimeout(xapi.Status.Standby.State.get(), COMMAND_TIMEOUT_MS, 'Status Standby State'));
    if (state === undefined) {
      state = initial;
    }
  }

  //Nobody in the room and no call for idleMinutes: one reset. The next one needs someone to have been in the room since a reset
  async function watchIdle() {
    const minutes = config.triggers.idleMinutes;
    if (minutes <= 0) {
      return;
    }
    //ASSUMPTION, to verify on a device: Status RoomAnalytics PeoplePresence is 'Yes' or 'No' (and needs RoomAnalytics PeoplePresenceDetector: On)
    const probe = await createCapabilities().probeStatus(PRESENCE_PATH);
    if (!probe.value) {
      log.warn({ 'Message': `Status ${PRESENCE_PATH} is not available on this device, triggers.idleMinutes is switched off`, 'Associated_Function': 'watchIdle()' });
      return;
    }
    let presence;
    let someoneCame = true;
    let timer;

    function evaluate() {
      clearTimeout(timer);
      timer = undefined;
      if (presence === 'No' && !(calls > 0) && someoneCame) {
        timer = setTimeout(() => {
          timer = undefined;
          reset.request('idle');
          //Without a reset (a call, USB mode ...) it is tried again after the same time
          evaluate();
        }, minutes * 60000);
      }
    }

    let seen = false;
    listen(xapi.Status, ['RoomAnalytics', 'PeoplePresence'], guarded(log, 'Handling the presence', (value) => {
      seen = true;
      presence = value;
      if (value === 'Yes') {
        someoneCame = true;
      }
      evaluate();
    }), log);
    callListeners.push(evaluate);
    reset.onReset(() => {
      someoneCame = presence === 'Yes';
      evaluate();
    });
    const initial = await attempt('watchIdle()', `Reading Status ${PRESENCE_PATH}`, () => withTimeout(
      xapi.Status.RoomAnalytics.PeoplePresence.get(), COMMAND_TIMEOUT_MS, `Status ${PRESENCE_PATH}`));
    if (!seen) {
      presence = initial;
    }
    evaluate();
  }

  async function start() {
    await watchCalls();
    await watchStandby();
    await watchIdle();
  }

  return { start };
}
