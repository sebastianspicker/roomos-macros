import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  boot, cleanup, until, quiesce, settle, click, hasCommand, usbState, usbStore, storageWith, usbConfig, storedBoot,
  alertTitles, panelUpdates, assertGaveUp, logged, selfviewSets,
  MACRO_NAME, ENABLE, ALERT, ALERT_CLEAR, PANEL_SAVE, INCOMPLETE, LINE_MODE, LINE_TYPE, UNAVAILABLE, ZOOM
} from './harness.js';
import { parseStoreContent } from '../../scripts/simulator/xapiMock.js';

after(cleanup);

const T = { timeout: 30000 };
const garbage = { macros: { USB_Mode_Storage: 'var memory = broken' } };

// Nothing but the fail-safe's alert and panel updates happened
function assertRoomUntouched(mock) {
  assert.equal(mock.configLog.length, 0, 'no configuration change');
  for (const key of ['video selfview set', 'conference donotdisturb deactivate', 'conference donotdisturb activate', 'audio vumeter stop', 'presentation start']) {
    assert.ok(!hasCommand(mock, key), `no ${key}`);
  }
}

// ---- init ----

test('init failure (platform cannot be read, no stored defaults): HideAll off, panels hidden, admin alert, nothing restored', T, async () => {
  const mock = await boot({
    macros: { USB_Mode_Storage: storageWith({ usb: { usbMode_Status: { state: false, fts: false } } }) },
    config: usbConfig,
    prepare: (m) => m.failStatus('SystemUnit ProductPlatform')
  });
  await until(() => alertTitles(mock).length === 1, { message: 'admin alert' });
  await assertGaveUp(mock);
  // The profile is unknown, so only HideAll is reset; the other values are not known to be USB mode's
  assert.deepEqual(mock.configLog, [{ path: 'UserInterface Features HideAll', value: 'False' }]);
  assert.ok(!hasCommand(mock, PANEL_SAVE), 'panels not touched but hidden');
  assert.ok(mock.logs.some((l) => l.level === 'error' && JSON.stringify(l.args).includes('(init)')), 'reason logged');
});

test('init failure (USB_Mode_Storage cannot be created): fail-safe', T, async () => {
  const mock = await boot({ macros: { USB_Mode_Storage: undefined }, prepare: (m) => m.failCommand('macros macro save') });
  await until(() => alertTitles(mock).length === 1, { message: 'admin alert' });
  await assertGaveUp(mock);
  assert.equal(mock.configLog.at(-1).path, 'UserInterface Features HideAll');
});

// ---- unsupported platform ----

for (const platform of ['Desk Pro', 'Room Kit Mini', 'SX10', 'Board 55', 'Unknown Gadget']) {
  test(`unsupported platform "${platform}": panels hidden, no alert, nothing changed`, T, async () => {
    const mock = await boot({ ...storedBoot(false), status: { 'SystemUnit ProductPlatform': platform } });
    await until(() => panelUpdates(mock, ENABLE).length === 1 && panelUpdates(mock, 'prjUSB_widget_enabled').length === 1, { message: 'panels hidden' });
    await quiesce(mock);
    assert.deepEqual(panelUpdates(mock, ENABLE), ['Hidden']);
    assert.deepEqual(panelUpdates(mock, 'prjUSB_widget_enabled'), ['Hidden']);
    assert.equal(alertTitles(mock).length, 0, 'no alert');
    assert.ok(!hasCommand(mock, PANEL_SAVE), 'no panel saved');
    assertRoomUntouched(mock);
    const mark = mock.commands.length;
    click(mock, ENABLE);
    await quiesce(mock);
    assert.equal(mock.commands.length, mark, 'not ready');
  });
}

// ---- Video Monitors Auto ----

