import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  boot, cleanup, until, quiesce, settle, click, hasCommand, usbState, usbStore, storageWith, storedUsbRoom55, timers,
  assertNoUnexpectedLogs, storedBoot, alertTitles, assertGaveUp, usbConfig, bootEnabled,
  USB_STORAGE_TEMPLATE, MACRO_NAME, ENABLE, DISABLE, ALERT_CLEAR, UNAVAILABLE
} from './harness.js';
import { parseStoreContent } from '../../scripts/simulator/xapiMock.js';

after(cleanup);

const T = { timeout: 30000 };
const contentReads = (mock, mark = 0) => mock.commands.slice(mark)
  .filter((c) => c.key === 'macros macro get' && c.args?.Content === 'True' && c.args?.Name === 'USB_Mode_Storage');
const storageSaves = (mock, mark = 0) => mock.commands.slice(mark)
  .filter((c) => c.key === 'macros macro save' && c.args?.Name === 'USB_Mode_Storage');
const onlyContentReads = (args) => args?.Content === 'True';

test('the harness parses a store followed by a comment containing a closing brace', () => {
  const content = `var memory = {"a":{"b":1}};\n// the end } of {the file\nfunction f() { return 1; }`;
  assert.deepEqual(parseStoreContent(content), { a: { b: 1 } });
});

// ---- parsing ----

test('USB_Mode_Storage that is not JSON: read retried 3 times, fail-safe, storage never rewritten', T, async () => {
  const garbage = 'var memory = this is not json';
  const mock = await boot({ macros: { USB_Mode_Storage: garbage } });
  await until(() => alertTitles(mock).length === 1, { message: 'admin alert' });
  assert.equal(contentReads(mock).length, 4, 'one read of the migration check, then three reads');
  assert.equal(timers.count(2000), 2, 'two waits of 2 s between the reads');
  await assertGaveUp(mock);
  assert.equal(mock.macros.get('USB_Mode_Storage'), garbage, 'content untouched');
  assert.equal(storageSaves(mock).length, 0, 'no Save of USB_Mode_Storage');
  assert.equal(mock.configLog.length, 0, 'the room configuration was not changed');
});

test('USB_Mode_Storage larger than 512 KB is a storage error', T, async () => {
  const mock = await boot({ macros: { USB_Mode_Storage: `${USB_STORAGE_TEMPLATE}\n// ${'x'.repeat(520 * 1024)}` } });
  await until(() => alertTitles(mock).length === 1, { message: 'admin alert' });
  await assertGaveUp(mock);
  assert.equal(storageSaves(mock).length, 0);
});

test('a trailing comment or code containing a closing brace does not break USB_Mode_Storage', T, async () => {
  const others = { 'JoinZoom_Main_4-1-1': { pmi: '123' } };
  const mock = await boot(storedBoot(false, { others, trailer: ';\n// zoom } { ends here\nfunction f() { return {}; }\n' }));
  await settle(mock);
  assertNoUnexpectedLogs(mock);
  assert.ok(!hasCommand(mock, ALERT_CLEAR), 'no first time setup');

  click(mock, ENABLE);
  await until(() => usbState(mock) === true, { message: 'USB mode on' });
  await quiesce(mock);
  assert.deepEqual(parseStoreContent(mock.macros.get('USB_Mode_Storage'))['JoinZoom_Main_4-1-1'], others['JoinZoom_Main_4-1-1']);
});

test('an own entry that is not an object ends in the fail-safe, never in a first time setup over it', T, async () => {
  for (const entry of ['oops', 42, [], null]) {
    const store = parseStoreContent(USB_STORAGE_TEMPLATE);
    store[MACRO_NAME] = entry;
    const content = `var memory = ${JSON.stringify(store)}`;
    const mock = await boot({ macros: { USB_Mode_Storage: content } });
    await until(() => alertTitles(mock).length === 1, { message: `admin alert for ${JSON.stringify(entry)}` });
    assert.equal(contentReads(mock).length, 4, 'one read of the migration check, then three reads');
    await assertGaveUp(mock);
    assert.equal(mock.macros.get('USB_Mode_Storage'), content, 'content untouched');
  }
});

