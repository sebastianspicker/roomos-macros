import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { boot, advance, warnings, cleanupAll, PRIVACY, MUTE } from './helpers.js';
import { panelClicked, message } from '../support/macro-harness.js';
import { envelope, answering } from '../support/bus.js';
import { assertContract } from '../support/contract.js';

afterEach(cleanupAll);

const MIC = 'Audio Microphones Mute';
const CALLS = 'SystemUnit State NumberOfActiveCalls';
const muteCommands = (mock) => mock.commandsOf('audio microphones mute');

test('keepMutedAfterCall: muted in the call, the device unmutes at the end, the macro mutes again once', async () => {
  const run = await boot({ settings: { keepMutedAfterCall: true }, status: { [CALLS]: '1', [MIC]: 'On' } });
  run.mock.setStatus(CALLS, '0');
  await advance(run);
  assert.equal(muteCommands(run.mock).length, 0, 'waits for the device to unmute');
  run.mock.setStatus(MIC, 'Off');
  await advance(run);
  assert.equal(muteCommands(run.mock).length, 1);
  assert.equal(run.mock.getStatus(MIC), 'On');
  //only once
  run.mock.setStatus(MIC, 'Off');
  await advance(run);
  assert.equal(muteCommands(run.mock).length, 1);
  assertContract(run.mock, { prefix: 'prjMUTE_' });
});

test('keepMutedAfterCall: the device unmutes before the counter drops, the macro mutes at once', async () => {
  const run = await boot({ settings: { keepMutedAfterCall: true }, status: { [CALLS]: '1', [MIC]: 'On' } });
  run.mock.setStatus(MIC, 'Off');
  await advance(run, 1000);
  assert.equal(muteCommands(run.mock).length, 0, 'nothing while the call runs');
  run.mock.setStatus(CALLS, '0');
  await advance(run);
  assert.equal(muteCommands(run.mock).length, 1);
  assert.equal(run.mock.getStatus(MIC), 'On');
  //only once
  run.mock.setStatus(MIC, 'Off');
  await advance(run);
  assert.equal(muteCommands(run.mock).length, 1);
  assertContract(run.mock, { prefix: 'prjMUTE_' });
});

test('keepMutedAfterCall: an unmute more than 3 seconds before the call ended is left alone', async () => {
  const run = await boot({ settings: { keepMutedAfterCall: true }, status: { [CALLS]: '1', [MIC]: 'On' } });
  run.mock.setStatus(MIC, 'Off');
  await advance(run, 5000);
  run.mock.setStatus(CALLS, '0');
  await advance(run, 6000);
  assert.equal(muteCommands(run.mock).length, 0);
});

test('keepMutedAfterCall: never muted during the call, nothing happens in either order', async () => {
  const run = await boot({ settings: { keepMutedAfterCall: true }, status: { [CALLS]: '1' } });
  await advance(run, 1000);
  run.mock.setStatus(CALLS, '0');
  await advance(run, 6000);
  assert.equal(muteCommands(run.mock).length, 0);
  run.mock.setStatus(CALLS, '1');
  await advance(run);
  run.mock.setStatus(CALLS, '0');
  await advance(run, 6000);
  assert.equal(muteCommands(run.mock).length, 0);
});

test('keepMutedAfterCall: the call state is followed while the macro runs', async () => {
  const run = await boot({ settings: { keepMutedAfterCall: true } });
  run.mock.setStatus(CALLS, '1');
  await advance(run);
  run.mock.setStatus(MIC, 'On');
  await advance(run);
  run.mock.setStatus(CALLS, '0');
  await advance(run);
  run.mock.setStatus(MIC, 'Off');
  await advance(run);
  assert.equal(muteCommands(run.mock).length, 1);
});

test('keepMutedAfterCall: not muted at the end of the call, nothing happens', async () => {
  const run = await boot({ settings: { keepMutedAfterCall: true }, status: { [CALLS]: '1' } });
  run.mock.setStatus(CALLS, '0');
  await advance(run, 6000);
  run.mock.setStatus(MIC, 'On');
  await advance(run);
  run.mock.setStatus(MIC, 'Off');
  await advance(run);
  assert.equal(muteCommands(run.mock).length, 0);
});

test('keepMutedAfterCall: an unmute long after the call is left alone', async () => {
  const run = await boot({ settings: { keepMutedAfterCall: true }, status: { [CALLS]: '1', [MIC]: 'On' } });
  run.mock.setStatus(CALLS, '0');
  await advance(run, 6000);
  run.mock.setStatus(MIC, 'Off');
  await advance(run);
  assert.equal(muteCommands(run.mock).length, 0);
});

test('keepMutedAfterCall off (default): the macro does not mute again', async () => {
  const run = await boot({ status: { [CALLS]: '1', [MIC]: 'On' } });
  run.mock.setStatus(CALLS, '0');
  await advance(run);
  run.mock.setStatus(MIC, 'Off');
  await advance(run);
  assert.equal(muteCommands(run.mock).length, 0);
});

