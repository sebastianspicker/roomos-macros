import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  boot, cleanup, until, quiesce, settle, click, hasCommand, usbState, usbStore, storedBoot, bootEnabled, alertTitles,
  panelUpdates, configSets, assertNoUnexpectedLogs, usbConfig, storageWith, logged, storedUsbRoom55,
  PRESENTING, ENABLE, DISABLE, ALERT_CLEAR, PANEL_UPDATE
} from './harness.js';

after(cleanup);

// Cisco's native "Call from laptop" (Video Output HDMI Passthrough Allowed: True) uses the same converter and outputs,
// so the macro stays idle while it is on
const T = { timeout: 30000 };
const PATH = 'Video Output HDMI Passthrough Allowed';
const USB_COMMANDS = ['presentation start', 'video selfview set', 'conference donotdisturb activate', 'audio vumeter start', 'audio microphones unmute'];
const lastIndex = (mock, predicate) => mock.commands.map(predicate).lastIndexOf(true);
const hiddenUpdate = (c) => c.key === PANEL_UPDATE && c.args?.Visibility === 'Hidden';

async function assertIdle(mock) {
  await quiesce(mock);
  assert.equal(panelUpdates(mock, ENABLE).at(-1), 'Hidden', 'Enable hidden');
  assert.equal(panelUpdates(mock, DISABLE).at(-1), 'Hidden', 'Disable hidden');
  assert.deepEqual(alertTitles(mock), [], 'no alert');
  const mark = mock.commands.length;
  click(mock, ENABLE);
  click(mock, DISABLE);
  await quiesce(mock);
  assert.equal(mock.commands.length, mark, 'not ready, the panel buttons do nothing');
}

// ---- at start ----

test('native passthrough on at start: the macro stays idle, both panels hidden, no USB commands, no alert', T, async () => {
  const mock = await boot({ ...storedBoot(false), config: { [PATH]: 'True' } });
  await settle(mock);
  await assertIdle(mock);
  assert.ok(logged(mock, 'warn', 'native HDMI passthrough'), 'warning logged');
  for (const key of USB_COMMANDS) assert.ok(!hasCommand(mock, key), `no ${key}`);
  assert.equal(mock.configLog.length, 0, 'no configuration changed');
  assert.ok(!hasCommand(mock, ALERT_CLEAR), 'no first time setup');
  assert.ok(!hasCommand(mock, 'macros runtime restart') && !hasCommand(mock, 'macros macro deactivate'));
});

test('native passthrough on at start without any stored data: no first time setup, nothing saved', T, async () => {
  const mock = await boot({ config: { [PATH]: 'True' } });
  await settle(mock);
  await assertIdle(mock);
  assert.equal(mock.commandsOf('macros macro save').length, 0, 'nothing saved');
  assert.equal(mock.configLog.length, 0);
  assert.equal(usbStore(mock).usbMode_Status, undefined);
});

test('native passthrough on at start with a USB configuration left on: restored first, then idle', T, async () => {
  const mock = await boot({ ...storedBoot(true), config: { ...usbConfig, [PATH]: 'True' }, status: PRESENTING });
  await settle(mock);
  await assertIdle(mock);
  assert.equal(mock.getConfig('UserInterface Features HideAll'), 'False', 'room UI back');
  assert.equal(mock.getConfig('Video Monitors'), 'Single');
  assert.equal(mock.getConfig('Audio Output Line 1 Mode'), 'Off');
  assert.equal(usbStore(mock).usbMode_Status.state, false, 'stored state off');
  const restored = lastIndex(mock, (c) => c.key === 'video selfview set');
  assert.ok(restored >= 0 && restored < lastIndex(mock, hiddenUpdate), 'the restore ran before the panels were hidden');
  assert.ok(!hasCommand(mock, 'presentation start'));
});

test('native passthrough on at start with a USB configuration and no stored defaults: safe restore, no alert', T, async () => {
  const mock = await boot({ config: { ...usbConfig, [PATH]: 'True' } });
  await settle(mock);
  await assertIdle(mock);
  assert.equal(mock.getConfig('UserInterface Features HideAll'), 'False');
  assert.equal(mock.getConfig('Audio Output Line 1 Mode'), 'Off');
});

test('native passthrough on at start with a USB configuration and stored defaults that cannot be read: logged, safe restore', T, async () => {
  const mock = await boot({
    macros: { USB_Mode_Storage: storageWith({ usb: { usbMode_Status: { state: true, fts: false }, usbMode_Defaults: 'oops' } }) },
    config: { ...usbConfig, [PATH]: 'True' },
    status: PRESENTING
  });
  await settle(mock);
  await assertIdle(mock);
  assert.ok(logged(mock, 'error', 'restoreForNativePassthrough()'), 'the read error is logged');
  assert.equal(mock.getConfig('UserInterface Features HideAll'), 'False');
  assert.equal(mock.getConfig('Audio Output Line 1 Mode'), 'Off');
});

test('native passthrough off at start: normal start', T, async () => {
  const mock = await boot({ ...storedBoot(false), config: { [PATH]: 'False' } });
  await settle(mock);
  assertNoUnexpectedLogs(mock);
  click(mock, ENABLE);
  await until(() => usbState(mock) === true, { message: 'USB mode on' });
});

