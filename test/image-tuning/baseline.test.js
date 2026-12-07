import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { boot, restart, bootWithPrelude, cleanupAll, spin, toggle, click, writes, shown, entryOf, storageWith, errors, advance, W, P, STORAGE_NAME } from './helpers.js';

afterEach(cleanupAll);

const ROOM55_BASELINE = {
  1: {
    [P.brightnessMode]: 'Auto', [P.brightness]: 1,
    [P.whitebalanceMode]: 'Auto', [P.whitebalance]: 1,
    [P.gammaMode]: 'Auto', [P.gamma]: 0,
    [P.backlight]: 'Off'
  }
};

test('the baseline is captured at the first start and never overwritten by a later start', async () => {
  const first = await boot();
  assert.deepEqual(entryOf(first.mock).baseline, ROOM55_BASELINE);
  await spin(first, W.brightness);
  await toggle(first, W.backlight, true);
  first.mock.setConfig(P.gamma, 5);
  const second = await restart(first);
  assert.deepEqual(entryOf(second.mock).baseline, ROOM55_BASELINE);
  assert.equal(second.mock.commandsOf('macros macro save').filter((c) => c.args.Name === STORAGE_NAME).length, 0, 'nothing is stored at the second start');
});

test('a value that cannot be read at the start is not captured, the next start takes it', async () => {
  const first = await bootWithPrelude(`globalThis.__xapi.failConfigGet('${P.gamma}');`);
  assert.equal(Object.hasOwn(entryOf(first.mock).baseline[1], P.gamma), false);
  assert.equal(entryOf(first.mock).baseline[1][P.gammaMode], 'Auto');
  first.mock.setConfig(P.brightness, 12);
  const second = await restart(first, { file: undefined });
  assert.equal(entryOf(second.mock).baseline[1][P.gamma], 0);
  assert.equal(entryOf(second.mock).baseline[1][P.brightness], 1, 'a value that is kept already stays');
});

test('reset: a Manual baseline writes Mode Manual first, then the Level', async () => {
  const run = await boot({ config: { [P.brightnessMode]: 'Manual', [P.brightness]: 10 } });
  await toggle(run, W.brightnessAuto, true);
  run.mock.setConfig(P.brightness, 20);
  const from = run.mock.configLog.length;
  await click(run, W.reset);
  assert.deepEqual(writes(run.mock, from), [[P.brightnessMode, 'Manual'], [P.brightness, 10]]);
  assert.equal(shown(run.mock, W.brightness), '10');
  assert.equal(shown(run.mock, W.brightnessAuto), 'off');
  assert.equal(shown(run.mock, W.status), 'Reset done');
});

test('reset: an Auto baseline writes the Level first, then Mode Auto; values that equal the baseline are not written', async () => {
  const run = await boot();
  await spin(run, W.brightness);
  await spin(run, W.brightness);
  await toggle(run, W.backlight, true);
  const from = run.mock.configLog.length;
  await click(run, W.reset);
  assert.deepEqual(writes(run.mock, from), [[P.brightness, 1], [P.brightnessMode, 'Auto'], [P.backlight, 'Off']]);
  assert.equal(shown(run.mock, W.brightnessAuto), 'on');
});

test('resetOnStandby: going into standby resets what differs from the baseline, and writes nothing when nothing differs', async () => {
  const run = await boot();
  run.mock.setStatus('Standby State', 'Standby');
  await advance(run, 100);
  assert.deepEqual(writes(run.mock), [], 'nothing differs');
  run.mock.setStatus('Standby State', 'Off');
  await advance(run, 100);
  await spin(run, W.gamma);
  run.mock.setConfig(P.whitebalance, 9);
  const from = run.mock.configLog.length;
  run.mock.setStatus('Standby State', 'Standby');
  await advance(run, 100);
  assert.deepEqual(writes(run.mock, from), [[P.whitebalance, 1], [P.gamma, 0], [P.gammaMode, 'Auto']]);
  assert.equal(shown(run.mock, W.gamma), '0');
});

test('resetOnStandby: false leaves the values in standby', async () => {
  const run = await boot({ overrides: { resetOnStandby: false } });
  await spin(run, W.gamma);
  const from = run.mock.configLog.length;
  run.mock.setStatus('Standby State', 'Standby');
  await advance(run, 100);
  assert.deepEqual(writes(run.mock, from), []);
});

test('a baseline that cannot be stored is logged and still used by the reset of this run', async () => {
  const run = await bootWithPrelude("globalThis.__xapi.failCommand('macros macro save', new Error('full'), { match: (args, body) => String(body).includes('\"baseline\"') });");
  assert.ok(errors(run.mock).some((line) => /The baseline could not be stored/.test(line)));
  assert.equal(entryOf(run.mock).baseline, undefined);
  await spin(run, W.gamma);
  const from = run.mock.configLog.length;
  await click(run, W.reset);
  assert.deepEqual(writes(run.mock, from), [[P.gamma, 0], [P.gammaMode, 'Auto']]);
});

test('a memory of black and white without a baseline: the remembered saturation becomes the baseline, not the minimum', async () => {
  const run = await boot({ profile: 'deskPro', config: { [P.saturation]: -20 }, macros: storageWith({ 'bw.1': 6 }) });
  assert.equal(entryOf(run.mock).baseline[1][P.saturation], 6);
  await click(run, W.reset);
  assert.deepEqual(writes(run.mock), [[P.saturation, 6]]);
});

const READ_FAILS = "globalThis.__xapi.failCommand('macros macro get', new Error('timeout'), { times: 1, match: (args) => Boolean(args && args.Content) });";

test('a baseline that could not be read at the start is read again at the first reset, which then restores it', async () => {
  const run = await bootWithPrelude(READ_FAILS, { macros: storageWith({ baseline: ROOM55_BASELINE }) });
  assert.equal(errors(run.mock).length, 1);
  run.mock.setConfig(P.gamma, 5);
  const from = run.mock.configLog.length;
  await click(run, W.reset);
  assert.deepEqual(writes(run.mock, from), [[P.gamma, 0]]);
  assert.equal(shown(run.mock, W.status), 'Reset done');
});

test('a baseline that cannot be read at the reset either: nothing is written, the status says so, standby skips', async () => {
  const run = await bootWithPrelude(READ_FAILS, { macros: storageWith({ baseline: ROOM55_BASELINE }) });
  run.mock.failCommand('macros macro get', new Error('timeout'), { match: (args) => Boolean(args && args.Content) });
  run.mock.setConfig(P.gamma, 5);
  const from = run.mock.configLog.length;
  await click(run, W.reset);
  assert.deepEqual(writes(run.mock, from), []);
  assert.equal(shown(run.mock, W.status), 'Reset failed, the saved values cannot be read');
  run.mock.setStatus('Standby State', 'Standby');
  await advance(run, 100);
  assert.deepEqual(writes(run.mock, from), []);
});
