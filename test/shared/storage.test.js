import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
// Importing the simulator loader registers the hook that resolves 'xapi' to the mock;
// the shared module is imported dynamically afterwards, so the hook is already active when it is resolved
import '../../scripts/simulator/loader.js';
import { createMock } from '../../scripts/simulator/xapiMock.js';

const { RESERVED_NAMES, storageError, parseStore, createStorage } = await import('../../macros/shared/storage.js');

const STORAGE = 'Test_Storage';
const LEGACY = 'Memory_Storage';
const TEMPLATE = 'var memory = {\n    "./_$Info": "Storage of the test macro"\n}';

const realSetTimeout = globalThis.setTimeout;
const realLog = { debug: console.debug, log: console.log, warn: console.warn };
let mock;

// The storage code waits 500 and 1000 ms after creating a missing storage macro; those waits run at 1 ms here.
// Nothing else waits on a timer in these tests, so the 500 ms ticks of withTimeout are never reached
beforeEach(() => {
  mock = createMock();
  globalThis.__xapi = mock;
  globalThis.setTimeout = (fn, ms, ...args) => realSetTimeout(fn, ms >= 500 ? 1 : ms, ...args);
  console.debug = () => { };
  console.log = () => { };
  console.warn = () => { };
});

afterEach(() => {
  globalThis.setTimeout = realSetTimeout;
  Object.assign(console, realLog);
});

const make = (extra = {}) => createStorage({ storageMacro: STORAGE, template: TEMPLATE, localScript: 'Test_Macro', ...extra });
const storeText = (obj) => `var memory = ${JSON.stringify(obj, null, 4)}`;

test('parseStore accepts the content with and without a trailing semicolon', () => {
  assert.deepEqual(parseStore('var memory = {"a": {"b": 1}}', 'S'), { a: { b: 1 } });
  assert.deepEqual(parseStore('var memory = {"a": {"b": 1}};', 'S'), { a: { b: 1 } });
  assert.deepEqual(parseStore('var memory = {"a": {"b": 1}};\n', 'S'), { a: { b: 1 } });
});

test('parseStore skips a trailing comment or code containing }', () => {
  assert.deepEqual(parseStore('var memory = {"a": 1}; // end }', 'S'), { a: 1 });
  assert.deepEqual(parseStore('var memory = {"a": 1};\n/* {x} */\nfunction f() { return 1; }', 'S'), { a: 1 });
});

test('parseStore rejects garbage with the code STORAGE_ERROR', () => {
  for (const content of ['', 'nothing here', 'var memory = {', 'var memory = {not json}', 'var memory = [1, 2]', '}{', '{ "a": 1']) {
    assert.throws(() => parseStore(content, 'S'), (e) => {
      assert.equal(e.code, 'STORAGE_ERROR');
      assert.match(e.message, /^S /);
      return true;
    }, content);
  }
});

test('parseStore rejects content that is too large', () => {
  const big = `var memory = {"a": "${'x'.repeat(512 * 1024)}"}`;
  assert.throws(() => parseStore(big, 'S'), (e) => e.code === 'STORAGE_ERROR' && /larger than/.test(e.message));
});

test('storageError sets the code, STORAGE_ERROR by default', () => {
  const plain = storageError('x');
  assert.ok(plain instanceof Error);
  assert.equal(plain.code, 'STORAGE_ERROR');
  assert.equal(plain.message, 'x');
  assert.equal(storageError('y', 'NOT_FOUND').code, 'NOT_FOUND');
});

test('createStorage rejects a reserved localScript', () => {
  for (const name of RESERVED_NAMES) {
    assert.throws(() => make({ localScript: name }), /cannot be used as a storage key/);
  }
});

test('createStorage exposes localScript, and parseStore names the storage in its error', () => {
  const mem = make();
  assert.equal(mem.localScript, 'Test_Macro');
  assert.equal(mem.parseStore, undefined);
  assert.deepEqual(parseStore('var memory = {"a": 1}', STORAGE), { a: 1 });
  assert.throws(() => parseStore('bad', STORAGE), /^Error: Test_Storage parse error/);
});