test('Video Monitors Auto at start: alert, panels hidden, no Deactivate, no Runtime Restart', T, async () => {
  const mock = await boot({ ...storedBoot(false), config: { 'Video Monitors': 'Auto', 'UserInterface Features HideAll': 'True' } });
  await until(() => alertTitles(mock).length === 1, { message: 'alert' });
  await assertGaveUp(mock, { alert: 'Laptop mode is switched off' });
  assertRoomUntouched(mock);
  assert.equal(mock.getConfig('UserInterface Features HideAll'), 'True', 'the UI setting is not touched');
  assert.equal(mock.commandsOf(ALERT)[0].args.Duration, 30);
});

// 2-5-0: the macro hides its panels and keeps running; deactivating it or restarting the runtime would stop Join Zoom too
test('Video Monitors Auto shows an alert and hides the panels', T, async () => {
  const mock = await boot({ config: { 'Video Monitors': 'Auto' } });
  await until(() => hasCommand(mock, ALERT), { message: 'alert displayed' });
  await quiesce(mock);
  assert.ok(!hasCommand(mock, 'macros runtime restart'), 'no runtime restart');
  assert.ok(!hasCommand(mock, 'macros macro deactivate'), 'macro not deactivated');

  const hidden = mock.commandsOf('userinterface extensions panel update')
    .filter((c) => c.args?.Visibility === 'Hidden').map((c) => c.args.PanelId).sort();
  assert.deepEqual(hidden, ['prjUSB_widget_disabled', 'prjUSB_widget_enabled']);
});

test('Video Monitors Auto when Enable is pressed: alert only, the macro stays ready', T, async () => {
  const mock = await boot(storedBoot(false));
  await settle(mock);
  mock.setConfig('Video Monitors', 'Auto');
  const configMark = mock.configLog.length;
  const mark = mock.commands.length;
  click(mock, ENABLE);
  await quiesce(mock);
  assert.deepEqual(mock.commands.slice(mark).map((c) => c.key), [ALERT], 'only the alert');
  assert.equal(mock.commands[mark].args.Title, 'Laptop mode is switched off');
  assert.equal(mock.configLog.length, configMark);
  assert.equal(usbState(mock), false);
  assert.ok(!hasCommand(mock, 'macros runtime restart') && !hasCommand(mock, 'macros macro deactivate'));

  mock.setConfig('Video Monitors', 'Single');
  click(mock, ENABLE);
  await until(() => usbState(mock) === true, { message: 'Enable works once Video Monitors is fixed' });
});

// ---- storage error ----

test('storage error with a USB-looking live configuration restores the safe values', T, async () => {
  const mock = await boot({
    ...garbage,
    config: usbConfig,
    status: { 'Video Selfview Mode': 'On', 'Video Selfview FullscreenMode': 'On', 'Conference DoNotDisturb': 'Active' }
  });
  await until(() => alertTitles(mock).length === 1, { message: 'admin alert' });
  await assertGaveUp(mock);
  assert.equal(mock.getConfig('UserInterface Features HideAll'), 'False', 'room UI visible');
  assert.equal(mock.getConfig('Audio Output Line 1 Mode'), 'Off', 'microphones off the line output');
  assert.equal(mock.getConfig('Audio Output HDMI 2 Mode'), 'On', 'HDMI 2 audio on (the device default)');
  assert.deepEqual(selfviewSets(mock), [{ Mode: 'Off', FullscreenMode: 'Off' }]);
  assert.ok(hasCommand(mock, 'conference donotdisturb deactivate'), 'DND off');
  assert.equal(mock.getStatus('Conference DoNotDisturb'), 'Inactive');
  assert.ok(hasCommand(mock, 'audio vumeter stop'), 'VU meter stopped');
  // The originals are unknown: a Room 55 Single has one screen in normal use, the rest is left as it is
  assert.equal(mock.getConfig('Video Monitors'), 'Single', 'Room 55 safe value');
  assert.equal(mock.getConfig('Audio Output Line 1 OutputType'), 'Microphone');
});

