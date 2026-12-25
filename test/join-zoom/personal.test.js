import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  boot, restart, cleanupAll, tap, answer, advance, W, FB, hasWidget, widgetValue, entryOf, dials, inputs, lastInput, prompts, lastPrompt, choose, dismiss, xmlOf, logs
} from './helpers.js';
import { alerts, soundsPlayed, OFF } from './flow.js';

afterEach(cleanupAll);

const PERSONAL = { ...OFF, personal: { enabled: true } };
const PIN = '8642';
const WITH_PIN = { ...OFF, personal: { enabled: true, pin: PIN } };

async function store(run, name, fb, value, pin) {
  await tap(run, W[name]);
  if (pin !== undefined) await answer(run, FB.pin, pin);
  await answer(run, fb, value);
}
async function storeAll(run, pin) {
  await store(run, 'storeMeetingId', FB.personalMeetingId, '98765432101', pin);
  await store(run, 'storePasscode', FB.personalPasscode, '424242', pin);
  await store(run, 'storeHostKey', FB.personalHostKey, '13579246', pin);
}

test('the personal page exists only when personal.enabled is true', async () => {
  const off = await boot();
  assert.equal(hasWidget(off.mock, W.personalStart), false);
  assert.equal(xmlOf(off.mock).includes('prjZOOM_page_personal'), false);
  await cleanupAll();
  const on = await boot({ overrides: PERSONAL });
  for (const id of [W.personalInfo, W.storeMeetingId, W.storePasscode, W.storeHostKey, W.personalStart, W.personalClear]) {
    assert.ok(hasWidget(on.mock, id), id);
  }
  assert.equal(widgetValue(on.mock, W.personalInfo), 'Meeting ID: not set · Passcode: not set · Host key: not set');
});

test('the store buttons ask for an input and store it in Join_Zoom_Storage', async () => {
  const run = await boot({ overrides: PERSONAL });
  await tap(run, W.storeMeetingId);
  assert.equal(lastInput(run.mock).FeedbackId, FB.personalMeetingId);
  assert.equal(lastInput(run.mock).InputType, 'Numeric');
  await answer(run, FB.personalMeetingId, '98765432101');
  assert.deepEqual(entryOf(run.mock).personal, { meetingId: '98765432101', passcode: '', hostKey: '' });
  await tap(run, W.storePasscode);
  await answer(run, FB.personalPasscode, '424242');
  await tap(run, W.storeHostKey);
  assert.equal(lastInput(run.mock).InputType, 'PIN');
  await answer(run, FB.personalHostKey, '13579246');
  assert.deepEqual(entryOf(run.mock).personal, { meetingId: '98765432101', passcode: '424242', hostKey: '13579246' });
  //the page shows the id, and only whether the others are set
  assert.equal(widgetValue(run.mock, W.personalInfo), 'Meeting ID: 98765432101 · Passcode: set · Host key: set');
});

test('an invalid input is asked again with the error sound and not stored', async () => {
  const run = await boot({ overrides: PERSONAL });
  await tap(run, W.storeMeetingId);
  await answer(run, FB.personalMeetingId, '12');
  assert.equal(inputs(run.mock).length, 2);
  assert.match(lastInput(run.mock).Text, /needs 5-40 digits/);
  assert.deepEqual(soundsPlayed(run.mock), ['Binding']);
  assert.equal(entryOf(run.mock).personal, undefined);
  await answer(run, FB.personalMeetingId, '12345');
  assert.equal(entryOf(run.mock).personal.meetingId, '12345');
  await tap(run, W.storeHostKey);
  await answer(run, FB.personalHostKey, '123.4567');
  assert.equal(entryOf(run.mock).personal.hostKey, '');
});

test('an answer for a field that was not asked for is not stored', async () => {
  const run = await boot({ overrides: PERSONAL });
  await answer(run, FB.personalMeetingId, '98765432101');
  assert.equal(entryOf(run.mock).personal, undefined);
  await tap(run, W.storeMeetingId);
  await answer(run, FB.personalPasscode, '1234');
  assert.equal(entryOf(run.mock).personal, undefined);
});

test('a dismissed input stores nothing, a late answer is dropped', async () => {
  const run = await boot({ overrides: PERSONAL });
  await tap(run, W.storeMeetingId);
  await dismiss(run, FB.personalMeetingId);
  await answer(run, FB.personalMeetingId, '98765432101');
  assert.equal(entryOf(run.mock).personal, undefined);
});

