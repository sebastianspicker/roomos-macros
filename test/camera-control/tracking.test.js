import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { boot, restart, advance, cleanupAll, press, release, tap, ramps, resets, trackingCommands, widget, entryOf, hasWidget, failingFirst, W, PREFIX } from './helpers.js';
import { saves } from '../support/ui.js';
import { assertContract } from '../support/contract.js';
import { logsOf, logText } from '../support/logs.js';
import { fromPeer } from '../support/bus.js';

afterEach(cleanupAll);

const ACTIVE = { status: { 'Cameras SpeakerTrack Status': 'Active' } };
const track = (mock) => mock.getStatus('Cameras SpeakerTrack Status');

test('the tracking toggle shows SpeakerTrack, follows it live and switches it', async () => {
  const run = await boot();
  assert.equal(run.mock.widgets.get(W.tracking), 'off');
  run.mock.setStatus('Cameras SpeakerTrack Status', 'Active');
  await advance(run);
  assert.equal(run.mock.widgets.get(W.tracking), 'on');
  widget(run.mock, W.tracking, 'changed', 'off');
  await advance(run);
  assert.equal(track(run.mock), 'Inactive');
  widget(run.mock, W.tracking, 'changed', 'on');
  await advance(run);
  assert.equal(track(run.mock), 'Active');
  assertContract(run.mock, { prefix: PREFIX });
});

test('the first manual move pauses SpeakerTrack (before the move), it resumes after 120 seconds', async () => {
  const run = await boot(ACTIVE);
  const mark = run.mock.commands.length;
  await press(run, W.dpad, 'left');
  assert.deepEqual(trackingCommands(run.mock), ['deactivate']);
  const order = run.mock.commands.slice(mark).map((c) => c.key).filter((k) => k === 'camera ramp' || k.startsWith('cameras speakertrack'));
  assert.deepEqual(order, ['cameras speakertrack deactivate', 'camera ramp']);
  assert.equal(entryOf(run.mock).trackingPause !== null && entryOf(run.mock).trackingPause !== undefined, true, 'the pause is stored');
  await release(run, W.dpad, 'left');
  await advance(run, 119000);
  assert.deepEqual(trackingCommands(run.mock), ['deactivate']);
  await advance(run, 1000);
  assert.deepEqual(trackingCommands(run.mock), ['deactivate', 'activate']);
  assert.equal(track(run.mock), 'Active');
  assert.equal(entryOf(run.mock).trackingPause, null, 'the stored pause is cleared');
  await advance(run, 300000);
  assert.deepEqual(trackingCommands(run.mock), ['deactivate', 'activate'], 'resumed once');
  assertContract(run.mock, { prefix: PREFIX });
});

test('further moves do not pause again and reset the timer', async () => {
  const run = await boot(ACTIVE);
  await press(run, W.dpad, 'left');
  await release(run, W.dpad, 'left');
  await advance(run, 60000);
  await tap(run, W.zoomIn, 'x');
  await advance(run, 100000);
  await press(run, W.dpad, 'center');
  assert.deepEqual(trackingCommands(run.mock), ['deactivate']);
  await advance(run, 119000);
  assert.deepEqual(trackingCommands(run.mock), ['deactivate'], '119 s after the last move');
  await advance(run, 1500);
  assert.deepEqual(trackingCommands(run.mock), ['deactivate', 'activate']);
});

test('center and zoom pause as well', async () => {
  const centered = await boot(ACTIVE);
  await press(centered, W.dpad, 'center');
  assert.deepEqual(trackingCommands(centered.mock), ['deactivate']);
  assert.deepEqual(resets(centered.mock), [{ CameraId: 1 }]);
  await cleanupAll();
  const zoomed = await boot(ACTIVE);
  await press(zoomed, W.zoomOut, 'x');
  assert.deepEqual(trackingCommands(zoomed.mock), ['deactivate']);
  assert.equal(ramps(zoomed.mock).length, 1);
});

test('SpeakerTrack that is off is not touched', async () => {
  const run = await boot();
  await press(run, W.dpad, 'left');
  await release(run, W.dpad, 'left');
  await advance(run, 400000);
  assert.deepEqual(trackingCommands(run.mock), []);
});

