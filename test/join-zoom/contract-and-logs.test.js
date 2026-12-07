import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  boot, restart, cleanupAll, tap, answer, advance, W, FB, PANEL, logDump, logs, widgetValue, xmlOf, connectCall, endCall, dials, dtmf, tool, widget
} from './helpers.js';
import { fill, OFF } from './flow.js';
import { assertContract } from '../support/contract.js';

afterEach(cleanupAll);

const ID = '98765432101';
const PASSCODE = '424242';
const HOST_KEY = '13579246';
const PIN = '8642';
const PROMPTS = { ...OFF, style: 'prompts' };

test('a full host join and the personal room never put the passcode, host key or PIN into a log, a command or the screen', async () => {
  const run = await boot({ overrides: { ...OFF, personal: { enabled: true, pin: PIN }, dtmfFeedback: 'On' } });
  //host join through the panel
  await fill(run, { id: ID, passcode: PASSCODE, hostKey: HOST_KEY });
  await tap(run, W.connect);
  await connectCall(run, `${ID}.${PASSCODE}.504.${HOST_KEY}@zoomcrc.com`);
  widget(run.mock, tool('ToggleRecord'), 'released');
  await advance(run, 3000);
  await endCall(run);
  //the same values through the personal room
  for (const [button, fb, value] of [[W.storeMeetingId, FB.personalMeetingId, ID], [W.storePasscode, FB.personalPasscode, PASSCODE], [W.storeHostKey, FB.personalHostKey, HOST_KEY]]) {
    await tap(run, button);
    await answer(run, FB.pin, PIN);
    await answer(run, fb, value);
  }
  await tap(run, W.personalStart);
  await answer(run, FB.pin, PIN);
  await connectCall(run, `${ID}.${PASSCODE}.504.${HOST_KEY}@zoomcrc.com`);
  await endCall(run);
  //a wrong entry and a wrong PIN
  await tap(run, W.meetingIdEnter);
  await answer(run, FB.meetingId, `${ID}.${PASSCODE}`);
  await tap(run, W.storePasscode);
  await answer(run, FB.pin, '1357');

  assert.deepEqual(dials(run.mock), [`${ID}.${PASSCODE}.504.${HOST_KEY}@zoomcrc.com`, `${ID}.${PASSCODE}.504.${HOST_KEY}@zoomcrc.com`]);
  assert.deepEqual(dtmf(run.mock).map((d) => d.DTMFString), ['*172']);

  const logged = logDump(run.mock);
  assert.ok(logged.length > 100, 'there is something to scan');
  for (const secret of [PASSCODE, HOST_KEY, PIN, ID]) {
    assert.equal(logged.includes(secret), false, `the log holds ${secret}`);
  }
  //no part of the meeting ID: no run of 3 or more of its digits (the ID is never logged, not even masked)
  for (let i = 0; i + 3 <= ID.length; i++) {
    assert.equal(logged.includes(ID.slice(i, i + 3)), false, `the log holds a part of the meeting ID (${ID.slice(i, i + 3)})`);
  }
  assert.match(logged, /as host/, 'the log names the role');

  //the commands: Dial, DTMFSend and the storage may carry the values; the screen may show the meeting ID, never the secrets
  const STORAGE_OR_DIAL = ['dial', 'call dtmfsend', 'macros macro save'];
  const SCREEN = (key) => key.startsWith('userinterface message ') || key === 'userinterface extensions widget setvalue';
  for (const command of run.mock.commands) {
    const text = JSON.stringify(command.args) + JSON.stringify(command.body ?? '');
    if (STORAGE_OR_DIAL.includes(command.key)) continue;
    for (const secret of [PASSCODE, HOST_KEY, PIN]) {
      assert.equal(text.includes(secret), false, `${command.path} carries a secret`);
    }
    if (!SCREEN(command.key)) assert.equal(text.includes(ID), false, `${command.path} carries the meeting ID`);
  }
  //the PIN is only ever compared, never stored
  assert.equal(run.mock.commandsOf('macros macro save').some((c) => String(c.body).includes(PIN)), false);
  assert.equal(JSON.stringify([...run.mock.widgets]).includes(PASSCODE), false);
});

