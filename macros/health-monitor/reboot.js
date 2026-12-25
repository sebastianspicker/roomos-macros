//Restart of the device versus restart of the macros, told apart by the uptime that was stored last
import xapi from 'xapi';
import { isPlainObject, hasOwn, withTimeout } from '../shared/xapi.js';
import { parseStore } from '../shared/storage.js';
import { createScheduler } from '../shared/schedule.js';
import { windowAt } from '../shared/timeWindow.js';
import { config } from './config.js';
import { REBOOT_KEY, UPTIME_PATH, UPTIME_STORE_MS, UPTIME_TOLERANCE_S, CLOCK_JUMP_S, QUIET_AFTER_MS,
  SCHEDULER_STORAGE, SCHEDULER_ENTRY, SCHEDULER_RECORD_MS, READ_TIMEOUT_MS } from './constants.js';
import { readStatus } from './watch.js';

//ASSUMPTION, to verify on a device: Status SystemUnit Uptime is the number of seconds since the device started
export async function readUptime(caps) {
  if (!await caps.hasStatus(UPTIME_PATH)) {
    return undefined;
  }
  const seconds = Number(await readStatus(UPTIME_PATH));
  return Number.isFinite(seconds) && seconds >= 0 ? seconds : undefined;
}

//True when the restart is the planned one of the Scheduler macro: now is inside reboot.quietWindow or within QUIET_AFTER_MS after its end,
//and Scheduler_Storage (only read, never written) holds lastReboot.at within SCHEDULER_RECORD_MS before now. Without the storage, or when it
//cannot be read, the restart is not planned
async function isPlannedRestart(now) {
  const { from, to } = config.reboot.quietWindow;
  if (from === '' || windowAt(now, from, to, { afterMs: QUIET_AFTER_MS }) === undefined) {
    return false;
  }
  try {
    const answer = await withTimeout(xapi.Command.Macros.Macro.Get({ Name: SCHEDULER_STORAGE, Content: 'True' }), READ_TIMEOUT_MS, `Macros Macro Get ${SCHEDULER_STORAGE}`);
    const found = [].concat((answer && answer.Macro) || [])[0];
    if (!found || typeof found.Content !== 'string') {
      return false;
    }
    const store = parseStore(found.Content, SCHEDULER_STORAGE);
    const entry = hasOwn(store, SCHEDULER_ENTRY) ? store[SCHEDULER_ENTRY] : undefined;
    const rebooted = isPlainObject(entry) && isPlainObject(entry.lastReboot) ? Date.parse(entry.lastReboot.at) : NaN;
    const ago = now.getTime() - rebooted;
    //A little tolerance for a clock that differs by seconds
    return Number.isFinite(ago) && ago >= -60000 && ago <= SCHEDULER_RECORD_MS;
  } catch {
    return false;
  }
}

//'3 d 4 h 12 min'
export function formatUptime(seconds) {
  const minutes = Math.floor(seconds / 60);
  const parts = [];
  if (minutes >= 1440) {
    parts.push(`${Math.floor(minutes / 1440)} d`);
  }
  if (minutes >= 60) {
    parts.push(`${Math.floor(minutes / 60) % 24} h`);
  }
  parts.push(`${minutes % 60} min`);
  return parts.join(' ');
}

//Resolves the scheduler that keeps the uptime up to date, or undefined when the check is off
export async function startReboot({ issues, caps, storage, log }) {
  const uptime = await readUptime(caps);
  if (uptime === undefined) {
    log.info(`Status ${UPTIME_PATH} does not exist or cannot be read, the restart check is off`);
    return undefined;
  }
  let stored;
  try {
    stored = await storage.read(REBOOT_KEY);
  } catch (e) {
    if (!e || e.code !== 'NOT_FOUND') {
      log.warn({ 'Error': e, 'Message': 'The last uptime could not be read, a restart is not noticed this time', 'Associated_Function': 'startReboot()' });
    }
  }
  let boots = isPlainObject(stored) && Number.isInteger(stored.boots) ? stored.boots : 0;

  function save(seconds) {
    return storage.write(REBOOT_KEY, { uptime: seconds, at: Date.now(), boots }).catch((e) => {
      log.warn({ 'Error': e, 'Message': 'The uptime could not be stored', 'Associated_Function': 'startReboot()' });
    });
  }

  if (isPlainObject(stored) && Number.isFinite(stored.uptime)) {
    //Seconds that passed on the clock, and by how much the uptime grew. Without a restart both are about the same
    const elapsed = Number.isFinite(stored.at) ? (Date.now() - stored.at) / 1000 : 0;
    const grown = uptime - stored.uptime;
    //A clock that was set back, or one that went on much faster than the uptime, has been changed (NTP): then only the uptime counts
    const clockJumped = elapsed < 0 || elapsed - grown > CLOCK_JUMP_S;
    //A device that restarted has a smaller uptime, unless the stored one was very short. Only then the clock is asked: what the uptime
    //would be now without a restart. A clock that was corrected by some minutes would look like a restart otherwise
    if (uptime < stored.uptime || (stored.uptime <= CLOCK_JUMP_S && !clockJumped && elapsed - grown > UPTIME_TOLERANCE_S)) {
      boots++;
      log.info(`The device restarted (uptime ${formatUptime(uptime)}, ${boots} restart(s) seen)`);
      if (await isPlannedRestart(new Date())) {
        log.info('The restart is inside reboot.quietWindow and the Scheduler macro rebooted the device (a planned restart), no alert is sent');
      } else {
        issues.event({ key: 'reboot', kind: 'reboot', code: 'reboot', vars: { uptime: formatUptime(uptime), boots }, severity: 'warning' });
      }
    } else {
      log.info(`The macros were restarted, the device was not (uptime ${formatUptime(uptime)})`);
      if (config.reboot.notifyMacroRestart) {
        issues.event({ key: 'macroRestart', kind: 'reboot', code: 'macro', vars: { uptime: formatUptime(uptime) }, severity: 'info' });
      }
    }
  }
  await save(uptime);

  const scheduler = createScheduler({ log });
  scheduler.every({
    name: 'uptime',
    ms: UPTIME_STORE_MS,
    fn: async () => {
      const seconds = await readUptime(caps);
      if (seconds !== undefined) {
        await save(seconds);
      }
    }
  });
  return scheduler;
}
