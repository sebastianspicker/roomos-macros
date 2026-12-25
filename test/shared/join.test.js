import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { boot, settle, cleanupAll } from './helpers.js';

const { createJoin } = await import('../../macros/shared/join.js');

afterEach(cleanupAll);

const quietLog = () => {
  const entries = [];
  const add = (e) => entries.push(e);
  return { entries, debug: add, info: add, warn: add, error: add };
};
const logText = (log) => JSON.stringify(log.entries, (key, value) => (value instanceof Error ? `${value.name}: ${value.message}` : value));

//The device reports the calls as Status Call, the mock's own Dial only counts them
const setCalls = (mock, calls) => mock.setStatus('Call', calls.map((call) => ({ CallType: 'Video', Status: 'Connected', ...call })));
const endCall = async (mock, id = '1', cause = { CauseType: 'RemoteDisconnect' }) => {
  setCalls(mock, []);
  mock.emit('CallDisconnect', { CallId: id, ...cause });
  await settle(mock);
};
const dtmf = (mock) => mock.commandsOf('call dtmfsend').map((c) => c.args);

//Returns the callbacks of a dial as a list of what happened
function recorder() {
  const events = [];
  return {
    events,
    callbacks: {
      onConnected: (...args) => events.push(['connected', ...args]),
      onFailed: (...args) => events.push(['failed', ...args]),
      onDisconnected: (...args) => events.push(['disconnected', ...args])
    }
  };
}

async function setup({ timeouts, ...options } = {}) {
  const run = await boot(options);
  const log = quietLog();
  const join = createJoin({ log, timeouts });
  return { ...run, join, log };
}

test('dial resolves { ok, callId } and onConnected follows when Status Call turns Connected', async () => {
  const { mock, join } = await setup();
  const { events, callbacks } = recorder();
  const result = await join.dial({ number: '123@zoomcrc.com', callType: 'Video', ...callbacks });
  assert.deepEqual(result, { ok: true, callId: '1' });
  assert.deepEqual(mock.recordsOf('dial').map((r) => r.args), [{ Number: '123@zoomcrc.com', CallType: 'Video' }]);
  setCalls(mock, [{ id: '1', Status: 'Dialling', RemoteNumber: '123@zoomcrc.com' }]);
  await settle(mock);
  assert.deepEqual(events, []);
  setCalls(mock, [{ id: '1', Status: 'Connected', RemoteNumber: '123@zoomcrc.com' }]);
  await settle(mock);
  assert.deepEqual(events, [['connected', '1']]);
});

test('dial without a call type sends the number only', async () => {
  const { mock, join } = await setup();
  await join.dial({ number: '123@zoomcrc.com' });
  assert.deepEqual(mock.recordsOf('dial').map((r) => r.args), [{ Number: '123@zoomcrc.com' }]);
});

test('a call that ends before it connected calls onFailed("disconnected", cause)', async () => {
  const { mock, join } = await setup();
  const { events, callbacks } = recorder();
  await join.dial({ number: '1@zoomcrc.com', ...callbacks });
  setCalls(mock, [{ id: '1', Status: 'Dialling' }]);
  await settle(mock);
  await endCall(mock, '1', { CauseType: 'LocalDisconnect' });
  assert.equal(events.length, 1);
  assert.equal(events[0][0], 'failed');
  assert.equal(events[0][1], 'disconnected');
  assert.equal(events[0][2].CauseType, 'LocalDisconnect');
});

test('a call that ends after it connected calls onDisconnected(callId, cause)', async () => {
  const { mock, join } = await setup();
  const { events, callbacks } = recorder();
  await join.dial({ number: '1@zoomcrc.com', ...callbacks });
  setCalls(mock, [{ id: '1' }]);
  await settle(mock);
  await endCall(mock, '1', { CauseType: 'RemoteDisconnect' });
  assert.equal(events.length, 2);
  assert.deepEqual(events[0], ['connected', '1']);
  assert.equal(events[1][0], 'disconnected');
  assert.equal(events[1][1], '1');
  assert.equal(events[1][2].CauseType, 'RemoteDisconnect');
});

test('a call that vanishes from Status Call without an event ends the dial, the cause is undefined', async () => {
  const { mock, join } = await setup();
  const { events, callbacks } = recorder();
  await join.dial({ number: '1@zoomcrc.com', ...callbacks });
  setCalls(mock, [{ id: '1' }]);
  await settle(mock);
  setCalls(mock, []);
  await settle(mock);
  assert.deepEqual(events, [['connected', '1'], ['disconnected', '1', undefined]]);
});

