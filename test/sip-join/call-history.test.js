import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { boot, restart, cleanupAll, advance, tap, answer, connectCall, endCall, providers, IN_DIAL, DFN } from './helpers.js';
import { assertContract } from '../support/contract.js';

afterEach(cleanupAll);

const deletes = (mock) => mock.recordsOf('callhistory deleteentry').map((r) => r.args.CallHistoryId);
const history = () => ({
  'callhistory get': (args, _body, { mock }) => {
    mock.records.push({ kind: 'callhistory get', args });
    return { Entry: mock.history.slice(0, args?.Limit ?? 1) };
  },
  'callhistory deleteentry': (args, _body, { mock }) => {
    mock.records.push({ kind: 'callhistory deleteentry', args });
    mock.history = mock.history.filter((entry) => String(entry.CallHistoryId) !== String(args?.CallHistoryId));
    return {};
  }
});
const setHistory = (run, entries) => { run.mock.history = [...entries]; };
const bootWith = async (options = {}) => {
  const run = await boot({ ...options, extraCommands: history() });
  setHistory(run, []);
  return run;
};
const ENTRY = (id, number) => ({ CallHistoryId: id, CallbackNumber: number });

async function joinInDial(run) {
  await tap(run);
  await answer(run, 'number', '4242');
  await answer(run, 'pin', '987654');
}

test('clearCallHistory auto: the entry of a call with {pin} in the address is deleted after the call; others stay', async () => {
  const run = await bootWith({ overrides: providers(IN_DIAL) });
  setHistory(run, [ENTRY('6', 'x@other.example')]);
  await joinInDial(run);
  await connectCall(run, '4242*987654@bridge.example.org');
  run.mock.history.unshift(ENTRY('7', 'sip:4242*987654@bridge.example.org'));
  assert.deepEqual(deletes(run.mock), [], 'not while the call runs');
  await endCall(run);
  await advance(run, 3000);
  assert.deepEqual(deletes(run.mock), ['7']);
  assertContract(run.mock, { prefix: 'prjSIP_', allowLogs: [/has \{pin\} in its dialTemplate/] });
});

test('the entry with the PIN is deleted also when another call ended right after it', async () => {
  const run = await bootWith({ overrides: providers(IN_DIAL) });
  setHistory(run, [ENTRY('6', 'x@other.example')]);
  await joinInDial(run);
  await connectCall(run, '4242*987654@bridge.example.org');
  await endCall(run);
  //the entry of this call, then a newer one of an incoming call
  run.mock.history.unshift(ENTRY('7', 'sip:4242*987654@bridge.example.org'));
  run.mock.history.unshift(ENTRY('8', 'sip:guest@visitor.example'));
  await advance(run, 3000);
  assert.deepEqual(deletes(run.mock), ['7']);
});

test('clearCallHistory auto: nothing is deleted for a provider without {pin}; true deletes for every call; false never', async () => {
  for (const [value, expected] of [['auto', []], [true, ['3']], [false, []]]) {
    const run = await bootWith({ overrides: { ...providers(DFN), clearCallHistory: value } });
    setHistory(run, []);
    await tap(run);
    await answer(run, 'number', '9791');
    await answer(run, 'pin', '');
    await connectCall(run, '9791@conf.dfn.de');
    setHistory(run, [ENTRY('3', '9791@conf.dfn.de')]);
    await endCall(run);
    await advance(run, 3000);
    assert.deepEqual(deletes(run.mock), expected, String(value));
    cleanupAll();
  }
});

test('the entry is only deleted when its host is the host of the provider', async () => {
  const run = await bootWith({ overrides: providers(IN_DIAL) });
  setHistory(run, []);
  await joinInDial(run);
  await connectCall(run, '4242*987654@bridge.example.org');
  setHistory(run, [ENTRY('7', '1234@evilbridge.example.org')]);
  await endCall(run);
  await advance(run, 3000);
  assert.deepEqual(deletes(run.mock), []);
});

test('the entry is also deleted after a failed dial', async () => {
  const run = await bootWith({ overrides: providers(IN_DIAL) });
  setHistory(run, []);
  run.mock.failCommand('dial', new Error('refused'), { times: 1 });
  await joinInDial(run);
  setHistory(run, [ENTRY('8', 'sip:4242*987654@Bridge.Example.org:5061;transport=tls')]);
  await advance(run, 3000);
  assert.deepEqual(deletes(run.mock), ['8']);
});