test('an own entry that becomes a non-object after the start: Enable shows the storage alert and overwrites nothing', T, async () => {
  const mock = await boot(storedBoot(false));
  await settle(mock);
  const store = parseStoreContent(mock.macros.get('USB_Mode_Storage'));
  store[MACRO_NAME] = 'garbage';
  store.Other = { a: 1 };
  const content = `var memory = ${JSON.stringify(store)}`;
  mock.macros.set('USB_Mode_Storage', content);
  const commandMark = mock.commands.length;
  const configMark = mock.configLog.length;

  click(mock, ENABLE);
  await until(() => alertTitles(mock, commandMark).length === 1, { message: 'storage alert' });
  await quiesce(mock);
  assert.deepEqual(alertTitles(mock, commandMark), [UNAVAILABLE]);
  assert.equal(mock.macros.get('USB_Mode_Storage'), content, 'content untouched');
  assert.equal(mock.configLog.length, configMark, 'the room was not changed');
  assert.ok(!hasCommand(mock, 'presentation start'), 'USB mode was not started');
});

// ---- NOT_FOUND and STORAGE_ERROR ----

test('NOT_FOUND starts the first time setup at once, without a retry', T, async () => {
  for (const others of [{ Other: { a: 1 } }, {}]) {
    const mock = await boot({ macros: { USB_Mode_Storage: storageWith({ usb: { unrelated: 1 }, others }) } });
    await until(() => hasCommand(mock, ALERT_CLEAR), { message: 'first time setup finished' });
    await quiesce(mock);
    assert.deepEqual(usbStore(mock).usbMode_Status, { state: false, fts: false }, 'setup result stored');
    assert.equal(usbStore(mock).unrelated, 1, 'other keys of the entry kept');
    assert.equal(timers.count(2000), 0, 'no wait between reads');
    assert.ok(!alertTitles(mock).includes(UNAVAILABLE), 'no admin alert');
  }
});

test('a missing entry is NOT_FOUND as well', T, async () => {
  const mock = await boot({ macros: { USB_Mode_Storage: storageWith({ others: { Other: { a: 1 } } }) } });
  await until(() => hasCommand(mock, ALERT_CLEAR), { message: 'first time setup finished' });
  await quiesce(mock);
  assert.deepEqual(mock.getStore().Other, { a: 1 });
  assert.deepEqual(usbStore(mock).usbMode_Status, { state: false, fts: false });
});

test('STORAGE_ERROR (USB_Mode_Storage cannot be read) is retried 3 times, then fail-safe, no first time setup', T, async () => {
  const mock = await boot({
    ...storedBoot(false),
    prepare: (mock) => mock.failCommand('macros macro get', new Error('device busy'), { match: onlyContentReads })
  });
  await until(() => alertTitles(mock).length === 1, { message: 'admin alert' });
  assert.equal(contentReads(mock).length, 4, 'one read of the migration check, then three reads');
  assert.equal(timers.count(2000), 2, 'two waits of 2 s between the reads');
  await assertGaveUp(mock);
  assert.equal(storageSaves(mock).length, 0, 'no Save of USB_Mode_Storage');
  assert.ok(!mock.commandsOf('userinterface message alert display').some((c) => /Setting up/.test(c.args?.Title)), 'no setup alert');
});

test('a read that fails twice and then works does not trigger the fail-safe', T, async () => {
  const mock = await boot({
    ...storedBoot(false),
    prepare: (mock) => mock.failCommand('macros macro get', new Error('device busy'), { times: 3, match: onlyContentReads })
  });
  await settle(mock);
  assert.equal(timers.count(2000), 2, 'two waits of 2 s');
  assert.equal(alertTitles(mock).length, 0, 'no alert');
  click(mock, ENABLE);
  await until(() => usbState(mock) === true, { message: 'macro is ready, Enable works' });
});