test('a second dial is rejected with DIAL_BUSY until the first is connected', async () => {
  const { mock, join } = await setup();
  await join.dial({ number: '1@zoomcrc.com' });
  await assert.rejects(join.dial({ number: '2@zoomcrc.com' }), { code: 'DIAL_BUSY' });
  assert.equal(mock.recordsOf('dial').length, 1);
  setCalls(mock, [{ id: '1' }]);
  await settle(mock);
  await join.dial({ number: '3@zoomcrc.com' });
  assert.equal(mock.recordsOf('dial').length, 2);
});

test('DIAL_BUSY also holds while the answer of Dial is awaited', async () => {
  const { mock, join } = await setup();
  const hold = mock.hold('dial');
  const first = join.dial({ number: '1@zoomcrc.com' });
  await settle(mock);
  await assert.rejects(join.dial({ number: '2@zoomcrc.com' }), { code: 'DIAL_BUSY' });
  hold.release();
  assert.deepEqual(await first, { ok: true, callId: '1' });
});

test('a dial that the device refuses resolves { ok: false } and calls onFailed("refused", error)', async () => {
  const { mock, join } = await setup();
  const { events, callbacks } = recorder();
  const error = new Error('Dial is not allowed');
  mock.failCommand('dial', error, { times: 1 });
  const result = await join.dial({ number: '1@zoomcrc.com', ...callbacks });
  assert.deepEqual(result, { ok: false, callId: undefined });
  assert.deepEqual(events, [['failed', 'refused', error]]);
  //the refusal frees the engine for the next dial
  await join.dial({ number: '2@zoomcrc.com' });
  assert.equal(mock.recordsOf('dial').length, 1);
});

test('a Dial that times out keeps the engine busy and follows a call that shows up in the grace period', async () => {
  const { mock, clock, join } = await setup({ timeouts: { command: 1000, grace: 3000 } });
  const { events, callbacks } = recorder();
  mock.hold('dial');
  const pending = join.dial({ number: '1@zoomcrc.com', ...callbacks });
  await clock.advance(1000);
  //a second tap while the first dial is unclear does not dial twice
  await assert.rejects(join.dial({ number: '1@zoomcrc.com' }), { code: 'DIAL_BUSY' });
  setCalls(mock, [{ id: '7', Status: 'Dialling', RemoteNumber: '1@zoomcrc.com' }]);
  await clock.advance(1500);
  assert.deepEqual(await pending, { ok: true, callId: '7' });
  assert.deepEqual(events, []);
  setCalls(mock, [{ id: '7', Status: 'Connected', RemoteNumber: '1@zoomcrc.com' }]);
  await settle(mock);
  assert.deepEqual(events, [['connected', '7']]);
  //the call is tracked: the DTMF follows it
  const sent = join.afterConnect('7', '1234#', 100);
  await clock.advance(200);
  assert.equal(await sent, true);
  assert.deepEqual(dtmf(mock).map((d) => d.DTMFString), ['1234#']);
});

test('a Dial that times out and brings no call in the grace period fails, then the engine is free', async () => {
  const { mock, clock, join, log } = await setup({ timeouts: { command: 1000, grace: 3000 } });
  const { events, callbacks } = recorder();
  const hold = mock.hold('dial');
  const pending = join.dial({ number: '1@zoomcrc.com', ...callbacks });
  await clock.advance(1000);
  await assert.rejects(join.dial({ number: '2@zoomcrc.com' }), { code: 'DIAL_BUSY' });
  await clock.advance(5000);
  hold.release();
  assert.deepEqual(await pending, { ok: false, callId: undefined });
  assert.equal(events.length, 1);
  assert.deepEqual(events[0].slice(0, 2), ['failed', 'refused']);
  assert.match(logText(log), /timed out and no call appeared/);
  await join.dial({ number: '3@zoomcrc.com' });
});

test('a call that does not connect within limits.connect calls onFailed("timeout") once and frees the engine', async () => {
  const { mock, clock, join } = await setup({ timeouts: { connect: 30000 } });
  const { events, callbacks } = recorder();
  await join.dial({ number: '1@zoomcrc.com', ...callbacks });
  setCalls(mock, [{ id: '1', Status: 'Dialling' }]);
  await settle(mock);
  await clock.advance(29999);
  assert.deepEqual(events, []);
  await clock.advance(1);
  assert.deepEqual(events, [['failed', 'timeout']]);
  await join.dial({ number: '2@zoomcrc.com' });
  //a call that connects late is not reported to the abandoned dial
  setCalls(mock, [{ id: '1', Status: 'Connected' }]);
  await settle(mock);
  assert.deepEqual(events, [['failed', 'timeout']]);
});

