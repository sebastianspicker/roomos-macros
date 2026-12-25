import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  boot, cleanupAll, advance, tap, choose, answer, dismiss, idOf, prompts, inputs, alerts, dials, dtmf, lastInput, providers, connectCall, endCall,
  setCalls, logsOf, messageOf, DFN, PEXIP, NEVER, IN_DIAL, FB, PANEL, MINUTE, promptResponse, textInput
} from './helpers.js';
import { assertContract } from '../support/contract.js';

afterEach(cleanupAll);

test('one provider: the button asks for the number, then the PIN, dials, and sends the PIN as silent DTMF 4 s after connecting', async () => {
  const run = await boot();
  await tap(run);
  assert.equal(prompts(run.mock).length, 0, 'no provider prompt with one provider');
  assert.match(lastInput(run.mock).FeedbackId, /^prjSIP_fb_number_\d+$/);
  assert.equal(lastInput(run.mock).InputType, 'Numeric');
  assert.equal(lastInput(run.mock).SubmitText, 'Next');
  await answer(run, 'number', '97912345');
  assert.match(lastInput(run.mock).FeedbackId, /^prjSIP_fb_pin_\d+$/);
  assert.equal(lastInput(run.mock).InputType, 'PIN');
  assert.equal(lastInput(run.mock).SubmitText, 'Connect');
  await answer(run, 'pin', '123456');
  assert.deepEqual(dials(run.mock), ['97912345@conf.dfn.de']);
  assert.equal(alerts(run.mock).at(-1).Text, 'Connecting …');
  assert.equal(alerts(run.mock).length, 1);
  assert.deepEqual(dtmf(run.mock), [], 'not before the call is connected');
  await connectCall(run, '97912345@conf.dfn.de');
  await advance(run, 3000);
  assert.deepEqual(dtmf(run.mock), []);
  await advance(run, 1500);
  assert.deepEqual(dtmf(run.mock), [{ CallId: 1, DTMFString: '123456#', Feedback: 'Silent' }]);
  assert.equal(alerts(run.mock).length, 1, 'no error alert');
  await endCall(run);
  assertContract(run.mock, { prefix: 'prjSIP_' });
});

test('several providers: a prompt with the names and Cancel, then the number of that provider', async () => {
  const run = await boot({ overrides: providers(DFN, PEXIP) });
  await tap(run);
  const [prompt] = prompts(run.mock).map((p) => p.args);
  assert.match(prompt.FeedbackId, /^prjSIP_fb_provider_\d+$/);
  assert.deepEqual([1, 2, 3].map((n) => prompt[`Option.${n}`]), ['DFNconf', 'Pexip', 'Cancel']);
  assert.equal(prompt['Option.4'], undefined);
  assert.equal(inputs(run.mock).length, 0);
  await choose(run, 2);
  assert.equal(lastInput(run.mock).Title, 'Pexip: meeting number');
  await answer(run, 'number', '5551234');
  await answer(run, 'pin', '4711');
  assert.deepEqual(dials(run.mock), ['5551234@pexip.example.com']);
  await connectCall(run, '5551234@pexip.example.com');
  await advance(run, 2100);
  assert.deepEqual(dtmf(run.mock).map((d) => d.DTMFString), ['4711#']);
});

test('at most 4 providers are used, the others are left out with a warning', async () => {
  const more = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ ...NEVER, id, name: id.toUpperCase() }));
  const run = await boot({ overrides: providers(...more) });
  assert.equal(run.mock.logs.filter((l) => l.level === 'warn').length, 1);
  await tap(run);
  const [prompt] = prompts(run.mock).map((p) => p.args);
  assert.deepEqual([1, 2, 3, 4, 5].map((n) => prompt[`Option.${n}`]), ['A', 'B', 'C', 'D', 'Cancel']);
  assert.equal(prompt['Option.6'], undefined);
});

test('a number that is not valid is asked again with an error text, nothing is dialled', async () => {
  const run = await boot();
  await tap(run);
  for (const bad of ['', 'abc', '12', '97 912345', '9791.2345', '97912345@evil.com', '1234567890123', '-12345', '12\n34']) {
    await answer(run, 'number', bad);
    assert.match(lastInput(run.mock).Text, /not valid/, JSON.stringify(bad));
    assert.match(lastInput(run.mock).FeedbackId, /^prjSIP_fb_number_/);
  }
  assert.equal(inputs(run.mock).length, 10);
  assert.deepEqual(dials(run.mock), []);
  await answer(run, 'number', ' 9791 '.trim());
  assert.match(lastInput(run.mock).FeedbackId, /^prjSIP_fb_pin_/);
});