test('deleting the stored room asks first: Cancel keeps it, Delete removes it, an answer after the form was cleared does nothing', async () => {
  const run = await boot({ overrides: PERSONAL });
  await storeAll(run);
  const stored = entryOf(run.mock).personal;
  await tap(run, W.personalClear);
  const question = lastPrompt(run.mock);
  assert.equal(question.Title, 'Delete the personal room?');
  assert.deepEqual([question['Option.1'], question['Option.2']], ['Cancel', 'Delete']);
  assert.deepEqual(entryOf(run.mock).personal, stored, 'nothing is deleted before the answer');
  await choose(run, FB.personalClear, '1');
  assert.deepEqual(entryOf(run.mock).personal, stored);
  await choose(run, FB.personalClear, '2');
  assert.deepEqual(entryOf(run.mock).personal, stored, 'the question was answered already');
  await tap(run, W.personalClear);
  run.mock.setStatus('Standby State', 'Standby');
  await advance(run, 100);
  await choose(run, FB.personalClear, '2');
  assert.deepEqual(entryOf(run.mock).personal, stored);
  await tap(run, W.personalClear);
  await choose(run, FB.personalClear, '2');
  assert.equal(widgetValue(run.mock, W.personalInfo), 'Meeting ID: not set · Passcode: not set · Host key: not set');
  assert.equal(entryOf(run.mock).personal, null);
  const second = await restart(run);
  assert.equal(widgetValue(second.mock, W.personalInfo), 'Meeting ID: not set · Passcode: not set · Host key: not set');
});

test('the stored room is there after a restart', async () => {
  const run = await boot({ overrides: PERSONAL });
  await storeAll(run);
  const second = await restart(run);
  assert.equal(widgetValue(second.mock, W.personalInfo), 'Meeting ID: 98765432101 · Passcode: set · Host key: set');
});

test('Start dials the personal room as host', async () => {
  const run = await boot({ overrides: PERSONAL });
  await storeAll(run);
  await tap(run, W.personalStart);
  assert.deepEqual(dials(run.mock), ['98765432101.424242.504.13579246@zoomcrc.com']);
  assert.equal(prompts(run.mock).at(-1).FeedbackId, FB.connecting);
  assert.equal(prompts(run.mock).at(-1).Duration, 5);
});

test('Start without a stored room tells so and dials nothing', async () => {
  const run = await boot({ overrides: PERSONAL });
  await tap(run, W.personalStart);
  assert.deepEqual(dials(run.mock), []);
  assert.match(alerts(run.mock)[0].Text, /not set up/);
});

test('a room with only the meeting ID is started without passcode and host key', async () => {
  const run = await boot({ overrides: { ...PERSONAL, advancedOptions: { suppressZoomDtmfMenu: false } } });
  await store(run, 'storeMeetingId', FB.personalMeetingId, '98765432101');
  await tap(run, W.personalStart);
  assert.deepEqual(dials(run.mock), ['98765432101@zoomcrc.com']);
});

test('invalid values in the storage are dropped when the room is read', async () => {
  const run = await boot({ overrides: PERSONAL });
  await storeAll(run);
  const store = run.mock.macros.get('Join_Zoom_Storage');
  run.mock.macros.set('Join_Zoom_Storage', store.replace('424242', 'abc').replace('13579246', '12'));
  const second = await restart(run);
  assert.equal(widgetValue(second.mock, W.personalInfo), 'Meeting ID: 98765432101 · Passcode: not set · Host key: not set');
});

test('a room that could not be read at the start is read again before a store, so the other fields are kept', async () => {
  const run = await boot({ overrides: PERSONAL });
  await storeAll(run);
  const content = run.mock.macros.get('Join_Zoom_Storage');
  run.mock.macros.set('Join_Zoom_Storage', 'var memory = {');
  const second = await restart(run);
  assert.equal(widgetValue(second.mock, W.personalInfo), 'Meeting ID: not set · Passcode: not set · Host key: not set');
  second.mock.macros.set('Join_Zoom_Storage', content);
  await store(second, 'storePasscode', FB.personalPasscode, '777777');
  assert.deepEqual(entryOf(second.mock).personal, { meetingId: '98765432101', passcode: '777777', hostKey: '13579246' });
  assert.equal(widgetValue(second.mock, W.personalInfo), 'Meeting ID: 98765432101 · Passcode: set · Host key: set');
});

