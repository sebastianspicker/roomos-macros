//Standby at fixed times, only when the room is idle. A busy room is looked at again every RETRY_MS for STANDBY_GIVE_UP_MINUTES
import xapi from 'xapi';
import { withTimeout } from '../shared/xapi.js';
import { config } from './config.js';
import { COMMAND_TIMEOUT_MS, RETRY_MS, STANDBY_GIVE_UP_MINUTES } from './constants.js';
import { createRetrier } from './retry.js';

export function createStandby({ idle, scheduler, record, log }) {
  async function activate(entry) {
    const job = `standby ${entry.at}`;
    //ASSUMPTION, to verify on a device: Status Standby State is 'Standby' in standby, 'EnteringStandby' just before (and 'Halfwake' or 'Off' otherwise)
    const state = await withTimeout(xapi.status.get('Standby State'), COMMAND_TIMEOUT_MS, 'Status Standby State').catch(() => undefined);
    if (state === 'Standby' || state === 'EnteringStandby') {
      log.info(`Standby at ${entry.at}: the device is in standby already`);
      await record(job, 'already in standby');
      return undefined;
    }
    const reason = await idle.check();
    if (reason !== undefined) {
      return reason;
    }
    //ASSUMPTION, to verify on a device: Standby Activate takes no arguments and puts the device in standby
    await withTimeout(xapi.Command.Standby.Activate(), COMMAND_TIMEOUT_MS, 'Standby Activate');
    log.info(`Standby at ${entry.at}: the device was put in standby`);
    await record(job, 'standby');
    return undefined;
  }

  function start() {
    for (const entry of config.standby) {
      const job = `standby ${entry.at}`;
      const retrier = createRetrier({ scheduler, intervalMs: RETRY_MS, log });
      scheduler.atTime({
        name: job,
        time: entry.at,
        days: entry.days,
        fn: () => retrier.run({
          name: job,
          tries: Math.floor(STANDBY_GIVE_UP_MINUTES * 60000 / RETRY_MS),
          attempt: () => activate(entry),
          giveUp: (reason) => {
            log.info(`Standby at ${entry.at} skipped: ${reason}`);
            return record(job, `skipped: ${reason}`);
          }
        })
      });
    }
  }

  return { start };
}
