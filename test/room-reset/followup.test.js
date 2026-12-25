import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  boot, advance, cleanupAll, resets, infoLines, actionKeys, fromPeer, promptResponse, hold,
  CALLS, STANDBY, DIRTY, PANEL, FEEDBACK, NAME, STORAGE, ACTION_COMMANDS
} from './helpers.js';
import { message } from '../support/macro-harness.js';
import { assertContract } from '../support/contract.js';

afterEach(cleanupAll);

const INPROGRESS = 'SystemUnit State NumberOfInProgressCalls';
const BUTTON = { triggers: { button: true } };
const alerts = (mock) => mock.ui.filter((entry) => entry.kind === 'alert display');
const usb = (run, active) => fromPeer(run.mock, 'usb-mode/state', { active });
const privacy = (run, active) => fromPeer(run.mock, 'privacy/state', { active });

// --- A reset that a peer held back runs when the peer is done ---------------------------------------------------------

test('a reset skipped for USB mode runs after USB mode ended, after the debounce', async () => {
  const run = await boot({ status: DIRTY });
  usb(run, true);
  await advance(run);
  run.mock.setStatus(STANDBY, 'Halfwake');
  await advance(run, 5000);
  assert.equal(resets(run.mock).length, 0);
  usb(run, false);
  await advance(run, 9000);
  assert.equal(resets(run.mock).length, 0, 'USB mode is given time to restore');
  await advance(run, 2000);
  assert.deepEqual(resets(run.mock).map((m) => m.data.trigger), ['standby']);
  assert.equal(run.mock.getStatus('Audio Microphones Mute'), 'Off');
  //it ran once: ending USB mode again resets nothing
  usb(run, true);
  await advance(run);
  usb(run, false);
  await advance(run, 60000);
  assert.equal(resets(run.mock).length, 1);
  assertContract(run.mock, { prefix: 'prjRR_' });
});

test('USB mode ending without a skipped trigger resets nothing', async () => {
  const run = await boot({ status: DIRTY });
  usb(run, true);
  await advance(run);
  usb(run, false);
  await advance(run, 60000);
  assert.equal(resets(run.mock).length, 0);
  assert.deepEqual(actionKeys(run.mock), []);
});

test('only the latest skipped trigger is kept', async () => {
  const run = await boot({ status: { ...DIRTY, [CALLS]: '1' } });
  usb(run, true);
  await advance(run);
  run.mock.setStatus(STANDBY, 'Halfwake');
  await advance(run, 1000);
  run.mock.setStatus(CALLS, '0');
  await advance(run, 12000);
  usb(run, false);
  await advance(run, 12000);
  assert.deepEqual(resets(run.mock).map((m) => m.data.trigger), ['callEnded']);
});

test('with both USB mode and privacy active the reset waits for both', async () => {
  const run = await boot({ status: DIRTY });
  usb(run, true);
  privacy(run, true);
  await advance(run);
  run.mock.setStatus(STANDBY, 'Halfwake');
  await advance(run, 1000);
  usb(run, false);
  await advance(run, 30000);
  assert.equal(resets(run.mock).length, 0, 'privacy is still on');
  privacy(run, false);
  await advance(run, 11000);
  assert.deepEqual(resets(run.mock).map((m) => m.data.trigger), ['standby']);
});

test('the deferred reset still never runs in a call', async () => {
  const run = await boot({ status: DIRTY });
  usb(run, true);
  await advance(run);
  run.mock.setStatus(STANDBY, 'Halfwake');
  await advance(run, 1000);
  usb(run, false);
  run.mock.setStatus(CALLS, '1');
  await advance(run, 30000);
  assert.equal(resets(run.mock).length, 0);
});

test('a reset by another trigger clears the deferred one', async () => {
  const run = await boot({ overrides: { ...BUTTON }, status: DIRTY });
  usb(run, true);
  await advance(run);
  run.mock.setStatus(STANDBY, 'Halfwake');
  await advance(run, 1000);
  usb(run, false);
  await advance(run, 5000);
  promptResponse(run.mock, FEEDBACK, '2');
  await advance(run, 100);
  assert.deepEqual(resets(run.mock).map((m) => m.data.trigger), ['button']);
  await advance(run, 60000);
  assert.deepEqual(resets(run.mock).map((m) => m.data.trigger), ['button'], 'the standby reset is not run on top of it');
});