test('pin never: dials after the number, no PIN input, no DTMF', async () => {
  const run = await boot({ overrides: providers(NEVER) });
  await tap(run);
  assert.equal(lastInput(run.mock).SubmitText, 'Connect');
  await answer(run, 'number', '123456');
  assert.deepEqual(dials(run.mock), ['123456@plain.example.com']);
  assert.equal(inputs(run.mock).length, 1);
  await connectCall(run, '123456@plain.example.com');
  await advance(run, 10000);
  assert.deepEqual(dtmf(run.mock), []);
});

test('pin optional: an empty entry dials without DTMF; an invalid one is asked again', async () => {
  const run = await boot();
  await tap(run);
  await answer(run, 'number', '9791');
  assert.match(lastInput(run.mock).Text, /or leave it empty/);
  await answer(run, 'pin', '12a4');
  assert.match(lastInput(run.mock).Text, /not valid/);
  await answer(run, 'pin', '123');
  assert.match(lastInput(run.mock).Text, /not valid/);
  assert.deepEqual(dials(run.mock), []);
  await answer(run, 'pin', '');
  assert.deepEqual(dials(run.mock), ['9791@conf.dfn.de']);
  await connectCall(run, '9791@conf.dfn.de');
  await advance(run, 10000);
  assert.deepEqual(dtmf(run.mock), []);
});

test('pin required: an empty entry is asked again', async () => {
  const run = await boot({ overrides: providers(PEXIP) });
  await tap(run);
  await answer(run, 'number', '1234');
  assert.doesNotMatch(lastInput(run.mock).Text, /leave it empty/);
  await answer(run, 'pin', '');
  assert.match(lastInput(run.mock).Text, /not valid/);
  assert.deepEqual(dials(run.mock), []);
  await answer(run, 'pin', '12345678');
  assert.equal(dials(run.mock).length, 1);
});

test('{pin} in the dial template: the PIN is part of the address and no DTMF is sent', async () => {
  const run = await boot({ overrides: providers(IN_DIAL) });
  await tap(run);
  await answer(run, 'number', '4242');
  await answer(run, 'pin', '987654');
  assert.deepEqual(dials(run.mock), ['4242*987654@bridge.example.org']);
  await connectCall(run, '4242*987654@bridge.example.org');
  await advance(run, 10000);
  assert.deepEqual(dtmf(run.mock), []);
});

test('the DTMF is not sent when the call ends before the delay, and nothing is said', async () => {
  const run = await boot();
  await tap(run);
  await answer(run, 'number', '9791');
  await answer(run, 'pin', '123456');
  await connectCall(run, '9791@conf.dfn.de');
  await advance(run, 2000);
  await endCall(run, '1', { CauseType: 'RemoteDisconnect' });
  await advance(run, 10000);
  assert.deepEqual(dtmf(run.mock), []);
  assert.equal(alerts(run.mock).length, 1, 'only "Connecting"');
});

test('a DTMF that fails while the call exists shows the alert', async () => {
  const run = await boot();
  run.mock.failCommand('call dtmfsend', new Error('refused'));
  await tap(run);
  await answer(run, 'number', '9791');
  await answer(run, 'pin', '123456');
  await connectCall(run, '9791@conf.dfn.de');
  await advance(run, 5000);
  assert.equal(alerts(run.mock).at(-1).Text, 'The PIN could not be sent, enter it with the keypad.');
  assert.ok(dtmf(run.mock).length >= 1);
});

test('the user hangs up before connecting (LocalDisconnect): no alert; another cause: an alert', async () => {
  const run = await boot();
  for (const [cause, expected] of [['LocalDisconnect', 1], ['RemoteDisconnect', 3]]) {
    await tap(run);
    await answer(run, 'number', '9791');
    await answer(run, 'pin', '');
    setCalls(run.mock, [{ id: '1', Status: 'Dialling', RemoteNumber: '9791@conf.dfn.de' }]);
    await advance(run, 100);
    await endCall(run, '1', { CauseType: cause });
    await advance(run, 1000);
    //"Connecting" and, with another cause, the failure alert (the second dial adds its own "Connecting")
    assert.equal(alerts(run.mock).length, expected, cause);
  }
  assert.equal(alerts(run.mock).at(-1).Text, 'The call could not be set up. Check the meeting number and try again.');
});

