import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { boot, cleanupAll, toggle, writes, commands, shown, rowsOf, hasWidget, advance, warnings, id, W } from './helpers.js';
import { assertContract } from '../support/contract.js';

afterEach(cleanupAll);

const MODE = 'Audio Microphones NoiseRemoval Mode';

test('noise removal is switched with the commands Activate / Deactivate and shown from its status', async () => {
  const run = await boot();
  await toggle(run, id('NoiseRemoval'), true);
  assert.equal(commands(run.mock, 'audio microphones noiseremoval activate').length, 1);
  assert.equal(run.mock.getStatus('Audio Microphones NoiseRemoval'), 'On');
  assert.equal(shown(run.mock, id('NoiseRemoval')), 'on');
  await toggle(run, id('NoiseRemoval'), false);
  assert.equal(commands(run.mock, 'audio microphones noiseremoval deactivate').length, 1);
  assert.deepEqual(writes(run.mock), [], 'no configuration is written');
  run.mock.setStatus('Audio Microphones NoiseRemoval', 'On');
  await advance(run);
  assert.equal(shown(run.mock, id('NoiseRemoval')), 'off', 'a change elsewhere is shown at the next read, not at once');
});

test('noise removal is hidden while its mode is Disabled and comes back when the mode changes', async () => {
  const run = await boot({ config: { [MODE]: 'Disabled' } });
  assert.equal(rowsOf(run.mock, 'mics').includes('Noise removal'), false);
  assert.equal(hasWidget(run.mock, id('NoiseRemoval')), false);
  run.mock.setConfig(MODE, 'Enabled');
  await advance(run, 100);
  assert.ok(rowsOf(run.mock, 'mics').includes('Noise removal'));
  assert.equal(shown(run.mock, id('NoiseRemoval')), 'off');
  assertContract(run.mock, { prefix: 'prjAUD_' });
});

test('noise removal needs its status and its documented command', async () => {
  const run = await boot({ docs: { 'Command Audio Microphones NoiseRemoval Activate': undefined } });
  assert.equal(rowsOf(run.mock, 'mics').includes('Noise removal'), false);
  assert.deepEqual(warnings(run.mock), []);
});

test('music mode outside a call writes nothing and says why, in a call it starts and ends with the call', async () => {
  const run = await boot();
  await toggle(run, W.music, true);
  assert.equal(commands(run.mock, 'audio microphones musicmode start').length, 0);
  assert.equal(shown(run.mock, W.status), 'Only during a call');
  assert.equal(shown(run.mock, W.music), 'off');
  run.mock.setStatus('SystemUnit State NumberOfActiveCalls', '1');
  await toggle(run, W.music, true);
  assert.equal(commands(run.mock, 'audio microphones musicmode start').length, 1);
  assert.equal(shown(run.mock, W.music), 'on');
  // the call ends: the device switches music mode off
  run.mock.setStatus('Audio Microphones MusicMode', 'Off');
  run.mock.setStatus('SystemUnit State NumberOfActiveCalls', '0');
  await advance(run, 100);
  assert.equal(shown(run.mock, W.music), 'off');
});

test('music mode is not part of a reset or a look', async () => {
  const run = await boot();
  run.mock.setStatus('SystemUnit State NumberOfActiveCalls', '1');
  await toggle(run, W.music, true);
  run.mock.setStatus('Standby State', 'Standby');
  await advance(run, 100);
  assert.equal(commands(run.mock, 'audio microphones musicmode stop').length, 0);
});

test('music mode is offered only where its status exists', async () => {
  const run = await boot({ status: { 'Audio Microphones MusicMode': undefined }, docs: { 'Status Audio Microphones MusicMode': undefined } });
  assert.equal(hasWidget(run.mock, W.music), false);
  assert.deepEqual(warnings(run.mock), []);
});
