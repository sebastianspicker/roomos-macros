//Follows the calls and decides each one once: an outgoing call (and, if configured, an incoming one) to a destination that is not
//allowed is hung up and the room is told why. Every call is handled on its own: a slow hang-up or alert delays no other call
import xapi from 'xapi';
import { attempt, sleep, withTimeout } from '../shared/xapi.js';
import { listen, guarded } from '../shared/listen.js';
import { isNoEntry, liveCalls } from '../shared/common.js';
import { config } from './config.js';
import { COMMAND_TIMEOUT_MS, ALERT_SECONDS, ALERT_GAP_MS, HANGUP_ATTEMPTS, HANGUP_BACKOFF_MS } from './constants.js';
import { isAllowed, isEmergency, addressKind, hostForAlert, parseAddress } from './rules.js';

//A call whose hang-up was accepted but that is still listed after this long is hung up again
const STILL_LISTED_MS = 10000;
const READ_ATTEMPTS = 3;
const READ_PAUSE_MS = 500;

const text = (value) => (value === undefined || value === null ? '' : String(value));
//Command.Call.Disconnect takes the CallId as a number
const commandId = (id) => (/^\d+$/.test(id) ? Number(id) : id);

//ASSUMPTION, to verify on a device: Status Call resolves with a list of { id, Direction, Status, RemoteNumber, CallbackNumber } (one object
//when there is a single call) with Direction 'Outgoing' or 'Incoming'; for a dialled call RemoteNumber (or CallbackNumber) holds the
//dialled address and may be empty for a moment; a call that ended is reported by the feedback with { id, ghost: 'True' };
//calls of a native meeting app (Teams, Zoom, Webex app) may not be listed at all
function normalizeCalls(answer) {
  return liveCalls(answer).map((call) => ({
    id: text(call.id),
    direction: text(call.Direction).toLowerCase(),
    status: text(call.Status),
    number: text(call.RemoteNumber) || text(call.CallbackNumber)
  }));
}

