import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { boot, advance, cleanupAll, warnings, infoLines, errors, boots, standbyCommands, BEFORE_WINDOW, UP, MINUTE, HOUR } from './helpers.js';
import { PROFILES } from '../support/macro-harness.js';
import { assertContract } from '../support/contract.js';

afterEach(cleanupAll);

const mentions = (run, text) => warnings(run.mock).filter((line) => line.includes(text));

test('the default configuration does nothing at all: no warning, no command, no panel', async () => {
  const run = await boot();
  await advance(run, 48 * HOUR);
  assert.deepEqual(warnings(run.mock), []);
  assert.deepEqual(errors(run.mock), []);
  assert.equal(run.mock.commands.length, 0);
  assert.equal(run.mock.panelXml.size, 0);
  assert.equal(infoLines(run.mock).filter((line) => line.includes('Nothing is scheduled')).length, 1);
  assertContract(run.mock, { prefix: 'prjSCH_' });
});

test('invalid values fall back to the default with one warning each', async () => {
  const run = await boot({
    overrides: {
      reboot: { enabled: 'yes', from: '25:00', to: 'late', days: 'sometimes', retryMinutes: 0, minUptimeHours: -1, wipe: true },
      idle: { noCall: 'x', noPresentation: 1, noPeople: null, noUsbMode: 'no', noPrivacy: 0, noNoise: true },
      extra: 1
    },
    now: BEFORE_WINDOW, status: UP
  });
  for (const key of [
    'reboot.enabled', 'reboot.from', 'reboot.to', 'reboot.days', 'reboot.retryMinutes', 'reboot.minUptimeHours', 'reboot.wipe',
    'idle.noCall', 'idle.noPresentation', 'idle.noPeople', 'idle.noUsbMode', 'idle.noPrivacy', 'idle.noNoise', 'extra'
  ]) {
    assert.equal(mentions(run, key).length, 1, `a warning for ${key}`);
  }
  assert.equal(warnings(run.mock).length, 14);
  //the defaults are in force: the reboot is off
  await advance(run, 6 * MINUTE);
  assert.deepEqual(boots(run.mock), []);
  assert.equal(run.mock.commands.length, 0);
  assertContract(run.mock, { prefix: 'prjSCH_', allowLogs: [/must be/, /is not valid/, /is not an option/] });
});

test('the removed option language of an old block gets the unknown-key warning', async () => {
  const run = await boot({ overrides: { language: 'auto' }, now: BEFORE_WINDOW, status: UP });
  assert.equal(mentions(run, 'language is not an option of Scheduler').length, 1);
});

test('from and to must differ: otherwise the reboot is switched off with an error', async () => {
  const run = await boot({ overrides: { reboot: { enabled: true, from: '03:00', to: '03:00' } }, now: BEFORE_WINDOW, status: UP });
  assert.equal(mentions(run, 'reboot.from and reboot.to must differ').length, 1);
  assert.equal(errors(run.mock).filter((line) => line.includes('the reboot is switched off')).length, 1);
  await advance(run, 3 * HOUR);
  assert.deepEqual(boots(run.mock), [], 'no default window is used');
});

test('an enabled reboot with an invalid window, from, to or days is switched off, never moved to a default', async () => {
  for (const bad of [{ days: 'sometimes' }, { days: [] }, { days: [7] }, { days: null }, { from: '25:00' }, { to: 'late' }, { from: 2 }]) {
    const run = await boot({ overrides: { reboot: { enabled: true, ...bad } }, now: BEFORE_WINDOW, status: UP });
    assert.equal(errors(run.mock).filter((line) => line.includes('the reboot is switched off')).length, 1, JSON.stringify(bad));
    await advance(run, 3 * HOUR);
    assert.deepEqual(boots(run.mock), [], JSON.stringify(bad));
    assert.equal(run.mock.commands.length, 0, 'nothing is scheduled');
    cleanupAll();
  }
});

test('lists that are no lists and too long lists fall back with a warning', async () => {
  const run = await boot({ overrides: { standby: 'every night', profiles: { name: 'x' } } });
  assert.equal(mentions(run, 'standby must be a list').length, 1);
  assert.equal(mentions(run, 'profiles must be a list').length, 1);
  cleanupAll();
  const many = await boot({ overrides: { standby: Array.from({ length: 21 }, () => ({ at: '19:00' })) }, now: '2026-10-21T18:55:00' });
  assert.equal(mentions(many, 'standby may have at most 20 entries').length, 1);
  await advance(many, 6 * MINUTE);
  assert.equal(standbyCommands(many.mock).length, 1, 'the entries share the one time: the device is in standby after the first');
});

test('standby entries that are not valid are ignored with a warning', async () => {
  const run = await boot({
    overrides: { standby: [{ at: '7pm' }, { at: '19:00', days: 'always' }, 'now', { at: '19:00', mode: 'x' }] },
    now: '2026-10-21T18:55:00'
  });
  assert.equal(mentions(run, 'standby[0].at').length, 1);
  assert.equal(mentions(run, 'standby[1].days').length, 1);
  assert.equal(mentions(run, 'standby[2] must be an object').length, 1);
  assert.equal(mentions(run, 'standby[3].mode is not an option').length, 1);
  await advance(run, 6 * MINUTE);
  assert.equal(standbyCommands(run.mock).length, 1);
});

for (const profile of Object.keys(PROFILES)) {
  test(`the contract holds on ${profile} with every job on`, async () => {
    const overrides = {
      reboot: { enabled: true },
      standby: [{ at: '19:00' }],
      profiles: [{ name: 'Evening', at: '18:00', set: { 'Audio DefaultVolume': '40' } }]
    };
    const run = await boot({ overrides, profile, now: BEFORE_WINDOW, status: UP });
    await advance(run, 3 * HOUR);
    assert.equal(boots(run.mock).length, 1);
    await advance(run, 17 * HOUR);
    assert.equal(run.mock.getConfig('Audio DefaultVolume'), '40');
    assert.equal(standbyCommands(run.mock).length, 1);
    assert.equal(run.mock.panelXml.size, 0);
    assertContract(run.mock, { prefix: 'prjSCH_' });
  });
}
