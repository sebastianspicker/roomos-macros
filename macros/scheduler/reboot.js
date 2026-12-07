//The nightly reboot. Device-changing, so every step is a check:
//inside the window of a listed day -> not rebooted in this window yet (storage) -> uptime -> idle room -> date written to the storage
//(and read back) -> window checked again -> bus message -> idle room again -> window again -> SystemUnit Boot.
//The storage is written before the Boot: if that fails the device is not rebooted, and a restart of the macros after the reboot
//finds the date and does nothing
import xapi from 'xapi';
import { withTimeout, isPlainObject } from '../shared/xapi.js';
import { TOPICS } from '../shared/bus.js';
import { windowAt } from '../shared/timeWindow.js';
import { config } from './config.js';
import { LAST_REBOOT_KEY, COMMAND_TIMEOUT_MS } from './constants.js';

const UPTIME = 'SystemUnit Uptime';
//The message of withTimeout()
const TIMEOUT_REGEX = /timed out after/;

//publish: bus.publish; record(job, result): the recorder of lastRun
export function createReboot({ idle, storage, publish, scheduler, record, log }) {
  //The window (date) that is being tried and why the last try did not reboot; undefined outside a window
  let pending;
  //The date of the window that has been handled (rebooted)
  let doneDate;
  let busy = false;

  const windowNow = () => windowAt(new Date(), config.reboot.from, config.reboot.to, { days: config.reboot.days });

  //ASSUMPTION, to verify on a device: Status SystemUnit Uptime is the number of seconds since the device started
  async function uptimeReason() {
    if (config.reboot.minUptimeHours === 0) {
      return undefined;
    }
    let seconds;
    try {
      seconds = Number(await withTimeout(xapi.status.get(UPTIME), COMMAND_TIMEOUT_MS, `Status ${UPTIME}`));
    } catch {
      seconds = NaN;
    }
    if (!isFinite(seconds) || seconds < 0) {
      return 'the uptime cannot be read';
    }
    return seconds < config.reboot.minUptimeHours * 3600 ? `the uptime is below ${config.reboot.minUptimeHours} h` : undefined;
  }

  //The date of the last reboot: a text, '' for none, undefined when the storage cannot be read
  async function lastRebootDate() {
    try {
      const stored = await storage.read(LAST_REBOOT_KEY);
      return isPlainObject(stored) && typeof stored.date === 'string' ? stored.date : '';
    } catch (e) {
      if (e && e.code === 'NOT_FOUND') {
        return '';
      }
      log.error({ 'Error': e, 'Message': 'The date of the last reboot cannot be read, the device is not rebooted', 'Associated_Function': 'lastRebootDate()' });
      return undefined;
    }
  }

  async function step() {
    const win = windowNow();
    if (win === undefined) {
      if (pending !== undefined) {
        log.info(`no reboot tonight: ${pending.reason}`);
        await record('reboot', `no reboot: ${pending.reason}`);
        pending = undefined;
      }
      return;
    }
    if (doneDate === win.date) {
      return;
    }
    if (pending === undefined || pending.date !== win.date) {
      pending = { date: win.date, reason: 'no check has finished' };
    }
    const fail = (reason) => {
      pending.reason = reason;
      log.debug(`No reboot yet: ${reason}`);
    };

    const last = await lastRebootDate();
    if (last === undefined) {
      fail('the storage cannot be read');
      return;
    }
    if (last === win.date) {
      doneDate = win.date;
      pending = undefined;
      return;
    }
    let reason = await uptimeReason();
    if (reason === undefined) {
      reason = await idle.check();
    }
    if (reason !== undefined) {
      fail(reason);
      return;
    }

    //The date goes to the storage first, and is read back by the storage. Without it the device is not rebooted
    const at = new Date().toISOString();
    try {
      await storage.write(LAST_REBOOT_KEY, { date: win.date, at });
    } catch (e) {
      log.error({ 'Error': e, 'Message': 'The date of the reboot could not be stored, the device is not rebooted', 'Associated_Function': 'step()' });
      fail('the storage cannot be written');
      return;
    }
    doneDate = win.date;

    //The storage and the bus take time and the clock may have been changed: the window has to hold now, and again right before the Boot
    const stillInside = () => {
      const now = windowNow();
      return now !== undefined && now.date === win.date;
    };
    if (!stillInside()) {
      log.info('The window ended while the reboot was prepared, the device is not rebooted');
      fail('the window ended before the reboot');
      return;
    }
    await publish(TOPICS.SCHEDULER_REBOOT, { at });

    //The last steps before the Boot: the room is idle (a call, people, USB mode ... may have come while the date was stored and the
    //bus message went out), then the window holds. The stored date is taken back so a later look in this window can try again;
    //if that fails, there is no reboot in this window
    const late = await idle.check();
    if (late !== undefined) {
      try {
        await storage.write(LAST_REBOOT_KEY, last === '' ? null : { date: last });
        doneDate = undefined;
      } catch (e) {
        log.warn({ 'Error': e, 'Message': 'The date of the reboot could not be taken back, no reboot in this window', 'Associated_Function': 'step()' });
      }
      fail(late);
      return;
    }
    if (!stillInside()) {
      log.info('The window ended while the reboot was prepared, the device is not rebooted');
      fail('the window ended before the reboot');
      return;
    }
    pending = undefined;
    log.info(`Rebooting the device (window ${config.reboot.from} to ${config.reboot.to})`);
    try {
      //ASSUMPTION, to verify on a device: SystemUnit Boot takes Action: Restart
      await withTimeout(xapi.Command.SystemUnit.Boot({ Action: 'Restart' }), COMMAND_TIMEOUT_MS, 'SystemUnit Boot');
    } catch (e) {
      if (!TIMEOUT_REGEX.test(String(e && e.message))) {
        //The device refused the Boot: it is not restarting, so the date is taken back and a later look in this window tries again
        log.error({ 'Error': e, 'Message': 'SystemUnit Boot was refused, the device is not rebooted', 'Associated_Function': 'step()' });
        try {
          await storage.write(LAST_REBOOT_KEY, last === '' ? null : { date: last });
          doneDate = undefined;
        } catch (writeError) {
          log.warn({ 'Error': writeError, 'Message': 'The date of the reboot could not be taken back, no reboot in this window', 'Associated_Function': 'step()' });
        }
        pending = { date: win.date, reason: 'SystemUnit Boot was refused' };
        return;
      }
      //The device may go down before it answers
      log.warn({ 'Error': e, 'Message': 'SystemUnit Boot did not answer (the device may be restarting)', 'Associated_Function': 'step()' });
    }
  }

  //Ticks never overlap and never throw
  async function tick() {
    if (busy) {
      return;
    }
    busy = true;
    try {
      await step();
    } catch (e) {
      log.error({ 'Error': e, 'Message': 'The reboot check failed', 'Associated_Function': 'tick()' });
    } finally {
      busy = false;
    }
  }

  //Looks at the start and the end of the window and every retryMinutes in between, so a busy room is tried again
  function start() {
    scheduler.atTime({ name: 'reboot window start', time: config.reboot.from, days: config.reboot.days, fn: tick });
    scheduler.atTime({ name: 'reboot window end', time: config.reboot.to, days: 'daily', fn: tick });
    scheduler.every({ name: 'reboot retry', ms: config.reboot.retryMinutes * 60000, fn: tick });
    return tick();
  }

  return { start };
}
