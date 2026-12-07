//One write at a time; a path that still waits gets the newer value in place (it keeps its position), so the last value wins
import { configNode, withTimeout } from './xapi.js';

//onFailure(path) runs after a write failed (the value is not secret, so the path and the value are logged)
export function createWriter({ log, onFailure, timeoutMs }) {
  //[{ path, value, write }] in write order
  const pending = [];
  let current;
  let running = false;

  async function run() {
    running = true;
    while (pending.length > 0) {
      const { path, value, write } = pending.shift();
      current = path;
      let ok = true;
      try {
        await withTimeout(Promise.resolve().then(() => (write ? write(value) : configNode(path).set(value))), timeoutMs, write ? path : `Config ${path}`);
      } catch (e) {
        ok = false;
        log.warn({ 'Error': e, 'Message': `Setting "${path}" to ${JSON.stringify(value)} failed, the value is read again`, 'Associated_Function': 'write()' });
      }
      current = undefined;
      if (!ok) {
        try {
          onFailure(path);
        } catch (e) {
          log.error({ 'Error': e, 'Message': 'Handling a failed write failed', 'Associated_Function': 'write()' });
        }
      }
    }
    running = false;
  }

  //ahead: a waiting path this write must come before (a Mode before its Level); write(value) replaces Config <path> set
  //(then path is any name, e.g. 'command:NoiseRemoval')
  function enqueue(path, value, ahead, write) {
    const waiting = pending.find((entry) => entry.path === path);
    if (waiting) {
      waiting.value = value;
      waiting.write = write;
    } else {
      const at = ahead === undefined ? -1 : pending.findIndex((entry) => entry.path === ahead);
      pending.splice(at < 0 ? pending.length : at, 0, { path, value, write });
    }
    if (!running) {
      run().catch((e) => log.error({ 'Error': e, 'Message': 'The write queue failed', 'Associated_Function': 'enqueue()' }));
    }
  }

  //true while a write of the path waits or runs: a value read now may be older than the one being written
  const busy = (path) => current === path || pending.some((entry) => entry.path === path);

  return { enqueue, busy };
}
