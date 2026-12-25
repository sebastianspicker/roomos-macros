import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  boot, restart, cleanupAll, advance, answerHide, press, pressWithPin, enterPin, setValues, xmlOf, configSets, allLogs, alerts, hangDoc, SETTING_DOCS, STORAGE_NAME, W, PIN
} from './helpers.js';
import { PROFILES } from '../support/macro-harness.js';
import { assertContract, assertNoPanelResave } from '../support/contract.js';

afterEach(cleanupAll);

const ULTRA = 'Audio Ultrasound MaxVolume';
const store = (mock) => mock.getStore(STORAGE_NAME).Settings_Pro;
const values = (mock, path) => configSets(mock, path).map((c) => c.value);

//*****[Ultrasound]*****/
test('ultrasound off remembers the level, on restores it (not a hardcoded 70)', async () => {
  const run = await boot({ config: { [ULTRA]: '45' } });
  assert.equal(run.mock.widgets.get(W.ultrasound), 'on');
  await pressWithPin(run, W.ultrasound, 'changed', 'off');
  assert.deepEqual(values(run.mock, ULTRA), [0]);
  assert.equal(store(run.mock).ultrasoundOn, 45);
  await advance(run, 100);
  assert.equal(run.mock.widgets.get(W.ultrasound), 'off');
  await press(run, W.ultrasound, 'changed', 'on');
  assert.deepEqual(values(run.mock, ULTRA), [0, 45]);
  assert.equal(run.mock.getConfig(ULTRA), 45);
});

test('the remembered ultrasound level survives a restart', async () => {
  const first = await boot({ config: { [ULTRA]: '33' } });
  await pressWithPin(first, W.ultrasound, 'changed', 'off');
  const second = await restart(first);
  assert.equal(second.mock.widgets.get(W.ultrasound), 'off');
  await pressWithPin(second, W.ultrasound, 'changed', 'on');
  assert.deepEqual(values(second.mock, ULTRA), [33]);
});

test('ultrasound on without a remembered level uses the maximum of the value space', async () => {
  const run = await boot({ config: { [ULTRA]: '0' } });
  assert.equal(run.mock.widgets.get(W.ultrasound), 'off');
  await pressWithPin(run, W.ultrasound, 'changed', 'on');
  assert.deepEqual(values(run.mock, ULTRA), [90]);
});

test('ultrasound off at level 0 sets 0 and remembers nothing', async () => {
  const run = await boot({ config: { [ULTRA]: '0' } });
  await pressWithPin(run, W.ultrasound, 'changed', 'off');
  assert.deepEqual(values(run.mock, ULTRA), [0]);
  assert.equal(store(run.mock).ultrasoundOn, undefined);
});

test('a level that is out of range in the storage is not used', async () => {
  const run = await boot({ config: { [ULTRA]: '20' } });
  await pressWithPin(run, W.ultrasound, 'changed', 'off');
  run.mock.macros.set(STORAGE_NAME, run.mock.macros.get(STORAGE_NAME).replace('"ultrasoundOn": 20', '"ultrasoundOn": 500'));
  await press(run, W.ultrasound, 'changed', 'on');
  assert.deepEqual(values(run.mock, ULTRA), [0, 90]);
});

test('a failed ultrasound change shows the device value again', async () => {
  const run = await boot();
  run.mock.failConfigSet(ULTRA);
  const sets = setValues(run.mock, W.ultrasound).length;
  await pressWithPin(run, W.ultrasound, 'changed', 'off');
  assert.equal(run.mock.getConfig(ULTRA), '60');
  const after = setValues(run.mock, W.ultrasound);
  assert.ok(after.length > sets);
  assert.equal(after.at(-1).args.Value, 'on');
});

//*****[Toggles]*****/
const TOGGLES = [
  ['halfwake', W.halfwake, 'Standby Halfwake Mode', 'Auto', ['Manual', 'Auto']],
  ['hide all', W.hideAll, 'UserInterface Features HideAll', 'False', ['True', 'False']],
  ['share audio always', W.shareAudio, 'Audio Input HDMI 1 VideoAssociation MuteOnInactiveVideo', 'On', ['Off', 'On']],
  ['keep web data', W.keepWebData, 'RoomCleanup AutoRun ContentType WebData', 'Daily', ['Off', 'Daily']],
  ['remote debugging', W.debugging, 'WebEngine RemoteDebugging', 'Off', ['On', 'Off']]
];