test('memoryInit creates the storage macro from the template when it is missing', async () => {
  const mem = make();
  await mem.memoryInit();
  assert.equal(mock.macros.get(STORAGE), TEMPLATE);
  assert.equal(mock.commandsOf('macros macro save').length, 1);
});

test('memoryInit never overwrites an existing storage macro', async () => {
  const existing = storeText({ Test_Macro: { a: 1 } });
  mock.macros.set(STORAGE, existing);
  const mem = make();
  await mem.memoryInit();
  await mem.memoryInit();
  assert.equal(mock.macros.get(STORAGE), existing);
  assert.equal(mock.commandsOf('macros macro save').length, 0);
});

test('memoryInit creates the storage once, also when called twice', async () => {
  const mem = make();
  await mem.memoryInit();
  await mem.memoryInit();
  assert.equal(mock.commandsOf('macros macro save').length, 1);
});

test('memoryInit does not create the storage when the listing fails', async () => {
  mock.failCommand('macros macro get');
  await make().memoryInit();
  assert.equal(mock.macros.has(STORAGE), false);
  assert.equal(mock.commandsOf('macros macro save').length, 0);
});

test('memoryInit treats a listing that lags behind but a Get by name that finds the macro as existing', async () => {
  mock.macros.set(STORAGE, storeText({ Test_Macro: { a: 1 } }));
  mock.hiddenFromListing.add(STORAGE);
  await make().memoryInit();
  assert.equal(mock.commandsOf('macros macro save').length, 0);
});

test('write then read round trip', async () => {
  const mem = make();
  await mem.memoryInit();
  assert.deepEqual(await mem.write('state', { on: true, list: [1, 2] }), { on: true, list: [1, 2] });
  assert.deepEqual(await mem.read('state'), { on: true, list: [1, 2] });
  await mem.write('other', 'x');
  assert.equal(await mem.read('state').then((v) => v.on), true);
  assert.equal(await mem.read('other'), 'x');
  assert.deepEqual(Object.keys(mock.getStore(STORAGE).Test_Macro), ['state', 'other']);
});

test('write keeps the entries of other macros and the info key', async () => {
  mock.macros.set(STORAGE, storeText({ './_$Info': 'info', Foreign: { keep: 1 } }));
  const mem = make();
  await mem.write('a', 1);
  assert.deepEqual(mock.getStore(STORAGE), { './_$Info': 'info', Foreign: { keep: 1 }, Test_Macro: { a: 1 } });
});

test('read of a missing key rejects with NOT_FOUND', async () => {
  const mem = make();
  await mem.memoryInit();
  await assert.rejects(mem.read('nope'), (e) => e.code === 'NOT_FOUND');
  await mem.write('a', 1);
  await assert.rejects(mem.read('nope'), (e) => e.code === 'NOT_FOUND');
  // hasOwn: a key of the prototype is not found
  await assert.rejects(mem.read('toString'), (e) => e.code === 'NOT_FOUND');
});

test('read of a missing storage macro rejects with STORAGE_ERROR, not NOT_FOUND', async () => {
  await assert.rejects(make().read('a'), (e) => e.code === 'STORAGE_ERROR' && /could not be read/.test(e.message));
});

test('read rejects with STORAGE_ERROR when the entry is not an object', async () => {
  mock.macros.set(STORAGE, storeText({ Test_Macro: 'text' }));
  await assert.rejects(make().read('a'), (e) => e.code === 'STORAGE_ERROR' && /not an object/.test(e.message));
});

test('write fails with STORAGE_ERROR and leaves unparsable storage untouched', async () => {
  mock.macros.set(STORAGE, 'garbage');
  await assert.rejects(make().write('a', 1), (e) => e.code === 'STORAGE_ERROR');
  assert.equal(mock.macros.get(STORAGE), 'garbage');
  assert.equal(mock.commandsOf('macros macro save').length, 0);
});

