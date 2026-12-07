import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { boot, restart, advance, shown, variant, warnings, cleanupAll, MUTE, PRIVACY, STORAGE, NAME } from './helpers.js';
import { panelClicked, message } from '../support/macro-harness.js';
import { assertContract } from '../support/contract.js';

afterEach(cleanupAll);

const PRIVACY_ON = { enabled: true };
const MIC = 'Audio Microphones Mute';
const VIDEO = 'Video Input MainVideoMute';
const DND = 'Conference DoNotDisturb';
const sent = (mock) => mock.recordsOf('message send').map((r) => JSON.parse(r.args.Text));
const privacyMessages = (mock) => sent(mock).filter((m) => m.topic === 'privacy/state');

test('privacy is off by default: no second button', async () => {
  const { mock } = await boot();
  assert.equal(mock.panelXml.has(PRIVACY), false);
  assert.equal(mock.recordsOf('message send').length, 0);
});

test('privacy on and off round trip', async () => {
  const run = await boot({ settings: { privacy: PRIVACY_ON } });
  assert.deepEqual(shown(run.mock, PRIVACY), { name: 'Privacy', color: '#148579' });
  panelClicked(run.mock, PRIVACY);
  await advance(run);
  assert.equal(run.mock.getStatus(MIC), 'On');
  assert.equal(run.mock.getStatus(VIDEO), 'On');
  assert.equal(run.mock.getStatus(DND), 'Active');
  assert.deepEqual(run.mock.commandsOf('conference donotdisturb activate').map((c) => c.args), [{ Timeout: 1440 }]);
  assert.deepEqual(shown(run.mock, PRIVACY), { name: 'Privacy on', color: '#d43b52' });
  assert.deepEqual(shown(run.mock, MUTE), { name: 'Microphone off', color: '#d43b52' });
  panelClicked(run.mock, PRIVACY);
  await advance(run);
  assert.equal(run.mock.getStatus(MIC), 'Off');
  assert.equal(run.mock.getStatus(VIDEO), 'Off');
  assert.equal(run.mock.getStatus(DND), 'Inactive');
  assert.deepEqual(shown(run.mock, PRIVACY), { name: 'Privacy', color: '#148579' });
  assertContract(run.mock, { prefix: 'prjMUTE_' });
});

test('muteVideo and doNotDisturb can be switched off', async () => {
  const run = await boot({ settings: { privacy: { enabled: true, muteVideo: false, doNotDisturb: false } } });
  panelClicked(run.mock, PRIVACY);
  await advance(run);
  assert.equal(run.mock.getStatus(MIC), 'On');
  assert.equal(run.mock.getStatus(VIDEO), 'Off');
  assert.equal(run.mock.getStatus(DND), 'Inactive');
});

test('what was already on stays on when privacy ends', async () => {
  const run = await boot({ settings: { privacy: PRIVACY_ON }, status: { [DND]: 'Active', [MIC]: 'On' } });
  panelClicked(run.mock, PRIVACY);
  await advance(run);
  assert.equal(run.mock.commandsOf('conference donotdisturb activate').length, 0);
  assert.equal(run.mock.commandsOf('audio microphones mute').length, 0);
  panelClicked(run.mock, PRIVACY);
  await advance(run);
  assert.equal(run.mock.getStatus(DND), 'Active');
  assert.equal(run.mock.getStatus(MIC), 'On');
  assert.equal(run.mock.getStatus(VIDEO), 'Off');
  assert.equal(run.mock.commandsOf('conference donotdisturb deactivate').length, 0);
});

test('the privacy state survives a restart and off still undoes it', async () => {
  const first = await boot({ settings: { privacy: PRIVACY_ON }, status: { [DND]: 'Active' } });
  panelClicked(first.mock, PRIVACY);
  await advance(first);
  assert.deepEqual(first.mock.getStore(STORAGE)[NAME].privacy, { active: true, mic: true, video: true, dnd: false });
  const second = await restart(first);
  assert.deepEqual(shown(second.mock, PRIVACY), { name: 'Privacy on', color: '#d43b52' });
  assertContract(second.mock, { prefix: 'prjMUTE_' });
  panelClicked(second.mock, PRIVACY);
  await advance(second);
  assert.equal(second.mock.getStatus(MIC), 'Off');
  assert.equal(second.mock.getStatus(VIDEO), 'Off');
  assert.equal(second.mock.getStatus(DND), 'Active', 'the DND that was active before privacy stays');
  assert.equal(second.mock.getStore(STORAGE)[NAME].privacy.active, false);
});