test('a call that does not connect within limits.connect is hung up; a late Connected does not run onConnected', async () => {
  const { mock, clock, join } = await setup({ timeouts: { connect: 30000 } });
  const { events, callbacks } = recorder();
  await join.dial({ number: '1@zoomcrc.com', ...callbacks });
  setCalls(mock, [{ id: '1', Status: 'Dialling' }]);
  await settle(mock);
  await clock.advance(29999);
  assert.deepEqual(mock.recordsOf('call disconnect'), []);
  await clock.advance(1);
  await settle(mock);
  assert.deepEqual(mock.recordsOf('call disconnect').map((r) => r.args), [{ CallId: 1 }]);
  setCalls(mock, [{ id: '1', Status: 'Connected' }]);
  await settle(mock);
  assert.deepEqual(events, [['failed', 'timeout']]);
});

test('a failed hang-up after the timeout is logged without the number', async () => {
  const { mock, clock, join, log } = await setup({ timeouts: { connect: 30000 } });
  mock.failCommand('Call Disconnect', new Error('Disconnect of 1234@zoomcrc.com refused'));
  const { events, callbacks } = recorder();
  await join.dial({ number: '1234@zoomcrc.com', ...callbacks });
  await clock.advance(30000);
  await settle(mock);
  assert.deepEqual(events, [['failed', 'timeout']]);
  assert.match(logText(log), /hung up/);
  assert.equal(logText(log).includes('1234'), false);
});

test('a dial whose answer has no CallId is not hung up after the timeout', async () => {
  const { mock, clock, join } = await setup({ timeouts: { connect: 30000 }, extraCommands: { dial: () => ({}) } });
  const { events, callbacks } = recorder();
  await join.dial({ number: '1@zoomcrc.com', ...callbacks });
  await clock.advance(30000);
  await settle(mock);
  assert.deepEqual(events, [['failed', 'timeout']]);
  assert.deepEqual(mock.recordsOf('call disconnect'), []);
});

test('a dial whose answer has no CallId takes the first new call', async () => {
  const { mock, join } = await setup({ extraCommands: { dial: (args, _body, api) => { api.mock.records.push({ kind: 'dial', args }); return {}; } } });
  const { events, callbacks } = recorder();
  setCalls(mock, [{ id: '2', RemoteNumber: 'old@example.com' }]);
  await settle(mock);
  join.watchCalls({ match: () => true });
  await settle(mock);
  const result = await join.dial({ number: '1@zoomcrc.com', ...callbacks });
  assert.deepEqual(result, { ok: true, callId: undefined });
  //the call that was there before is not the dial's
  assert.deepEqual(events, []);
  setCalls(mock, [{ id: '2' }, { id: '7', Status: 'Dialling' }]);
  await settle(mock);
  setCalls(mock, [{ id: '2' }, { id: '7', Status: 'Connected' }]);
  await settle(mock);
  assert.deepEqual(events, [['connected', '7']]);
});

test('a CallDisconnect event that arrives before the answer of Dial ends the dial', async () => {
  const { mock, join } = await setup();
  const { events, callbacks } = recorder();
  const hold = mock.hold('dial');
  const pending = join.dial({ number: '1@zoomcrc.com', ...callbacks });
  await settle(mock);
  mock.emit('CallDisconnect', { CallId: '1', CauseType: 'RemoteDisconnect' });
  await settle(mock);
  hold.release();
  assert.deepEqual(await pending, { ok: true, callId: '1', ended: true });
  await settle(mock);
  assert.equal(events.length, 1);
  assert.equal(events[0][0], 'failed');
  assert.equal(events[0][1], 'disconnected');
  assert.equal(events[0][2].CauseType, 'RemoteDisconnect');
  //the engine is free again
  await join.dial({ number: '2@zoomcrc.com' });
});

test('sendDtmf sends one sequence at a time, in order', async () => {
  const { mock, join } = await setup();
  const hold = mock.hold('call dtmfsend');
  const first = join.sendDtmf('1', '*11');
  const second = join.sendDtmf('1', '*22');
  await settle(mock);
  assert.equal(hold.arrivals, 1);
  assert.deepEqual(dtmf(mock), [{ CallId: 1, DTMFString: '*11' }]);
  hold.release();
  assert.deepEqual(await Promise.all([first, second]), [true, true]);
  assert.deepEqual(dtmf(mock), [{ CallId: 1, DTMFString: '*11' }, { CallId: 1, DTMFString: '*22' }]);
});

