import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { boot, cleanupAll, captureConsole, callsText } from './helpers.js';

const { createScheduler, parseTime, nextOccurrence } = await import('../../macros/shared/schedule.js');
const { createLogger } = await import('../../macros/shared/log.js');

let capture;
afterEach(() => {
  capture?.restore();
  cleanupAll();
});

const HOUR = 3600000;
const MINUTE = 60000;
const log = createLogger('Test');
// Local times, like the scheduler: 2026-10-21 is a Wednesday
const local = (day, hours = 0, minutes = 0, seconds = 0) => new Date(2026, 9, day, hours, minutes, seconds);
const stamp = (date) => `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()} ${date.getHours()}:${date.getMinutes()}`;

async function setup(options = {}) {
  capture = captureConsole();
  const booted = await boot();
  return { ...booted, scheduler: createScheduler({ log, ...options }) };
}

test('parseTime accepts HH:MM only', () => {
  assert.deepEqual(parseTime('03:00'), { hours: 3, minutes: 0 });
  assert.deepEqual(parseTime('23:59'), { hours: 23, minutes: 59 });
  assert.deepEqual(parseTime('00:00'), { hours: 0, minutes: 0 });
  for (const bad of ['24:00', '7:30', '07:60', '0730', '07:30:00', ' 07:30', '', undefined, 730, null]) {
    assert.equal(parseTime(bad), null, String(bad));
  }
});

test('nextOccurrence daily is the next HH:MM strictly after the start', () => {
  assert.equal(stamp(nextOccurrence(local(21, 8), '09:30')), '2026-10-21 9:30');
  assert.equal(stamp(nextOccurrence(local(21, 8), '07:00')), '2026-10-22 7:0');
  assert.equal(stamp(nextOccurrence(local(21, 9, 30), '09:30', 'daily')), '2026-10-22 9:30');
  assert.equal(stamp(nextOccurrence(local(21, 9, 29, 59), '09:30', 'daily')), '2026-10-21 9:30');
});

test('nextOccurrence crosses midnight and the end of the month', () => {
  assert.equal(stamp(nextOccurrence(local(21, 23, 59, 30), '00:00')), '2026-10-22 0:0');
  assert.equal(stamp(nextOccurrence(local(31, 23, 0), '00:30')), '2026-11-1 0:30');
});

test('nextOccurrence weekdays skips the weekend', () => {
  assert.equal(stamp(nextOccurrence(local(23, 10), '09:00', 'weekdays')), '2026-10-26 9:0');
  assert.equal(stamp(nextOccurrence(local(24, 10), '09:00', 'weekdays')), '2026-10-26 9:0');
  assert.equal(stamp(nextOccurrence(local(25, 10), '09:00', 'weekdays')), '2026-10-26 9:0');
  assert.equal(stamp(nextOccurrence(local(23, 8), '09:00', 'weekdays')), '2026-10-23 9:0');
});

test('nextOccurrence with specific days (0 = Sunday), also over the week end', () => {
  assert.equal(stamp(nextOccurrence(local(21, 8), '09:00', [0])), '2026-10-25 9:0');
  assert.equal(stamp(nextOccurrence(local(21, 10), '09:00', [1, 3])), '2026-10-26 9:0');
  assert.equal(stamp(nextOccurrence(local(21, 8), '09:00', [3])), '2026-10-21 9:0');
  assert.equal(stamp(nextOccurrence(local(21, 10), '09:00', [3])), '2026-10-28 9:0');
  assert.equal(stamp(nextOccurrence(local(24, 10), '09:00', [6])), '2026-10-31 9:0');
  assert.equal(stamp(nextOccurrence(local(24, 10), '09:00', [6, 0])), '2026-10-25 9:0');
});

test('nextOccurrence gives null for invalid input', () => {
  assert.equal(nextOccurrence(local(21), '25:00'), null);
  assert.equal(nextOccurrence(local(21), '09:00', [7]), null);
  assert.equal(nextOccurrence(local(21), '09:00', []), null);
  assert.equal(nextOccurrence(local(21), '09:00', 'weekend'), null);
});