//lists: { allow, alwaysAllow } (parsed entries); bypass: { isActive() }
export function createGuard({ lists, bypass, i18n, log }) {
  //call id -> { id, indicated, seen, decided, provisional, direction, status, number, timer, blocked, hanging, hungUpAt, alertKey, alertVars }
  const entries = new Map();
  let running = false;
  let again = false;
  let current = Promise.resolve();
  let lastReadOk = true;
  let lastAlertAt = -Infinity;

  const forget = (id) => {
    const entry = entries.get(id);
    if (entry) {
      clearTimeout(entry.timer);
      entries.delete(id);
    }
  };

  const newEntry = (id, props) => ({
    id, indicated: false, seen: false, decided: false, provisional: false, direction: '', status: '', number: '', timer: undefined,
    blocked: false, hanging: false, hungUpAt: undefined, alertKey: 'blockedText', alertVars: undefined, ...props
  });

  //Runs a task on its own; a failure is logged and never reaches the caller
  const detach = (what, task) => {
    guarded(log, what, task)();
  };

  //At most one alert in ALERT_GAP_MS, so a burst of blocked calls does not cover the screen
  function alert(textKey, vars) {
    const gap = Date.now() - lastAlertAt;
    if (gap >= 0 && gap < ALERT_GAP_MS) {
      log.debug({ 'Message': 'The alert is skipped, another one was shown a moment ago', 'Associated_Function': 'alert()' });
      return Promise.resolve();
    }
    lastAlertAt = Date.now();
    return attempt('createGuard()', 'Showing the alert', () => withTimeout(xapi.Command.UserInterface.Message.Alert.Display({
      Title: i18n.t('blockedTitle'),
      Text: i18n.t(textKey, vars),
      Duration: ALERT_SECONDS
    }), COMMAND_TIMEOUT_MS, 'Alert Display'));
  }

  //ASSUMPTION, to verify on a device: Call Reject { CallId } rejects a ringing incoming call, Call Disconnect { CallId } ends any call
  //A ringing incoming call is rejected, any other one disconnected; a Reject that fails falls back to Disconnect
  async function sendHangUp(entry) {
    const args = { CallId: commandId(entry.id) };
    const send = async (reject) => Boolean(await attempt('hangUp()', reject ? 'Rejecting the call' : 'Disconnecting the call', () => withTimeout(
      reject ? xapi.Command.Call.Reject(args) : xapi.Command.Call.Disconnect(args), COMMAND_TIMEOUT_MS,
      reject ? 'Call Reject' : 'Call Disconnect').then(() => true)));
    if (entry.direction === 'incoming' && entry.status === 'Ringing' && await send(true)) {
      return true;
    }
    return send(false);
  }

  //One round: up to HANGUP_ATTEMPTS attempts with a pause that grows (1 s, 2 s). The error is logged after the last one;
  //the next update of Status Call starts another round while the call is still listed
  async function hangUp(entry) {
    for (let attemptNo = 1; attemptNo <= HANGUP_ATTEMPTS; attemptNo++) {
      if (entries.get(entry.id) !== entry) {
        return false;
      }
      if (await sendHangUp(entry)) {
        return true;
      }
      if (attemptNo < HANGUP_ATTEMPTS) {
        await sleep(attemptNo * HANGUP_BACKOFF_MS);
      }
    }
    log.error({ 'Message': `A call that is not allowed could not be ended (${HANGUP_ATTEMPTS} attempts), it is tried again with the next update`, 'Associated_Function': 'hangUp()' });
    return false;
  }

  function startRound(entry) {
    if (entry.hanging) {
      return;
    }
    entry.hanging = true;
    detach('Ending a call', async () => {
      try {
        if (await hangUp(entry)) {
          entry.hungUpAt = Date.now();
          if (entry.alertKey !== undefined) {
            const key = entry.alertKey;
            entry.alertKey = undefined;
            //Not waited for: the alert is not part of the decision
            alert(key, entry.alertVars);
          }
        }
      } finally {
        entry.hanging = false;
      }
    });
  }

  //address: the number of the call, '' when it is not known
  function decide(entry, address) {
    entry.decided = true;
    clearTimeout(entry.timer);
    entry.timer = undefined;
    const known = address !== '';
    const parsed = known ? parseAddress(address) : undefined;
    if (parsed && parsed.bad === 'scheme') {
      log.debug({ 'Message': `The address has the scheme "${parsed.scheme}", which is not supported, so it is not allowed`, 'Associated_Function': 'decide()' });
    }
    const emergency = known && isEmergency(lists.alwaysAllow, address);
    const bypassed = !emergency && bypass.isActive();
    const listed = known && !emergency && !bypassed && isAllowed(lists.allow, address);
    const unknownAllowed = !known && config.unknownAction === 'allow';
    const allowed = emergency || bypassed || listed || unknownAllowed;
    const fields = {
      'Direction': entry.direction,
      'Destination_Kind': known ? addressKind(address) : 'unknown',
      'Reason': emergency ? 'emergency' : (bypassed ? 'bypass' : (known ? 'list' : 'unknown destination'))
    };
    if (unknownAllowed) {
      log.warn({ 'Message': 'Call allowed: its destination was not reported in time (unknownAction is allow)', ...fields, 'Associated_Function': 'decide()' });
    } else {
      log.info({ 'Message': allowed ? 'Call allowed' : 'Call blocked', ...fields });
    }
    if (allowed) {
      entry.provisional = unknownAllowed && !bypassed;
      return;
    }
    entry.blocked = true;
    if (entry.direction === 'incoming') {
      entry.alertKey = 'incomingText';
    } else if (!known) {
      entry.alertKey = 'unknownText';
    } else {
      const host = hostForAlert(address);
      entry.alertKey = host === '' ? 'blockedText' : 'blockedHostText';
      entry.alertVars = host === '' ? undefined : { host };
    }
    startRound(entry);
  }

  //The number or the direction did not show up in time
  async function onWait(entry) {
    entry.timer = undefined;
    if (entries.get(entry.id) !== entry || entry.decided) {
      return;
    }
    await refresh();
    if (entries.get(entry.id) !== entry || entry.decided) {
      return;
    }
    //Never decide on a read that failed: look again later
    if (!lastReadOk) {
      arm(entry);
      return;
    }
    if (!entry.seen) {
      //The call is not listed (any more): nothing to decide
      log.debug({ 'Message': 'A call that was announced is not listed, it is forgotten', 'Associated_Function': 'onWait()' });
      forget(entry.id);
      return;
    }
    //No direction by now: not an incoming call, so an outgoing one
    entry.direction = entry.direction || 'outgoing';
    if (entry.direction === 'incoming' && !config.blockIncoming) {
      entry.decided = true;
      return;
    }
    decide(entry, entry.number);
  }

  function arm(entry) {
    if (entry.timer === undefined && !entry.decided) {
      entry.timer = setTimeout(() => guarded(log, 'Waiting for the number', onWait)(entry), config.numberWaitMs);
    }
  }

  function evaluate(entry, call) {
    entry.wasConnected = entry.wasConnected || call.status === 'Connected';
    if (entry.decided) {
      //It was allowed only because its destination was not known: now it is, so the lists decide. Not once people are talking: the
      //number can be the one of an emergency centre, in a form that no list has
      if (entry.provisional && call.number !== '') {
        entry.provisional = false;
        if (entry.wasConnected) {
          log.warn({ 'Message': 'The destination of a running call is known only now; the call is not ended', 'Direction': entry.direction, 'Destination_Kind': addressKind(call.number), 'Associated_Function': 'evaluate()' });
          return;
        }
        entry.number = call.number;
        entry.status = call.status;
        decide(entry, entry.number);
      }
      return;
    }
    entry.status = call.status;
    entry.number = call.number || entry.number;
    const direction = call.direction || (entry.indicated ? 'outgoing' : '');
    if (direction !== 'outgoing' && direction !== 'incoming') {
      //Without a direction the call waits: if it is not incoming by then it is outgoing
      entry.direction = '';
      arm(entry);
      return;
    }
    entry.direction = direction;
    if (direction === 'incoming' && !config.blockIncoming) {
      entry.decided = true;
      clearTimeout(entry.timer);
      entry.timer = undefined;
      return;
    }
    //A number that was seen once counts, also when the device leaves it out later
    if (entry.number !== '' || call.status === 'Connected') {
      decide(entry, entry.number);
      return;
    }
    arm(entry);
  }

  function apply(list) {
    const seen = new Set(list.map((call) => call.id));
    for (const call of list) {
      let entry = entries.get(call.id);
      if (!entry) {
        entry = newEntry(call.id);
        entries.set(call.id, entry);
      }
      entry.seen = true;
      evaluate(entry, call);
      //A blocked call that was answered meanwhile (AutoAnswer) is not ringing any more: it is disconnected, not rejected
      if (entry.blocked) {
        entry.status = call.status;
        entry.direction = call.direction || entry.direction;
      }
      //A call that is not allowed and still listed is hung up again
      const now = Date.now();
      if (entry.blocked && !entry.hanging && (entry.hungUpAt === undefined || now - entry.hungUpAt > STILL_LISTED_MS || now < entry.hungUpAt)) {
        startRound(entry);
      }
    }
    //A call that is gone is forgotten; one that was only announced and is not listed yet stays until it is decided
    for (const [id, entry] of [...entries]) {
      if (!seen.has(id) && (entry.seen || entry.decided)) {
        forget(id);
      }
    }
  }

  //Status Call, read up to READ_ATTEMPTS times; undefined when it cannot be read
  async function read() {
    for (let attemptNo = 1; attemptNo <= READ_ATTEMPTS; attemptNo++) {
      try {
        const calls = normalizeCalls(await withTimeout(xapi.Status.Call.get(), COMMAND_TIMEOUT_MS, 'Status Call'));
        lastReadOk = true;
        return calls;
      } catch (e) {
        //An answer of Status Call without a call means that there is no call
        if (isNoEntry(e)) {
          lastReadOk = true;
          return [];
        }
        log.debug({ 'Error': e, 'Message': 'Status Call cannot be read', 'Associated_Function': 'read()' });
        if (attemptNo < READ_ATTEMPTS) {
          await sleep(READ_PAUSE_MS);
        }
      }
    }
    lastReadOk = false;
    return undefined;
  }

  //Reads Status Call and decides new calls; requests that arrive meanwhile share one more read
  function refresh() {
    if (running) {
      again = true;
      return current;
    }
    running = true;
    current = (async () => {
      try {
        do {
          again = false;
          const list = await read();
          if (list) {
            apply(list);
          }
        } while (again);
      } catch (e) {
        log.error({ 'Error': e, 'Message': 'Following the calls failed', 'Associated_Function': 'refresh()' });
      } finally {
        running = false;
      }
    })();
    return current;
  }

  //ASSUMPTION, to verify on a device: Event OutgoingCallIndication has { CallId } and comes when a call is being set up
  function onIndication(event) {
    const id = text(event && event.CallId);
    if (id !== '' && !entries.has(id)) {
      const entry = newEntry(id, { indicated: true, direction: 'outgoing' });
      entries.set(id, entry);
      arm(entry);
    }
    return refresh();
  }

  function onDisconnect(event) {
    const id = text(event && event.CallId);
    if (id !== '') {
      forget(id);
    }
    return refresh();
  }

  //The listeners come first, then the calls that are running already are looked at
  async function start() {
    listen(xapi.Event, ['OutgoingCallIndication'], guarded(log, 'Handling a new outgoing call', onIndication), log);
    listen(xapi.Event, ['CallDisconnect'], guarded(log, 'Handling an ended call', onDisconnect), log);
    listen(xapi.Status, ['Call'], guarded(log, 'Following the calls', () => refresh()), log);
    await refresh();
  }

  return { start };
}