// ---- writing ----

test('a write that another macro overwrites is read back, detected and repeated', T, async () => {
  const mock = await bootStoredWithOthers();
  const before = mock.macros.get('USB_Mode_Storage');
  // Right after the first save of this macro, another macro saves its own copy that does not contain the change
  mock.after('macros macro save', (m, args) => {
    if (args.Name === 'USB_Mode_Storage') m.macros.set('USB_Mode_Storage', before);
  });
  const mark = mock.commands.length;
  click(mock, ENABLE);
  await until(() => usbState(mock) === true, { message: 'USB mode on' });
  await quiesce(mock);
  assert.equal(storageSaves(mock, mark).length, 3, 'defaults saved twice, status once');
  const usb = usbStore(mock);
  assert.ok(usb.usbMode_Defaults.defaults.saved_Defaults, 'defaults stored');
  assert.deepEqual(usb.usbMode_Status, { state: true, fts: false });
  assert.deepEqual(mock.getStore().Other, { a: 1 }, 'other entries kept');
  assert.equal(alertTitles(mock, mark).length, 0, 'no alert');
});

test('a write that is lost three times is a storage error: nothing changes, the macro stays ready', T, async () => {
  const mock = await bootStoredWithOthers();
  const before = mock.macros.get('USB_Mode_Storage');
  mock.after('macros macro save', (m, args) => {
    if (args.Name === 'USB_Mode_Storage') m.macros.set('USB_Mode_Storage', before);
  }, { times: 3 });
  const mark = mock.commands.length;
  click(mock, ENABLE);
  await until(() => alertTitles(mock, mark).length === 1, { message: 'admin alert' });
  await quiesce(mock);
  assert.deepEqual(alertTitles(mock, mark), [UNAVAILABLE]);
  assert.equal(storageSaves(mock, mark).length, 3, 'three attempts');
  assert.equal(usbState(mock), false, 'USB mode stays off');
  assert.equal(mock.getConfig('Video Monitors'), 'Single', 'room configuration untouched');
  assert.equal(mock.getConfig('UserInterface Features HideAll'), 'False');

  // Pressing Enable again works once the storage does
  click(mock, ENABLE);
  await until(() => usbState(mock) === true, { message: 'USB mode on the second time' });
});

async function bootStoredWithOthers() {
  const mock = await boot(storedBoot(false, { others: { Other: { a: 1 } } }));
  await settle(mock);
  return mock;
}

test('USB_Mode_Storage that becomes unreadable is not overwritten when Enable is pressed', T, async () => {
  const mock = await boot(storedBoot(false));
  await settle(mock);
  const garbage = 'var memory = {"broken": ';
  mock.macros.set('USB_Mode_Storage', garbage);
  const mark = mock.commands.length;
  click(mock, ENABLE);
  await until(() => alertTitles(mock, mark).length === 1, { message: 'admin alert' });
  await quiesce(mock);
  assert.equal(mock.macros.get('USB_Mode_Storage'), garbage, 'content untouched');
  assert.equal(storageSaves(mock, mark).length, 0);
  assert.equal(mock.getConfig('Video Monitors'), 'Single');
});

// ---- creating USB_Mode_Storage ----

test('USB_Mode_Storage is not created when the listing of macros fails', T, async () => {
  const mock = await boot({
    macros: { USB_Mode_Storage: undefined },
    prepare: (mock) => mock.failCommand('macros macro get', new Error('busy'), { match: (args) => args?.Name === undefined })
  });
  await until(() => alertTitles(mock).length === 1, { message: 'admin alert' });
  await quiesce(mock);
  assert.equal(storageSaves(mock).length, 0, 'nothing created');
  assert.equal(mock.macros.has('USB_Mode_Storage'), false);
});

