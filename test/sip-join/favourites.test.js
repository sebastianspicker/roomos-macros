import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  boot, cleanupAll, advance, answer, inputs, alerts, dials, dtmf, lastInput, providers, connectCall, endCall, warnings, allLogs,
  DFN, PEXIP, NEVER, IN_DIAL, PANEL, xmlOf, messageOf, logsOf, idOf
} from './helpers.js';
import { widget, textInput } from '../support/macro-harness.js';
import { assertContract, contractChecks } from '../support/contract.js';

afterEach(cleanupAll);

// Distinctive values, so a scan finds them wherever they leak
const NUMBER = '97135792468';
const PIN = '8642097';

const WIDE_INDIAL = { ...IN_DIAL, numberDigits: { min: 4, max: 12 }, pin: { ...IN_DIAL.pin, digits: { min: 4, max: 10 } } };
// A provider whose PIN can be 1 to 3 digits (the redaction of errors only masks runs of 4 or more digits)
const SHORT = {
  ...DFN, id: 'short', name: 'Short', dialTemplate: '{number}@short.example.com', numberDigits: { min: 4, max: 12 },
  pin: { ask: 'required', digits: { min: 1, max: 3 }, dtmfTemplate: '{pin}#', delaySeconds: 0 }
};
const fav = (extra = {}) => ({ id: 'lecture', name: { en: 'Lecture room', de: 'Hörsaal' }, provider: 'dfnconf', number: NUMBER, ...extra });
const withFavourites = (list, ...used) => ({ ...providers(...(used.length ? used : [DFN])), favourites: list });
const press = async (run, id) => { widget(run.mock, id, 'clicked', ''); await advance(run, 100); };

const history = () => ({
  'callhistory get': (args, _body, { mock }) => {
    mock.records.push({ kind: 'callhistory get', args });
    return { Entry: mock.history.slice(0, args?.Limit ?? 1) };
  },
  'callhistory deleteentry': (args, _body, { mock }) => {
    mock.records.push({ kind: 'callhistory deleteentry', args });
    mock.history = mock.history.filter((entry) => String(entry.CallHistoryId) !== String(args?.CallHistoryId));
    return {};
  }
});
const deletes = (mock) => mock.recordsOf('callhistory deleteentry').map((r) => r.args.CallHistoryId);
const setRemote = (run, remoteNumber) => run.mock.setStatus('Call', [{ id: '1', CallType: 'Video', Status: 'Dialling', RemoteNumber: remoteNumber }]);

test('without favourites the panel is an action button without pages', async () => {
  const run = await boot();
  assert.equal(xmlOf(run.mock).includes('<Page>'), false);
  assert.equal(xmlOf(run.mock).includes('prjSIP_fav_'), false);
});

test('a favourite becomes a button of the panel page and the XML holds no number', async () => {
  const run = await boot({ overrides: withFavourites([fav(), fav({ id: 'second', name: 'Seminar' })]) });
  const xml = xmlOf(run.mock);
  assert.match(xml, /<WidgetId>prjSIP_fav_lecture<\/WidgetId><Name>Lecture room<\/Name>/);
  assert.match(xml, /<WidgetId>prjSIP_fav_second<\/WidgetId><Name>Seminar<\/Name>/);
  assert.match(xml, /<WidgetId>prjSIP_other<\/WidgetId>/);
  assert.equal(xml.includes(NUMBER), false);
  assert.deepEqual(warnings(run.mock), []);
  assertContract(run.mock, { prefix: 'prjSIP_' });
});

test('every button has a row of its own (4 columns each); only the first row is named; the contract rejects a wider row', async () => {
  const run = await boot({ overrides: withFavourites(['a', 'b', 'c', 'd', 'e', 'f'].map((id) => fav({ id }))) });
  const rows = [...xmlOf(run.mock).matchAll(/<Row>([\s\S]*?)<\/Row>/g)].map((match) => match[1]);
  assert.equal(rows.length, 7);
  for (const row of rows) {
    assert.equal((row.match(/<Widget>/g) ?? []).length, 1);
    assert.match(row, /size=4/);
  }
  assert.equal(rows.filter((row) => row.startsWith('<Name>')).length, 2, 'the first favourite row and the row of the other number');
  assertContract(run.mock, { prefix: 'prjSIP_' });

  const wide = '<Row><Widget><WidgetId>x</WidgetId><Type>Button</Type><Options>size=4</Options></Widget><Widget><WidgetId>y</WidgetId><Type>Button</Type><Options>size=1</Options></Widget></Row>';
  const problems = contractChecks({ logs: [], commands: [], panelXml: new Map([['p', wide]]) });
  assert.match(problems.join('\n'), /a row is 5 columns wide/);
});