test('a call that ends before it connected logs its Cause_Type and Cause_Value, not the number, the PIN or the CauseString', async () => {
  const run = await boot();
  await tap(run);
  await answer(run, 'number', '97912345');
  await answer(run, 'pin', '123456');
  setCalls(run.mock, [{ id: '1', Status: 'Dialling', RemoteNumber: '97912345@conf.dfn.de' }]);
  await advance(run, 100);
  await endCall(run, '1', { CauseType: 'RemoteBusy', CauseValue: '486', CauseString: 'busy 97912345@conf.dfn.de' });
  await advance(run, 1000);
  const lines = logsOf(run.mock, 'warn').filter((l) => messageOf(l) === 'The call could not be set up');
  assert.equal(lines.length, 1);
  assert.equal(lines[0].args[0]['Cause_Type'], 'RemoteBusy');
  assert.equal(lines[0].args[0]['Cause_Value'], '486');
  assert.equal(lines[0].args[0]['Reason'], 'disconnected');
  const text = JSON.stringify(lines[0].args);
  assert.doesNotMatch(text, /97912345|123456|conf\.dfn\.de|busy/);
});

test('a call that the user ended before it connected logs at info level', async () => {
  const run = await boot();
  await tap(run);
  await answer(run, 'number', '9791');
  await answer(run, 'pin', '');
  setCalls(run.mock, [{ id: '1', Status: 'Dialling', RemoteNumber: '9791@conf.dfn.de' }]);
  await advance(run, 100);
  await endCall(run, '1', { CauseType: 'LocalDisconnect' });
  await advance(run, 1000);
  assert.equal(logsOf(run.mock, 'info').filter((l) => messageOf(l) === 'The call could not be set up').length, 1);
  assert.equal(logsOf(run.mock, 'warn').filter((l) => messageOf(l) === 'The call could not be set up').length, 0);
});

test('a dial that the device refuses shows an alert', async () => {
  const run = await boot();
  run.mock.failCommand('dial', new Error('refused'), { times: 1 });
  await tap(run);
  await answer(run, 'number', '9791');
  await answer(run, 'pin', '');
  assert.deepEqual(alerts(run.mock).map((a) => a.Text), ['The call could not be set up. Check the meeting number and try again.']);
  //the flow is over: the next tap starts a new one
  await tap(run);
  assert.match(lastInput(run.mock).FeedbackId, /^prjSIP_fb_number_/);
});

test('DIAL_BUSY: a second join while a call is being set up shows an alert and dials once', async () => {
  const run = await boot();
  await tap(run);
  await answer(run, 'number', '9791');
  await answer(run, 'pin', '');
  setCalls(run.mock, [{ id: '1', Status: 'Dialling', RemoteNumber: '9791@conf.dfn.de' }]);
  await advance(run, 100);
  await tap(run);
  await answer(run, 'number', '97912345');
  await answer(run, 'pin', '');
  assert.equal(dials(run.mock).length, 1);
  assert.equal(alerts(run.mock).at(-1).Text, 'A call is already being set up, please wait.');
  await connectCall(run, '9791@conf.dfn.de');
  await endCall(run);
});

for (const [step, setup] of [
  ['provider', async () => {}],
  ['number', async (run) => { await choose(run, 1); }],
  ['pin', async (run) => { await choose(run, 1); await answer(run, 'number', '4711'); }]
]) {
  test(`dismissing the ${step} step cancels the flow; a late answer is dropped`, async () => {
    const run = await boot({ overrides: providers(PEXIP, DFN) });
    await tap(run);
    await setup(run);
    const shown = inputs(run.mock).length + prompts(run.mock).length;
    const id = idOf(run.mock, step);
    await dismiss(run, step);
    if (step === 'provider') promptResponse(run.mock, id, '1');
    else textInput(run.mock, id, step === 'number' ? '4711' : '12345678');
    await advance(run, 100);
    assert.equal(inputs(run.mock).length + prompts(run.mock).length, shown, 'nothing follows');
    assert.deepEqual(dials(run.mock), []);
  });
}

test('Cancel in the provider prompt ends the flow', async () => {
  const run = await boot({ overrides: providers(DFN, PEXIP) });
  await tap(run);
  const id = idOf(run.mock, 'provider');
  await choose(run, 3);
  assert.equal(inputs(run.mock).length, 0);
  promptResponse(run.mock, id, '1');
  await advance(run, 100);
  assert.equal(inputs(run.mock).length, 0, 'the answer after Cancel is dropped');
});

test('a Clear event right after the display or an answer is an echo, not a dismissal', async () => {
  const run = await boot();
  await tap(run);
  run.mock.emit('UserInterface Message TextInput Clear', { FeedbackId: idOf(run.mock, 'number') });
  await advance(run, 100);
  await answer(run, 'number', '9791');
  run.mock.emit('UserInterface Message TextInput Clear', { FeedbackId: idOf(run.mock, 'pin') });
  await advance(run, 100);
  await answer(run, 'pin', '');
  assert.equal(dials(run.mock).length, 1);
});