test('a job at 03:00 fires once a day, on the minute', async () => {
  const { clock, scheduler } = await setup();
  const times = [];
  scheduler.atTime({ name: 'night', time: '03:00', fn: () => { times.push(stamp(new Date())); } });
  await clock.advance(19 * HOUR - 1);
  assert.deepEqual(times, []);
  await clock.advance(1);
  assert.deepEqual(times, ['2026-10-22 3:0']);
  await clock.advance(24 * HOUR);
  assert.deepEqual(times, ['2026-10-22 3:0', '2026-10-23 3:0']);
});

test('a weekdays job runs from Wednesday to Friday and then on Monday', async () => {
  const { clock, scheduler } = await setup();
  const days = [];
  scheduler.atTime({ name: 'work', time: '09:00', days: 'weekdays', fn: () => { days.push(new Date().getDay()); } });
  await clock.advance(6 * 24 * HOUR);
  assert.deepEqual(days, [3, 4, 5, 1]);
});

test('long sleeps are chunked into timers of at most maxSleepMs', async () => {
  const { clock, scheduler } = await setup({ maxSleepMs: HOUR });
  const delays = [];
  const inner = globalThis.setTimeout;
  globalThis.setTimeout = (fn, ms, ...args) => { delays.push(ms); return inner(fn, ms, ...args); };
  try {
    let runs = 0;
    scheduler.atTime({ name: 'night', time: '03:00', fn: () => { runs++; } });
    await clock.advance(19 * HOUR);
    assert.equal(runs, 1);
  } finally {
    globalThis.setTimeout = inner;
  }
  assert.ok(delays.length >= 19, `${delays.length} timers`);
  assert.ok(delays.every(ms => ms <= HOUR && ms >= 1), delays.join(','));
});

test('a clock jump beyond the grace period skips the run and plans the next day', async () => {
  const { clock, scheduler } = await setup();
  let runs = 0;
  scheduler.atTime({ name: 'night', time: '03:00', fn: () => { runs++; } });
  await clock.advance(30 * MINUTE);
  await clock.set('2026-10-22T04:30:00');
  await clock.advance(HOUR);
  assert.equal(runs, 0);
  assert.match(callsText(capture.calls.filter(c => c.level === 'info')), /skipped/);
  await clock.advance(22 * HOUR + 30 * MINUTE);
  assert.equal(runs, 1);
});

test('a job that wakes up within the grace period still runs', async () => {
  const { clock, scheduler } = await setup();
  const times = [];
  scheduler.atTime({ name: 'night', time: '03:00', fn: () => { times.push(stamp(new Date())); } });
  await clock.set('2026-10-22T03:02:00');
  await clock.advance(HOUR);
  assert.deepEqual(times, ['2026-10-22 3:4']);
  assert.deepEqual(capture.calls.filter(c => c.level === 'info'), []);
});

test('a clock that moves back is picked up', async () => {
  const { clock, scheduler } = await setup();
  let runs = 0;
  scheduler.atTime({ name: 'later', time: '09:00', fn: () => { runs++; } });
  await clock.advance(30 * MINUTE);
  await clock.set('2026-10-21T07:00:00');
  await clock.advance(HOUR);
  assert.equal(runs, 0);
  await clock.advance(HOUR);
  assert.equal(runs, 1);
});

test('an async fn does not overlap with its previous run', async () => {
  const { clock, scheduler } = await setup();
  const starts = [];
  let running = 0;
  let maxRunning = 0;
  scheduler.every({
    name: 'slow',
    ms: 1000,
    fn: async () => {
      starts.push(clock.now);
      maxRunning = Math.max(maxRunning, ++running);
      await new Promise(resolve => setTimeout(resolve, 2500));
      running--;
    }
  });
  const begin = clock.now;
  await clock.advance(10000);
  assert.equal(maxRunning, 1);
  assert.deepEqual(starts.map(t => t - begin), [1000, 4500, 8000]);
});

