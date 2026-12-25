//Generic join engine: dials a number and follows the call it started, sends DTMF one at a time (also after the call connected),
//and reports calls that were placed elsewhere (the native dialler, a booking). It knows nothing about a conferencing service
import xapi from 'xapi';
import { sleep, withTimeout } from './xapi.js';
import { createLogger } from './log.js';
import { isNoEntry, liveCalls } from './common.js';

//grace: how long a call is looked for after a Dial that timed out (the device may have placed it nevertheless)
const DEFAULT_TIMEOUTS = { command: 15000, connect: 120000, grace: 5000 };
const GRACE_STEP_MS = 1000;
//How long the first dial waits for the calls that run already
const FIRST_READ_MS = 3000;
//The message of withTimeout()
const TIMEOUT_REGEX = /timed out after/;

const text = (value) => (value === undefined || value === null ? '' : String(value));
//Command.Call.DTMFSend takes the CallId as a number
const commandId = (id) => (/^\d+$/.test(id) ? Number(id) : id);

//The error of a dial or a DTMF may quote the number, the passcode or the PIN (a PIN may have a single digit): only its code and its message
//are logged. In the message the secrets of the operation (the dial string and its user part, the DTMF sequence) are replaced by a literal
//search (no regular expression is built from them), then anything that looks like an address, then every run of digits
export function redactError(e, secrets = []) {
  let message = e && e.message !== undefined ? String(e.message) : String(e);
  const parts = secrets.map(text).filter((secret) => secret !== '').sort((a, b) => b.length - a.length);
  for (const secret of parts) {
    message = message.split(secret).join('•••');
  }
  return { code: e && e.code !== undefined ? e.code : undefined, message: message.replace(/\S+@\S+/g, '<uri>').replace(/\d+/g, '•••') };
}

//The log fields of a call that could not be set up: only the code of the cause (CauseString may hold the remote address; the error of Dial the dial string)
export function failureFields(reason, cause) {
  const fields = { 'Reason': reason };
  if (cause && cause.CauseType !== undefined) {
    fields['Cause_Type'] = text(cause.CauseType);
  }
  if (cause && cause.CauseValue !== undefined) {
    fields['Cause_Value'] = text(cause.CauseValue);
  }
  return fields;
}

//The part in front of the @ of a number, lower case ('' for an empty number)
const userPart = (number) => text(number).split('@')[0].toLowerCase();

//ASSUMPTION, to verify on a device: Status Call resolves with a list of { id, Status, RemoteNumber, CallType } (one object when
//there is a single call), a call that ended is reported by the feedback with { id, ghost: 'True' } and by the event
//CallDisconnect { CallId, CauseType, CauseValue, CauseString }; the answer of Dial has the CallId of the new call
function normalizeCalls(answer) {
  return liveCalls(answer)
    .map((call) => ({ id: text(call.id), status: text(call.Status), remoteNumber: text(call.RemoteNumber), callType: text(call.CallType) }));
}