test('write retries when another macro drops the change', async () => {
  mock.macros.set(STORAGE, storeText({}));
  // The first save is overwritten right away by another macro, the second one stays
  mock.after('macros macro save', (m) => m.macros.set(STORAGE, storeText({})), { times: 1 });
  const mem = make();
  await mem.write('a', 1);
  assert.equal(await mem.read('a'), 1);
  assert.equal(mock.commandsOf('macros macro save').length, 2);
});

test('write stores a copy: a change by the caller while it writes does not fail the verification', async () => {
  mock.macros.set(STORAGE, storeText({}));
  const mem = make();
  const value = { n: 1 };
  //the caller changes the value while the storage macro is being read
  mock.after('macros macro get', () => { value.n = 2; }, { times: 1 });
  await mem.write('state', value);
  assert.deepEqual(mock.getStore(STORAGE).Test_Macro.state, { n: 1 });
  assert.equal(mock.commandsOf('macros macro save').length, 1, 'one save, no retries');
});

test('write rejects a value without a JSON form before it touches the storage', async () => {
  mock.macros.set(STORAGE, storeText({}));
  const mem = make();
  await assert.rejects(mem.write('state', undefined), (e) => e.code === 'STORAGE_ERROR');
  assert.equal(mock.commandsOf('macros macro save').length, 0);
});

test('legacy migration copies the entry once and never writes the legacy macro', async () => {
  const legacyText = storeText({ Test_Macro: { a: 1, b: { c: 2 } }, Other: { x: 1 } });
  mock.macros.set(LEGACY, legacyText);
  const mem = make({ legacyStorageMacro: LEGACY });
  await mem.memoryInit();
  assert.deepEqual(mock.getStore(STORAGE).Test_Macro, { a: 1, b: { c: 2 } });
  assert.equal(mock.macros.get(LEGACY), legacyText);
  assert.equal(mock.commandsOf('macros macro save').filter((c) => c.args.Name === LEGACY).length, 0);

  // A later change of the own entry is not overwritten by a second start
  await mem.write('a', 99);
  await mem.memoryInit();
  assert.equal(await mem.read('a'), 99);
  assert.equal(mock.macros.get(LEGACY), legacyText);
});

test('legacy migration never overrides an existing entry', async () => {
  mock.macros.set(STORAGE, storeText({ Test_Macro: { own: 1 } }));
  mock.macros.set(LEGACY, storeText({ Test_Macro: { a: 1 } }));
  await make({ legacyStorageMacro: LEGACY }).memoryInit();
  assert.deepEqual(mock.getStore(STORAGE).Test_Macro, { own: 1 });
});

test('legacy migration with a missing legacy macro starts like a fresh install', async () => {
  const mem = make({ legacyStorageMacro: LEGACY });
  await mem.memoryInit();
  assert.deepEqual(mock.getStore(STORAGE), { './_$Info': 'Storage of the test macro' });
  assert.equal(mock.macros.has(LEGACY), false);
});

test('legacy migration with an unreadable legacy macro is skipped', async () => {
  mock.macros.set(LEGACY, 'garbage');
  const mem = make({ legacyStorageMacro: LEGACY });
  await mem.memoryInit();
  assert.equal(mock.getStore(STORAGE).Test_Macro, undefined);
  assert.equal(mock.macros.get(LEGACY), 'garbage');
});

test('write rejects content above the read limit before saving anything', async () => {
  const mem = make();
  await mem.memoryInit();
  await mem.write('small', 1);
  const saves = mock.commandsOf('macros macro save').length;
  const before = mock.macros.get(STORAGE);
  await assert.rejects(mem.write('big', 'x'.repeat(512 * 1024)), (e) => e.code === 'STORAGE_ERROR' && /exceeds/.test(e.message));
  assert.equal(mock.commandsOf('macros macro save').length, saves);
  assert.equal(mock.macros.get(STORAGE), before);
  assert.equal(await mem.read('small'), 1);
});