test('pauseTracking: false leaves SpeakerTrack alone', async () => {
  const run = await boot({ ...ACTIVE, overrides: { pauseTracking: false } });
  await press(run, W.dpad, 'left');
  assert.equal(ramps(run.mock).length, 1);
  await release(run, W.dpad, 'left');
  await advance(run, 400000);
  assert.deepEqual(trackingCommands(run.mock), []);
});

test('resumeTrackingSeconds is configurable; 0 never resumes by time', async () => {
  const quick = await boot({ ...ACTIVE, overrides: { resumeTrackingSeconds: 5 } });
  await tap(quick, W.dpad, 'left');
  await advance(quick, 5000);
  assert.deepEqual(trackingCommands(quick.mock), ['deactivate', 'activate']);
  await cleanupAll();
  const never = await boot({ ...ACTIVE, overrides: { resumeTrackingSeconds: 0 } });
  await press(never, W.dpad, 'left');
  await advance(never, 86400000);
  assert.deepEqual(trackingCommands(never.mock), ['deactivate']);
});

test('the end of a call resumes SpeakerTrack', async () => {
  const run = await boot({ ...ACTIVE, overrides: { resumeTrackingSeconds: 0 } });
  run.mock.setStatus('SystemUnit State NumberOfActiveCalls', '1');
  await advance(run);
  await press(run, W.dpad, 'left');
  await release(run, W.dpad, 'left');
  assert.deepEqual(trackingCommands(run.mock), ['deactivate']);
  run.mock.setStatus('SystemUnit State NumberOfActiveCalls', '0');
  await advance(run);
  assert.deepEqual(trackingCommands(run.mock), ['deactivate', 'activate']);
  assert.equal(entryOf(run.mock).trackingPause, null);
});

test('a call that ends without a pause does not switch SpeakerTrack on', async () => {
  const run = await boot();
  run.mock.setStatus('SystemUnit State NumberOfActiveCalls', '1');
  await advance(run);
  run.mock.setStatus('SystemUnit State NumberOfActiveCalls', '0');
  await advance(run);
  assert.deepEqual(trackingCommands(run.mock), []);
});

test('activating a preset pauses SpeakerTrack first (like a manual move), then moves the camera; it resumes by time', async () => {
  const run = await boot(ACTIVE);
  await tap(run, W.presets, '1');
  assert.deepEqual(trackingCommands(run.mock), ['deactivate']);
  const order = run.mock.commands.map((c) => c.key).filter((k) => k === 'camera preset activate' || k.startsWith('cameras speakertrack'));
  assert.deepEqual(order, ['cameras speakertrack deactivate', 'camera preset activate']);
  assert.ok(entryOf(run.mock).trackingPause, 'the pause is stored');
  await advance(run, 119000);
  assert.deepEqual(trackingCommands(run.mock), ['deactivate']);
  await advance(run, 1000);
  assert.deepEqual(trackingCommands(run.mock), ['deactivate', 'activate']);
  assertContract(run.mock, { prefix: PREFIX });
});

test('a preset while the pause is on restarts the countdown and does not pause again', async () => {
  const run = await boot(ACTIVE);
  await press(run, W.dpad, 'left');
  await release(run, W.dpad, 'left');
  await advance(run, 100000);
  await tap(run, W.presets, '1');
  assert.deepEqual(trackingCommands(run.mock), ['deactivate']);
  await advance(run, 119000);
  assert.deepEqual(trackingCommands(run.mock), ['deactivate'], 'the timer started again with the preset');
  await advance(run, 1500);
  assert.deepEqual(trackingCommands(run.mock), ['deactivate', 'activate']);
});

test('a preset with SpeakerTrack off, or with pauseTracking false, does not touch SpeakerTrack', async () => {
  const off = await boot();
  await tap(off, W.presets, '1');
  assert.deepEqual(trackingCommands(off.mock), []);
  await cleanupAll();
  const disabled = await boot({ ...ACTIVE, overrides: { pauseTracking: false } });
  await tap(disabled, W.presets, '1');
  assert.deepEqual(trackingCommands(disabled.mock), []);
});