for (const [label, id, path, initial, [onValue, offValue]] of TOGGLES) {
  test(`${label}: on sends ${onValue}, off sends ${offValue}, the widget follows the device`, async () => {
    const run = await boot({ config: { [path]: initial } });
    const isOnAtStart = initial === onValue;
    assert.equal(run.mock.widgets.get(id), isOnAtStart ? 'on' : 'off');
    await pressWithPin(run, id, 'changed', isOnAtStart ? 'off' : 'on');
    if (id === W.hideAll) await answerHide(run);
    assert.deepEqual(values(run.mock, path), [isOnAtStart ? offValue : onValue]);
    await advance(run, 100);
    assert.equal(run.mock.widgets.get(id), isOnAtStart ? 'off' : 'on');
    //changed elsewhere (web interface)
    run.mock.setConfig(path, isOnAtStart ? onValue : offValue);
    await advance(run, 100);
    assert.equal(run.mock.widgets.get(id), isOnAtStart ? 'on' : 'off');
  });

  test(`${label}: a failed change shows the device value again`, async () => {
    const run = await boot({ config: { [path]: initial } });
    run.mock.failConfigSet(path);
    const sets = setValues(run.mock, id).length;
    const isOnAtStart = initial === onValue;
    await pressWithPin(run, id, 'changed', isOnAtStart ? 'off' : 'on');
    if (id === W.hideAll) await answerHide(run);
    await advance(run, 100);
    const after = setValues(run.mock, id);
    assert.ok(after.length > sets);
    assert.equal(after.at(-1).args.Value, isOnAtStart ? 'on' : 'off');
  });
}

//*****[Rows only where the xAPI exists]*****/
const ROW_WIDGETS = {
  'Configuration Audio Ultrasound MaxVolume': [W.ultrasound],
  'Configuration UserInterface Features HideAll': [W.hideAll],
  'Configuration Standby Halfwake Mode': [W.halfwake],
  'Configuration Audio Input HDMI 1 VideoAssociation MuteOnInactiveVideo': [W.shareAudio],
  'Configuration RoomCleanup AutoRun ContentType WebData': [W.keepWebData],
  'Configuration WebEngine RemoteDebugging': [W.debugging],
  'Command Cameras SpeakerTrack Diagnostics Start': [W.stStart, W.stStop],
  'Command Cameras Background ForegroundParameters Set': [W.fgPreset, W.fgScale, W.fgX, W.fgY, W.fgOpacity],
  'Command WebEngine DeleteStorage': [W.webClear]
};
const widgetIds = (mock) => mock.allWidgetIds();

for (const [doc, ids] of Object.entries(ROW_WIDGETS)) {
  test(`${ids[0]}: the row exists only with "${doc}"`, async () => {
    const without = { ...SETTING_DOCS };
    delete without[doc];
    const config = Object.fromEntries(Object.entries({
      'Audio Ultrasound MaxVolume': '60', 'UserInterface Features HideAll': 'False', 'Standby Halfwake Mode': 'Auto',
      'Audio Input HDMI 1 VideoAssociation MuteOnInactiveVideo': 'On', 'RoomCleanup AutoRun ContentType WebData': 'Daily', 'WebEngine RemoteDebugging': 'Off'
    }).filter(([path]) => `Configuration ${path}` !== doc));
    const run = await boot({ settings: false, docs: without, config });
    const present = widgetIds(run.mock);
    for (const id of ids) assert.ok(!present.includes(id), `${id} must not be in the panel`);
    assert.ok(present.includes(W.webOpen), 'the Open button is always there');
    //and the XML is valid for the rest
    assert.ok(xmlOf(run.mock).includes('<PageId>prjSP_page_web</PageId>'));
  });
}