test('an at job whose run lasts past the next target runs again only at a later target', async () => {
  const { clock, scheduler } = await setup();
  const starts = [];
  scheduler.atTime({
    name: 'long',
    time: '09:00',
    fn: async () => {
      starts.push(stamp(new Date()));
      await new Promise(resolve => setTimeout(resolve, 25 * HOUR));
    }
  });
  await clock.advance(3 * 24 * HOUR);
  assert.deepEqual(starts, ['2026-10-21 9:0', '2026-10-23 9:0']);
});

test('a throwing fn is logged and the schedule continues', async () => {
  const { mock, clock, scheduler } = await setup();
  let runs = 0;
  scheduler.atTime({ name: 'flaky', time: '09:00', fn: () => { runs++; throw new Error('sync failure'); } });
  scheduler.every({ name: 'flaky-async', ms: 30 * MINUTE, fn: async () => { throw new Error('async failure'); } });
  await clock.advance(25 * HOUR);
  assert.equal(runs, 2);
  const errors = callsText(capture.calls.filter(c => c.level === 'error'));
  assert.match(errors, /sync failure/);
  assert.match(errors, /async failure/);
  assert.match(errors, /Job .{1,3}flaky-async/);
  assert.deepEqual(mock.unhandled, []);
});

test('every runs at the interval, the next run starts ms after the previous one', async () => {
  const { clock, scheduler } = await setup();
  const begin = clock.now;
  const times = [];
  scheduler.every({ name: 'tick', ms: 1000, fn: () => { times.push(clock.now - begin); } });
  await clock.advance(3500);
  assert.deepEqual(times, [1000, 2000, 3000]);
});

test('the cancel function stops one job, stop() all of them', async () => {
  const { clock, scheduler } = await setup();
  const runs = { a: 0, b: 0, c: 0, d: 0 };
  const cancelA = scheduler.atTime({ name: 'a', time: '09:00', fn: () => { runs.a++; } });
  scheduler.atTime({ name: 'b', time: '09:00', fn: () => { runs.b++; } });
  const cancelC = scheduler.every({ name: 'c', ms: 1000, fn: () => { runs.c++; } });
  scheduler.every({ name: 'd', ms: 1000, fn: () => { runs.d++; } });
  await clock.advance(1500);
  cancelC();
  cancelA();
  await clock.advance(HOUR);
  assert.deepEqual(runs, { a: 0, b: 1, c: 1, d: 3601 });
  scheduler.stop();
  assert.equal(clock.pending(), 0);
  await clock.advance(24 * HOUR);
  assert.deepEqual(runs, { a: 0, b: 1, c: 1, d: 3601 });
});

test('cancelling from inside a running job stops the schedule', async () => {
  const { clock, scheduler } = await setup();
  let runs = 0;
  const cancel = scheduler.every({ name: 'once', ms: 1000, fn: () => { runs++; cancel(); } });
  await clock.advance(10000);
  assert.equal(runs, 1);
  assert.equal(clock.pending(), 0);
});

test('invalid entries are logged and skipped', async () => {
  const { clock, scheduler } = await setup();
  const fn = () => { throw new Error('must not run'); };
  const cancels = [
    scheduler.atTime({ name: 'bad time', time: '25:00', fn }),
    scheduler.atTime({ name: 'bad days', time: '09:00', days: [7], fn }),
    scheduler.atTime({ name: 'bad word', time: '09:00', days: 'weekend', fn }),
    scheduler.atTime({ name: 'no fn', time: '09:00' }),
    scheduler.every({ name: 'bad ms', ms: 0, fn }),
    scheduler.every({ name: 'no ms', fn })
  ];
  assert.equal(clock.pending(), 0);
  assert.equal(capture.calls.filter(c => c.level === 'error').length, 6);
  for (const cancel of cancels) cancel();
  await clock.advance(24 * HOUR);
});