test('USB_Mode_Storage is not created when the listing lags behind but a Get by name finds it', T, async () => {
  const mock = await boot({
    ...storedBoot(false, { others: { Other: { a: 1 } } }),
    prepare: (m) => m.hiddenFromListing.add('USB_Mode_Storage')
  });
  await settle(mock);
  assert.equal(storageSaves(mock).length, 0, 'not created');
  assert.deepEqual(mock.getStore().Other, { a: 1 });
  assert.equal(timers.count(1000), 0, 'no second check needed');
});

test('USB_Mode_Storage that shows up between the two checks is not overwritten', T, async () => {
  const mock = await boot({ macros: { USB_Mode_Storage: undefined }, holdTimers: 1000 });
  await until(() => timers.waiting() === 1, { message: 'waiting for the second check' });
  assert.equal(storageSaves(mock).length, 0, 'not created after the first check');
  // Another macro creates it right now
  mock.macros.set('USB_Mode_Storage', storageWith({ others: { Other: { a: 1 } } }));
  timers.release();
  await until(() => hasCommand(mock, ALERT_CLEAR), { message: 'first time setup finished' });
  await quiesce(mock);
  assert.deepEqual(mock.getStore().Other, { a: 1 }, 'the existing data is kept');
  assert.ok(!storageSaves(mock).some((c) => !c.body.includes('usbMode_Status')), 'no template saved over it');
});

test('a missing USB_Mode_Storage is checked twice, 1 s apart, before it is created', T, async () => {
  const mock = await boot({ macros: { USB_Mode_Storage: undefined }, holdTimers: 1000 });
  await until(() => timers.waiting() === 1, { message: 'waiting for the second check' });
  const listings = () => mock.commands.filter((c) => c.key === 'macros macro get' && c.args?.Name === undefined).length;
  assert.equal(listings(), 1);
  timers.release();
  await until(() => hasCommand(mock, ALERT_CLEAR), { message: 'first time setup finished' });
  // The migration lists the macros once more to look for the legacy Memory_Storage
  assert.ok(listings() >= 2);
  assert.ok(timers.count(1000) >= 1);
  assert.ok(storageSaves(mock).some((c) => c.body.includes(USB_STORAGE_TEMPLATE)), 'created from the template');
});

// ---- the macro name is the key in USB_Mode_Storage ----

const bootNamed = (name, edit) => boot({ ...storedBoot(false), name, edit });

for (const name of ['__proto__', 'constructor', 'prototype', 'my macro', 'a%b', 'ä-name', 'x'.repeat(65), 'a+b']) {
  test(`macro name "${name.length > 20 ? `${name.slice(0, 8)}... (${name.length} characters)` : name}" falls back to USB_Mode_Version_2`, T, async () => {
    const mock = await bootNamed(name);
    await settle(mock);
    click(mock, ENABLE);
    await until(() => usbState(mock) === true, { message: 'state stored under USB_Mode_Version_2' });
    assert.deepEqual(Object.keys(mock.getStore()).filter((key) => key !== './_$Info'), [MACRO_NAME]);
  });
}

test('a malformed escape in the macro URL falls back to USB_Mode_Version_2', T, async () => {
  const mock = await bootNamed('USB_Mode_Version_2', (src) => {
    assert.ok(src.includes('import.meta.url'));
    return src.replaceAll('import.meta.url', JSON.stringify('file:///macros/%E0%A4%A.js'));
  });
  await settle(mock);
  click(mock, ENABLE);
  await until(() => usbState(mock) === true, { message: 'USB mode on' });
});