test('without any documented setting only the web page with Open and Recent remains', async () => {
  const run = await boot({ settings: false });
  assert.deepEqual(widgetIds(run.mock).sort(), [W.webOpen, W.webRecent].sort());
  const xml = xmlOf(run.mock);
  assert.ok(!xml.includes('page_general') && !xml.includes('page_audio') && !xml.includes('page_immersive'));
});

test('a setting that is documented but cannot be read still has its row, without a value', async () => {
  const docs = { ...SETTING_DOCS };
  const run = await boot({ settings: false, docs, config: { 'Standby Halfwake Mode': 'Auto' } });
  //the other settings have docs, so their rows are there even without a value; only the widget value is missing
  assert.ok(widgetIds(run.mock).includes(W.halfwake));
  assert.equal(run.mock.widgets.get(W.hideAll), undefined);
});

test('keep web data needs both values Off and Daily in the value space', async () => {
  const run = await boot({ docs: { 'Configuration RoomCleanup AutoRun ContentType WebData': { ValueSpace: { type: 'Literal', Value: ['Off', 'Weekly'] } } } });
  assert.ok(!widgetIds(run.mock).includes(W.keepWebData));
});

for (const profile of Object.keys(PROFILES)) {
  test(`${profile}: the USB-C row exists only where the device has the USB-C input level`, async () => {
    const run = await boot({ profile });
    assert.equal(widgetIds(run.mock).includes(W.usbc), profile === 'deskPro');
    assert.equal(run.mock.widgets.has(W.usbc), profile === 'deskPro');
  });

  test(`${profile}: with the USB-C input level documented the row exists`, async () => {
    const run = await boot({ profile, usbc: true });
    assert.ok(widgetIds(run.mock).includes(W.usbc));
    assert.ok(widgetIds(run.mock).includes(W.usbcText));
  });
}

test('the USB-C level setting without an integer range has no slider', async () => {
  const run = await boot({ profile: 'deskPro', docs: { 'Configuration Audio Input USBC 1 Level': { ValueSpace: { type: 'Literal', Value: ['a', 'b'] } } } });
  assert.ok(!widgetIds(run.mock).includes(W.usbc));
});

for (const profile of Object.keys(PROFILES)) {
  test(`${profile}: every row of the documented settings is in the panel and synced`, async () => {
    const run = await boot({ profile });
    const ids = widgetIds(run.mock);
    for (const id of [W.ultrasound, W.hideAll, W.halfwake, W.shareAudio, W.keepWebData, W.debugging, W.stStart, W.fgScale, W.webClear]) {
      assert.ok(ids.includes(id), id);
    }
    assert.equal(run.mock.widgets.get(W.shareAudio), 'off');
    assert.equal(run.mock.widgets.get(W.keepWebData), 'off');
  });
}

//*****[SpeakerTrack diagnostics]*****/
test('SpeakerTrack diagnostics buttons start and stop the diagnostics (after the PIN)', async () => {
  const run = await boot();
  await pressWithPin(run, W.stStart, 'clicked', '');
  assert.equal(run.mock.recordsOf('diagnostics start').length, 1);
  await press(run, W.stStop, 'clicked', '');
  assert.equal(run.mock.recordsOf('diagnostics stop').length, 1);
});

test('a failed SpeakerTrack diagnostics command shows an alert', async () => {
  const run = await boot();
  run.mock.failCommand('cameras speakertrack diagnostics start');
  await pressWithPin(run, W.stStart, 'clicked', '');
  assert.equal(run.mock.ui.filter((u) => u.kind === 'alert display').length, 1);
});

