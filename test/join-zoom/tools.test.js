import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  boot, restart, cleanupAll, advance, widget, tool, hasWidget, TOOLS_PANEL, dtmf, connectCall, endCall, setCalls, logs, choose
} from './helpers.js';
import { joinPanel, soundsPlayed, OFF } from './flow.js';

afterEach(cleanupAll);

const ZOOM = '123456789.4242.504@zoomcrc.com';
const HOST = '123456789.4242.504.12345678@zoomcrc.com';
const shown = (mock) => mock.panels.has(TOOLS_PANEL);
const deletes = (mock) => mock.recordsOf('callhistory deleteentry').map((r) => r.args.CallHistoryId);
const entry = (id = '9') => ({ CallHistoryId: id, CallbackNumber: '123456789@zoomcrc.com' });
//The entry that the call writes, newest first; the history before the call holds an older manual call
const written = (mock, id = '9') => mock.history.unshift(entry(id));
const press = async (run, name) => {
  widget(run.mock, tool(name), 'pressed');
  await advance(run);
  widget(run.mock, tool(name), 'released');
  await advance(run, 3000);
};

test('the Zoom Tools are saved when a Zoom call connects and removed when it ends', async () => {
  const run = await boot();
  assert.equal(shown(run.mock), false);
  await connectCall(run, ZOOM);
  assert.equal(shown(run.mock), true);
  assert.equal(run.mock.panels.get(TOOLS_PANEL).Visibility, 'Auto');
  assert.match(run.mock.panelXml.get(TOOLS_PANEL), /<Order>1<\/Order>.*<Location>CallControls<\/Location><Icon>Sliders<\/Icon><Name>Zoom controls<\/Name>/);
  await endCall(run);
  assert.equal(shown(run.mock), false);
});

test('the Zoom Tools are never shown for a call of another domain', async () => {
  const run = await boot();
  await connectCall(run, 'room@example.com');
  await connectCall(run, 'sip:1234@zoomcrc.com.evil.example', '2');
  await connectCall(run, 'zoomcrc.com@example.com', '3');
  assert.equal(shown(run.mock), false);
  assert.equal(run.mock.commandsOf('userinterface extensions panel save').filter((c) => c.args.PanelId === TOOLS_PANEL).length, 0);
});

test('a call number with a sip: scheme and upper case domain counts as Zoom', async () => {
  const run = await boot();
  await connectCall(run, 'sip:123456789@ZoomCRC.com');
  assert.equal(shown(run.mock), true);
});

test('dtmfTools false: no panel, no DTMF buttons', async () => {
  const run = await boot({ overrides: { dtmfTools: false } });
  await connectCall(run, ZOOM);
  assert.equal(shown(run.mock), false);
});

test('the host page only for a host call: a participant has no host buttons', async () => {
  const run = await boot();
  await connectCall(run, ZOOM);
  assert.equal(hasWidget(run.mock, tool('ToggleRecord'), TOOLS_PANEL), false);
  assert.equal(hasWidget(run.mock, tool('raiseLowerHand'), TOOLS_PANEL), true);
  assert.equal(hasWidget(run.mock, tool('EnterWaitingRoom'), TOOLS_PANEL), true);
  assert.equal(hasWidget(run.mock, tool('DualScreenMode'), TOOLS_PANEL), true);
  assert.equal(hasWidget(run.mock, tool('AdmitWaitingRoomParticipants'), TOOLS_PANEL), false);
});

test('a call that was dialled as host with a host key has the host page, without a key it is a participant for Zoom', async () => {
  const run = await boot({ overrides: OFF });
  await joinPanel(run, { hostKey: '12345678' });
  await connectCall(run, '123456789.4242.504@zoomcrc.com');
  assert.equal(hasWidget(run.mock, tool('ToggleRecord'), TOOLS_PANEL), true);
  assert.equal(hasWidget(run.mock, tool('AdmitWaitingRoomParticipants'), TOOLS_PANEL), true);
  assert.equal(hasWidget(run.mock, tool('EnterWaitingRoom'), TOOLS_PANEL), false);
  assert.equal(hasWidget(run.mock, tool('DualScreenMode'), TOOLS_PANEL), false);
  cleanupAll();
  const without = await boot({ overrides: OFF });
  await joinPanel(without, { hostKey: '' });
  await connectCall(without, '123456789.4242.504@zoomcrc.com');
  assert.equal(hasWidget(without.mock, tool('ToggleRecord'), TOOLS_PANEL), false);
});

