import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { assertContract } from '../support/contract.js';
import { PROFILES } from '../support/macro-harness.js';
import { boot, advance, cleanupAll, alerts, warnings, logsOf, logText, booking, MINUTE, CALLS } from './helpers.js';

afterEach(cleanupAll);

const IN_CALL = { [CALLS]: '1' };

test('the default configuration starts without a warning and without a panel', async () => {
  const run = await boot({ bookings: [booking(-20, 30)] });
  assert.deepEqual(warnings(run.mock), []);
  assert.equal(run.mock.panelXml.size, 0);
  assertContract(run.mock, { prefix: 'prjMEW_' });
});

test('invalid values fall back to the default with one warning each', async () => {
  const run = await boot({
    overrides: { warnings: [0, 5], when: 'never', alertSeconds: 3, sound: 'yes', mentionNextBooking: 1, endPrompt: 'true', language: 'fr', texts: 'x' },
    status: IN_CALL, bookings: [booking(-20, 30)]
  });
  const lines = warnings(run.mock);
  for (const key of ['warnings', 'when', 'alertSeconds', 'sound', 'mentionNextBooking', 'endPrompt', 'language', 'texts']) {
    assert.equal(lines.filter((line) => line.includes(`${key} `) || line.includes(`${key}"`)).length, 1, `a warning for ${key}`);
  }
  assert.equal(lines.length, 8);
  await advance(run, 26 * MINUTE);
  assert.equal(alerts(run.mock).length, 2, 'the default warnings [10, 5]');
  assert.equal(alerts(run.mock)[0].Duration, 20);
  assert.equal(run.mock.ui.filter((e) => e.kind === 'prompt display').length, 0);
  assertContract(run.mock, { prefix: 'prjMEW_', allowLogs: [/must be/, /is not valid/] });
});

test('invalid warnings lists fall back', async () => {
  for (const bad of [[5, 5], [1, 2, 3, 4, 5], [61], [1.5], 'ten', [10, '5'], null]) {
    const run = await boot({ overrides: { warnings: bad }, status: IN_CALL, bookings: [booking(-20, 30)] });
    assert.equal(warnings(run.mock).filter((line) => line.includes('warnings must be')).length, 1, JSON.stringify(bad));
    await advance(run, 21 * MINUTE);
    assert.equal(alerts(run.mock).length, 1, JSON.stringify(bad));
    cleanupAll();
  }
});

test('valid but unusual values are accepted without a warning, in any order', async () => {
  const run = await boot({
    overrides: { warnings: [5, 60, 1, 30], alertSeconds: 60, when: 'always', language: 'de' }, bookings: [booking(-20, 70)]
  });
  assert.deepEqual(warnings(run.mock), []);
  await advance(run, 11 * MINUTE);
  assert.deepEqual(alerts(run.mock).map((a) => a.Text.match(/in (\d+) /)[1]), ['60']);
  const empty = await boot({ overrides: { warnings: [] }, bookings: [booking(-20, 30)] });
  assert.deepEqual(warnings(empty.mock), []);
});

test('no calendar: one info line, nothing else, no warning', async () => {
  const run = await boot({
    status: IN_CALL, extraCommands: { 'bookings list': () => Promise.reject(new Error('No calendar configured')) }
  });
  await advance(run, 5 * 60 * MINUTE);
  run.mock.emit('Bookings Updated', {});
  await advance(run, MINUTE);
  const notes = logsOf(run.mock, 'info').map(logText).filter((line) => /Bookings List does not work/.test(line));
  assert.equal(notes.length, 1);
  assert.equal(alerts(run.mock).length, 0);
  assert.deepEqual(warnings(run.mock), []);
  assertContract(run.mock, { prefix: 'prjMEW_' });
});

test('Bookings List is asked for two days', async () => {
  const run = await boot({ bookings: [booking(-20, 30)] });
  assert.deepEqual(run.mock.commandsOf('bookings list')[0].args, { Days: 2 });
});

for (const profile of Object.keys(PROFILES)) {
  test(`the contract holds on ${profile}, with and without bookings`, async () => {
    for (const bookings of [[], [booking(-20, 30)]]) {
      const run = await boot({ profile, bookings, status: IN_CALL });
      await advance(run, 40 * MINUTE);
      assertContract(run.mock, { prefix: 'prjMEW_' });
      assert.equal(run.mock.panelXml.size, 0);
      cleanupAll();
    }
  });
}
