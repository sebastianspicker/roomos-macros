import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { boot, restart, bootWithPrelude, cleanupAll, spin, toggle, click, writes, commands, shown, entryOf, storageWith, errors, advance, saves, hasWidget, id, userApply, W, PANEL, STORAGE_NAME } from './helpers.js';

afterEach(cleanupAll);

const VOLUME = 'Audio DefaultVolume';
const MIC2 = 'Audio Input Microphone 2 Level';

test('the baseline is captured at the first start (runtime noise removal included, music mode not) and never overwritten', async () => {
  const first = await boot();
  const baseline = entryOf(first.mock).baseline.device;
  assert.equal(baseline[VOLUME], 50);
  assert.equal(baseline[MIC2], 14);
  assert.equal(baseline['Audio Input Microphone 2 EchoControl NoiseReduction'], 'On');
  assert.equal(baseline['command:NoiseRemoval'], 'Off');
  assert.equal(Object.keys(baseline).some((path) => /MusicMode/.test(path)), false);
  assert.equal(Object.keys(baseline).length, 12);
  await spin(first, 'DefaultVolume');
  first.mock.setConfig(MIC2, 20);
  const second = await restart(first);
  assert.deepEqual(entryOf(second.mock).baseline.device, baseline);
  assert.equal(second.mock.commandsOf('macros macro save').filter((c) => c.args.Name === STORAGE_NAME).length, 0, 'nothing is stored at the second start');
});

test('reset writes only what differs from the baseline, also through the runtime commands', async () => {
  const run = await boot();
  await spin(run, 'DefaultVolume');
  await toggle(run, id('NoiseRemoval'), true);
  run.mock.setConfig(MIC2, 20);
  const from = run.mock.configLog.length;
  await click(run, W.reset);
  assert.deepEqual(writes(run.mock, from), [[VOLUME, 50], [MIC2, 14]]);
  assert.equal(commands(run.mock, 'audio microphones noiseremoval deactivate').length, 1);
  assert.equal(shown(run.mock, id('NoiseRemoval')), 'off');
  assert.equal(shown(run.mock, W.status), 'Reset done');
  const again = run.mock.configLog.length;
  await click(run, W.reset);
  assert.deepEqual(writes(run.mock, again), []);
});

test('resetOnStandby: standby resets what differs, nothing when nothing differs, and false turns it off', async () => {
  const run = await boot();
  await spin(run, 'RingVolume');
  const from = run.mock.configLog.length;
  run.mock.setStatus('Standby State', 'Standby');
  await advance(run, 100);
  assert.deepEqual(writes(run.mock, from), [['Audio SoundsAndAlerts RingVolume', 50]]);
  run.mock.setStatus('Standby State', 'Off');
  await advance(run, 100);
  run.mock.setStatus('Standby State', 'Standby');
  await advance(run, 100);
  assert.deepEqual(writes(run.mock, from), [['Audio SoundsAndAlerts RingVolume', 50]]);
  cleanupAll();
  const off = await boot({ overrides: { resetOnStandby: false } });
  await spin(off, 'RingVolume');
  off.mock.setStatus('Standby State', 'Standby');
  await advance(off, 100);
  assert.deepEqual(writes(off.mock), [['Audio SoundsAndAlerts RingVolume', 55]]);
});

test('without the storage: an error, no user looks, the baseline for this run only', async () => {
  const run = await bootWithPrelude("globalThis.__xapi.failCommand('macros macro save', new Error('no room'));");
  assert.equal(errors(run.mock).length, 1);
  assert.match(errors(run.mock)[0], /Audio_Tuning_Storage is not available/);
  assert.equal(saves(run.mock, PANEL).length, 1);
  assert.equal(hasWidget(run.mock, userApply(1)), false);
  await spin(run, 'DefaultVolume');
  await click(run, W.reset);
  assert.deepEqual(writes(run.mock), [[VOLUME, 55], [VOLUME, 50]]);
  assert.equal(errors(run.mock).length, 1);
});

const READ_FAILS = "globalThis.__xapi.failCommand('macros macro get', new Error('timeout'), { times: 1, match: (args) => Boolean(args && args.Content) });";

async function storedBaseline() {
  const first = await boot();
  const baseline = entryOf(first.mock).baseline;
  cleanupAll();
  return baseline;
}

test('a baseline that could not be read at the start is read again at the first reset, which then restores it', async () => {
  const run = await bootWithPrelude(READ_FAILS, { macros: storageWith({ baseline: await storedBaseline() }) });
  assert.equal(errors(run.mock).length, 1);
  run.mock.setConfig(VOLUME, 70);
  const from = run.mock.configLog.length;
  await click(run, W.reset);
  assert.deepEqual(writes(run.mock, from), [[VOLUME, 50]]);
  assert.equal(shown(run.mock, W.status), 'Reset done');
});

test('a baseline that cannot be read at the reset either: nothing is written, the status says so, standby skips', async () => {
  const run = await bootWithPrelude(READ_FAILS, { macros: storageWith({ baseline: await storedBaseline() }) });
  run.mock.failCommand('macros macro get', new Error('timeout'), { match: (args) => Boolean(args && args.Content) });
  run.mock.setConfig(VOLUME, 70);
  const from = run.mock.configLog.length;
  await click(run, W.reset);
  assert.deepEqual(writes(run.mock, from), []);
  assert.equal(shown(run.mock, W.status), 'Reset failed, the saved values cannot be read');
  run.mock.setStatus('Standby State', 'Standby');
  await advance(run, 100);
  assert.deepEqual(writes(run.mock, from), []);
});

test('while noise removal is Disabled its Off is no start value; the next start with it takes one', async () => {
  const MODE = 'Audio Microphones NoiseRemoval Mode';
  const first = await boot({ config: { [MODE]: 'Disabled' } });
  assert.equal(entryOf(first.mock).baseline.device['command:NoiseRemoval'], undefined);
  first.mock.setConfig(MODE, 'Manual');
  await advance(first, 100);
  await toggle(first, id('NoiseRemoval'), true);
  await click(first, W.reset);
  assert.equal(commands(first.mock, 'audio microphones noiseremoval deactivate').length, 0, 'a reset leaves it on');
  const second = await restart(first);
  assert.equal(entryOf(second.mock).baseline.device['command:NoiseRemoval'], 'On');
});
