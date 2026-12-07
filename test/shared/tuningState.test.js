import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
// Importing the simulator loader registers the hook that resolves 'xapi' to the mock;
// the shared module is imported dynamically afterwards, so the hook is already active when it is resolved
import '../../scripts/simulator/loader.js';
import { createMock } from '../../scripts/simulator/xapiMock.js';

const { createTuningState, createUserLooks } = await import('../../macros/shared/tuningState.js');

const LEVEL = { type: 'Integer', min: 0, max: 10 };
const ON_OFF = { type: 'Literal', values: ['On', 'Off'] };
const MODE = { type: 'Literal', values: ['Auto', 'Manual'] };
const P = { a: 'Test A Level', b: 'Test B Level', t: 'Test T Mode', m: 'Test A Mode' };
const KEY = 'baseline';

let mock;
let logs;
let changes;
const log = {
  info: (entry) => logs.push(['info', entry.Message]),
  warn: (entry) => logs.push(['warn', entry.Message]),
  error: (entry) => logs.push(['error', entry.Message])
};

beforeEach(() => {
  mock = createMock({ extraConfigSchema: [[/^Test /, () => true]], config: { [P.a]: 5, [P.b]: 2, [P.t]: 'Off', [P.m]: 'Auto' } });
  globalThis.__xapi = mock;
  logs = [];
  changes = [];
});

// A storage like the one of macros/shared/storage.js: read rejects with code NOT_FOUND for a missing key
function fakeStorage(initial = {}) {
  const data = { ...initial };
  const written = [];
  return {
    data,
    written,
    read: (key) => (Object.hasOwn(data, key) ? Promise.resolve(structuredClone(data[key])) : Promise.reject(Object.assign(new Error('missing'), { code: 'NOT_FOUND' }))),
    write: (key, value) => {
      written.push(key);
      data[key] = structuredClone(value);
      return Promise.resolve();
    }
  };
}

const settings = () => [
  { key: 'A', kind: 'level', path: P.a, space: LEVEL },
  { key: 'B', kind: 'level', path: P.b, space: LEVEL },
  { key: 'T', kind: 'toggle', path: P.t, space: ON_OFF }
];

const make = ({ storage = fakeStorage(), hooks, groups = [{ id: 'g', settings: settings() }] } = {}) => createTuningState({
  groups, storage, log, timeoutMs: 1000, baselineKey: KEY, hooks,
  onChange: (id) => changes.push(id), onWriteFailed: () => logs.push(['failed']),
  messages: { standby: (id, count) => `Standby: ${id} (${count})`, readFailed: 'Reading failed' }
});

const writes = (from = 0) => mock.configLog.slice(from).map(({ path, value }) => [path, value]);

// Lets the write queue and the reads run
async function settle() {
  for (let i = 0; i < 50; i++) {
    await new Promise((resolve) => setImmediate(resolve));
  }
}

test('start reads every value and keeps the baseline in the storage as { [groupId]: { [path]: value } }', async () => {
  const storage = fakeStorage();
  const state = make({ storage });
  await state.start();
  assert.equal(state.value(P.a), 5);
  assert.equal(state.value(P.t), 'Off');
  assert.deepEqual(storage.data[KEY], { g: { [P.a]: 5, [P.b]: 2, [P.t]: 'Off' } });
  assert.deepEqual(changes, ['g']);
  assert.ok(logs.some(([level, message]) => level === 'info' && message === '3 values were added to the baseline'));
});

test('a value that is kept in the baseline already is never overwritten, a missing one is added', async () => {
  const storage = fakeStorage({ [KEY]: { g: { [P.a]: 3 }, other: { x: 1 } } });
  const state = make({ storage });
  await state.start();
  assert.deepEqual(storage.data[KEY], { g: { [P.a]: 3, [P.b]: 2, [P.t]: 'Off' }, other: { x: 1 } });
  assert.equal(state.baselineOf('g', P.a), 3);
  const again = make({ storage });
  storage.written.length = 0;
  mock.setConfig(P.b, 9);
  await again.start();
  assert.deepEqual(storage.written, [], 'nothing is stored when nothing is added');
  assert.equal(again.baselineOf('g', P.b), 2);
});

test('a path that cannot be read is not kept in the baseline', async () => {
  mock.failConfigGet(P.b, new Error('no'));
  const storage = fakeStorage();
  await make({ storage }).start();
  assert.deepEqual(storage.data[KEY], { g: { [P.a]: 5, [P.t]: 'Off' } });
  assert.ok(logs.some(([level, message]) => level === 'warn' && message === `"${P.b}" cannot be read`));
});