test('stale answers are dropped: other FeedbackIds, an earlier flow, an answer out of turn', async () => {
  const run = await boot({ overrides: providers(DFN, PEXIP) });
  await tap(run);
  const first = idOf(run.mock, 'provider');
  await choose(run, 1);
  const firstNumber = idOf(run.mock, 'number');
  //a new tap starts a new flow with new ids
  await tap(run);
  assert.notEqual(idOf(run.mock, 'provider'), first);
  textInput(run.mock, firstNumber, '9791');
  promptResponse(run.mock, first, '1');
  textInput(run.mock, 'prjSIP_fb_number', '9791');
  textInput(run.mock, `${FB.number}_${idOf(run.mock, 'provider').split('_').at(-1)}`, '9791');
  textInput(run.mock, 'other_fb', '9791');
  await advance(run, 100);
  assert.deepEqual(dials(run.mock), []);
  assert.equal(inputs(run.mock).length, 1, 'only the number input of the first flow');
  await choose(run, 2);
  assert.equal(inputs(run.mock).length, 2);
  //an answer for the number when the PIN is asked
  await answer(run, 'number', '4711');
  textInput(run.mock, idOf(run.mock, 'number'), '9999');
  await advance(run, 100);
  await answer(run, 'pin', '87654321');
  assert.deepEqual(dials(run.mock), ['4711@pexip.example.com']);
});

test('the flow is reset after 5 minutes without input', async () => {
  const run = await boot();
  await tap(run);
  await advance(run, 4 * MINUTE);
  await answer(run, 'number', '9791');
  await advance(run, 4 * MINUTE);
  assert.equal(run.mock.commandsOf('userinterface message textinput clear').length, 0, 'every answer restarts the time');
  await advance(run, 2 * MINUTE);
  assert.equal(run.mock.commandsOf('userinterface message textinput clear').length, 1, 'the PIN input was taken down');
  textInput(run.mock, idOf(run.mock, 'pin'), '1234');
  await advance(run, 100);
  assert.deepEqual(dials(run.mock), []);
});

for (const state of ['Standby', 'Halfwake']) {
  test(`the flow is reset at ${state}`, async () => {
    const run = await boot();
    await tap(run);
    run.mock.setStatus('Standby State', state);
    await advance(run, 100);
    assert.equal(run.mock.commandsOf('userinterface message textinput clear').length, 1);
    textInput(run.mock, idOf(run.mock, 'number'), '9791');
    await advance(run, 100);
    assert.equal(inputs(run.mock).length, 1);
  });
}

test('the flow is reset when the last call ends', async () => {
  const run = await boot();
  run.mock.setStatus('SystemUnit State NumberOfActiveCalls', '1');
  await advance(run, 100);
  await tap(run);
  run.mock.setStatus('SystemUnit State NumberOfActiveCalls', '0');
  await advance(run, 100);
  assert.equal(run.mock.commandsOf('userinterface message textinput clear').length, 1);
  textInput(run.mock, idOf(run.mock, 'number'), '9791');
  await advance(run, 100);
  assert.equal(inputs(run.mock).length, 1);
});

test('the texts are German on a German device and with language "de"; texts overrides win', async () => {
  const run = await boot({ overrides: providers(DFN, PEXIP), config: { 'UserInterface Language': 'German' } });
  assert.ok(run.mock.panelXml.get(PANEL).includes('<Name>Anderes Meeting (SIP)</Name>'));
  await tap(run);
  assert.deepEqual([prompts(run.mock)[0].args['Option.3']], ['Abbrechen']);
  await choose(run, 1);
  assert.equal(lastInput(run.mock).Title, 'DFNconf: Meeting-Nummer');
  await answer(run, 'number', 'x');
  assert.match(lastInput(run.mock).Text, /nicht gültig/);
  await answer(run, 'number', '9791');
  await answer(run, 'pin', '');
  assert.equal(alerts(run.mock).at(-1).Text, 'Verbindung wird aufgebaut …');

  const forced = await boot({ overrides: { ...providers(DFN), language: 'de', texts: { de: { panelName: 'Konferenz' }, en: {} } } });
  assert.ok(forced.mock.panelXml.get(PANEL).includes('<Name>Konferenz</Name>'));
});