test('nothing is paused while SpeakerTrack is not supported, even when the status says Active', async () => {
  const run = await boot({ status: { 'Cameras SpeakerTrack Availability': 'Unavailable', 'Cameras SpeakerTrack Status': 'Active' } });
  assert.equal(hasWidget(run.mock, W.tracking), false);
  await press(run, W.dpad, 'left');
  await tap(run, W.presets, '1');
  assert.deepEqual(trackingCommands(run.mock), []);
  assert.equal(ramps(run.mock).length, 1);
});

test('switching SpeakerTrack on the panel cancels the pause', async () => {
  const run = await boot(ACTIVE);
  await press(run, W.dpad, 'left');
  await release(run, W.dpad, 'left');
  widget(run.mock, W.tracking, 'changed', 'on');
  await advance(run);
  assert.deepEqual(trackingCommands(run.mock), ['deactivate', 'activate']);
  assert.equal(entryOf(run.mock).trackingPause, null);
  await advance(run, 400000);
  assert.deepEqual(trackingCommands(run.mock), ['deactivate', 'activate'], 'no second resume');
});

test('SpeakerTrack switched on from outside cancels the pause', async () => {
  const run = await boot(ACTIVE);
  await press(run, W.dpad, 'left');
  await release(run, W.dpad, 'left');
  run.mock.setStatus('Cameras SpeakerTrack Status', 'Active');
  await advance(run);
  run.mock.setStatus('Cameras SpeakerTrack Status', 'Inactive');
  await advance(run);
  await advance(run, 400000);
  assert.deepEqual(trackingCommands(run.mock), ['deactivate'], 'the user turned it off again, the macro stays out');
  // a new manual move while it is off does nothing, while it is on pauses again
  run.mock.setStatus('Cameras SpeakerTrack Status', 'Active');
  await advance(run);
  await press(run, W.dpad, 'up');
  assert.deepEqual(trackingCommands(run.mock), ['deactivate', 'deactivate']);
});

test('a restart in the middle of a pause goes on with the time that is left', async () => {
  const first = await boot(ACTIVE);
  await press(first, W.dpad, 'left');
  await release(first, W.dpad, 'left');
  await advance(first, 30000);
  assert.deepEqual(trackingCommands(first.mock), ['deactivate']);
  const second = await restart(first);
  assert.deepEqual(trackingCommands(second.mock), []);
  // the pause began 35 seconds ago (30 + the 5 seconds the restart waited): 85 seconds are left
  await advance(second, 84000);
  assert.deepEqual(trackingCommands(second.mock), []);
  await advance(second, 1000);
  assert.deepEqual(trackingCommands(second.mock), ['activate']);
  assert.equal(track(second.mock), 'Active');
  assert.equal(entryOf(second.mock).trackingPause, null);
  assertContract(second.mock, { prefix: PREFIX });
});

test('the stored deadline follows the last move, also across a restart', async () => {
  const first = await boot(ACTIVE);
  await press(first, W.dpad, 'left');
  await release(first, W.dpad, 'left');
  await advance(first, 60000);
  await tap(first, W.zoomIn, 'x');
  await advance(first, 10000);
  const stored = entryOf(first.mock).trackingPause;
  assert.equal(stored.deadline - first.clock.now, 110000, 'the deadline is 120 s after the last move');
  const second = await restart(first);
  // 5 s of the restart are gone: 105 s are left
  await advance(second, 104000);
  assert.deepEqual(trackingCommands(second.mock), []);
  await advance(second, 1000);
  assert.deepEqual(trackingCommands(second.mock), ['activate']);
});

test('a restart after the deadline has passed resumes at once', async () => {
  const first = await boot(ACTIVE);
  await press(first, W.dpad, 'left');
  await release(first, W.dpad, 'left');
  const later = new Date(first.clock.now + 600000).toISOString();
  const second = await restart(first, { now: later });
  assert.deepEqual(trackingCommands(second.mock), ['activate']);
  assert.equal(track(second.mock), 'Active');
  assert.equal(entryOf(second.mock).trackingPause, null);
  await advance(second, 400000);
  assert.deepEqual(trackingCommands(second.mock), ['activate'], 'resumed once');
  assertContract(second.mock, { prefix: PREFIX });
});