//*****[USB-C slider]*****/
test('the USB-C slider shows the level and the dB text rounded (Math.round, not truncated)', async () => {
  const run = await boot({ profile: 'deskPro', config: { 'Audio Input USBC 1 Level': '-6' } });
  assert.equal(run.mock.widgets.get(W.usbc), String(Math.round(18 / 24 * 255)));
  assert.equal(run.mock.widgets.get(W.usbcText), '-6 dB');
  await pressWithPin(run, W.usbc, 'changed', '130');
  //-24 + 130 / 255 * 24 = -11.76
  assert.deepEqual(values(run.mock, 'Audio Input USBC 1 Level'), [-12]);
  assert.equal(setValues(run.mock, W.usbcText).at(-1).args.Value, '-12 dB');
  await press(run, W.usbc, 'changed', '100');
  await advance(run, 300);
  //-24 + 100 / 255 * 24 = -14.59
  assert.equal(setValues(run.mock, W.usbcText).at(-1).args.Value, '-15 dB');
  assert.equal(values(run.mock, 'Audio Input USBC 1 Level').at(-1), -15);
});

test('the USB-C slider sends at most every 200 ms and ends with the last value', async () => {
  const run = await boot({ profile: 'deskPro' });
  await pressWithPin(run, W.usbc, 'changed', '10');
  const base = configSets(run.mock, 'Audio Input USBC 1 Level').length;
  for (let level = 20; level <= 200; level += 20) {
    // no time passes between the events
    run.mock.emit('UserInterface Extensions Widget Action', { WidgetId: W.usbc, Type: 'changed', Value: String(level) });
  }
  await advance(run, 50);
  assert.equal(configSets(run.mock, 'Audio Input USBC 1 Level').length - base, 0, 'within the window of the first event nothing more is sent yet');
  await advance(run, 300);
  const sets = configSets(run.mock, 'Audio Input USBC 1 Level');
  assert.equal(sets.length - base, 1, 'one trailing command');
  assert.equal(sets.at(-1).value, -24 + Math.round(200 / 255 * 24));
  run.mock.emit('UserInterface Extensions Widget Action', { WidgetId: W.usbc, Type: 'released', Value: '200' });
  await advance(run, 2500);
  assert.equal(run.mock.widgets.get(W.usbc), String(Math.round(Math.round(200 / 255 * 24) / 24 * 255)));
});

test('a failed USB-C change shows the device level again after the drag', async () => {
  const run = await boot({ profile: 'deskPro' });
  await pressWithPin(run, W.usbc, 'changed', '10');
  run.mock.failConfigSet('Audio Input USBC 1 Level');
  await press(run, W.usbc, 'changed', '250');
  await advance(run, 300);
  run.mock.emit('UserInterface Extensions Widget Action', { WidgetId: W.usbc, Type: 'released', Value: '250' });
  await advance(run, 2500);
  //the first change (10 of 255) was accepted, the failed one (250) was not
  const accepted = -24 + Math.round(10 / 255 * 24);
  assert.equal(run.mock.getConfig('Audio Input USBC 1 Level'), accepted);
  assert.equal(setValues(run.mock, W.usbc).at(-1).args.Value, String(Math.round((accepted + 24) / 24 * 255)));
  assert.equal(setValues(run.mock, W.usbcText).at(-1).args.Value, `${accepted} dB`);
});

//*****[Immersive share]*****/
const FG = 'foreground set';
//Scale starts at 1 when the documentation does not give a range, the others at 0
const slider = (value, min = 0, max = 100) => String(Math.round((value - min) / (max - min) * 255));
const level = (value, min = 0, max = 100) => Math.round(min + value / 255 * (max - min));
const FG_DOC = 'Command Cameras Background ForegroundParameters Set';
const space = (min, max) => ({ ValueSpace: { type: 'Integer', Min: String(min), Max: String(max) } });

test('immersive share starts with defaults when nothing is stored (there is no status)', async () => {
  const run = await boot();
  assert.equal(run.mock.widgets.get(W.fgScale), slider(40, 1));
  assert.equal(run.mock.widgets.get(W.fgX), slider(50));
  assert.equal(run.mock.widgets.get(W.fgY), slider(50));
  assert.equal(run.mock.widgets.get(W.fgOpacity), '255');
  assert.equal(run.mock.recordsOf(FG).length, 0, 'nothing is sent at the start');
});