test('a remote number with the host-key form is a host call, one without the host key is not', async () => {
  const run = await boot();
  await connectCall(run, HOST);
  assert.equal(hasWidget(run.mock, tool('ToggleRecord'), TOOLS_PANEL), true);
  await endCall(run);
  await connectCall(run, '123456789.4242.504.1234@zoomcrc.com', '2');
  assert.equal(hasWidget(run.mock, tool('ToggleRecord'), TOOLS_PANEL), false);
});

test('the host dial of a participant afterwards is a participant call again', async () => {
  const run = await boot({ overrides: OFF });
  await joinPanel(run, { hostKey: '12345678' });
  await endCall(run);
  await joinPanel(run);
  await connectCall(run, ZOOM);
  assert.equal(hasWidget(run.mock, tool('ToggleRecord'), TOOLS_PANEL), false);
});

test('a call that is connected when the macro starts gets the Zoom Tools', async () => {
  const run = await boot();
  await connectCall(run, HOST);
  const second = await restart(run);
  assert.equal(shown(second.mock), true);
  assert.equal(hasWidget(second.mock, tool('ToggleRecord'), TOOLS_PANEL), true);
});

test('a panel of an earlier run without a call behind it is removed at the start', async () => {
  const run = await boot();
  await connectCall(run, ZOOM);
  setCalls(run.mock, []);
  const second = await restart(run);
  assert.equal(shown(second.mock), false);
});

test('a button release sends *<code> to the current call', async () => {
  const run = await boot();
  await connectCall(run, HOST, '4');
  await press(run, 'ToggleRecord');
  await press(run, 'raiseLowerHand');
  assert.deepEqual(dtmf(run.mock).map((d) => [d.CallId, d.DTMFString]), [[4, '*172'], [4, '*13']]);
});

test('the pressed event alone sends nothing', async () => {
  const run = await boot();
  await connectCall(run, ZOOM);
  widget(run.mock, tool('raiseLowerHand'), 'pressed');
  await advance(run, 3000);
  assert.deepEqual(dtmf(run.mock), []);
});

test('the Close buttons send **', async () => {
  const run = await boot();
  await connectCall(run, ZOOM);
  await press(run, 'CloseParticipantsList');
  await press(run, 'CloseMeetingInfo');
  await press(run, 'ShowParticipants');
  assert.deepEqual(dtmf(run.mock).map((d) => d.DTMFString), ['**', '**', '*16']);
});

test('the buttons act on the call that connected last, and on the one before when that ends', async () => {
  const run = await boot();
  setCalls(run.mock, [{ id: '1', RemoteNumber: ZOOM }, { id: '2', RemoteNumber: '55555.1.504@zoomcrc.com' }]);
  await advance(run);
  await press(run, 'raiseLowerHand');
  assert.equal(dtmf(run.mock).at(-1).CallId, 2);
  setCalls(run.mock, [{ id: '1', RemoteNumber: ZOOM }]);
  run.mock.emit('CallDisconnect', { CallId: '2' });
  await advance(run);
  assert.equal(shown(run.mock), true);
  await press(run, 'raiseLowerHand');
  assert.equal(dtmf(run.mock).at(-1).CallId, 1);
});

test('dtmfFeedback Off (default): Feedback Silent', async () => {
  const run = await boot();
  await connectCall(run, ZOOM);
  await press(run, 'raiseLowerHand');
  assert.deepEqual(dtmf(run.mock), [{ CallId: 1, DTMFString: '*13', Feedback: 'Silent' }]);
  assert.deepEqual(soundsPlayed(run.mock), []);
});