test('the button follows a language change while the macro runs', async () => {
  const run = await boot();
  assert.ok(run.mock.panelXml.get(PANEL).includes('<Name>Other meeting (SIP)</Name>'));
  run.mock.setConfig('UserInterface Language', 'German');
  await advance(run, 1000);
  assert.ok(run.mock.panelXml.get(PANEL).includes('<Name>Anderes Meeting (SIP)</Name>'));
});

test('a call that ends while the first Status Call read is pending keeps its failure alert, no "Connecting"', async () => {
  const run = await boot();
  run.mock.hangStatus('Call');
  await tap(run);
  await answer(run, 'number', '9791');
  await answer(run, 'pin', '');
  run.mock.emit('CallDisconnect', { CallId: '1', CauseType: 'RemoteDisconnect' });
  await advance(run, 20000);
  assert.deepEqual(alerts(run.mock).map((a) => a.Text), ['The call could not be set up. Check the meeting number and try again.']);
});

//A dial whose answer has no CallId
const noCallId = { dial: (args, _body, { mock }) => { mock.records.push({ kind: 'dial', args }); return {}; } };

test('no CallId in the answer: a new call with the dialled user part is bound (the DTMF is sent)', async () => {
  const run = await boot({ extraCommands: noCallId });
  await tap(run);
  await answer(run, 'number', '9791');
  await answer(run, 'pin', '123456');
  await connectCall(run, 'sip:9791@conf.dfn.de', '5');
  await advance(run, 4500);
  assert.deepEqual(dtmf(run.mock).map((d) => d.DTMFString), ['123456#']);
});

test('no CallId in the answer: a new call with an empty number is bound', async () => {
  const run = await boot({ extraCommands: noCallId });
  await tap(run);
  await answer(run, 'number', '9791');
  await answer(run, 'pin', '123456');
  await connectCall(run, '', '5');
  await advance(run, 4500);
  assert.deepEqual(dtmf(run.mock).map((d) => d.DTMFString), ['123456#']);
});

test('no CallId in the answer: the only new call with another number is followed, but gets no PIN', async () => {
  const run = await boot({ extraCommands: noCallId });
  await tap(run);
  await answer(run, 'number', '9791');
  await answer(run, 'pin', '123456');
  setCalls(run.mock, [{ id: '5', RemoteNumber: 'someone@else.example.com' }]);
  await advance(run, 10000);
  assert.deepEqual(dtmf(run.mock), []);
  assert.ok(alerts(run.mock).some((args) => /PIN/.test(args.Text)), 'the user is told to enter the PIN');
  await endCall(run, '5');
});

test('no CallId in the answer: of two new calls only the one with the dialled number is taken', async () => {
  const run = await boot({ extraCommands: noCallId });
  await tap(run);
  await answer(run, 'number', '9791');
  await answer(run, 'pin', '123456');
  setCalls(run.mock, [{ id: '5', RemoteNumber: 'someone@else.example.com' }, { id: '6', RemoteNumber: 'sip:9791@conf.dfn.de' }]);
  await advance(run, 4500);
  assert.deepEqual(dtmf(run.mock).map((d) => [String(d.CallId), d.DTMFString]), [['6', '123456#']]);
});

test('a reset while the input is taken down, with an answer that starts a dial, does not interrupt the dial', async () => {
  const run = await boot({ overrides: providers(NEVER) });
  await tap(run);
  const shown = inputs(run.mock).length;
  const clear = run.mock.hold('userinterface message textinput clear');
  const alert = run.mock.hold('userinterface message alert display');
  run.mock.setStatus('Standby State', 'Standby');
  await advance(run, 100);
  assert.equal(clear.arrivals, 1, 'the reset takes the input down, and that waits');
  await answer(run, 'number', '4711');
  assert.equal(run.mock.records.filter((r) => r.kind === 'dial').length, 1);
  clear.release();
  await advance(run, 100);
  //the dial is still going on (its alert is held): a new tap does not start a flow
  await tap(run);
  assert.equal(inputs(run.mock).length, shown, 'no new input while the dial is going on');
  alert.release();
  await advance(run, 100);
});

test('a tap while the input is taken down, with an answer that starts a dial, does not interrupt the dial', async () => {
  const run = await boot({ overrides: providers(NEVER) });
  await tap(run);
  const shown = inputs(run.mock).length;
  const clear = run.mock.hold('userinterface message textinput clear');
  const alert = run.mock.hold('userinterface message alert display');
  await tap(run);
  await answer(run, 'number', '4711');
  assert.equal(run.mock.records.filter((r) => r.kind === 'dial').length, 1);
  clear.release();
  await advance(run, 100);
  assert.equal(inputs(run.mock).length, shown, 'no new input while the dial is going on');
  alert.release();
  await advance(run, 100);
});
