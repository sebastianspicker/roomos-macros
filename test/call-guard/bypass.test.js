import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  boot, restart, cleanupAll, advance, calls, outgoing, disconnects, alerts, prompts, labels, errors, tap, enterPin, unlock,
  PANEL, PREFIX, PIN, MINUTE, STORAGE_NAME, WITH_BYPASS
} from './helpers.js';
import { promptResponse } from '../support/macro-harness.js';
import { assertContract } from '../support/contract.js';

afterEach(cleanupAll);

test('without a PIN there is no button and no storage', async () => {
  const run = await boot();
  assert.equal(run.mock.panelXml.size, 0);
  assert.equal(run.mock.macros.has(STORAGE_NAME), false);
  assertContract(run.mock, { prefix: PREFIX });
});

test('an invalid PIN: an error, no button', async () => {
  const run = await boot({ overrides: { bypass: { pin: '12' } } });
  assert.equal(run.mock.panelXml.size, 0);
  assert.equal(errors(run.mock).filter((line) => line.includes('bypass.pin is not valid')).length, 1);
  assert.ok(!JSON.stringify(run.mock.logs).includes('"12"'));
  assertContract(run.mock, { prefix: PREFIX, allowLogs: [/bypass.pin is not valid/] });
});

test('with a valid PIN the button is saved, with the prefix, at the configured location', async () => {
  const run = await boot({ overrides: { bypass: { pin: PIN, location: 'ControlPanel' } } });
  const xml = run.mock.panelXml.get(PANEL);
  assert.match(xml, /<Name>Allow call \(PIN\)<\/Name>/);
  assert.match(xml, /<Location>ControlPanel<\/Location>/);
  assert.ok(run.mock.macros.has(STORAGE_NAME));
  assertContract(run.mock, { prefix: PREFIX });
  const german = await boot({ overrides: { ...WITH_BYPASS, language: 'de' } });
  assert.match(german.mock.panelXml.get(PANEL), /<Name>Anruf freigeben \(PIN\)<\/Name>/);
});

test('button, PIN, then every call is allowed for the configured minutes; the button shows the time', async () => {
  const run = await boot({ overrides: { bypass: { pin: PIN, minutes: 5 } } });
  await calls(run, [outgoing('1', 'x@evil.example')]);
  assert.deepEqual(disconnects(run.mock), [{ CallId: 1 }]);
  await tap(run);
  assert.equal(prompts(run.mock).length, 1);
  assert.equal(prompts(run.mock)[0].args.InputType, 'PIN');
  await enterPin(run);
  assert.equal(labels(run.mock).at(-1), 'Calls allowed: 5 min');
  await calls(run, [outgoing('2', 'x@evil.example'), outgoing('3', '+4915100000')]);
  assert.deepEqual(disconnects(run.mock), [{ CallId: 1 }], 'no hang-up during the bypass');
  await advance(run, 2 * MINUTE);
  assert.equal(labels(run.mock).at(-1), 'Calls allowed: 3 min');
  await advance(run, 3 * MINUTE + 20000);
  assert.equal(labels(run.mock).at(-1), 'Allow call (PIN)');
  await calls(run, [outgoing('4', 'x@evil.example')]);
  assert.deepEqual(disconnects(run.mock), [{ CallId: 1 }, { CallId: 4 }], 'blocked again after the time');
  assertContract(run.mock, { prefix: PREFIX });
});

test('a call that was allowed by the bypass stays allowed when the bypass ends', async () => {
  const run = await boot(({ overrides: { bypass: { pin: PIN, minutes: 1 } } }));
  await unlock(run);
  await calls(run, [outgoing('1', 'x@evil.example')]);
  await advance(run, 2 * MINUTE);
  await calls(run, [outgoing('1', 'x@evil.example', { Status: 'Connected' })]);
  assert.deepEqual(disconnects(run.mock), []);
});

test('the PIN is asked again every time, also right after the bypass ended', async () => {
  const run = await boot({ overrides: { bypass: { pin: PIN, minutes: 1 } } });
  await unlock(run);
  await advance(run, 2 * MINUTE);
  await tap(run);
  assert.equal(prompts(run.mock).length, 2);
  await calls(run, [outgoing('1', 'x@evil.example')]);
  assert.deepEqual(disconnects(run.mock), [{ CallId: 1 }], 'no bypass without the PIN');
});

const endPrompts = (mock) => mock.ui.filter((entry) => entry.kind === 'prompt display' && entry.args.FeedbackId === 'prjCG_fb_end').map((entry) => entry.args);

test('a tap while the bypass runs shows the time left with End now and asks no PIN', async () => {
  const run = await boot({ overrides: WITH_BYPASS });
  await unlock(run);
  await advance(run, 4 * MINUTE);
  const before = prompts(run.mock).length;
  await tap(run);
  assert.equal(prompts(run.mock).length, before);
  assert.equal(endPrompts(run.mock).length, 1);
  assert.equal(endPrompts(run.mock)[0].Text, 'Other calls are allowed for another 6 min.');
  assert.equal(endPrompts(run.mock)[0]['Option.1'], 'Close', 'the option that changes nothing comes first');
  assert.equal(endPrompts(run.mock)[0]['Option.2'], 'End now');
  //Close changes nothing
  promptResponse(run.mock, 'prjCG_fb_end', '1');
  await advance(run, 100);
  await calls(run, [outgoing('1', 'x@evil.example')]);
  assert.deepEqual(disconnects(run.mock), []);
  //End now ends it
  promptResponse(run.mock, 'prjCG_fb_end', '2');
  await advance(run, 100);
  assert.equal(labels(run.mock).at(-1), 'Allow call (PIN)');
  await calls(run, [outgoing('2', 'x@evil.example')]);
  assert.deepEqual(disconnects(run.mock), [{ CallId: 2 }]);
  assert.ok(run.mock.logs.some((l) => l.level === 'info' && JSON.stringify(l.args).includes('ended from the button')));
});