test('storage error with microphones on the line output restores the safe values', T, async () => {
  const mock = await boot({
    ...garbage,
    config: { 'Audio Output Line 1 Mode': 'On', 'Audio Output Line 1 OutputType': 'Microphone', 'UserInterface Features HideAll': 'False' }
  });
  await until(() => alertTitles(mock).length === 1, { message: 'admin alert' });
  await assertGaveUp(mock);
  assert.equal(mock.getConfig('Audio Output Line 1 Mode'), 'Off');
  assert.equal(mock.getConfig('Audio Output HDMI 2 Mode'), 'On', 'HDMI 2 audio unchanged, it was on');
  assert.deepEqual(selfviewSets(mock), [{ Mode: 'Off', FullscreenMode: 'Off' }]);
});

test('storage error without a USB-looking configuration restores nothing', T, async () => {
  for (const config of [{}, { 'UserInterface Features HideAll': 'True' }, { 'Video Monitors': 'Dual', 'Audio Output Line 1 Mode': 'On' }]) {
    const mock = await boot({ ...garbage, config });
    await until(() => alertTitles(mock).length === 1, { message: `admin alert for ${JSON.stringify(config)}` });
    await assertGaveUp(mock);
    assertRoomUntouched(mock);
  }
});

// ---- first time setup ----

for (const [label, usb] of [
  ['no stored status', { unrelated: 1 }],
  ['an unfinished first time setup', { usbMode_Status: { state: false, fts: true } }]
]) {
  test(`first time setup is refused when the room looks like USB mode (${label})`, T, async () => {
    const mock = await boot({ macros: { USB_Mode_Storage: storageWith({ usb }) }, config: usbConfig });
    await until(() => alertTitles(mock).length === 1, { message: 'admin alert' });
    await assertGaveUp(mock);
    assert.ok(!alertTitles(mock).some((title) => /Setting up/.test(title)), 'no setup alert');
    assert.equal(mock.getConfig('UserInterface Features HideAll'), 'False');
    assert.equal(mock.getConfig('Audio Output Line 1 Mode'), 'Off');
    assert.equal(mock.getConfig('Audio Output HDMI 2 Mode'), 'On');
    assert.deepEqual(selfviewSets(mock), [{ Mode: 'Off', FullscreenMode: 'Off' }]);
    assert.equal(usbStore(mock).usbMode_Defaults, undefined, 'USB values never saved as defaults');
    assert.ok(!mock.commandsOf('macros macro save').some((c) => c.args?.Name === 'USB_Mode_Storage'), 'storage not written');
  });
}

test('first time setup that fails after USB mode was turned on restores the in-memory defaults', T, async () => {
  const originals = {
    'Video Monitors': 'Single', 'Audio Output Line 1 Mode': 'Off', 'Audio Output Line 1 OutputType': 'LocalOutput',
    'Audio Output HDMI 2 Mode': 'On', 'UserInterface Features HideAll': 'False'
  };
  const mock = await boot({
    // While USB mode runs, USB_Mode_Storage can no longer be read: only the defaults in memory are left
    prepare: (m) => m.after('audio vumeter start', (self) => {
      self.failCommand('macros macro get', new Error('device busy'), { match: (a) => a?.Content === 'True' });
    })
  });
  await until(() => alertTitles(mock).includes(UNAVAILABLE), { message: 'admin alert' });
  await assertGaveUp(mock);
  assert.ok(hasCommand(mock, ALERT_CLEAR), 'setup alert cleared');
  assert.ok(mock.logs.some((l) => l.level === 'error' && JSON.stringify(l.args).includes('The saved defaults cannot be read')), 'stored defaults could not be read');
  assert.ok(mock.configLog.some((e) => e.path === 'Video Monitors' && e.value === 'Dual'), 'USB mode was on');
  for (const [path, value] of Object.entries(originals)) {
    assert.equal(mock.getConfig(path), value, `${path} restored`);
  }
  assert.deepEqual(selfviewSets(mock).at(-1), { Mode: 'Off', FullscreenMode: 'Off', OnMonitorRole: 'First', PIPPosition: 'UpperRight' });
  assert.equal(mock.getStatus('Conference DoNotDisturb'), 'Inactive');
  assert.ok(!hasCommand(mock, 'presentation start'), 'no presentation started');
  assert.ok(!hasCommand(mock, 'macros runtime restart'));
});

