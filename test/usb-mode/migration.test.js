import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  boot, cleanup, until, quiesce, settle, click, hasCommand, usbState, usbStore, storageWith, storedUsbRoom55, storedBoot,
  legacyBoot, assertNoUnexpectedLogs, bootEnabled, alertTitles,
  MACRO_NAME, ENABLE, DISABLE, ALERT, ALERT_CLEAR, STORAGE_MACRO, LEGACY_STORAGE
} from './harness.js';
import { parseStoreContent } from '../../scripts/simulator/xapiMock.js';

after(cleanup);

// USB_Mode_Storage is the macro's own storage, Memory_Storage (shared with Join Zoom) is only read once for the migration
const T = { timeout: 30000 };
const savesOf = (mock, name) => mock.commandsOf('macros macro save').filter((c) => c.args?.Name === name);
const JOIN_ZOOM = { 'JoinZoom_Main_4-1-1': { pmi: '123' } };
const warned = (mock, text) => mock.logs.some((l) => l.level === 'warn' && JSON.stringify(l.args, (_k, v) => (v instanceof Error ? v.message : v)).includes(text));

// ---- the migration ----

test('migration: the entry of Memory_Storage is copied to USB_Mode_Storage, Memory_Storage stays byte for byte the same', T, async () => {
  const legacy = storageWith({ legacy: true, usb: storedUsbRoom55(false), others: JOIN_ZOOM, trailer: ';\n// zoom } { ends here\n' });
  const mock = await boot({ macros: { [LEGACY_STORAGE]: legacy } });
  await settle(mock);
  assert.deepEqual(usbStore(mock), storedUsbRoom55(false), 'the entry was copied');
  assert.deepEqual(Object.keys(mock.getStore()), ['./_$Info', MACRO_NAME], 'only the entry of this macro, no data of other macros');
  assert.ok(mock.logs.some((l) => l.level === 'log' && JSON.stringify(l.args).includes('was copied from Memory_Storage')), 'logged');
  assert.ok(!hasCommand(mock, ALERT_CLEAR) && !hasCommand(mock, ALERT), 'no first time setup, no alert');
  assert.equal(mock.macros.get(LEGACY_STORAGE), legacy, 'Memory_Storage unchanged');
  assert.equal(savesOf(mock, LEGACY_STORAGE).length, 0, 'Memory_Storage never saved');
  assertNoUnexpectedLogs(mock);

  // The migrated data is the data in use from now on
  click(mock, ENABLE);
  await until(() => usbState(mock) === true, { message: 'USB mode on' });
  await quiesce(mock);
  click(mock, DISABLE);
  await until(() => usbState(mock) === false, { message: 'USB mode off' });
  await quiesce(mock);
  assert.equal(mock.macros.get(LEGACY_STORAGE), legacy, 'Memory_Storage unchanged after enable and disable');
  assert.equal(savesOf(mock, LEGACY_STORAGE).length, 0, 'Memory_Storage never saved');
});

test('migration: USB mode that was on in Memory_Storage is resumed from the copy', T, async () => {
  const mock = await boot({ ...legacyBoot(true), status: { 'Conference Presentation LocalInstance': [{ Source: '2' }] }, config: {
    'Video Monitors': 'Dual', 'Audio Output Line 1 Mode': 'On', 'Audio Output Line 1 OutputType': 'Microphone', 'Audio Output HDMI 2 Mode': 'Off', 'UserInterface Features HideAll': 'True'
  } });
  await settle(mock);
  assert.equal(usbState(mock), true);
  assert.deepEqual(usbStore(mock), storedUsbRoom55(true));
  assert.ok(!hasCommand(mock, ALERT_CLEAR), 'no first time setup');
});

