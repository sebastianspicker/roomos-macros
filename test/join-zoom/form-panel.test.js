import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  boot, cleanupAll, tap, answer, choose, dismiss, advance, widget, W, FB, xmlOf, hasWidget, widgetValue, inputs, prompts, lastInput, lastPrompt,
  dials, setCalls, connectCall, endCall
} from './helpers.js';
import { fill, joinPanel, soundsPlayed, alerts, OFF } from './flow.js';

// helpers.js comes first: it registers the loader that maps 'xapi' to the mock
const { createDialer } = await import('../../macros/join-zoom/dial.js');
const { createForm } = await import('../../macros/join-zoom/form.js');
const { createRules } = await import('../../macros/join-zoom/rules.js');

afterEach(cleanupAll);

const rulesOf = () => createRules({ domains: ['zoomcrc.com'], meetingIdDigits: { min: 5, max: 40 }, passcodeRule: 'digits' });
const quiet = () => ({ entries: [], debug() { }, info() { }, warn(e) { this.entries.push(e); }, error(e) { this.entries.push(e); } });

test('the panel has the fields meeting ID, passcode, role, host key and Connect, and no personal page by default', async () => {
  const { mock } = await boot();
  for (const id of [W.meetingId, W.meetingIdEnter, W.passcode, W.passcodeEnter, W.role, W.hostKey, W.connect]) {
    assert.ok(hasWidget(mock, id), id);
  }
  assert.equal(hasWidget(mock, W.personalStart), false);
  assert.equal(widgetValue(mock, W.meetingId), 'Meeting ID (5-40 digits)');
  assert.equal(widgetValue(mock, W.role), 'participant');
});

test('the widgets follow the entries, the passcode and the host key are masked', async () => {
  const run = await boot({ overrides: OFF });
  await fill(run, { id: '123456789', passcode: '424242', hostKey: '13579246' });
  assert.equal(widgetValue(run.mock, W.meetingId), 'Meeting ID: 123456789');
  assert.equal(widgetValue(run.mock, W.passcode), 'Passcode: ••••••');
  assert.equal(widgetValue(run.mock, W.hostKey), 'Host key: ••••••••');
  assert.equal(widgetValue(run.mock, W.role), 'host');
  for (const value of run.mock.widgets.values()) {
    assert.equal(String(value).includes('424242') || String(value).includes('13579246'), false);
  }
});

test('the questions have the right input types: numeric id, numeric passcode, PIN for the host key', async () => {
  const run = await boot();
  await tap(run, W.meetingIdEnter);
  await tap(run, W.passcodeEnter);
  await tap(run, W.role, 'host');
  assert.deepEqual(inputs(run.mock).map((i) => [i.FeedbackId, i.InputType]), [
    [FB.meetingId, 'Numeric'], [FB.passcode, 'Numeric'], [FB.hostKey, 'PIN']
  ]);
});

test('the passcode rule alphanumeric asks for a single line and accepts letters', async () => {
  const run = await boot({ overrides: { passcodeRule: 'alphanumeric' } });
  await tap(run, W.passcodeEnter);
  assert.equal(lastInput(run.mock).InputType, 'SingleLine');
  await answer(run, FB.passcode, 'Ab12');
  assert.equal(widgetValue(run.mock, W.passcode), 'Passcode: ••••');
});

test('an invalid entry is asked again with the error text and the error sound', async () => {
  const run = await boot();
  await tap(run, W.meetingIdEnter);
  await answer(run, FB.meetingId, '12');
  assert.equal(inputs(run.mock).length, 2);
  assert.match(lastInput(run.mock).Text, /needs 5-40 digits/);
  assert.deepEqual(run.mock.recordsOf('audio sound play').map((r) => r.args), [{ Sound: 'Binding' }]);
  assert.equal(widgetValue(run.mock, W.meetingId), 'Meeting ID (5-40 digits)');
  await answer(run, FB.meetingId, '12345');
  assert.equal(widgetValue(run.mock, W.meetingId), 'Meeting ID: 12345');
  assert.equal(inputs(run.mock).length, 2);
});

