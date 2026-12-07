import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
// Importing the simulator loader registers the hook that resolves 'xapi' to the mock;
// the shared module is imported dynamically afterwards, so the hook is already active when it is resolved
import '../../scripts/simulator/loader.js';
import { createMock } from '../../scripts/simulator/xapiMock.js';

const {
  sleep, escapeXml, isPlainObject, hasOwn, withTimeout, getKey, setKey, configNode,
  attempt, getConfig, applyConfig, createTransitionQueue
} = await import('../../macros/shared/xapi.js');

let mock;
beforeEach(() => {
  mock = createMock();
  globalThis.__xapi = mock;
});

// Captures console.warn / console.error calls while fn runs
async function captureLogs(method, fn) {
  const original = console[method];
  const calls = [];
  console[method] = (...args) => { calls.push(args); };
  try {
    await fn();
  } finally {
    console[method] = original;
  }
  return calls;
}

test('sleep resolves after the delay', async () => {
  const start = Date.now();
  await sleep(10);
  assert.ok(Date.now() - start >= 5);
});

test('escapeXml escapes &, < and >', () => {
  assert.equal(escapeXml('a & b <c> "d"'), 'a &amp; b &lt;c&gt; "d"');
  assert.equal(escapeXml('&lt;'), '&amp;lt;');
  assert.equal(escapeXml(42), '42');
});

test('isPlainObject and hasOwn', () => {
  assert.equal(isPlainObject({}), true);
  assert.equal(isPlainObject([]), false);
  assert.equal(isPlainObject(null), false);
  assert.equal(isPlainObject('x'), false);
  assert.equal(hasOwn({ a: 1 }, 'a'), true);
  assert.equal(hasOwn({ a: 1 }, 'toString'), false);
});

test('getKey reads nested paths and returns undefined for missing parts', () => {
  const obj = { a: { b: { c: 5 } }, n: null };
  assert.equal(getKey(obj, 'a.b.c'), 5);
  assert.deepEqual(getKey(obj, 'a.b'), { c: 5 });
  assert.equal(getKey(obj, 'a.x.c'), undefined);
  assert.equal(getKey(obj, 'n.c'), undefined);
  assert.equal(getKey(obj, 'missing'), undefined);
});

test('setKey creates intermediate objects and keeps siblings', () => {
  const obj = { a: { keep: 1 } };
  setKey(obj, 'a.b.c', 5);
  setKey(obj, 'top', 'x');
  assert.deepEqual(obj, { a: { keep: 1, b: { c: 5 } }, top: 'x' });
});

test('withTimeout resolves with the value', async () => {
  assert.equal(await withTimeout(Promise.resolve(7), 50, 'x'), 7);
  assert.equal(await withTimeout(8, 50, 'x'), 8);
});

test('withTimeout rejects with the error of the promise', async () => {
  await assert.rejects(withTimeout(Promise.reject(new Error('boom')), 50, 'x'), /boom/);
});

test('withTimeout rejects when the promise does not settle in time', async () => {
  const pending = new Promise(() => { });
  // The deadline is a chain of 500 ms ticks, so the shortest timeout is one tick
  await assert.rejects(withTimeout(pending, 1, 'My call'), /My call timed out after 1 ms/);
});

test('configNode walks the Config tree of the mock', () => {
  assert.equal(typeof configNode('Video Output Connector 2 MonitorRole').get, 'function');
});

test('getConfig reads a value and resolves undefined on failure', async () => {
  mock.setConfig('Video Monitors', 'Single');
  assert.equal(await getConfig('Video Monitors', 'test()'), 'Single');
  const warnings = await captureLogs('warn', async () => {
    assert.equal(await getConfig('Video Does Not Exist', 'test()'), undefined);
  });
  assert.equal(warnings.length, 1);
});

test('attempt returns the result of the task', async () => {
  assert.equal(await attempt('ctx', 'doing it', async () => 'ok'), 'ok');
});

test('attempt resolves undefined on rejection and logs a warning', async () => {
  const warnings = await captureLogs('warn', async () => {
    const result = await attempt('ctx()', 'Doing it', () => Promise.reject(new Error('nope')));
    assert.equal(result, undefined);
  });
  assert.equal(warnings.length, 1);
  const [entry] = warnings[0];
  assert.equal(entry.Message, 'Doing it failed');
  assert.equal(entry.Associated_Function, 'ctx()');
  assert.match(entry.Error.message, /nope/);
});

test('attempt also catches a synchronous throw', async () => {
  const warnings = await captureLogs('warn', async () => {
    assert.equal(await attempt('ctx()', 'Doing it', () => { throw new Error('sync'); }), undefined);
  });
  assert.equal(warnings.length, 1);
});

test('applyConfig sets values and returns the paths that failed', async () => {
  mock.setConfig('Video Monitors', 'Single');
  mock.failConfigSet('Video Output Connector 2 MonitorRole', new Error('denied'));
  const warnings = await captureLogs('warn', async () => {
    const failed = await applyConfig([
      ['Video Monitors', 'Dual'],
      ['Video Output Connector 2 MonitorRole', 'First'],
      ['Video Presentation DefaultSource', undefined]
    ], 'test()');
    assert.deepEqual(failed, ['Video Output Connector 2 MonitorRole']);
  });
  // The failed set and the skipped undefined value are logged
  assert.equal(warnings.length, 2);
  assert.equal(mock.getConfig('Video Monitors'), 'Dual');
});

test('applyConfig reports a path the device rejects as failed', async () => {
  const warnings = await captureLogs('warn', async () => {
    const failed = await applyConfig([['Video Monitors', 'NotAValidValue']], 'test()');
    assert.deepEqual(failed, ['Video Monitors']);
  });
  assert.equal(warnings.length, 1);
});

test('createTransitionQueue runs tasks one at a time in order', async () => {
  const { queueTransition, currentTransition } = createTransitionQueue({ timeoutMs: 1000 });
  const events = [];
  let running = 0;
  let maxRunning = 0;
  const task = (name, ms) => async () => {
    running++;
    maxRunning = Math.max(maxRunning, running);
    events.push(`start ${name}`);
    await sleep(ms);
    events.push(`end ${name}`);
    running--;
  };
  queueTransition('a', task('a', 10));
  queueTransition('b', task('b', 1));
  await queueTransition('c', task('c', 1));
  await currentTransition();
  assert.equal(maxRunning, 1);
  assert.deepEqual(events, ['start a', 'end a', 'start b', 'end b', 'start c', 'end c']);
});

test('createTransitionQueue survives a failing task, logs it and goes on', async () => {
  const { queueTransition } = createTransitionQueue({ timeoutMs: 1000, logDetails: { 'Associated_Function': 'q()' } });
  const events = [];
  const errors = await captureLogs('error', async () => {
    queueTransition('bad', async () => { throw new Error('task failed'); });
    queueTransition('sync bad', () => { throw new Error('sync failed'); });
    await queueTransition('good', async () => { events.push('good'); });
  });
  assert.deepEqual(events, ['good']);
  assert.equal(errors.length, 2);
  assert.equal(errors[0][0].Message, 'bad failed');
  assert.equal(errors[0][0].Associated_Function, 'q()');
  assert.match(errors[0][0].Error.message, /task failed/);
});
