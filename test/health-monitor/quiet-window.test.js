import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { boot, restart, advance, cleanupAll, delivered, titles, infoLines, warnings, UPTIME, TARGETS, STORAGE, NAME } from './helpers.js';

// A Scheduler_Storage whose last reboot was `minutesAgo` minutes before `now` (local time string)
const schedulerStorage = (now, minutesAgo) => `var memory = ${JSON.stringify({
  './_$Info': 'x', Scheduler: { lastReboot: { date: '2026-10-22', at: new Date(new Date(now).getTime() - minutesAgo * 60000).toISOString() } }
})}`;

afterEach(cleanupAll);

const quiet = (from, to) => ({ ...TARGETS, reboot: { quietWindow: { from, to } } });
const state = (mock) => mock.getStore(STORAGE)[NAME].reboot;

// The device ran for a day, then restarted; the macros start at `now` (local time). scheduler: minutes since the Scheduler macro
// started its reboot (default 20), null = no Scheduler_Storage
async function restartedAt(now, overrides, scheduler = 20) {
  const first = await boot({ overrides, status: { [UPTIME]: '90000' } });
  const macros = Object.fromEntries(first.mock.macros);
  if (scheduler !== null) macros.Scheduler_Storage = schedulerStorage(now, scheduler);
  const second = await restart(first, { status: { [UPTIME]: '45' }, now, macros });
  await advance(second, 5000);
  return second;
}

test('quietWindow is off by default: a restart is alerted at any time', async () => {
  const run = await restartedAt('2026-10-22T03:10:00', TARGETS);
  assert.deepEqual(titles(run.mock), ['Device restarted']);
});

test('a restart inside the quiet window is only logged', async () => {
  const run = await restartedAt('2026-10-22T03:10:00', quiet('02:00', '04:00'));
  assert.deepEqual(delivered(run.mock), []);
  assert.ok(infoLines(run.mock).some((line) => line.includes('The restart is inside reboot.quietWindow')));
  assert.ok(infoLines(run.mock).some((line) => line.includes('The device restarted (uptime 0 min, 1 restart(s) seen)')));
  assert.equal(state(run.mock).boots, 1, 'the restart is still counted');
});

test('a restart in the window without a Scheduler record is alerted', async () => {
  const none = await restartedAt('2026-10-22T03:10:00', quiet('02:00', '04:00'), null);
  assert.deepEqual(titles(none.mock), ['Device restarted']);
  cleanupAll();
  const broken = await boot({ overrides: quiet('02:00', '04:00'), status: { [UPTIME]: '90000' } });
  const macros = { ...Object.fromEntries(broken.mock.macros), Scheduler_Storage: 'this is not a storage' };
  const second = await restart(broken, { status: { [UPTIME]: '45' }, now: '2026-10-22T03:10:00', macros });
  await advance(second, 5000);
  assert.deepEqual(titles(second.mock), ['Device restarted'], 'an unreadable storage');
  assert.equal(second.mock.macros.get('Scheduler_Storage'), 'this is not a storage', 'not written');
});

test('a Scheduler record older than 60 minutes does not make the restart quiet', async () => {
  const old = await restartedAt('2026-10-22T03:10:00', quiet('02:00', '04:00'), 61);
  assert.deepEqual(titles(old.mock), ['Device restarted']);
  cleanupAll();
  const fresh = await restartedAt('2026-10-22T03:10:00', quiet('02:00', '04:00'), 59);
  assert.deepEqual(delivered(fresh.mock), []);
  cleanupAll();
  const future = await restartedAt('2026-10-22T03:10:00', quiet('02:00', '04:00'), -30);
  assert.deepEqual(titles(future.mock), ['Device restarted'], 'a record from the future');
});

test('the Scheduler storage is left as it was', async () => {
  const run = await restartedAt('2026-10-22T03:10:00', quiet('02:00', '04:00'));
  assert.deepEqual(run.mock.commandsOf('macros macro save').filter((c) => c.args?.Name === 'Scheduler_Storage'), []);
});

test('a restart within 30 minutes after the end is quiet, a later one is alerted', async () => {
  const within = await restartedAt('2026-10-22T04:29:00', quiet('02:00', '04:00'));
  assert.deepEqual(delivered(within.mock), []);
  cleanupAll();
  const after = await restartedAt('2026-10-22T04:31:00', quiet('02:00', '04:00'));
  assert.deepEqual(titles(after.mock), ['Device restarted']);
  cleanupAll();
  const before = await restartedAt('2026-10-22T01:59:00', quiet('02:00', '04:00'));
  assert.deepEqual(titles(before.mock), ['Device restarted']);
  cleanupAll();
  const start = await restartedAt('2026-10-22T02:00:00', quiet('02:00', '04:00'));
  assert.deepEqual(delivered(start.mock), [], 'the window starts at 02:00');
});

test('a window that crosses midnight works on both sides', async () => {
  for (const [now, quietExpected] of [['2026-10-21T23:30:00', true], ['2026-10-22T00:20:00', true], ['2026-10-22T01:25:00', true], ['2026-10-22T01:40:00', false], ['2026-10-21T22:30:00', false]]) {
    const run = await restartedAt(now, quiet('23:00', '01:00'));
    assert.equal(delivered(run.mock).length, quietExpected ? 0 : 1, now);
    cleanupAll();
  }
});

test('a restart of the macros alone is not changed by the quiet window', async () => {
  const overrides = { ...TARGETS, reboot: { notifyMacroRestart: true, quietWindow: { from: '02:00', to: '04:00' } } };
  const first = await boot({ overrides, status: { [UPTIME]: '600' } });
  const second = await restart(first, { status: { [UPTIME]: '5000' }, now: '2026-10-22T03:10:00' });
  await advance(second, 5000);
  assert.deepEqual(titles(second.mock), ['Macros restarted']);
});

test('an invalid quietWindow falls back to off with a warning', async () => {
  for (const value of [{ from: '02:00', to: '' }, { from: '02:00', to: '02:00' }, { from: '25:00', to: '04:00' }, 'night', { from: 2, to: 4 }]) {
    const run = await restartedAt('2026-10-22T03:10:00', { ...TARGETS, reboot: { quietWindow: value } });
    assert.equal(warnings(run.mock).filter((line) => line.includes('reboot.quietWindow must be')).length, 1, JSON.stringify(value));
    assert.deepEqual(titles(run.mock), ['Device restarted'], 'the window is off');
    cleanupAll();
  }
});