test('a first time setup whose result cannot be stored restores the room and gives up', T, async () => {
  // The status written when the setup ends cannot be stored: the setup fails, the macro gives up
  const mock = await boot({
    prepare: (m) => m.failCommand('macros macro save', new Error('disk full'), {
      match: (args, body) => args?.Name === 'USB_Mode_Storage' && JSON.stringify(parseStoreContent(body)[MACRO_NAME]?.usbMode_Status) === '{"state":false,"fts":false}'
    })
  });
  await until(() => alertTitles(mock).includes(UNAVAILABLE), { message: 'admin alert' });
  await assertGaveUp(mock);
  assert.equal(mock.getConfig('Video Monitors'), 'Single');
  assert.equal(mock.getConfig('Audio Output Line 1 OutputType'), 'LocalOutput');
  assert.equal(mock.getConfig('UserInterface Features HideAll'), 'False');
});

const showsZoom = (a) => a?.PanelId === 'join_zoom' && a.Visibility === 'Auto';

test('a first time setup whose restore is incomplete fails: the in-memory defaults are restored, then the fail-safe', T, async () => {
  const mock = await boot({
    // The restore at the end of the test run cannot set the output type (set and retry), the later one can
    prepare: (m) => m.after('audio vumeter start', (self) => {
      self.failConfigSet(LINE_TYPE, new Error('busy'), { times: 2 });
    })
  });
  await until(() => alertTitles(mock).includes(UNAVAILABLE), { message: 'admin alert' });
  await quiesce(mock);
  const titles = alertTitles(mock).filter((title) => !/Setting up/.test(title));
  assert.deepEqual(titles, [INCOMPLETE, UNAVAILABLE], 'the restore alert, then the admin alert');
  const clearedAt = mock.commands.findIndex((c) => c.key === ALERT_CLEAR);
  const adminAt = mock.commands.findIndex((c) => c.key === ALERT && c.args?.Title === UNAVAILABLE);
  assert.ok(clearedAt >= 0 && clearedAt < adminAt, 'the setup alert is cleared before the admin alert');
  assert.equal(mock.getConfig(LINE_TYPE), 'LocalOutput', 'restored from the in-memory defaults');
  assert.equal(mock.getConfig('Video Monitors'), 'Single');
  assert.equal(mock.getConfig('UserInterface Features HideAll'), 'False');
  assert.deepEqual(usbStore(mock).usbMode_Status, { state: false, fts: false }, 'the second restore was complete');
  assert.equal(panelUpdates(mock, ENABLE).at(-1), 'Hidden', 'Enable hidden');
  assert.equal(panelUpdates(mock, 'prjUSB_widget_enabled').at(-1), 'Hidden', 'Disable hidden');
  const mark = mock.commands.length;
  click(mock, ENABLE);
  await quiesce(mock);
  assert.equal(mock.commands.length, mark, 'the macro is not ready');
});

test('a first time setup that cannot set a USB setting logs the list of failed settings and still completes', T, async () => {
  const mock = await boot({ prepare: (m) => m.failConfigSet(LINE_TYPE, new Error('busy'), { times: 1 }) });
  await until(() => hasCommand(mock, ALERT_CLEAR), { message: 'first time setup finished' });
  await quiesce(mock);
  assert.ok(mock.logs.some((l) => l.level === 'error' && JSON.stringify(l.args).includes('These USB settings could not be set during the test run')
    && JSON.stringify(l.args).includes(LINE_TYPE)), 'the failed setting is logged as an error');
  assert.deepEqual(usbStore(mock).usbMode_Status, { state: false, fts: false });
});

// ---- a setting USB mode cannot work without ----