test('apply leaves equal values out, sets the value at once and writes it', async () => {
  const state = make();
  await state.start();
  changes.length = 0;
  assert.equal(state.apply('g', [{ path: P.a, value: 5 }, { path: P.b, value: 4 }]), 1);
  assert.equal(state.value(P.b), 4);
  assert.deepEqual(changes, ['g']);
  await settle();
  assert.deepEqual(writes(), [[P.b, 4]]);
  assert.equal(state.apply('g', [{ path: P.b, value: 4 }]), 0);
});

test('step: one step through the value space, nothing beyond the limit, a toggle is not stepped', async () => {
  mock.setConfig(P.b, 10);
  const state = make();
  await state.start();
  state.step('g', 'A', 1);
  state.step('g', 'A', 1);
  state.step('g', 'B', 1);
  state.step('g', 'T', 1);
  await settle();
  assert.equal(state.value(P.a), 7);
  assert.deepEqual(writes(), [[P.a, 6], [P.a, 7]]);
});

test('step: a choice steps through its values like a level', async () => {
  mock.setConfig('Test C Mode', 'Low');
  const groups = [{ id: 'g', settings: [{ key: 'C', kind: 'choice', path: 'Test C Mode', space: { type: 'Literal', values: ['Low', 'High'] } }] }];
  const state = make({ groups });
  await state.start();
  state.step('g', 'C', 1);
  state.step('g', 'C', 1);
  await settle();
  assert.deepEqual(writes(), [['Test C Mode', 'High']]);
});

test('step of an unknown value reads the group again instead of writing', async () => {
  mock.failConfigGet(P.a, new Error('no'), { times: 1 });
  const state = make();
  await state.start();
  state.step('g', 'A', 1);
  await settle();
  assert.equal(state.value(P.a), 5);
  assert.deepEqual(writes(), []);
  assert.ok(logs.some(([, message]) => message === `The value of "${P.a}" is not known, it is read again`));
});

test('reset writes only the values that differ from the baseline', async () => {
  const state = make();
  await state.start();
  state.apply('g', [{ path: P.a, value: 8 }]);
  await settle();
  mock.setConfig(P.t, 'On');
  const from = mock.configLog.length;
  assert.equal(await state.reset('g'), 2);
  await settle();
  assert.deepEqual(writes(from), [[P.a, 5], [P.t, 'Off']]);
  assert.equal(await state.reset('g'), 0);
  assert.equal(await state.reset('unknown'), 0);
});

test('the resetOps hook decides the order of the reset writes, onReset is told the count', async () => {
  const resets = [];
  const hooks = {
    pathsOf: (setting) => (setting.key === 'A' ? [{ path: P.m, space: MODE }, setting] : [setting]),
    resetOps: (setting, baselineOf) => (setting.key === 'A'
      ? [{ path: P.m, value: baselineOf(P.m), ahead: P.a }, { path: P.a, value: baselineOf(P.a) }]
      : []),
    onReset: (id, count) => resets.push([id, count])
  };
  const state = make({ hooks });
  await state.start();
  state.apply('g', [{ path: P.a, value: 9 }, { path: P.m, value: 'Manual' }]);
  await settle();
  const from = mock.configLog.length;
  await state.reset('g');
  await settle();
  assert.deepEqual(writes(from), [[P.m, 'Auto'], [P.a, 5]]);
  assert.deepEqual(resets, [['g', 2]]);
});

test('levelOps hook: a step writes what the hook returns, onHandChange runs first', async () => {
  const order = [];
  const hooks = {
    pathsOf: (setting) => (setting.key === 'A' ? [{ path: P.m, space: MODE }, setting] : [setting]),
    levelOps: (setting, value, valueOf) => {
      order.push(['ops', valueOf(P.m)]);
      return valueOf(P.m) === 'Manual' ? [{ path: setting.path, value }]
        : [{ path: P.m, value: 'Manual', ahead: setting.path }, { path: setting.path, value }];
    },
    onHandChange: (id, setting) => order.push(['hand', id, setting.key])
  };
  const state = make({ hooks });
  await state.start();
  state.step('g', 'A', 1);
  state.step('g', 'A', 1);
  await settle();
  //the second press finds Level 6 still waiting behind the Mode, so it is written once with 7
  assert.deepEqual(writes(), [[P.m, 'Manual'], [P.a, 7]]);
  assert.deepEqual(order, [['hand', 'g', 'A'], ['ops', 'Auto'], ['hand', 'g', 'A'], ['ops', 'Manual']]);
});

