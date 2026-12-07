import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  boot, cleanupAll, press, enterPin, cancelPin, spin, click, writes, commands, shown, inputs, advance, storageWith, pageOpened, pageClosed,
  id, page, userApply, W, PIN_ID, PIN
} from './helpers.js';
import { setValues } from '../support/ui.js';

afterEach(cleanupAll);

const RISKY = { settings: ['DefaultVolume', 'MicLevel', 'MicMode', 'PhantomPower', 'NoiseRemoval'], pin: PIN };
const MODE1 = 'Audio Input Microphone 1 Mode';
const prompts = (mock) => inputs(mock, { feedbackId: PIN_ID });

async function unlock(run) {
  await press(run, id('MicMode.1'), 'changed', 'off');
  await enterPin(run);
  assert.deepEqual(writes(run.mock).at(-1), [MODE1, 'Off']);
}

test('standby and halfwake lock the PIN gate: the next risky change asks again', async () => {
  const run = await boot({ overrides: RISKY });
  await unlock(run);
  run.mock.setStatus('Standby State', 'Halfwake');
  await advance(run, 100);
  await press(run, id('MicMode.1'), 'changed', 'on');
  assert.equal(prompts(run.mock).length, 2);
  await enterPin(run);
  run.mock.setStatus('Standby State', 'Off');
  await advance(run, 100);
  await press(run, id('MicMode.2'), 'changed', 'off');
  assert.equal(prompts(run.mock).length, 2, 'waking up does not lock');
});

test('closing the panel locks the gate after a second; switching between its pages keeps the unlock window', async () => {
  const run = await boot({ overrides: RISKY });
  pageOpened(run.mock, page('mics'));
  await advance(run, 100);
  await unlock(run);
  // switching pages: one closes, the next opens within the grace period
  pageClosed(run.mock, page('mics'));
  await advance(run, 300);
  pageOpened(run.mock, page('output'));
  await advance(run, 2000);
  await press(run, id('PhantomPower'), 'changed', 'off');
  assert.equal(prompts(run.mock).length, 1, 'still unlocked inside the panel');
  assert.deepEqual(writes(run.mock).at(-1), ['Audio Microphones PhantomPower', 'Off']);
  // leaving the panel
  pageClosed(run.mock, page('output'));
  await advance(run, 1100);
  await press(run, id('PhantomPower'), 'changed', 'on');
  assert.equal(prompts(run.mock).length, 2, 'locked after the panel was closed');
});

test('a press whose PIN prompt is still open when the gate locks is not applied, a late PIN changes nothing', async () => {
  const run = await boot({ overrides: RISKY });
  const sent = setValues(run.mock, id('MicMode.1')).length;
  await press(run, id('MicMode.1'), 'changed', 'off');
  assert.equal(prompts(run.mock).length, 1);
  run.mock.setStatus('Standby State', 'Standby');
  await advance(run, 100);
  await enterPin(run);
  await advance(run, 100);
  assert.deepEqual(writes(run.mock), []);
  assert.equal(shown(run.mock, id('MicMode.1')), 'on');
  assert.ok(setValues(run.mock, id('MicMode.1')).length > sent, 'the real value is sent again');
  assert.equal(commands(run.mock, 'userinterface message textinput clear').length, 1, 'the open prompt is closed');
});

test('reset and the reset on standby leave risky settings alone: a change made with the PIN survives standby', async () => {
  const run = await boot({ overrides: RISKY });
  await unlock(run);
  await spin(run, 'DefaultVolume');
  const from = run.mock.configLog.length;
  run.mock.setStatus('Standby State', 'Standby');
  await advance(run, 100);
  assert.deepEqual(writes(run.mock, from), [['Audio DefaultVolume', 50]]);
  assert.equal(run.mock.getConfig(MODE1), 'Off');
  await click(run, W.reset);
  assert.deepEqual(writes(run.mock, from), [['Audio DefaultVolume', 50]]);
  assert.equal(shown(run.mock, id('MicMode.1')), 'off');
});

test('noise removal is not reset while its mode is Disabled', async () => {
  const baseline = storageWith({ baseline: { device: { 'command:NoiseRemoval': 'On' } } });
  const disabled = await boot({ config: { 'Audio Microphones NoiseRemoval Mode': 'Disabled' }, macros: baseline });
  disabled.mock.setStatus('Standby State', 'Standby');
  await advance(disabled, 100);
  assert.equal(commands(disabled.mock, 'audio microphones noiseremoval activate').length, 0);
  cleanupAll();
  const enabled = await boot({ macros: baseline });
  enabled.mock.setStatus('Standby State', 'Standby');
  await advance(enabled, 100);
  assert.equal(commands(enabled.mock, 'audio microphones noiseremoval activate').length, 1);
});

test('a user look with a risky value asks when the value differs; when it is equal only the everyday values are written', async () => {
  const run = await boot({ overrides: RISKY, macros: storageWith({ 'looks.u1': { 'MicMode.1': 'Off', DefaultVolume: 70 }, 'looks.u2': { 'MicMode.1': 'On', DefaultVolume: 30 } }) });
  await press(run, userApply(1), 'clicked', '');
  assert.equal(prompts(run.mock).length, 1);
  await cancelPin(run);
  assert.deepEqual(writes(run.mock), []);
  await press(run, userApply(2), 'clicked', '');
  assert.equal(prompts(run.mock).length, 1, 'no PIN: the risky value is equal');
  assert.deepEqual(writes(run.mock), [['Audio DefaultVolume', 30]]);
  assert.equal(shown(run.mock, W.status), 'Profile 2 applied');
});
