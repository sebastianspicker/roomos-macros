import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bootMacro, cleanupAll, PROFILES, textInput, message } from '../support/macro-harness.js';
import { configVariant } from '../support/variant.js';

afterEach(cleanupAll);

// dist/Collection_Probe.js is read-only unless config.active is true: it must never write configuration or call anything
// but the read commands below (plus the deliberately missing command of the error-shape question)
const NAME = 'Collection_Probe';
const FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'dist', `${NAME}.js`);
const T = { timeout: 60000 };
const READ_COMMANDS = ['macros macro get', 'camera preset list', 'bookings list', 'userinterface extensions list', 'macros runtime status', 'callhistory get', 'does not exist'];
const lines = (mock) => mock.logs.filter((l) => l.level === 'log' && String(l.args[0]).startsWith('[probe] ')).map((l) => String(l.args[0]));
const eventLines = (mock, kind) => lines(mock).filter((l) => new RegExp(`^\\[probe\\] Event \\S+ ${kind}: `).test(l));
const has = (mock, text) => lines(mock).some((line) => line.includes(text));

async function runToDone(clock, mock) {
  for (let i = 0; i < 400 && !has(mock, '[probe] Done'); i++) await clock.advance(5000);
  assert.ok(has(mock, '[probe] Done'), 'the probe reaches Done');
}

async function boot(options = {}) {
  const booted = await bootMacro({ name: NAME, file: FILE, ...options });
  await runToDone(booted.clock, booted.mock);
  return booted;
}

for (const profile of Object.keys(PROFILES)) {
  test(`probe on ${profile}: reads only, writes no configuration, logs no error and answers every question`, T, async () => {
    const { mock } = await boot({ profile });
    assert.equal(mock.configLog.length, 0, 'no configuration written');
    const keys = new Set(mock.commands.map((c) => c.key));
    assert.deepEqual([...keys].filter((key) => !READ_COMMANDS.includes(key)), []);
    assert.ok(keys.has('does not exist'), 'the missing command is asked on purpose');
    assert.equal(mock.panelXml.size, 0, 'no panel saved');
    assert.ok(!mock.logs.some((l) => l.level === 'error'), 'no error-level log');
    assert.deepEqual(mock.unhandled, []);
    assert.deepEqual(mock.timerErrors, []);

    const all = lines(mock);
    assert.ok(all.every((line) => line.length <= 1100), 'no line is longer than 1100 characters');
    const ids = [...new Set(all.map((line) => /^\[probe\] (Q\d+) /.exec(line)?.[1]).filter(Boolean))];
    assert.ok(ids.length > 80, `${ids.length} questions`);
    for (const id of ids) assert.ok(all.some((line) => line.startsWith(`[probe] Summary ${id} answered `) || line.startsWith(`[probe] Summary ${id} unavailable `)), `${id} has a Summary line`);
    assert.ok(all.indexOf('[probe] Done') > all.findLastIndex((line) => line.startsWith('[probe] Summary ')), 'Done follows the summary');
  });
}

test('probe: section F asks what the ASSUMPTION comments still assume, after section E, and only reads', T, async () => {
  const { mock } = await boot({
    extraCommands: { 'callhistory get': () => ({ Entry: [{ CallHistoryId: '7', CallbackNumber: 'sip:bob@example.com' }] }) },
    status: { 'Video Input Connector 2 Connected': 'True', 'Video Input Connector 2 SignalState': 'OK', 'Video Input Connector 2 Type': 'HDMI' }
  });
  const all = lines(mock);
  const labels = [
    'Status Standby State', 'doc Command Standby Activate', 'doc Command SystemUnit Boot', 'Status Call (shape)',
    'doc Event Bookings Updated|Start|End', 'Command CallHistory Get {Limit: 1} (shape)', 'doc Command UserInterface WebView Display',
    'doc Command Audio Volume Set', 'doc Command Macros Macro Activate', 'doc Command Macros Macro Deactivate', 'Config WebEngine Mode (value, doc)',
    'Status Video Output Connector (id, Connected)', 'Status Video Input Connector (id, Connected, SignalState)', 'Status Audio Volume'
  ];
  labels.forEach((label, i) => {
    const id = `Q${106 + i}`;
    assert.ok(all.some((line) => line.startsWith(`[probe] ${id} ${label}`)), `${id} ${label}`);
    assert.ok(all.some((line) => line.startsWith(`[probe] Summary ${id} `) && line.endsWith(` ${label}`)), `Summary ${id}`);
  });
  assert.ok(all.some((line) => line.startsWith('[probe] Q120 ')), 'section G follows section F with Q120');
  const at = (id) => all.findIndex((line) => line.startsWith(`[probe] ${id} `));
  assert.ok(at('Q105') >= 0 && at('Q105') < at('Q106'), 'F follows E (Q105 is the last question of section E)');
  assert.deepEqual(mock.commandsOf('callhistory get').map((c) => c.args), [{ Limit: 1 }]);
  const text = all.join('\n');
  assert.ok(text.includes('Q111 Command CallHistory Get {Limit: 1} (shape): {"Entry":[{"CallHistoryId":"string(1)","CallbackNumber":"string('));
  assert.ok(!text.includes('bob@example.com'), 'the number of the call is not logged');
  assert.ok(text.includes('Q118 Status Video Input Connector (id, Connected, SignalState): '));
  assert.equal(mock.configLog.length, 0);
});