test('standby resets every group that differs once per entry into standby', async () => {
  const groups = [
    { id: '1', settings: [{ key: 'A', kind: 'level', path: P.a, space: LEVEL }] },
    { id: '2', settings: [{ key: 'B', kind: 'level', path: P.b, space: LEVEL }] }
  ];
  const state = make({ groups });
  await state.start();
  state.apply('2', [{ path: P.b, value: 7 }]);
  await settle();
  const from = mock.configLog.length;
  state.onStandby('Standby');
  await settle();
  assert.deepEqual(writes(from), [[P.b, 2]]);
  assert.ok(logs.some(([level, message]) => level === 'info' && message === 'Standby: 2 (1)'));
  assert.ok(!logs.some(([, message]) => message === 'Standby: 1 (0)'));
  state.apply('1', [{ path: P.a, value: 1 }]);
  await settle();
  const next = mock.configLog.length;
  state.onStandby('Standby');
  await settle();
  assert.deepEqual(writes(next), [], 'a repeated Standby does nothing');
  state.onStandby('Off');
  state.onStandby('Standby');
  await settle();
  assert.deepEqual(writes(next), [[P.a, 5]]);
});

test('capture gives the values of a group for a look, applyEntries reads first and writes only what differs', async () => {
  const hand = [];
  const hooks = {
    captureValue: (setting, valueOf) => (setting.key === 'T' ? `t:${valueOf(setting.path)}` : valueOf(setting.path)),
    entryOps: (setting, value) => (setting.key === 'T' ? [{ path: setting.path, value: value.slice(2) }] : [{ path: setting.path, value }]),
    onHandChange: (id, setting) => hand.push(setting.key)
  };
  const state = make({ hooks });
  await state.start();
  assert.deepEqual(state.capture('g'), { A: 5, B: 2, T: 't:Off' });
  assert.deepEqual(state.capture('unknown'), {});
  mock.setConfig(P.a, 6);
  const count = await state.applyEntries('g', [{ key: 'A', value: 6 }, { key: 'B', value: 3 }, { key: 'T', value: 't:On' }, { key: 'X', value: 1 }]);
  await settle();
  assert.equal(count, 2);
  assert.deepEqual(writes(), [[P.b, 3], [P.t, 'On']]);
  assert.deepEqual(hand, ['A', 'B', 'T']);
});

test('a setting with its own read() and write(value) is read and written by them', async () => {
  let device = 'Off';
  const written = [];
  const command = {
    key: 'N', kind: 'toggle', path: 'command:NoiseRemoval', space: ON_OFF,
    read: () => Promise.resolve(device),
    write: (value) => { written.push(value); device = value; return Promise.resolve(); }
  };
  const storage = fakeStorage();
  const state = make({ storage, groups: [{ id: 'device', settings: [command] }] });
  await state.start();
  assert.equal(state.value('command:NoiseRemoval'), 'Off');
  assert.deepEqual(storage.data[KEY], { device: { 'command:NoiseRemoval': 'Off' } });
  state.set('device', 'N', 'On');
  await settle();
  assert.deepEqual(written, ['On']);
  assert.deepEqual(writes(), []);
  device = 'Off';
  await state.readGroup('device');
  assert.equal(state.value('command:NoiseRemoval'), 'Off');
});

test('a failed write reads the value again and tells onWriteFailed', async () => {
  const state = make();
  await state.start();
  mock.failConfigSet(P.a, new Error('refused'), { times: 1 });
  state.step('g', 'A', 1);
  assert.equal(state.value(P.a), 6);
  await settle();
  assert.equal(state.value(P.a), 5);
  assert.ok(logs.some(([level]) => level === 'failed'));
});

test('a failed write whose read-back fails too forgets the value, so the same value can be written again', async () => {
  const state = make();
  await state.start();
  mock.failConfigSet(P.a, new Error('refused'), { times: 1 });
  mock.failConfigGet(P.a, new Error('timeout'), { times: 1 });
  state.set('g', 'A', 6);
  await settle();
  assert.equal(state.value(P.a), undefined, 'the value that was never written is not shown as the device value');
  const from = mock.configLog.length;
  state.set('g', 'A', 6);
  await settle();
  assert.deepEqual(writes(from), [[P.a, 6]]);
});