test('sendDtmf with feedback "Silent" sends it again without Feedback when the device refuses it', async () => {
  const { mock, join } = await setup();
  const tries = [];
  mock.failCommand('call dtmfsend', new Error('Unknown argument Feedback'), {
    times: 1, match: (args) => { tries.push({ ...args }); return args.Feedback === 'Silent'; }
  });
  assert.equal(await join.sendDtmf('1', '*11', { feedback: 'Silent' }), true);
  assert.deepEqual(tries, [{ CallId: 1, DTMFString: '*11', Feedback: 'Silent' }]);
  //the second try is the same command without the argument
  assert.equal(mock.commandsOf('call dtmfsend').length, 2);
  assert.deepEqual(mock.recordsOf('call dtmfsend').map((r) => r.args), [{ CallId: 1, DTMFString: '*11' }]);
});

test('sendDtmf without feedback is sent once and a refusal resolves false', async () => {
  const { mock, join } = await setup();
  mock.failCommand('call dtmfsend', new Error('refused'));
  assert.equal(await join.sendDtmf('1', '*11'), false);
  assert.equal(mock.commandsOf('call dtmfsend').length, 1);
  assert.equal('Feedback' in mock.commandsOf('call dtmfsend')[0].args, false);
});

test('sendDtmf never rejects, also when both tries fail, and the next one is sent', async () => {
  const { mock, join } = await setup();
  mock.failCommand('call dtmfsend', new Error('refused'), { times: 2 });
  assert.equal(await join.sendDtmf('1', '*11', { feedback: 'Silent' }), false);
  assert.equal(mock.commandsOf('call dtmfsend').length, 2);
  assert.equal(await join.sendDtmf('1', '*22'), true);
});

test('sendDtmf: before() runs first, after() gets its result, also when the send failed or before() threw', async () => {
  const { mock, join } = await setup();
  const order = [];
  const options = {
    before: async () => { order.push('before'); return { volume: 40 }; },
    after: async (context) => { order.push(['after', context]); }
  };
  assert.equal(await join.sendDtmf('1', '*11', options), true);
  assert.deepEqual(order, ['before', ['after', { volume: 40 }]]);

  order.length = 0;
  mock.failCommand('call dtmfsend', new Error('refused'), { times: 1 });
  assert.equal(await join.sendDtmf('1', '*11', options), false);
  assert.deepEqual(order, ['before', ['after', { volume: 40 }]]);

  order.length = 0;
  const broken = { before: async () => { throw new Error('no volume'); }, after: async (context) => { order.push(['after', context]); } };
  assert.equal(await join.sendDtmf('1', '*11', broken), true);
  assert.deepEqual(order, [['after', undefined]]);

  const brokenAfter = { after: async () => { throw new Error('cannot restore'); } };
  assert.equal(await join.sendDtmf('1', '*11', brokenAfter), true);
});

test('the DTMF sequence is never logged', async () => {
  const { mock, join, log } = await setup();
  mock.failCommand('call dtmfsend', new Error('refused'), { times: 3 });
  await join.sendDtmf('1', '*9876543', { feedback: 'Silent' });
  await join.sendDtmf('1', '*9876543');
  await join.sendDtmf('1', '*9876543', { feedback: 'Silent' });
  assert.ok(log.entries.length > 0, 'the failures are logged');
  assert.equal(logText(log).includes('9876543'), false);
});

test('a dial error that quotes an alphanumeric passcode dial string logs neither the passcode nor the domain', async () => {
  const { mock, join, log } = await setup();
  const number = '123456789.AbC9@zoomcrc.com';
  mock.failCommand('dial', new Error(`Invalid number ${number} (user 123456789.AbC9)`), { times: 1 });
  await join.dial({ number });
  assert.ok(log.entries.length > 0, 'the refusal is logged');
  const text = logText(log);
  assert.equal(text.includes('AbC9'), false);
  assert.equal(text.includes('zoomcrc'), false);
  assert.equal(text.includes('123456789'), false);
});

test('a DTMF error that quotes the sequence logs no part of it', async () => {
  const { mock, join, log } = await setup();
  mock.failCommand('call dtmfsend', new Error('Bad DTMFString xYz*7#AbC'), { times: 1 });
  await join.sendDtmf('1', 'xYz*7#AbC');
  assert.ok(log.entries.length > 0, 'the failure is logged');
  const text = logText(log);
  assert.equal(text.includes('xYz'), false);
  assert.equal(text.includes('AbC'), false);
});