test('the state is published on the bus and a query is answered', async () => {
  const run = await boot({ settings: { privacy: PRIVACY_ON } });
  assert.deepEqual(privacyMessages(run.mock).map((m) => m.data), [{ active: false }]);
  panelClicked(run.mock, PRIVACY);
  await advance(run);
  const messages = privacyMessages(run.mock);
  assert.deepEqual(messages[messages.length - 1], { v: 1, from: NAME, topic: 'privacy/state', data: { active: true } });
  const before = privacyMessages(run.mock).length;
  await advance(run, 2000);
  message(run.mock, JSON.stringify({ v: 1, from: 'Room_Reset', topic: '$query', data: { topic: 'privacy/state' } }));
  await advance(run);
  const after = privacyMessages(run.mock);
  assert.equal(after.length, before + 1);
  assert.deepEqual(after[after.length - 1].data, { active: true });
});

test('a failing step is reported and not remembered as changed', async () => {
  const run = await boot({ settings: { privacy: PRIVACY_ON } });
  run.mock.failCommand('conference donotdisturb activate');
  panelClicked(run.mock, PRIVACY);
  await advance(run);
  assert.deepEqual(run.mock.getStore(STORAGE)[NAME].privacy, { active: true, mic: true, video: true, dnd: false });
  assert.equal(run.mock.ui.filter((u) => u.kind === 'alert display').length, 1);
  assert.deepEqual(run.mock.unhandled, []);
});

test('privacy switched off in the configuration while active: it is ended and its button is removed', async () => {
  const run = await boot({ settings: { privacy: PRIVACY_ON } });
  panelClicked(run.mock, PRIVACY);
  await advance(run);
  assert.equal(run.mock.getStatus(DND), 'Active');
  const again = await restart(run, { file: variant({ privacy: { enabled: false } }) });
  await advance(again);
  assert.equal(again.mock.getStatus(MIC), 'Off');
  assert.equal(again.mock.getStatus(VIDEO), 'Off');
  assert.equal(again.mock.getStatus(DND), 'Inactive');
  assert.equal(again.mock.panels.has(PRIVACY), false);
  assert.equal(again.mock.getStore(STORAGE)[NAME].privacy.active, false);
  assert.deepEqual(sent(again.mock).map((m) => m.data), [{ active: false }], 'published once');
  assertContract(again.mock, { prefix: 'prjMUTE_', allowLogs: [/still active, it is ended/] });
});

test('a failing microphone step is not undone and the other steps are', async () => {
  const run = await boot({ settings: { privacy: PRIVACY_ON } });
  run.mock.failCommand('audio microphones mute');
  panelClicked(run.mock, PRIVACY);
  await advance(run);
  assert.deepEqual(run.mock.getStore(STORAGE)[NAME].privacy, { active: true, mic: false, video: true, dnd: true });
  assert.equal(run.mock.ui.filter((u) => u.kind === 'alert display').length, 1);
  assert.equal(run.mock.getStatus(VIDEO), 'On');
  assert.equal(run.mock.getStatus(DND), 'Active');
  run.mock.clearFailures();
  panelClicked(run.mock, PRIVACY);
  await advance(run);
  assert.equal(run.mock.commandsOf('audio microphones unmute').length, 0, 'the microphones are left alone');
  assert.equal(run.mock.getStatus(VIDEO), 'Off');
  assert.equal(run.mock.getStatus(DND), 'Inactive');
  assert.equal(run.mock.getStore(STORAGE)[NAME].privacy.active, false);
});

test('a restart in the middle of turning privacy on applies the missing steps', async () => {
  const first = await boot({ settings: { privacy: PRIVACY_ON } });
  first.mock.hold('audio microphones mute');
  panelClicked(first.mock, PRIVACY);
  await advance(first, 100);
  assert.deepEqual(first.mock.getStore(STORAGE)[NAME].privacy, { active: true, mic: true, video: true, dnd: true });
  assert.equal(first.mock.getStatus(MIC), 'Off');
  const second = await restart(first);
  assert.equal(second.mock.getStatus(MIC), 'On');
  assert.equal(second.mock.getStatus(VIDEO), 'On');
  assert.equal(second.mock.getStatus(DND), 'Active');
  assert.deepEqual(second.mock.commandsOf('conference donotdisturb activate').map((c) => c.args), [{ Timeout: 1440 }]);
  assert.deepEqual(shown(second.mock, PRIVACY), { name: 'Privacy on', color: '#d43b52' });
  panelClicked(second.mock, PRIVACY);
  await advance(second);
  assert.equal(second.mock.getStatus(MIC), 'Off');
  assert.equal(second.mock.getStatus(VIDEO), 'Off');
  assert.equal(second.mock.getStatus(DND), 'Inactive');
});