// --- Checks during the run -----------------------------------------------------------------------------------------------

test('a call that starts between two steps stops the rest; nothing is stored or published', async () => {
  const run = await boot({ status: DIRTY });
  run.mock.after('presentation stop', (mock) => mock.setStatus(CALLS, '1'));
  run.mock.setStatus(STANDBY, 'Halfwake');
  await advance(run, 5000);
  assert.deepEqual(actionKeys(run.mock), ['presentation stop']);
  assert.match(infoLines(run.mock).join('\n'), /Room reset \(standby\) stopped after 1 steps: a call is running/);
  assert.equal(resets(run.mock).length, 0);
  assert.equal(run.mock.getStore(STORAGE)[NAME]?.lastReset, undefined);
  assert.equal(run.mock.getStatus('Audio Microphones Mute'), 'On');
  assert.deepEqual(run.mock.unhandled, []);
});

test('a peer that becomes active mid-run stops the rest, and the reset is deferred', async () => {
  const run = await boot({ status: DIRTY });
  run.mock.after('video selfview set', (mock) => fromPeer(mock, 'usb-mode/state', { active: true }));
  run.mock.setStatus(STANDBY, 'Halfwake');
  await advance(run, 5000);
  assert.deepEqual(actionKeys(run.mock), ['presentation stop', 'video selfview set']);
  assert.match(infoLines(run.mock).join('\n'), /stopped after 2 steps: USB mode is active/);
  assert.equal(resets(run.mock).length, 0);
  assert.equal(run.mock.getStore(STORAGE)[NAME]?.lastReset, undefined);
  usb(run, false);
  await advance(run, 11000);
  assert.deepEqual(resets(run.mock).map((m) => m.data.trigger), ['standby']);
  assert.equal(run.mock.getStatus('Audio Microphones Mute'), 'Off');
});

test('a call in progress (dialling, ringing) blocks a reset', async () => {
  const run = await boot({ status: { ...DIRTY, [INPROGRESS]: '1' } });
  run.mock.setStatus(STANDBY, 'Halfwake');
  await advance(run, 5000);
  assert.equal(resets(run.mock).length, 0);
  assert.match(infoLines(run.mock).join('\n'), /skipped: a call is running/);
  assert.deepEqual(actionKeys(run.mock), []);
  run.mock.setStatus(INPROGRESS, '0');
  run.mock.setStatus(STANDBY, 'Off');
  await advance(run, 1000);
  run.mock.setStatus(STANDBY, 'Halfwake');
  await advance(run, 1000);
  assert.equal(resets(run.mock).length, 1);
});

test('a call that starts to ring between two steps stops the rest', async () => {
  const run = await boot({ status: { ...DIRTY, [INPROGRESS]: '0' } });
  run.mock.after('presentation stop', (mock) => mock.setStatus(INPROGRESS, '1'));
  run.mock.setStatus(STANDBY, 'Halfwake');
  await advance(run, 5000);
  assert.deepEqual(actionKeys(run.mock), ['presentation stop']);
  assert.equal(resets(run.mock).length, 0);
});

test('a device without NumberOfInProgressCalls resets as before', async () => {
  const run = await boot({ status: DIRTY });
  run.mock.setStatus(STANDBY, 'Halfwake');
  await advance(run, 1000);
  assert.deepEqual(actionKeys(run.mock), ACTION_COMMANDS.filter((key) => ['presentation stop', 'video selfview set', 'video input mainvideo unmute', 'audio volume set', 'audio microphones unmute', 'conference donotdisturb deactivate', 'userinterface webview clear'].includes(key)));
});

test('calls in progress that cannot be read count as busy: nothing is reset, logged at info', async () => {
  const run = await boot({ status: { ...DIRTY, [INPROGRESS]: '0' } });
  run.mock.failStatus(INPROGRESS, new Error('device busy'));
  run.mock.setStatus(STANDBY, 'Halfwake');
  await advance(run, 5000);
  assert.equal(resets(run.mock).length, 0);
  assert.deepEqual(actionKeys(run.mock), []);
  assert.match(infoLines(run.mock).join('\n'), /Room reset \(standby\) skipped: the number of calls cannot be read/);
});