test('errorSound false: the invalid entry is asked again without a sound', async () => {
  const run = await boot({ overrides: { errorSound: false } });
  await tap(run, W.meetingIdEnter);
  await answer(run, FB.meetingId, 'abc');
  assert.equal(inputs(run.mock).length, 2);
  assert.deepEqual(soundsPlayed(run.mock), []);
});

test('the passcode and the host key are asked again too', async () => {
  const run = await boot();
  await tap(run, W.passcodeEnter);
  await answer(run, FB.passcode, 'x1');
  assert.match(lastInput(run.mock).Text, /passcode is not valid/);
  await tap(run, W.role, 'host');
  await answer(run, FB.hostKey, '123');
  assert.match(lastInput(run.mock).Text, /has 6 to 10 digits/);
  assert.deepEqual(soundsPlayed(run.mock), ['Binding', 'Binding']);
  assert.equal(widgetValue(run.mock, W.role), 'participant');
});

test('the input rules reject ".", "@", spaces and letters in a digit passcode', async () => {
  const run = await boot();
  for (const bad of ['123.456', '123@456', '123 456', '12a45', ' 12345', '12345\n']) {
    await tap(run, W.meetingIdEnter);
    const before = inputs(run.mock).length;
    await answer(run, FB.meetingId, bad);
    assert.equal(inputs(run.mock).length, before + 1, `"${JSON.stringify(bad)}" is asked again`);
    assert.equal(widgetValue(run.mock, W.meetingId), 'Meeting ID (5-40 digits)', `"${bad}" is not taken`);
  }
  for (const bad of ['12.3', '12@3', '1 2', 'abc', '12a']) {
    await tap(run, W.passcodeEnter);
    await answer(run, FB.passcode, bad);
    assert.equal(widgetValue(run.mock, W.passcode), 'Passcode', `"${bad}" is not taken`);
  }
  for (const bad of ['1234.67', '12345@67', '123456 7', '12345a']) {
    await tap(run, W.role, 'host');
    await answer(run, FB.hostKey, bad);
    assert.equal(widgetValue(run.mock, W.role), 'participant', `"${bad}" is not taken`);
  }
});

test('Connect with an empty meeting ID asks for it', async () => {
  const run = await boot();
  await tap(run, W.connect);
  assert.equal(lastInput(run.mock).FeedbackId, FB.meetingId);
  assert.equal(lastInput(run.mock).Title, 'Meeting ID missing');
  assert.deepEqual(dials(run.mock), []);
});

test('Connect with an empty passcode offers: enter, join without, dismiss', async () => {
  const run = await boot({ overrides: OFF });
  await fill(run, { passcode: null });
  await tap(run, W.connect);
  const prompt = lastPrompt(run.mock);
  assert.equal(prompt.FeedbackId, FB.missingPasscode);
  assert.equal(prompt['Option.1'], 'Enter passcode');
  assert.equal(prompt['Option.2'], 'Join without passcode');
  assert.equal(prompt['Option.3'], 'Cancel');
  await choose(run, FB.missingPasscode, 3);
  assert.deepEqual(dials(run.mock), []);

  await tap(run, W.connect);
  await choose(run, FB.missingPasscode, 1);
  assert.equal(lastInput(run.mock).FeedbackId, FB.passcode);
  assert.deepEqual(dials(run.mock), []);
  await answer(run, FB.passcode, '4242');
  await tap(run, W.connect);
  assert.deepEqual(dials(run.mock), ['123456789.4242.504@zoomcrc.com']);
});

test('join without passcode dials the id with no passcode field', async () => {
  const run = await boot({ overrides: { ...OFF, advancedOptions: { suppressZoomDtmfMenu: false } } });
  await fill(run, { passcode: null });
  await tap(run, W.connect);
  await choose(run, FB.missingPasscode, 2);
  assert.deepEqual(dials(run.mock), ['123456789@zoomcrc.com']);
});