test('the immersive share sliders are initialised from the stored values and an opacity slider exists', async () => {
  const first = await boot();
  assert.ok(xmlOf(first.mock).includes(`<WidgetId>${W.fgOpacity}</WidgetId>`));
  await pressWithPin(first, W.fgPreset, 'released', 'bottomLeft');
  await press(first, W.fgOpacity, 'changed', '51');
  await press(first, W.fgOpacity, 'released', '51');
  await advance(first, 300);
  assert.deepEqual(store(first.mock).foreground, { scale: 25, x: 20, y: 80, opacity: 20 });
  const second = await restart(first);
  assert.equal(second.mock.widgets.get(W.fgScale), slider(25, 1));
  assert.equal(second.mock.widgets.get(W.fgX), slider(20));
  assert.equal(second.mock.widgets.get(W.fgY), slider(80));
  assert.equal(second.mock.widgets.get(W.fgOpacity), '51');
});

test('a preset sends all four values and moves the sliders', async () => {
  const run = await boot();
  await pressWithPin(run, W.fgPreset, 'released', 'bottomRight');
  assert.deepEqual(run.mock.recordsOf(FG).at(-1).args, { X: 80, Y: 80, Scale: 25, Opacity: 100 });
  await advance(run, 100);
  assert.equal(run.mock.widgets.get(W.fgX), String(Math.round(80 / 100 * 255)));
  assert.equal(run.mock.widgets.get(W.fgPreset), 'bottomRight');
});

test('a slider of immersive share sends the throttled Set command with all values', async () => {
  const run = await boot();
  await pressWithPin(run, W.fgScale, 'changed', '51');
  assert.deepEqual(run.mock.recordsOf(FG).at(-1).args, { X: 50, Y: 50, Scale: level(51, 1), Opacity: 100 });
  const base = run.mock.recordsOf(FG).length;
  for (let level = 60; level <= 240; level += 20) {
    run.mock.emit('UserInterface Extensions Widget Action', { WidgetId: W.fgScale, Type: 'changed', Value: String(level) });
  }
  await advance(run, 400);
  assert.equal(run.mock.recordsOf(FG).length - base, 1, 'one trailing command');
  assert.equal(run.mock.recordsOf(FG).at(-1).args.Scale, level(240, 1));
});

test('a failed immersive share command puts the sliders back to the last accepted values', async () => {
  const run = await boot();
  await pressWithPin(run, W.fgX, 'changed', '51');
  run.mock.failCommand('cameras background foregroundparameters set');
  await press(run, W.fgX, 'changed', '230');
  await press(run, W.fgX, 'released', '230');
  await advance(run, 2500);
  assert.equal(setValues(run.mock, W.fgX).at(-1).args.Value, String(Math.round(20 / 100 * 255)));
});

test('the Scale minimum is 1 when the range is not known, the others start at 0', async () => {
  const run = await boot();
  await pressWithPin(run, W.fgScale, 'changed', '0');
  assert.equal(run.mock.recordsOf(FG).at(-1).args.Scale, 1);
  await press(run, W.fgX, 'changed', '0');
  await advance(run, 300);
  assert.equal(run.mock.recordsOf(FG).at(-1).args.X, 0);
});

test('the ranges come from xapi.doc() of the command where it has them', async () => {
  const run = await boot({
    docs: { [FG_DOC]: { Parameters: { Scale: space(10, 50), X: space(0, 200), Y: space(5, 95), Opacity: space(20, 80) } } }
  });
  assert.equal(run.mock.widgets.get(W.fgScale), slider(40, 10, 50));
  assert.equal(run.mock.widgets.get(W.fgOpacity), slider(80, 20, 80), 'the default 100 is clamped into the range');
  await pressWithPin(run, W.fgScale, 'changed', '0');
  assert.deepEqual(run.mock.recordsOf(FG).at(-1).args, { X: 50, Y: 50, Scale: 10, Opacity: 80 });
  await press(run, W.fgX, 'changed', '255');
  await advance(run, 300);
  assert.equal(run.mock.recordsOf(FG).at(-1).args.X, 200);
  await press(run, W.fgY, 'changed', '0');
  await advance(run, 300);
  assert.equal(run.mock.recordsOf(FG).at(-1).args.Y, 5);
});