test('a plain macro name is used as the key', T, async () => {
  const name = 'My_USB-Mode.2';
  const mock = await boot({ macros: { USB_Mode_Storage: storageWith({ usb: storedUsbRoom55(false), name }) }, name });
  await settle(mock);
  assert.ok(!hasCommand(mock, ALERT_CLEAR), 'the stored state of that name was found, no first time setup');
  click(mock, ENABLE);
  await until(() => usbStore(mock, name).usbMode_Status?.state === true, { message: `state stored under ${name}` });
  assert.ok(usbStore(mock, name).usbMode_Defaults.defaults.saved_Defaults, 'defaults stored under that name');
  assert.ok(!(MACRO_NAME in mock.getStore()), 'no entry under the default name');
});

// ---- timeouts: a deadline is a chain of 500 ms ticks, 15 s for a storage call = 30 ticks ----

test('a USB_Mode_Storage call that never answers times out after 30 ticks of 500 ms and is a storage error', T, async () => {
  const mock = await boot(storedBoot(false));
  await settle(mock);
  const hold = mock.hold('macros macro get');
  const mark = timers.mark();
  const commandMark = mock.commands.length;
  click(mock, ENABLE);
  await until(() => alertTitles(mock, commandMark).length === 1, { message: 'admin alert' });
  await quiesce(mock);
  // The check of the stored status waits for 30 ticks; its storage error aborts the enable (the queue's own deadline ticks as well)
  assert.ok(timers.count(500, mark) >= 30, `${timers.count(500, mark)} ticks of 500 ms requested`);
  assert.equal(hold.arrivals, 1);
  assert.deepEqual(alertTitles(mock, commandMark), [UNAVAILABLE]);
  assert.equal(usbState(mock), false, 'USB mode stays off');
  hold.release();
});

// ---- a Get by name of a missing macro that resolves with an empty list ----

for (const [label, emptyList] of [['rejects', false], ['resolves with an empty list', true]]) {
  test(`USB_Mode_Storage is created on the first start when a Get by name of a missing macro ${label}`, T, async () => {
    const mock = await boot({ macros: { USB_Mode_Storage: undefined }, prepare: (m) => { m.emptyGetOfMissingMacro = emptyList; } });
    await until(() => hasCommand(mock, ALERT_CLEAR), { message: 'first time setup finished' });
    await quiesce(mock);
    assert.equal(storageSaves(mock).filter((c) => c.body === USB_STORAGE_TEMPLATE).length, 1, 'template created once');
    assert.deepEqual(usbStore(mock).usbMode_Status, { state: false, fts: false }, 'first time setup ran');
    assert.ok(!alertTitles(mock).includes(UNAVAILABLE), 'no admin alert');
  });
}

test('a Get by name that resolves with an empty list is not "found" for the legacy Memory_Storage either', T, async () => {
  const mock = await boot({ macros: { USB_Mode_Storage: undefined }, prepare: (m) => { m.emptyGetOfMissingMacro = true; } });
  await until(() => hasCommand(mock, ALERT_CLEAR), { message: 'first time setup finished' });
  await quiesce(mock);
  assert.equal(contentReads(mock).filter((c) => c.args.Name === 'Memory_Storage').length, 0, 'Memory_Storage is not read');
  assertNoUnexpectedLogs(mock, ['First Time Setup']);
});

test('USB_Mode_Storage that disappears and answers with an empty list is a clear storage error', T, async () => {
  const mock = await boot(storedBoot(false));
  await settle(mock);
  mock.emptyGetOfMissingMacro = true;
  mock.macros.delete('USB_Mode_Storage');
  const commandMark = mock.commands.length;
  click(mock, ENABLE);
  await until(() => alertTitles(mock, commandMark).length === 1, { message: 'admin alert' });
  await quiesce(mock);
  assert.deepEqual(alertTitles(mock, commandMark), [UNAVAILABLE]);
  assert.ok(mock.logs.some((l) => l.level === 'error' && JSON.stringify(l.args, (_key, value) => (value instanceof Error ? value.message : value)).includes('USB_Mode_Storage could not be read: the macro does not exist')), 'clear message');
  assert.equal(storageSaves(mock, commandMark).length, 0, 'nothing written');
});