test('afterConnect sends the sequence delayMs after the call connected', async () => {
  const { mock, clock, join } = await setup();
  await join.dial({ number: '1@zoomcrc.com' });
  let result;
  const pending = join.afterConnect('1', '1234#', 2000).then((value) => { result = value; });
  setCalls(mock, [{ id: '1', Status: 'Dialling' }]);
  await settle(mock);
  assert.equal(dtmf(mock).length, 0);
  setCalls(mock, [{ id: '1', Status: 'Connected' }]);
  await settle(mock);
  await clock.advance(1999);
  assert.equal(dtmf(mock).length, 0);
  await clock.advance(1);
  await pending;
  assert.equal(result, true);
  assert.deepEqual(dtmf(mock), [{ CallId: 1, DTMFString: '1234#' }]);
});

test('afterConnect counts the delay from now when the call is connected already', async () => {
  const { mock, clock, join } = await setup();
  await join.dial({ number: '1@zoomcrc.com' });
  setCalls(mock, [{ id: '1' }]);
  await settle(mock);
  const pending = join.afterConnect('1', '55', 1000);
  await clock.advance(999);
  assert.equal(dtmf(mock).length, 0);
  await clock.advance(1);
  assert.equal(await pending, true);
  assert.equal(dtmf(mock).length, 1);
});

test('afterConnect resolves false when the call ends before it connected, and nothing is sent', async () => {
  const { mock, clock, join } = await setup();
  await join.dial({ number: '1@zoomcrc.com' });
  const pending = join.afterConnect('1', '1234#', 2000);
  setCalls(mock, [{ id: '1', Status: 'Dialling' }]);
  await settle(mock);
  await endCall(mock);
  assert.equal(await pending, false);
  await clock.advance(5000);
  assert.equal(dtmf(mock).length, 0);
});

test('afterConnect resolves false when the call ends during the delay', async () => {
  const { mock, clock, join } = await setup();
  await join.dial({ number: '1@zoomcrc.com' });
  setCalls(mock, [{ id: '1' }]);
  await settle(mock);
  const pending = join.afterConnect('1', '1234#', 2000);
  await clock.advance(1000);
  await endCall(mock);
  assert.equal(await pending, false);
  await clock.advance(5000);
  assert.equal(dtmf(mock).length, 0);
});

test('afterConnect resolves false for a call that is unknown', async () => {
  const { mock, join } = await setup();
  assert.equal(await join.afterConnect('9', '1234#', 0), false);
  assert.equal(dtmf(mock).length, 0);
});

test('watchCalls delivers a call that was connected before the watch, once', async () => {
  const { mock, join } = await setup();
  const seen = [];
  setCalls(mock, [{ id: '4', RemoteNumber: '123@zoomcrc.com', CallType: 'Video' }]);
  await settle(mock);
  join.watchCalls({ match: () => true, onConnected: (call) => seen.push(call) });
  await settle(mock);
  assert.deepEqual(seen, [{ callId: '4', remoteNumber: '123@zoomcrc.com', callType: 'Video' }]);
  //a status change of the same call does not deliver it again
  setCalls(mock, [{ id: '4', RemoteNumber: '123@zoomcrc.com', CallType: 'Video', Direction: 'Outgoing' }]);
  await settle(mock);
  assert.equal(seen.length, 1);
});

test('watchCalls delivers a call that was placed elsewhere and follows its end', async () => {
  const { mock, join } = await setup();
  const seen = [];
  join.watchCalls({
    match: () => true,
    onConnected: (call) => seen.push(['connected', call.callId]),
    onDisconnected: (call) => seen.push(['disconnected', call.callId, call.remoteNumber])
  });
  await settle(mock);
  setCalls(mock, [{ id: '3', RemoteNumber: 'a@zoomcrc.com', Status: 'Dialling' }]);
  await settle(mock);
  assert.deepEqual(seen, []);
  setCalls(mock, [{ id: '3', RemoteNumber: 'a@zoomcrc.com' }]);
  await settle(mock);
  await endCall(mock, '3');
  assert.deepEqual(seen, [['connected', '3'], ['disconnected', '3', 'a@zoomcrc.com']]);
});