const USB_FAILED = 'Laptop mode could not start';

test('enable: a setting USB mode cannot work without fails twice: USB mode ends with an alert and the room is set back', T, async () => {
  const mock = await boot({ ...storedBoot(false), prepare: (m) => m.failConfigSet(LINE_TYPE, new Error('busy'), { times: 2 }) });
  await settle(mock);
  click(mock, ENABLE);
  await until(() => alertTitles(mock).includes(USB_FAILED), { message: 'alert' });
  await until(() => usbState(mock) === false, { message: 'USB mode off' });
  await quiesce(mock);
  assert.ok(logged(mock, 'error', 'USB mode cannot work without these settings'), 'logged with the settings');
  assert.equal(mock.getConfig('UserInterface Features HideAll'), 'False', 'room UI visible');
  assert.equal(mock.getConfig(LINE_MODE), 'Off', 'microphones off the line output');
  assert.equal(mock.getConfig('Video Monitors'), 'Single');
  assert.deepEqual(usbStore(mock).usbMode_Status, { state: false, fts: false });
  assert.ok(!alertTitles(mock).includes(INCOMPLETE), 'the restore itself was complete');
  assert.equal(panelUpdates(mock, ENABLE).at(-1), 'Auto', 'Enable can be pressed again');
});

test('enable: a setting USB mode cannot work without fails once: it is set again and USB mode stays on', T, async () => {
  const mock = await boot({ ...storedBoot(false), prepare: (m) => m.failConfigSet(LINE_TYPE, new Error('busy'), { times: 1 }) });
  await settle(mock);
  click(mock, ENABLE);
  await until(() => usbState(mock) === true, { message: 'USB mode on' });
  await quiesce(mock);
  assert.equal(usbState(mock), true);
  assert.equal(mock.getConfig(LINE_TYPE), 'Microphone');
  assert.ok(!alertTitles(mock).includes(USB_FAILED));
  //The camera image is set again after the retry, as the last step
  const retryAt = mock.commands.length - [...mock.commands].reverse().findIndex((c) => c.key === 'video selfview set') - 1;
  assert.deepEqual(mock.commands[retryAt].args, { Mode: 'On', FullscreenMode: 'On', OnMonitorRole: 'Second' });
  assert.equal(selfviewSets(mock).filter((args) => args.Mode === 'On').length, 2, 'set by the session and again after the retry');
});

test('enable: a setting USB mode can work without (the HDMI 2 audio) failing does not end it', T, async () => {
  const mock = await boot({ ...storedBoot(false), prepare: (m) => m.failConfigSet('Audio Output HDMI 2 Mode', new Error('busy')) });
  await settle(mock);
  click(mock, ENABLE);
  await until(() => usbState(mock) === true, { message: 'USB mode on' });
  await quiesce(mock);
  assert.equal(usbState(mock), true);
  assert.ok(!alertTitles(mock).includes(USB_FAILED));
});

test('a first time setup without failed USB settings logs no list', T, async () => {
  const mock = await boot();
  await until(() => hasCommand(mock, ALERT_CLEAR), { message: 'first time setup finished' });
  await quiesce(mock);
  assert.ok(!logged(mock, 'error', 'could not be set during the test run'));
});

// ---- panels hidden for the session ----

test('fail-safe after a failed first time setup shows the panels hidden for the setup again', T, async () => {
  const mock = await boot({
    panels: [ZOOM],
    prepare: (m) => {
      // Both restores of the setup cannot show the panel, the status of the setup cannot be stored
      m.failCommand('userinterface extensions panel update', new Error('busy'), { times: 2, match: showsZoom });
      m.failCommand('macros macro save', new Error('disk full'), {
        match: (args, body) => args?.Name === 'USB_Mode_Storage' && JSON.stringify(parseStoreContent(body)[MACRO_NAME]?.usbMode_Status) === '{"state":false,"fts":false}'
      });
    }
  });
  await until(() => alertTitles(mock).includes(UNAVAILABLE), { message: 'admin alert' });
  await quiesce(mock);
  assert.equal(mock.panelVisibility('join_zoom'), 'Auto', 'the panel is visible again');
  assert.equal(mock.panelVisibility(ENABLE), 'Hidden');
});