test('the style prompts keeps the secrets off the screen and out of the log as well', async () => {
  const run = await boot({ overrides: { ...OFF, style: 'prompts' } });
  run.mock.emit('UserInterface Extensions Panel Clicked', { PanelId: PANEL });
  await advance(run);
  await answer(run, FB.meetingId, ID);
  run.mock.emit('UserInterface Message Prompt Response', { FeedbackId: FB.role, OptionId: '2' });
  await advance(run);
  await answer(run, FB.passcode, PASSCODE);
  await answer(run, FB.hostKey, HOST_KEY);
  run.mock.emit('UserInterface Message Prompt Response', { FeedbackId: FB.confirm, OptionId: '1' });
  await advance(run);
  assert.equal(dials(run.mock).length, 1);
  const logged = logDump(run.mock);
  for (const secret of [PASSCODE, HOST_KEY, ID]) assert.equal(logged.includes(secret), false, secret);
  const shown = JSON.stringify(run.mock.ui.filter((u) => u.kind === 'prompt display'));
  for (const secret of [PASSCODE, HOST_KEY]) assert.equal(shown.includes(secret), false, secret);
});

test('the contract holds after a join, a call and a restart', async () => {
  const run = await boot({ overrides: { ...OFF, personal: { enabled: true } } });
  await fill(run, { hostKey: HOST_KEY });
  await tap(run, W.connect);
  await connectCall(run, `123456789.4242.504.${HOST_KEY}@zoomcrc.com`);
  await endCall(run);
  assertContract(run.mock, { prefix: 'prjZOOM_' });
  const second = await restart(run);
  assertContract(second.mock, { prefix: 'prjZOOM_' });
  assert.equal(second.mock.commandsOf('userinterface extensions panel save').length, 0, 'the panel is not saved again');
});

test('the texts follow UserInterface Language: German at the start', async () => {
  const run = await boot({ config: { 'UserInterface Language': 'German' }, overrides: OFF });
  assert.ok(xmlOf(run.mock).includes('Zoom beitreten'));
  assert.ok(xmlOf(run.mock).includes('Mit Zoom verbinden'));
  assert.equal(widgetValue(run.mock, W.passcode), 'Kenncode');
  await tap(run, W.connect);
  assert.equal(run.mock.ui.filter((u) => u.kind === 'textinput display').at(-1).args.Title, 'Keine Meeting-ID');
});

test('the texts follow UserInterface Language: a change while the macro runs rebuilds the panel', async () => {
  const run = await boot({ overrides: OFF });
  assert.ok(xmlOf(run.mock).includes('Connect to Zoom'));
  run.mock.setConfig('UserInterface Language', 'German');
  await advance(run, 1000);
  assert.ok(xmlOf(run.mock).includes('Mit Zoom verbinden'));
  assert.equal(widgetValue(run.mock, W.passcode), 'Kenncode');
  run.mock.setConfig('UserInterface Language', 'French');
  await advance(run, 1000);
  assert.ok(xmlOf(run.mock).includes('Connect to Zoom'));
});

test('language "de" forces German, texts overrides win', async () => {
  const run = await boot({ overrides: { language: 'de', texts: { de: { connect: 'Los' }, en: {} } } });
  assert.ok(xmlOf(run.mock).includes('<Name>Los</Name>'));
  assert.ok(xmlOf(run.mock).includes('Kenncode'));
});

test('a value that is not valid in the configuration falls back to the default with a warning', async () => {
  const run = await boot({ overrides: { style: 'weird', formTimeoutSeconds: 1, meetingIdDigits: { min: 9, max: 3 }, dtmfFeedback: 'Loud' } });
  const warnings = run.mock.logs.filter((l) => l.level === 'warn').map((l) => JSON.stringify(l.args));
  for (const key of ['style', 'formTimeoutSeconds', 'meetingIdDigits', 'dtmfFeedback']) {
    assert.equal(warnings.filter((w) => w.includes(key)).length, 1, key);
  }
  assert.equal(widgetValue(run.mock, W.meetingId), 'Meeting ID (5-40 digits)');
  assert.deepEqual(run.mock.unhandled, []);
});

test('a warning when the personal room is on with style prompts, and for a language that is not valid', async () => {
  const run = await boot({ overrides: { ...PROMPTS, personal: { enabled: true }, language: 'fr' } });
  const warnings = logs(run.mock, 'warn').map((l) => JSON.stringify(l.args));
  assert.equal(warnings.filter((w) => /style 'panel'/.test(w)).length, 1);
  assert.equal(warnings.filter((w) => /language/.test(w)).length, 1);
});