test('refresh skips a path whose write is still waiting', async () => {
  let release;
  const hold = new Promise((resolve) => { release = resolve; });
  const groups = [{ id: 'g', settings: [{ key: 'C', kind: 'level', path: 'command:C', space: LEVEL, read: () => Promise.resolve('1'), write: () => hold }] }];
  const slow = make({ groups });
  await slow.start();
  slow.apply('g', [{ path: 'command:C', value: 4 }]);
  await slow.readGroup('g');
  assert.equal(slow.value('command:C'), 4, 'the read value 1 does not replace the value being written');
  release();
  await settle();
  await slow.readGroup('g');
  assert.equal(slow.value('command:C'), 1, 'after the write the read value counts again');
});

test('remembered replaces the current value in the baseline, beforeBaseline runs before it is kept', async () => {
  const order = [];
  const hooks = {
    beforeBaseline: async () => { order.push('before'); },
    remembered: (id, path) => (path === P.a ? 9 : undefined)
  };
  const storage = fakeStorage();
  const original = storage.read;
  storage.read = (key) => { order.push(`read ${key}`); return original(key); };
  await make({ storage, hooks }).start();
  assert.deepEqual(order, ['before', `read ${KEY}`]);
  assert.deepEqual(storage.data[KEY], { g: { [P.a]: 9, [P.b]: 2, [P.t]: 'Off' } });
});

test('without storage the baseline is kept for this run and a reset still uses it', async () => {
  const state = make({ storage: undefined });
  await state.start();
  state.apply('g', [{ path: P.a, value: 1 }]);
  await settle();
  assert.equal(await state.reset('g'), 1);
});

test('createUserLooks: slots under <key>.u<slot>, loaded at the start, none without storage', async () => {
  const storage = fakeStorage({ 'looks.u2': { A: 3 }, 'looks.u3': 'garbage' });
  const looks = createUserLooks({ storage, count: 3, log, key: 'looks' });
  await looks.load();
  assert.equal(looks.slots, 3);
  assert.equal(looks.get(1), undefined);
  assert.deepEqual(looks.get(2), { A: 3 });
  assert.equal(looks.get(3), undefined);
  assert.equal(await looks.save(1, { B: 1 }), true);
  assert.deepEqual(storage.data['looks.u1'], { B: 1 });
  assert.deepEqual(looks.get(1), { B: 1 });
  storage.write = () => Promise.reject(new Error('full'));
  assert.equal(await looks.save(3, { B: 2 }), false);
  assert.equal(looks.get(3), undefined);
  assert.ok(logs.some(([level, message]) => level === 'error' && message === 'Look 3 could not be stored'));
  assert.equal(createUserLooks({ storage: undefined, count: 3, log, key: 'looks' }).slots, 0);
});

const failingRead = (storage, times) => {
  const original = storage.read;
  let left = times;
  storage.read = (key) => (left-- > 0 ? Promise.reject(new Error('x')) : original(key));
};

test('a baseline read that failed at the start is read again at the first reset, which writes the stored values', async () => {
  const storage = fakeStorage({ [KEY]: { g: { [P.a]: 5, [P.b]: 2, [P.t]: 'Off' } } });
  failingRead(storage, 1);
  const state = make({ storage });
  mock.setConfig(P.a, 9);
  await state.start();
  assert.equal(state.baselineOf('g', P.a), 9, 'the current value for this run');
  assert.equal(await state.reset('g'), 1);
  assert.deepEqual(writes(), [[P.a, 5]]);
});

test('a baseline that cannot be read at the reset either: nothing is written, undefined, standby is skipped with a log line', async () => {
  const storage = fakeStorage({ [KEY]: { g: { [P.a]: 5 } } });
  failingRead(storage, Infinity);
  const state = make({ storage });
  mock.setConfig(P.a, 9);
  await state.start();
  assert.equal(await state.reset('g'), undefined);
  state.onStandby('Standby');
  await settle();
  assert.deepEqual(writes(), []);
  assert.ok(logs.some(([level, message]) => level === 'warn' && /standby is skipped/.test(message)));
});

test('a path missing from the storage keeps its startup value when the baseline is read again at the reset', async () => {
  const storage = fakeStorage({ [KEY]: { g: { [P.a]: 5, [P.t]: 'Off' } } });
  failingRead(storage, 1);
  const state = make({ storage });
  await state.start();
  state.apply('g', [{ path: P.b, value: 7 }]);
  await state.reset('g');
  await settle();
  assert.deepEqual(writes(), [[P.b, 7], [P.b, 2]]);
  assert.equal(storage.data[KEY].g[P.b], 2);
});