test('dtmfFeedback On: no Feedback argument', async () => {
  const run = await boot({ overrides: { dtmfFeedback: 'On' } });
  await connectCall(run, ZOOM);
  await press(run, 'raiseLowerHand');
  assert.deepEqual(dtmf(run.mock), [{ CallId: 1, DTMFString: '*13' }]);
  assert.deepEqual(soundsPlayed(run.mock), []);
});

test('dtmfFeedback Tone: the key tone plays and the DTMF is silent', async () => {
  const run = await boot({ overrides: { dtmfFeedback: 'Tone' } });
  await connectCall(run, ZOOM);
  await press(run, 'raiseLowerHand');
  assert.deepEqual(dtmf(run.mock), [{ CallId: 1, DTMFString: '*13', Feedback: 'Silent' }]);
  assert.deepEqual(soundsPlayed(run.mock), ['KeyTone']);
});

test('dtmfFeedback Soften: the volume is lowered to softenVolume for the DTMF and restored', async () => {
  const run = await boot({ overrides: { dtmfFeedback: 'Soften', softenVolume: 25 }, status: { 'Audio Volume': '60' } });
  await connectCall(run, ZOOM);
  await press(run, 'raiseLowerHand');
  assert.deepEqual(run.mock.commandsOf('audio volume set').map((c) => c.args.Level), [25, 60]);
  assert.equal(run.mock.getStatus('Audio Volume'), '60');
  assert.deepEqual(dtmf(run.mock).map((d) => d.DTMFString), ['*13']);
  assert.equal('Feedback' in dtmf(run.mock)[0], false);
  //the order: lower, send, restore
  const order = run.mock.commands.filter((c) => ['audio volume set', 'call dtmfsend'].includes(c.key)).map((c) => c.key);
  assert.deepEqual(order, ['audio volume set', 'call dtmfsend', 'audio volume set']);
});

test('dtmfFeedback Soften: a volume that is lower than softenVolume is not touched', async () => {
  for (const volume of ['20', '25']) {
    const run = await boot({ overrides: { dtmfFeedback: 'Soften', softenVolume: 25 }, status: { 'Audio Volume': volume } });
    await connectCall(run, ZOOM);
    await press(run, 'raiseLowerHand');
    assert.deepEqual(run.mock.commandsOf('audio volume set'), [], volume);
    assert.equal(dtmf(run.mock).length, 1, volume);
    await cleanupAll();
  }
});

test('dtmfFeedback Soften: the volume is restored when the DTMF failed', async () => {
  const run = await boot({ overrides: { dtmfFeedback: 'Soften', softenVolume: 10 }, status: { 'Audio Volume': '70' } });
  await connectCall(run, ZOOM);
  run.mock.failCommand('call dtmfsend', new Error('refused'));
  await press(run, 'raiseLowerHand');
  assert.deepEqual(run.mock.commandsOf('audio volume set').map((c) => c.args.Level), [10, 70]);
});

test('clearCallHistory: the newest entry is deleted after a Zoom call when its callback number is a Zoom domain', async () => {
  const run = await boot({ overrides: { clearCallHistory: true } });
  run.mock.history = [{ CallHistoryId: '8', CallbackNumber: 'sip:other@zoomcrc.com' }];
  await connectCall(run, ZOOM);
  run.mock.history.unshift({ CallHistoryId: '9', CallbackNumber: 'sip:123456789@zoomcrc.com' });
  await endCall(run);
  await advance(run, 5000);
  assert.deepEqual(run.mock.recordsOf('callhistory deleteentry').map((r) => r.args.CallHistoryId), ['9']);
  assert.deepEqual(run.mock.history.map((h) => h.CallHistoryId), ['8']);
});

