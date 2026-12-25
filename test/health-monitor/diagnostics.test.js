import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { boot, advance, cleanupAll, set, delivered, titles, warnings, infoLines, DIAGNOSTICS, PERIPHERALS, warning, MINUTE, HOUR, TARGETS, PREFIX, STORAGE, NAME } from './helpers.js';
import { assertContract } from '../support/contract.js';

afterEach(cleanupAll);

const state = (mock) => mock.getStore(STORAGE)[NAME].state;
const touch = (n, status = 'Connected') => ({ ID: `touch-${n}`, Type: 'TouchPanel', Name: `Panel ${n}`, Status: status });

test('a new warning is alerted once, with the level, the description and the check', async () => {
  const run = await boot();
  assert.deepEqual(delivered(run.mock), [], 'a quiet device sends nothing');
  set(run, DIAGNOSTICS, [warning('The camera is not connected')]);
  await advance(run, 5000);
  assert.equal(delivered(run.mock).length, 1);
  const [body] = delivered(run.mock);
  assert.equal(body.title, 'Diagnostics Warning: The camera is not connected');
  assert.equal(body.text, 'The camera is not connected (type: Test)');
  assert.equal(body.severity, 'warning');
  assert.equal(body.fields.Check, 'diagnostics');
  assert.equal(body.fields['Open issues'], 1);
  assert.ok(body.fields.Since);
  assert.equal(body.device.name, 'Room 55');
  //it stays: not alerted again, not after an hour either
  await advance(run, 3 * 60 * MINUTE);
  assert.equal(delivered(run.mock).length, 1);
  assertContract(run.mock, { prefix: PREFIX });
});

test('an error is sent with the severity error; Info is below the default level and ignored', async () => {
  const run = await boot();
  set(run, DIAGNOSTICS, [{ Level: 'Info', Type: 'A', Description: 'just so you know' }, { Level: 'Error', Type: 'B', Description: 'No DHCP answer' }]);
  await advance(run, 5000);
  assert.deepEqual(titles(run.mock), ['Diagnostics Error: No DHCP answer']);
  assert.equal(delivered(run.mock)[0].severity, 'error');
});

test('minLevel sets the lowest level that is alerted', async () => {
  const run = await boot({ overrides: { ...TARGETS, diagnostics: { minLevel: 'Error' } } });
  set(run, DIAGNOSTICS, [warning('only a warning'), { Level: 'Critical', Type: 'D', Description: 'Disk full' }]);
  await advance(run, 5000);
  assert.deepEqual(titles(run.mock), ['Diagnostics Critical: Disk full']);
  cleanupAll();
  const info = await boot({ overrides: { ...TARGETS, diagnostics: { minLevel: 'Info' } } });
  set(info, DIAGNOSTICS, [{ Level: 'Info', Type: 'A', Description: 'hello' }]);
  await advance(info, 5000);
  assert.deepEqual(titles(info.mock), ['Diagnostics Info: hello']);
});

test('a message that is gone is alerted as resolved, once', async () => {
  const run = await boot();
  set(run, DIAGNOSTICS, [warning('Microphone muted by the system')]);
  await advance(run, 5000);
  set(run, DIAGNOSTICS, []);
  await advance(run, 5000);
  assert.deepEqual(titles(run.mock), ['Diagnostics Warning: Microphone muted by the system', 'Diagnostics resolved: Microphone muted by the system']);
  assert.equal(delivered(run.mock)[1].severity, 'info');
  assert.equal(delivered(run.mock)[1].fields['Open issues'], 0);
  set(run, DIAGNOSTICS, []);
  await advance(run, HOUR);
  assert.equal(delivered(run.mock).length, 2);
});

test('notifyResolved: false sends no alert when the message is gone', async () => {
  const run = await boot({ overrides: { ...TARGETS, diagnostics: { notifyResolved: false } } });
  set(run, DIAGNOSTICS, [warning('x')]);
  await advance(run, 5000);
  set(run, DIAGNOSTICS, []);
  await advance(run, 5000);
  assert.equal(delivered(run.mock).length, 1);
});

test('two messages are two alerts; a message that stays while the other goes is not alerted again', async () => {
  const run = await boot();
  set(run, DIAGNOSTICS, [warning('one'), warning('two')]);
  await advance(run, 5000);
  assert.equal(delivered(run.mock).length, 2);
  set(run, DIAGNOSTICS, [warning('two')]);
  await advance(run, 5000);
  assert.deepEqual(titles(run.mock).slice(2), ['Diagnostics resolved: one']);
});