test('a favourite of a provider that asks for a PIN: the PIN is asked, then it dials; the log names the id', async () => {
  const run = await boot({ overrides: withFavourites([fav()]) });
  await press(run, 'prjSIP_fav_lecture');
  assert.match(lastInput(run.mock).FeedbackId, /^prjSIP_fb_pin_\d+$/);
  assert.equal(lastInput(run.mock).InputType, 'PIN');
  assert.deepEqual(dials(run.mock), []);
  await answer(run, 'pin', PIN);
  assert.deepEqual(dials(run.mock), [`${NUMBER}@conf.dfn.de`]);
  await connectCall(run, `${NUMBER}@conf.dfn.de`);
  await advance(run, 5000);
  assert.deepEqual(dtmf(run.mock).map((d) => d.DTMFString), [`${PIN}#`]);
  await endCall(run);
  assert.ok(logsOf(run.mock, 'info').map(messageOf).some((line) => line.includes('favourite lecture')));
});

test('a favourite of a provider without a PIN dials at once', async () => {
  const run = await boot({ overrides: withFavourites([fav({ id: 'plain', provider: 'plain', number: '5551234' })], DFN, NEVER) });
  await press(run, 'prjSIP_fav_plain');
  assert.deepEqual(dials(run.mock), ['5551234@plain.example.com']);
  assert.equal(inputs(run.mock).length, 0);
  assert.equal(alerts(run.mock).at(-1).Text, 'Connecting …');
});

test('an empty optional PIN dials without DTMF', async () => {
  const run = await boot({ overrides: withFavourites([fav()]) });
  await press(run, 'prjSIP_fav_lecture');
  await answer(run, 'pin', '');
  assert.deepEqual(dials(run.mock), [`${NUMBER}@conf.dfn.de`]);
  await connectCall(run, `${NUMBER}@conf.dfn.de`);
  await advance(run, 5000);
  assert.deepEqual(dtmf(run.mock), []);
  await endCall(run);
});

test('a required PIN is asked again when empty, nothing is dialled before it is valid', async () => {
  const run = await boot({ overrides: withFavourites([fav({ id: 'px', provider: 'pexip', number: '5551234' })], DFN, PEXIP) });
  await press(run, 'prjSIP_fav_px');
  await answer(run, 'pin', '');
  assert.deepEqual(dials(run.mock), []);
  assert.match(lastInput(run.mock).Text, /not valid/);
  await answer(run, 'pin', '4711');
  assert.deepEqual(dials(run.mock), ['5551234@pexip.example.com']);
});

test('the button for another number starts the normal flow; widget ids are matched exactly', async () => {
  const run = await boot({ overrides: withFavourites([fav()]) });
  await press(run, 'prjSIP_fav_lectur');
  await press(run, 'prjSIP_fav_lecture2');
  await press(run, 'prjSIP_join');
  assert.equal(inputs(run.mock).length, 0);
  await press(run, 'prjSIP_other');
  assert.match(lastInput(run.mock).FeedbackId, /^prjSIP_fb_number_\d+$/);
  assert.equal(dials(run.mock).length, 0);
});

test('only a clicked event starts a favourite', async () => {
  const run = await boot({ overrides: withFavourites([fav()]) });
  widget(run.mock, 'prjSIP_fav_lecture', 'pressed', '');
  widget(run.mock, 'prjSIP_fav_lecture', 'released', '');
  await advance(run, 100);
  assert.equal(inputs(run.mock).length, 0);
});

test('a favourite tapped while the number input is open replaces it; the late answer to the old input is dropped', async () => {
  const run = await boot({ overrides: withFavourites([fav()]) });
  await press(run, 'prjSIP_other');
  const oldId = idOf(run.mock, 'number');
  await advance(run, 1000);
  await press(run, 'prjSIP_fav_lecture');
  assert.match(lastInput(run.mock).FeedbackId, /^prjSIP_fb_pin_\d+$/);
  textInput(run.mock, oldId, '123456');
  await advance(run, 100);
  assert.deepEqual(dials(run.mock), []);
  assert.match(lastInput(run.mock).FeedbackId, /^prjSIP_fb_pin_\d+$/);
  await answer(run, 'pin', '');
  assert.deepEqual(dials(run.mock), [`${NUMBER}@conf.dfn.de`]);
});