test('probe: section G asks its questions after section F, only reads, and logs a macro by its version only', T, async () => {
  const sibling = '/********************************************************\nSibling 1-2-0\nSECRET-4711 code\n********************************************************/';
  const { mock, clock } = await boot({ macros: { Sibling: sibling } });
  const all = lines(mock);
  const labels = [
    'doc Command Audio VuMeter Start', 'doc Command Audio VuMeter Stop', 'doc Event Audio Input Connectors Microphone', 'doc Command Call Reject',
    'doc Command Call Disconnect', 'doc Event OutgoingCallIndication', 'doc Event CallDisconnect', 'doc Command Presentation Start',
    'Status Audio Input Connectors Microphone', 'Command Macros Macro Get Content (banner version only)',
    'Status Peripherals ConnectedDevice <ID> RoomAnalytics (per device)',
    'listen to status SystemUnit State NumberOfActiveCalls', 'listen to status SystemUnit State NumberOfInProgressCalls', 'listen to status Call',
    'listen to status RoomAnalytics PeoplePresence', 'listen to status RoomAnalytics PeopleCount Current', 'listen to status RoomAnalytics AmbientNoise Level A',
    'listen to status Conference Presentation LocalInstance', 'listen to event OutgoingCallIndication', 'listen to event CallDisconnect',
    'listen to event Audio Input Connectors Microphone', 'doc Configuration Cameras Camera[ 1] <setting> DefaultLevel|DefaultMode'
  ];
  labels.forEach((label, i) => {
    const id = `Q${120 + i}`;
    assert.ok(all.some((line) => line.startsWith(`[probe] ${id} ${label}`)), `${id} ${label}`);
    assert.ok(all.some((line) => line.startsWith(`[probe] Summary ${id} `) && line.endsWith(` ${label}`)), `Summary ${id}`);
  });
  assert.ok(!all.some((line) => line.startsWith('[probe] Q144 ')), 'section G has 24 questions (Q142 and Q143: Audio_Tuning)');
  const banner = all.find((line) => line.startsWith('[probe] Q129 '));
  assert.ok(banner.includes('{"name":"Sibling","startsWithComment":true,"version":"1-2-0"}'));
  assert.ok(!all.join('\n').includes('SECRET-4711'), 'the content is not logged');

  mock.setStatus('SystemUnit State NumberOfActiveCalls', 1);
  await clock.advance(10);
  mock.emit('OutgoingCallIndication', { CallId: 7 });
  mock.emit('CallDisconnect', { CallId: 7, Duration: 12, CauseType: 'LocalDisconnect', RemoteURI: 'sip:bob@example.com' });
  assert.ok(has(mock, 'NumberOfActiveCalls: 1'));
  assert.ok(has(mock, 'OutgoingCallIndication: {"fields":["CallId"],"CallId":7}'));
  assert.ok(has(mock, 'CallDisconnect (CallId, Duration): {"fields":["CallId","Duration","CauseType","RemoteURI"],"CallId":7,"Duration":12}'));
  assert.ok(!has(mock, 'bob@example.com'));
  assert.equal(mock.configLog.length, 0);
});

test('probe: the dist file keeps its configuration block', () => {
  const code = fs.readFileSync(FILE, 'utf8');
  assert.ok(code.includes('//[Collection_Probe Configuration Start]') && code.includes('//[Collection_Probe Configuration End]'));
  assert.ok(fs.statSync(FILE).size < 48 * 1024);
});