for (const callback of ['sip:123456789.4242@zoomcrc.com;transport=tls', 'sip:123456789.4242@zoomcrc.com:5061', 'sip:123456789.4242@ZoomCRC.com:5061;transport=tls']) {
  test(`clearCallHistory: the entry is deleted when its callback number has a port or parameters (${callback})`, async () => {
    const run = await boot({ overrides: { clearCallHistory: true } });
    run.mock.history = [];
    await connectCall(run, ZOOM);
    run.mock.history = [{ CallHistoryId: '9', CallbackNumber: callback }];
    await endCall(run);
    await advance(run, 5000);
    assert.deepEqual(deletes(run.mock), ['9']);
  });
}

test('the Zoom Tools are shown for a Zoom call whose number has a port or parameters, and the host key form is recognised', async () => {
  const run = await boot();
  await connectCall(run, 'sip:123456789.4242@zoomcrc.com:5061;transport=tls');
  assert.equal(shown(run.mock), true);
  assert.equal(hasWidget(run.mock, tool('ToggleRecord'), TOOLS_PANEL), false);
  await endCall(run);
  await connectCall(run, `sip:${HOST};transport=tls`, '2');
  assert.equal(hasWidget(run.mock, tool('ToggleRecord'), TOOLS_PANEL), true);
  await endCall(run);
  await connectCall(run, 'sip:1234@zoomcrc.com.evil.example:5061', '3');
  assert.equal(shown(run.mock), false);
});

test('clearCallHistory: an older manual Zoom call is not deleted while the entry of this call is not written yet', async () => {
  const run = await boot({ overrides: { clearCallHistory: true } });
  run.mock.history = [{ CallHistoryId: '8', CallbackNumber: 'sip:other@zoomcrc.com' }];
  await connectCall(run, ZOOM);
  await endCall(run);
  await advance(run, 10000);
  assert.deepEqual(run.mock.recordsOf('callhistory deleteentry'), []);
  assert.deepEqual(run.mock.history.map((h) => h.CallHistoryId), ['8']);
  assert.ok(run.mock.recordsOf('callhistory get').length >= 3, 'the history was read again a few times');
});

test('clearCallHistory: an entry of another domain is left alone, also an older Zoom entry behind it', async () => {
  const run = await boot({ overrides: { clearCallHistory: true } });
  run.mock.history = [{ CallHistoryId: '8', CallbackNumber: '1@zoomcrc.com' }];
  await connectCall(run, ZOOM);
  run.mock.history.unshift({ CallHistoryId: '9', CallbackNumber: 'room@example.com' });
  await endCall(run);
  await advance(run, 5000);
  assert.deepEqual(run.mock.recordsOf('callhistory deleteentry'), []);
  assert.equal(run.mock.history.length, 2);
});

test('clearCallHistory: the entry is found when it is written late', async () => {
  const run = await boot({ overrides: { clearCallHistory: true } });
  run.mock.history = [];
  await connectCall(run, ZOOM);
  await endCall(run);
  await advance(run, 1000);
  run.mock.history = [{ CallHistoryId: '3', CallbackNumber: '1@zoomcrc.com' }];
  await advance(run, 5000);
  assert.deepEqual(run.mock.recordsOf('callhistory deleteentry').map((r) => r.args.CallHistoryId), ['3']);
});

test('clearCallHistory: an extra domain counts', async () => {
  const run = await boot({ overrides: { clearCallHistory: true, extraDomains: ['lej.zmeu.us'] } });
  run.mock.history = [];
  await connectCall(run, '123456789.1.504@lej.zmeu.us');
  run.mock.history = [{ CallHistoryId: '5', CallbackNumber: '123456789@lej.zmeu.us' }];
  await endCall(run);
  await advance(run, 5000);
  assert.deepEqual(run.mock.recordsOf('callhistory deleteentry').map((r) => r.args.CallHistoryId), ['5']);
});

