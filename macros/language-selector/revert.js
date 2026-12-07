//The default language and the revert to it (standby, halfwake, end of a call, minutes after the last selection)
import xapi from 'xapi';
import { attempt, withTimeout, isPlainObject } from '../shared/xapi.js';
import { config } from './config.js';
import { DEFAULT_KEY, DEADLINE_KEY, COMMAND_TIMEOUT_MS, REVERT_RETRY_MS, REVERT_MAX_ATTEMPTS } from './constants.js';

//The language in a stored default: the old format is the plain name, the new one is { language, capturedAt }
function storedLanguage(stored) {
  if (typeof stored === 'string' && stored !== '') {
    return stored;
  }
  return isPlainObject(stored) && typeof stored.language === 'string' && stored.language !== '' ? stored.language : undefined;
}

//Stores the language as the default, with the time it was captured; a failure is logged and never thrown
export function storeDefault({ language, storage, log }) {
  return storage.write(DEFAULT_KEY, { language, capturedAt: Date.now() }).then(
    () => log.info({ 'Message': `The default language "${language}" is stored` }),
    (e) => log.error({ 'Error': e, 'Message': 'The default language could not be stored, it is used for this run', 'Associated_Function': 'storeDefault()' })
  );
}

//The language a revert goes back to: { language, capture }. language undefined switches reverting off.
//capture says that the language is not known yet and is taken from the first UserInterface Language event:
//'store' also stores it as the default, 'run' only uses it for this run (the storage could not be read, so a stored default must not be overwritten).
//An explicit config.defaultLanguage must be supported by the device (space: the Literal value space, undefined when unknown).
//'auto' is the language that was active when the macro first started on this device: it is stored once and kept after that.
//A stored default that the device does not support is replaced by the current language
export async function resolveDefault({ current, space, storage, log }) {
  const supported = (language) => !space || space.values.includes(language);
  const using = (language, how) => {
    if (language !== undefined) {
      log.info({ 'Message': `The default language is "${language}" (${how})` });
    }
  };
  const wanted = config.defaultLanguage;
  if (wanted !== 'auto') {
    if (typeof wanted !== 'string' || wanted === '' || !supported(wanted)) {
      log.warn({ 'Message': `defaultLanguage "${wanted}" is not supported by this device, reverting is switched off`, 'Associated_Function': 'resolveDefault()' });
      return { language: undefined };
    }
    using(wanted, 'configured');
    return { language: wanted };
  }
  try {
    const stored = storedLanguage(await storage.read(DEFAULT_KEY));
    if (stored !== undefined && supported(stored)) {
      using(stored, 'stored');
      return { language: stored };
    }
    if (stored !== undefined) {
      log.warn({ 'Message': `The stored default language "${stored}" is not supported by this device, the current language replaces it`, 'Associated_Function': 'resolveDefault()' });
    }
  } catch (e) {
    if (!e || e.code !== 'NOT_FOUND') {
      log.error({ 'Error': e, 'Message': 'The default language cannot be read from the storage, the current language is used for this run', 'Associated_Function': 'resolveDefault()' });
      using(current, 'current language, not stored');
      return { language: current, capture: current === undefined ? 'run' : undefined };
    }
  }
  if (current === undefined) {
    log.warn({ 'Message': 'The current language is unknown, the default language is taken from the first language event', 'Associated_Function': 'resolveDefault()' });
    return { language: undefined, capture: 'store' };
  }
  await storeDefault({ language: current, storage, log });
  using(current, 'current language');
  return { language: current };
}