test('a favourite tapped while a PIN input is open: the other favourite wins, the late PIN of the first is dropped', async () => {
  const run = await boot({ overrides: withFavourites([fav(), fav({ id: 'second', name: 'Seminar', number: '5550000' })]) });
  await press(run, 'prjSIP_fav_lecture');
  const oldId = idOf(run.mock, 'pin');
  await advance(run, 1000);
  await press(run, 'prjSIP_fav_second');
  const newId = idOf(run.mock, 'pin');
  assert.notEqual(newId, oldId);
  textInput(run.mock, oldId, PIN);
  await advance(run, 100);
  assert.deepEqual(dials(run.mock), []);
  await answer(run, 'pin', '');
  assert.deepEqual(dials(run.mock), ['5550000@conf.dfn.de']);
});

test('a double tap on a favourite without a PIN dials once', async () => {
  const run = await boot({ overrides: withFavourites([fav({ id: 'plain', provider: 'plain', number: '5551234' })], DFN, NEVER) });
  widget(run.mock, 'prjSIP_fav_plain', 'clicked', '');
  widget(run.mock, 'prjSIP_fav_plain', 'clicked', '');
  await advance(run, 200);
  widget(run.mock, 'prjSIP_fav_plain', 'clicked', '');
  await advance(run, 200);
  assert.equal(dials(run.mock).length, 1);
});

for (const [what, drop] of [
  ['standby', async (run) => { run.mock.setStatus('Standby State', 'Standby'); await advance(run, 100); }],
  ['the end of the last call', async (run) => {
    run.mock.setStatus('SystemUnit State NumberOfActiveCalls', '1');
    await advance(run, 100);
    run.mock.setStatus('SystemUnit State NumberOfActiveCalls', '0');
    await advance(run, 100);
  }]
]) {
  test(`the PIN input of a favourite is taken down at ${what}; a late answer dials nothing`, async () => {
    const run = await boot({ overrides: withFavourites([fav()]) });
    await press(run, 'prjSIP_fav_lecture');
    const id = idOf(run.mock, 'pin');
    await advance(run, 1000);
    await drop(run);
    assert.equal(run.mock.commandsOf('userinterface message textinput clear').length, 1);
    textInput(run.mock, id, PIN);
    await advance(run, 100);
    assert.deepEqual(dials(run.mock), []);
  });
}

test('a language change saves the panel again with the other name', async () => {
  const run = await boot({ overrides: withFavourites([fav()]) });
  assert.match(xmlOf(run.mock), /<Name>Lecture room<\/Name>/);
  const saves = run.mock.commandsOf('userinterface extensions panel save').length;
  run.mock.setConfig('UserInterface Language', 'German');
  await advance(run, 1000);
  assert.match(xmlOf(run.mock), /<Name>Hörsaal<\/Name>/);
  assert.equal(xmlOf(run.mock).includes('Lecture room'), false);
  assert.equal(run.mock.commandsOf('userinterface extensions panel save').length, saves + 1);
});

test('clearCallHistory \'auto\' deletes the entry of a favourite call also for a provider without {pin} (DFNconf)', async () => {
  const run = await boot({ overrides: withFavourites([fav()]), extraCommands: history() });
  run.mock.history = [];
  await press(run, 'prjSIP_fav_lecture');
  await answer(run, 'pin', '');
  await connectCall(run, `${NUMBER}@conf.dfn.de`);
  run.mock.history = [{ CallHistoryId: '3', CallbackNumber: `${NUMBER}@conf.dfn.de` }];
  assert.deepEqual(deletes(run.mock), [], 'not while the call runs');
  await endCall(run);
  await advance(run, 3000);
  assert.deepEqual(deletes(run.mock), ['3']);
});

test('a typed number keeps the old rule of \'auto\' (no delete without {pin}); clearCallHistory false keeps a favourite entry', async () => {
  const typed = await boot({ overrides: withFavourites([fav()]), extraCommands: history() });
  typed.mock.history = [];
  await press(typed, 'prjSIP_other');
  await answer(typed, 'number', '9791');
  await answer(typed, 'pin', '');
  await connectCall(typed, '9791@conf.dfn.de');
  await endCall(typed);
  await advance(typed, 3000);
  assert.deepEqual(deletes(typed.mock), []);
  cleanupAll();

  const kept = await boot({ overrides: { ...withFavourites([fav()]), clearCallHistory: false }, extraCommands: history() });
  kept.mock.history = [];
  await press(kept, 'prjSIP_fav_lecture');
  await answer(kept, 'pin', '');
  await connectCall(kept, `${NUMBER}@conf.dfn.de`);
  await endCall(kept);
  await advance(kept, 3000);
  assert.deepEqual(deletes(kept.mock), []);
});