test('a room that cannot be read is never overwritten: the store shows the alert and writes nothing', async () => {
  const run = await boot({ overrides: PERSONAL });
  await storeAll(run);
  const content = run.mock.macros.get('Join_Zoom_Storage');
  run.mock.macros.set('Join_Zoom_Storage', 'var memory = {');
  const second = await restart(run);
  second.mock.macros.set('Join_Zoom_Storage', content);
  second.mock.failCommand('Macros Macro Get', new Error('Timeout'), { match: (args) => args?.Name === 'Join_Zoom_Storage' });
  const saves = () => second.mock.commandsOf('macros macro save').length;
  const before = saves();
  await store(second, 'storePasscode', FB.personalPasscode, '777777');
  assert.equal(saves(), before);
  assert.match(alerts(second.mock).at(-1).Text, /^Not saved\./);
  assert.equal(second.mock.macros.get('Join_Zoom_Storage'), content);
});

test('with a PIN, every action needs the PIN: store, clear and start', async () => {
  const run = await boot({ overrides: WITH_PIN });
  await store(run, 'storeMeetingId', FB.personalMeetingId, '98765432101', PIN);
  await store(run, 'storePasscode', FB.personalPasscode, '424242', PIN);
  await store(run, 'storeHostKey', FB.personalHostKey, '13579246', PIN);
  assert.deepEqual(entryOf(run.mock).personal, { meetingId: '98765432101', passcode: '424242', hostKey: '13579246' });
  const pinPrompts = () => inputs(run.mock).filter((i) => i.FeedbackId === FB.pin).length;
  assert.equal(pinPrompts(), 3, 'one PIN prompt per action, no unlock window');
  await tap(run, W.personalStart);
  assert.deepEqual(dials(run.mock), [], 'waits for the PIN');
  await answer(run, FB.pin, PIN);
  assert.equal(dials(run.mock).length, 1);
  assert.equal(pinPrompts(), 4);
  await tap(run, W.personalClear);
  assert.equal(entryOf(run.mock).personal.meetingId, '98765432101', 'waits for the PIN');
  await answer(run, FB.pin, PIN);
  assert.equal(entryOf(run.mock).personal.meetingId, '98765432101', 'asks after the PIN');
  await choose(run, FB.personalClear, '2');
  assert.equal(entryOf(run.mock).personal, null);
  assert.equal(pinPrompts(), 5);
});

test('a wrong PIN does nothing', async () => {
  const run = await boot({ overrides: WITH_PIN });
  await storeAll(run, PIN);
  const inputsBefore = inputs(run.mock).length;

  await tap(run, W.storeMeetingId);
  await answer(run, FB.pin, '1111');
  await answer(run, FB.pin, '2222');
  assert.equal(inputs(run.mock).slice(inputsBefore).some((i) => i.FeedbackId === FB.personalMeetingId), false, 'no store input');
  await dismiss(run, FB.pin);

  await tap(run, W.personalStart);
  await answer(run, FB.pin, '1111');
  await dismiss(run, FB.pin);
  assert.deepEqual(dials(run.mock), []);

  await tap(run, W.personalClear);
  await answer(run, FB.pin, '1111');
  await dismiss(run, FB.pin);
  assert.equal(JSON.stringify(entryOf(run.mock).personal), JSON.stringify({ meetingId: '98765432101', passcode: '424242', hostKey: '13579246' }));
});

test('a PIN that is not 4 to 8 digits keeps the personal actions closed', async () => {
  const run = await boot({ overrides: { ...OFF, personal: { enabled: true, pin: '12' } } });
  await tap(run, W.storeMeetingId);
  await advance(run);
  assert.equal(inputs(run.mock).some((i) => i.FeedbackId === FB.personalMeetingId), false);
  assert.equal(alerts(run.mock).length, 1);
});

test('the PIN is not shown anywhere', async () => {
  const run = await boot({ overrides: WITH_PIN });
  await storeAll(run, PIN);
  await tap(run, W.personalStart);
  await answer(run, FB.pin, PIN);
  const text = JSON.stringify([run.mock.ui, [...run.mock.widgets], run.mock.panelXml.get('prjZOOM_join')]);
  assert.equal(text.includes(PIN), false);
});

