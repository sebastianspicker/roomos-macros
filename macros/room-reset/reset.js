//The reset itself: debounce and coalescing of the triggers, the checks right before acting and before every step (never in a call,
//not during USB mode or privacy) and the report afterwards (log, storage, bus)
import xapi from 'xapi';
import { attempt, withTimeout } from '../shared/xapi.js';
import { isMissing } from '../shared/common.js';
import { emitAll } from '../shared/listen.js';
import { createCapabilities } from '../shared/capabilities.js';
import { TOPICS } from '../shared/bus.js';
import { config } from './config.js';
import { LAST_RESET_KEY, COMMAND_TIMEOUT_MS, DEFERRED_FRESH_MS } from './constants.js';

const KEEPS_PRESENTATION = ['callEnded', 'bookingEnded'];
const ACTIVE_CALLS = 'SystemUnit State NumberOfActiveCalls';
//ASSUMPTION, to verify on a device: Status SystemUnit State NumberOfInProgressCalls counts calls that are dialling or ringing
const IN_PROGRESS_CALLS = 'SystemUnit State NumberOfInProgressCalls';
//The answer of a status that the device does not have
const MISSING_REGEX = /no match|not found/i;

//run: actions.run; blocked: peers.blocked; refreshPeers: peers.refresh; publish: bus.publish; storage: Room_Reset_Storage
export function createReset({ run, blocked, refreshPeers = () => Promise.resolve(), publish, storage, log }) {
  const caps = createCapabilities();
  let running = false;
  //The latest trigger that was skipped (or stopped) because USB mode or privacy was active, and when: { trigger, at }. It runs
  //when that is over
  let deferred;
  //The reset that waits for its timer: { trigger, due, timer }
  let pending;
  let lastDoneAt = -Infinity;
  //The last reset left the presentation alone (a call or booking ended while somebody was there)
  let lastKept = false;
  const listeners = [];
  const refusedListeners = [];

  async function readNumber(path) {
    const value = await attempt('readNumber()', `Reading Status ${path}`, () => withTimeout(xapi.status.get(path), COMMAND_TIMEOUT_MS, `Status ${path}`));
    const number = Number(value);
    return value === undefined || !isFinite(number) ? undefined : number;
  }

  //The calls that are active or in progress, read from the device now; undefined when they cannot be read (counts as a call, see
  //verdict). Only a definitive "missing" means the device has no status of calls in progress; an unsure probe or a failing read is unknown
  async function countCalls() {
    const active = await readNumber(ACTIVE_CALLS);
    if (active === undefined) {
      return undefined;
    }
    const probe = await caps.probeStatus(IN_PROGRESS_CALLS);
    if (!probe.value && probe.definitive) {
      return active;
    }
    if (!probe.value) {
      //The probe is unsure (e.g. no xapi.doc): the status itself decides; "missing" means the device has no such status
      return readInProgressUnsure(active);
    }
    const progressing = await readNumber(IN_PROGRESS_CALLS);
    return progressing === undefined ? undefined : active + progressing;
  }

  async function readInProgressUnsure(active) {
    try {
      const number = Number(await withTimeout(xapi.status.get(IN_PROGRESS_CALLS), COMMAND_TIMEOUT_MS, `Status ${IN_PROGRESS_CALLS}`));
      return isFinite(number) ? active + number : undefined;
    } catch (e) {
      return isMissing(e, MISSING_REGEX) ? active : undefined;
    }
  }

  //Why the room must not be reset now: { code, text, peer }, or undefined. USB mode and privacy are checked again after the calls
  //were read, because a message may arrive while they are read
  async function verdict() {
    let peer = blocked();
    if (peer !== undefined) {
      return { ...peer, peer: true };
    }
    const calls = await countCalls();
    if (calls === undefined) {
      return { code: 'unknown', text: 'the number of calls cannot be read', peer: false };
    }
    if (calls > 0) {
      return { code: 'call', text: 'a call is running', peer: false };
    }
    peer = blocked();
    return peer === undefined ? undefined : { ...peer, peer: true };
  }

  //True only when the device says so: no local presentation and nobody in the room
  async function roomLooksEmpty() {
    const read = (path) => attempt('roomLooksEmpty()', `Reading Status ${path}`, () => withTimeout(xapi.status.get(path), COMMAND_TIMEOUT_MS, `Status ${path}`));
    if (await read('RoomAnalytics PeoplePresence') !== 'No') {
      return false;
    }
    const shared = await read('Conference Presentation LocalInstance');
    return Array.isArray(shared) && shared.length === 0;
  }

  //Only the button tells the user why nothing happened
  function refused(trigger, code) {
    if (trigger !== 'button') {
      return;
    }
    emitAll(refusedListeners, [code], log, 'A refusal listener failed', 'refused()');
  }

  async function remember(trigger) {
    try {
      //For diagnostics only, nothing reads it back
      await storage.write(LAST_RESET_KEY, { at: new Date().toISOString(), trigger });
    } catch (e) {
      log.warn({ 'Error': e, 'Message': 'The time of the reset cannot be stored', 'Associated_Function': 'remember()' });
    }
  }

  function summary(trigger, result) {
    const list = (names) => (names.length > 0 ? names.join(', ') : 'none');
    const failed = result.failed.length > 0 ? `; failed: ${list(result.failed)}` : '';
    return `Room reset (${trigger}). Done: ${list(result.done)}; skipped: ${list(result.skipped)}${failed}`;
  }

  async function execute(trigger) {
    if (running) {
      log.debug(`Trigger "${trigger}" dropped: a reset is running`);
      refused(trigger, 'running');
      return;
    }
    running = true;
    try {
      //Read now, not remembered from an event: a call may have started while the trigger waited. USB mode and privacy are asked too:
      //a message that said they are over may not have come from them
      await refreshPeers();
      const why = await verdict();
      if (why !== undefined) {
        log.info(`Room reset (${trigger}) skipped: ${why.text}`);
        if (why.peer && trigger !== 'button') {
          deferred = { trigger, at: Date.now() };
        }
        refused(trigger, why.code);
        return;
      }
      let stopped;
      const result = await run({
        trigger,
        proceed: async () => {
          stopped = await verdict();
          return stopped === undefined;
        }
      });
      if (stopped !== undefined) {
        const steps = result.done.length + result.skipped.length + result.failed.length;
        log.info(`Room reset (${trigger}) stopped after ${steps} steps: ${stopped.text}`);
        if (stopped.peer && trigger !== 'button') {
          deferred = { trigger, at: Date.now() };
        }
        refused(trigger, 'stopped');
        return;
      }
      log.info(summary(trigger, result));
      lastDoneAt = Date.now();
      lastKept = result.kept;
      deferred = undefined;
      //Not awaited: a slow write must not hold the next trigger
      remember(trigger);
      emitAll(listeners, [trigger, result], log, 'A reset listener failed', 'execute()');
      await publish(TOPICS.ROOM_RESET, { trigger, actions: result.done });
    } catch (e) {
      log.error({ 'Error': e, 'Message': `The reset (${trigger}) failed`, 'Associated_Function': 'execute()' });
    } finally {
      running = false;
    }
  }

  function arm() {
    clearTimeout(pending.timer);
    pending.timer = setTimeout(() => {
      const { trigger } = pending;
      pending = undefined;
      execute(trigger);
    }, Math.max(0, pending.due - Date.now()));
  }

  //A trigger asks for a reset. delayMs: how long to wait (the debounce of the call end). Triggers that come in while one waits
  //join it: a trigger without delay brings the reset forward, one with a delay restarts the wait. A trigger while a reset runs,
  //or within debounceSeconds after one, is dropped. immediate (the button) runs the reset at once, whatever waits.
  //Returns true when the trigger was taken (started, queued or joined a wait), false when it was dropped
  function request(trigger, { delayMs = 0, immediate = false } = {}) {
    if (running) {
      log.debug(`Trigger "${trigger}" dropped: a reset is running`);
      refused(trigger, 'running');
      return false;
    }
    if (immediate) {
      clearTimeout(pending && pending.timer);
      pending = undefined;
      execute(trigger);
      return true;
    }
    const now = Date.now();
    //since < 0: the clock stepped back
    const since = now - lastDoneAt;
    //A trigger that says more than the end of a call still has something to do
    const more = lastKept && !KEEPS_PRESENTATION.includes(trigger);
    if (since >= 0 && since < config.debounceSeconds * 1000 && !more) {
      log.debug(`Trigger "${trigger}" dropped: the room was reset a moment ago`);
      return false;
    }
    if (pending === undefined) {
      pending = { trigger, due: now + delayMs, timer: undefined };
      arm();
    } else if (pending.due > now) {
      pending.due = now + delayMs;
      arm();
    }
    //The end of a call or booking keeps a presentation while somebody is there; a trigger that says more takes its place
    if (KEEPS_PRESENTATION.includes(pending.trigger)) {
      pending.trigger = trigger;
    }
    return true;
  }

  //fn(trigger, { done, skipped, failed }) runs after every reset that was done
  const onReset = (fn) => { listeners.push(fn); };

  //fn(code) runs when a reset of the button did not happen: 'call', 'usb', 'privacy', 'unknown', 'running' or 'stopped'
  const onRefused = (fn) => { refusedListeners.push(fn); };

  //USB mode or privacy ended: the trigger that was skipped for them runs now, after the debounce (USB mode may still be restoring)
  //A trigger from long ago says nothing about the room now: it only runs when nobody is there and nothing is presented
  async function resume() {
    const job = deferred;
    if (job === undefined) {
      return;
    }
    const age = Date.now() - job.at;
    if ((age < 0 || age > DEFERRED_FRESH_MS) && !await roomLooksEmpty()) {
      if (deferred === job) {
        deferred = undefined;
        log.info(`The reset (${job.trigger}) that was skipped ${Math.round(Math.abs(age) / 60000)} minutes ago is dropped: the room may be in use`);
      }
      return;
    }
    request(job.trigger, { delayMs: config.debounceSeconds * 1000 });
  }

  return { request, onReset, onRefused, resume };
}