test('watchCalls: the match filter decides, a call that never connected has no onDisconnected', async () => {
  const { mock, join } = await setup();
  const seen = [];
  join.watchCalls({
    match: (number) => number.endsWith('@zoomcrc.com'),
    onConnected: (call) => seen.push(['connected', call.callId]),
    onDisconnected: (call) => seen.push(['disconnected', call.callId])
  });
  await settle(mock);
  setCalls(mock, [{ id: '1', RemoteNumber: 'x@example.com' }, { id: '2', RemoteNumber: 'y@zoomcrc.com', Status: 'Ringing' }]);
  await settle(mock);
  assert.deepEqual(seen, []);
  await endCall(mock, '2');
  assert.deepEqual(seen, []);
  setCalls(mock, [{ id: '1', RemoteNumber: 'x@example.com' }, { id: '5', RemoteNumber: 'y@zoomcrc.com' }]);
  await settle(mock);
  assert.deepEqual(seen, [['connected', '5']]);
});

test('watchCalls: match gets the call id as second argument', async () => {
  const { mock, join } = await setup();
  const args = [];
  join.watchCalls({ match: (number, callId) => { args.push([number, callId]); return false; } });
  await settle(mock);
  setCalls(mock, [{ id: '7', RemoteNumber: 'a@example.com' }]);
  await settle(mock);
  assert.deepEqual(args.at(-1), ['a@example.com', '7']);
});

test('the function that watchCalls returns stops the watch', async () => {
  const { mock, join } = await setup();
  const seen = [];
  const stop = join.watchCalls({
    match: () => true,
    onConnected: (call) => seen.push(call.callId),
    onDisconnected: (call) => seen.push(`ended ${call.callId}`)
  });
  await settle(mock);
  setCalls(mock, [{ id: '1' }]);
  await settle(mock);
  assert.deepEqual(seen, ['1']);
  stop();
  stop();
  setCalls(mock, [{ id: '1' }, { id: '2' }]);
  await settle(mock);
  assert.deepEqual(seen, ['1']);
  //A call it saw before the stop ends without telling it either
  await endCall(mock, '1');
  assert.deepEqual(seen, ['1']);
});

test('a callback that throws is logged and does not stop the engine', async () => {
  const { mock, join, log } = await setup();
  const seen = [];
  join.watchCalls({ match: () => true, onConnected: () => { throw new Error('boom'); } });
  join.watchCalls({ match: () => true, onConnected: (call) => seen.push(call.callId) });
  await settle(mock);
  setCalls(mock, [{ id: '1' }]);
  await settle(mock);
  assert.deepEqual(seen, ['1']);
  assert.match(logText(log), /boom/);
});

test('a call that is linked through Status Call and vanishes before the answer of Dial ends the dial once, with no timeout', async () => {
  const { mock, clock, join } = await setup({ timeouts: { connect: 30000 } });
  const { events, callbacks } = recorder();
  const hold = mock.hold('dial');
  const pending = join.dial({ number: '1@zoomcrc.com', ...callbacks });
  await settle(mock);
  setCalls(mock, [{ id: '1', Status: 'Dialling' }]);
  await settle(mock);
  setCalls(mock, []);
  await settle(mock);
  assert.equal(events.length, 1);
  assert.deepEqual(events[0].slice(0, 2), ['failed', 'disconnected']);
  hold.release();
  assert.deepEqual(await pending, { ok: true, callId: '1', ended: true });
  const after = join.afterConnect('1', '12', 0);
  await clock.advance(31000);
  assert.equal(events.length, 1, 'no timeout and no second onFailed');
  assert.equal(await after, false);
  //the engine is free
  await join.dial({ number: '2@zoomcrc.com' });
});

test('a call that connected before the answer of Dial is linked: onConnected once, no hang-up at the timeout, watchers once', async () => {
  const { mock, clock, join } = await setup();
  const { events, callbacks } = recorder();
  const seen = [];
  join.watchCalls({ match: () => true, onConnected: (call) => seen.push(call.callId) });
  const hold = mock.hold('dial');
  const pending = join.dial({ number: '123@zoomcrc.com', ...callbacks });
  await settle(mock);
  //two new calls that do not match the number: none is adopted before the answer
  setCalls(mock, [{ id: '1', RemoteNumber: 'room@zoomcrc.com' }, { id: '9', RemoteNumber: 'other@example.com' }]);
  await settle(mock);
  assert.deepEqual(events, []);
  hold.release();
  assert.deepEqual(await pending, { ok: true, callId: '1' });
  await settle(mock);
  assert.deepEqual(events, [['connected', '1']]);
  await clock.advance(120000);
  await settle(mock);
  assert.deepEqual(mock.recordsOf('call disconnect'), []);
  assert.deepEqual(events, [['connected', '1']]);
  assert.deepEqual(seen.sort(), ['1', '9']);
});