//getCurrent() -> Promise of the language now, setLanguage(value) -> Promise<boolean>; queue: the transition queue.
//noteSelection() starts the afterMinutes timer; its deadline is stored (key revertAt), so a restart of the macro keeps it.
//onTrigger() runs when a revert is asked for, before the language is looked at
export function createRevert({ defaultLanguage, getCurrent, setLanguage, queue, storage, onTrigger, log }) {
  const state = { calls: 0, standby: undefined };
  let target = defaultLanguage;
  let timer;
  let retryTimer;
  let postponed = false;
  let deadlineStored = false;

  function clearTimer() {
    clearTimeout(timer);
    timer = undefined;
    postponed = false;
  }

  function storeDeadline(at) {
    deadlineStored = true;
    storage.write(DEADLINE_KEY, at).catch((e) => log.warn({ 'Error': e, 'Message': 'The revert deadline could not be stored', 'Associated_Function': 'storeDeadline()' }));
  }

  function forgetDeadline() {
    if (!deadlineStored) {
      return;
    }
    deadlineStored = false;
    storage.write(DEADLINE_KEY, null).catch((e) => log.warn({ 'Error': e, 'Message': 'The revert deadline could not be cleared', 'Associated_Function': 'forgetDeadline()' }));
  }

  //Runs in the transition queue. The timers are cleared only when there is something to revert.
  //byDeadline: the afterMinutes time is over, so its stored deadline is done in any case
  async function attemptRevert(reason, tryNumber, byDeadline) {
    const language = target;
    const current = language === undefined ? undefined : await getCurrent();
    //An unknown language (a failed read) is tried again like a failed set, so a due deadline is not lost
    if (language === undefined || current === language || (current === undefined && !byDeadline)) {
      if (byDeadline) {
        postponed = false;
        forgetDeadline();
      }
      return;
    }
    clearTimer();
    log.info({ 'Message': `${reason}: the language goes back to "${language}"` });
    if (current !== undefined && await setLanguage(language)) {
      forgetDeadline();
    } else if (tryNumber >= REVERT_MAX_ATTEMPTS) {
      log.error({ 'Message': `The language could not be set to "${language}" ${tryNumber} times, giving up until the next trigger`, 'Associated_Function': 'revert()' });
      forgetDeadline();
    } else {
      log.warn({ 'Message': `The language could not be set to "${language}", trying again in ${REVERT_RETRY_MS / 1000} s (${tryNumber} of ${REVERT_MAX_ATTEMPTS})`, 'Associated_Function': 'revert()' });
      retryTimer = setTimeout(() => { retryTimer = undefined; run(reason, tryNumber + 1, byDeadline); }, REVERT_RETRY_MS);
    }
  }

  //Never rejects: it is called from events and timers
  function run(reason, tryNumber, byDeadline) {
    return queue.queueTransition('Reverting the language', () => attemptRevert(reason, tryNumber, byDeadline))
      .catch((e) => log.error({ 'Error': e, 'Message': 'The revert failed', 'Associated_Function': 'revert()' }));
  }

  //A new trigger starts over: an earlier retry is dropped
  function trigger(reason, byDeadline = false) {
    clearTimeout(retryTimer);
    retryTimer = undefined;
    try {
      if (onTrigger) {
        onTrigger();
      }
    } catch (e) {
      log.error({ 'Error': e, 'Message': 'onTrigger failed', 'Associated_Function': 'revert()' });
    }
    return run(reason, 1, byDeadline);
  }

  function onStandby(value) {
    const previous = state.standby;
    state.standby = value;
    if (value === previous) {
      return;
    }
    if ((value === 'Standby' && config.revert.onStandby) || (value === 'Halfwake' && config.revert.onHalfwake)) {
      trigger(`Standby state ${value}`);
    }
  }

  function onCalls(value) {
    const calls = Number(value) || 0;
    const ended = state.calls > 0 && calls === 0;
    state.calls = calls;
    if (!ended) {
      return;
    }
    if (config.revert.onCallEnd) {
      trigger('The call ended', postponed);
    } else if (postponed) {
      trigger('The call ended, the time since the last selection is over', true);
    }
  }

  function arm(at) {
    timer = setTimeout(() => {
      timer = undefined;
      if (state.calls > 0) {
        postponed = true;
      } else {
        trigger(`${config.revert.afterMinutes} minutes since the last selection`, true);
      }
    }, Math.max(0, at - Date.now()));
  }

  function noteSelection() {
    clearTimer();
    //A revert that waits for its retry is not wanted any more, the user chose a language
    clearTimeout(retryTimer);
    retryTimer = undefined;
    const minutes = config.revert.afterMinutes;
    if (!(minutes > 0)) {
      return;
    }
    const at = Date.now() + minutes * 60000;
    arm(at);
    storeDeadline(at);
  }

  //afterMinutes is 0: a deadline stored while it was on must not revert at some later start when it is switched on again
  async function dropStoredDeadline() {
    try {
      if (typeof await storage.read(DEADLINE_KEY) === 'number') {
        await storage.write(DEADLINE_KEY, null);
      }
    } catch (e) {
      if (!e || e.code !== 'NOT_FOUND') {
        log.warn({ 'Error': e, 'Message': 'The revert deadline could not be cleared', 'Associated_Function': 'dropStoredDeadline()' });
      }
    }
  }

  //A deadline of an earlier run: in the past it reverts now (after the call when one is active), else the timer is armed again
  async function restoreDeadline() {
    let at;
    try {
      at = await storage.read(DEADLINE_KEY);
    } catch (e) {
      if (!e || e.code !== 'NOT_FOUND') {
        log.warn({ 'Error': e, 'Message': 'The revert deadline cannot be read from the storage', 'Associated_Function': 'restoreDeadline()' });
      }
      return;
    }
    if (typeof at !== 'number' || !isFinite(at) || at <= 0) {
      return;
    }
    deadlineStored = true;
    //The time may have been shortened in the configuration since
    at = Math.min(at, Date.now() + config.revert.afterMinutes * 60000);
    if (at > Date.now()) {
      arm(at);
    } else if (state.calls > 0) {
      postponed = true;
    } else {
      trigger('The time since the last selection ended while the macro was not running', true);
    }
  }

  //Registers a listener; an unknown path must never stop the start
  function listen(path, handler) {
    try {
      path.reduce((node, part) => node[part], xapi.Status).on(handler);
    } catch (e) {
      log.warn({ 'Error': e, 'Message': `Cannot watch Status ${path.join(' ')}`, 'Associated_Function': 'listen()' });
    }
  }

  //Each listener comes before its first read; an event that arrives while the value is read is newer and wins
  async function start() {
    if (config.revert.onStandby || config.revert.onHalfwake) {
      let seen = false;
      listen(['Standby', 'State'], (value) => {
        seen = true;
        onStandby(value);
      });
      const standby = await attempt('start()', 'Reading Status Standby State', () => withTimeout(xapi.Status.Standby.State.get(), COMMAND_TIMEOUT_MS, 'Status Standby State'));
      if (!seen) {
        state.standby = standby;
      }
    }
    if (config.revert.onCallEnd || config.revert.afterMinutes > 0) {
      let seen = false;
      listen(['SystemUnit', 'State', 'NumberOfActiveCalls'], (value) => {
        seen = true;
        onCalls(value);
      });
      const calls = await attempt('start()', 'Reading the number of calls', () => withTimeout(xapi.Status.SystemUnit.State.NumberOfActiveCalls.get(), COMMAND_TIMEOUT_MS, 'Status NumberOfActiveCalls'));
      if (!seen && calls !== undefined) {
        state.calls = Number(calls) || 0;
      }
    }
    if (config.revert.afterMinutes > 0) {
      await restoreDeadline();
    } else {
      await dropStoredDeadline();
    }
  }

  return { start, noteSelection, setDefault: (language) => { target = language; } };
}