test('probe: a value over 3000 characters is split into parts of at most 1100 characters', T, async () => {
  const long = 'y'.repeat(3500);
  const { mock } = await boot({ docs: { 'Configuration Cameras Camera 1 Brightness Mode': { ValueSpace: { type: 'Literal', Value: [long] } } } });
  const parts = lines(mock).filter((line) => /^\[probe\] Q\d+ doc Configuration Cameras Camera 1 Brightness Mode \(part \d+\/\d+\): /.test(line));
  assert.ok(parts.length >= 4, `${parts.length} parts`);
  assert.ok(parts[0].includes('(part 1/'));
  assert.ok(parts.every((line) => line.length <= 1100));
  assert.ok(parts.map((line) => line.split('): ')[1]).join('').includes(long), 'the parts add up to the whole value');
});

test('probe: privacy, nothing from other macros, bookings, peripherals, SIP or diagnostics is logged', T, async () => {
  const sibling = `// SECRET-4711 ${'z'.repeat(100)}`;
  const { mock } = await boot({
    macros: { Sibling: sibling },
    bookings: [{ Id: '1', Title: 'Board meeting', Organizer: { FirstName: 'Alice', LastName: 'Example' }, Time: { StartTime: '2026-10-21T09:00:00Z' } }],
    status: {
      'Peripherals ConnectedDevice': [{ ID: 'p1', Type: 'TouchPanel', Name: 'Cisco Touch 10', Status: 'Connected', SerialNumber: 'FOC123', MACAddress: '00:11:22:33:44:55' }],
      'Diagnostics Message': [{ Type: 'NetworkLinkSpeed', Level: 'Warning', Description: 'Link to 10.1.2.3 is slow', References: 'FOC123' }],
      'SIP Registration': [{ URI: 'sip:alice@example.com', Status: 'Registered', Reason: '' }],
      'Webex Status': 'Registered',
      'Webex DeviceId': 'FOC123',
      'Cameras Camera 1 SerialNumber': 'FDO9876',
      'Cameras Camera 1 MacAddress': 'aa:bb:cc:dd:ee:ff',
      'Video Input Source 1 IPAddress': '192.168.7.9'
    }
  });
  const text = lines(mock).join('\n');
  assert.ok(text.includes('"SerialNumber":"<redacted>"'), 'the camera serial number key is kept, its value redacted');
  for (const secret of ['SECRET-4711', 'Board meeting', 'Alice', 'Example', 'FOC123', '10.1.2.3', '00:11:22:33:44:55', 'alice@example.com', 'FDO9876', 'aa:bb:cc:dd:ee:ff', '192.168.7.9']) {
    assert.ok(!text.includes(secret), `${secret} is not logged`);
  }
  assert.ok(text.includes(`"name":"Sibling","length":${sibling.length}`), 'the length of the sibling macro is logged');
  assert.ok(text.includes('"Name":"Cisco Touch 10"') && text.includes('"Status":"Connected"'), 'peripheral Type/Status/Name are logged');
  assert.ok(text.includes('"Booking":[{"Id":"string(1)","Title":"string(13)"'), 'bookings are logged as a shape');
  assert.ok(text.includes('"Status":"Registered"'), 'SIP Status is logged');
});

test('probe: a TextInput response logs its field names and the text length, never the text', T, async () => {
  const { mock } = await boot();
  textInput(mock, 'some_feedback', '4711');
  const line = eventLines(mock, 'TextInput Response')[0];
  assert.ok(line, 'the event is logged');
  assert.match(line, /^\[probe\] Event \d{4}-\d\d-\d\dT[\d:.]+Z TextInput Response: /);
  assert.deepEqual(JSON.parse(line.split('TextInput Response: ')[1]), { fields: ['FeedbackId', 'Text'], textLength: 4 });
  assert.ok(!lines(mock).some((l) => l.includes('4711')));
});

test('probe: a Message Send event logs field names, text length and whether it starts with a brace', T, async () => {
  const { mock } = await boot();
  message(mock, '{"secret":"abc"}');
  const line = eventLines(mock, 'Message Send')[0];
  assert.deepEqual(JSON.parse(line.split('Message Send: ')[1]), { fields: ['Text'], textLength: 16, startsWithBrace: true });
  assert.ok(!lines(mock).some((l) => l.includes('secret')));
});