test('the Connecting prompt lasts 5 seconds for a host and 20 for a participant', async () => {
  let run = await boot({ overrides: OFF });
  await joinPanel(run);
  let connecting = prompts(run.mock).find((p) => p.FeedbackId === FB.connecting);
  assert.equal(connecting.Duration, 20);
  assert.match(connecting.Text, /Entering meeting: 123456789/);
  assert.match(connecting.Text, /wait for the host/);
  await cleanupAll();
  run = await boot({ overrides: OFF });
  await joinPanel(run, { hostKey: '12345678' });
  connecting = prompts(run.mock).find((p) => p.FeedbackId === FB.connecting);
  assert.equal(connecting.Duration, 5);
  assert.doesNotMatch(connecting.Text, /wait for the host/);
});

test('the Connecting prompt is taken down when the call connects and when it fails', async () => {
  const cleared = (mock) => mock.commandsOf('userinterface message prompt clear').filter((c) => c.args.FeedbackId === FB.connecting);
  let run = await boot({ overrides: OFF });
  await joinPanel(run);
  assert.equal(cleared(run.mock).length, 0, 'it is shown while the call is set up');
  await connectCall(run, '123456789.4242.504@zoomcrc.com');
  assert.equal(cleared(run.mock).length, 1, 'cleared when the call connected');
  await cleanupAll();
  run = await boot({ overrides: OFF });
  await joinPanel(run);
  setCalls(run.mock, [{ id: '1', Status: 'Dialling', RemoteNumber: '123456789.4242.504@zoomcrc.com' }]);
  await advance(run);
  setCalls(run.mock, []);
  run.mock.emit('CallDisconnect', { CallId: '1', CauseType: 'RemoteDisconnect' });
  await advance(run);
  assert.equal(cleared(run.mock).length, 1, 'cleared when the call failed');
});

test('the host key only counts for a host: a participant never dials it', async () => {
  const run = await boot({ overrides: OFF });
  await fill(run, { hostKey: '12345678' });
  await tap(run, W.role, 'participant');
  assert.equal(widgetValue(run.mock, W.hostKey), 'Only for hosts: tap Host');
  await tap(run, W.connect);
  assert.deepEqual(dials(run.mock), ['123456789.4242.504@zoomcrc.com']);
});

test('dismissing the host key input makes the role participant', async () => {
  const run = await boot();
  await tap(run, W.role, 'host');
  assert.equal(lastInput(run.mock).FeedbackId, FB.hostKey);
  await dismiss(run, FB.hostKey);
  assert.equal(widgetValue(run.mock, W.role), 'participant');
  await tap(run, W.role, 'host');
  await answer(run, FB.hostKey, '12345678');
  assert.equal(widgetValue(run.mock, W.role), 'host');
});

test('the form is cleared after dialling', async () => {
  const run = await boot({ overrides: OFF });
  await joinPanel(run, { hostKey: '12345678' });
  assert.equal(dials(run.mock).length, 1);
  assert.equal(widgetValue(run.mock, W.meetingId), 'Meeting ID (5-40 digits)');
  assert.equal(widgetValue(run.mock, W.passcode), 'Passcode');
  assert.equal(widgetValue(run.mock, W.hostKey), 'Only for hosts: tap Host');
  assert.equal(widgetValue(run.mock, W.role), 'participant');
});

test('the form is kept when the device refuses the dial, and an alert tells', async () => {
  const run = await boot({ overrides: OFF });
  run.mock.failCommand('dial', new Error('refused'), { times: 1 });
  await joinPanel(run);
  assert.equal(widgetValue(run.mock, W.meetingId), 'Meeting ID: 123456789');
  assert.equal(alerts(run.mock).length, 1);
});