test('migration: an existing entry in USB_Mode_Storage wins over the one in Memory_Storage', T, async () => {
  const own = storedUsbRoom55(false);
  own.usbMode_Defaults.defaults.saved_Defaults.hzOffset_2 = '5';
  const legacyUsb = storedUsbRoom55(true);
  legacyUsb.usbMode_Defaults.defaults.saved_Defaults.hzOffset_2 = '-7';
  const legacy = storageWith({ legacy: true, usb: legacyUsb });
  const ownContent = storageWith({ usb: own });
  const mock = await boot({ macros: { [STORAGE_MACRO]: ownContent, [LEGACY_STORAGE]: legacy } });
  await settle(mock);
  assert.deepEqual(usbStore(mock), own);
  assert.equal(mock.macros.get(STORAGE_MACRO), ownContent, 'USB_Mode_Storage not rewritten');
  assert.equal(mock.macros.get(LEGACY_STORAGE), legacy, 'Memory_Storage unchanged');
  assert.equal(usbState(mock), false);
  assert.ok(!mock.logs.some((l) => JSON.stringify(l.args).includes('was copied')), 'nothing copied');
});

test('migration: an existing USB_Mode_Storage without an entry gets the entry, its other data stays', T, async () => {
  const mock = await boot({ macros: {
    [STORAGE_MACRO]: storageWith({ others: { Other: { a: 1 } } }),
    [LEGACY_STORAGE]: storageWith({ legacy: true, usb: storedUsbRoom55(false) })
  } });
  await settle(mock);
  assert.deepEqual(usbStore(mock), storedUsbRoom55(false));
  assert.deepEqual(mock.getStore().Other, { a: 1 });
  assert.ok(!hasCommand(mock, ALERT_CLEAR), 'no first time setup');
});

test('migration: a Memory_Storage without an entry of this macro is ignored, the first time setup runs', T, async () => {
  const legacy = storageWith({ legacy: true, others: JOIN_ZOOM });
  const mock = await boot({ macros: { [LEGACY_STORAGE]: legacy } });
  await until(() => hasCommand(mock, ALERT_CLEAR), { message: 'first time setup finished' });
  await quiesce(mock);
  assert.deepEqual(usbStore(mock).usbMode_Status, { state: false, fts: false });
  assert.equal(mock.macros.get(LEGACY_STORAGE), legacy, 'Memory_Storage unchanged');
  assertNoUnexpectedLogs(mock, ['First Time Setup']);
});

test('migration: an unreadable Memory_Storage is skipped with a warning, a fresh first time setup runs', T, async () => {
  for (const legacy of ['var memory = this is not json', 'var memory = ' + JSON.stringify({ [MACRO_NAME]: 'oops' })]) {
    const mock = await boot({ macros: { [LEGACY_STORAGE]: legacy } });
    await until(() => hasCommand(mock, ALERT_CLEAR), { message: 'first time setup finished' });
    await quiesce(mock);
    assert.deepEqual(usbStore(mock).usbMode_Status, { state: false, fts: false }, 'setup result stored');
    assert.equal(mock.macros.get(LEGACY_STORAGE), legacy, 'Memory_Storage unchanged');
    assert.equal(savesOf(mock, LEGACY_STORAGE).length, 0, 'Memory_Storage never saved');
    assert.ok(!alertTitles(mock).includes('Laptop mode not available'), 'no admin alert');
    if (legacy.includes('not json')) {
      assert.ok(warned(mock, 'Memory_Storage cannot be read'), 'warning logged');
    }
  }
});

test('migration: an unreadable Memory_Storage with a USB configuration left on is not set up over, the fail-safe restores', T, async () => {
  const mock = await boot({ macros: { [LEGACY_STORAGE]: 'var memory = broken' }, config: {
    'Video Monitors': 'Dual', 'Audio Output Line 1 Mode': 'On', 'Audio Output Line 1 OutputType': 'Microphone', 'Audio Output HDMI 2 Mode': 'Off', 'UserInterface Features HideAll': 'True'
  } });
  await until(() => alertTitles(mock).length === 1, { message: 'admin alert' });
  await quiesce(mock);
  assert.equal(mock.getConfig('UserInterface Features HideAll'), 'False', 'the room UI is back');
  assert.equal(usbStore(mock).usbMode_Defaults, undefined, 'USB values never saved as defaults');
  assert.equal(mock.macros.get(LEGACY_STORAGE), 'var memory = broken');
});

// ---- Memory_Storage is never created or written ----

