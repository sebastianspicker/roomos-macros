import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  cleanup, assertNoUnexpectedLogs, replaceIn, configSets, savedDefaults, bootProfile, disable, enable, outputs, selfviewSets,
  MACRO_NAME
} from './harness.js';

after(cleanup);

// End to end on the other supported platforms: first time setup, then Enable and Disable on a restarted macro.
// The configuration of every profile is compared with 2-2-12 in parity.test.js
const T = { timeout: 30000 };

const offset = (n) => `Video Output Connector ${n} Location HorizontalOffset`;
const role = (n) => `Video Output Connector ${n} MonitorRole`;

test('Room Kit (plus profile): enable and disable', T, async () => {
  const mock = await bootProfile({
    platform: 'Room Kit',
    config: { 'Video Monitors': 'Single', ...outputs(2), 'Audio Microphones AGC': 'On', 'Audio Output Line 1 Mode': 'Off', 'Audio Output Line 1 OutputType': 'LocalOutput' }
  });
  await enable(mock);
  assert.equal(mock.getConfig('Video Monitors'), 'Dual');
  assert.equal(mock.getConfig('Audio Microphones AGC'), 'Off');
  assert.equal(mock.getConfig('Audio Output Line 1 Mode'), 'On');
  assert.equal(mock.getConfig('Audio Output Line 1 OutputType'), 'Microphone');
  assert.equal(mock.getConfig(role(1)), 'First');
  assert.equal(mock.getConfig(role(2)), 'Second');
  assert.equal(mock.getConfig('UserInterface Features HideAll'), 'True');
  assert.deepEqual(selfviewSets(mock).at(-1), { Mode: 'On', FullscreenMode: 'On', OnMonitorRole: 'Second' });
  assert.deepEqual(configSets(mock, 'Audio Output HDMI 2 Mode'), [], 'HDMI 2 audio is a Room 55 setting only');
  assert.equal(savedDefaults(mock).audioOutHdmi_2, undefined);

  await disable(mock);
  assert.equal(mock.getConfig('Video Monitors'), 'Single');
  assert.equal(mock.getConfig('Audio Microphones AGC'), 'On');
  assert.equal(mock.getConfig('Audio Output Line 1 Mode'), 'Off');
  assert.equal(mock.getConfig('Audio Output Line 1 OutputType'), 'LocalOutput');
  assert.equal(mock.getConfig('UserInterface Features HideAll'), 'False');
  assert.deepEqual(selfviewSets(mock).at(-1), { Mode: 'Off', FullscreenMode: 'Off', OnMonitorRole: 'First', PIPPosition: 'UpperRight' });
  assertNoUnexpectedLogs(mock, ['First Time Setup']);
});

test('Codec Pro (pro profile): enable and disable', T, async () => {
  const mock = await bootProfile({ platform: 'Codec Pro', config: { 'Video Monitors': 'Single', ...outputs(3) } });
  await enable(mock);
  assert.equal(mock.getConfig('Video Monitors'), 'Triple');
  assert.equal(mock.getConfig(role(3)), 'Third');
  assert.equal(mock.getConfig(role(2)), 'Second');
  assert.equal(mock.getConfig('Audio Output Line 1 Mode'), 'Off', 'the audio settings are for Room 55 and Room Kit only');
  assert.deepEqual(selfviewSets(mock).at(-1), { Mode: 'On', FullscreenMode: 'On', OnMonitorRole: 'Third' });
  assert.equal(mock.getConfig('UserInterface Features HideAll'), 'True');

  await disable(mock);
  assert.equal(mock.getConfig('Video Monitors'), 'Single');
  assert.equal(mock.getConfig('UserInterface Features HideAll'), 'False');
  assert.deepEqual(selfviewSets(mock).at(-1), { Mode: 'Off', FullscreenMode: 'Off', OnMonitorRole: 'First', PIPPosition: 'UpperRight' });
  assertNoUnexpectedLogs(mock, ['First Time Setup']);
});

const SX80 = { platform: 'SX80', config: { 'Video Monitors': 'DualPresentationOnly', ...outputs(3) } };

