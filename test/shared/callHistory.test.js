import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { boot, cleanupAll, captureConsole } from './helpers.js';

const { clearLatest, historyIds, userOf } = await import('../../macros/shared/callHistory.js');

let capture;
afterEach(() => {
  capture?.restore();
  cleanupAll();
});

const OWN = { CallHistoryId: '7', CallbackNumber: 'sip:123.4242@zoom.example.test' };
const OTHER = { CallHistoryId: '8', CallbackNumber: 'sip:someone@example.test' };
const BEFORE = { CallHistoryId: '6', CallbackNumber: 'sip:123.1111@zoom.example.test' };
const match = (entry) => /zoom\.example\.test/.test(entry.CallbackNumber);

async function setup(entries) {
  capture = captureConsole();
  const { mock, clock } = await boot({
    extraCommands: {
      'callhistory get': (args) => ({ Entry: mock.history.slice(0, args?.Limit ?? 1) }),
      'callhistory deleteentry': (args) => { mock.history = mock.history.filter((entry) => entry.CallHistoryId !== String(args.CallHistoryId)); return {}; }
    }
  });
  mock.history = [...entries];
  return { mock, clock, ids: () => mock.history.map((entry) => entry.CallHistoryId) };
}

test('an entry that is written after the one of another call is still removed', async () => {
  const { mock, clock, ids } = await setup([BEFORE]);
  const pending = clearLatest({ match, before: ['6'] });
  mock.history = [OTHER, BEFORE];
  await clock.advance(600);
  mock.history = [OWN, OTHER, BEFORE];
  await clock.advance(5000);
  assert.equal(await pending, true);
  assert.deepEqual(ids(), ['8', '6'], 'the older entry of the same address stays');
});

test('an entry behind several newer ones is found', async () => {
  const others = ['12', '11', '10', '9', '8'].map((CallHistoryId) => ({ ...OTHER, CallHistoryId }));
  const { clock, ids } = await setup([...others, OWN, BEFORE]);
  const pending = clearLatest({ match, before: ['6'] });
  await clock.advance(6000);
  assert.equal(await pending, true);
  assert.deepEqual(ids(), ['12', '11', '10', '9', '8', '6']);
});

test('without the ids of the entries before the call only the newest entry is looked at', async () => {
  const { clock, ids } = await setup([OTHER, OWN, BEFORE]);
  const pending = clearLatest({ match, before: undefined });
  await clock.advance(6000);
  assert.equal(await pending, false);
  assert.deepEqual(ids(), ['8', '7', '6']);
});

test('userOf gives the part before the host', () => {
  assert.equal(userOf('sip:123.45@host.example;transport=tls'), '123.45');
  assert.equal(userOf('SIPS:room@host.example'), 'room');
  assert.equal(userOf('+4930123;phone-context=x'), '+4930123');
  assert.equal(userOf(undefined), '');
});

test('when the newest entry of before the call is gone meanwhile, an older one of the same address still stays', async () => {
  const FIRST = { CallHistoryId: '10', CallbackNumber: 'sip:123.4242@zoom.example.test' };
  const { mock, clock, ids } = await setup([FIRST, OTHER, BEFORE]);
  const read = historyIds();
  await clock.advance(0);
  const before = await read;
  assert.deepEqual(before, ['10', '8', '6']);
  mock.history = [OTHER, BEFORE];
  const pending = clearLatest({ match, before });
  await clock.advance(600);
  assert.deepEqual(ids(), ['8', '6']);
  mock.history = [{ ...FIRST, CallHistoryId: '11' }, OTHER, BEFORE];
  await clock.advance(5000);
  assert.equal(await pending, true);
  assert.deepEqual(ids(), ['8', '6'], 'only the entry of the call is removed');
});

test('historyIds: an empty history is not an unknown one', async () => {
  const { mock, clock } = await setup([]);
  const read = historyIds();
  await clock.advance(0);
  assert.deepEqual(await read, []);
  mock.failCommand('callhistory get');
  const failed = historyIds();
  await clock.advance(0);
  assert.equal(await failed, undefined);
});