test('probe: an unavailable path is logged and the run goes on', T, async () => {
  const { mock } = await boot();
  const all = lines(mock);
  assert.ok(all.some((l) => /Status Time SystemTime: <unavailable: No match on address expression>/.test(l)));
  assert.ok(all.some((l) => /Summary Q\d+ unavailable Status Time SystemTime/.test(l)));
  const missing = all.find((l) => l.includes('error of xapi.Command.Does.Not.Exist()'));
  assert.match(missing, /Unknown command: Does Not Exist/);
  const doc = all.find((l) => l.includes('error of xapi.config.get(Does Not Exist)'));
  assert.match(doc, /"message":"No match on address expression"/);
  assert.match(doc, /"code":null/);
});

test('probe: a hanging command is logged as <timeout> after 5 s and the run goes on', T, async () => {
  const { mock, clock } = await bootMacro({ name: NAME, file: FILE, extraCommands: { 'camera preset list': () => new Promise(() => { }) } });
  await clock.advance(4999);
  assert.ok(!has(mock, 'Camera Preset List: <timeout>'));
  assert.ok(!has(mock, '[probe] Done'));
  await clock.advance(1);
  assert.ok(has(mock, 'Command Camera Preset List: <timeout>'));
  await runToDone(clock, mock);
  assert.ok(lines(mock).some((l) => /Summary Q\d+ unavailable Command Camera Preset List/.test(l)));
});

test('probe: events are logged up to the cap, then suppressed, and stop after eventMinutes', T, async () => {
  const { mock, clock } = await boot();
  const widgetLines = () => eventLines(mock, 'Widget Action').filter((l) => !l.includes('suppressed'));
  for (let i = 0; i < 25; i++) mock.emit('UserInterface Extensions Widget Action', { WidgetId: `w${i}`, Type: 'clicked', Value: '' });
  assert.equal(widgetLines().length, 20);
  assert.equal(lines(mock).filter((l) => l.includes(' Widget Action: suppressed')).length, 1);
  mock.emit('UserInterface Extensions Event PageOpened', { PageId: 'p', PanelId: 'q' });
  mock.emit('CallDisconnect', { CauseType: 'LocalDisconnect', CauseValue: '16', RemoteURI: 'sip:bob@example.com' });
  const call = eventLines(mock, 'CallDisconnect')[0];
  assert.deepEqual(JSON.parse(call.split('CallDisconnect: ')[1]), { CauseType: 'LocalDisconnect', CauseValue: '16' });
  assert.ok(eventLines(mock, 'PageOpened').length === 1);

  await clock.advance(30 * 60000 - 1000);
  assert.ok(!has(mock, '[probe] Events end'));
  await clock.advance(1000);
  assert.ok(has(mock, '[probe] Events end'));
  const before = lines(mock).length;
  mock.emit('UserInterface Extensions Widget Action', { WidgetId: 'late', Type: 'clicked' });
  mock.emit('Message Send', { Text: 'late' });
  mock.setStatus('Standby State', 'Standby');
  await clock.advance(1000);
  assert.equal(lines(mock).length, before, 'no listener logs after Events end');
});

test('probe: a null entry in the Macro Get answer still ends the window and removes the listeners', T, async () => {
  const { mock, clock } = await boot({ extraCommands: { 'macros macro get': () => ({ Macro: [null, { Name: 'Other' }, { Name: 7 }] }) } });
  await clock.advance(30 * 60000);
  assert.ok(has(mock, '[probe] Events end'));
  const before = lines(mock).length;
  mock.emit('UserInterface Extensions Widget Action', { WidgetId: 'late', Type: 'clicked' });
  await clock.advance(1000);
  assert.equal(lines(mock).length, before, 'no listener logs after Events end');
});

test('probe: CallId and Duration of the call events are logged only when numeric', T, async () => {
  const { mock } = await boot();
  mock.emit('OutgoingCallIndication', { CallId: 'sip:bob@example.com' });
  mock.emit('CallDisconnect', { CallId: '12', Duration: 'bob@example.com' });
  assert.ok(has(mock, 'OutgoingCallIndication: {"fields":["CallId"],"CallId":"<non-numeric>"}'));
  assert.ok(has(mock, '"CallId":"12","Duration":"<non-numeric>"'));
  assert.ok(!has(mock, 'bob@example.com'));
});

