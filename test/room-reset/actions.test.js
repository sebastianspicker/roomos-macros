import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  boot, advance, cleanupAll, resets, infoLines, actionKeys, warnings, published, CALLS, PRESENCE, STANDBY, DIRTY, ACTION_COMMANDS
} from './helpers.js';
import { assertContract } from '../support/contract.js';

afterEach(cleanupAll);

const ALL_ON = { actions: { cameraPreset: 1, deleteCallHistory: true } };
const NAMES = ['presentation', 'selfview', 'video', 'camera', 'volume', 'mics', 'dnd', 'webviews', 'history'];

async function reset(run) {
  run.mock.setStatus(STANDBY, 'Halfwake');
  await advance(run, 1000);
}

test('a reset in a dirty room runs every step in the fixed order', async () => {
  const run = await boot({ overrides: ALL_ON, status: DIRTY });
  await reset(run);
  assert.deepEqual(actionKeys(run.mock), ACTION_COMMANDS);
  assert.deepEqual(run.mock.commandsOf('video selfview set').map((c) => c.args), [{ Mode: 'Off' }]);
  assert.deepEqual(run.mock.commandsOf('camera preset activate').map((c) => c.args), [{ PresetId: 1 }]);
  assert.deepEqual(run.mock.commandsOf('audio volume set').map((c) => c.args), [{ Level: 50 }]);
  assert.equal(run.mock.getStatus('Video Selfview Mode'), 'Off');
  assert.equal(run.mock.getStatus('Video Input MainVideoMute'), 'Off');
  assert.equal(run.mock.getStatus('Audio Volume'), '50');
  assert.equal(run.mock.getStatus('Audio Microphones Mute'), 'Off');
  assert.equal(run.mock.getStatus('Conference DoNotDisturb'), 'Inactive');
  assert.match(infoLines(run.mock).join('\n'), /Room reset \(standby\)\. Done: presentation, selfview, video, camera, volume, mics, dnd, webviews, history; skipped: none/);
  assert.deepEqual(warnings(run.mock), []);
  assertContract(run.mock, { prefix: 'prjRR_' });
});

test('a room that is in order gets no command except the ones that cannot be checked', async () => {
  const run = await boot();
  await reset(run);
  assert.deepEqual(actionKeys(run.mock), ['userinterface webview clear']);
  assert.equal(run.mock.commandsOf('audio volume set').length, 0, 'the volume is right');
  assert.equal(run.mock.commandsOf('presentation stop').length, 0, 'no presentation runs');
  assert.match(infoLines(run.mock).join('\n'), /Done: webviews; skipped: presentation, selfview, video, volume, mics, dnd/);
  assert.deepEqual(resets(run.mock)[0].data, { trigger: 'standby', actions: ['webviews'] });
});

test('every option switches its step off', async () => {
  const off = {
    actions: {
      volume: null, unmuteMicrophones: false, stopPresentation: false, doNotDisturbOff: false, selfviewOff: false,
      unmuteMainVideo: false, cameraPreset: null, clearWebViews: false, deleteCallHistory: false
    }
  };
  const run = await boot({ overrides: off, status: DIRTY });
  await reset(run);
  assert.deepEqual(actionKeys(run.mock), []);
  assert.deepEqual(resets(run.mock)[0].data, { trigger: 'standby', actions: [] });
  assert.equal(run.mock.getStatus('Audio Volume'), '80');
});

test('the volume is set to the configured level, also upwards', async () => {
  const run = await boot({ overrides: { actions: { volume: 70, clearWebViews: false } }, status: { 'Audio Volume': '20' } });
  await reset(run);
  assert.deepEqual(run.mock.commandsOf('audio volume set').map((c) => c.args), [{ Level: 70 }]);
  assert.equal(run.mock.getStatus('Audio Volume'), '70');
});

