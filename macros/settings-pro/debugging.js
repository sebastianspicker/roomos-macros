//Remote debugging of the web engine: always switched off again after config.remoteDebuggingMinutes. The end is kept in the
//storage, so a restart of the macros still switches it off on time
import { config } from './config.js';
import { KEY_DEBUGGING_UNTIL, REMOTE_DEBUGGING_RETRY_MS } from './constants.js';

const MINUTE_MS = 60000;

export function createDebugging({ settings, storage, log }) {
  //The end of the debugging in ms since 1970; 0 when there is none
  let until = 0;
  let timer;
  let readTimer;
  let started = false;
  //The state is known (read or reported); a retry of the first read is then not needed
  let decided = false;
  let retried = false;

  async function storeUntil(value) {
    try {
      await storage.write(KEY_DEBUGGING_UNTIL, value);
      return true;
    } catch (e) {
      log.error({ 'Error': e, 'Message': 'The end of remote debugging cannot be stored', 'Associated_Function': 'storeUntil()' });
      return false;
    }
  }

  function clearTimer() {
    clearTimeout(timer);
    timer = undefined;
  }

  function schedule() {
    clearTimer();
    timer = setTimeout(() => {
      timer = undefined;
      disable().catch((e) => log.error({ 'Error': e, 'Message': 'Switching remote debugging off failed', 'Associated_Function': 'schedule()' }));
    }, Math.max(0, until - Date.now()));
  }

  //Switches it off. A device that refuses is asked again every minute while it is still on
  async function disable() {
    if (!await settings.write('debugging', 'Off')) {
      log.error({ 'Message': `Remote debugging could not be switched off, trying again in ${REMOTE_DEBUGGING_RETRY_MS / 1000} s`, 'Associated_Function': 'disable()' });
      clearTimer();
      timer = setTimeout(() => {
        timer = undefined;
        disable().catch((e) => log.error({ 'Error': e, 'Message': 'Switching remote debugging off failed', 'Associated_Function': 'disable()' }));
      }, REMOTE_DEBUGGING_RETRY_MS);
      return false;
    }
    settings.values.debugging = 'Off';
    log.warn({ 'Message': 'Remote debugging was switched off', 'Associated_Function': 'disable()' });
    await ended();
    return true;
  }

  //It is off: no end, no timer
  async function ended() {
    clearTimer();
    if (until !== 0) {
      until = 0;
      await storeUntil(0);
    }
  }

  //It is on without us having set it (web interface, or left on across a restart): it gets an end as well.
  //An end that is already stored is kept, never extended
  async function adopt() {
    if (until === 0) {
      until = Date.now() + config.remoteDebuggingMinutes * MINUTE_MS;
      await storeUntil(until);
      log.warn({ 'Message': `Remote debugging is on (set elsewhere), it is switched off at ${new Date(until).toISOString()}`, 'Associated_Function': 'adopt()' });
    }
    if (until <= Date.now()) {
      await disable();
    } else if (timer === undefined) {
      schedule();
    }
  }

  function onChange(key) {
    if (key !== 'debugging' || !started) {
      return;
    }
    decided = true;
    //A value that is neither On nor Off says nothing about the device
    const value = settings.values.debugging;
    const task = value === 'On' ? adopt() : value === 'Off' ? ended() : undefined;
    if (task) {
      task.catch((e) => log.error({ 'Error': e, 'Message': 'Following remote debugging failed', 'Associated_Function': 'onChange()' }));
    }
  }

  //Reads the state and acts on it. Not readable: with a stored end it is switched off blind (and asked again every minute until
  //that works); without one the read is repeated once after a minute, and then it is switched off blind as well
  async function check() {
    const { value, missing } = await settings.probe('debugging');
    if (decided && value === undefined) {
      return;
    }
    decided = true;
    if (value === 'On') {
      await adopt();
    } else if (value === 'Off') {
      await ended();
    } else if (missing) {
      //This device has no such setting, so nothing can be on
      log.debug({ 'Message': 'The device has no WebEngine RemoteDebugging setting', 'Associated_Function': 'check()' });
    } else if (until > 0) {
      log.warn({ 'Message': 'The state of remote debugging cannot be read, it is switched off', 'Associated_Function': 'check()' });
      await disable();
    } else if (!retried) {
      retried = true;
      decided = false;
      log.warn({ 'Message': `The state of remote debugging cannot be read, trying again in ${REMOTE_DEBUGGING_RETRY_MS / 1000} s`, 'Associated_Function': 'check()' });
      clearTimeout(readTimer);
      readTimer = setTimeout(() => {
        readTimer = undefined;
        check().catch((e) => log.error({ 'Error': e, 'Message': 'Reading remote debugging failed', 'Associated_Function': 'check()' }));
      }, REMOTE_DEBUGGING_RETRY_MS);
    } else {
      //Off is the safe side: an admin who wants it switches it on again (and gets the time limit)
      log.warn({ 'Message': 'The state of remote debugging still cannot be read, it is switched off', 'Associated_Function': 'check()' });
      await disable();
    }
  }

  //After the listeners are registered. It does not depend on the panel, the PIN or the capability probe: whatever is on is
  //switched off after config.remoteDebuggingMinutes
  async function start() {
    settings.onChange(onChange);
    try {
      const stored = Number(await storage.read(KEY_DEBUGGING_UNTIL));
      //A stored end further away than the configured time (the clock was off) is shortened, one that is near is kept
      until = stored > 0 ? Math.min(stored, Date.now() + config.remoteDebuggingMinutes * MINUTE_MS) : 0;
    } catch (e) {
      if (!e || e.code !== 'NOT_FOUND') {
        log.error({ 'Error': e, 'Message': 'The end of remote debugging cannot be read', 'Associated_Function': 'start()' });
      }
    }
    started = true;
    await check();
  }

  //Switches it on (the caller has the PIN) and resolves true when it is on. The end is stored before it is switched on
  async function enable() {
    const end = Date.now() + config.remoteDebuggingMinutes * MINUTE_MS;
    if (!await storeUntil(end)) {
      return false;
    }
    until = end;
    schedule();
    if (!await settings.write('debugging', 'On')) {
      //Only a device that is known to be off has no end any more; else the end stays and switches it off
      if ((await settings.probe('debugging')).value === 'Off') {
        await ended();
      }
      return false;
    }
    settings.values.debugging = 'On';
    log.warn({ 'Message': `Remote debugging was switched on, it is switched off at ${new Date(until).toISOString()}`, 'Associated_Function': 'enable()' });
    return true;
  }

  return { start, enable, disable };
}