test('probe: Bookings events log field names only', T, async () => {
  const { mock } = await boot();
  mock.emit('Bookings', { Updated: {}, Title: 'Board meeting' });
  const line = eventLines(mock, 'Bookings')[0];
  assert.deepEqual(JSON.parse(line.split(' Bookings: ')[1]), { fields: ['Updated', 'Title'] });
  assert.ok(!has(mock, 'Board meeting'));
});

test('probe: with active true the UI tests run and the probe panel is removed at Events end', T, async () => {
  const file = configVariant(NAME, { active: true });
  const { mock, clock } = await boot({ file });
  assert.equal(mock.configLog.length, 0, 'no configuration written');
  const xml = mock.panelXml.get('prjPROBE_panel');
  assert.ok(xml.includes('<Version>1.11</Version>') && xml.includes('<Location>HomeScreen</Location>'));
  assert.ok(xml.includes('<PageId>prjPROBE_page</PageId>') && xml.includes('<WidgetId>prjPROBE_btn</WidgetId>'));
  assert.deepEqual(mock.commandsOf('userinterface extensions panel update').map((c) => c.args),
    [{ PanelId: 'prjPROBE_panel', Name: 'Probe', Color: '#1170CF' }, { PanelId: 'prjPROBE_panel', Name: 'Probe' }]);
  const display = mock.ui.filter((u) => u.kind === 'textinput display');
  assert.equal(display.length, 1);
  assert.equal(display[0].args.FeedbackId, 'prjPROBE_ti');
  assert.equal(display[0].args.Duration, 10);
  assert.deepEqual(mock.recordsOf('message send').map((r) => r.args.Text.length).slice(0, 5), [255, 256, 1024, 4096, 8192]);
  assert.ok(mock.recordsOf('message send').slice(0, 5).every((r) => /^x+$/.test(r.args.Text)));
  assert.ok(has(mock, 'Command Message Send with 8192 characters: {"sent":8192,"resolved":true,"receivedLength":8192}'));
  assert.ok(mock.panels.has('prjPROBE_panel'));

  await clock.advance(30 * 60000);
  assert.ok(has(mock, '[probe] Events end'));
  assert.ok(!mock.panels.has('prjPROBE_panel'), 'the probe panel is removed');
  assert.deepEqual(mock.commandsOf('userinterface extensions panel remove').map((c) => c.args), [{ PanelId: 'prjPROBE_panel' }]);
  assert.equal(mock.configLog.length, 0);
  const keys = new Set(mock.commands.map((c) => c.key));
  for (const forbidden of ['dial', 'call disconnect', 'systemunit boot', 'webengine deletestorage', 'httpclient post', 'camera ramp']) {
    assert.ok(!keys.has(forbidden), `${forbidden} is never sent`);
  }
});

const ENVELOPE = JSON.stringify({ v: 1, from: 'Collection_Probe', topic: 'probe/check', data: { text: 'quote " brace { } backslash \\ end' } });
const UMLAUTS = 'Grüße: äöü ÄÖÜ ß € …';

test('probe: with active true Message Send carries a JSON envelope and umlauts unchanged (Q105, Q106)', T, async () => {
  const file = configVariant(NAME, { active: true });
  const { mock } = await boot({ file });
  assert.deepEqual(mock.recordsOf('message send').map((r) => r.args.Text).slice(5), [ENVELOPE, UMLAUTS]);
  assert.ok(has(mock, `Command Message Send with a JSON envelope: {"sent":${ENVELOPE.length},"resolved":true,"receivedLength":${ENVELOPE.length},"unchanged":true}`));
  assert.ok(has(mock, `Command Message Send with umlauts: {"sent":${UMLAUTS.length},"resolved":true,"receivedLength":${UMLAUTS.length},"unchanged":true}`));
});

test('probe: a Message Send that alters the text is logged as unchanged false with the received text', T, async () => {
  const file = configVariant(NAME, { active: true });
  const { mock } = await boot({
    file,
    extraCommands: {
      'message send': (args, _body, { emitLater }) => {
        emitLater('Message Send', { Text: args.Text.replace(/[^ -~]/g, '') });
        return {};
      }
    }
  });
  const stripped = UMLAUTS.replace(/[^ -~]/g, '');
  assert.ok(has(mock, `Command Message Send with a JSON envelope: {"sent":${ENVELOPE.length},"resolved":true,"receivedLength":${ENVELOPE.length},"unchanged":true}`));
  assert.ok(has(mock, `Command Message Send with umlauts: {"sent":${UMLAUTS.length},"resolved":true,"receivedLength":${stripped.length},"unchanged":false,"received":${JSON.stringify(stripped)}}`));
});