test('an adopted uncertain call is not hung up at the timeout', async () => {
  const { mock, clock, join } = await setup({ timeouts: { connect: 30000 }, extraCommands: { dial: () => ({}) } });
  const { events, callbacks } = recorder();
  await join.dial({ number: '123@zoomcrc.com', ...callbacks });
  setCalls(mock, [{ id: '5', Status: 'Dialling', RemoteNumber: 'someone@example.com' }]);
  await settle(mock);
  await clock.advance(30000);
  await settle(mock);
  assert.deepEqual(events, [['failed', 'timeout']]);
  assert.deepEqual(mock.recordsOf('call disconnect'), []);
});

test('a call without a number is not taken as certain while another new call appeared: no hang-up at the timeout', async () => {
  const { mock, clock, join } = await setup({ timeouts: { connect: 30000 }, extraCommands: { dial: () => ({}) } });
  const { events, callbacks } = recorder();
  await join.dial({ number: '123@zoomcrc.com', ...callbacks });
  //an incoming call rings while the dialled one shows no number yet
  setCalls(mock, [{ id: '5', Status: 'Ringing', RemoteNumber: '' }, { id: '6', Status: 'Dialling', RemoteNumber: '' }]);
  await settle(mock);
  await clock.advance(30000);
  await settle(mock);
  assert.deepEqual(events, [['failed', 'timeout']]);
  assert.deepEqual(mock.recordsOf('call disconnect'), []);
});

test('a call whose number holds the dialled user part wins over a call without a number', async () => {
  const { mock, join } = await setup({ extraCommands: { dial: () => ({}) } });
  const { events, callbacks } = recorder();
  await join.dial({ number: '123@zoomcrc.com', ...callbacks });
  setCalls(mock, [{ id: '5', Status: 'Ringing', RemoteNumber: '' }, { id: '6', Status: 'Dialling', RemoteNumber: '123@zoomcrc.com' }]);
  await settle(mock);
  setCalls(mock, [{ id: '5', Status: 'Ringing', RemoteNumber: '' }, { id: '6', Status: 'Connected', RemoteNumber: '123@zoomcrc.com' }]);
  await settle(mock);
  assert.deepEqual(events, [['connected', '6']]);
});

test('a stale Status Call that still lists a call after its CallDisconnect event is ignored', async () => {
  const { mock, join } = await setup();
  const { events, callbacks } = recorder();
  const seen = [];
  join.watchCalls({ match: () => true, onConnected: (c) => seen.push(['c', c.callId]), onDisconnected: (c) => seen.push(['d', c.callId]) });
  await join.dial({ number: '1@zoomcrc.com', ...callbacks });
  setCalls(mock, [{ id: '1' }]);
  await settle(mock);
  //the event comes first, the status still lists the call as Connected
  mock.emit('CallDisconnect', { CallId: '1', CauseType: 'RemoteDisconnect' });
  await settle(mock);
  mock.setStatus('Call', [{ id: '1', Status: 'Connected', CallType: 'Video' }]);
  mock.emit('Status Call', {});
  await settle(mock);
  await join.refresh();
  assert.deepEqual(events.map((e) => e[0]), ['connected', 'disconnected']);
  assert.deepEqual(seen, [['c', '1'], ['d', '1']]);
  //once a read no longer lists the id, it can be used again
  setCalls(mock, []);
  await join.refresh();
  setCalls(mock, [{ id: '1' }]);
  await join.refresh();
  assert.deepEqual(seen, [['c', '1'], ['d', '1'], ['c', '1']]);
});

test('a match function that throws counts as no match and is logged', async () => {
  const { mock, join, log } = await setup();
  const seen = [];
  join.watchCalls({ match: () => { throw new Error('bad match'); }, onConnected: () => seen.push('x') });
  join.watchCalls({ match: () => true, onConnected: () => seen.push('y') });
  await settle(mock);
  setCalls(mock, [{ id: '1' }]);
  await settle(mock);
  assert.deepEqual(seen, ['y']);
  assert.match(logText(log), /bad match/);
});

