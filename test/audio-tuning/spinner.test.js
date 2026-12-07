import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { boot, cleanupAll, spin, toggle, writes, shown, warnings, widget, advance, pageOpened, panelClicked, id, page, W, PANEL } from './helpers.js';

afterEach(cleanupAll);

const VOLUME = 'Audio DefaultVolume';
const RING = 'Audio SoundsAndAlerts RingVolume';
const MIC2 = 'Audio Input Microphone 2 Level';
const HDMI1 = 'Audio Input HDMI 1 Level';

test('the default and ring volume (0..100) step by 5, a dB level of 0..24 or -24..0 by 1', async () => {
  const run = await boot();
  await spin(run, 'DefaultVolume');
  await spin(run, 'RingVolume', 'decrement');
  await spin(run, 'MicLevel.2');
  await spin(run, 'HdmiLevel.1', 'decrement');
  assert.deepEqual(writes(run.mock), [[VOLUME, 55], [RING, 45], [MIC2, 15], [HDMI1, -6]]);
  assert.equal(shown(run.mock, id('DefaultVolume')), '55');
  assert.equal(shown(run.mock, id('MicLevel.2')), '15 dB');
  assert.equal(shown(run.mock, id('HdmiLevel.1')), '-6 dB');
});

test('a microphone level of 0..70 (Codec Pro) steps by 4', async () => {
  const run = await boot({ profile: 'codecProDualPtz' });
  await spin(run, 'MicLevel.1');
  await spin(run, 'MicLevel.1');
  assert.deepEqual(writes(run.mock), [['Audio Input Microphone 1 Level', 62], ['Audio Input Microphone 1 Level', 66]]);
  assert.equal(shown(run.mock, id('MicLevel.1')), '66 dB');
});

test('a press beyond the limit writes nothing, a step ends at the limit', async () => {
  const run = await boot({ config: { [VOLUME]: '98', [HDMI1]: '0' } });
  await spin(run, 'DefaultVolume');
  await spin(run, 'DefaultVolume');
  await spin(run, 'HdmiLevel.1');
  assert.deepEqual(writes(run.mock), [[VOLUME, 100]]);
  assert.equal(shown(run.mock, id('HdmiLevel.1')), '0 dB');
});

test('a choice steps through the values of the device and stops at the end of the list', async () => {
  const run = await boot({ profile: 'deskPro' });
  await spin(run, 'MicrophoneMode');
  await spin(run, 'MicrophoneMode');
  await spin(run, 'MicrophoneMode', 'decrement');
  assert.deepEqual(writes(run.mock), [['Audio Input MicrophoneMode', 'Wide'], ['Audio Input MicrophoneMode', 'Focused']]);
  assert.equal(shown(run.mock, id('MicrophoneMode')), 'Focused');
});

test('a toggle writes On and Off', async () => {
  const run = await boot();
  await toggle(run, id('MicDereverberation.3'), true);
  await toggle(run, id('MicDereverberation.3'), false);
  assert.deepEqual(writes(run.mock), [['Audio Input Microphone 3 EchoControl Dereverberation', 'On'], ['Audio Input Microphone 3 EchoControl Dereverberation', 'Off']]);
  assert.equal(shown(run.mock, id('MicDereverberation.3')), 'off');
});

test('quick presses end in few writes and the last value wins', async () => {
  const run = await boot();
  for (let i = 0; i < 4; i++) widget(run.mock, id('DefaultVolume'), 'clicked', 'increment');
  await advance(run, 100);
  assert.deepEqual(writes(run.mock), [[VOLUME, 55], [VOLUME, 70]]);
  assert.equal(shown(run.mock, id('DefaultVolume')), '70');
});

test('a failed write is logged, the value is read again and shown, the status says so', async () => {
  const run = await boot();
  run.mock.failConfigSet(MIC2, new Error('rejected'), { times: 1 });
  await spin(run, 'MicLevel.2');
  assert.equal(shown(run.mock, id('MicLevel.2')), '14 dB');
  assert.deepEqual(warnings(run.mock), [`Setting "${MIC2}" to 15 failed, the value is read again`]);
  assert.equal(shown(run.mock, W.status), 'A value could not be set');
  await spin(run, 'MicLevel.2');
  assert.deepEqual(writes(run.mock), [[MIC2, 15]]);
});

test('opening a page or tapping the panel button reads the values again', async () => {
  const run = await boot();
  run.mock.setConfig(VOLUME, '30');
  pageOpened(run.mock, page('output'));
  await advance(run, 100);
  assert.equal(shown(run.mock, id('DefaultVolume')), '30');
  run.mock.setConfig(VOLUME, '35');
  panelClicked(run.mock, PANEL);
  await advance(run, 100);
  assert.equal(shown(run.mock, id('DefaultVolume')), '35');
  assert.deepEqual(writes(run.mock), []);
});

test('widget ids are matched exactly, never by prefix', async () => {
  const run = await boot();
  widget(run.mock, `${id('MicLevel.2')}x`, 'clicked', 'increment');
  widget(run.mock, 'prjAUD_miclevel', 'clicked', 'increment');
  widget(run.mock, id('MicLevel.2'), 'pressed', 'increment');
  await advance(run, 100);
  assert.deepEqual(writes(run.mock), []);
});