// ---- a storage error never looks like "no stored defaults" ----

const storedDefaultsWith = (defaults, status = { state: false, fts: false }) => ({
  macros: { USB_Mode_Storage: storageWith({ usb: { usbMode_Status: status, usbMode_Defaults: defaults } }) }
});
const failNextContentRead = (mock) => mock.failCommand('macros macro get', new Error('device busy'), { times: 1, match: onlyContentReads });

async function assertEnableAborted(mock, mark = { commands: 0, config: 0 }) {
  await until(() => alertTitles(mock, mark.commands).length === 1, { message: 'storage alert' });
  await quiesce(mock);
  assert.deepEqual(alertTitles(mock, mark.commands), [UNAVAILABLE]);
  assert.equal(mock.configLog.length, mark.config, 'the room was not changed');
  assert.equal(usbState(mock), false, 'USB mode stays off');
  assert.ok(!hasCommand(mock, 'presentation start'), 'USB mode was not started');
}

test('Enable while the stored defaults cannot be read (room looks like USB mode): storage alert, the defaults are not overwritten', T, async () => {
  const mock = await boot({ ...storedBoot(false), config: usbConfig });
  await settle(mock);
  const defaults = usbStore(mock).usbMode_Defaults;
  const mark = { commands: mock.commands.length, config: mock.configLog.length };
  failNextContentRead(mock);
  click(mock, ENABLE);
  await assertEnableAborted(mock, mark);
  assert.deepEqual(usbStore(mock).usbMode_Defaults, defaults, 'defaults untouched');
  assert.equal(storageSaves(mock, mark.commands).length, 0, 'nothing written');

  click(mock, ENABLE);
  await until(() => usbState(mock) === true, { message: 'Enable works again once the storage is readable' });
  assert.deepEqual(usbStore(mock).usbMode_Defaults, defaults, 'the stored originals are kept');
});

test('Enable while the stored status cannot be read: storage alert, nothing changed', T, async () => {
  const mock = await boot(storedBoot(false));
  await settle(mock);
  const mark = { commands: mock.commands.length, config: mock.configLog.length };
  failNextContentRead(mock);
  click(mock, ENABLE);
  await assertEnableAborted(mock, mark);
  assert.equal(storageSaves(mock, mark.commands).length, 0, 'nothing written');
});

test('Enable with a status entry that is gone (NOT_FOUND) is not a storage error', T, async () => {
  const mock = await boot(storedBoot(false));
  await settle(mock);
  const store = mock.getStore();
  delete store[MACRO_NAME].usbMode_Status;
  mock.macros.set('USB_Mode_Storage', `var memory = ${JSON.stringify(store)}`);
  click(mock, ENABLE);
  await until(() => usbState(mock) === true, { message: 'USB mode on' });
  assert.ok(!alertTitles(mock).includes(UNAVAILABLE), 'no alert');
});

for (const [label, defaults] of [['not an object', 'oops'], ['an array', []], ['saved_Defaults not an object', { defaults: { saved_Defaults: 'oops' } }]]) {
  test(`Enable after an incomplete restore with stored defaults that are ${label}: storage alert, nothing overwritten`, T, async () => {
    const mock = await boot(storedDefaultsWith(defaults, { state: false, fts: false, restoreIncomplete: true }));
    await settle(mock);
    const mark = { commands: mock.commands.length, config: mock.configLog.length };
    click(mock, ENABLE);
    await assertEnableAborted(mock, mark);
    assert.deepEqual(usbStore(mock).usbMode_Defaults, defaults, 'defaults untouched');
  });
}