test('a restart after the microphones were muted but before the video: the rest is applied', async () => {
  const first = await boot({ settings: { privacy: PRIVACY_ON } });
  first.mock.hold('video input mainvideo mute');
  panelClicked(first.mock, PRIVACY);
  await advance(first, 100);
  const second = await restart(first);
  assert.equal(second.mock.getStatus(VIDEO), 'On');
  assert.equal(second.mock.getStatus(DND), 'Active');
  assert.equal(second.mock.commandsOf('audio microphones mute').length, 0, 'the microphones were muted already');
});

test('the mute button during privacy ends privacy and undoes video and Do Not Disturb', async () => {
  const run = await boot({ settings: { privacy: PRIVACY_ON } });
  panelClicked(run.mock, PRIVACY);
  await advance(run);
  assert.equal(run.mock.getStatus(MIC), 'On');
  panelClicked(run.mock, MUTE);
  await advance(run);
  assert.equal(run.mock.getStatus(MIC), 'Off');
  assert.equal(run.mock.getStatus(VIDEO), 'Off');
  assert.equal(run.mock.getStatus(DND), 'Inactive');
  assert.equal(run.mock.commandsOf('audio microphones unmute').length, 0);
  assert.deepEqual(shown(run.mock, PRIVACY), { name: 'Privacy', color: '#148579' });
  assert.deepEqual(shown(run.mock, MUTE), { name: 'Microphone on', color: '#148579' });
  const messages = privacyMessages(run.mock);
  assert.deepEqual(messages[messages.length - 1].data, { active: false });
  assert.deepEqual(run.mock.getStore(STORAGE)[NAME].privacy, { active: false, mic: false, video: false, dnd: false });
  assert.ok(run.mock.logs.some((l) => l.level === 'info' && JSON.stringify(l.args).includes('privacy mode ends')));
  assert.deepEqual(run.mock.unhandled, []);
});

test('Do Not Disturb running out only clears its flag, privacy stays on', async () => {
  const run = await boot({ settings: { privacy: PRIVACY_ON } });
  panelClicked(run.mock, PRIVACY);
  await advance(run);
  run.mock.setStatus(DND, 'Inactive');
  await advance(run);
  assert.deepEqual(run.mock.getStore(STORAGE)[NAME].privacy, { active: true, mic: true, video: true, dnd: false });
  assert.deepEqual(shown(run.mock, PRIVACY), { name: 'Privacy on', color: '#d43b52' });
  panelClicked(run.mock, PRIVACY);
  await advance(run);
  assert.equal(run.mock.commandsOf('conference donotdisturb deactivate').length, 0);
  assert.equal(run.mock.getStatus(MIC), 'Off');
  assert.equal(run.mock.getStatus(VIDEO), 'Off');
});

test('the video unmuted from outside only clears its flag, privacy stays on', async () => {
  const run = await boot({ settings: { privacy: PRIVACY_ON } });
  panelClicked(run.mock, PRIVACY);
  await advance(run);
  run.mock.setStatus(VIDEO, 'Off');
  await advance(run);
  assert.deepEqual(run.mock.getStore(STORAGE)[NAME].privacy, { active: true, mic: true, video: false, dnd: true });
  panelClicked(run.mock, PRIVACY);
  await advance(run);
  assert.equal(run.mock.commandsOf('video input mainvideo unmute').length, 0);
  assert.equal(run.mock.getStatus(DND), 'Inactive');
});

