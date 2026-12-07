import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { boot, restart, advance, cleanupAll, standbyCommands, storeOf, infoLines, warnings, CALLS, STANDBY, MINUTE, HOUR } from './helpers.js';
import { assertContract } from '../support/contract.js';

afterEach(cleanupAll);

const EVENING = '2026-10-21T18:55:00';
const at19 = { standby: [{ at: '19:00' }] };
const contract = (run) => assertContract(run.mock, { prefix: 'prjSCH_' });

test('standby at the time when the room is idle', async () => {
  const run = await boot({ overrides: at19, now: EVENING });
  await advance(run, 4 * MINUTE);
  assert.equal(standbyCommands(run.mock).length, 0);
  await advance(run, 2 * MINUTE);
  assert.equal(standbyCommands(run.mock).length, 1);
  assert.equal(run.mock.getStatus(STANDBY), 'Standby');
  assert.equal(storeOf(run.mock).lastRun['standby 19:00'].result, 'standby');
  //the next day again, once
  run.mock.setStatus(STANDBY, 'Off');
  await advance(run, 24 * HOUR);
  assert.equal(standbyCommands(run.mock).length, 2);
  contract(run);
});

test('two standby entries with the same time: the second is ignored with a warning (they would share one last run)', async () => {
  const run = await boot({ overrides: { standby: [{ at: '19:00', days: 'weekdays' }, { at: '19:00', days: 'daily' }] }, now: EVENING });
  assert.equal(warnings(run.mock).filter((line) => /used by an earlier standby entry/.test(line)).length, 1);
  await advance(run, 6 * MINUTE);
  assert.equal(standbyCommands(run.mock).length, 1, 'one entry runs');
});

test('a busy room is tried again every 5 minutes', async () => {
  const run = await boot({ overrides: at19, now: EVENING, status: { [CALLS]: '1' } });
  await advance(run, 20 * MINUTE);
  assert.equal(standbyCommands(run.mock).length, 0);
  run.mock.setStatus(CALLS, '0');
  await advance(run, 5 * MINUTE);
  assert.equal(standbyCommands(run.mock).length, 1);
  await advance(run, 2 * HOUR);
  assert.equal(standbyCommands(run.mock).length, 1, 'once');
});

test('it gives up after 60 minutes with an info line', async () => {
  const run = await boot({ overrides: at19, now: EVENING, status: { [CALLS]: '1' } });
  await advance(run, 59 * MINUTE);
  assert.equal(infoLines(run.mock).filter((line) => line.includes('skipped')).length, 0);
  await advance(run, 7 * MINUTE);
  assert.equal(standbyCommands(run.mock).length, 0);
  assert.equal(infoLines(run.mock).filter((line) => line.includes('Standby at 19:00 skipped: a call is running')).length, 1);
  //a call that ends later does not bring the standby back
  run.mock.setStatus(CALLS, '0');
  await advance(run, 5 * HOUR);
  assert.equal(standbyCommands(run.mock).length, 0);
  assert.match(storeOf(run.mock).lastRun['standby 19:00'].result, /skipped/);
});

test('a device that is in standby already is left alone', async () => {
  const run = await boot({ overrides: at19, now: EVENING, status: { [STANDBY]: 'Standby' } });
  await advance(run, 10 * MINUTE);
  assert.equal(standbyCommands(run.mock).length, 0);
  assert.ok(infoLines(run.mock).some((line) => line.includes('in standby already')));
});

test('days: weekdays skips the weekend', async () => {
  const overrides = { standby: [{ at: '19:00', days: 'weekdays' }] };
  //2026-10-24 is a Saturday
  const run = await boot({ overrides, now: '2026-10-24T18:55:00' });
  await advance(run, 10 * MINUTE);
  assert.equal(standbyCommands(run.mock).length, 0);
  //Monday (the clocks go back on the night to Sunday in Europe, so a little more than 48 hours)
  await advance(run, 50 * HOUR);
  assert.equal(standbyCommands(run.mock).length, 1);
});

test('a standby time that passed while the macro was down is not run late', async () => {
  const first = await boot({ overrides: at19, now: EVENING });
  await advance(first, 6 * MINUTE);
  assert.equal(standbyCommands(first.mock).length, 1);
  const wake = await restart(first, { now: '2026-10-22T19:30:00', status: { [STANDBY]: 'Off' } });
  await advance(wake, 10 * MINUTE);
  assert.equal(standbyCommands(wake.mock).length, 0, 'the 19:00 of today is over');
  //inside the same minute of a restart there is no double run either
  const again = await restart(first, { now: '2026-10-21T19:00:30', status: { [STANDBY]: 'Off' } });
  await advance(again, 10 * MINUTE);
  assert.equal(standbyCommands(again.mock).length, 0);
  await advance(again, 24 * HOUR);
  assert.equal(standbyCommands(again.mock).length, 1, 'the next day it runs');
});
