import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
// Importing the simulator loader registers the hook that resolves 'xapi' to the mock
import '../../scripts/simulator/loader.js';
import { createMock } from '../../scripts/simulator/xapiMock.js';

const {
  runCommand, showAlert, isMissing, isNoEntry, liveCalls, isSharing, parsePresence, sameType
} = await import('../../macros/shared/common.js');
const { emitAll } = await import('../../macros/shared/listen.js');
const { collectPanelIds } = await import('../../macros/shared/panel.js');
const { clamp } = await import('../../macros/shared/widgets.js');
const { byName, isStorageName } = await import('../../macros/shared/macros.js');

let mock;
beforeEach(() => {
  mock = createMock();
  globalThis.__xapi = mock;
});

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

const recordingLog = () => {
  const entries = [];
  return { entries, warn: (e) => entries.push(['warn', e]), error: (e) => entries.push(['error', e]) };
};

test('runCommand resolves true when the task worked and false (with a warning) when it failed', async () => {
  assert.equal(await runCommand('Doing it', async () => 'ignored'), true);
  const warnings = await captureLogs('warn', async () => {
    assert.equal(await runCommand('Doing it', () => Promise.reject(new Error('nope')), { context: 'ctx()' }), false);
  });
  assert.equal(warnings.length, 1);
  assert.equal(warnings[0][0].Message, 'Doing it failed');
  assert.equal(warnings[0][0].Associated_Function, 'ctx()');
});

test('runCommand gives up after timeoutMs and names the label in the error', async () => {
  const warnings = await captureLogs('warn', async () => {
    assert.equal(await runCommand('Doing it', () => new Promise(() => { }), { timeoutMs: 10, label: 'Slow call' }), false);
  });
  assert.match(warnings[0][0].Error.message, /^Slow call timed out after 10 ms$/);
});

test('showAlert displays an alert and resolves true; a failure resolves false', async () => {
  assert.equal(await showAlert('Title', 'Text', 7, 'alert()'), true);
  const shown = mock.commands.find((c) => c.key === 'userinterface message alert display');
  assert.deepEqual(shown.args, { Title: 'Title', Text: 'Text', Duration: 7 });
  const failing = createMock({ extraCommands: { 'userinterface message alert display': () => Promise.reject(new Error('no screen')) } });
  globalThis.__xapi = failing;
  const warnings = await captureLogs('warn', async () => {
    assert.equal(await showAlert('Title', 'Text', 7, 'alert()'), false);
  });
  assert.equal(warnings[0][0].Message, 'Showing the alert failed');
  assert.equal(warnings[0][0].Associated_Function, 'alert()');
});

test('isMissing reads the message of an error or the error itself', () => {
  assert.equal(isMissing(new Error('No match on address expression.')), true);
  assert.equal(isMissing('Unknown path'), true);
  assert.equal(isMissing(new Error('timed out')), false);
  assert.equal(isMissing(new Error('Unknown path'), /no match on address expression/i), false);
  assert.equal(isMissing(new Error('No match on address expression'), /no match on address expression/i), true);
});

test('isNoEntry is true for the no-entry answer of a status read, false for other errors', () => {
  assert.equal(isNoEntry(new Error('No match on address expression')), true);
  assert.equal(isNoEntry(new Error('Macro not found: X')), false);
  assert.equal(isNoEntry(new Error('Status Call timed out after 15000 ms')), false);
  assert.equal(isNoEntry(undefined), false);
});

test('liveCalls lists the calls that still exist: one object or a list, without ghosts and entries without id', () => {
  assert.deepEqual(liveCalls({ id: '3', Status: 'Connected' }), [{ id: '3', Status: 'Connected' }]);
  assert.deepEqual(liveCalls([{ id: '1' }, { id: '2', ghost: 'True' }, { Status: 'Idle' }, null]), [{ id: '1' }]);
  assert.deepEqual(liveCalls(undefined), []);
  assert.deepEqual(liveCalls('text'), []);
});

test('isSharing is true for a filled list or an object, false for an empty list and anything else', () => {
  assert.equal(isSharing([]), false);
  assert.equal(isSharing([{ id: 1 }]), true);
  assert.equal(isSharing({ id: 1 }), true);
  assert.equal(isSharing(undefined), false);
  assert.equal(isSharing('Yes'), false);
  assert.equal(isSharing(null), false);
});

test('parsePresence maps Yes and No, anything else is unknown', () => {
  assert.equal(parsePresence('Yes'), true);
  assert.equal(parsePresence('No'), false);
  assert.equal(parsePresence('yes'), undefined);
  assert.equal(parsePresence(undefined), undefined);
});

test('sameType ignores the case', () => {
  assert.equal(sameType('TouchPanel', 'touchpanel'), true);
  assert.equal(sameType('TouchPanel', 'Navigator'), false);
});

test('emitAll calls every listener with args and logs one that throws', () => {
  const log = recordingLog();
  const seen = [];
  emitAll([(a, b) => seen.push([a, b]), () => { throw new Error('bad'); }, (a) => seen.push(a)], [1, 2], log, 'A listener failed', 'ctx()');
  assert.deepEqual(seen, [[1, 2], 1]);
  assert.equal(log.entries.length, 1);
  assert.equal(log.entries[0][0], 'error');
  assert.equal(log.entries[0][1].Message, 'A listener failed');
  assert.equal(log.entries[0][1].Associated_Function, 'ctx()');
  emitAll([() => { throw new Error('bad'); }], [], log, 'x');
  assert.equal(log.entries[1][1].Associated_Function, 'notify()');
});

test('collectPanelIds finds every PanelId in an Extensions List answer', () => {
  assert.deepEqual(collectPanelIds({ Extensions: { Panel: [{ PanelId: 'a' }, { PanelId: 2 }, {}] } }), ['a', '2']);
  assert.deepEqual(collectPanelIds({ Extensions: { Panel: { PanelId: 'only' } } }), ['only']);
  assert.deepEqual(collectPanelIds(undefined), []);
});

test('clamp keeps a value within its bounds', () => {
  assert.equal(clamp(5, 0, 10), 5);
  assert.equal(clamp(-5, 0, 10), 0);
  assert.equal(clamp(15, 0, 10), 10);
});

test('byName sorts without regard to case, then by the exact name; isStorageName finds the storage macros', () => {
  const names = [{ name: 'b' }, { name: 'B' }, { name: 'a' }, { name: 'C' }].sort(byName).map((m) => m.name);
  assert.deepEqual(names, ['a', 'B', 'b', 'C']);
  assert.equal(isStorageName('Soft_Mute_Storage'), true);
  assert.equal(isStorageName('Memory_Storage'), true);
  assert.equal(isStorageName('Soft_Mute'), false);
  assert.equal(isStorageName('Storage_Notes'), false);
});
