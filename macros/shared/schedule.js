//Jobs at a time of day (atTime, device local time) or at an interval (every), in chained timers that survive clock changes
import { createLogger } from './log.js';

const TIME_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;
const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6];
const WEEKDAYS = [1, 2, 3, 4, 5];
//A clock that went back by more than this is noticed after a sleep
const CLOCK_BACK_MS = 60000;
const DAY_MS = 86400000;

//'07:30' -> { hours: 7, minutes: 30 }, null for anything else
export function parseTime(text) {
  if (typeof text !== 'string' || !TIME_REGEX.test(text)) {
    return null;
  }
  const [hours, minutes] = text.split(':').map(Number);
  return { hours, minutes };
}

//'daily' (default), 'weekdays' or an array of 0-6 (0 = Sunday) -> sorted day numbers, null when invalid
export function normalizeDays(days = 'daily') {
  if (days === 'daily') {
    return ALL_DAYS;
  }
  if (days === 'weekdays') {
    return WEEKDAYS;
  }
  if (Array.isArray(days) && days.length > 0 && days.every(day => Number.isInteger(day) && day >= 0 && day <= 6)) {
    return [...new Set(days)].sort((a, b) => a - b);
  }
  return null;
}

//The first time after fromDate that is HH:MM on one of the days, as a Date (local time; the Date takes care of DST).
//time is 'HH:MM' or { hours, minutes }; null for a string, days or hours that are not valid, an Error for an invalid object
export function nextOccurrence(fromDate, time, days = 'daily') {
  if (typeof time !== 'string') {
    if (!time || typeof time !== 'object' || !Number.isInteger(time.hours) || time.hours < 0 || time.hours > 23
      || !Number.isInteger(time.minutes) || time.minutes < 0 || time.minutes > 59) {
      throw new Error(`Invalid time ${JSON.stringify(time)}: hours 0-23 and minutes 0-59 as integers are required`);
    }
  }
  const parsed = typeof time === 'string' ? parseTime(time) : time;
  const allowed = normalizeDays(days);
  if (!parsed || !allowed) {
    return null;
  }
  for (let offset = 0; offset <= 8; offset++) {
    const candidate = new Date(fromDate.getFullYear(), fromDate.getMonth(), fromDate.getDate() + offset, parsed.hours, parsed.minutes);
    if (candidate.getTime() > fromDate.getTime() && allowed.includes(candidate.getDay())) {
      return candidate;
    }
  }
  return null;
}

export function createScheduler({ log = createLogger('Scheduler'), maxSleepMs = 3600000, graceMs = 300000 } = {}) {
  const cancels = new Set();

  //Runs fn, its error is logged; resolves when it is done
  async function runJob(name, fn) {
    try {
      await fn();
    } catch (e) {
      log.error({ 'Error': e, 'Message': `Job "${name}" failed`, 'Associated_Function': 'runJob()' });
    }
  }

  function register(cancel) {
    const wrapped = () => {
      cancel();
      cancels.delete(wrapped);
    };
    cancels.add(wrapped);
    return wrapped;
  }

  //A job waits, runs and then waits again, so two runs of a job never overlap
  function atTime({ name, time, days = 'daily', fn }) {
    let lastRun = -Infinity;   // the target time that was handled last; a target never runs twice
    //The first occurrence after from that has not run yet
    const plan = (from) => {
      //More than a day ahead of now: that run was in a wrong future, before the clock was corrected
      if (lastRun - from.getTime() > DAY_MS) {
        lastRun = -Infinity;
      }
      let next = nextOccurrence(from, time, days);
      while (next && next.getTime() <= lastRun) {
        next = nextOccurrence(next, time, days);
      }
      return next;
    };
    let target = null;
    try {
      target = typeof fn === 'function' ? plan(new Date()) : null;
    } catch (e) {
      log.error({ 'Error': e, 'Message': `Job "${name}" is not scheduled: invalid time`, 'Associated_Function': 'atTime()' });
      return () => { };
    }
    if (!target) {
      log.error({ 'Message': `Job "${name}" is not scheduled: invalid time "${time}", days or function`, 'Associated_Function': 'atTime()' });
      return () => { };
    }
    let timer;
    let cancelled = false;
    let expected = 0;   // the time to the target that is expected after the current sleep

    const arm = () => {
      const remaining = target.getTime() - Date.now();
      //Half the grace period at most: a clock that is corrected meanwhile (after a boot) is noticed before the run counts as missed
      const sleep = Math.max(1, Math.min(remaining, maxSleepMs, graceMs / 2));
      expected = Math.max(0, remaining - sleep);
      timer = setTimeout(check, sleep);
    };

    //Re-checks the clock after every sleep, so a changed clock is picked up
    const check = async () => {
      if (cancelled) {
        return;
      }
      const late = Date.now() - target.getTime();
      if (late < 0) {
        //The time to the target grew more than the sleep allows: the clock went back, so the target is planned again
        if (-late > expected + CLOCK_BACK_MS) {
          log.info({ 'Message': `Job "${name}": the clock went back, the next run is planned again` });
          target = plan(new Date());
        }
        arm();
        return;
      }
      lastRun = target.getTime();
      if (late <= graceMs) {
        await runJob(name, fn);
      } else {
        log.info({ 'Message': `Job "${name}" skipped: it is ${Math.round(late / 1000)} s past its time of ${time}` });
      }
      if (!cancelled) {
        target = plan(new Date());
        arm();
      }
    };

    arm();
    return register(() => {
      cancelled = true;
      clearTimeout(timer);
    });
  }

  //The next run starts ms after the previous one has finished
  function every({ name, ms, fn }) {
    if (!(Number.isFinite(ms) && ms > 0) || typeof fn !== 'function') {
      log.error({ 'Message': `Job "${name}" is not scheduled: invalid interval "${ms}" or function`, 'Associated_Function': 'every()' });
      return () => { };
    }
    let timer;
    let cancelled = false;

    let left = ms;   // what is still to wait before the next run

    //Sleeps in chunks of maxSleepMs, so a long interval never reaches setTimeout above its limit
    const arm = () => {
      const sleep = Math.min(left, maxSleepMs);
      timer = setTimeout(async () => {
        if (cancelled) {
          return;
        }
        left -= sleep;
        if (left > 0) {
          arm();
          return;
        }
        await runJob(name, fn);
        if (!cancelled) {
          left = ms;
          arm();
        }
      }, sleep);
    };

    arm();
    return register(() => {
      cancelled = true;
      clearTimeout(timer);
    });
  }

  function stop() {
    for (const cancel of [...cancels]) {
      cancel();
    }
  }

  return { atTime, every, stop };
}
