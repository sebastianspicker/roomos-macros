process.env.TZ = 'Europe/Berlin';
// Daylight saving in Europe/Berlin (2026-03-29: 02:00 to 03:00 is skipped, 2026-10-25: 02:00 to 03:00 happens twice).
// The tests run on V8; the device runs QuickJS, so how it treats a skipped or repeated local time is a device test
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { boot, cleanupAll, captureConsole } from './helpers.js';

const { createScheduler, nextOccurrence } = await import('../../macros/shared/schedule.js');
const { createLogger } = await import('../../macros/shared/log.js');

let capture;
afterEach(() => {
  capture?.restore();
  cleanupAll();
});

const HOUR = 3600000;
const log = createLogger('Test');
const stamp = (date) => `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()} ${date.getHours()}:${String(date.getMinutes()).padStart(2, '0')}`;
// 2026-10-25 02:30 CEST (the first of the two 02:30), as an absolute time
const FIRST_0230 = new Date('2026-10-25T00:30:00Z');

test('TZ is Europe/Berlin, so the cases below really cross a daylight saving change', () => {
  assert.equal(new Date('2026-03-29T00:30:00Z').getTimezoneOffset(), -60);
  assert.equal(new Date('2026-03-29T12:00:00Z').getTimezoneOffset(), -120);
  assert.equal(new Date('2026-10-25T12:00:00Z').getTimezoneOffset(), -60);
});

test('nextOccurrence for a time that is skipped (02:30 on 2026-03-29) gives one moment on that day', () => {
  const next = nextOccurrence(new Date(2026, 2, 29, 0, 30), '02:30');
  assert.equal(stamp(next), '2026-3-29 3:30');
  // after that moment the next one is the next day
  assert.equal(stamp(nextOccurrence(next, '02:30')), '2026-3-30 2:30');
});

test('nextOccurrence for a time that happens twice (02:30 on 2026-10-25) gives the first one, then the next day', () => {
  const first = nextOccurrence(new Date(2026, 9, 25, 0, 30), '02:30');
  assert.equal(first.getTime(), FIRST_0230.getTime(), 'the first 02:30 (CEST)');
  const next = nextOccurrence(new Date(FIRST_0230.getTime() + 1000), '02:30');
  assert.equal(stamp(next), '2026-10-26 2:30', 'not the repeated 02:30 (CET)');
  // from inside the repeated hour as well
  assert.equal(stamp(nextOccurrence(new Date(FIRST_0230.getTime() + HOUR - 1), '02:30')), '2026-10-26 2:30');
});

async function runs(from, time, hours) {
  capture = captureConsole();
  const { clock } = await boot({ now: from });
  const scheduler = createScheduler({ log });
  const times = [];
  scheduler.atTime({ name: 'job', time, fn: () => { times.push(stamp(new Date())); } });
  await clock.advance(hours * HOUR);
  scheduler.stop();
  return times;
}

test('an atTime job at 02:30 runs once on the day a time is skipped, and once on the days around it', async () => {
  assert.deepEqual(await runs('2026-03-28T12:00:00', '02:30', 60), ['2026-3-29 3:30', '2026-3-30 2:30']);
});

test('an atTime job at 02:30 runs once on the day a time happens twice, and once on the days around it', async () => {
  cleanupAll();
  assert.deepEqual(await runs('2026-10-24T12:00:00', '02:30', 62), ['2026-10-25 2:30', '2026-10-26 2:30']);
});
