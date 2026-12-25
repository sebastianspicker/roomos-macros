import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { boot, restart, advance, cleanupAll, spin, toggle, click, writes, commands, shown, entryOf, storageWith, hasWidget, rowsOf, warnings, id, adminLook, userApply, userSave, W } from './helpers.js';

afterEach(cleanupAll);

const LOOK = {
  name: { en: 'Lecture', de: 'Vortrag' },
  values: { DefaultVolume: 60, 'MicLevel.2': 18, NoiseRemoval: 'On', Bogus: 1, 'MicLevel.1': 5, RingVolume: 'loud', 'MicLevel.3': 30 }
};

test('a look of the administrator writes what fits and warns about the rest when it is applied', async () => {
  const run = await boot({ overrides: { looks: [LOOK] } });
  assert.deepEqual(rowsOf(run.mock, 'looks'), ['Lecture', 'Memory 1', 'Memory 2', 'Memory 3', 'Original values']);
  assert.deepEqual(warnings(run.mock), []);
  await click(run, adminLook(1));
  assert.deepEqual(writes(run.mock), [['Audio DefaultVolume', 60], ['Audio Input Microphone 2 Level', 18]]);
  assert.equal(commands(run.mock, 'audio microphones noiseremoval activate').length, 1);
  assert.deepEqual(warnings(run.mock), [
    'looks[0]: Bogus is not a setting of this device, it is skipped',
    'looks[0]: MicLevel.1 is not a setting of this device, it is skipped',
    "looks[0]: RingVolume must be a whole number from 0 to 100, it is skipped",
    'looks[0]: MicLevel.3 must be a whole number from 0 to 24, it is skipped'
  ]);
  assert.equal(shown(run.mock, W.status), 'Lecture applied');
  // applied again: nothing differs, nothing is written
  await click(run, adminLook(1));
  assert.equal(writes(run.mock).length, 2);
});

test('looks: a look without a name or values is skipped, more than 6 are cut, the name follows the language', async () => {
  const looks = [{ values: { DefaultVolume: 10 } }, { name: 'x' }, ...Array.from({ length: 7 }, (_, i) => ({ name: `L${i}`, values: { DefaultVolume: i } }))];
  const run = await boot({ overrides: { looks }, config: { 'UserInterface Language': 'German' } });
  assert.deepEqual(warnings(run.mock), [
    'looks has 9 entries, only the first 6 are used',
    'looks[0]: a look needs a name (a text or { en, de }) and values (an object), it is skipped',
    'looks[1]: a look needs a name (a text or { en, de }) and values (an object), it is skipped'
  ]);
  assert.deepEqual(rowsOf(run.mock, 'looks').slice(0, 5), ['L0', 'L1', 'L2', 'L3', 'Speicher 1']);
  cleanupAll();
  const de = await boot({ overrides: { looks: [LOOK] }, config: { 'UserInterface Language': 'German' } });
  assert.equal(rowsOf(de.mock, 'looks')[0], 'Vortrag');
});

test('a look with no setting of this device says so', async () => {
  const run = await boot({ overrides: { looks: [{ name: 'Codec', values: { 'MicLevel.7': 40 } }] } });
  await click(run, adminLook(1));
  assert.equal(shown(run.mock, W.status), 'Not available on this device');
  assert.deepEqual(writes(run.mock), []);
});

test('user looks: save keeps the values, apply writes them back, an empty slot says so, the values survive a restart', async () => {
  const first = await boot();
  await spin(first, 'DefaultVolume');
  await toggle(first, id('MicDereverberation.2'), true);
  await click(first, userSave(1));
  assert.equal(shown(first.mock, W.status), 'Memory 1 saved');
  const saved = entryOf(first.mock)['looks.u1'];
  assert.equal(saved.DefaultVolume, 55);
  assert.equal(saved['MicDereverberation.2'], 'On');
  assert.equal(saved.NoiseRemoval, 'Off');
  assert.equal(saved.MusicMode, undefined);
  await click(first, userApply(2));
  assert.equal(shown(first.mock, W.status), 'Memory 2 is empty');
  const second = await restart(first);
  await click(second, W.reset);
  const from = second.mock.configLog.length;
  await click(second, userApply(1));
  assert.deepEqual(writes(second.mock, from), [['Audio DefaultVolume', 55], ['Audio Input Microphone 2 EchoControl Dereverberation', 'On']]);
  assert.equal(shown(second.mock, W.status), 'Memory 1 applied');
});

test('user looks: a saved look from another device writes only what this one has; userLooks 0 leaves the rows out', async () => {
  const run = await boot({ macros: storageWith({ 'looks.u2': { 'MicLevel.7': 40, DefaultVolume: 20 } }) });
  await click(run, userApply(2));
  assert.deepEqual(writes(run.mock), [['Audio DefaultVolume', 20]]);
  assert.deepEqual(warnings(run.mock), []);
  cleanupAll();
  const none = await boot({ overrides: { userLooks: 0 } });
  assert.equal(hasWidget(none.mock, userApply(1)), false);
  assert.deepEqual(rowsOf(none.mock, 'looks'), ['Original values']);
});

test('a look does not touch noise removal while its mode is Disabled, and saves no value for it', async () => {
  const run = await boot({ overrides: { looks: [LOOK] }, config: { 'Audio Microphones NoiseRemoval Mode': 'Disabled' } });
  await click(run, adminLook(1));
  assert.equal(commands(run.mock, 'audio microphones noiseremoval activate').length, 0);
  assert.deepEqual(writes(run.mock)[0], ['Audio DefaultVolume', 60]);
  await click(run, userSave(1));
  await advance(run, 1000);
  assert.equal('NoiseRemoval' in entryOf(run.mock)['looks.u1'], false);
});
