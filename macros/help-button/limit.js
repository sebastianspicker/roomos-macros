//The pause between requests and the limit per hour. The times of the requests are kept in the storage, so a restart does not reset them
import { isPlainObject } from '../shared/xapi.js';
import { config } from './config.js';
import { RATE_KEY, HOUR_MS } from './constants.js';

export function createLimit({ storage, log }) {
  //The times (ms since 1970) of the requests of the last hour
  let sent = [];

  //A time in the future (the clock was set back) counts as now
  const recent = (now) => sent.map((time) => Math.min(time, now)).filter((time) => now - time < HOUR_MS);

  async function load() {
    try {
      const stored = await storage.read(RATE_KEY);
      if (isPlainObject(stored) && Array.isArray(stored.sent)) {
        sent = stored.sent.filter((time) => Number.isFinite(time));
      }
    } catch (e) {
      if (!e || e.code !== 'NOT_FOUND') {
        log.warn({ 'Error': e, 'Message': 'The times of the last requests could not be read, the limit starts empty', 'Associated_Function': 'load()' });
      }
    }
  }

  //undefined when a request may be made now, else { reason: 'cooldown', seconds } or { reason: 'hour', minutes } (the time to wait)
  function check(now = Date.now()) {
    //A time in the future is fixed to now, so the pause runs from the moment the clock change was noticed
    sent = recent(now);
    const times = sent;
    const last = times.length > 0 ? Math.max(...times) : -Infinity;
    const wait = config.cooldownSeconds * 1000 - (now - last);
    if (wait > 0) {
      return { reason: 'cooldown', seconds: Math.ceil(wait / 1000) };
    }
    if (times.length >= config.maxPerHour) {
      const freed = Math.min(...times) + HOUR_MS - now;
      return { reason: 'hour', minutes: Math.max(1, Math.ceil(freed / 60000)) };
    }
    return undefined;
  }

  //A request was submitted, whatever came of it
  async function record(now = Date.now()) {
    sent = recent(now).concat(now).slice(-config.maxPerHour);
    try {
      await storage.write(RATE_KEY, { sent });
    } catch (e) {
      log.warn({ 'Error': e, 'Message': 'The time of the request could not be stored, the limit is kept in memory only', 'Associated_Function': 'record()' });
    }
  }

  return { load, check, record };
}