test('muteOnWake: waking from standby or halfwake mutes', async () => {
  const run = await boot({ settings: { muteOnWake: true }, status: { 'Standby State': 'Standby' } });
  run.mock.setStatus('Standby State', 'Off');
  await advance(run);
  assert.equal(muteCommands(run.mock).length, 1);
  assert.equal(run.mock.getStatus(MIC), 'On');
  run.mock.setStatus(MIC, 'Off');
  run.mock.setStatus('Standby State', 'Halfwake');
  await advance(run);
  assert.equal(muteCommands(run.mock).length, 1, 'Halfwake itself does not mute');
  run.mock.setStatus('Standby State', 'Off');
  await advance(run);
  assert.equal(muteCommands(run.mock).length, 2);
  assertContract(run.mock, { prefix: 'prjMUTE_' });
});

test('muteOnWake: waking during USB mode does not mute (the room microphones are the laptop\'s), after USB mode it does', async () => {
  const usbOn = answering({ 'usb-mode/state': { active: true } }, { from: 'USB_Mode_Version_2' });
  const run = await boot({ settings: { muteOnWake: true }, status: { 'Standby State': 'Standby' }, extraCommands: usbOn });
  run.mock.setStatus('Standby State', 'Off');
  await advance(run);
  assert.equal(muteCommands(run.mock).length, 0, 'not muted during USB mode');
  message(run.mock, envelope('usb-mode/state', { active: false }, 'USB_Mode_Version_2'));
  run.mock.setStatus('Standby State', 'Halfwake');
  await advance(run);
  run.mock.setStatus('Standby State', 'Off');
  await advance(run);
  assert.equal(muteCommands(run.mock).length, 1, 'muted on wake once USB mode is off');
});

test('muteOnWake off (default): waking does not mute', async () => {
  const run = await boot({ status: { 'Standby State': 'Standby' } });
  run.mock.setStatus('Standby State', 'Off');
  await advance(run);
  assert.equal(muteCommands(run.mock).length, 0);
});

test('the upstream panel soft-mute is removed, other panels stay', async () => {
  const panels = [{ PanelId: 'soft-mute', Name: 'Soft mute' }, { PanelId: 'panel_1', Name: 'Other' }];
  const run = await boot({ panels });
  assert.equal(run.mock.panels.has('soft-mute'), false);
  assert.equal(run.mock.panels.has('panel_1'), true);
  assert.deepEqual(run.mock.commandsOf('userinterface extensions panel remove').map((c) => c.args.PanelId), ['soft-mute']);
  assertContract(run.mock, { prefix: 'prjMUTE_' });
});

test('without the upstream panel nothing is removed; removeUpstreamPanel false keeps it', async () => {
  const none = await boot({ panels: [{ PanelId: 'panel_1', Name: 'Other' }] });
  assert.equal(none.mock.commandsOf('userinterface extensions panel remove').length, 0);
  cleanupAll();
  const kept = await boot({ settings: { removeUpstreamPanel: false }, panels: [{ PanelId: 'soft-mute', Name: 'Soft mute' }] });
  assert.equal(kept.mock.panels.has('soft-mute'), true);
});

test('the macro never ends with an unhandled rejection when everything fails', async () => {
  const run = await boot({ settings: { keepMutedAfterCall: true, muteOnWake: true, privacy: { enabled: true } } });
  run.mock.failCommand('audio microphones mute');
  run.mock.failCommand('audio microphones togglemute');
  run.mock.failCommand('userinterface extensions panel update');
  run.mock.failCommand('userinterface extensions panel save');
  run.mock.failCommand('video input mainvideo mute');
  run.mock.failCommand('conference donotdisturb activate');
  run.mock.failCommand('userinterface message alert display');
  run.mock.setStatus(MIC, 'On');
  run.mock.setStatus('Standby State', 'Standby');
  await advance(run);
  panelClicked(run.mock, PRIVACY);
  panelClicked(run.mock, MUTE);
  run.mock.setStatus('Standby State', 'Off');
  await advance(run, 10000);
  assert.equal(run.mock.commandsOf('userinterface message alert display').length, 2, 'the mute click and the privacy click show an alert');
  assert.ok(warnings(run.mock).length > 0);
  assert.deepEqual(run.mock.unhandled, []);
  assert.deepEqual(run.mock.timerErrors, []);
});

test('a flag that is not true or false falls back to its default with a warning: the text "false" does not switch it on', async () => {
  const run = await boot({ settings: { keepMutedAfterCall: 'false', muteOnWake: 'false', muteOnCallStart: 'false', removeUpstreamPanel: 'no' }, status: { [CALLS]: '1', [MIC]: 'On' } });
  const lines = warnings(run.mock).map((entry) => entry.args[0].Message);
  for (const key of ['keepMutedAfterCall', 'muteOnWake', 'muteOnCallStart', 'removeUpstreamPanel']) {
    assert.equal(lines.filter((line) => line.includes(`${key} must be true or false`)).length, 1, key);
  }
  run.mock.setStatus(MIC, 'Off');
  run.mock.setStatus(CALLS, '0');
  await advance(run, 1000);
  assert.equal(muteCommands(run.mock).length, 0, 'keepMutedAfterCall is off');
});