test('a touch that does not change a slider sends nothing; the first change sends the four values', async () => {
  const run = await boot();
  await pressWithPin(run, W.fgScale, 'changed', slider(40, 1));
  await press(run, W.fgX, 'changed', slider(50));
  assert.equal(run.mock.recordsOf(FG).length, 0, 'the device values are not known, so nothing is sent for a touch');
  await press(run, W.fgX, 'changed', '0');
  assert.deepEqual(run.mock.recordsOf(FG).at(-1).args, { X: 0, Y: 50, Scale: 40, Opacity: 100 });
});

test('a drag that ends while the PIN prompt is open and is accepted afterwards is stored', async () => {
  const run = await boot();
  await press(run, W.fgScale, 'changed', '51');
  await press(run, W.fgScale, 'released', '51');
  assert.equal(store(run.mock).foreground, undefined);
  await enterPin(run);
  await advance(run, 400);
  assert.equal(run.mock.recordsOf(FG).length, 1);
  assert.deepEqual(store(run.mock).foreground, { scale: level(51, 1), x: 50, y: 50, opacity: 100 });
});

test('a drag with a refused PIN stores nothing', async () => {
  const run = await boot();
  await press(run, W.fgScale, 'changed', '51');
  await press(run, W.fgScale, 'released', '51');
  await enterPin(run, '0000');
  await advance(run, 2500);
  assert.equal(store(run.mock).foreground, undefined);
});

test('the stored immersive share values are what was sent, not what waits for the throttle', async () => {
  const run = await boot();
  const hold = run.mock.hold('Cameras Background ForegroundParameters Set');
  await pressWithPin(run, W.fgScale, 'changed', '51');
  assert.equal(hold.arrivals, 1);
  for (const value of ['100', '150']) run.mock.emit('UserInterface Extensions Widget Action', { WidgetId: W.fgScale, Type: 'changed', Value: value });
  await advance(run, 50);
  await press(run, W.fgScale, 'released', '150');
  await advance(run, 400);
  assert.equal(hold.arrivals, 2, 'the trailing command is on its way too');
  assert.equal(store(run.mock).foreground, undefined, 'nothing is stored while the sends are not done');
  hold.release();
  await advance(run, 400);
  assert.equal(run.mock.recordsOf(FG).length, 2);
  const sent = run.mock.recordsOf(FG).at(-1).args;
  assert.equal(sent.Scale, level(150, 1));
  assert.deepEqual(store(run.mock).foreground, { scale: sent.Scale, x: sent.X, y: sent.Y, opacity: sent.Opacity });
});

test('when the last send fails the stored values are the last ones the device accepted', async () => {
  const run = await boot();
  await pressWithPin(run, W.fgX, 'changed', '51');
  run.mock.failCommand('cameras background foregroundparameters set');
  await press(run, W.fgScale, 'changed', '230');
  await press(run, W.fgScale, 'released', '230');
  await advance(run, 400);
  assert.deepEqual(store(run.mock).foreground, { scale: 40, x: level(51), y: 50, opacity: 100 });
});

//*****[Clear web data: the Type argument]*****/
const DELETE_DOC = 'Command WebEngine DeleteStorage';
const typeDoc = (...values) => ({ Parameters: { Type: { ValueSpace: { type: 'Literal', Value: values } } } });
const deleteArgs = (mock) => mock.commandsOf('webengine deletestorage').map((c) => c.args ?? {});

test('DeleteStorage is sent without arguments when the documentation has no Type', async () => {
  const run = await boot();
  await pressWithPin(run, W.webClear, 'clicked', '');
  assert.deepEqual(deleteArgs(run.mock), [{}]);
  assert.match(allLogs(run.mock), /DeleteStorage is sent without arguments/);
});

test('DeleteStorage sends the Type value that contains All', async () => {
  const run = await boot({ docs: { [DELETE_DOC]: typeDoc('Signage', 'All', 'WebApps') } });
  await pressWithPin(run, W.webClear, 'clicked', '');
  await pressWithPin(run, W.webClear, 'clicked', '');
  assert.deepEqual(deleteArgs(run.mock), [{ Type: 'All' }, { Type: 'All' }]);
  assert.equal(allLogs(run.mock).split('is sent with Type').length - 1, 1, 'the choice is logged once');
});