test('the history is only deleted when it is switched on', async () => {
  const off = await boot();
  await reset(off);
  assert.equal(off.mock.commandsOf('callhistory deleteall').length, 0);
  cleanupAll();
  const on = await boot({ overrides: { actions: { deleteCallHistory: true } } });
  await reset(on);
  assert.equal(on.mock.commandsOf('callhistory deleteall').length, 1);
});

//The Desk Pro has no camera presets (its camera is fixed), so the preset is only configured on the Room 55
for (const [profile, overrides, camera] of [['room55', ALL_ON, ['camera']], ['deskPro', { actions: { deleteCallHistory: true } }, []]]) {
  test(`${profile}: a step whose command is missing on the device is skipped, the others run`, async () => {
    const run = await boot({
      profile, overrides, status: DIRTY,
      docs: { 'Command Video Selfview Set': undefined, 'Command UserInterface WebView Clear': undefined, 'Command CallHistory DeleteAll': undefined }
    });
    await reset(run);
    assert.deepEqual(actionKeys(run.mock), [
      'presentation stop', 'video input mainvideo unmute', ...camera.map(() => 'camera preset activate'), 'audio volume set',
      'audio microphones unmute', 'conference donotdisturb deactivate'
    ]);
    assert.match(infoLines(run.mock).join('\n'), /skipped: selfview, webviews, history/);
    assert.deepEqual(resets(run.mock)[0].data.actions, ['presentation', 'video', ...camera, 'volume', 'mics', 'dnd']);
    assert.deepEqual(warnings(run.mock), []);
    assertContract(run.mock, { prefix: 'prjRR_' });
  });

  test(`${profile}: a step whose status is missing on the device is skipped`, async () => {
    const run = await boot({
      profile, status: { ...DIRTY, 'Video Input MainVideoMute': undefined, 'Conference DoNotDisturb': undefined, 'Video Selfview Mode': undefined }
    });
    await reset(run);
    assert.deepEqual(actionKeys(run.mock), ['presentation stop', 'audio volume set', 'audio microphones unmute', 'userinterface webview clear']);
    assert.deepEqual(warnings(run.mock), []);
  });
}

test('the web views are cleared only where the command exists (no doc of the command)', async () => {
  const run = await boot({ docs: { 'Command UserInterface WebView Clear': undefined }, status: DIRTY });
  await reset(run);
  assert.equal(run.mock.commandsOf('userinterface webview clear').length, 0);
  assert.match(infoLines(run.mock).join('\n'), /skipped: .*webviews/);
});

test('a preset that the device does not have fails alone (Desk Pro: no presets)', async () => {
  const run = await boot({ profile: 'deskPro', overrides: { actions: { cameraPreset: 3 } }, status: DIRTY });
  await reset(run);
  assert.deepEqual(actionKeys(run.mock), ACTION_COMMANDS.filter((key) => !['callhistory deleteall'].includes(key)));
  assert.match(infoLines(run.mock).join('\n'), /failed: camera/);
  assert.equal(run.mock.getStatus('Audio Microphones Mute'), 'Off', 'the steps after it ran');
});

test('a failed step does not stop the others and is not reported as done', async () => {
  const run = await boot({ overrides: ALL_ON, status: DIRTY });
  run.mock.failCommand('video selfview set');
  run.mock.failCommand('audio microphones unmute');
  await reset(run);
  assert.deepEqual(actionKeys(run.mock), ACTION_COMMANDS, 'every step was tried');
  assert.equal(run.mock.getStatus('Conference DoNotDisturb'), 'Inactive', 'the steps after a failure ran');
  assert.deepEqual(resets(run.mock)[0].data.actions, ['presentation', 'video', 'camera', 'volume', 'dnd', 'webviews', 'history']);
  assert.match(infoLines(run.mock).join('\n'), /; failed: selfview, mics/);
  assert.equal(warnings(run.mock).length, 2);
  assert.deepEqual(run.mock.unhandled, []);
});