test('nextOccurrence throws for an invalid time object and atTime logs and skips it', async () => {
  for (const time of [{ hours: 24, minutes: 0 }, { hours: 9, minutes: 60 }, { hours: -1, minutes: 0 }, { hours: 9.5, minutes: 0 }, { hours: '9', minutes: 0 }, { hours: 9 }, null]) {
    assert.throws(() => nextOccurrence(local(21), time), /Invalid time/, JSON.stringify(time));
  }
  assert.equal(stamp(nextOccurrence(local(21), { hours: 9, minutes: 30 })), '2026-10-21 9:30');
  const { clock, scheduler } = await setup();
  const cancel = scheduler.atTime({ name: 'object', time: { hours: 24, minutes: 0 }, fn: () => { throw new Error('must not run'); } });
  assert.equal(clock.pending(), 0);
  assert.equal(capture.calls.filter(c => c.level === 'error').length, 1);
  cancel();
});

test('every chunks an interval above the timer limit and never passes it to setTimeout', async () => {
  const { mock, clock, scheduler } = await setup();
  const ms = 2 ** 31 + 5000;
  const delays = [];
  const inner = globalThis.setTimeout;
  globalThis.setTimeout = (fn, delay, ...args) => { delays.push(delay); return inner(fn, delay, ...args); };
  const times = [];
  const begin = clock.now;
  try {
    scheduler.every({ name: 'rare', ms, fn: () => { times.push(clock.now - begin); } });
    await clock.advance(ms - 1);
    assert.deepEqual(times, []);
    await clock.advance(1);
  } finally {
    globalThis.setTimeout = inner;
  }
  assert.deepEqual(times, [ms]);
  assert.ok(delays.every(delay => delay <= HOUR && delay >= 1));
  assert.deepEqual(mock.timerWarnings, []);
});

test('every rejects an interval that is not a positive finite number', async () => {
  const { clock, scheduler } = await setup();
  for (const ms of [0, -5, NaN, Infinity, '1000', undefined]) {
    scheduler.every({ name: 'bad', ms, fn: () => { } });
  }
  assert.equal(clock.pending(), 0);
  assert.equal(capture.calls.filter(c => c.level === 'error').length, 6);
});

test('a clock that goes back after a run does not run the same target twice', async () => {
  const { clock, scheduler } = await setup();
  const times = [];
  scheduler.atTime({ name: 'daily', time: '09:00', fn: () => { times.push(stamp(new Date())); } });
  await clock.advance(HOUR + 1);
  assert.deepEqual(times, ['2026-10-21 9:0']);
  await clock.set('2026-10-21T07:00:00');
  await clock.advance(4 * HOUR);
  assert.deepEqual(times, ['2026-10-21 9:0']);
  await clock.advance(24 * HOUR);
  assert.deepEqual(times, ['2026-10-21 9:0', '2026-10-22 9:0']);
});

test('a clock that goes back far before the run plans the target again from now', async () => {
  const { clock, scheduler } = await setup();
  const times = [];
  scheduler.atTime({ name: 'daily', time: '09:00', fn: () => { times.push(stamp(new Date())); } });
  await clock.advance(30 * MINUTE);
  await clock.set('2026-10-19T09:30:00');
  await clock.advance(HOUR);
  assert.deepEqual(times, []);
  await clock.advance(24 * HOUR);
  assert.deepEqual(times, ['2026-10-20 9:0']);
});

test('a clock that is corrected after a boot does not skip the job of that hour', async () => {
  const { clock, scheduler } = await setup();
  await clock.set(local(21, 6, 20).getTime());
  let runs = 0;
  scheduler.atTime({ name: 'job', time: '07:00', fn: () => { runs++; } });
  //the device started with a clock that was 38 minutes behind
  await clock.advance(MINUTE);
  await clock.set(clock.now + 38 * MINUTE);
  await clock.advance(10 * MINUTE);
  assert.equal(runs, 1);
});

test('a run in a wrong future does not block the later ones', async () => {
  const { clock, scheduler } = await setup();
  const DAY = 24 * HOUR;
  //400 days ahead
  await clock.set(local(421, 6, 50).getTime());
  let runs = 0;
  scheduler.atTime({ name: 'job', time: '07:00', fn: () => { runs++; } });
  await clock.advance(HOUR);
  assert.equal(runs, 1);
  await clock.set(local(21, 7, 50).getTime());
  await clock.advance(2 * DAY);
  assert.equal(runs, 3);
});