test('a clock that is set back does not make the bypass longer: it ends', async () => {
  const run = await boot({ overrides: { bypass: { pin: PIN, minutes: 10 } } });
  await unlock(run);
  await advance(run, MINUTE);
  await run.clock.set('2026-10-21T07:00:00');
  await advance(run, 10000);
  await calls(run, [outgoing('1', 'x@evil.example')]);
  assert.deepEqual(disconnects(run.mock), [{ CallId: 1 }]);
  assert.equal(labels(run.mock).at(-1), 'Allow call (PIN)');
});

test('the time is counted in ticks: a clock that jumps forward ends the bypass at once, not later', async () => {
  const run = await boot({ overrides: { bypass: { pin: PIN, minutes: 5 } } });
  await unlock(run);
  await run.clock.set('2026-10-21T09:00:00');
  await calls(run, [outgoing('1', 'x@evil.example')]);
  assert.deepEqual(disconnects(run.mock), [{ CallId: 1 }]);
});

test('a label that could not be set is not counted as shown: it is tried again', async () => {
  const run = await boot({ overrides: { bypass: { pin: PIN, minutes: 5 } } });
  run.mock.failCommand('userinterface extensions panel update', new Error('no'), { times: 1 });
  const before = labels(run.mock).length;
  await unlock(run);
  assert.equal(labels(run.mock).length, before, 'the first update failed (nothing recorded)');
  await advance(run, 20000);
  assert.ok(labels(run.mock).some((name) => name.startsWith('Calls allowed')), 'tried again');
});

test('standby ends the bypass', async () => {
  const run = await boot({ overrides: WITH_BYPASS });
  await unlock(run);
  run.mock.setStatus('Standby State', 'Standby');
  await advance(run, 100);
  assert.equal(labels(run.mock).at(-1), 'Allow call (PIN)');
  await calls(run, [outgoing('1', 'x@evil.example')]);
  assert.deepEqual(disconnects(run.mock), [{ CallId: 1 }]);
});

test('a wrong PIN does not allow anything; too many wrong PINs lock the gate, also after a restart', async () => {
  const run = await boot({ overrides: WITH_BYPASS });
  await tap(run);
  for (let i = 0; i < 5; i++) {
    await enterPin(run, '0000');
  }
  assert.equal(alerts(run.mock).at(-1).Title, 'Too many wrong PIN entries');
  await calls(run, [outgoing('1', 'x@evil.example')]);
  assert.deepEqual(disconnects(run.mock), [{ CallId: 1 }]);
  await tap(run);
  assert.equal(prompts(run.mock).length, 1 + 4, 'no new prompt while locked (4 retries after the first)');
  assert.equal(alerts(run.mock).at(-1).Title, 'Too many wrong PIN entries');
  //the right PIN is refused while locked
  await enterPin(run);
  await calls(run, [outgoing('2', 'x@evil.example')]);
  assert.equal(disconnects(run.mock).length, 2);

  const again = await restart(run);
  await tap(again);
  assert.equal(alerts(again.mock).at(-1).Title, 'Too many wrong PIN entries');
  await calls(again, [outgoing('3', 'x@evil.example')]);
  //call 2 is still listed after the restart and is checked at the start
  assert.deepEqual(disconnects(again.mock), [{ CallId: 2 }, { CallId: 3 }]);
});

test('a button of an earlier configuration is removed when there is no PIN any more', async () => {
  const run = await boot({ overrides: WITH_BYPASS });
  assert.ok(run.mock.panelXml.has(PANEL));
  const next = await restart(run, { file: undefined });
  assert.equal(next.mock.commandsOf('userinterface extensions panel remove').length, 1);
});

test('bypass.minutes outside 1 to 60 falls back to 10 with a warning', async () => {
  const run = await boot({ overrides: { bypass: { pin: PIN, minutes: 90 } } });
  await unlock(run);
  assert.equal(labels(run.mock).at(-1), 'Calls allowed: 10 min');
  assert.equal(run.mock.logs.filter((l) => l.level === 'warn' && JSON.stringify(l.args).includes('bypass.minutes')).length, 1);
});

test('a PIN input that another prompt replaced is shown again with the next tap', async () => {
  const run = await boot({ overrides: WITH_BYPASS });
  await tap(run);
  await tap(run);
  assert.equal(prompts(run.mock).length, 1, 'a double tap asks once');
  await advance(run, 5000);
  await tap(run);
  assert.equal(prompts(run.mock).length, 2);
  await enterPin(run);
  await calls(run, [outgoing('1', 'x@evil.example')]);
  assert.deepEqual(disconnects(run.mock), [], 'one entry of the PIN is enough');
});