test('a DTMF with Feedback Silent that timed out is not sent again', async () => {
  const { mock, clock, join } = await setup({ timeouts: { command: 1000 } });
  mock.hold('call dtmfsend');
  const result = join.sendDtmf('1', '*11', { feedback: 'Silent' });
  await clock.advance(3000);
  assert.equal(await result, false);
  assert.equal(mock.commandsOf('call dtmfsend').length, 1);
});

//*****[A dial while another call runs]*****/
const OLD = { id: '2', Status: 'Connected', RemoteNumber: 'old@example.test' };
const NUMBER = '123456@conf.example.test';

async function dialBeside(before, during, after) {
  const run = await setup({ extraCommands: { dial: () => ({ CallId: 7 }) } });
  const { events, callbacks } = recorder();
  setCalls(run.mock, before);
  await settle(run.mock);
  const hold = run.mock.hold('dial');
  const pending = run.join.dial({ number: NUMBER, ...callbacks });
  await settle(run.mock);
  for (const calls of during) {
    setCalls(run.mock, calls);
    await settle(run.mock);
  }
  hold.release();
  await run.clock.advance(10);
  const result = await pending;
  setCalls(run.mock, after);
  await settle(run.mock);
  return { events, result };
}

test('dial: a call that runs already is not taken for the new one while the answer is awaited', async () => {
  const { events, result } = await dialBeside([OLD], [[{ ...OLD, Status: 'OnHold' }], [OLD]], [OLD, { id: '7', RemoteNumber: NUMBER }]);
  assert.deepEqual(result, { ok: true, callId: '7' });
  assert.deepEqual(events, [['connected', '7']], 'certain: no second argument');
});

test('dial: the CallId of the answer makes a call certain that had no number, or another one, before the answer', async () => {
  for (const [before, shown] of [[[OLD], ''], [[], '+49 30 12']]) {
    const { events } = await dialBeside(before, [[...before, { id: '7', Status: 'Dialling', RemoteNumber: shown }]], [...before, { id: '7', RemoteNumber: shown }]);
    assert.deepEqual(events, [['connected', '7']], JSON.stringify(shown));
    cleanupAll();
  }
});

test('dial: a Status Call that does not answer holds up the first dial for 3 seconds at most', async () => {
  const { mock, clock, join } = await setup();
  mock.hangStatus('Call');
  const pending = join.dial({ number: NUMBER });
  await clock.advance(2400);
  assert.equal(mock.recordsOf('dial').length, 0, 'it waits for the running calls first');
  await clock.advance(600);
  assert.equal(mock.recordsOf('dial').length, 1);
  await clock.advance(60000);
  assert.equal((await pending).ok, true);
});

test('the call that is taken after a Dial that timed out stays uncertain: reported so, never hung up', async () => {
  const { mock, clock, join } = await setup({ timeouts: { command: 1000, grace: 3000, connect: 30000 } });
  for (const connects of [true, false]) {
    const { events, callbacks } = recorder();
    const hold = mock.hold('dial');
    const pending = join.dial({ number: '123@zoomcrc.com', ...callbacks });
    await settle(mock);
    //somebody calls in while the device does not answer
    setCalls(mock, [{ id: '9', Status: 'Ringing', RemoteNumber: 'someone@example.com' }]);
    await clock.advance(1000);
    await pending;
    if (connects) {
      setCalls(mock, [{ id: '9', Status: 'Connected', RemoteNumber: 'someone@example.com' }]);
      await settle(mock);
      assert.deepEqual(events, [['connected', '9', { certain: false }]]);
    } else {
      await clock.advance(30000);
      await settle(mock);
      assert.deepEqual(events, [['failed', 'timeout']]);
    }
    assert.deepEqual(mock.recordsOf('call disconnect'), []);
    hold.release();
    await endCall(mock, '9');
  }
});

test('a guessed call that connected before the device named another one: the dialled call is still reported', async () => {
  const { mock, join } = await setup();
  const { events, callbacks } = recorder();
  const hold = mock.hold('dial');
  const pending = join.dial({ number: '123@zoomcrc.com', ...callbacks });
  await settle(mock);
  setCalls(mock, [{ id: '9', RemoteNumber: 'someone@example.com' }]);
  await settle(mock);
  assert.deepEqual(events, [['connected', '9', { certain: false }]]);
  hold.release();
  assert.deepEqual(await pending, { ok: true, callId: '1' });
  setCalls(mock, [{ id: '9', RemoteNumber: 'someone@example.com' }, { id: '1', RemoteNumber: '123@zoomcrc.com' }]);
  await settle(mock);
  assert.deepEqual(events.at(-1), ['connected', '1']);
});