test('read and write reject invalid or reserved keys with STORAGE_ERROR', async () => {
  const mem = make();
  await mem.memoryInit();
  const saves = mock.commandsOf('macros macro save').length;
  for (const key of ['', '__proto__', 'constructor', 'prototype', 'a b', 'a/b', 'x'.repeat(129), undefined, null, 5, {}]) {
    await assert.rejects(mem.write(key, 1), (e) => e.code === 'STORAGE_ERROR', String(key));
    await assert.rejects(mem.read(key), (e) => e.code === 'STORAGE_ERROR', String(key));
  }
  assert.equal(mock.commandsOf('macros macro save').length, saves);
  // the keys USB Mode uses
  for (const key of ['usbMode_Defaults', 'usbMode_Status', 'a.b-c$d', 'x'.repeat(128)]) {
    await mem.write(key, 1);
    assert.equal(await mem.read(key), 1);
  }
});

test('logValues: false keeps the value out of the write log', async () => {
  const lines = [];
  console.debug = (...args) => lines.push(args.join(' '));
  const quiet = make({ logValues: false });
  await quiet.memoryInit();
  await quiet.write('secret', { token: 'TOPSECRET' });
  assert.ok(lines.some(line => /"secret"/.test(line) && /characters/.test(line)));
  assert.ok(lines.every(line => !/TOPSECRET/.test(line)));
  await make().write('visible', { token: 'SHOWN' });
  assert.ok(lines.some(line => /SHOWN/.test(line)));
});

test('legacy migration copies a __proto__ key as a plain property', async () => {
  mock.macros.set(LEGACY, '{"Test_Macro": {"__proto__": {"polluted": 1}, "a": 1}}');
  const mem = make({ legacyStorageMacro: LEGACY });
  await mem.memoryInit();
  assert.equal({}.polluted, undefined);
  const entry = mock.getStore(STORAGE).Test_Macro;
  assert.equal(entry.a, 1);
  assert.equal(Object.getPrototypeOf(entry), Object.prototype);
  assert.equal(entry.polluted, undefined);
});

test('a damaged storage is reported once, says how to repair it, and is left as it is', async () => {
  mock.macros.set(STORAGE, 'var memory = {"Test_Macro": {"pin": ');
  const lines = [];
  const original = console.error;
  console.error = (...args) => { lines.push(JSON.stringify(args)); };
  const mem = make();
  try {
    await mem.memoryInit();
    await assert.rejects(mem.read('pin'), (e) => e.code === 'STORAGE_ERROR');
    await assert.rejects(mem.write('pin', 1), (e) => e.code === 'STORAGE_ERROR');
  } finally {
    console.error = original;
  }
  assert.equal(lines.length, 1);
  assert.ok(lines[0].includes(`delete ${STORAGE}`));
  assert.equal(mock.macros.get(STORAGE), 'var memory = {"Test_Macro": {"pin": ');
  assert.equal(mock.commandsOf('macros macro save').length, 0);
});

test('a storage that could not be looked for at the start is created at the first access', async () => {
  const mem = make();
  mock.failCommand('macros macro get');
  await mem.memoryInit();
  assert.equal(mock.macros.has(STORAGE), false);
  mock.clearFailures();
  await mem.write('a', 1);
  assert.equal(await mem.read('a'), 1);
  assert.equal(mock.getStore(STORAGE).Test_Macro.a, 1);
});

test('a storage that is created late gets the legacy entry before anything else is written', async () => {
  mock.macros.set(LEGACY, storeText({ Test_Macro: { a: 1 } }));
  mock.failCommand('macros macro get', new Error('busy'), { times: 1 });
  const mem = make({ legacyStorageMacro: LEGACY });
  await mem.memoryInit();
  assert.equal(mock.macros.has(STORAGE), false, 'the listing failed, nothing is created');
  await mem.write('b', 2);
  assert.deepEqual(mock.getStore(STORAGE).Test_Macro, { a: 1, b: 2 });
  assert.deepEqual(mock.getStore(LEGACY).Test_Macro, { a: 1 });
});