test('Memory_Storage is never created or saved: first time setup, enable and disable', T, async () => {
  const mock = await boot();
  await until(() => hasCommand(mock, ALERT_CLEAR), { message: 'first time setup finished' });
  await quiesce(mock);
  assert.ok(mock.macros.has(STORAGE_MACRO), 'USB_Mode_Storage exists');
  assert.equal(mock.macros.has(LEGACY_STORAGE), false, 'Memory_Storage not created by the setup');
  click(mock, ENABLE);
  await until(() => usbState(mock) === true, { message: 'USB mode on' });
  await quiesce(mock);
  click(mock, DISABLE);
  await until(() => usbState(mock) === false, { message: 'USB mode off' });
  await quiesce(mock);
  assert.equal(mock.macros.has(LEGACY_STORAGE), false, 'Memory_Storage not created');
  assert.equal(savesOf(mock, LEGACY_STORAGE).length, 0, 'Memory_Storage never saved');
  assert.ok(savesOf(mock, STORAGE_MACRO).length > 0, 'USB_Mode_Storage saved');
});

test('Memory_Storage is never created or saved: a stored state, enable and disable', T, async () => {
  const mock = await bootEnabled();
  click(mock, DISABLE);
  await until(() => usbState(mock) === false, { message: 'USB mode off' });
  await quiesce(mock);
  assert.equal(mock.macros.has(LEGACY_STORAGE), false, 'Memory_Storage not created');
  assert.equal(savesOf(mock, LEGACY_STORAGE).length, 0, 'Memory_Storage never saved');
});

test('USB_Mode_Storage is created from its own template with the short note', T, async () => {
  const mock = await boot({ macros: { [STORAGE_MACRO]: undefined } });
  await until(() => hasCommand(mock, ALERT_CLEAR), { message: 'first time setup finished' });
  await quiesce(mock);
  const first = savesOf(mock, STORAGE_MACRO)[0];
  assert.equal(first.body, 'var memory = {\n\t"./_$Info": "Storage of the USB Mode macro, do not edit"\n}');
  assert.equal(savesOf(mock, LEGACY_STORAGE).length, 0);
});

test('migration: a missing USB_Mode_Storage is created, then the legacy entry is copied into it', T, async () => {
  const mock = await boot({ macros: { [STORAGE_MACRO]: undefined, [LEGACY_STORAGE]: storageWith({ legacy: true, usb: storedUsbRoom55(false) }) } });
  await settle(mock);
  assert.deepEqual(usbStore(mock), storedUsbRoom55(false));
  assert.ok(!hasCommand(mock, ALERT_CLEAR), 'no first time setup');
  assert.equal(savesOf(mock, LEGACY_STORAGE).length, 0);
});

test('migration: the stored state boots like before when only USB_Mode_Storage has it (no Memory_Storage at all)', T, async () => {
  const mock = await boot(storedBoot(false));
  await settle(mock);
  assert.equal(mock.macros.has(LEGACY_STORAGE), false);
  assert.ok(!hasCommand(mock, ALERT_CLEAR));
  assertNoUnexpectedLogs(mock);
});

test('leaves the Join Zoom data in Memory_Storage untouched (trailing semicolon format)', T, async () => {
  const joinZoom = { pmi: '123' };
  const legacy = storageWith({ legacy: true, others: { 'JoinZoom_Main_4-1-1': joinZoom }, trailer: ';\n' });
  const mock = await boot({ macros: { ...storedBoot(false).macros, Memory_Storage: legacy } });
  await settle(mock);
  assert.ok(!hasCommand(mock, 'macros runtime restart'), 'no first-time setup');

  click(mock, 'prjUSB_widget_disabled');
  await until(() => usbState(mock) === true, { message: 'stored state true' });
  await quiesce(mock);
  assert.equal(mock.macros.get('Memory_Storage'), legacy, 'Memory_Storage unchanged');
  assert.deepEqual(parseStoreContent(mock.macros.get('Memory_Storage'))['JoinZoom_Main_4-1-1'], joinZoom);
  assert.ok(!mock.commandsOf('macros macro save').some((c) => c.args?.Name === 'Memory_Storage'), 'Memory_Storage never saved');
  assert.equal(usbStore(mock).usbMode_Status.state, true, 'the USB data is in USB_Mode_Storage');
  assertNoUnexpectedLogs(mock);
});
