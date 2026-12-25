import { test, afterEach, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bootMacro, cleanupAll } from '../support/macro-harness.js';
import { configVariant } from '../support/variant.js';
import { makeTempDir, removeTempDir } from '../support/tmp.js';

afterEach(cleanupAll);

// dist/USB_Mode_Diagnostics.js is read-only: it must never write configuration or send anything but the three read commands below.
// Every read has a timeout, events are bounded, and what is logged is scrubbed or redacted.
const NAME = 'USB_Mode_Diagnostics';
const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(here, '..', '..');
const FILE = path.join(ROOT, 'dist', `${NAME}.js`);
const T = { timeout: 60000 };
const READ_COMMANDS = ['macros macro get', 'macros runtime status', 'userinterface extensions list'];
const STORAGE = 'USB_Mode_Storage';
const LEGACY = 'Memory_Storage';

const diagLines = (mock) => mock.logs.filter((l) => l.level === 'log' && String(l.args[0]).startsWith('[diag] ')).map((l) => String(l.args[0]));
const has = (mock, text) => diagLines(mock).some((line) => line.includes(text));
const store = (entries) => `var memory = ${JSON.stringify({ './_$Info': 'Storage', ...entries })}`;

// The planned room as the macro finds it: Single, nothing hidden, HDMI 2 audio, the laptop on input 2 with a signal
const ROOM = {
  config: {
    'Video Monitors': 'Single',
    'UserInterface Features HideAll': 'False',
    'Audio Output HDMI 2 Mode': 'On',
    'Audio Output Line 1 OutputType': 'Microphone',
    'Video Output HDMI Passthrough Allowed': 'False',
    'Video Presentation DefaultSource': '2'
  },
  status: {
    'Video Input Connector 2 SignalState': 'OK',
    'Video Input Connector 2 SourceId': '5',
    'Video Input Source 5 Resolution Width': '1920',
    'Video Input Source 5 Resolution Height': '1080',
    'Video Input Source 5 Resolution RefreshRate': '60'
  }
};

// Macros Macro Get without a name lists { Name, Active } like the device; with a name it is the mock's
const macroListing = (active = {}) => ({
  'macros macro get': (args, body, api) => {
    if (args?.Name !== undefined) return api.builtin('macros macro get', args, body);
    return { Macro: [...api.mock.macros.keys()].map((Name) => ({ Name, Active: active[Name] ?? 'True' })) };
  },
  'macros runtime status': () => ({ Status: 'Running' })
});

async function runToEvents(clock, mock) {
  for (let i = 0; i < 100 && !has(mock, '[diag] Events:'); i++) await clock.advance(5000);
  assert.ok(has(mock, '[diag] Events:'), 'the diagnostics reach the Events line');
}

async function boot(options = {}) {
  const booted = await bootMacro({
    name: NAME, file: FILE, ...options,
    config: { ...ROOM.config, ...options.config }, status: { ...ROOM.status, ...options.status },
    extraCommands: { ...macroListing(), ...options.extraCommands }
  });
  await runToEvents(booted.clock, booted.mock);
  return booted;
}

// Setup code that runs inside the macro file before the macro, to make a read hang (the mock cannot do that before the boot)
const created = [];
function withSetup(setup) {
  const dir = makeTempDir('diag');
  created.push(dir);
  const file = path.join(dir, `${NAME}.js`);
  fs.writeFileSync(file, `${setup}\n${fs.readFileSync(FILE, 'utf8')}`);
  return file;
}
after(() => {
  for (const dir of created.splice(0)) removeTempDir(dir);
});

test('diagnostics: writes no configuration and sends only the read commands', T, async () => {
  const { mock } = await boot({
    macros: { [LEGACY]: store({ legacy: true }), [STORAGE]: store({ USB_Mode_Version_2: { state: false } }) },
    panels: [{ PanelId: 'join_zoom', Name: 'Zoom' }]
  });
  assert.equal(mock.configLog.length, 0, 'no configuration written');
  const keys = new Set(mock.commands.map((c) => c.key));
  assert.deepEqual([...keys].sort(), READ_COMMANDS);
  assert.ok(mock.commands.every((c) => c.key !== 'macros macro get' || c.args?.Name === undefined || [STORAGE, LEGACY].includes(c.args.Name)), 'Macro Get only lists or reads the storage macros');
  assert.ok(!mock.logs.some((l) => l.level === 'error' || l.level === 'warn'), 'nothing logged as a warning or error');
  assert.deepEqual(mock.unhandled, []);
  assert.deepEqual(mock.timerErrors, []);
  assert.ok(has(mock, '[diag] UserInterface Extensions List: ') && has(mock, '"PanelId":"join_zoom"'));
});