test('a pause with resumeTrackingSeconds 0 is kept across a restart and never resumes by time', async () => {
  const first = await boot({ ...ACTIVE, overrides: { resumeTrackingSeconds: 0 } });
  await press(first, W.dpad, 'left');
  await release(first, W.dpad, 'left');
  const second = await restart(first, { now: new Date(first.clock.now + 600000).toISOString() });
  await advance(second, 86400000);
  assert.deepEqual(trackingCommands(second.mock), []);
});

test('a restart after somebody switched SpeakerTrack on forgets the old pause', async () => {
  const first = await boot(ACTIVE);
  await press(first, W.dpad, 'left');
  await release(first, W.dpad, 'left');
  first.mock.setStatus('Cameras SpeakerTrack Status', 'Active');
  const second = await restart(first, { status: { 'Cameras SpeakerTrack Status': 'Active' } });
  await advance(second, 400000);
  assert.deepEqual(trackingCommands(second.mock), []);
});

test('a failed Deactivate sends the move anyway and does not pause', async () => {
  const run = await boot(ACTIVE);
  run.mock.failCommand('cameras speakertrack deactivate', new Error('no'), { times: 1 });
  await press(run, W.dpad, 'left');
  assert.equal(ramps(run.mock).length, 1);
  await advance(run, 400000);
  assert.deepEqual(trackingCommands(run.mock), ['deactivate']);
  assertContract(run.mock, { prefix: PREFIX, allowLogs: ['SpeakerTrack Deactivate'] });
});

test('a failed toggle shows the real state again', async () => {
  const run = await boot();
  run.mock.failCommand('cameras speakertrack activate', new Error('no'), { times: 1 });
  widget(run.mock, W.tracking, 'changed', 'on');
  await advance(run);
  assert.equal(run.mock.widgets.get(W.tracking), 'off');
  assertContract(run.mock, { prefix: PREFIX, allowLogs: ['SpeakerTrack Activate'] });
});

test('no tracking row when SpeakerTrack is not available, no pause either', async () => {
  const none = { status: { 'Cameras SpeakerTrack Availability': undefined, 'Cameras SpeakerTrack Status': undefined } };
  const run = await boot(none);
  assert.equal(hasWidget(run.mock, W.tracking), false);
  assert.equal(hasWidget(run.mock, W.dpad), true);
  await press(run, W.dpad, 'left');
  assert.deepEqual(trackingCommands(run.mock), []);
  assertContract(run.mock, { prefix: PREFIX });
});

test('SpeakerTrack reported as unavailable: no row; it appears when the device reports it available', async () => {
  const run = await boot({ status: { 'Cameras SpeakerTrack Availability': 'Unavailable' } });
  assert.equal(hasWidget(run.mock, W.tracking), false);
  run.mock.setStatus('Cameras SpeakerTrack Availability', 'Available');
  await advance(run, 100);
  assert.equal(hasWidget(run.mock, W.tracking), true);
  assert.equal(run.mock.widgets.get(W.tracking), 'off');
});

test('dual PTZ codec: the toggle exists too', async () => {
  const run = await boot({ profile: 'codecProDualPtz' });
  assert.equal(hasWidget(run.mock, W.tracking), true);
});

test('a failed first Panel Save is tried again after 60 s; no widget is written before', async () => {
  const run = await boot({ extraCommands: failingFirst('userinterface extensions panel save') });
  assert.equal(saves(run.mock).length, 1);
  assert.equal(run.mock.panelXml.has('prjCAM_panel'), false);
  await advance(run, 30000);
  assert.equal(run.mock.commandsOf('userinterface extensions widget setvalue').length, 0);
  await advance(run, 31000);
  assert.equal(saves(run.mock).length, 2);
  assert.equal(run.mock.panelXml.has('prjCAM_panel'), true);
  assert.equal(run.mock.widgets.get(W.tracking), 'off');
  await advance(run, 5 * 60000);
  assert.equal(saves(run.mock).length, 2, 'no further tries');
  assertContract(run.mock, { prefix: PREFIX, allowLogs: ['Saving the panel', 'could not be installed'] });
});

const resumeWarnings = (mock) => logsOf(mock, 'warn').filter((entry) => logText(entry).includes('could not be switched on again'));