test('the same message twice in the list is one alert; a ghost entry of a removed message is not a problem', async () => {
  const run = await boot();
  set(run, DIAGNOSTICS, [warning('same'), warning('same'), warning('gone', { ghost: true })]);
  await advance(run, 5000);
  assert.deepEqual(titles(run.mock), ['Diagnostics Warning: same']);
});

test('a single message that is not a list works as well', async () => {
  const run = await boot();
  set(run, DIAGNOSTICS, warning('alone'));
  await advance(run, 5000);
  assert.deepEqual(titles(run.mock), ['Diagnostics Warning: alone']);
});

test('the same message is not alerted again within the cooldown, after it only if it is still there', async () => {
  const run = await boot();
  set(run, DIAGNOSTICS, [warning('flapping')]);
  await advance(run, 5000);
  set(run, DIAGNOSTICS, []);
  await advance(run, 5 * MINUTE);
  set(run, DIAGNOSTICS, [warning('flapping')]);
  await advance(run, 30 * MINUTE);
  assert.deepEqual(titles(run.mock), ['Diagnostics Warning: flapping', 'Diagnostics resolved: flapping'], 'the second appearance is held back');
  //the cooldown of 60 minutes after the first alert is over
  await advance(run, 30 * MINUTE);
  assert.equal(titles(run.mock).at(-1), 'Diagnostics Warning: flapping');
  assert.equal(delivered(run.mock).length, 3);
  //it left again before the cooldown was over: no alert at all, and no "resolved" for something that was never alerted
  set(run, DIAGNOSTICS, []);
  await advance(run, 5 * MINUTE);
  set(run, DIAGNOSTICS, [warning('flapping')]);
  await advance(run, 5 * MINUTE);
  set(run, DIAGNOSTICS, []);
  await advance(run, 2 * HOUR);
  assert.equal(delivered(run.mock).length, 4, 'only the resolved message of the third alert');
});

test('cooldownMinutes sets the pause', async () => {
  const run = await boot({ overrides: { ...TARGETS, cooldownMinutes: 10 } });
  set(run, DIAGNOSTICS, [warning('flapping')]);
  await advance(run, 5000);
  set(run, DIAGNOSTICS, []);
  await advance(run, MINUTE);
  set(run, DIAGNOSTICS, [warning('flapping')]);
  await advance(run, 5 * MINUTE);
  assert.equal(delivered(run.mock).length, 2);
  await advance(run, 5 * MINUTE);
  assert.equal(delivered(run.mock).length, 3);
});

test('the check can be switched off', async () => {
  const run = await boot({ overrides: { ...TARGETS, diagnostics: { enabled: false } } });
  set(run, DIAGNOSTICS, [warning('x')]);
  await advance(run, 5000);
  assert.deepEqual(delivered(run.mock), []);
});

test('a device without the status gets one info line and the other checks still run', async () => {
  const run = await boot({ status: { [DIAGNOSTICS]: undefined } });
  assert.equal(infoLines(run.mock).filter((line) => line.includes('Status Diagnostics Message does not exist')).length, 1);
  assert.deepEqual(warnings(run.mock), []);
  assert.ok(infoLines(run.mock).some((line) => line.includes('Health_Monitor is watching: peripherals')));
  assertContract(run.mock, { prefix: PREFIX });
});

test('a message that comes up while the status cannot be read is found when it can be read again', async () => {
  const run = await boot();
  run.mock.failStatus(DIAGNOSTICS);
  set(run, DIAGNOSTICS, [warning('hidden')]);
  await advance(run, 5000);
  assert.deepEqual(delivered(run.mock), []);
  run.mock.clearFailures();
  set(run, DIAGNOSTICS, [warning('hidden'), warning('visible')]);
  await advance(run, 5000);
  assert.equal(delivered(run.mock).length, 2);
});

test('a list that became empty ("No match on address expression") closes the open issues', async () => {
  const run = await boot({ emptyListRejects: true, docs: { 'Status Diagnostics Message': {} }, status: { [DIAGNOSTICS]: [] } });
  set(run, DIAGNOSTICS, [warning('gone soon')]);
  await advance(run, 5000);
  assert.equal(Object.keys(state(run.mock).issues).length, 1);
  //the device answers an empty list with an error
  set(run, DIAGNOSTICS, []);
  await advance(run, 5000);
  assert.deepEqual(state(run.mock).issues, {});
  assert.deepEqual(warnings(run.mock), []);
});

