//Reading and following a status path for the checks: a missing path or a failing read never stops the macro
import xapi from 'xapi';
import { attempt, withTimeout } from '../shared/xapi.js';
import { isNoEntry } from '../shared/common.js';
import { READ_TIMEOUT_MS } from './constants.js';

//The value of a status path, undefined when it cannot be read. With list, an error "No match on address expression" is an empty list
//(the path exists and nothing is listed), so the issues of a list that became empty are closed
export function readStatus(path, { list = false } = {}) {
  return attempt('readStatus()', `Reading "${path}"`, () => {
    const read = withTimeout(xapi.status.get(path), READ_TIMEOUT_MS, `Reading ${path}`);
    return list ? read.catch((e) => {
      //ASSUMPTION, to verify on a device: a list status without entries answers "No match on address expression" instead of an empty list
      if (isNoEntry(e)) {
        return [];
      }
      throw e;
    }) : read;
  });
}

//Makes task run one at a time: a call while it runs makes it run once more afterwards. The returned function never rejects
export function serial(task, log, what) {
  let running = false;
  let again = false;
  return async function run() {
    if (running) {
      again = true;
      return;
    }
    running = true;
    try {
      do {
        again = false;
        await task();
      } while (again);
    } catch (e) {
      log.error({ 'Error': e, 'Message': `${what} failed`, 'Associated_Function': 'serial()' });
    } finally {
      running = false;
    }
  };
}

//Calls refresh() now and at every change of the path. Resolves true when the path is followed
export async function follow(path, refresh, log) {
  try {
    xapi.status.on(path, () => { refresh(); });
  } catch (e) {
    log.warn({ 'Error': e, 'Message': `Cannot watch ${path}`, 'Associated_Function': 'follow()' });
    return false;
  }
  await refresh();
  return true;
}

//Text for a status value (empty or missing -> 'unknown')
export const shown = (value) => (value === undefined || value === null || String(value) === '' ? 'unknown' : String(value));
