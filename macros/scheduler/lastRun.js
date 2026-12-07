//For diagnostics: the time and the result of the last run of each job, kept in Scheduler_Storage (nothing reads it back except this macro at start)
import { isPlainObject } from '../shared/xapi.js';
import { LAST_RUN_KEY } from './constants.js';

export function createRecorder({ storage, log }) {
  let runs = {};

  async function load() {
    try {
      const stored = await storage.read(LAST_RUN_KEY);
      if (isPlainObject(stored)) {
        runs = stored;
      }
    } catch (e) {
      if (!e || e.code !== 'NOT_FOUND') {
        log.warn({ 'Error': e, 'Message': 'The times of the last runs could not be read', 'Associated_Function': 'load()' });
      }
    }
  }

  //job: 'reboot', 'standby 19:00', 'profile Evening'; result: a short text without values
  async function record(job, result) {
    runs[job] = { at: new Date().toISOString(), result };
    try {
      await storage.write(LAST_RUN_KEY, runs);
    } catch (e) {
      log.warn({ 'Error': e, 'Message': `The last run of "${job}" could not be stored`, 'Associated_Function': 'record()' });
    }
  }

  return { load, record };
}