test('a favourite call with {pin} in the address clears its history entry', async () => {
  const run = await boot({ overrides: withFavourites([fav({ id: 'indial', provider: 'indial' })], WIDE_INDIAL), extraCommands: history() });
  run.mock.history = [];
  await press(run, 'prjSIP_fav_indial');
  await answer(run, 'pin', PIN);
  assert.deepEqual(dials(run.mock), [`${NUMBER}*${PIN}@bridge.example.org`]);
  await connectCall(run, `${NUMBER}*${PIN}@bridge.example.org`);
  run.mock.history = [{ CallHistoryId: '7', CallbackNumber: `sip:${NUMBER}*${PIN}@bridge.example.org` }];
  assert.deepEqual(deletes(run.mock), [], 'not while the call runs');
  await endCall(run);
  await advance(run, 3000);
  assert.deepEqual(deletes(run.mock), ['7']);
});

// What a scan of a run must find nowhere
function scan(run, secrets) {
  const logged = allLogs(run.mock);
  assert.ok(run.mock.logs.length > 5 && logged.length > 200, 'there is something to scan');
  for (const secret of secrets) {
    assert.equal(logged.includes(secret), false, `the log holds ${secret}`);
  }
  assert.equal(logged.replace(/•••/g, '').includes('•'), false, 'no masked number either: the log uses the favourite id');
  assert.equal(JSON.stringify(run.mock.getStore('SIP_Join_Storage') ?? {}).includes(NUMBER), false);
  assert.equal(JSON.stringify([...run.mock.widgets]).includes(NUMBER), false);
  for (const command of run.mock.commands) {
    if (['dial', 'call dtmfsend'].includes(command.key)) continue;
    const text = JSON.stringify(command.args) + JSON.stringify(command.body ?? '');
    assert.equal(text.includes(PIN), false, `${command.path} carries the PIN`);
    assert.equal(text.includes(NUMBER), false, `${command.path} carries the number`);
  }
  assert.deepEqual(run.mock.unhandled, []);
  assert.deepEqual(run.mock.timerErrors, []);
}

test('every console call of favourite dials lacks the number, the PIN and the dial string; nothing is stored', async () => {
  const run = await boot({ overrides: withFavourites([fav(), fav({ id: 'indial', provider: 'indial' })], DFN, WIDE_INDIAL), extraCommands: history() });
  run.mock.history = [];
  await press(run, 'prjSIP_fav_lecture');
  await answer(run, 'pin', PIN);
  await connectCall(run, `${NUMBER}@conf.dfn.de`);
  run.mock.history = [{ CallHistoryId: 'h1', CallbackNumber: `${NUMBER}@conf.dfn.de` }];
  await advance(run, 5000);
  await endCall(run);
  await advance(run, 3000);
  run.mock.history = [];
  await press(run, 'prjSIP_fav_indial');
  await answer(run, 'pin', PIN);
  run.mock.history = [{ CallHistoryId: 'h2', CallbackNumber: `${NUMBER}*${PIN}@bridge.example.org` }];
  setRemote(run, `${NUMBER}*${PIN}@bridge.example.org`);
  await advance(run, 100);
  await endCall(run, '1', { CauseType: 'RemoteDisconnect' });
  await advance(run, 3000);
  run.mock.history = [];
  run.mock.failCommand('dial', Object.assign(new Error(`refused ${NUMBER} with pin ${PIN}`), { code: 'E_DIAL' }), { times: 1 });
  await press(run, 'prjSIP_fav_lecture');
  await answer(run, 'pin', PIN);
  run.mock.history = [{ CallHistoryId: 'h3', CallbackNumber: `${NUMBER}@conf.dfn.de` }];
  await advance(run, 5000);
  assert.equal(run.mock.commandsOf('dial').length, 3, 'the failing third dial was tried');
  assert.ok(warnings(run.mock).some((line) => /The dial was refused by the device/.test(line)), 'the refusal was logged');
  assert.deepEqual(deletes(run.mock), ['h1', 'h2', 'h3'], 'the real clear path ran under the scan');

  scan(run, [NUMBER, NUMBER.slice(0, 6), NUMBER.slice(-4), PIN, '@conf.dfn.de', 'bridge.example.org']);
  assertContract(run.mock, { prefix: 'prjSIP_', allowLogs: [/has \{pin\} in its dialTemplate/, /refused by the device/, /The call could not be set up/] });
});

// The redaction of errors in shared/join.js masks every digit run, so a device error that quotes a PIN of 1 to 3 digits does not reach the log
test('a short PIN (1 to 3 digits) is not logged', async () => {
  const run = await boot({ overrides: withFavourites([fav({ id: 'short', provider: 'short' })], SHORT) });
  run.mock.failCommand('dial', Object.assign(new Error(`refused ${NUMBER} with pin 731`), { code: 'E_DIAL' }), { times: 1 });
  await press(run, 'prjSIP_fav_short');
  await answer(run, 'pin', '731');
  await advance(run, 5000);
  assert.equal(allLogs(run.mock).includes('731'), false);
});

