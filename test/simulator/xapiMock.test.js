import { test, afterEach, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createMock, CONFIG_SCHEMA, KNOWN_COMMANDS } from '../../scripts/simulator/xapiMock.js';
import { macroFile } from '../usb-mode/harness.js';
import { cleanupAll, settle } from '../support/macro-harness.js';
import { bootFixture as boot, seen, FIXTURE_PANEL as PANEL } from '../support/fixture.js';

// The strict mock is what makes the other tests meaningful: it must reject what a device rejects

const here = path.dirname(fileURLToPath(import.meta.url));
const OLD_MACRO = path.join(here, '..', 'usb-mode', 'fixtures', 'USB_Mode_Version_2.v2-2-12.js');
const rejects = (promise, pattern) => assert.rejects(promise, pattern);

test('config: an unknown path rejects on set', async () => {
  const mock = createMock();
  await rejects(mock.config.set('Video Frobnicate Mode', 'On'), /No match on address expression/);
  await rejects(mock.Config.Audio.Output.Line[3].Mode.set('On'), /No match/);
  assert.equal(mock.configLog.length, 0);
});

test('config: a value outside the enum rejects on set, a valid one is stored and logged', async () => {
  const mock = createMock();
  for (const [name, value] of [
    ['Video Monitors', 'Quad'], ['Video Monitors', 5], ['Video Output Connector 2 MonitorRole', 'Fourth'],
    ['Audio Output Line 1 Mode', 'on'], ['Audio Output Line 1 OutputType', 'Speaker'], ['Audio Output HDMI 2 Mode', 'Auto'],
    ['Audio Microphones AGC', true], ['UserInterface Features HideAll', 'Yes'], ['UserInterface Language', 'Klingon'],
    ['Video Output Connector 1 Location HorizontalOffset', '999'], ['Video Output Connector 1 Location HorizontalOffset', 'one'],
    ['Video Output Connector 1 Location HorizontalOffset', 1.5], ['Video Presentation DefaultSource', '0'],
    ['Video Output Connector 2 Resolution', '1920x1080'], ['Video Output Connector 2 Resolution', 'auto'], ['Video Output Connector 2 Resolution', 1080],
    ['Video Output HDMI Passthrough Allowed', 'Yes']
  ]) {
    await rejects(mock.config.set(name, value), /Invalid value/, `${name} = ${JSON.stringify(value)}`);
  }
  await rejects(mock.config.set('Video Monitors', undefined), /Invalid value/);
  assert.equal(mock.configLog.length, 0);
  for (const [name, value] of [
    ['Video Monitors', 'Auto'], ['Video Monitors', 'TriplePresentationOnly'], ['Video Output Connector 3 MonitorRole', 'Recorder'],
    ['Audio Output HDMI 2 Mode', 'Off'], ['UserInterface Features HideAll', 'True'], ['Audio Output Line 1 OutputType', 'Microphone'],
    ['Video Output Connector 3 Resolution', '1920_1080_60'], ['Video Output Connector 2 Resolution', 'Auto'], ['Video Output HDMI Passthrough Allowed', 'True']
  ]) {
    await mock.config.set(name, value);
    assert.equal(mock.getConfig(name), value);
  }
});

test('config: offsets may be strings or numbers and keep their type', async () => {
  const mock = createMock();
  for (const value of [0, -1, '0', '-1', 100, '-100']) {
    await mock.config.set('Video Output Connector 2 Location HorizontalOffset', value);
    assert.strictEqual(mock.getConfig('Video Output Connector 2 Location HorizontalOffset'), value);
  }
  mock.setConfig('Video Output Connector 1 Location HorizontalOffset', 0);
  assert.strictEqual(await mock.config.get('Video Output Connector 1 Location HorizontalOffset'), 0);
});

