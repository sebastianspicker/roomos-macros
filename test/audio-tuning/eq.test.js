import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { boot, restart, cleanupAll, spin, click, advance, commands, shown, rowsOf, hasWidget, entryOf, writes, warnings, id, W } from './helpers.js';
import { assertContract } from '../support/contract.js';

afterEach(cleanupAll);

const EDITOR = { eqEditor: { equalizerId: 2, sections: [4, 5, 6] } };
const updates = (mock) => commands(mock, 'audio equalizer update');

test('the equalizer editor: three bands first on the equalizer page, each step sends Audio Equalizer Update with texts', async () => {
  const run = await boot({ profile: 'codecProDualPtz', overrides: { ...EDITOR, settings: ['MicEqualizerMode'] } });
  assert.deepEqual(rowsOf(run.mock, 'eq').slice(0, 4), ['Bass', 'Presence', 'Treble', 'Microphone 1: Equalizer']);
  assert.equal(shown(run.mock, id('EqBass')), '0 dB');
  await spin(run, 'EqBass');
  await spin(run, 'EqPresence', 'decrement');
  await spin(run, 'EqTreble');
  await spin(run, 'EqBass', 'decrement');
  assert.deepEqual(updates(run.mock), [
    { EqualizerId: 2, Section: 4, FilterType: 'lowshelf', Frequency: '120', Gain: '1', Q: '0.7', Enabled: 'True' },
    { EqualizerId: 2, Section: 5, FilterType: 'peaking', Frequency: '2500', Gain: '-1', Q: '1.0', Enabled: 'True' },
    { EqualizerId: 2, Section: 6, FilterType: 'highshelf', Frequency: '8000', Gain: '1', Q: '0.7', Enabled: 'True' },
    { EqualizerId: 2, Section: 4, FilterType: 'lowshelf', Frequency: '120', Gain: '0', Q: '0.7', Enabled: 'False' }
  ]);
  assert.deepEqual(writes(run.mock), [], 'no configuration is written');
  assert.equal(entryOf(run.mock)['eq.presence'], -1);
  assert.equal(shown(run.mock, id('EqPresence')), '-1 dB');
  assertContract(run.mock, { prefix: 'prjAUD_' });
});

test('the bands keep their values over a restart, their baseline is 0, a reset writes them back', async () => {
  const first = await boot({ profile: 'codecProDualPtz', overrides: { ...EDITOR, settings: ['DefaultVolume'] } });
  assert.equal(entryOf(first.mock).baseline.device['eq:bass'], 0);
  await spin(first, 'EqBass');
  await spin(first, 'EqBass');
  const second = await restart(first);
  assert.equal(shown(second.mock, id('EqBass')), '2 dB');
  assert.equal(entryOf(second.mock).baseline.device['eq:bass'], 0);
  await click(second, W.reset);
  assert.deepEqual(updates(second.mock).at(-1), { EqualizerId: 2, Section: 4, FilterType: 'lowshelf', Frequency: '120', Gain: '0', Q: '0.7', Enabled: 'False' });
  await advance(second, 1000);
  assert.equal(entryOf(second.mock)['eq.bass'], 0);
});

test('the bands step by 1 from -12 to 12', async () => {
  const run = await boot({ profile: 'codecProDualPtz', overrides: { ...EDITOR, settings: ['DefaultVolume'] }, macros: { Audio_Tuning_Storage: `var memory = ${JSON.stringify({ Audio_Tuning: { 'eq.treble': 12 } })}` } });
  assert.equal(shown(run.mock, id('EqTreble')), '12 dB');
  await spin(run, 'EqTreble');
  assert.deepEqual(updates(run.mock), []);
  await spin(run, 'EqTreble', 'decrement');
  assert.equal(updates(run.mock)[0].Gain, '11');
});

test('no editor when equalizerId is 0 or the device does not document Audio Equalizer Update', async () => {
  const off = await boot({ profile: 'codecProDualPtz' });
  assert.equal(hasWidget(off.mock, id('EqBass')), false);
  cleanupAll();
  const room = await boot({ overrides: EDITOR });
  assert.equal(hasWidget(room.mock, id('EqBass')), false);
  assert.equal(rowsOf(room.mock, 'eq'), undefined);
  assert.deepEqual(warnings(room.mock), []);
  cleanupAll();
  const missing = await boot({ profile: 'codecProDualPtz', overrides: EDITOR, docs: { 'Command Audio Equalizer Update': undefined } });
  assert.equal(hasWidget(missing.mock, id('EqBass')), false);
});
