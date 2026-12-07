//Follows the calls: which ones reached Connected, how long each lasted, and the longest connected call since the room was last idle.
//Only the id, the status and the ghost flag of a call are looked at; the other fields of the answer (number, address) are neither
//copied nor stored
import xapi from 'xapi';
import { attempt, withTimeout } from '../shared/xapi.js';
import { listen, guarded } from '../shared/listen.js';
import { isNoEntry, liveCalls } from '../shared/common.js';
import { COMMAND_TIMEOUT_MS, MAX_CALL_SECONDS, DURATION_TOLERANCE_SECONDS } from './constants.js';

//ASSUMPTION, to verify on a device: Status Call resolves with a list of { id, Status } (one object when there is a single call,
//an error "No match on address expression" or an empty answer without a call), Status is 'Connected' (or 'OnHold') once the call
//is up, and a call that ended is reported by the feedback with { id, ghost: 'True' }
const CONNECTED = ['Connected', 'OnHold'];
//ASSUMPTION, to verify on a device: CallIds are not reused within an uptime of the device (an ended call is remembered by its id
//for this long, so that a stale read of Status Call and the second report of the same end are recognized)
const GONE_MS = 60000;

//ASSUMPTION, to verify on a device: Event CallDisconnect has { CallId, Duration } with Duration in seconds
//(used only when it is a plausible number)
function normalize(answer) {
  return liveCalls(answer).map((call) => ({ id: String(call.id), connected: CONNECTED.includes(String(call.Status)) }));
}

