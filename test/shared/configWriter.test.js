import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
// Importing the simulator loader registers the hook that resolves 'xapi' to the mock;
// the shared module is imported dynamically afterwards, so the hook is already active when it is resolved
import '../../scripts/simulator/loader.js';
import { createMock } from '../../scripts/simulator/xapiMock.js';

const { createWriter } = await import('../../macros/shared/configWriter.js');

let mock;
let failures;
let logs;
const log = { warn: (entry) => logs.push(['warn', entry]), error: (entry) => logs.push(['error', entry]) };

beforeEach(() => {
  mock = createMock({ extraConfigSchema: [[/^Test /, () => true]] });
  globalThis.__xapi = mock;
  failures = [];
  logs = [];
});

const make = () => createWriter({ log, onFailure: (path) => failures.push(path), timeoutMs: 1000 });
const writes = () => mock.configLog.map(({ path, value }) => [path, value]);

// Lets the queue run until nothing is waiting any more
async function drain(writer, paths) {
  for (let i = 0; i < 50 && paths.some((path) => writer.busy(path)); i++) {
    await new Promise((resolve) => setImmediate(resolve));
  }
}

test('a path that still waits gets the newer value in place and keeps its position', async () => {
  const writer = make();
  writer.enqueue('Test A', 1);
  writer.enqueue('Test B', 1);
  writer.enqueue('Test C', 1);
  writer.enqueue('Test B', 2);
  writer.enqueue('Test B', 3);
  await drain(writer, ['Test A', 'Test B', 'Test C']);
  assert.deepEqual(writes(), [['Test A', 1], ['Test B', 3], ['Test C', 1]]);
});

test('a path that is being written is written again with the newer value', async () => {
  const writer = make();
  writer.enqueue('Test A', 1);
  writer.enqueue('Test A', 2);
  await drain(writer, ['Test A']);
  assert.deepEqual(writes(), [['Test A', 1], ['Test A', 2]]);
});

test('ahead: the write comes before the waiting path it names, and at the end when that path does not wait', async () => {
  const writer = make();
  writer.enqueue('Test X', 1);
  writer.enqueue('Test Level', 5);
  writer.enqueue('Test Mode', 'Manual', 'Test Level');
  writer.enqueue('Test Other', 'On', 'Test Missing');
  await drain(writer, ['Test X', 'Test Level', 'Test Mode', 'Test Other']);
  assert.deepEqual(writes(), [['Test X', 1], ['Test Mode', 'Manual'], ['Test Level', 5], ['Test Other', 'On']]);
});

test('busy is true while a write waits or runs and false afterwards', async () => {
  const writer = make();
  writer.enqueue('Test A', 1);
  writer.enqueue('Test B', 1);
  assert.equal(writer.busy('Test A'), true);
  assert.equal(writer.busy('Test B'), true);
  assert.equal(writer.busy('Test C'), false);
  await drain(writer, ['Test A', 'Test B']);
  assert.equal(writer.busy('Test A'), false);
  assert.equal(writer.busy('Test B'), false);
});

test('a failed write is logged with path and value, onFailure gets the path and the queue carries on', async () => {
  mock.failConfigSet('Test A', new Error('refused'), { times: 1 });
  const writer = make();
  writer.enqueue('Test A', 4);
  writer.enqueue('Test B', 2);
  await drain(writer, ['Test A', 'Test B']);
  assert.deepEqual(failures, ['Test A']);
  assert.deepEqual(writes(), [['Test B', 2]]);
  assert.equal(logs.length, 1);
  assert.equal(logs[0][0], 'warn');
  assert.equal(logs[0][1].Message, 'Setting "Test A" to 4 failed, the value is read again');
});

test('an entry with its own write(value) is written by it, not as a configuration', async () => {
  const calls = [];
  const writer = make();
  const write = (value) => { calls.push(value); return Promise.resolve(); };
  writer.enqueue('command:NoiseRemoval', 'On', undefined, write);
  writer.enqueue('Test A', 1);
  writer.enqueue('command:NoiseRemoval', 'Off', undefined, write);
  await drain(writer, ['command:NoiseRemoval', 'Test A']);
  assert.deepEqual(calls, ['On', 'Off']);
  assert.deepEqual(writes(), [['Test A', 1]]);
});

test('a failing write(value) goes to onFailure like a failed configuration write', async () => {
  const writer = make();
  writer.enqueue('command:Foo', 'On', undefined, () => Promise.reject(new Error('no')));
  await drain(writer, ['command:Foo']);
  assert.deepEqual(failures, ['command:Foo']);
  assert.equal(logs[0][1].Message, 'Setting "command:Foo" to "On" failed, the value is read again');
});

test('an onFailure that throws is logged and the queue carries on', async () => {
  mock.failConfigSet('Test A', new Error('refused'), { times: 1 });
  const writer = createWriter({ log, onFailure: () => { throw new Error('boom'); }, timeoutMs: 1000 });
  writer.enqueue('Test A', 1);
  writer.enqueue('Test B', 1);
  await drain(writer, ['Test A', 'Test B']);
  assert.deepEqual(writes(), [['Test B', 1]]);
  assert.deepEqual(logs.map(([level, entry]) => [level, entry.Message]), [
    ['warn', 'Setting "Test A" to 1 failed, the value is read again'],
    ['error', 'Handling a failed write failed']
  ]);
});