test('without xapi.doc the status of calls in progress decides: missing resets, a call in progress blocks', async () => {
  const missing = await boot({ status: DIRTY });
  missing.mock.doc = undefined;
  missing.mock.setStatus(STANDBY, 'Halfwake');
  await advance(missing, 1000);
  assert.equal(resets(missing.mock).length, 1, 'no such status: reset as before');
  cleanupAll();
  const dialling = await boot({ status: { ...DIRTY, [INPROGRESS]: '1' } });
  dialling.mock.doc = undefined;
  dialling.mock.setStatus(STANDBY, 'Halfwake');
  await advance(dialling, 5000);
  assert.equal(resets(dialling.mock).length, 0, 'a call in progress blocks the reset');
  assert.deepEqual(actionKeys(dialling.mock), []);
});

// --- The button says why nothing happened ----------------------------------------------------------------------------------

test('the button: a refused reset shows an alert for 5 seconds with the reason', async () => {
  const cases = [
    ['a call', { [CALLS]: '1' }, null, 'Not reset: a call is running.'],
    ['USB mode', {}, () => ['usb-mode/state', { active: true }], 'Not reset: laptop mode is on.'],
    ['privacy', {}, () => ['privacy/state', { active: true }], 'Not reset: privacy is on.']
  ];
  for (const [label, status, peer, text] of cases) {
    const run = await boot({ overrides: BUTTON, status: { ...DIRTY, ...status } });
    if (peer) {
      fromPeer(run.mock, ...peer());
      await advance(run);
    }
    promptResponse(run.mock, FEEDBACK, '2');
    await advance(run, 1000);
    assert.deepEqual(alerts(run.mock).map((a) => a.args), [{ Title: 'Reset room', Text: text, Duration: 5 }], label);
    assert.equal(resets(run.mock).length, 0, label);
    cleanupAll();
  }
});

test('the button: a reset that is already running, and a stopped one, say so', async () => {
  const run = await boot({ overrides: BUTTON, status: DIRTY });
  const wait = hold(run.mock, 'userinterface webview clear');
  promptResponse(run.mock, FEEDBACK, '2');
  await advance(run, 100);
  promptResponse(run.mock, FEEDBACK, '2');
  await advance(run, 100);
  assert.deepEqual(alerts(run.mock).map((a) => a.args.Text), ['A reset is already running.']);
  wait.release();
  await advance(run, 1000);
  assert.equal(resets(run.mock).length, 1);
  cleanupAll();

  const stopped = await boot({ overrides: BUTTON, status: DIRTY });
  stopped.mock.after('presentation stop', (mock) => mock.setStatus(CALLS, '1'));
  promptResponse(stopped.mock, FEEDBACK, '2');
  await advance(stopped, 1000);
  assert.deepEqual(alerts(stopped.mock).map((a) => a.args.Text), ['The reset was stopped because the room is in use.']);
});

test('the button: the alert is in German on a German device', async () => {
  const run = await boot({ overrides: BUTTON, config: { 'UserInterface Language': 'German' }, status: { [CALLS]: '1' } });
  promptResponse(run.mock, FEEDBACK, '2');
  await advance(run, 1000);
  assert.deepEqual(alerts(run.mock).map((a) => a.args), [{ Title: 'Raum zurücksetzen', Text: 'Nicht zurückgesetzt: Ein Anruf läuft.', Duration: 5 }]);
});

test('automatic triggers show no alert when they are refused', async () => {
  const run = await boot({ overrides: BUTTON, status: { ...DIRTY, [CALLS]: '1' } });
  run.mock.setStatus(STANDBY, 'Halfwake');
  await advance(run, 5000);
  usb(run, true);
  await advance(run, 1000);
  assert.equal(alerts(run.mock).length, 0);
  assert.ok(run.mock.panelXml.has(PANEL));
});

// --- Start and bus data -----------------------------------------------------------------------------------------------------

test('a device language that cannot be read: English texts, the triggers still work', async () => {
  const run = await boot({ overrides: BUTTON, config: { 'UserInterface Language': undefined }, status: DIRTY });
  assert.match(run.mock.panelXml.get(PANEL), /<Name>Reset room<\/Name>/);
  run.mock.setStatus(STANDBY, 'Halfwake');
  await advance(run, 1000);
  assert.equal(resets(run.mock).length, 1);
  assertContract(run.mock, { prefix: 'prjRR_', allowLogs: [/UserInterface Language/] });
});