test('a call that the macro dialled gets the Zoom Tools and its history entry is cleared although the device shows another domain', async () => {
  const run = await boot({ overrides: { ...OFF, clearCallHistory: true } });
  run.mock.history = [{ CallHistoryId: '8', CallbackNumber: 'sip:other@zoomcrc.com' }];
  await joinPanel(run);
  await connectCall(run, '123456789.4242.504@lej.zmeu.us');
  assert.equal(shown(run.mock), true);
  run.mock.history.unshift({ CallHistoryId: '9', CallbackNumber: '123456789@zoomcrc.com' });
  await endCall(run);
  await advance(run, 5000);
  assert.equal(shown(run.mock), false);
  assert.deepEqual(deletes(run.mock), ['9']);
});

test('a call of another domain that the macro did not dial gets no Zoom Tools, also after a dialled call ended', async () => {
  const run = await boot({ overrides: OFF });
  await joinPanel(run);
  await connectCall(run, '123456789.4242.504@lej.zmeu.us');
  await endCall(run);
  await connectCall(run, '123456789@lej.zmeu.us', '2');
  assert.equal(shown(run.mock), false);
});

test('clearCallHistory false: the history is not read', async () => {
  const run = await boot({ overrides: { clearCallHistory: false } });
  run.mock.history = [{ CallHistoryId: '9', CallbackNumber: '1@zoomcrc.com' }];
  await connectCall(run, ZOOM);
  await endCall(run);
  await advance(run, 5000);
  assert.deepEqual(run.mock.recordsOf('callhistory get'), []);
  assert.deepEqual(run.mock.recordsOf('callhistory deleteentry'), []);
});

test('the history of a call of another domain is never touched', async () => {
  const run = await boot({ overrides: { clearCallHistory: true } });
  run.mock.history = [{ CallHistoryId: '9', CallbackNumber: '1@zoomcrc.com' }];
  await connectCall(run, 'room@example.com');
  await endCall(run);
  await advance(run, 5000);
  assert.deepEqual(run.mock.recordsOf('callhistory get'), []);
});

test('clearCallHistory is on by default and a failed dial clears the history', async () => {
  const run = await boot({ overrides: OFF });
  run.mock.history = [entry('7')];
  await joinPanel(run);
  setCalls(run.mock, [{ id: '1', Status: 'Dialling', RemoteNumber: ZOOM }]);
  await advance(run);
  assert.deepEqual(deletes(run.mock), []);
  setCalls(run.mock, []);
  run.mock.emit('CallDisconnect', { CallId: '1', CauseType: 'RemoteDisconnect' });
  written(run.mock);
  await advance(run, 5000);
  assert.deepEqual(deletes(run.mock), ['9']);
  assert.deepEqual(run.mock.history.map((h) => h.CallHistoryId), ['7']);
});

test('a failed dial never deletes the older call while the entry of this call is not written yet', async () => {
  const run = await boot({ overrides: OFF });
  run.mock.history = [entry('7')];
  await joinPanel(run);
  setCalls(run.mock, [{ id: '1', Status: 'Dialling', RemoteNumber: ZOOM }]);
  await advance(run);
  setCalls(run.mock, []);
  run.mock.emit('CallDisconnect', { CallId: '1', CauseType: 'RemoteDisconnect' });
  await advance(run, 10000);
  assert.deepEqual(deletes(run.mock), []);
  assert.deepEqual(run.mock.history.map((h) => h.CallHistoryId), ['7']);
  assert.ok(run.mock.recordsOf('callhistory get').length >= 3, 'the history was read again a few times');
});

test('a history that cannot be read before the dial: the newest matching entry is deleted afterwards (fallback, logged)', async () => {
  const run = await boot({ overrides: OFF });
  run.mock.failCommand('callhistory get', new Error('no history'), { times: 1 });
  await joinPanel(run);
  setCalls(run.mock, [{ id: '1', Status: 'Dialling', RemoteNumber: ZOOM }]);
  await advance(run);
  setCalls(run.mock, []);
  run.mock.emit('CallDisconnect', { CallId: '1', CauseType: 'RemoteDisconnect' });
  written(run.mock);
  await advance(run, 10000);
  assert.deepEqual(deletes(run.mock), ['9']);
  assert.ok(logs(run.mock, 'info').some((l) => /not readable before the call/.test(JSON.stringify(l.args))), 'the fallback is logged');
});