test('config: reading an unknown path rejects, a prefix returns the children', async () => {
  const mock = createMock({ config: { 'Audio Output Line 1 Mode': 'Off', 'Audio Output Line 1 OutputType': 'LocalOutput' } });
  await rejects(mock.config.get('Audio Output Line 2 Mode'), /No match/);
  assert.deepEqual(await mock.config.get('Audio Output Line 1'), { Mode: 'Off', OutputType: 'LocalOutput' });
});

test('commands: an unknown command rejects, but is recorded', async () => {
  const mock = createMock();
  await rejects(mock.command('Macros Runtime Frobnicate'), /Unknown command/);
  await rejects(mock.Command.Video.Selfview.Frob(), /Unknown command/);
  assert.deepEqual(mock.commands.map((c) => c.key), ['macros runtime frobnicate', 'video selfview frob']);
  await mock.Command.Video.Selfview.Set({ Mode: 'On' });
  assert.equal(mock.getStatus('Video Selfview Mode'), 'On');
});

test('presentation start: a connector without signal resolves, then the presentation stops with noSignal', async () => {
  const mock = createMock({ config: { 'Video Presentation DefaultSource': '2' }, status: { 'Video Input Connector 2 SignalState': 'NoSignal' } });
  const events = [];
  mock.event.on('PresentationPreviewStarted', (e) => events.push(['started', e]));
  mock.event.on('PresentationPreviewStopped', (e) => events.push(['stopped', e]));
  await mock.Command.Presentation.Start();
  assert.deepEqual(events, [], 'the stop follows later');
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(events, [['stopped', { Cause: 'noSignal', LocalSource: '2' }]]);
  assert.deepEqual(await mock.Status.Conference.Presentation.LocalInstance.get(), []);
  assert.equal(mock.presentationActive, false);

  mock.setStatus('Video Input Connector 2 SignalState', 'OK');
  await mock.Command.Presentation.Start({ ConnectorId: 2 });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(events.at(-1), ['started', { LocalSource: 2 }]);
  assert.deepEqual(await mock.Status.Conference.Presentation.LocalInstance.get(), [{ Source: 2 }]);

  // A connector whose signal state is not set shares as before
  await mock.Command.Presentation.Start({ ConnectorId: 3 });
  assert.equal(mock.presentationActive, true);
});

test('extensions: the list holds the saved panels with their Name and the Visibility set by Update, and injected panels', async () => {
  const mock = createMock({ panels: [{ PanelId: 'join_zoom', Name: 'Zoom' }] });
  const xml = (name) => `<Extensions><Panel><Name>${name}</Name></Panel></Extensions>`;
  await mock.Command.UserInterface.Extensions.Panel.Save({ PanelId: 'mine' }, xml('Fish &amp; Chips &lt;1&gt;'));
  await mock.Command.UserInterface.Extensions.Panel.Update({ PanelId: 'mine', Visibility: 'Hidden' });
  await mock.Command.UserInterface.Extensions.Panel.Save({ PanelId: 'mine' }, xml('Renamed'));
  mock.addPanel({ PanelId: 'late', Name: 'Late', Visibility: 'Hidden' });
  const list = await mock.Command.UserInterface.Extensions.List({ ActivityType: 'Custom' });
  assert.deepEqual(list.Extensions.Panel.map((p) => [p.PanelId, p.Name, p.Visibility]), [
    ['join_zoom', 'Zoom', 'Auto'], ['mine', 'Renamed', 'Hidden'], ['late', 'Late', 'Hidden']
  ]);
  await rejects(mock.Command.UserInterface.Extensions.Panel.Update({ PanelId: 'mine', Visibility: 'Sideways' }), /Invalid Visibility/);
  assert.deepEqual(await createMock().Command.UserInterface.Extensions.List(), { Extensions: {} });
});