test('personal.pin that is not a text switches the personal room off (fail closed)', async () => {
  const run = await boot({ overrides: { ...OFF, personal: { enabled: true, pin: 1234 } } });
  assert.equal(logs(run.mock, 'error').filter((l) => /personal\.pin must be a text/.test(JSON.stringify(l.args))).length, 1);
  assert.equal(hasWidget(run.mock, W.personalStart), false);
  for (const id of [W.storeMeetingId, W.storePasscode, W.storeHostKey, W.personalStart, W.personalClear]) {
    await tap(run, id);
  }
  assert.equal(inputs(run.mock).length, 0);
  assert.deepEqual(dials(run.mock), []);
  assert.equal(entryOf(run.mock).personal, undefined);
});

test('the personal handlers do nothing when personal.enabled is false', async () => {
  const run = await boot({ overrides: OFF });
  for (const id of [W.storeMeetingId, W.storePasscode, W.storeHostKey, W.personalStart, W.personalClear]) {
    await tap(run, id);
  }
  assert.deepEqual(dials(run.mock), []);
  assert.equal(inputs(run.mock).length, 0);
  assert.equal(entryOf(run.mock).personal, undefined);
  assert.equal(run.mock.ui.filter((u) => u.kind === 'alert display').length, 0);
});

test('standby disarms a personal input: an answer that comes later is not stored', async () => {
  const run = await boot({ overrides: PERSONAL });
  await tap(run, W.storeMeetingId);
  assert.equal(lastInput(run.mock).Duration, 120);
  run.mock.setStatus('Standby State', 'Standby');
  await advance(run);
  await answer(run, FB.personalMeetingId, '98765432101');
  assert.equal(entryOf(run.mock).personal, undefined);
});

test('the end of the last call disarms a personal input too', async () => {
  const run = await boot({ overrides: PERSONAL });
  run.mock.setStatus('SystemUnit State NumberOfActiveCalls', '1');
  await advance(run);
  await tap(run, W.storePasscode);
  run.mock.setStatus('SystemUnit State NumberOfActiveCalls', '0');
  await advance(run);
  await answer(run, FB.personalPasscode, '4242');
  assert.equal(entryOf(run.mock).personal, undefined);
});

test('the saved panel never holds the meeting ID of the personal room', async () => {
  const run = await boot({ overrides: PERSONAL });
  await storeAll(run);
  const second = await restart(run);
  assert.equal(widgetValue(second.mock, W.personalInfo), 'Meeting ID: 98765432101 · Passcode: set · Host key: set');
  assert.ok(!xmlOf(second.mock).includes('98765432101'));
  //a panel that is saved anew, e.g. for another language
  second.mock.setConfig('UserInterface Language', 'German');
  await advance(second, 3000);
  assert.ok(!xmlOf(second.mock).includes('98765432101'));
  assert.match(widgetValue(second.mock, W.personalInfo), /98765432101/);
});

test('the idle timer of the form does not take down an input of the personal room that was opened just now', async () => {
  const run = await boot({ overrides: { ...PERSONAL, formTimeoutSeconds: 60 } });
  await tap(run, W.meetingIdEnter);
  await answer(run, FB.meetingId, '123456789');
  await advance(run, 50000);
  await tap(run, W.storeMeetingId);
  await advance(run, 20000);
  assert.equal(run.mock.commandsOf('userinterface message textinput clear').length, 0, 'the input stays on the screen');
  await answer(run, FB.personalMeetingId, '98765432101');
  assert.equal(entryOf(run.mock).personal?.meetingId, '98765432101');
});

test('the question before the room is deleted ends after two minutes, and with every reset of the form', async () => {
  const run = await boot({ overrides: WITH_PIN });
  await storeAll(run, PIN);
  const ask = async () => {
    await tap(run, W.personalClear);
    await answer(run, FB.pin, PIN);
  };
  await ask();
  assert.equal(lastPrompt(run.mock).Duration, 120);
  await advance(run, 121000);
  await choose(run, FB.personalClear, '2');
  assert.equal(entryOf(run.mock).personal.meetingId, '98765432101', 'too late');
  await ask();
  await choose(run, FB.personalClear, '2');
  assert.equal(entryOf(run.mock).personal, null);
});

test('the idle timer of the form also disarms the question before the room is deleted', async () => {
  const run = await boot({ overrides: { ...PERSONAL, formTimeoutSeconds: 30 } });
  await storeAll(run);
  await tap(run, W.meetingIdEnter);
  await answer(run, FB.meetingId, '12345678901');
  await tap(run, W.personalClear);
  await advance(run, 31000);
  await choose(run, FB.personalClear, '2');
  assert.equal(entryOf(run.mock).personal.meetingId, '98765432101');
});