test('a history that cannot be read before the dial does not delete an entry of another domain', async () => {
  const run = await boot({ overrides: OFF });
  run.mock.failCommand('callhistory get', new Error('no history'), { times: 1 });
  await joinPanel(run);
  setCalls(run.mock, [{ id: '1', Status: 'Dialling', RemoteNumber: ZOOM }]);
  await advance(run);
  setCalls(run.mock, []);
  run.mock.emit('CallDisconnect', { CallId: '1', CauseType: 'RemoteDisconnect' });
  run.mock.history.unshift({ CallHistoryId: '9', CallbackNumber: 'someone@other.example' });
  await advance(run, 10000);
  assert.deepEqual(deletes(run.mock), []);
});

test('a call that the user ended before it connected clears the history too', async () => {
  const run = await boot({ overrides: OFF });
  run.mock.history = [entry('7')];
  await joinPanel(run);
  setCalls(run.mock, [{ id: '1', Status: 'Dialling', RemoteNumber: ZOOM }]);
  await advance(run);
  setCalls(run.mock, []);
  run.mock.emit('CallDisconnect', { CallId: '1', CauseType: 'LocalDisconnect' });
  written(run.mock);
  await advance(run, 5000);
  assert.deepEqual(deletes(run.mock), ['9']);
});

test('a call that ends before it connected logs its Cause_Type and Cause_Value, not the meeting ID, the passcode or the CauseString', async () => {
  const run = await boot({ overrides: OFF });
  await joinPanel(run);
  setCalls(run.mock, [{ id: '1', Status: 'Dialling', RemoteNumber: ZOOM }]);
  await advance(run);
  setCalls(run.mock, []);
  run.mock.emit('CallDisconnect', { CallId: '1', CauseType: 'RemoteBusy', CauseValue: '486', CauseString: 'busy 123456789@zoomcrc.com' });
  await advance(run, 1000);
  const lines = logs(run.mock, 'warn').filter((l) => l.args[0]?.Message === 'The call could not be set up');
  assert.equal(lines.length, 1);
  assert.equal(lines[0].args[0]['Cause_Type'], 'RemoteBusy');
  assert.equal(lines[0].args[0]['Cause_Value'], '486');
  assert.equal(lines[0].args[0]['Reason'], 'disconnected');
  assert.doesNotMatch(JSON.stringify(lines[0].args), /123456789|4242|zoomcrc|busy/);
});

test('a call that the user ended before it connected logs at info level', async () => {
  const run = await boot({ overrides: OFF });
  await joinPanel(run);
  setCalls(run.mock, [{ id: '1', Status: 'Dialling', RemoteNumber: ZOOM }]);
  await advance(run);
  setCalls(run.mock, []);
  run.mock.emit('CallDisconnect', { CallId: '1', CauseType: 'LocalDisconnect' });
  await advance(run, 1000);
  assert.equal(logs(run.mock, 'info').filter((l) => l.args[0]?.Message === 'The call could not be set up').length, 1);
  assert.equal(logs(run.mock, 'warn').filter((l) => l.args[0]?.Message === 'The call could not be set up').length, 0);
});

test('a dial that times out clears the history', async () => {
  const run = await boot({ overrides: OFF });
  run.mock.history = [entry('7')];
  await joinPanel(run);
  written(run.mock);
  await advance(run, 125000);
  assert.deepEqual(deletes(run.mock), ['9']);
});

test('a dial that the device refuses does not touch the history', async () => {
  const run = await boot({ overrides: OFF });
  run.mock.history = [entry()];
  run.mock.failCommand('dial', new Error('refused'), { times: 1 });
  await joinPanel(run);
  await advance(run, 5000);
  //only the read before the dial
  assert.equal(run.mock.recordsOf('callhistory get').length, 1);
  assert.deepEqual(deletes(run.mock), []);
});

