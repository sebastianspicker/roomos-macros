import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  boot, restart, cleanupAll, spin, toggle, click, writes, shown, entryOf, storageWith, xmlOf, hasWidget, rowNames, warnings, widget, advance,
  W, P, adminLook, userApply, userSave
} from './helpers.js';

afterEach(cleanupAll);

const BRIGHT = { name: { en: 'Bright', de: 'Hell' }, values: { Brightness: 24, Gamma: 'Auto', Backlight: 'On' } };

test('a look of the administrator gets a button and writes its values (Manual for a level, Auto for Auto)', async () => {
  const run = await boot({ overrides: { looks: [BRIGHT] }, config: { [P.gammaMode]: 'Manual' } });
  assert.ok(hasWidget(run.mock, adminLook(1)));
  assert.ok(rowNames(run.mock).includes('Bright'));
  await click(run, adminLook(1));
  assert.deepEqual(writes(run.mock), [[P.brightnessMode, 'Manual'], [P.brightness, 24], [P.gammaMode, 'Auto'], [P.backlight, 'On']]);
  assert.equal(shown(run.mock, W.brightness), '24');
  assert.equal(shown(run.mock, W.status), 'Bright applied');
  assert.deepEqual(warnings(run.mock), []);
});

test('the name of a look follows the language', async () => {
  const { mock } = await boot({ overrides: { looks: [BRIGHT, { name: 'Plain', values: { Gamma: 3 } }] }, config: { 'UserInterface Language': 'German' } });
  assert.ok(rowNames(mock).includes('Hell'));
  assert.ok(rowNames(mock).includes('Plain'));
  assert.match(xmlOf(mock), /<Name>Anwenden<\/Name>/);
});

test('looks: unknown keys and values that do not fit are skipped with a warning, nothing is clamped', async () => {
  const looks = [
    { name: 'Mixed', values: { Brightness: 99, Gamma: 'High', Whitebalance: 5, Backlight: 'Yes', ColorSaturation: 10, Sharpness: 3 } },
    { values: { Gamma: 1 } },
    'no look'
  ];
  const run = await boot({ overrides: { looks } });
  assert.deepEqual(warnings(run.mock), [
    'looks[0]: Sharpness is not a setting of Image_Tuning, it is ignored',
    "looks[0]: Brightness must be a whole number from 1 to 31 or 'Auto', it is skipped",
    "looks[0]: Gamma must be a whole number from 0 to 7 or 'Auto', it is skipped",
    "looks[0]: Backlight must be 'On' or 'Off', it is skipped",
    'looks[0]: ColorSaturation camera 1 does not have this setting, it is skipped',
    'looks[1]: a look needs a name (a text or { en, de }) and values (an object), it is skipped',
    'looks[2]: a look needs a name (a text or { en, de }) and values (an object), it is skipped'
  ]);
  assert.ok(hasWidget(run.mock, adminLook(1)));
  assert.equal(hasWidget(run.mock, adminLook(2)), false);
  await click(run, adminLook(1));
  assert.deepEqual(writes(run.mock), [[P.whitebalanceMode, 'Manual'], [P.whitebalance, 5]]);
});

test('looks: at most 6, with a warning', async () => {
  const looks = Array.from({ length: 8 }, (_, i) => ({ name: `L${i}`, values: { Gamma: i % 8 } }));
  const { mock } = await boot({ overrides: { looks } });
  assert.ok(hasWidget(mock, adminLook(6)));
  assert.equal(hasWidget(mock, adminLook(7)), false);
  assert.deepEqual(warnings(mock), ['looks has 8 entries, only the first 6 are used']);
});

test('user looks: save keeps the values of the camera, apply writes them back, an empty slot says so', async () => {
  const run = await boot({ config: { [P.brightnessMode]: 'Manual', [P.brightness]: 12 } });
  await click(run, userSave(1));
  assert.deepEqual(entryOf(run.mock)['looks.u1'], { Brightness: 12, Whitebalance: 'Auto', Gamma: 'Auto', Backlight: 'Off' });
  assert.equal(shown(run.mock, W.status), 'Memory 1 saved');
  await spin(run, W.brightness);
  await toggle(run, W.gammaAuto, false);
  await toggle(run, W.backlight, true);
  const from = run.mock.configLog.length;
  await click(run, userApply(1));
  assert.deepEqual(writes(run.mock, from), [[P.brightness, 12], [P.gammaMode, 'Auto'], [P.backlight, 'Off']]);
  assert.equal(shown(run.mock, W.status), 'Memory 1 applied');
  await click(run, userApply(2));
  assert.equal(shown(run.mock, W.status), 'Memory 2 is empty');
  // a saved look survives a restart
  const second = await restart(run);
  await spin(second, W.brightness, 'decrement');
  await click(second, userApply(1));
  assert.deepEqual(writes(second.mock).at(-1), [P.brightness, 12]);
});

test('user looks: apply writes only the settings the camera has', async () => {
  const run = await boot({ profile: 'deskPro', macros: storageWith({ 'looks.u2': { ColorSaturation: 20, Brightness: 10, Gamma: 'Auto' } }) });
  await click(run, userApply(2));
  assert.deepEqual(writes(run.mock), [[P.saturation, 20]]);
  assert.deepEqual(warnings(run.mock), []);
});

test('user looks: the number of slots follows userLooks, 0 leaves the rows out', async () => {
  const none = await boot({ overrides: { userLooks: 0 } });
  assert.equal(hasWidget(none.mock, userApply(1)), false);
  const six = await boot({ overrides: { userLooks: 6 } });
  assert.ok(hasWidget(six.mock, userSave(6)));
  assert.equal(hasWidget(six.mock, userSave(7)), false);
});

test('user looks: a look that cannot be stored says so', async () => {
  const run = await boot();
  run.mock.failCommand('macros macro save', new Error('full'));
  await click(run, userSave(3));
  assert.equal(shown(run.mock, W.status), 'Memory 3 could not be saved');
});

test('user looks: a camera switch while the values are read still saves the camera of the tap', async () => {
  const run = await boot({ profile: 'codecProDualPtz', config: { 'Cameras Camera 2 Brightness DefaultLevel': 9, 'Cameras Camera 2 Brightness Mode': 'Manual' } });
  widget(run.mock, userSave(1), 'clicked', '');
  widget(run.mock, W.camera, 'released', '2');
  await advance(run, 100);
  assert.equal(entryOf(run.mock)['looks.u1'].Brightness, 'Auto', 'the values of camera 1');
  assert.equal(shown(run.mock, W.camera), '2');
  assert.equal(shown(run.mock, W.brightness), '9');
});

test('a look without any setting of the selected camera says so instead of applied', async () => {
  const run = await boot({
    profile: 'deskPro',
    overrides: { looks: [{ name: 'Warm', values: { Whitebalance: 5 } }] },
    macros: storageWith({ 'looks.u1': { Gamma: 'Auto' } })
  });
  assert.deepEqual(warnings(run.mock), ['looks[0]: Whitebalance camera 1 does not have this setting, it is skipped']);
  await click(run, adminLook(1));
  assert.equal(shown(run.mock, W.status), 'Not available for this camera');
  await click(run, userApply(2));
  assert.equal(shown(run.mock, W.status), 'Memory 2 is empty');
  await click(run, userApply(1));
  assert.equal(shown(run.mock, W.status), 'Not available for this camera');
  assert.deepEqual(writes(run.mock), []);
});