test('a step that never answers is given up after its timeout', async () => {
  const run = await boot({ overrides: ALL_ON, status: DIRTY });
  run.mock.hold('video selfview set');
  run.mock.setStatus(STANDBY, 'Halfwake');
  await advance(run, 20000);
  assert.deepEqual(actionKeys(run.mock), ACTION_COMMANDS);
  assert.match(infoLines(run.mock).join('\n'), /failed: selfview/);
  assert.equal(resets(run.mock).length, 1);
});

test('the report on the bus: v1 envelope, the trigger and the steps that were done, within the text limit', async () => {
  const run = await boot({ overrides: ALL_ON, status: DIRTY });
  await reset(run);
  const [record] = run.mock.recordsOf('message send').filter((r) => JSON.parse(r.args.Text).topic === 'room-reset/done');
  assert.deepEqual(JSON.parse(record.args.Text), { v: 1, from: 'Room_Reset', topic: 'room-reset/done', data: { trigger: 'standby', actions: NAMES } });
  assert.ok(record.args.Text.length <= 255);
  //the longest report there is
  const longest = JSON.stringify({ v: 1, from: 'Room_Reset', topic: 'room-reset/done', data: { trigger: 'bookingEnded', actions: NAMES } });
  assert.ok(longest.length <= 255, `${longest.length} characters`);
  assert.equal(published(run.mock).length, 1);
});

test('the time of the reset is stored for diagnostics', async () => {
  const run = await boot();
  await reset(run);
  const { lastReset } = run.mock.getStore('Room_Reset_Storage').Room_Reset;
  assert.equal(lastReset.trigger, 'standby');
  assert.match(lastReset.at, /^\d{4}-\d{2}-\d{2}T/);
});

test('a slow storage write does not hold back the next reset or the report', async () => {
  const run = await boot({ status: DIRTY });
  const save = run.mock.hold('macros macro save');
  await reset(run);
  assert.equal(save.arrivals, 1, 'the diagnostics write is waiting');
  assert.equal(resets(run.mock).length, 1, 'the report did not wait for the write');
  run.mock.setStatus(STANDBY, 'Off');
  await advance(run, 12000);
  run.mock.setStatus(STANDBY, 'Halfwake');
  await advance(run, 1000);
  assert.equal(resets(run.mock).length, 2, 'the second reset was not dropped');
  save.release();
});

test('the end of a call leaves the presentation while somebody is in the room; standby stops it', async () => {
  const run = await boot({ status: { ...DIRTY, [CALLS]: '1', [PRESENCE]: 'Yes' } });
  run.mock.setStatus(CALLS, '0');
  await advance(run, 15000);
  assert.ok(actionKeys(run.mock).includes('audio microphones unmute'), 'the rest of the reset runs');
  assert.ok(!actionKeys(run.mock).includes('presentation stop'));
  run.mock.setStatus(STANDBY, 'Halfwake');
  await advance(run, 60000);
  run.mock.setStatus(STANDBY, 'Standby');
  await advance(run, 5000);
  assert.ok(actionKeys(run.mock).includes('presentation stop'));
});

test('the end of a call stops the presentation when nobody is there, or when standby joins the wait', async () => {
  const empty = await boot({ status: { ...DIRTY, [CALLS]: '1', [PRESENCE]: 'No' } });
  empty.mock.setStatus(CALLS, '0');
  await advance(empty, 15000);
  assert.ok(actionKeys(empty.mock).includes('presentation stop'));
  cleanupAll();
  const joined = await boot({ status: { ...DIRTY, [CALLS]: '1', [PRESENCE]: 'Yes' } });
  joined.mock.setStatus(CALLS, '0');
  await advance(joined, 1000);
  joined.mock.setStatus(STANDBY, 'Halfwake');
  await advance(joined, 15000);
  assert.ok(actionKeys(joined.mock).includes('presentation stop'));
});