test('helpers: failStatus, failConfig, failCommand with times and match, hold and after', async () => {
  const mock = createMock({ status: { 'Audio Microphones Mute': 'Off' }, config: { 'Video Monitors': 'Single' } });
  mock.failStatus('Audio Microphones Mute');
  await rejects(mock.Status.Audio.Microphones.Mute.get(), /failed/);
  await rejects(mock.Status.Audio.Microphones.get(), /failed/, 'a parent path fails as well');
  assert.equal(await mock.Status.Conference.Presentation.LocalInstance.get().then((v) => v.length), 0, 'other statuses work');

  mock.failConfigSet('Video Monitors', undefined, { times: 1 });
  await rejects(mock.config.set('Video Monitors', 'Dual'), /failed/);
  await mock.config.set('Video Monitors', 'Dual');
  mock.failConfigGet('Video Monitors', undefined, { times: 1 });
  await rejects(mock.config.get('Video Monitors'), /failed/);
  assert.equal(await mock.config.get('Video Monitors'), 'Dual');

  mock.failCommand('conference donotdisturb activate', undefined, { times: 1, match: (args) => args?.Timeout === 5 });
  await mock.Command.Conference.DoNotDisturb.Activate({ Timeout: 1 });
  await rejects(mock.Command.Conference.DoNotDisturb.Activate({ Timeout: 5 }), /failed/);
  await mock.Command.Conference.DoNotDisturb.Activate({ Timeout: 5 });

  const hold = mock.hold('audio vumeter stop');
  let done = false;
  const pending = mock.Command.Audio.VuMeter.Stop().then(() => { done = true; });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(done, false, 'held');
  assert.equal(hold.arrivals, 1);
  hold.release();
  await pending;
  assert.equal(done, true);

  const seen = [];
  mock.after('macros macro save', (self, args, body) => seen.push([args.Name, body]), { times: 1 });
  await mock.Command.Macros.Macro.Save({ Name: 'A' }, 'one');
  await mock.Command.Macros.Macro.Save({ Name: 'B' }, 'two');
  assert.deepEqual(seen, [['A', 'one']]);
});

// ---- the schema covers everything the macros use ----

