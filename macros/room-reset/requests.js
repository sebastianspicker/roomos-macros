//A request of another macro for a reset (message room-reset/request, data { reason }). It runs through reset.request() like
//every other trigger, so the debounce and the checks for calls, USB mode and privacy apply
import { isPlainObject } from '../shared/xapi.js';
import { TOPICS } from '../shared/bus.js';
import { REQUEST_INTERVAL_MS, REASON_REGEX } from './constants.js';

export function createRequests({ bus, reset, log }) {
  let lastAcceptedAt;

  //Data from the bus is untrusted: only a plain object counts, and only a short plain reason is used
  function accept(data) {
    if (!isPlainObject(data)) {
      log.debug({ 'Message': `Data of "${TOPICS.ROOM_RESET_REQUEST}" ignored: it is not an object`, 'Associated_Function': 'accept()' });
      return;
    }
    const reason = typeof data.reason === 'string' && REASON_REGEX.test(data.reason) ? data.reason : 'request';
    //Date.now() is not monotonic: a clock that went back starts a new interval
    const now = Date.now();
    if (lastAcceptedAt !== undefined && now >= lastAcceptedAt && now - lastAcceptedAt < REQUEST_INTERVAL_MS) {
      log.debug({ 'Message': `Request "${reason}" ignored: one request was accepted less than ${REQUEST_INTERVAL_MS / 1000} seconds ago`, 'Associated_Function': 'accept()' });
      return;
    }
    //The trigger is the name in the log line and in room-reset/done. A request that is dropped (a reset runs, or one was done a
    //moment ago) does not use up the limit
    if (reset.request(reason === 'request' ? 'request' : `request:${reason}`)) {
      lastAcceptedAt = now;
    }
  }

  function start() {
    bus.subscribe(TOPICS.ROOM_RESET_REQUEST, accept);
  }

  return { start };
}