for (const [name, state] of [['standby', 'Standby'], ['halfwake', 'Halfwake']]) {
  test(`the form is cleared at ${name}`, async () => {
    const run = await boot();
    await fill(run, { hostKey: '12345678' });
    run.mock.setStatus('Standby State', state);
    await advance(run);
    assert.equal(widgetValue(run.mock, W.meetingId), 'Meeting ID (5-40 digits)');
    assert.equal(widgetValue(run.mock, W.role), 'participant');
    assert.equal(widgetValue(run.mock, W.passcode), 'Passcode');
  });
}

test('the form is cleared when the last call ends, not while another call runs', async () => {
  const run = await boot();
  run.mock.setStatus('SystemUnit State NumberOfActiveCalls', '2');
  await advance(run);
  await fill(run);
  run.mock.setStatus('SystemUnit State NumberOfActiveCalls', '1');
  await advance(run);
  assert.equal(widgetValue(run.mock, W.meetingId), 'Meeting ID: 123456789');
  run.mock.setStatus('SystemUnit State NumberOfActiveCalls', '0');
  await advance(run);
  assert.equal(widgetValue(run.mock, W.meetingId), 'Meeting ID (5-40 digits)');
});

test('the form is cleared after formTimeoutSeconds without input, every input restarts the time', async () => {
  const run = await boot({ overrides: { formTimeoutSeconds: 60 } });
  await fill(run);
  await advance(run, 59000);
  assert.equal(widgetValue(run.mock, W.meetingId), 'Meeting ID: 123456789');
  await tap(run, W.passcodeEnter);
  await answer(run, FB.passcode, '1111');
  await advance(run, 59000);
  assert.equal(widgetValue(run.mock, W.passcode), 'Passcode: ••••');
  await advance(run, 1000);
  assert.equal(widgetValue(run.mock, W.meetingId), 'Meeting ID (5-40 digits)');
  assert.equal(widgetValue(run.mock, W.passcode), 'Passcode');
});

test('the reset takes down an input that is on the screen', async () => {
  const run = await boot();
  await tap(run, W.meetingIdEnter);
  run.mock.setStatus('Standby State', 'Standby');
  await advance(run);
  assert.deepEqual(run.mock.ui.filter((u) => u.kind === 'textinput clear').map((u) => u.args), [{ FeedbackId: FB.meetingId }]);
});

test('a text input answer that arrives after a reset is dropped', async () => {
  const run = await boot();
  await tap(run, W.passcodeEnter);
  run.mock.setStatus('Standby State', 'Standby');
  await advance(run);
  await answer(run, FB.passcode, '4242');
  assert.equal(widgetValue(run.mock, W.passcode), 'Passcode');
  //an answer to an input that was never asked is dropped as well
  await answer(run, FB.meetingId, '123456789');
  assert.equal(widgetValue(run.mock, W.meetingId), 'Meeting ID (5-40 digits)');
});

test('events with a foreign FeedbackId are ignored', async () => {
  const run = await boot();
  await tap(run, W.meetingIdEnter);
  await answer(run, 'someone_else', '123456789');
  await choose(run, 'someone_else', 1);
  assert.equal(widgetValue(run.mock, W.meetingId), 'Meeting ID (5-40 digits)');
  assert.equal(alerts(run.mock).length, 0);
});

test('Connect while a call is being connected is refused with an alert and one dial', async () => {
  const run = await boot({ overrides: OFF });
  await joinPanel(run);
  setCalls(run.mock, [{ id: '1', Status: 'Dialling', RemoteNumber: '123456789.4242.504@zoomcrc.com' }]);
  await advance(run);
  await joinPanel(run, { id: '987654321' });
  assert.equal(dials(run.mock).length, 1);
  assert.match(alerts(run.mock).at(-1).Text, /still being connected/);
  await connectCall(run, '123456789.4242.504@zoomcrc.com');
  await endCall(run);
});