export function createCalls({ log }) {
  //id -> { connected (reached Connected), connectedAt (ms), exact (false when the call was already running at the first read) }
  const tracked = new Map();
  //id -> when it ended
  const gone = new Map();
  //The connected calls that ended since the session began: id -> { seconds, measured, exact, fromDevice }; undefined without one
  let session;
  const startListeners = [];
  const endListeners = [];
  //The first successful read of Status Call: the calls on it were running before the macro started
  let firstRead = true;
  let inFlight;
  let queued = false;

  const notify = (listeners) => {
    for (const fn of listeners) {
      try {
        fn();
      } catch (e) {
        log.error({ 'Error': e, 'Message': 'A call listener failed', 'Associated_Function': 'notify()' });
      }
    }
  };

  async function readCalls() {
    try {
      return normalize(await withTimeout(xapi.Status.Call.get(), COMMAND_TIMEOUT_MS, 'Status Call'));
    } catch (e) {
      //No call is answered with an error
      if (isNoEntry(e)) {
        return [];
      }
      log.debug({ 'Message': 'Status Call cannot be read, the calls stay as they are', 'Associated_Function': 'readCalls()' });
      return undefined;
    }
  }

  const plausible = (seconds) => Number.isFinite(seconds) && seconds >= 0 && seconds <= MAX_CALL_SECONDS;

  //Forgets ended calls that are older than GONE_MS
  function pruneGone(now) {
    for (const [id, at] of gone) {
      if (now - at > GONE_MS) {
        gone.delete(id);
      }
    }
  }

  //A device duration is believed when it is plausible and not far above the measured length (unless the measurement is not exact)
  const believable = (seconds, measured, exact) => plausible(seconds) && (measured === undefined || !exact || seconds <= measured + DURATION_TOLERANCE_SECONDS);

  //The second report of an end that was seen already: a duration of the device improves the length, as long as the session is open
  //(after the question was decided the session is gone and the late duration cannot help)
  function upgrade(id, durationSeconds) {
    const entry = session && session.calls.get(id);
    if (entry && !entry.fromDevice && believable(durationSeconds, entry.measured, entry.exact)) {
      entry.seconds = durationSeconds;
      entry.fromDevice = true;
    }
  }

  //A call ended. durationSeconds: the Duration of the device, undefined when only the status told
  function finish(id, durationSeconds) {
    const now = Date.now();
    pruneGone(now);
    const record = tracked.get(id);
    if (!record && gone.has(id)) {
      upgrade(id, durationSeconds);
      return;
    }
    tracked.delete(id);
    gone.set(id, now);
    //A call that was never seen counts as connected only when the device reports a duration
    const connected = record ? record.connected : (plausible(durationSeconds) && durationSeconds > 0);
    if (connected) {
      const exact = record ? record.exact : false;
      const measured = record && record.connectedAt !== undefined ? Math.max(0, Math.round((now - record.connectedAt) / 1000)) : undefined;
      const fromDevice = believable(durationSeconds, measured, exact);
      session = session || { calls: new Map() };
      session.calls.set(id, { seconds: fromDevice ? durationSeconds : (measured === undefined ? 0 : measured), measured, exact, fromDevice });
    }
    if (tracked.size === 0) {
      notify(endListeners);
    }
  }

  function apply(list) {
    const now = Date.now();
    pruneGone(now);
    const exact = !firstRead;
    firstRead = false;
    const seen = new Set();
    let started = false;
    for (const call of list) {
      seen.add(call.id);
      if (gone.has(call.id)) {
        continue;
      }
      if (!tracked.has(call.id)) {
        tracked.set(call.id, { connected: false, connectedAt: undefined, exact });
        started = true;
      }
      const record = tracked.get(call.id);
      if (call.connected && !record.connected) {
        record.connected = true;
        record.connectedAt = now;
      }
    }
    for (const id of [...tracked.keys()]) {
      if (!seen.has(id)) {
        finish(id, undefined);
      }
    }
    if (started && tracked.size > 0) {
      notify(startListeners);
    }
  }

  //Reads Status Call; at most one read is in flight and one more is queued, however many events arrive meanwhile
  function refresh() {
    if (inFlight) {
      queued = true;
      return inFlight;
    }
    inFlight = (async () => {
      try {
        do {
          queued = false;
          const list = await readCalls();
          if (list) {
            apply(list);
          }
        } while (queued);
      } catch (e) {
        log.error({ 'Error': e, 'Message': 'Following the calls failed', 'Associated_Function': 'refresh()' });
      } finally {
        inFlight = undefined;
      }
    })();
    return inFlight;
  }

  async function start() {
    listen(xapi.Status, ['Call'], guarded(log, 'Handling a call', () => refresh()), log);
    listen(xapi.Status, ['SystemUnit', 'State', 'NumberOfActiveCalls'], guarded(log, 'Handling the number of calls', () => refresh()), log);
    listen(xapi.Event, ['CallDisconnect'], guarded(log, 'Handling the end of a call', (event) => {
      const id = event && event.CallId !== undefined ? String(event.CallId) : '';
      if (id !== '') {
        finish(id, event.Duration === undefined ? undefined : Number(event.Duration));
      }
      return refresh();
    }), log);
    //A call that is running at the start has no known start: its length counts from now
    await refresh();
  }

  //Another call (or an unknown one) is running now
  const running = () => tracked.size > 0;

  //The length in seconds of the longest connected call since the session began, undefined when no call reached Connected
  function longest() {
    if (!session || session.calls.size === 0) {
      return undefined;
    }
    return Math.max(...[...session.calls.values()].map((entry) => entry.seconds));
  }

  //The question for this session is decided: the next call begins a new one
  const consume = () => { session = undefined; };

  //The number of active calls as the device counts them, undefined when it cannot be read
  async function activeCalls() {
    const value = await attempt('activeCalls()', 'Reading the number of calls', () => withTimeout(
      xapi.Status.SystemUnit.State.NumberOfActiveCalls.get(), COMMAND_TIMEOUT_MS, 'Status SystemUnit State NumberOfActiveCalls'));
    const number = Number(value);
    return value === undefined || value === null || value === '' || isNaN(number) ? undefined : number;
  }

  return {
    start,
    running,
    longest,
    consume,
    activeCalls,
    onStarted: (fn) => { startListeners.push(fn); },
    onLastEnded: (fn) => { endListeners.push(fn); }
  };
}