test('diagnostics: every configuration and status path is logged with the prefix and its label', T, async () => {
  const { mock } = await boot();
  const lines = diagLines(mock);
  assert.equal(lines.filter((l) => l.startsWith('[diag] Config ')).length, 21);
  assert.equal(lines.filter((l) => l.startsWith('[diag] Status ')).length, 9);
  assert.ok(lines.includes('[diag] Config Video Monitors: Single'));
  assert.ok(lines.includes('[diag] Status SystemUnit ProductPlatform: Room 55'));
  assert.ok(lines.some((l) => l.startsWith('[diag] Config Standby Delay: ')));
  assert.ok(lines.some((l) => /^\[diag\] Config Video Output Connector 2 Resolution: <unavailable: /.test(l)), 'a missing path is logged and the run goes on');
  assert.ok(lines.some((l) => /^\[diag\] Start: \d{4}-\d\d-\d\dT/.test(l)));
});

test('diagnostics: logs a Check line for every check and ends them with one Summary line', T, async () => {
  const { mock } = await boot({ config: { 'Video Output HDMI Passthrough Allowed': 'True' }, status: { 'Video Input Connector 2 SignalState': undefined } });
  const lines = diagLines(mock);
  const checks = lines.filter((line) => line.startsWith('[diag] Check: '));
  assert.equal(checks.length, 9, checks.join('\n'));
  assert.ok(checks.every((line) => /: (PASS|WARN) /.test(line)));
  assert.ok(checks.some((line) => /^\[diag\] Check: PASS ProductPlatform is "Room 55"/.test(line)));
  assert.ok(checks.some((line) => /^\[diag\] Check: WARN Native HDMI Passthrough Allowed is "True"/.test(line)), 'native passthrough on is a warning');
  assert.ok(checks.some((line) => /^\[diag\] Check: WARN DefaultSource 2 has SignalState "undefined", resolution 1920x1080@60/.test(line)), 'no signal is a warning');
  const passes = checks.filter((line) => line.includes(': PASS ')).length;
  const summary = lines.filter((line) => line.startsWith('[diag] Summary: '));
  assert.deepEqual(summary, [`[diag] Summary: ${passes} PASS, ${checks.length - passes} WARN`]);
  assert.equal(lines.indexOf(summary[0]), lines.lastIndexOf(checks[checks.length - 1]) + 1, 'the Summary follows the last check');
});

test('diagnostics: the DefaultSource check logs the signal and the resolution of the configured input', T, async () => {
  const { mock } = await boot();
  assert.ok(has(mock, '[diag] Check: PASS DefaultSource 2 has SignalState "OK", resolution 1920x1080@60'));
  const other = await boot({ config: { 'Video Presentation DefaultSource': '3' } });
  assert.ok(has(other.mock, '[diag] Check: WARN DefaultSource 3 has SignalState "undefined", resolution unknown'));
});

test('diagnostics: checks that USB_Mode_Version_2 is installed and Active, and that USB_Mode_Storage has keys', T, async () => {
  const good = await boot({ macros: { [STORAGE]: store({ USB_Mode_Version_2: { state: false } }) } });
  assert.ok(has(good.mock, '[diag] Check: PASS USB_Mode_Version_2 is installed, Active is "True"'));
  assert.ok(has(good.mock, '[diag] Check: PASS USB_Mode_Storage has 2 key(s)'));
  assert.ok(has(good.mock, '[diag] Summary: 9 PASS, 0 WARN'));

  const off = await boot({ extraCommands: macroListing({ USB_Mode_Version_2: 'False' }) });
  assert.ok(has(off.mock, '[diag] Check: WARN USB_Mode_Version_2 is installed, Active is "False"'));
  assert.ok(has(off.mock, '[diag] Check: WARN USB_Mode_Storage is missing or has no readable keys'));
  assert.ok(has(off.mock, '[diag] Storage USB_Mode_Storage: not present'));
});

test('diagnostics: logs the macro runtime status as the device returns it', T, async () => {
  const { mock } = await boot({ extraCommands: { 'macros runtime status': () => ({ Status: 'Running', Version: '11.28.1.5' }) } });
  assert.ok(diagLines(mock).includes('[diag] Macros Runtime Status: {"Status":"Running","Version":"11.28.1.5"}'));
});

