import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { boot, cleanupAll, captureConsole, callsText } from './helpers.js';
import { message } from '../support/macro-harness.js';

const { createBus, TOPICS } = await import('../../macros/shared/bus.js');
const { createLogger } = await import('../../macros/shared/log.js');

let capture;
afterEach(() => {
  capture?.restore();
  cleanupAll();
});

async function setup(from = 'Alpha') {
  capture = captureConsole();
  const booted = await boot();
  const bus = createBus({ from, log: createLogger(from) });
  return { ...booted, bus };
}

const envelope = (from, topic, data) => JSON.stringify({ v: 1, from, topic, data });
const sent = (mock) => mock.recordsOf('message send').map(r => JSON.parse(r.args.Text));

test('the topics are exported', () => {
  assert.deepEqual(TOPICS, { USB_MODE: 'usb-mode/state', PRIVACY: 'privacy/state', ROOM_RESET: 'room-reset/done', ROOM_RESET_REQUEST: 'room-reset/request', SCHEDULER_REBOOT: 'scheduler/reboot', ROOM_OCCUPIED: 'room/occupied', TRACKING_SET: 'camera/tracking-set' });
});

test('a message from another macro is delivered with its sender, own messages are ignored', async () => {
  const { mock, clock, bus } = await setup();
  const received = [];
  bus.subscribe('t', (data, from) => received.push([data, from]));
  bus.start();
  message(mock, envelope('Beta', 't', { a: 1 }));
  message(mock, envelope('Alpha', 't', { a: 2 }));
  message(mock, envelope('Beta', 'other', { a: 3 }));
  await clock.advance(0);
  assert.deepEqual(received, [[{ a: 1 }, 'Beta']]);
  assert.deepEqual(mock.unhandled, []);
});

test('publish sends the envelope and the own echo is not delivered', async () => {
  const { mock, clock, bus } = await setup();
  const received = [];
  bus.subscribe('t', data => received.push(data));
  bus.start();
  assert.equal(await bus.publish('t', { x: 'y' }), true);
  await clock.advance(0);
  assert.deepEqual(sent(mock), [{ v: 1, from: 'Alpha', topic: 't', data: { x: 'y' } }]);
  assert.deepEqual(received, []);
});

test('unsubscribe stops the delivery', async () => {
  const { mock, clock, bus } = await setup();
  const received = [];
  const off = bus.subscribe('t', data => received.push(data));
  bus.start();
  message(mock, envelope('Beta', 't', 1));
  off();
  message(mock, envelope('Beta', 't', 2));
  await clock.advance(0);
  assert.deepEqual(received, [1]);
});

test('unsubscribe removes only its own subscription when a function is subscribed twice', async () => {
  const { mock, clock, bus } = await setup();
  const received = [];
  const handler = data => received.push(data);
  const first = bus.subscribe('t', handler);
  bus.subscribe('t', handler);
  bus.start();
  first();
  first();
  message(mock, envelope('Beta', 't', 1));
  await clock.advance(0);
  assert.deepEqual(received, [1], 'the other subscription still delivers');
});

test('garbage and foreign strings are ignored', async () => {
  const { mock, clock, bus } = await setup();
  const received = [];
  bus.subscribe('t', data => received.push(data));
  bus.start();
  for (const text of [
    'hello', '', '{not json', '[1,2]', '123', 'null', '{}',
    JSON.stringify({ v: 2, from: 'Beta', topic: 't', data: 1 }),
    JSON.stringify({ from: 'Beta', topic: 't', data: 2 }),
    JSON.stringify({ v: 1, from: 'Beta', data: 3 }),
    JSON.stringify({ v: 1, topic: 't', data: 4 })
  ]) {
    message(mock, text);
  }
  mock.emit('Message Send', {});
  mock.emit('Message Send', undefined);
  await clock.advance(0);
  assert.deepEqual(received, []);
  assert.deepEqual(mock.unhandled, []);
});

test('a failing handler is logged, the others still run', async () => {
  const { mock, clock, bus } = await setup();
  const received = [];
  bus.subscribe('t', () => { throw new Error('sync boom'); });
  bus.subscribe('t', () => Promise.reject(new Error('async boom')));
  bus.subscribe('t', data => received.push(data));
  bus.start();
  message(mock, envelope('Beta', 't', 5));
  await clock.advance(0);
  assert.deepEqual(received, [5]);
  const text = callsText(capture.calls.filter(c => c.level === 'error'));
  assert.match(text, /sync boom/);
  assert.match(text, /async boom/);
  assert.deepEqual(mock.unhandled, []);
});

test('a retained topic is published on start and answers a query', async () => {
  const { mock, clock, bus } = await setup();
  let state = { mode: 'usb' };
  bus.retain(TOPICS.USB_MODE, async () => state);
  bus.start();
  await clock.advance(0);
  assert.deepEqual(sent(mock), [{ v: 1, from: 'Alpha', topic: 'usb-mode/state', data: { mode: 'usb' } }]);

  state = { mode: 'normal' };
  message(mock, envelope('Beta', '$query', { topic: TOPICS.USB_MODE }));
  message(mock, envelope('Beta', '$query', { topic: 'unknown/topic' }));
  await clock.advance(0);
  assert.deepEqual(sent(mock).slice(1), [{ v: 1, from: 'Alpha', topic: 'usb-mode/state', data: { mode: 'normal' } }]);
});