test('a short PIN is sent and not logged when the device does not quote it', async () => {
  const run = await boot({ overrides: withFavourites([fav({ id: 'short', provider: 'short' })], SHORT) });
  await press(run, 'prjSIP_fav_short');
  await answer(run, 'pin', '731');
  await connectCall(run, `${NUMBER}@short.example.com`);
  await advance(run, 1000);
  assert.deepEqual(dtmf(run.mock).map((d) => d.DTMFString), ['731#']);
  await endCall(run);
  const logged = allLogs(run.mock);
  assert.equal(logged.includes('731'), false);
  assert.equal(logged.includes(NUMBER), false);
});

test('invalid favourites are skipped with a warning that names the index and the reason, never the number', async () => {
  const secret = '4455667788';
  const list = [
    fav({ id: 'ok1' }),
    fav({ id: 'ok1', number: secret }),
    fav({ id: 'bad id', number: secret }),
    fav({ id: 'nopin', pin: '1234', number: secret }),
    fav({ id: 'noprov', provider: 'nowhere', number: secret }),
    fav({ id: 'letters', number: `${secret}ab` }),
    fav({ id: 'short', number: '12' }),
    fav({ id: 'noname', name: '' }),
    fav({ id: 'longname', name: 'x'.repeat(41), number: secret }),
    fav({ id: 'halfname', name: { en: 'Only' }, number: secret }),
    'text',
    fav({ id: 'ok2', number: '9791' }),
    fav({ id: 'OK1', number: '9792' }),
    fav({ id: 'a'.repeat(21), number: '9793' }),
    fav({ id: 'digits1234', number: '9794' }),
    fav({ id: 'withnum', name: 'Room 9795', number: '9795' }),
    fav({ id: 'longrun', name: { en: 'Call 123456', de: 'Ruf' }, number: '9796' }),
    fav({ id: 'extra', comment: 'x', number: '9797' }),
    fav({ id: 'dtmf', dtmf: '1#', number: '9798' }),
    fav({ id: 'pass', Passcode: '12', number: '9799' })
  ];
  const run = await boot({ overrides: withFavourites(list) });
  const warned = warnings(run.mock);
  assert.equal(warned.length, 18);
  for (const index of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 13, 14, 15, 16, 17, 18, 19]) {
    assert.ok(warned.some((line) => line.startsWith(`favourites[${index}] is skipped:`)), `favourites[${index}]`);
  }
  assert.equal(warned.filter((line) => /PINs are entered only on the touch panel/.test(line)).length, 3);
  assert.ok(warned.some((line) => /"comment" is not an option of a favourite/.test(line)));
  assert.ok(warned.some((line) => /used already/.test(line)));
  const logged = allLogs(run.mock);
  for (const value of [secret, '1234', '9795', '123456']) {
    assert.equal(logged.includes(value), false, `the log holds ${value}`);
  }
  const xml = xmlOf(run.mock);
  assert.match(xml, /prjSIP_fav_ok1/);
  assert.match(xml, /prjSIP_fav_ok2/);
  assert.equal(/prjSIP_fav_(bad|nopin|noprov|letters|short|noname|longname|halfname|OK1|digits|withnum|longrun|extra|dtmf|pass)/.test(xml), false);
  assert.equal((xml.match(/<WidgetId>prjSIP_fav_/g) ?? []).length, 2);
});

test('at most 6 favourites are used (one warning, no index); favourites must be a list', async () => {
  const many = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((id) => fav({ id }));
  const run = await boot({ overrides: withFavourites(many) });
  assert.equal(warnings(run.mock).length, 1);
  assert.match(warnings(run.mock)[0], /At most 6 favourites/);
  assert.equal((xmlOf(run.mock).match(/<WidgetId>prjSIP_fav_/g) ?? []).length, 6);
  const text = await boot({ overrides: { favourites: 'x' } });
  assert.match(warnings(text.mock).join(' '), /favourites must be a list/);
  assert.equal(xmlOf(text.mock).includes('<Page>'), false);
});

test('with the German texts the page and the names are German', async () => {
  const run = await boot({ overrides: { ...withFavourites([fav()]), language: 'de' } });
  assert.match(xmlOf(run.mock), /<Name>Hörsaal<\/Name>/);
  assert.match(xmlOf(run.mock), /Andere Konferenz/);
  assert.ok(run.mock.panelXml.has(PANEL));
});