test('Enable after an incomplete restore with an entry without saved_Defaults: no stored defaults, safe values are saved', T, async () => {
  const mock = await boot({
    ...storedDefaultsWith({ info: {} }, { state: false, fts: false, restoreIncomplete: true }),
    config: { 'UserInterface Features HideAll': 'True', 'Audio Output Line 1 Mode': 'On' }
  });
  await settle(mock);
  click(mock, ENABLE);
  await until(() => usbState(mock) === true, { message: 'USB mode on' });
  assert.equal(usbStore(mock).usbMode_Defaults.defaults.saved_Defaults.userInterface_HideAll, 'False');
  assert.ok(!alertTitles(mock).includes(UNAVAILABLE), 'no alert');
});

test('Disable while the stored defaults cannot be read: the copy of the session is used, the restore is complete', T, async () => {
  const mock = await bootEnabled();
  mock.failCommand('macros macro get', new Error('device busy'), { times: 1, match: onlyContentReads });
  click(mock, DISABLE);
  await until(() => usbState(mock) === false, { message: 'USB mode off' });
  await quiesce(mock);
  assert.equal(mock.getConfig('Video Monitors'), 'Single');
  assert.equal(mock.getConfig('Audio Output Line 1 Mode'), 'Off');
  assert.equal(mock.getConfig('Audio Output HDMI 2 Mode'), 'On');
  assert.deepEqual(usbStore(mock).usbMode_Status, { state: false, fts: false });
  assert.ok(mock.logs.some((l) => l.level === 'error' && JSON.stringify(l.args).includes('The saved defaults cannot be read')), 'logged');
});

test('Disable after a restart while the stored defaults are not an object: safe values, USB mode ends', T, async () => {
  const mock = await boot({
    ...storedDefaultsWith('oops', { state: true, fts: false }),
    config: usbConfig,
    status: { 'Conference Presentation LocalInstance': [{ Source: '2' }] }
  });
  await settle(mock);
  assert.equal(usbState(mock), true, 'USB mode resumed');
  assert.ok(mock.logs.some((l) => l.level === 'error' && JSON.stringify(l.args).includes('resumeUsbMode()')), 'the read error is logged by the resume');
  click(mock, DISABLE);
  await until(() => usbState(mock) === false, { message: 'USB mode off' });
  await quiesce(mock);
  assert.equal(mock.getConfig('UserInterface Features HideAll'), 'False');
  assert.equal(mock.getConfig('Audio Output Line 1 Mode'), 'Off');
});

test('a missing USB_Mode_Storage is created from the template without a runtime restart', T, async () => {
  const mock = await boot({ macros: { USB_Mode_Storage: undefined } });
  await until(() => hasCommand(mock, 'userinterface message alert clear'), { message: 'first time setup finished' });
  await quiesce(mock);
  const saves = mock.commandsOf('macros macro save').filter((c) => c.args?.Name === 'USB_Mode_Storage');
  assert.ok(saves.length > 0, 'USB_Mode_Storage saved');
  assert.match(saves[0].body, /^var memory = \{/);
  assert.equal(
    saves.filter((c) => c.body === USB_STORAGE_TEMPLATE && !c.body.includes('usbMode_Status')).length,
    1,
    'template created once'
  );
  assert.ok(!hasCommand(mock, 'macros runtime restart'), 'no runtime restart');
  assert.deepEqual(usbStore(mock).usbMode_Status, { state: false, fts: false }, 'first time setup ran');

  click(mock, 'prjUSB_widget_disabled');
  await until(() => usbState(mock) === true, { message: 'macro is ready, Enable works' });
});

test('an existing USB_Mode_Storage is never rewritten on start', T, async () => {
  const mock = await boot({ macros: { USB_Mode_Storage: storageWith({ usb: storedUsbRoom55(false), others: { Other: { a: 1 } } }) } });
  await settle(mock);
  assert.ok(!mock.commandsOf('macros macro save').some((c) => c.args?.Name === 'USB_Mode_Storage'), 'no storage write');
  assert.ok(!hasCommand(mock, 'macros runtime restart'), 'no restart');
});