test('query resolves the first answer for the topic', async () => {
  const { mock, clock, bus } = await setup();
  bus.start();
  const answer = bus.query('privacy/state', 2000);
  await clock.advance(0);
  assert.deepEqual(sent(mock), [{ v: 1, from: 'Alpha', topic: '$query', data: { topic: 'privacy/state' } }]);
  message(mock, envelope('Beta', 'other', 1));
  message(mock, envelope('Beta', 'privacy/state', { on: true }));
  message(mock, envelope('Gamma', 'privacy/state', { on: false }));
  assert.deepEqual(await answer, { on: true });
  assert.equal(clock.pending(), 0);
});

test('two macros on one device answer each other', async () => {
  const { mock, clock, bus } = await setup('Alpha');
  const other = createBus({ from: 'Beta', log: createLogger('Beta') });
  other.retain('privacy/state', () => ({ on: true }));
  other.start();
  bus.start();
  await clock.advance(0);
  assert.deepEqual(await bus.query('privacy/state'), { on: true });
  assert.deepEqual(mock.unhandled, []);
});

test('query times out to undefined', async () => {
  const { mock, clock, bus } = await setup();
  bus.start();
  let result = 'pending';
  bus.query('nobody/answers', 2000).then((value) => { result = value; });
  await clock.advance(1999);
  assert.equal(result, 'pending');
  await clock.advance(1);
  assert.equal(result, undefined);
  assert.deepEqual(mock.unhandled, []);
});

test('a message above 255 characters is not sent', async () => {
  const { mock, clock, bus } = await setup();
  assert.equal(await bus.publish('big', 'x'.repeat(300)), false);
  await clock.advance(0);
  assert.deepEqual(sent(mock), []);
  assert.match(callsText(capture.calls.filter(c => c.level === 'warn')), /exceed 255/);
  const text = JSON.stringify({ v: 1, from: 'Alpha', topic: 'edge', data: '' });
  assert.equal(await bus.publish('edge', 'x'.repeat(255 - text.length)), true);
  assert.equal(sent(mock).length, 1);
});

test('a failing Message Send is logged and resolves false', async () => {
  const { mock, bus } = await setup();
  mock.failCommand('Message Send', new Error('refused'));
  assert.equal(await bus.publish('t', 1), false);
  assert.match(callsText(capture.calls.filter(c => c.level === 'warn')), /refused/);
  assert.deepEqual(mock.unhandled, []);
});

test('publish resolves false when the data cannot be stringified', async () => {
  const { mock, bus } = await setup();
  const circular = {};
  circular.self = circular;
  assert.equal(await bus.publish('t', circular), false);
  assert.equal(await bus.publish('t', 10n), false);
  assert.deepEqual(sent(mock), []);
  assert.deepEqual(mock.unhandled, []);
});

test('a received text above 4096 characters is ignored before it is parsed', async () => {
  const { mock, clock, bus } = await setup();
  const received = [];
  bus.subscribe('t', data => received.push(data));
  bus.start();
  const parse = JSON.parse;
  let parsed = 0;
  JSON.parse = (...args) => { parsed++; return parse(...args); };
  try {
    message(mock, envelope('Beta', 't', 'x'.repeat(5000)));
    await clock.advance(0);
    assert.equal(parsed, 0);
    message(mock, envelope('Beta', 't', 'x'.repeat(1000)));
    await clock.advance(0);
  } finally {
    JSON.parse = parse;
  }
  assert.equal(received.length, 1);
});

test('an envelope with a __proto__ key at any depth is dropped', async () => {
  const { mock, clock, bus } = await setup();
  const received = [];
  bus.subscribe('t', data => received.push(data));
  bus.start();
  message(mock, '{"v":1,"from":"Beta","topic":"t","data":{"__proto__":{"admin":true}}}');
  message(mock, '{"v":1,"from":"Beta","topic":"t","data":{"a":[{"b":{"__proto__":1}}]}}');
  message(mock, envelope('Beta', 't', { fine: { proto: 1 } }));
  await clock.advance(0);
  assert.deepEqual(received, [{ fine: { proto: 1 } }]);
  assert.equal({}.admin, undefined);
});

test('a query for a retained topic is answered at most once per second', async () => {
  const { mock, clock, bus } = await setup();
  bus.retain('t/state', () => 1);
  bus.start();
  await clock.advance(0);
  assert.equal(sent(mock).length, 1);
  for (let i = 0; i < 5; i++) message(mock, envelope('Beta', '$query', { topic: 't/state' }));
  await clock.advance(0);
  assert.equal(sent(mock).length, 2);
  await clock.advance(1000);
  message(mock, envelope('Beta', '$query', { topic: 't/state' }));
  await clock.advance(0);
  assert.equal(sent(mock).length, 3);
});

test('a query inside the interval is not dropped: it is answered once when the interval is over', async () => {
  //A macro that subscribes after the first answer (a restart of all macros) must still learn the state
  const { mock, clock, bus } = await setup();
  bus.retain('t/state', () => ({ active: true }));
  bus.start();
  await clock.advance(0);
  message(mock, envelope('Beta', '$query', { topic: 't/state' }));
  await clock.advance(0);
  assert.equal(sent(mock).length, 2);
  await clock.advance(400);
  message(mock, envelope('Gamma', '$query', { topic: 't/state' }));
  message(mock, envelope('Delta', '$query', { topic: 't/state' }));
  await clock.advance(599);
  assert.equal(sent(mock).length, 2);
  await clock.advance(1);
  assert.equal(sent(mock).length, 3);
  assert.deepEqual(sent(mock)[2], { v: 1, from: 'Alpha', topic: 't/state', data: { active: true } });
  await clock.advance(5000);
  assert.equal(sent(mock).length, 3);
});