test('an older call of the same host is not deleted while the entry of this call is not written yet', async () => {
  const run = await bootWith({ overrides: providers(IN_DIAL) });
  setHistory(run, [ENTRY('5', 'sip:1111*222222@bridge.example.org')]);
  await joinInDial(run);
  await connectCall(run, '4242*987654@bridge.example.org');
  await endCall(run);
  await advance(run, 10000);
  assert.deepEqual(deletes(run.mock), []);
  assert.deepEqual(run.mock.history.map((h) => h.CallHistoryId), ['5']);
  assert.ok(run.mock.recordsOf('callhistory get').length >= 3, 'the history was read again a few times');
  //the entry shows up late: it is deleted, the older one stays
  const late = await bootWith({ overrides: providers(IN_DIAL) });
  setHistory(late, [ENTRY('5', 'sip:1111*222222@bridge.example.org')]);
  await joinInDial(late);
  await connectCall(late, '4242*987654@bridge.example.org');
  await endCall(late);
  await advance(late, 1000);
  late.mock.history.unshift(ENTRY('6', 'sip:4242*987654@bridge.example.org'));
  await advance(late, 5000);
  assert.deepEqual(deletes(late.mock), ['6']);
  assert.deepEqual(late.mock.history.map((h) => h.CallHistoryId), ['5']);
});

test('a history that cannot be read before the dial: the newest entry with the host of the provider is deleted afterwards (fallback, logged)', async () => {
  const run = await bootWith({ overrides: providers(IN_DIAL) });
  setHistory(run, [ENTRY('5', 'sip:1111*222222@bridge.example.org')]);
  run.mock.failCommand('callhistory get', new Error('no history'), { times: 1 });
  await joinInDial(run);
  await connectCall(run, '4242*987654@bridge.example.org');
  run.mock.history.unshift(ENTRY('7', 'sip:4242*987654@bridge.example.org'));
  await endCall(run);
  await advance(run, 3000);
  assert.deepEqual(deletes(run.mock), ['7']);
  assert.ok(run.mock.logs.some((l) => l.level === 'info' && /not readable before the call/.test(JSON.stringify(l.args))), 'the fallback is logged');
  //an entry of another host is left alone
  const other = await bootWith({ overrides: providers(IN_DIAL) });
  other.mock.failCommand('callhistory get', new Error('no history'), { times: 1 });
  await joinInDial(other);
  await connectCall(other, '4242*987654@bridge.example.org');
  other.mock.history.unshift(ENTRY('8', 'x@other.example'));
  await endCall(other);
  await advance(other, 10000);
  assert.deepEqual(deletes(other.mock), []);
});

test('the entry with the PIN is deleted also when the device shows the call under another host', async () => {
  const run = await bootWith({ overrides: providers(IN_DIAL) });
  await joinInDial(run);
  await connectCall(run, '4242*987654@bridge.example.org');
  run.mock.history.unshift(ENTRY('7', 'sip:4242*987654@10.1.2.3'));
  await endCall(run);
  await advance(run, 6000);
  assert.deepEqual(deletes(run.mock), ['7']);
});

test('a call that runs while the macros restart is cleared from the history when it ends', async () => {
  const first = await bootWith({ overrides: providers(IN_DIAL) });
  await joinInDial(first);
  await connectCall(first, '4242*987654@bridge.example.org');
  const second = await restart(first, { extraCommands: history() });
  setHistory(second, [ENTRY('6', 'x@bridge.example.org')]);
  await advance(second, 1000);
  await endCall(second);
  second.mock.history.unshift(ENTRY('7', 'sip:4242*987654@bridge.example.org'));
  await advance(second, 6000);
  assert.deepEqual(deletes(second.mock), ['7']);
});

test('a call that somebody dialled by hand after the start is left alone', async () => {
  const run = await bootWith({ overrides: providers(IN_DIAL) });
  await connectCall(run, 'x@bridge.example.org');
  run.mock.history.unshift(ENTRY('7', 'sip:x@bridge.example.org'));
  await endCall(run);
  await advance(run, 6000);
  assert.deepEqual(deletes(run.mock), []);
});

test('a call that is still ringing while the macros restart is cleared from the history too', async () => {
  const first = await bootWith({ overrides: providers(IN_DIAL) });
  await joinInDial(first);
  first.mock.setStatus('Call', [{ id: '1', Status: 'Ringing', Direction: 'Outgoing', RemoteNumber: '4242*987654@bridge.example.org' }]);
  await advance(first, 100);
  const second = await restart(first, { extraCommands: history() });
  setHistory(second, [ENTRY('6', 'x@bridge.example.org')]);
  await advance(second, 1000);
  second.mock.setStatus('Call', [{ id: '1', Status: 'Connected', Direction: 'Outgoing', RemoteNumber: '4242*987654@bridge.example.org' }]);
  await advance(second, 1000);
  await endCall(second);
  second.mock.history.unshift(ENTRY('7', 'sip:4242*987654@bridge.example.org'));
  await advance(second, 6000);
  assert.deepEqual(deletes(second.mock), ['7']);
});