test('retire: a failing Deactivate keeps the state, a later start with a working Deactivate clears it', async () => {
  const run = await boot({ settings: { privacy: PRIVACY_ON } });
  panelClicked(run.mock, PRIVACY);
  await advance(run);
  const off = variant({ privacy: { enabled: false } });
  const failing = await restart(run, {
    file: off,
    extraCommands: { 'conference donotdisturb deactivate': () => Promise.reject(new Error('Deactivate failed')) }
  });
  await advance(failing);
  assert.deepEqual(failing.mock.getStore(STORAGE)[NAME].privacy, { active: true, mic: true, video: true, dnd: true });
  assert.equal(failing.mock.panels.has(PRIVACY), false, 'the button is removed anyway');
  assert.equal(failing.mock.commandsOf('userinterface message alert display').length, 1);
  assert.ok(failing.mock.logs.some((l) => l.level === 'error' && JSON.stringify(l.args).includes('could not be ended completely')));
  assert.equal(sent(failing.mock).length, 0, 'nothing is published');
  const again = await restart(failing, { file: off });
  await advance(again);
  assert.equal(again.mock.getStatus(DND), 'Inactive');
  assert.equal(again.mock.getStore(STORAGE)[NAME].privacy.active, false);
  assert.deepEqual(sent(again.mock).map((m) => m.data), [{ active: false }]);
});

test('privacy that is not an object: a warning, no privacy button, the mute button works', async () => {
  const run = await boot({ settings: { privacy: null } });
  assert.equal(run.mock.panelXml.has(PRIVACY), false);
  assert.equal(warnings(run.mock).filter((l) => JSON.stringify(l.args).includes('privacy must be an object')).length, 1);
  panelClicked(run.mock, MUTE);
  await advance(run);
  assert.equal(run.mock.getStatus(MIC), 'On');
  assert.deepEqual(shown(run.mock, MUTE), { name: 'Microphone off', color: '#d43b52' });
  assert.deepEqual(run.mock.unhandled, []);
});

test('privacy: a step that fails on the way out stays owned by privacy, the others are undone', async () => {
  const run = await boot({ settings: { privacy: { enabled: true } } });
  panelClicked(run.mock, 'prjMUTE_privacy');
  await advance(run);
  assert.deepEqual(run.mock.getStore(STORAGE)[NAME].privacy, { active: true, mic: true, video: true, dnd: true });
  run.mock.failCommand('conference donotdisturb deactivate');
  panelClicked(run.mock, 'prjMUTE_privacy');
  await advance(run);
  assert.equal(run.mock.getStatus('Audio Microphones Mute'), 'Off');
  assert.equal(run.mock.getStatus('Video Input MainVideoMute'), 'Off');
  assert.deepEqual(run.mock.getStore(STORAGE)[NAME].privacy, { active: true, mic: false, video: false, dnd: true });
  assert.equal(run.mock.ui.filter((u) => u.kind === 'alert display').length, 1);
  run.mock.clearFailures();
  panelClicked(run.mock, 'prjMUTE_privacy');
  await advance(run);
  assert.equal(run.mock.getStatus('Conference DoNotDisturb'), 'Inactive');
  assert.deepEqual(run.mock.getStore(STORAGE)[NAME].privacy.active, false);
});

test('a status that cannot be read counts as not set: the video mute and Do Not Disturb are sent', async () => {
  const run = await boot({ settings: { privacy: PRIVACY_ON } });
  run.mock.failStatus(VIDEO);
  run.mock.failStatus(DND);
  panelClicked(run.mock, PRIVACY);
  await advance(run);
  assert.equal(run.mock.commandsOf('video input mainvideo mute').length, 1);
  assert.equal(run.mock.commandsOf('conference donotdisturb activate').length, 1);
});

test('a privacy block without muteVideo and doNotDisturb (null) mutes the video and activates Do Not Disturb', async () => {
  const run = await boot({ settings: { privacy: { enabled: true, muteVideo: null, doNotDisturb: null } } });
  panelClicked(run.mock, PRIVACY);
  await advance(run);
  assert.equal(run.mock.getStatus(VIDEO), 'On');
  assert.equal(run.mock.getStatus(DND), 'Active');
});

test('Do Not Disturb that privacy set is renewed before its 24 h timeout runs out, and no more once privacy ends', async () => {
  const run = await boot({ settings: { privacy: PRIVACY_ON } });
  const activations = () => run.mock.commandsOf('conference donotdisturb activate').length;
  panelClicked(run.mock, PRIVACY);
  await advance(run);
  assert.equal(activations(), 1);
  await advance(run, 23 * 3600000 + 1000);
  assert.equal(activations(), 2, 'renewed within 24 h');
  await advance(run, 23 * 3600000);
  assert.equal(activations(), 3);
  panelClicked(run.mock, PRIVACY);
  await advance(run);
  await advance(run, 24 * 3600000);
  assert.equal(activations(), 3, 'not renewed after privacy ended');
  assert.equal(run.mock.getStatus(DND), 'Inactive');
});