test('a failed resume is tried again after 30 s', async () => {
  const run = await boot({ ...ACTIVE, overrides: { resumeTrackingSeconds: 5 } });
  await press(run, W.dpad, 'left');
  await release(run, W.dpad, 'left');
  run.mock.failCommand('cameras speakertrack activate', undefined, { times: 1 });
  await advance(run, 6000);
  assert.deepEqual(trackingCommands(run.mock), ['deactivate', 'activate'], 'the first resume failed');
  assert.equal(track(run.mock), 'Inactive');
  await advance(run, 30000);
  assert.deepEqual(trackingCommands(run.mock), ['deactivate', 'activate', 'activate']);
  assert.equal(track(run.mock), 'Active');
  await advance(run, 120000);
  assert.deepEqual(trackingCommands(run.mock), ['deactivate', 'activate', 'activate'], 'no further tries');
  assertContract(run.mock, { prefix: PREFIX, allowLogs: ['SpeakerTrack Activate'] });
});

test('a resume that keeps failing is tried 3 more times, then one warning', async () => {
  const run = await boot({ ...ACTIVE, overrides: { resumeTrackingSeconds: 5 } });
  await press(run, W.dpad, 'left');
  await release(run, W.dpad, 'left');
  run.mock.failCommand('cameras speakertrack activate', undefined, { times: Infinity });
  await advance(run, 6000);
  await advance(run, 10 * 30000);
  assert.equal(trackingCommands(run.mock).filter((c) => c === 'activate').length, 4, '1 + 3 tries');
  assert.equal(resumeWarnings(run.mock).length, 1);
  assertContract(run.mock, { prefix: PREFIX, allowLogs: ['SpeakerTrack Activate', 'could not be switched on again'] });
});

test('a manual move while the resume is still being sent pauses SpeakerTrack again', async () => {
  const key = 'cameras speakertrack activate';
  const slow = { [key]: (args, body, api) => new Promise((resolve) => setTimeout(resolve, 2000)).then(() => api.builtin(key, args, body)) };
  const run = await boot({ ...ACTIVE, overrides: { resumeTrackingSeconds: 5 }, extraCommands: slow });
  await press(run, W.dpad, 'left');
  await release(run, W.dpad, 'left');
  await advance(run, 5500);
  assert.deepEqual(trackingCommands(run.mock), ['deactivate', 'activate'], 'the resume is on its way');
  await press(run, W.dpad, 'right');
  await advance(run, 3000);
  await release(run, W.dpad, 'right');
  assert.deepEqual(trackingCommands(run.mock), ['deactivate', 'activate', 'deactivate']);
  assert.equal(track(run.mock), 'Inactive', 'SpeakerTrack does not fight the manual move');
});

test('SpeakerTrack stays off while a button is held, and the countdown starts at the release', async () => {
  const run = await boot({ ...ACTIVE, overrides: { resumeTrackingSeconds: 10 } });
  await press(run, W.dpad, 'left');
  await advance(run, 20000);
  assert.deepEqual(trackingCommands(run.mock), ['deactivate']);
  await release(run, W.dpad, 'left');
  await advance(run, 9000);
  assert.deepEqual(trackingCommands(run.mock), ['deactivate']);
  await advance(run, 1000);
  assert.deepEqual(trackingCommands(run.mock), ['deactivate', 'activate']);
});

test('SpeakerTrack that Room_Control switches off during the pause stays off', async () => {
  const run = await boot(ACTIVE);
  await tap(run, W.dpad, 'left');
  fromPeer(run.mock, 'camera/tracking-set', { on: false }, 'Room_Control');
  await advance(run, 300000);
  assert.deepEqual(trackingCommands(run.mock), ['deactivate']);
  assert.equal(entryOf(run.mock).trackingPause, null);
});

test('a message about SpeakerTrack without a decision does not end the pause', async () => {
  const run = await boot(ACTIVE);
  await tap(run, W.dpad, 'left');
  fromPeer(run.mock, 'camera/tracking-set', { on: 'no' }, 'Room_Control');
  await advance(run, 121000);
  assert.deepEqual(trackingCommands(run.mock), ['deactivate', 'activate']);
});
