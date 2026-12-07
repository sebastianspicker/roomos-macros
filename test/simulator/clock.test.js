// The virtual clock of the simulator: timers, intervals, Date and the limits of the timer delays
import { test, afterEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { cleanupAll } from '../support/macro-harness.js';
import { contractChecks } from '../support/contract.js';
import { bootFixture as boot, seen } from '../support/fixture.js';

afterEach(cleanupAll);
after(cleanupAll);

// --- Virtual clock ---------------------------------------------------------------------------------------------------
test('clock: timers fire in order of their due time and only when advanced', async () => {
  const { clock } = await boot(`
    const t = (ms, tag) => setTimeout(() => globalThis.__fx.seen.push(tag), ms);
    t(300, 'c'); t(100, 'a'); t(200, 'b'); t(200, 'b2');
    const cancelled = t(150, 'x');
    clearTimeout(cancelled);
  `);
  assert.deepEqual(seen(), []);
  await clock.advance(150);
  assert.deepEqual(seen(), ['a']);
  await clock.advance(1000);
  assert.deepEqual(seen(), ['a', 'b', 'b2', 'c']);
});

test('clock: setInterval repeats until cleared', async () => {
  const { clock } = await boot(`
    let n = 0;
    const h = setInterval(() => {
      globalThis.__fx.seen.push(Date.now());
      if (++n === 4) clearInterval(h);
    }, 1000);
  `);
  const start = clock.now;
  await clock.advance(10000);
  assert.deepEqual(seen(), [1, 2, 3, 4].map((n) => start + n * 1000));
  assert.equal(clock.now, start + 10000);
});

test('clock: timers scheduled from async callbacks inside the window fire in the same advance', async () => {
  const { clock } = await boot(`
    setTimeout(async () => {
      await xapi.Status.Audio.Volume.get();
      globalThis.__fx.seen.push('first');
      setTimeout(async () => {
        await xapi.Status.Audio.Volume.get();
        globalThis.__fx.seen.push('second');
        setTimeout(() => globalThis.__fx.seen.push('third'), 5000);
      }, 1000);
    }, 1000);
  `);
  await clock.advance(2500);
  assert.deepEqual(seen(), ['first', 'second']);
  await clock.advance(5000);
  assert.deepEqual(seen(), ['first', 'second', 'third']);
});

test('clock: new Date() and Date.now() follow the clock, Date with arguments is unchanged', async () => {
  const { clock } = await boot(`
    globalThis.__fx.dates = () => ({ iso: new Date().toISOString(), now: Date.now(), fixed: new Date(2020, 0, 2, 3, 4).getFullYear(), utc: Date.UTC(2020, 0, 1), parsed: Date.parse('2020-01-01T00:00:00Z') });
    globalThis.__fx.isDate = new Date() instanceof Date;
  `, { now: '2026-03-04T10:00:00' });
  const local = new Date('2026-03-04T10:00:00').getTime();
  assert.equal(clock.now, local);
  assert.equal(globalThis.__fx.dates().now, local);
  assert.equal(globalThis.__fx.dates().iso, new Date(local).toISOString());
  await clock.advance(3600 * 1000);
  assert.equal(globalThis.__fx.dates().now, local + 3600 * 1000);
  assert.equal(globalThis.__fx.dates().fixed, 2020);
  assert.equal(globalThis.__fx.dates().utc, 1577836800000);
  assert.equal(globalThis.__fx.dates().parsed, 1577836800000);
  assert.equal(globalThis.__fx.isDate, true);
  await clock.set('2026-03-05T00:00:00');
  assert.equal(globalThis.__fx.dates().now, new Date('2026-03-05T00:00:00').getTime());
});

test('clock: globals are restored by cleanupAll', async () => {
  const realDate = Date;
  const realTimeout = setTimeout;
  await boot(``);
  assert.notEqual(setTimeout, realTimeout);
  cleanupAll();
  assert.equal(setTimeout, realTimeout);
  assert.equal(Date, realDate);
});

test('clock: a delay above 2^31-1 or below 0 runs after 1 ms and is recorded as a warning', async () => {
  const { mock, clock } = await boot(`
    setTimeout(() => globalThis.__fx.seen.push('big'), 2147483648);
    setTimeout(() => globalThis.__fx.seen.push('negative'), -5);
    setInterval(() => globalThis.__fx.seen.push('interval'), 3e9);
    setTimeout(() => globalThis.__fx.seen.push('max'), 2147483647);
  `);
  assert.equal(mock.timerWarnings.length, 3);
  assert.match(mock.timerWarnings.join('\n'), /setTimeout: delay 2147483648/);
  assert.match(mock.timerWarnings.join('\n'), /setInterval: delay 3000000000/);
  await clock.advance(1);
  assert.deepEqual(seen(), ['big', 'negative', 'interval']);
  assert.match(contractChecks(mock).join('\n'), /timer warning: setTimeout: delay -5/);
});

test('clock: a throwing timer callback is recorded and logged, the clock goes on', async () => {
  const { mock, clock } = await boot(`
    setTimeout(() => { throw new Error('timer broke'); }, 100);
    setTimeout(() => globalThis.__fx.seen.push('after'), 200);
  `);
  await clock.advance(300);
  assert.deepEqual(seen(), ['after']);
  assert.deepEqual(mock.timerErrors.map(e => e.message), ['timer broke']);
  assert.ok(mock.logs.some(l => l.level === 'error' && /timer broke/.test(String(l.args[0]))));
  const problems = contractChecks(mock, { allowLogs: [/timer broke/] });
  assert.deepEqual(problems, ['timer callback threw: timer broke']);
});