test('safe restore of the fail-safe shows the panels hidden for the setup again', T, async () => {
  const mock = await boot({
    panels: [ZOOM],
    prepare: (m) => {
      // The restores of the setup cannot set the line output (so the fail-safe has to restore it) or show the panel
      m.after('audio vumeter start', (self) => {
        self.failConfigSet(LINE_MODE, new Error('busy'), { times: 4 });
        self.failConfigSet(LINE_TYPE, new Error('busy'), { times: 4 });
      });
      m.failCommand('userinterface extensions panel update', new Error('busy'), { times: 3, match: showsZoom });
    }
  });
  await until(() => alertTitles(mock).includes(UNAVAILABLE), { message: 'admin alert' });
  await quiesce(mock);
  assert.equal(mock.getConfig(LINE_MODE), 'Off', 'the safe restore ran');
  assert.equal(mock.panelVisibility('join_zoom'), 'Auto', 'the panel is visible again');
});

// ---- a start that goes wrong in the middle of a session ----

test('a platform read that fails twice is tried again: USB mode carries on after the restart', T, async () => {
  const mock = await boot({
    ...storedBoot(true), config: usbConfig, status: { 'Conference Presentation LocalInstance': [{ Source: '2' }] },
    prepare: (m) => m.failStatus('SystemUnit ProductPlatform', new Error('busy'), { times: 2 })
  });
  await settle(mock);
  assert.equal(usbState(mock), true);
  assert.deepEqual(alertTitles(mock), []);
  assert.equal(panelUpdates(mock, 'prjUSB_widget_enabled').at(-1), 'Auto', 'the button to end it is there');
});

test('a platform that cannot be read while the room is in USB mode: the stored profile restores the safe values', T, async () => {
  const mock = await boot({ ...storedBoot(true), config: usbConfig, prepare: (m) => m.failStatus('SystemUnit ProductPlatform') });
  await until(() => alertTitles(mock).length === 1, { message: 'admin alert' });
  await quiesce(mock);
  assert.equal(mock.getConfig('UserInterface Features HideAll'), 'False');
  assert.equal(mock.getConfig(LINE_MODE), 'Off');
  assert.equal(mock.getConfig('Video Monitors'), 'Single');
});

test('Video Monitors set to Auto during USB mode: the next start gives the room its settings back', T, async () => {
  const mock = await boot({ ...storedBoot(true), config: { ...usbConfig, 'Video Monitors': 'Auto' } });
  await settle(mock);
  assert.equal(mock.getConfig('UserInterface Features HideAll'), 'False');
  assert.equal(mock.getConfig(LINE_TYPE), 'LocalOutput');
  assert.equal(usbState(mock), false);
});

test('enable: without a camera picture for the laptop USB mode ends with an alert, one failure is tried again', T, async () => {
  const mock = await boot(storedBoot(false));
  await settle(mock);
  const mark = mock.commands.length;
  mock.failCommand('video selfview set');
  click(mock, ENABLE);
  await until(() => alertTitles(mock, mark).length === 1, { message: 'alert' });
  mock.clearFailures();
  await quiesce(mock);
  assert.deepEqual(alertTitles(mock, mark), ['Laptop mode could not start']);
  assert.equal(mock.getConfig('UserInterface Features HideAll'), 'False');

  mock.failCommand('video selfview set', new Error('busy'), { times: 1 });
  const again = mock.commands.length;
  click(mock, ENABLE);
  await until(() => usbState(mock) === true, { message: 'USB mode on' });
  await quiesce(mock);
  assert.deepEqual(alertTitles(mock, again), []);
  assert.equal(selfviewSets(mock).at(-1).Mode, 'On');
});