test('probe: TextInput Display is retried without Duration when it is rejected', T, async () => {
  const calls = [];
  const file = configVariant(NAME, { active: true });
  const { mock } = await boot({
    file,
    extraCommands: {
      'userinterface message textinput display': (args) => {
        calls.push(args);
        if (args.Duration !== undefined) throw new Error('Unknown parameter Duration');
        return {};
      }
    }
  });
  assert.equal(calls.length, 2);
  assert.equal(calls[0].Duration, 10);
  assert.equal(calls[1].Duration, undefined);
  assert.ok(has(mock, 'Command TextInput Display with Duration: 10: <unavailable: Unknown parameter Duration>'));
  assert.ok(has(mock, 'Command TextInput Display without Duration (retry): {}'));
});

test('probe: Q142 asks the documentation of the Audio_Tuning paths, Q143 the shape of Audio Equalizer List only where it is documented', T, async () => {
  const room = await boot();
  let all = lines(room.mock);
  assert.ok(all.some((line) => line.startsWith('[probe] Q142 doc Configuration <Audio_Tuning path> (n = 1 to 3), Status Audio Microphones NoiseRemoval|MusicMode')));
  assert.ok(all.some((line) => line.startsWith('[probe] Q143 Command Audio Equalizer List {EqualizerId: 1} (shape): not documented')));
  assert.equal(room.mock.commandsOf('audio equalizer list').length, 0);
  cleanupAll();
  const list = () => ({ Equalizer: [{ id: '1', Section: [{ id: '1', Gain: '3', Frequency: '120' }] }] });
  const codec = await boot({ profile: 'codecProDualPtz', audio: true, extraCommands: { 'audio equalizer list': list } });
  all = lines(codec.mock);
  const q142 = all.filter((line) => line.startsWith('[probe] Q142 ')).map((line) => line.replace(/^.*?\(part \d+\/\d+\): /, '')).join('');
  assert.ok(q142.includes('Configuration Audio Input Microphone 3 Level'), 'connector 3 is asked');
  assert.ok(q142.includes('Status Audio Microphones MusicMode'));
  assert.ok(all.some((line) => line.startsWith('[probe] Q143 Command Audio Equalizer List {EqualizerId: 1} (shape): {"Equalizer":[{"id":"string(1)"')));
  assert.deepEqual(codec.mock.commandsOf('audio equalizer list').map((c) => c.args), [{ EqualizerId: 1 }]);
  assert.equal(codec.mock.configLog.length, 0);
});

test('probe: a probe panel that an earlier run left behind is removed at the start, also without active', T, async () => {
  const { mock } = await boot({ panels: [{ PanelId: 'prjPROBE_panel', Name: 'Probe' }, { PanelId: 'other_panel', Name: 'Other' }] });
  assert.ok(!mock.panels.has('prjPROBE_panel'));
  assert.ok(mock.panels.has('other_panel'), 'a panel of another macro is untouched');
  assert.deepEqual(mock.commandsOf('userinterface extensions panel remove').map((c) => c.args), [{ PanelId: 'prjPROBE_panel' }]);
  assert.ok(has(mock, 'left by an earlier run'));
});

test('probe: without a leftover panel nothing is removed', T, async () => {
  const { mock } = await boot();
  assert.deepEqual(mock.commandsOf('userinterface extensions panel remove'), []);
});

test('probe: a message of another macro in between neither spoils the length test nor gets into the log', T, async () => {
  const { mock } = await boot({
    file: configVariant(NAME, { active: true }),
    extraCommands: {
      'message send': (args, _body, { emitLater }) => {
        emitLater('Message Send', { Text: args.Text });
        emitLater('Message Send', { Text: '{"v":1,"from":"Soft_Mute","topic":"privacy/state","data":{"active":true}}' });
        return {};
      }
    }
  });
  assert.ok(has(mock, 'Command Message Send with 8192 characters: {"sent":8192,"resolved":true,"receivedLength":8192}'));
  assert.ok(has(mock, `Command Message Send with a JSON envelope: {"sent":${ENVELOPE.length},"resolved":true,"receivedLength":${ENVELOPE.length},"unchanged":true}`));
  assert.ok(!JSON.stringify(mock.logs).includes('privacy/state'));
});