test('diagnostics: the storage macros are described without their stored values', T, async () => {
  const { mock } = await boot({ macros: { [LEGACY]: store({ legacy: true, 'JoinZoom_Main_4-1-1': { pmi: '123456' } }), [STORAGE]: store({ USB_Mode_Version_2: { secret: 'abc' } }) } });
  const lines = diagLines(mock);
  assert.ok(lines.some((line) => line.startsWith('[diag] Storage USB_Mode_Storage: ') && line.includes('"keys":["./_$Info","USB_Mode_Version_2"]')), 'own storage described');
  assert.ok(lines.some((line) => line.startsWith('[diag] Storage Memory_Storage: ') && line.includes('JoinZoom_Main_4-1-1')), 'legacy storage described');
  assert.ok(!lines.some((line) => line.includes('123456') || line.includes('abc')), 'no stored value logged');
});

test('diagnostics: a read that hangs is logged as <timeout> after 5 s and the run goes on', T, async () => {
  const file = withSetup(`const original = globalThis.__xapi.config.get;
globalThis.__xapi.config.get = (path) => (path === 'Video Monitors' ? new Promise(() => { }) : original(path));
globalThis.__xapi.hangStatus('Standby State');`);
  const { mock, clock } = await bootMacro({
    name: NAME, file, config: ROOM.config, status: ROOM.status,
    extraCommands: { ...macroListing(), 'userinterface extensions list': () => new Promise(() => { }), 'macros runtime status': () => new Promise(() => { }) }
  });
  await clock.advance(4999);
  assert.ok(!has(mock, 'Config Video Monitors: <timeout>'), 'not before 5 s');
  assert.ok(!has(mock, '[diag] Events:'));
  await runToEvents(clock, mock);
  const lines = diagLines(mock);
  assert.ok(lines.includes('[diag] Config Video Monitors: <timeout>'));
  assert.ok(lines.includes('[diag] Status Standby State: <timeout>'));
  assert.ok(lines.includes('[diag] Macros Runtime Status: <timeout>'));
  assert.ok(lines.includes('[diag] UserInterface Extensions List: <timeout>'));
  assert.ok(lines.includes('[diag] Config Video Presentation DefaultSource: 2'), 'the reads after the hanging one still run');
  assert.ok(lines.some((l) => /^\[diag\] Check: WARN Video Monitors is "<timeout>"/.test(l)));
  assert.ok(lines.some((l) => /^\[diag\] Summary: \d+ PASS, \d+ WARN$/.test(l)));
  assert.deepEqual(mock.unhandled, []);
});

test('diagnostics: a hanging macro list is logged and the storage macros are reported as unknown', T, async () => {
  const { mock } = await boot({ extraCommands: { 'macros macro get': () => new Promise(() => { }) } });
  const lines = diagLines(mock);
  assert.ok(lines.includes('[diag] Macros: <timeout>'));
  assert.ok(lines.includes('[diag] Storage USB_Mode_Storage: <unknown: the macro list is not available>'));
  assert.ok(lines.some((l) => l.startsWith('[diag] Check: WARN USB_Mode_Version_2 is unknown')));
});

test('diagnostics: a hanging read of a storage macro is logged as not readable', T, async () => {
  const { mock } = await boot({
    macros: { [STORAGE]: store({ a: 1 }) },
    extraCommands: { 'macros macro get': (args, body, api) => (args?.Content ? new Promise(() => { }) : macroListing()['macros macro get'](args, body, api)) }
  });
  assert.ok(has(mock, '[diag] Storage USB_Mode_Storage: <not readable: timeout>'));
});

test('diagnostics: logs the payload of a PresentationPreviewStopped event', T, async () => {
  const { mock } = await boot();
  mock.emit('PresentationPreviewStopped', { Cause: 'noSignal', LocalSource: '2' });
  const line = diagLines(mock).find((l) => / PresentationPreviewStopped: /.test(l));
  assert.ok(line, 'event logged');
  assert.match(line, /^\[diag\] Event \d{4}-\d\d-\d\dT[\d:.]+Z PresentationPreviewStopped: /);
  assert.deepEqual(JSON.parse(line.split('PresentationPreviewStopped: ')[1]), { Cause: 'noSignal', LocalSource: '2' });
  assert.equal(mock.configLog.length, 0);
});

test('diagnostics: status changes are logged with the word Status', T, async () => {
  const { mock, clock } = await boot();
  mock.setStatus('Standby State', 'Standby');
  await clock.advance(1000);
  assert.ok(diagLines(mock).some((l) => /^\[diag\] Status \S+ Standby State: Standby$/.test(l)));
});