test('the panel is saved once', async () => {
  const { mock } = await boot();
  assert.equal(mock.commandsOf('userinterface extensions panel save').length, 1);
  assert.ok(xmlOf(mock).includes('prjZOOM_join'));
});

test('the inputs of the form have no timeout, as before', async () => {
  const run = await boot();
  await tap(run, W.meetingIdEnter);
  assert.equal(lastInput(run.mock).Duration, 0);
});

test('the form ignores a FeedbackId that is a property of Object', async () => {
  const form = createForm({
    prompts: { answered() { }, dismissed: () => true, clearAll: async () => { }, input: async () => true, choice: async () => true },
    rules: rulesOf(), dialer: {}, i18n: { t: (key) => key }, log: quiet(), onChange() { }
  });
  for (const id of ['toString', 'constructor', 'hasOwnProperty', '__proto__']) {
    assert.equal(await form.onInput(id, 'x'), false, id);
    assert.equal(form.onClear(id), false, id);
  }
  await form.reset();
});

test('connect() dials nothing for an entry that is not valid, and logs no value', async () => {
  //a booted mock for the status reads of the dial
  await boot({ status: { 'Video Output Connector 1 Connected': 'False', 'Video Output Connector 2 Connected': 'False' } });
  const dialed = [];
  const log = quiet();
  const dialer = createDialer({
    join: { dial: async (args) => { dialed.push(args.number); return { ok: true, callId: '1' }; } },
    rules: rulesOf(), i18n: { t: (key) => key }, log, history: { newest: async () => '', clear() { } }
  });
  for (const bad of [
    { meetingId: '12', passcode: '1', hostKey: '', host: false },
    { meetingId: '123456789.5', passcode: '1', hostKey: '', host: false },
    { meetingId: '123456789', passcode: '1.2', hostKey: '', host: false },
    { meetingId: '123456789', passcode: 'a b', hostKey: '', host: false },
    { meetingId: '123456789', passcode: '1', hostKey: '12@4567', host: true }
  ]) {
    assert.equal(await dialer.connect(bad), false, JSON.stringify(bad));
  }
  assert.deepEqual(dialed, []);
  assert.equal(log.entries.length, 5);
  assert.equal(JSON.stringify(log.entries).includes('123456789'), false);
  //a host key that is not valid does not matter for a participant
  assert.equal(await dialer.connect({ meetingId: '123456789', passcode: '1', hostKey: 'zz', host: false }), true);
  assert.equal(dialed.length, 1);
});

test('a Clear right after a Display is the echo, not a dismissal; one after a second is', async () => {
  const run = await boot({ overrides: OFF });
  await fill(run, { hostKey: '12345678' });
  assert.equal(widgetValue(run.mock, W.role), 'host');
  await tap(run, W.role, 'host');
  assert.equal(lastInput(run.mock).FeedbackId, FB.hostKey);
  //within 500 ms of the display
  run.mock.emit('UserInterface Message TextInput Clear', { FeedbackId: FB.hostKey });
  await advance(run);
  assert.equal(widgetValue(run.mock, W.role), 'host');
  assert.equal(widgetValue(run.mock, W.hostKey), 'Host key: ••••••••');
  //after a second the user dismissed it
  await advance(run, 1000);
  run.mock.emit('UserInterface Message TextInput Clear', { FeedbackId: FB.hostKey });
  await advance(run);
  assert.equal(widgetValue(run.mock, W.role), 'participant');
  assert.equal(widgetValue(run.mock, W.hostKey), 'Only for hosts: tap Host');
});

test('a Clear right after an answer is the echo of the answer', async () => {
  const run = await boot({ overrides: OFF });
  await tap(run, W.role, 'host');
  await advance(run, 1000);
  widget(run.mock, 'unrelated', 'released');
  await answer(run, FB.hostKey, '12345678');
  run.mock.emit('UserInterface Message TextInput Clear', { FeedbackId: FB.hostKey });
  await advance(run);
  assert.equal(widgetValue(run.mock, W.role), 'host');
});