test('bus data with a __proto__ key is ignored and blocks nothing', async () => {
  const run = await boot({ status: DIRTY });
  message(run.mock, '{"v":1,"from":"Fake_Sender","topic":"usb-mode/state","data":{"__proto__":{"active":false},"active":true}}');
  message(run.mock, '{"v":1,"from":"Fake_Sender","topic":"privacy/state","data":{"active":true,"x":{"__proto__":{}}}}');
  await advance(run);
  run.mock.setStatus(STANDBY, 'Halfwake');
  await advance(run, 1000);
  assert.equal(resets(run.mock).length, 1, 'neither message counted');
  assert.deepEqual(run.mock.unhandled, []);
});

// --- A trigger from long ago -------------------------------------------------------------------------------------------
async function endOfLongUsbMode(status) {
  const run = await boot({ status: DIRTY });
  usb(run, true);
  await advance(run);
  run.mock.setStatus(STANDBY, 'Halfwake');
  await advance(run, 90 * 60000);
  run.mock.setStatus(STANDBY, 'Off');
  for (const [path, value] of Object.entries(status)) run.mock.setStatus(path, value);
  usb(run, false);
  await advance(run, 60000);
  return run;
}
const PRESENTATION = 'Conference Presentation LocalInstance';
const PRESENCE = 'RoomAnalytics PeoplePresence';

test('a trigger that was skipped long ago does not reset a room that is in use', async () => {
  for (const status of [{ [PRESENCE]: 'Yes', [PRESENTATION]: [] }, { [PRESENCE]: 'Unknown', [PRESENTATION]: [] }, { [PRESENCE]: 'No', [PRESENTATION]: [{ Source: '2' }] }]) {
    const run = await endOfLongUsbMode(status);
    assert.equal(resets(run.mock).length, 0, JSON.stringify(status));
    assert.ok(infoLines(run.mock).some((line) => /90 minutes ago is dropped/.test(line)));
    //it does not come back
    usb(run, true);
    await advance(run);
    usb(run, false);
    await advance(run, 60000);
    assert.equal(resets(run.mock).length, 0);
    cleanupAll();
  }
});

test('a trigger that was skipped long ago still resets an empty room', async () => {
  const run = await endOfLongUsbMode({ [PRESENCE]: 'No', [PRESENTATION]: [] });
  assert.deepEqual(resets(run.mock).map((m) => m.data.trigger), ['standby']);
});

test('standby right after a call end that kept the slides still stops them; another call end does not reset again', async () => {
  const run = await boot({ status: { ...DIRTY, [CALLS]: '1', 'RoomAnalytics PeoplePresence': 'Yes' } });
  run.mock.setStatus(CALLS, '0');
  await advance(run, 11000);
  assert.deepEqual(resets(run.mock).map((m) => m.data.trigger), ['callEnded']);
  assert.equal(run.mock.commandsOf('presentation stop').length, 0);
  run.mock.setStatus(STANDBY, 'Standby');
  await advance(run, 1000);
  assert.deepEqual(resets(run.mock).map((m) => m.data.trigger), ['callEnded', 'standby']);
  assert.equal(run.mock.commandsOf('presentation stop').length, 1);
  run.mock.setStatus(STANDBY, 'Off');
  run.mock.setStatus(STANDBY, 'Standby');
  await advance(run, 1000);
  assert.equal(resets(run.mock).length, 2, 'the debounce holds again');
});

test('halfwake on the way down (after EnteringStandby) resets, halfwake after Standby does not', async () => {
  const run = await boot({ status: DIRTY });
  run.mock.setStatus(STANDBY, 'EnteringStandby');
  run.mock.setStatus(STANDBY, 'Halfwake');
  await advance(run, 1000);
  assert.equal(resets(run.mock).length, 1);
  run.mock.setStatus(STANDBY, 'Standby');
  await advance(run, 30000);
  const before = resets(run.mock).length;
  run.mock.setStatus(STANDBY, 'Halfwake');
  await advance(run, 30000);
  assert.equal(resets(run.mock).length, before);
});