export function createJoin({ log = createLogger('join'), timeouts } = {}) {
  const limits = { ...DEFAULT_TIMEOUTS, ...timeouts };
  const calls = new Map();     // call id -> { id, remoteNumber, callType, connected, watchers: Set }
  const dials = new Map();     // call id -> the record of the dial that started the call
  const watchers = [];         // { match, onConnected, onDisconnected }
  const gone = new Set();      // ids that a CallDisconnect event ended; a stale read that still lists them is ignored
  const afters = new Set();    // { id, delayMs, sequence, options, resolve, timer, started }
  let busy;                    // the record of the dial that is not connected, failed or timed out yet
  let listening = false;
  let refreshing = Promise.resolve();
  let refreshQueued = false;
  let dtmfQueue = Promise.resolve();

  const run = (fn, what, ...args) => {
    try {
      const result = fn(...args);
      if (result && typeof result.catch === 'function') {
        result.catch((e) => log.error({ 'Error': redactError(e, []), 'Message': `${what} failed`, 'Associated_Function': 'createJoin()' }));
      }
    } catch (e) {
      log.error({ 'Error': redactError(e, []), 'Message': `${what} failed`, 'Associated_Function': 'createJoin()' });
    }
  };

  const snapshot = (entry) => ({ callId: entry.id, remoteNumber: entry.remoteNumber, callType: entry.callType });

  //*****[Calls]**************************/
  //A match that throws counts as no match
  function matches(watcher, entry) {
    try {
      return Boolean(watcher.match(entry.remoteNumber, entry.id));
    } catch (e) {
      log.error({ 'Error': redactError(e, [entry.remoteNumber]), 'Message': 'The match function of a call watcher failed', 'Associated_Function': 'createJoin()' });
      return false;
    }
  }

  function deliver(entry) {
    if (!entry.connected) {
      return;
    }
    for (const watcher of watchers) {
      if (!entry.watchers.has(watcher) && matches(watcher, entry)) {
        entry.watchers.add(watcher);
        run(watcher.onConnected, 'A call watcher (connected)', snapshot(entry));
      }
    }
  }

  function linkConnected(record, id) {
    record.connected = true;
    clearTimeout(record.timer);
    if (busy === record) {
      busy = undefined;
    }
    //A call taken without a CallId and without a matching number (see adoptable) is reported with { certain: false }
    if (record.certain === false) {
      run(record.onConnected, 'onConnected', id, { certain: false });
    } else {
      run(record.onConnected, 'onConnected', id);
    }
  }

  function connected(entry) {
    entry.connected = true;
    const record = dials.get(entry.id);
    if (record && !record.abandoned && !record.connected) {
      linkConnected(record, entry.id);
    }
    deliver(entry);
    for (const job of afters) {
      if (job.id === entry.id && !job.started) {
        start(job);
      }
    }
  }

  //The call is gone: cause is the CallDisconnect event, undefined when only the status told
  function finish(id, cause) {
    const entry = calls.get(id);
    const record = dials.get(id);
    calls.delete(id);
    dials.delete(id);
    for (const job of [...afters]) {
      if (job.id === id) {
        clearTimeout(job.timer);
        afters.delete(job);
        job.resolve(false);
      }
    }
    if (!entry && !record && busy && busy.callId === undefined) {
      //The event came before the answer of Dial
      busy.early = busy.early || new Map();
      busy.early.set(id, cause);
    }
    if (entry && entry.connected) {
      //A watch that was stopped meanwhile is not told
      for (const watcher of entry.watchers) {
        if (watchers.includes(watcher)) {
          run(watcher.onDisconnected, 'A call watcher (disconnected)', snapshot(entry));
        }
      }
    }
    if (record) {
      clearTimeout(record.timer);
      if (busy === record) {
        busy = undefined;
      }
      if (!record.abandoned) {
        if (record.connected) {
          run(record.onDisconnected, 'onDisconnected', id, cause);
        } else {
          run(record.onFailed, 'onFailed', 'disconnected', cause);
        }
      }
      //Finished: the answer of Dial that may still come must not arm the timeout or link the call again
      record.abandoned = true;
    }
  }

  //The new call that a dial without a CallId in its answer takes: the one whose number holds the user part of the dialled number,
  //else the only new call (as long as just one appeared, it can only be the dialled one); undefined when it is not clear
  function adoptable(list) {
    if (!busy || !busy.dialled || busy.callId !== undefined) {
      return undefined;
    }
    const fresh = list.filter((call) => !calls.has(call.id) && !busy.known.has(call.id) && !gone.has(call.id));
    const named = fresh.find((call) => busy.user !== '' && call.remoteNumber.toLowerCase().includes(busy.user));
    if (named) {
      return { id: named.id, certain: true };
    }
    //A call that has no number yet is taken (a dialled call often shows its number only later); certain only when it is the only new call
    const blank = fresh.find((call) => call.remoteNumber === '');
    if (blank) {
      return { id: blank.id, certain: fresh.length === 1 };
    }
    return fresh.length === 1 ? { id: fresh[0].id, certain: false } : undefined;
  }

  function apply(list) {
    const adopt = adoptable(list);
    const seen = new Set(list.map((call) => call.id));
    for (const id of [...gone]) {
      if (!seen.has(id)) {
        gone.delete(id);
      }
    }
    for (const call of list) {
      if (gone.has(call.id)) {
        continue;
      }
      let entry = calls.get(call.id);
      if (!entry) {
        //A dial whose answer had no CallId takes the new call chosen before the loop (see adoptable)
        if (busy && busy.callId === undefined && adopt && call.id === adopt.id) {
          busy.callId = call.id;
          busy.certain = adopt.certain;
          dials.set(call.id, busy);
        }
        entry = { id: call.id, remoteNumber: '', callType: '', connected: false, watchers: new Set() };
        calls.set(call.id, entry);
      }
      entry.remoteNumber = call.remoteNumber || entry.remoteNumber;
      entry.callType = call.callType || entry.callType;
      if (call.status === 'Connected' && !entry.connected) {
        connected(entry);
      } else {
        deliver(entry);
      }
    }
    for (const id of [...calls.keys()]) {
      if (!seen.has(id)) {
        finish(id, undefined);
      }
    }
  }

  async function readCalls() {
    try {
      return normalizeCalls(await withTimeout(xapi.Status.Call.get(), limits.command, 'Status Call'));
    } catch (e) {
      //An answer of Status Call without a call means that there is no call
      if (isNoEntry(e)) {
        return [];
      }
      log.debug({ 'Error': redactError(e, []), 'Message': 'Status Call cannot be read, the calls stay as they are', 'Associated_Function': 'refresh()' });
      return undefined;
    }
  }

  //Reads Status Call and compares it with the calls that are known; reads are queued and requests that arrive meanwhile share one read
  function refresh() {
    if (refreshQueued) {
      return refreshing;
    }
    refreshQueued = true;
    refreshing = refreshing.then(async () => {
      refreshQueued = false;
      const list = await readCalls();
      if (list) {
        apply(list);
      }
    }).catch((e) => {
      log.error({ 'Error': redactError(e, []), 'Message': 'Following the calls failed', 'Associated_Function': 'refresh()' });
    });
    return refreshing;
  }

  function startListening() {
    if (listening) {
      return;
    }
    listening = true;
    try {
      xapi.Status.Call.on(() => { refresh(); });
    } catch (e) {
      log.warn({ 'Error': redactError(e, []), 'Message': 'Cannot watch Status Call', 'Associated_Function': 'startListening()' });
    }
    try {
      xapi.Event.CallDisconnect.on((event) => {
        const id = text(event && event.CallId);
        if (id !== '') {
          finish(id, event);
          gone.add(id);
        }
        refresh();
      });
    } catch (e) {
      log.warn({ 'Error': redactError(e, []), 'Message': 'Cannot watch the event CallDisconnect', 'Associated_Function': 'startListening()' });
    }
  }

  //*****[Dial]***************************/
  //After a Dial that timed out: reads Status Call until the new call is linked to the dial (see adoptable) or the grace period is over.
  //Resolves true when the dial has a call now
  async function adoptLate(record) {
    for (let waited = 0; ; waited += GRACE_STEP_MS) {
      await refresh();
      if (record.callId !== undefined) {
        return true;
      }
      if (waited >= limits.grace) {
        return false;
      }
      await sleep(GRACE_STEP_MS);
    }
  }

  //Dials number and follows the call. Resolves { ok, callId } when the device took the dial (ok false: it refused it, onFailed
  //was called). A call that ends before it connected calls onFailed, one that ends after connecting calls onDisconnected.
  //Rejects with code 'DIAL_BUSY' while an earlier dial is not connected, failed or timed out
  async function dial({ number, callType, onConnected, onFailed, onDisconnected }) {
    if (busy) {
      throw Object.assign(new Error('Another call is being dialled, wait until it is connected'), { code: 'DIAL_BUSY' });
    }
    const record = {
      callId: undefined, certain: undefined, user: userPart(number), connected: false, abandoned: false, timer: undefined, dialled: false, known: undefined, early: undefined,
      onConnected: onConnected || (() => { }), onFailed: onFailed || (() => { }), onDisconnected: onDisconnected || (() => { })
    };
    busy = record;
    if (!listening) {
      //The calls that run already must be known before the dial, or one of them is taken for the new call. A slow answer does not
      //hold up the dial for long
      startListening();
      await withTimeout(refresh(), FIRST_READ_MS, 'Status Call').catch(() => { });
    }
    record.known = new Set(calls.keys());
    record.dialled = true;
    let answer;
    //Whether the device named the call; the call of a Dial that timed out is only chosen from the list (see adoptable)
    let named = true;
    try {
      const args = callType ? { Number: number, CallType: callType } : { Number: number };
      answer = await withTimeout(xapi.Command.Dial(args), limits.command, 'Dial');
    } catch (e) {
      const timedOut = TIMEOUT_REGEX.test(String(e && e.message));
      //A Dial that timed out may still have placed the call: the engine stays busy (a second tap must not dial twice) and
      //looks for the new call for a while; the call is followed (DTMF, PIN) when it shows up
      if (timedOut && await adoptLate(record)) {
        answer = { CallId: record.callId };
        named = false;
      } else {
        busy = undefined;
        record.abandoned = true;
        log.warn({ 'Error': redactError(e, [number, text(number).split('@')[0]]), 'Message': timedOut ? 'The dial timed out and no call appeared' : 'The dial was refused by the device', 'Associated_Function': 'dial()' });
        run(record.onFailed, 'onFailed', 'refused', e);
        return { ok: false, callId: undefined };
      }
    }
    const callId = answer && answer.CallId !== undefined ? text(answer.CallId) : undefined;
    if (record.abandoned) {
      //The call was linked through Status Call and has ended before the answer came: onFailed was called already
      return { ok: true, callId, ended: true };
    }
    if (callId !== undefined) {
      //The device names the call, so a guess from Status Call no longer counts
      if (record.callId !== undefined && record.callId !== callId) {
        dials.delete(record.callId);
        if (record.connected) {
          //That was somebody else's call: the dialled one has yet to connect
          record.connected = false;
          busy = busy || record;
        }
      }
      dials.set(callId, record);
      if (named) {
        record.certain = true;
      }
    }
    record.callId = callId;
    record.timer = setTimeout(() => {
      if (busy === record) {
        busy = undefined;
      }
      if (!record.connected && !record.abandoned) {
        record.abandoned = true;
        //The user was told it failed: a late connect would get no PIN and no history clean-up; an uncertain call may be somebody else's
        if (record.callId !== undefined && record.certain !== false) {
          withTimeout(xapi.Command.Call.Disconnect({ CallId: commandId(record.callId) }), limits.command, 'Call Disconnect').catch((e) => log.warn({
            'Error': redactError(e, []), 'Message': 'The call that did not connect in time cannot be hung up', 'Associated_Function': 'dial()'
          }));
        }
        run(record.onFailed, 'onFailed', 'timeout');
      }
    }, limits.connect);
    //Connected before the Dial answer came
    const entry = callId !== undefined ? calls.get(callId) : undefined;
    if (entry && entry.connected && !record.connected) {
      linkConnected(record, callId);
    }
    if (callId !== undefined && record.early && record.early.has(callId)) {
      finish(callId, record.early.get(callId));
      return { ok: true, callId, ended: true };
    } else {
      await refresh();
    }
    return { ok: true, callId };
  }

  //*****[DTMF]***************************/
  async function sendNow(callId, sequence, { feedback, before, after } = {}) {
    let context;
    try {
      if (before) {
        context = await before();
      }
    } catch (e) {
      log.warn({ 'Error': redactError(e, [sequence]), 'Message': 'Preparing the DTMF failed', 'Associated_Function': 'sendDtmf()' });
    }
    try {
      const args = { CallId: commandId(text(callId)), DTMFString: sequence };
      if (feedback === 'Silent') {
        args.Feedback = 'Silent';
      }
      try {
        await withTimeout(xapi.Command.Call.DTMFSend(args), limits.command, 'Call DTMFSend');
      } catch (e) {
        //A timeout may have sent the DTMF already, so it is not sent twice
        if (feedback !== 'Silent' || TIMEOUT_REGEX.test(String(e && e.message))) {
          throw e;
        }
        //An older device does not know the argument Feedback
        log.debug({ 'Error': redactError(e, [sequence]), 'Message': 'Call DTMFSend with Feedback Silent was refused, it is sent again without Feedback', 'Associated_Function': 'sendDtmf()' });
        delete args.Feedback;
        await withTimeout(xapi.Command.Call.DTMFSend(args), limits.command, 'Call DTMFSend');
      }
      return true;
    } catch (e) {
      log.warn({ 'Error': redactError(e, [sequence]), 'Message': 'Call DTMFSend failed', 'Associated_Function': 'sendDtmf()' });
      return false;
    } finally {
      if (after) {
        try {
          await after(context);
        } catch (e) {
          log.warn({ 'Error': redactError(e, [sequence]), 'Message': 'Cleaning up after the DTMF failed', 'Associated_Function': 'sendDtmf()' });
        }
      }
    }
  }

  //Sends the DTMF to the call one at a time. Resolves true when it was sent, false when it failed (logged, never rejects).
  //The sequence is never logged. options: feedback 'Silent' (sent again without it when refused), before() runs just before
  //the send and its result is given to after(result), which runs afterwards even when the send failed
  function sendDtmf(callId, sequence, options = {}) {
    const result = dtmfQueue.then(() => sendNow(callId, sequence, options));
    dtmfQueue = result.catch(() => { });
    return result;
  }

  function start(job) {
    job.started = true;
    job.timer = setTimeout(async () => {
      afters.delete(job);
      if (!calls.has(job.id)) {
        job.resolve(false);
        return;
      }
      job.resolve(await sendDtmf(job.id, job.sequence, job.options));
    }, job.delayMs);
  }

  //Sends the sequence delayMs after the call connected (at once counted from now when it is connected already). Resolves true
  //when it was sent, false when the call ended first or the send failed
  function afterConnect(callId, sequence, delayMs, options = {}) {
    startListening();
    return new Promise((resolve) => {
      const job = { id: text(callId), sequence, delayMs, options, resolve, timer: undefined, started: false };
      afters.add(job);
      const entry = calls.get(job.id);
      if (entry && entry.connected) {
        start(job);
      } else {
        //A call that neither exists nor is being dialled cannot connect
        refresh().then(() => {
          if (afters.has(job) && !job.started && !calls.has(job.id) && !dials.has(job.id)) {
            afters.delete(job);
            resolve(false);
          }
        });
      }
    });
  }

  //match(remoteNumber, callId) -> boolean; onConnected(call) once for every call that matches and is connected (also one that was connected
  //before), onDisconnected(call) when such a call ends. call: { callId, remoteNumber, callType }. Returns a function that stops the watch
  function watchCalls({ match, onConnected, onDisconnected }) {
    const watcher = { match, onConnected: onConnected || (() => { }), onDisconnected: onDisconnected || (() => { }) };
    watchers.push(watcher);
    startListening();
    refresh().then(() => {
      for (const entry of calls.values()) {
        deliver(entry);
      }
    }).catch((e) => {
      log.error({ 'Error': redactError(e, []), 'Message': 'Delivering the calls to a watcher failed', 'Associated_Function': 'watchCalls()' });
    });
    return () => {
      const at = watchers.indexOf(watcher);
      if (at >= 0) {
        watchers.splice(at, 1);
      }
    };
  }

  //The ids of the calls that are known now
  const callIds = () => [...calls.keys()];

  return { dial, sendDtmf, afterConnect, watchCalls, refresh, callIds };
}