const commandKeys = (src) => [
  ...[...src.matchAll(/xapi\.Command\.((?:[A-Za-z]+\.)*[A-Za-z]+)\(/g)].map((m) => m[1].split('.').join(' ')),
  ...[...src.matchAll(/xapi\.command\(\s*['"]([^'"]+)['"]/g)].map((m) => m[1])
].map((key) => key.toLowerCase());

test('every command of the built macro and of 2-2-12 is known to the mock', () => {
  for (const file of [macroFile(), OLD_MACRO]) {
    const keys = commandKeys(fs.readFileSync(file, 'utf8'));
    assert.ok(keys.length > 10, `commands found in ${path.basename(file)}`);
    for (const key of new Set(keys)) assert.ok(KNOWN_COMMANDS.has(key), `${key} (${path.basename(file)}) is in KNOWN_COMMANDS`);
  }
});

test('every config path of the built macro and of 2-2-12 is in the schema', () => {
  const built = fs.readFileSync(macroFile(), 'utf8');
  const paths = new Set([...built.matchAll(/'((?:Video Monitors|Video Presentation DefaultSource|UserInterface (?:Features|Language) \w+|Video Output Connector \d+ [\w ]+|Audio Output (?:Line|HDMI) \d+ \w+|Audio Microphones AGC|Video Output HDMI Passthrough \w+))'/g)].map((m) => m[1]));
  const old = fs.readFileSync(OLD_MACRO, 'utf8');
  for (const m of old.matchAll(/xapi\.config\.set\(\s*'([^']+)'/g)) paths.add(m[1]);
  for (const known of ['Video Output HDMI Passthrough Allowed', 'Audio Output HDMI 2 Mode', 'Video Monitors', 'UserInterface Features HideAll', 'Audio Microphones AGC']) assert.ok(paths.has(known), `${known} found in the sources`);
  // The capture output resolution is built from the connector number
  paths.add('Video Output Connector 2 Resolution').add('Video Output Connector 3 Resolution');
  for (const name of paths) {
    assert.ok(CONFIG_SCHEMA.some(([pattern]) => pattern.test(name)), `${name} is in CONFIG_SCHEMA`);
  }
});

test('options for the review fixes: a registration that throws, an empty answer for a missing macro, a status that never answers', async () => {
  const mock = createMock();
  mock.failRegistration('Video Output HDMI Passthrough Allowed');
  assert.throws(() => mock.Config.Video.Output.HDMI.Passthrough.Allowed.on(() => { }), /Unknown path/);
  assert.doesNotThrow(() => mock.Config.Video.Monitors.on(() => { }));

  await rejects(mock.command('Macros Macro Get', { Name: 'Missing' }), /Macro not found/);
  mock.emptyGetOfMissingMacro = true;
  assert.deepEqual(await mock.command('Macros Macro Get', { Name: 'Missing' }), { Macro: [] });
  assert.equal((await mock.command('Macros Macro Get', { Name: 'USB_Mode_Version_2' })).Macro.length, 1, 'an existing macro is found');

  mock.hangStatus('Audio Microphones Mute');
  const outcome = await Promise.race([mock.Status.Audio.Microphones.Mute.get().then(() => 'answered'), new Promise((resolve) => setTimeout(resolve, 30, 'hangs'))]);
  assert.equal(outcome, 'hangs');
});

afterEach(cleanupAll);
after(cleanupAll);

// --- Reactive mock ---------------------------------------------------------------------------------------------
test('reactive: status change notifies the exact path and the ancestors with the nested partial object', async () => {
  const { mock } = await boot(`
    const log = (tag) => (v) => globalThis.__fx.seen.push([tag, v]);
    xapi.Status.Audio.Microphones.Mute.on(log('exact'));
    xapi.Status.Audio.Microphones.on(log('parent'));
    xapi.Status.Audio.on(log('grand'));
  `);
  mock.setStatus('Audio Microphones Mute', 'On');
  await settle(mock);
  assert.deepEqual(seen(), [
    ['exact', 'On'],
    ['parent', { Mute: 'On' }],
    ['grand', { Microphones: { Mute: 'On' } }]
  ]);
});

test('reactive: only a real change notifies, and commands that write status notify as well', async () => {
  const { mock } = await boot(`xapi.Status.Audio.Microphones.Mute.on((v) => globalThis.__fx.seen.push(v));`);
  mock.setStatus('Audio Microphones Mute', 'Off');
  await xapi().Command.Audio.Microphones.Mute();
  await xapi().Command.Audio.Microphones.Mute();
  await xapi().Command.Audio.Microphones.Unmute();
  await settle(mock);
  assert.deepEqual(seen(), ['On', 'Off']);
});

test('reactive: config changes notify listeners of Config paths', async () => {
  const { mock } = await boot(`
    xapi.Config.Audio.DefaultVolume.on((v) => globalThis.__fx.seen.push(['exact', v]));
    xapi.Config.Audio.on((v) => globalThis.__fx.seen.push(['parent', v]));
  `);
  await mock.config.set('Audio DefaultVolume', 30);
  mock.setConfig('Audio DefaultVolume', 30);
  mock.setConfig('Audio DefaultVolume', 35);
  await settle(mock);
  assert.deepEqual(seen(), [
    ['exact', 30], ['parent', { DefaultVolume: 30 }],
    ['exact', 35], ['parent', { DefaultVolume: 35 }]
  ]);
});

test('reactive: a status listener is not called for an event or a config of the same path', async () => {
  const { mock } = await boot(`xapi.Status.Audio.Volume.on((v) => globalThis.__fx.seen.push(v));`);
  mock.setConfig('Audio Volume', 5);
  await settle(mock);
  assert.deepEqual(seen(), []);
});

test('createMock() without reactive: setStatus does not notify listeners, emit does, and an unknown command rejects', async () => {
  const mock = createMock({ status: { 'Audio Volume': 10 } });
  const calls = [];
  mock.status.on('Audio Volume', (v) => calls.push(v));
  mock.setStatus('Audio Volume', 20);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(calls, []);
  mock.emit('Audio Volume', 1);
  assert.deepEqual(calls, [1]);
  await assert.rejects(mock.Command.Audio.Volume.Set({ Level: 5 }), /Unknown command/);
});

test('once() fires one time in both APIs and returns an unsubscribe function', async () => {
  const mock = createMock({ reactive: true });
  const calls = [];
  mock.event.once('Message Send', (p) => calls.push(['string', p]));
  mock.Event.Message.Send.once((p) => calls.push(['proxy', p]));
  const off = mock.status.once('Audio Volume', (p) => calls.push(['status', p]));
  mock.config.once('Audio DefaultVolume', (p) => calls.push(['config', p]));
  mock.Status.Standby.State.once((p) => calls.push(['standby', p]));
  off();
  mock.emit('Message Send', { Text: 'a' });
  mock.emit('Message Send', { Text: 'b' });
  mock.setStatus('Audio Volume', 5);
  mock.setConfig('Audio DefaultVolume', 5);
  mock.setStatus('Standby State', 'Standby');
  mock.setStatus('Standby State', 'Off');
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(calls, [
    ['string', { Text: 'a' }], ['proxy', { Text: 'a' }], ['config', 5], ['standby', 'Standby']
  ]);
});

// --- doc, extra schema and commands ------------------------------------------------------------------------------
test('doc resolves case-insensitively from the docs and rejects unknown paths', async () => {
  const docs = { 'Configuration Audio DefaultVolume': { ValueSpace: { type: 'Integer', Min: '0', Max: '100' } } };
  const mock = createMock({ docs });
  assert.deepEqual(await mock.doc('configuration audio defaultvolume'), docs['Configuration Audio DefaultVolume']);
  assert.deepEqual(await mock.doc(['Configuration', 'Audio', 'DefaultVolume']), docs['Configuration Audio DefaultVolume']);
  await assert.rejects(mock.doc('Configuration Audio Nothing'), /No match on address expression/);
  await assert.rejects(createMock().doc('Status Audio Volume'), /No match on address expression/);
});

test('extraConfigSchema is per instance and checked before the global schema', async () => {
  const a = createMock({ extraConfigSchema: [[/^Audio DefaultVolume$/i, (v) => v === 7]] });
  await a.config.set('Audio DefaultVolume', 7);
  await assert.rejects(a.config.set('Audio DefaultVolume', 8), /Invalid value/);
  await assert.rejects(createMock().config.set('Audio DefaultVolume', 7), /No match on address expression/);
  // the global schema still applies
  await a.config.set('Audio Microphones AGC', 'On');
});

test('extraCommands are known per instance and get an api to the stores', async () => {
  const mock = createMock({
    reactive: true,
    extraCommands: {
      'my cmd': (args, body, api) => {
        api.status.set('My Flag', args.Flag);
        return { Body: body, Seen: api.status.value('My Flag') };
      },
      'audio microphones mute': (args, body, api) => api.builtin('audio microphones mute', args, body)
    }
  });
  const calls = [];
  mock.status.on('My Flag', (v) => calls.push(v));
  assert.deepEqual(await mock.Command.My.Cmd({ Flag: 'x' }, 'b'), { Body: 'b', Seen: 'x' });
  await mock.Command.Audio.Microphones.Mute();
  assert.equal(mock.getStatus('Audio Microphones Mute'), 'On');
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(calls, ['x']);
  await assert.rejects(createMock().Command.My.Cmd(), /Unknown command/);
});

// --- Common commands -------------------------------------------------------------------------------------------------
test('commands: audio, standby, microphones, speaker track and main video write status', async () => {
  const { mock } = await boot(`
    xapi.Status.Audio.Volume.on((v) => globalThis.__fx.seen.push(['volume', v]));
    xapi.Status.Standby.State.on((v) => globalThis.__fx.seen.push(['standby', v]));
  `);
  const { xapi: x } = globalThis.__fx;
  await x.Command.Audio.Volume.Increase({ Steps: 100 });
  assert.equal(mock.getStatus('Audio Volume'), '100');
  await x.Command.Audio.Volume.Decrease({ Steps: 150 });
  assert.equal(mock.getStatus('Audio Volume'), '0');
  await x.Command.Audio.Volume.Increase({ Steps: 3 });
  await x.Command.Audio.Volume.SetToDefault();
  assert.equal(mock.getStatus('Audio Volume'), '50');
  await x.Command.Standby.Halfwake();
  await x.Command.Standby.Activate();
  await x.Command.Standby.Deactivate();
  await x.Command.Audio.Microphones.ToggleMute();
  assert.equal(mock.getStatus('Audio Microphones Mute'), 'On');
  await x.Command.Cameras.SpeakerTrack.Activate();
  assert.equal(mock.getStatus('Cameras SpeakerTrack Status'), 'Active');
  await x.Command.Video.Input.MainVideo.Mute();
  assert.equal(mock.getStatus('Video Input MainVideoMute'), 'On');
  await x.Command.Video.Input.SetMainVideoSource({ ConnectorId: 2 });
  assert.equal(mock.getStatus('Video Input MainVideoSource'), '2');
  await settle(mock);
  assert.deepEqual(seen().filter(([k]) => k === 'standby').map(([, v]) => v), ['Halfwake', 'Standby', 'Off']);
  assert.deepEqual(seen().filter(([k]) => k === 'volume').map(([, v]) => v), ['100', '0', '3', '50']);
});

test('commands: calls, messages, UI and camera presets are recorded', async () => {
  const { mock } = await boot(`xapi.Event.Message.Send.on((e) => globalThis.__fx.seen.push(e.Text));`, { bookings: [{ Id: '1' }] });
  const { xapi: x } = globalThis.__fx;
  await x.Command.Dial({ Number: 'a@b.c' });
  assert.equal(mock.getStatus('SystemUnit State NumberOfActiveCalls'), '1');
  await x.Command.Call.Disconnect();
  assert.equal(mock.getStatus('SystemUnit State NumberOfActiveCalls'), '0');
  await x.Command.Message.Send({ Text: 'hello' });
  await x.Command.UserInterface.Message.Alert.Display({ Title: 'T', Text: 'x' });
  await x.Command.UserInterface.Message.Rating.Display({ Title: 'R' });
  assert.deepEqual(mock.ui.map((u) => u.kind), ['alert display', 'rating display']);
  assert.deepEqual(await x.Command.Bookings.List(), { Booking: [{ Id: '1' }] });
  assert.equal((await x.Command.Camera.Preset.List()).Preset.length, 1);
  await x.Command.Camera.Preset.Store({ PresetId: 5, Name: 'New', CameraId: 1 });
  assert.equal((await x.Command.Camera.Preset.List()).Preset.length, 2);
  await x.Command.Camera.Preset.Remove({ PresetId: 5 });
  await assert.rejects(x.Command.Camera.Preset.Activate({ PresetId: 99 }), /Preset not found/);
  await x.Command.Camera.PositionSet({ CameraId: 1, Pan: 100 });
  assert.equal(mock.getStatus('Cameras Camera 1 Position Pan'), '100');
  await x.Command.SystemUnit.Boot();
  assert.equal(mock.booted, true);
  await settle(mock);
  assert.deepEqual(seen(), ['hello']);
});

test('http: scripted responses, failures and the single connection', async () => {
  const { mock } = await boot(``);
  const { xapi: x } = globalThis.__fx;
  mock.http.respond('/ok', { Body: { a: 1 } });
  mock.http.respond(/teapot/, { fail: 418, Body: 'no' });
  mock.http.respond((req) => req.method === 'POST', (req) => ({ StatusCode: 201, Body: req.body }));
  mock.http.respond('/server', { StatusCode: 500, Body: 'boom' });

  assert.deepEqual(await x.Command.HttpClient.Get({ Url: 'http://h/ok' }), { StatusCode: '200', Headers: [], Body: '{"a":1}' });
  await assert.rejects(x.Command.HttpClient.Get({ Url: 'http://h/teapot' }), (e) => e.data.StatusCode === '418' && e.data.Body === 'no');
  await assert.rejects(x.Command.HttpClient.Get({ Url: 'http://h/server' }), (e) => e.data.StatusCode === '500');
  await assert.rejects(x.Command.HttpClient.Get({ Url: 'http://h/unscripted' }), (e) => e.data.StatusCode === '404');
  assert.equal((await x.Command.HttpClient.Post({ Url: 'http://h/p' }, 'data')).Body, 'data');
  assert.equal(mock.http.inFlight, 0);

  // two requests at once: the second one has no connection
  const first = x.Command.HttpClient.Get({ Url: 'http://h/ok' });
  await assert.rejects(x.Command.HttpClient.Put({ Url: 'http://h/ok' }), /No available http connections/);
  await first;
  assert.equal(mock.http.requests.at(-1).rejected, true);

  // a held response keeps the connection until released
  const rule = mock.http.respond('/slow', { hold: true, StatusCode: 200, Body: 'late' });
  let done = false;
  const slow = x.Command.HttpClient.Delete({ Url: 'http://h/slow' }).then((r) => { done = true; return r; });
  await settle(mock);
  assert.equal(done, false);
  assert.equal(mock.http.inFlight, 1);
  rule.release();
  assert.equal((await slow).Body, 'late');
});

test('strictWidgets: SetValue of a widget no saved panel contains rejects', async () => {
  const { mock } = await boot(`
    await xapi.Command.UserInterface.Extensions.Panel.Save({ PanelId: 'fx_panel' }, ${JSON.stringify(PANEL)});
  `);
  const { xapi: x } = globalThis.__fx;
  assert.deepEqual(mock.widgetIdsOf('fx_panel'), ['fx_w1']);
  await x.Command.UserInterface.Extensions.Widget.SetValue({ WidgetId: 'fx_w1', Value: 'on' });
  assert.equal(mock.widgets.get('fx_w1'), 'on');
  await assert.rejects(x.Command.UserInterface.Extensions.Widget.SetValue({ WidgetId: 'fx_gone', Value: 'x' }), /No widget with WidgetId fx_gone/);
  await x.Command.UserInterface.Extensions.Widget.UnsetValue({ WidgetId: 'fx_w1' });
  assert.equal(mock.widgets.has('fx_w1'), false);
  // the panel record is the one the existing mock produces
  assert.deepEqual(mock.panels.get('fx_panel'), { Origin: 'local', ActivityType: 'Custom', PanelId: 'fx_panel', Name: 'Fixture', Visibility: 'Auto' });
});

test('strictWidgets: false accepts unknown widgets', async () => {
  const { mock } = await boot(``, { strictWidgets: false });
  await globalThis.__fx.xapi.Command.UserInterface.Extensions.Widget.SetValue({ WidgetId: 'anything', Value: '1' });
  assert.equal(mock.widgets.get('anything'), '1');
});

// helper: the xapi object of the booted fixture
function xapi() {
  return globalThis.__fx.xapi;
}

test('commands: a volume outside 0 to 100, a message over 8192 characters and broken panel XML reject', async () => {
  const { mock } = await boot();
  await rejects(mock.command('Audio Volume Set', { Level: 150 }), /0 to 100/);
  await rejects(mock.command('Audio Volume Set', { Level: 'loud' }), /0 to 100/);
  await rejects(mock.command('Message Send', { Text: 'x'.repeat(8193) }), /8192/);
  await mock.command('Message Send', { Text: 'x'.repeat(8192) });
  const save = (xml) => mock.command('UserInterface Extensions Panel Save', { PanelId: 'p' }, xml);
  await save('<Extensions><Panel><Name>A &amp; B</Name><Page/></Panel></Extensions>');
  await rejects(save('<Extensions><Panel><Name>A</Name></Extensions>'), /Invalid panel XML/);
  await rejects(save('<Extensions><Panel><Name>A & B</Name></Panel></Extensions>'), /bare &/);
  await rejects(save('<Extensions><Panel><Name>A < B</Name></Panel></Extensions>'), /no tag/);
});