test('the most severe messages come first when there are more than 20', async () => {
  const entries = [
    ...Array.from({ length: 22 }, (_, i) => warning(`minor ${i}`)),
    { Level: 'Critical', Type: 'Disk', Description: 'disk 1' }, { Level: 'Critical', Type: 'Disk', Description: 'disk 2' },
    { Level: 'Error', Type: 'Net', Description: 'net 1' }
  ];
  const run = await boot({ status: { [DIAGNOSTICS]: entries } });
  const alerted = titles(run.mock);
  assert.equal(alerted.length, 20);
  for (const wanted of ['Diagnostics Critical: disk 1', 'Diagnostics Critical: disk 2', 'Diagnostics Error: net 1']) assert.ok(alerted.includes(wanted), wanted);
});

test('two long descriptions with the same beginning are two issues; their keys are cut with a hash', async () => {
  const description = (end) => `${'d'.repeat(300)}${end}`;
  const run = await boot({ status: { [DIAGNOSTICS]: [warning(description('one')), warning(description('two'))] } });
  const keys = Object.keys(state(run.mock).issues);
  assert.equal(keys.length, 2);
  assert.ok(keys.every((key) => key.length <= 200));
  assert.notEqual(keys[0], keys[1]);
  assert.equal(delivered(run.mock).length, 2);
});

test('at 50 open issues a more severe one evicts the oldest of the least severe, and the limit is warned about once', async () => {
  const run = await boot({
    status: { [PERIPHERALS]: Array.from({ length: 40 }, (_, i) => touch(i)), [DIAGNOSTICS]: Array.from({ length: 19 }, (_, i) => warning(`w${i}`)) }
  });
  assert.equal(Object.keys(state(run.mock).issues).length, 19);
  set(run, PERIPHERALS, Array.from({ length: 40 }, (_, i) => touch(i, 'Disconnected')));
  await advance(run, 61000);
  assert.equal(Object.keys(state(run.mock).issues).length, 50, 'the limit');
  assert.equal(warnings(run.mock).filter((line) => line.includes('limit of 50 open issues')).length, 1);
  //more updates do not repeat the warning
  set(run, DIAGNOSTICS, [...Array.from({ length: 19 }, (_, i) => warning(`w${i}`)), warning('extra')]);
  await advance(run, 5000);
  assert.equal(warnings(run.mock).filter((line) => line.includes('limit of 50 open issues')).length, 1);
  assert.ok(!Object.keys(state(run.mock).issues).includes('diagnostics:Test|Warning|extra'), 'a warning is not more severe than what is there');
  //a critical message gets in
  set(run, DIAGNOSTICS, [...Array.from({ length: 19 }, (_, i) => warning(`w${i}`)), { Level: 'Critical', Type: 'Disk', Description: 'boom' }]);
  await advance(run, 5000);
  const keys = Object.keys(state(run.mock).issues);
  assert.equal(keys.length, 50);
  assert.ok(keys.includes('diagnostics:Disk|Critical|boom'));
  assert.equal(keys.filter((key) => key.startsWith('diagnostics:Test')).length, 19, 'the warnings that are still reported stay; a device was dropped');
  assert.ok(titles(run.mock).includes('Diagnostics Critical: boom'));
});

test('a lookup that fails at the start does not switch the checks off', async () => {
  const run = await boot({ prepare: (mock) => {
    const doc = mock.doc;
    mock.doc = (path) => (/Diagnostics Message|ConnectedDevice/.test(path) ? Promise.reject(new Error('timed out')) : doc(path));
    for (const path of [DIAGNOSTICS, PERIPHERALS]) mock.failStatus(path, new Error('timed out'), { times: 1 });
  } });
  set(run, DIAGNOSTICS, [warning('late')]);
  set(run, PERIPHERALS, [touch(1)]);
  await advance(run, 5000);
  set(run, PERIPHERALS, [touch(1, 'Disconnected')]);
  await advance(run, HOUR);
  assert.deepEqual(titles(run.mock).map((title) => title.split(':')[0]).sort(), ['Diagnostics Warning', 'TouchPanel not connected']);
});
