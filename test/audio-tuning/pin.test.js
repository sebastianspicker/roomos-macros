import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  boot, restart, cleanupAll, hasWidget, press, enterPin, cancelPin, spin, writes, shown, rowsOf, warnings, inputs, entryOf, advance, id, adminLook, PIN_ID, PIN
} from './helpers.js';
import { alerts, setValues } from '../support/ui.js';
import { logDump as dump } from '../support/logs.js';

afterEach(cleanupAll);

const RISKY = ['DefaultVolume', 'MicLevel', 'MicMode', 'PhantomPower', 'UltrasoundMaxVolume'];
const MODE1 = 'Audio Input Microphone 1 Mode';
const prompts = (mock) => inputs(mock, { feedbackId: PIN_ID });

test('risky settings without a valid PIN are left out with a warning that never shows the PIN', async () => {
  const none = await boot({ overrides: { settings: RISKY } });
  assert.deepEqual(rowsOf(none.mock, 'mics'), ['Microphone 2: Level', 'Microphone 3: Level']);
  assert.deepEqual(warnings(none.mock), [
    'settings: MicMode is a risky setting and needs pin (4 to 8 digits as text), it is left out',
    'settings: PhantomPower is a risky setting and needs pin (4 to 8 digits as text), it is left out',
    'settings: UltrasoundMaxVolume is a risky setting and needs pin (4 to 8 digits as text), it is left out'
  ]);
  cleanupAll();
  const bad = await boot({ overrides: { settings: RISKY, pin: '12ab9' } });
  assert.equal(warnings(bad.mock)[0], 'pin must be 4 to 8 digits as text, the risky settings are left out');
  assert.equal(dump(bad.mock).includes('12ab9'), false);
});

test('with a PIN the risky rows say so; a press asks, the right PIN applies the step or the toggle', async () => {
  const run = await boot({ overrides: { settings: RISKY, pin: PIN } });
  assert.deepEqual(rowsOf(run.mock, 'mics').slice(2), ['Microphone 1: Active', 'Microphone 2: Active', 'Microphone 3: Active', 'Phantom power']);
  for (const key of ['MicMode.1', 'MicMode.3', 'PhantomPower', 'UltrasoundMaxVolume']) assert.ok(hasWidget(run.mock, `${id(key)}_pin`), key);
  await press(run, id('MicMode.1'), 'changed', 'off');
  assert.equal(prompts(run.mock).length, 1);
  assert.deepEqual(writes(run.mock), [], 'nothing before the PIN');
  await enterPin(run);
  assert.deepEqual(writes(run.mock), [[MODE1, 'Off']]);
  assert.equal(shown(run.mock, id('MicMode.1')), 'off');
  // within the unlock window the next press needs no PIN
  await press(run, id('UltrasoundMaxVolume'), 'clicked', 'decrement');
  assert.equal(prompts(run.mock).length, 1);
  assert.deepEqual(writes(run.mock).at(-1), ['Audio Ultrasound MaxVolume', 66]);
  assert.equal(dump(run.mock).includes(PIN), false, 'the PIN is never logged');
});

test('everyday rows never ask for the PIN', async () => {
  const run = await boot({ overrides: { settings: RISKY, pin: PIN } });
  await spin(run, 'DefaultVolume');
  await spin(run, 'MicLevel.2');
  assert.equal(prompts(run.mock).length, 0);
  assert.equal(writes(run.mock).length, 2);
});

test('a wrong or cancelled PIN changes nothing and the widget shows the real value again', async () => {
  const run = await boot({ overrides: { settings: RISKY, pin: PIN } });
  const sent = setValues(run.mock, id('PhantomPower')).length;
  await press(run, id('PhantomPower'), 'changed', 'off');
  await enterPin(run, '0000');
  await cancelPin(run);
  assert.deepEqual(writes(run.mock), []);
  assert.equal(shown(run.mock, id('PhantomPower')), 'on');
  assert.equal(setValues(run.mock, id('PhantomPower')).length, sent + 1, 'the real value is sent again');
  await press(run, id('UltrasoundMaxVolume'), 'clicked', 'decrement');
  await cancelPin(run);
  assert.deepEqual(writes(run.mock), []);
  assert.equal(shown(run.mock, id('UltrasoundMaxVolume')), '70');
});

test('the unlock window ends after unlockMinutes, 0 asks every time', async () => {
  const run = await boot({ overrides: { settings: RISKY, pin: PIN, unlockMinutes: 2 } });
  await press(run, id('MicMode.2'), 'changed', 'off');
  await enterPin(run);
  await advance(run, 3 * 60000);
  await press(run, id('MicMode.2'), 'changed', 'on');
  assert.equal(prompts(run.mock).length, 2);
  await enterPin(run);
  assert.deepEqual(writes(run.mock), [['Audio Input Microphone 2 Mode', 'Off'], ['Audio Input Microphone 2 Mode', 'On']]);
  cleanupAll();
  const always = await boot({ overrides: { settings: RISKY, pin: PIN, unlockMinutes: 0 } });
  await press(always, id('MicMode.2'), 'changed', 'off');
  await enterPin(always);
  await press(always, id('MicMode.2'), 'changed', 'on');
  assert.equal(prompts(always.mock).length, 2);
});

test('the lockout after wrong PINs is stored and survives a restart', async () => {
  const first = await boot({ overrides: { settings: RISKY, pin: PIN } });
  await press(first, id('MicMode.3'), 'changed', 'off');
  for (let i = 0; i < 5; i++) await enterPin(first, '9999');
  assert.ok(entryOf(first.mock).pinState.lockedUntil > 0);
  assert.equal(alerts(first.mock).length, 1);
  const second = await restart(first);
  const before = prompts(second.mock).length;
  await press(second, id('MicMode.3'), 'changed', 'off');
  assert.equal(prompts(second.mock).length, before, 'locked: no prompt');
  assert.match(alerts(second.mock).at(-1).args.Title, /Too many wrong PIN entries/);
  assert.deepEqual(writes(second.mock), []);
});

test('a look that changes risky settings asks once for all of them; without the PIN nothing is written', async () => {
  const looks = [{ name: 'Panel talk', values: { 'MicMode.1': 'Off', 'MicMode.2': 'Off', DefaultVolume: 60 } }];
  const run = await boot({ overrides: { settings: RISKY, pin: PIN, looks } });
  await press(run, adminLook(1), 'clicked', '');
  await cancelPin(run);
  assert.deepEqual(writes(run.mock), []);
  await press(run, adminLook(1), 'clicked', '');
  await enterPin(run);
  assert.equal(prompts(run.mock).length, 2);
  assert.deepEqual(writes(run.mock), [[MODE1, 'Off'], ['Audio Input Microphone 2 Mode', 'Off'], ['Audio DefaultVolume', 60]]);
  assert.equal(shown(run.mock, 'prjAUD_status'), 'Panel talk applied');
  // a look whose risky values are already set needs no PIN
  run.mock.setConfig('Audio DefaultVolume', '50');
  await advance(run, 6 * 60000);
  await press(run, adminLook(1), 'clicked', '');
  assert.equal(prompts(run.mock).length, 2);
});