test('DeleteStorage sends the first Type value when none contains All', async () => {
  const run = await boot({ docs: { [DELETE_DOC]: typeDoc('WebApps', 'Signage') } });
  await pressWithPin(run, W.webClear, 'clicked', '');
  assert.deepEqual(deleteArgs(run.mock), [{ Type: 'WebApps' }]);
});

//*****[Value spaces of the other settings]*****/
for (const [label, id, doc, values] of [
  ['halfwake', W.halfwake, 'Configuration Standby Halfwake Mode', ['Auto', 'Other']],
  ['share audio', W.shareAudio, 'Configuration Audio Input HDMI 1 VideoAssociation MuteOnInactiveVideo', ['On', 'Maybe']],
  ['remote debugging', W.debugging, 'Configuration WebEngine RemoteDebugging', ['On', 'Standby']]
]) {
  test(`${label} needs both of its values in the value space`, async () => {
    const run = await boot({ docs: { [doc]: { ValueSpace: { type: 'Literal', Value: values } } } });
    assert.ok(!widgetIds(run.mock).includes(id));
  });
}

//*****[Capability probes that give no answer do not make rows come and go]*****/
test('a probe that times out keeps the row of the last start and saves the panel again for nothing', async () => {
  const first = await boot();
  assert.ok(widgetIds(first.mock).includes(W.stStart));
  assert.equal(store(first.mock).support.stStart, true);
  const second = await restart(first, { prelude: hangDoc('/Diagnostics Start|ForegroundParameters/') });
  await advance(second, 6000);
  assert.ok(widgetIds(second.mock).includes(W.stStart), 'the SpeakerTrack row stays');
  assert.ok(widgetIds(second.mock).includes(W.fgScale), 'and the immersive share rows');
  assert.equal(second.mock.commandsOf('userinterface extensions panel save').length, 0);
  assertNoPanelResave(first.mock, second.mock);
  assertContract(second.mock, { prefix: 'prjSP_' });
  assert.equal(store(second.mock).support.stStart, true, 'the record is kept');
});

test('a probe that times out at the very first start leaves the row out; the next definitive answer brings it', async () => {
  const first = await boot({ prelude: hangDoc('/Diagnostics Start/') });
  await advance(first, 6000);
  assert.ok(!widgetIds(first.mock).includes(W.stStart));
  const second = await restart(first);
  assert.ok(widgetIds(second.mock).includes(W.stStart));
  assert.equal(store(second.mock).support.stStart, true);
});

test('a definitive "does not exist" removes the row and is remembered', async () => {
  const first = await boot();
  const docs = { ...SETTING_DOCS };
  delete docs['Command Cameras SpeakerTrack Diagnostics Start'];
  const second = await restart(first, { docs });
  assert.ok(!widgetIds(second.mock).includes(W.stStart));
  assert.equal(store(second.mock).support.stStart, false);
});

//*****[Texts]*****/
test('the alert of a failed SpeakerTrack command is German in the German UI', async () => {
  const run = await boot({ config: { 'UserInterface Language': 'German' } });
  run.mock.failCommand('cameras speakertrack diagnostics start');
  await pressWithPin(run, W.stStart, 'clicked', '');
  assert.equal(alerts(run.mock).length, 1);
  assert.match(alerts(run.mock)[0].args.Text, /SpeakerTrack-Diagnose/);
  assert.ok(!/diagnostics/.test(alerts(run.mock)[0].args.Text));
});

//*****[Never a selfview widget]*****/
test('there is no widget or listener for a selfview', async () => {
  const run = await boot({ profile: 'deskPro' });
  assert.ok(!widgetIds(run.mock).some((id) => /selfview/i.test(id)));
  assert.ok(!/settingspro-selfview/.test(xmlOf(run.mock)));
});

test('the PIN of the tests is not part of the panel XML', async () => {
  const run = await boot({ profile: 'deskPro' });
  assert.ok(!xmlOf(run.mock).includes(PIN));
});