test('diagnostics: events are logged up to the cap per kind, then suppressed, and nothing is logged after eventMinutes', T, async () => {
  const { mock, clock } = await boot();
  const stopped = () => diagLines(mock).filter((l) => / PresentationPreviewStopped: /.test(l));
  for (let i = 0; i < 25; i++) mock.emit('PresentationPreviewStopped', { Cause: 'noSignal', n: i });
  assert.equal(stopped().filter((l) => !l.includes('suppressed')).length, 20);
  assert.equal(stopped().filter((l) => l.includes('suppressed, more than 20 events')).length, 1);
  mock.emit('PresentationPreviewStarted', { LocalSource: '2' });
  assert.equal(diagLines(mock).filter((l) => / PresentationPreviewStarted: /.test(l)).length, 1, 'the cap is per kind');

  await clock.advance(30 * 60000 - 6000);
  assert.ok(!has(mock, '[diag] Events end'));
  await clock.advance(6000);
  assert.ok(has(mock, '[diag] Events end'));
  const before = diagLines(mock).length;
  mock.emit('PresentationPreviewStopped', { Cause: 'late' });
  mock.emit('UserInterface Extensions Panel Clicked', { PanelId: 'late' });
  mock.setStatus('Standby State', 'Halfwake');
  await clock.advance(1000);
  assert.equal(diagLines(mock).length, before, 'no listener logs after Events end');
});

test('diagnostics: eventMinutes and maxEventsPerKind come from the configuration block', T, async () => {
  const { mock, clock } = await boot({ file: configVariant(NAME, { eventMinutes: 1, maxEventsPerKind: 2 }) });
  for (let i = 0; i < 4; i++) mock.emit('UserInterface Extensions Panel Clicked', { PanelId: `p${i}` });
  assert.equal(diagLines(mock).filter((l) => / Panel Clicked: /.test(l)).length, 3, 'two events and one suppression line');
  await clock.advance(60000);
  assert.ok(has(mock, '[diag] Events end'));
});

test('diagnostics: values that identify the device or a person are redacted or scrubbed', T, async () => {
  const { mock } = await boot({
    status: { 'Conference DoNotDisturb': 'Inactive' },
    extraCommands: {
      'macros runtime status': () => ({ Status: 'Running', SerialNumber: 'FOC123', IPAddress: '10.1.2.3' }),
      'userinterface extensions list': () => { throw new Error('refused by 192.168.7.9 for sip:alice@example.com'); }
    }
  });
  mock.emit('PresentationPreviewStopped', { Cause: 'noSignal', RemoteURI: 'sip:alice@example.com', MacAddress: '00:11:22:33:44:55' });
  mock.emit('UserInterface Extensions Panel Clicked', { PanelId: 'p', SerialNumber: 'FOC123' });
  const text = diagLines(mock).join('\n');
  for (const secret of ['FOC123', '10.1.2.3', '192.168.7.9', 'alice', '00:11:22:33:44:55']) assert.ok(!text.includes(secret), `${secret} is not logged`);
  assert.ok(text.includes('"SerialNumber":"<redacted>"') && text.includes('"IPAddress":"<redacted>"'));
  assert.ok(has(mock, '[diag] UserInterface Extensions List: <unavailable: refused by <ip> for <uri>>'));
});

test('diagnostics: the list of UI extensions is logged with PanelId, Name, Location and Type only', T, async () => {
  const { mock, clock } = await bootMacro({
    name: 'USB_Mode_Diagnostics',
    file: path.join(here, '..', '..', 'dist', 'USB_Mode_Diagnostics.js'),
    panels: [{ PanelId: 'secret_panel', Name: 'Name A', Location: 'HomeScreen', Type: 'Statusbar', Secret: 'SECRET_XML_MARKER', Order: 7 }]
  });
  await clock.advance(60000);
  const text = mock.logs.map((l) => l.args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ')).join('\n');
  assert.ok(text.includes('secret_panel'), 'the panel is listed');
  assert.ok(!text.includes('SECRET_XML_MARKER'), 'nothing else of the entry is logged');
});

test('diagnostics: the logged panel line contains Visibility', T, async () => {
  const { mock, clock } = await bootMacro({
    name: 'USB_Mode_Diagnostics',
    file: path.join(here, '..', '..', 'dist', 'USB_Mode_Diagnostics.js'),
    panels: [{ PanelId: 'hidden_panel', Name: 'Name A', Location: 'HomeScreen', Type: 'Statusbar', Visibility: 'Hidden' }]
  });
  await clock.advance(60000);
  const text = mock.logs.map((l) => l.args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ')).join('\n');
  assert.ok(text.includes('"Visibility":"Hidden"'), text);
});

test('a room on Dual gets a WARN, because the planned room needs Single', T, async () => {
  const { mock } = await boot({ config: { ...ROOM.config, 'Video Monitors': 'Dual' }, status: ROOM.status });
  assert.ok(has(mock, '[diag] Check: WARN Video Monitors is "Dual"'));
});