test('clearCallHistory false: a failed dial clears nothing', async () => {
  const run = await boot({ overrides: { ...OFF, clearCallHistory: false } });
  run.mock.history = [entry()];
  await joinPanel(run);
  setCalls(run.mock, [{ id: '1', Status: 'Dialling', RemoteNumber: ZOOM }]);
  await advance(run);
  setCalls(run.mock, []);
  run.mock.emit('CallDisconnect', { CallId: '1', CauseType: 'RemoteDisconnect' });
  await advance(run, 130000);
  assert.deepEqual(run.mock.recordsOf('callhistory get'), []);
  assert.deepEqual(deletes(run.mock), []);
});

test('clearCallHistory finds the entry of a dialled call that the device shows under another domain', async () => {
  const run = await boot({ overrides: { ...OFF, clearCallHistory: true } });
  run.mock.history = [{ CallHistoryId: '8', CallbackNumber: 'sip:other@example.test' }];
  await joinPanel(run);
  await connectCall(run, '123456789.4242.504@lej.zmeu.us');
  run.mock.history.unshift({ CallHistoryId: '9', CallbackNumber: 'sip:123456789.4242.504@lej.zmeu.us' });
  await endCall(run);
  await advance(run, 6000);
  assert.deepEqual(deletes(run.mock), ['9']);
});

test('a clearCallHistory that is no true or false clears', async () => {
  const run = await boot({ overrides: { ...OFF, clearCallHistory: 'yes' } });
  run.mock.history = [];
  await connectCall(run, ZOOM);
  written(run.mock);
  await endCall(run);
  await advance(run, 6000);
  assert.deepEqual(deletes(run.mock), ['9']);
});

//*****[End the meeting for everybody]*****/
const END_FB = 'prjZOOM_fb_end_meeting';
const endCodes = (mock) => dtmf(mock).filter((args) => args.DTMFString === '*175').length;

test('ending the meeting for everybody asks first, and only the second option sends the code', async () => {
  const run = await boot();
  await connectCall(run, HOST);
  await press(run, 'EndMeeting');
  assert.equal(endCodes(run.mock), 0, 'the tap alone sends nothing');
  const prompt = run.mock.ui.filter((entry) => entry.kind === 'prompt display').at(-1).args;
  assert.equal(prompt.FeedbackId, END_FB);
  assert.equal(prompt['Option.1'], 'Keep meeting running');
  assert.equal(prompt['Option.2'], 'End for everyone');
  await choose(run, END_FB, '1');
  assert.equal(endCodes(run.mock), 0);
  await choose(run, END_FB, '2');
  assert.equal(endCodes(run.mock), 0, 'the question is answered');
  await press(run, 'EndMeeting');
  await choose(run, END_FB, '2');
  assert.equal(endCodes(run.mock), 1);
});

test('the answer to the question of an earlier call ends nothing', async () => {
  const run = await boot();
  await connectCall(run, HOST);
  await press(run, 'EndMeeting');
  await endCall(run);
  await connectCall(run, HOST, '2');
  await choose(run, END_FB, '2');
  assert.equal(endCodes(run.mock), 0);
});

test('with two Zoom calls the tools follow the one that is left', async () => {
  const run = await boot();
  const zoomCall = (id, RemoteNumber) => ({ id, Status: 'Connected', RemoteNumber, CallType: 'Video' });
  setCalls(run.mock, [zoomCall('1', ZOOM)]);
  await advance(run, 1000);
  setCalls(run.mock, [zoomCall('1', ZOOM), zoomCall('2', HOST)]);
  await advance(run, 1000);
  assert.equal(hasWidget(run.mock, tool('ToggleRecord'), TOOLS_PANEL), true);
  setCalls(run.mock, [zoomCall('1', ZOOM)]);
  await advance(run, 1000);
  assert.equal(shown(run.mock), true);
  assert.equal(hasWidget(run.mock, tool('ToggleRecord'), TOOLS_PANEL), false, 'the call that is left is one of a participant');
});