test('native passthrough that cannot be read (missing path or failing read): normal start', T, async () => {
  for (const options of [{ config: { [PATH]: undefined } }, { prepare: (m) => m.failConfigGet(PATH) }]) {
    const mock = await boot({ ...storedBoot(false), ...options });
    await settle(mock);
    assertNoUnexpectedLogs(mock);
    assert.notEqual(panelUpdates(mock, ENABLE).at(-1), 'Hidden', 'Enable not hidden');
    click(mock, ENABLE);
    await until(() => usbState(mock) === true, { message: 'USB mode on' });
    await quiesce(mock);
  }
});

// ---- at runtime ----

test('native passthrough turned on while USB mode is on: USB mode ends with a restore, panels hidden, macro idle', T, async () => {
  const mock = await bootEnabled();
  assert.equal(mock.getConfig('UserInterface Features HideAll'), 'True');
  const mark = mock.commands.length;
  mock.setConfig(PATH, 'True');
  mock.emit(PATH, 'True');
  await until(() => usbState(mock) === false, { message: 'USB mode off' });
  await quiesce(mock);
  assert.equal(mock.getConfig('UserInterface Features HideAll'), 'False', 'room UI back');
  assert.equal(mock.getConfig('Video Monitors'), 'Single', 'restored');
  assert.equal(mock.getConfig('Audio Output Line 1 Mode'), 'Off');
  assert.equal(panelUpdates(mock, ENABLE, mark).at(-1), 'Hidden');
  assert.equal(panelUpdates(mock, DISABLE, mark).at(-1), 'Hidden');
  assert.deepEqual(alertTitles(mock, mark).filter((title) => !/Welcome|USB Passthrough/.test(title)), [], 'no alert');
  assert.ok(logged(mock, 'warn', 'native HDMI passthrough'), 'warning logged');
  assert.deepEqual(configSets(mock, 'UserInterface Features HideAll').slice(-1), ['False']);
  const mark2 = mock.commands.length;
  click(mock, ENABLE);
  click(mock, DISABLE);
  await quiesce(mock);
  assert.equal(mock.commands.length, mark2, 'the panel buttons do nothing');
});

test('native passthrough turned on while USB mode is off: panels hidden, nothing restored', T, async () => {
  const mock = await boot(storedBoot(false));
  await settle(mock);
  const mark = mock.commands.length;
  const sets = mock.configLog.length;
  mock.emit(PATH, 'True');
  await quiesce(mock);
  assert.equal(panelUpdates(mock, ENABLE, mark).at(-1), 'Hidden');
  assert.equal(panelUpdates(mock, DISABLE, mark).at(-1), 'Hidden');
  assert.equal(mock.configLog.length, sets, 'no configuration changed');
  const mark2 = mock.commands.length;
  click(mock, ENABLE);
  await quiesce(mock);
  assert.equal(mock.commands.length, mark2, 'Enable does nothing');
});

test('native passthrough turned off again: only logged, the macros must be restarted', T, async () => {
  const mock = await boot(storedBoot(false));
  await settle(mock);
  mock.emit(PATH, 'True');
  await quiesce(mock);
  mock.setConfig(PATH, 'False');
  const mark = mock.commands.length;
  const sets = mock.configLog.length;
  mock.emit(PATH, 'False');
  await quiesce(mock);
  assert.equal(mock.commands.length, mark, 'no command');
  assert.equal(mock.configLog.length, sets, 'no configuration change');
  assert.ok(logged(mock, 'log', 'Restart the macros to use USB mode again'), 'logged');
  click(mock, ENABLE);
  await quiesce(mock);
  assert.equal(mock.commands.length, mark, 'still idle until the macros are restarted');
  assert.equal(usbState(mock), false);
});

test('native passthrough turned on while the macro is still starting: it does not become ready afterwards', T, async () => {
  let hold;
  const mock = await boot({ ...storedBoot(false), prepare: (m) => { hold = m.hold('userinterface extensions list'); } });
  await until(() => hold.arrivals >= 1, { message: 'the macro waits for the panel list' });
  mock.setConfig(PATH, 'True');
  mock.emit(PATH, 'True');
  hold.release();
  await quiesce(mock);
  await assertIdle(mock);
  assert.equal(usbState(mock), false);
});

test('a path that cannot be watched (native passthrough) never stops init()', T, async () => {
  const mock = await boot({
    macros: { USB_Mode_Storage: storageWith({ usb: storedUsbRoom55(false) }) },
    prepare: (m) => m.failRegistration('Video Output HDMI Passthrough Allowed')
  });
  await settle(mock);
  assert.ok(mock.logs.some((l) => l.level === 'debug' && JSON.stringify(l.args).includes('cannot be watched')), 'logged at debug level');
  click(mock, 'prjUSB_widget_disabled');
  await until(() => usbState(mock) === true, { message: 'the macro is ready, Enable works' });
});

test('native passthrough turned on while USB mode is recovered after a restart: the room gets its user interface back', T, async () => {
  let hold;
  const mock = await boot({
    ...storedBoot(true), config: usbConfig, status: PRESENTING,
    prepare: (m) => { hold = m.hold('userinterface extensions panel save'); }
  });
  await until(() => hold.arrivals > 0, { message: 'the recovery saves the panels' });
  mock.setConfig(PATH, 'True');
  mock.emit(PATH, 'True');
  await quiesce(mock);
  hold.release();
  await quiesce(mock);
  assert.equal(mock.getConfig('UserInterface Features HideAll'), 'False');
  assert.equal(usbState(mock), false);
  await assertIdle(mock);
});