test('SX80 with the default override puts the self-view on the third output', T, async () => {
  const mock = await bootProfile(SX80);
  await enable(mock);
  assert.deepEqual(selfviewSets(mock).at(-1), { Mode: 'On', FullscreenMode: 'On', OnMonitorRole: 'Third' });
});

test('SX80 with sx80_Mx700_800_selfviewOutput Second: end to end', T, async () => {
  const mock = await bootProfile({ ...SX80, edit: replaceIn("sx80_Mx700_800_selfviewOutput: 'Third'", "sx80_Mx700_800_selfviewOutput: 'Second'") });
  await enable(mock);
  assert.equal(mock.getConfig('Video Monitors'), 'Triple');
  assert.equal(mock.getConfig(role(3)), 'Third');
  assert.deepEqual(selfviewSets(mock).at(-1), { Mode: 'On', FullscreenMode: 'On', OnMonitorRole: 'Second' });

  await disable(mock);
  assert.equal(mock.getConfig('Video Monitors'), 'DualPresentationOnly');
  assert.equal(mock.getConfig('UserInterface Features HideAll'), 'False');
  assert.deepEqual(selfviewSets(mock).at(-1), { Mode: 'Off', FullscreenMode: 'Off', OnMonitorRole: 'First', PIPPosition: 'UpperRight' });
});

test('the SX80 override does not apply to a Codec Pro', T, async () => {
  const mock = await bootProfile({
    platform: 'Codec Pro',
    config: { 'Video Monitors': 'Dual', ...outputs(3) },
    edit: replaceIn("sx80_Mx700_800_selfviewOutput: 'Third'", "sx80_Mx700_800_selfviewOutput: 'Second'")
  });
  await enable(mock);
  assert.equal(selfviewSets(mock).at(-1).OnMonitorRole, 'Third');
});

const storedUsb = (mock) => mock.getStore()[MACRO_NAME];

test('Room Kit: an offset of 0 (a number) is saved and applied, not skipped as "no value"', T, async () => {
  const mock = await bootProfile({
    platform: 'Room Kit',
    config: { 'Video Monitors': 'Dual', ...outputs(2), [offset(1)]: 0, 'Audio Microphones AGC': 'On', 'Audio Output Line 1 Mode': 'Off', 'Audio Output Line 1 OutputType': 'LocalOutput' }
  });
  assert.equal(mock.getConfig(offset(1)), 0);
  assert.strictEqual(storedUsb(mock).usbMode_Defaults.defaults.saved_Defaults.hzOffset_1, 0, 'a saved 0 is kept');

  await enable(mock);
  assert.deepEqual(configSets(mock, offset(1)), [0], 'the saved 0 is applied as a number');
  assert.strictEqual(mock.getConfig(offset(1)), 0);
  await disable(mock);
  assert.strictEqual(mock.getConfig(offset(1)), 0, 'still 0');
  assert.deepEqual(storedUsb(mock).usbMode_Status, { state: false, fts: false });
});

test('Codec Pro: an offset of -1 (a number) is saved, applied and restored as a number', T, async () => {
  const mock = await bootProfile({
    platform: 'Codec Pro',
    config: { 'Video Monitors': 'Dual', ...outputs(3), [offset(2)]: -1 }
  });
  assert.strictEqual(mock.getConfig(offset(2)), -1);
  assert.strictEqual(storedUsb(mock).usbMode_Defaults.defaults.saved_Defaults.hzOffset_2, -1);

  await enable(mock);
  // The avatar correction of the Triple screen layout sets the offset again right after
  assert.strictEqual(configSets(mock, offset(2))[0], -1, 'applied as a number');

  await disable(mock);
  assert.strictEqual(mock.getConfig(offset(2)), -1, 'restored as a number');
  assert.equal(mock.getConfig(role(2)), 'Second', 'the monitor role is restored');
  assert.equal(mock.getConfig('UserInterface Features HideAll'), 'False');
  assert.deepEqual(storedUsb(mock).usbMode_Status, { state: false, fts: false });
});
