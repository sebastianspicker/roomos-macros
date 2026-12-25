import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { boot, cleanupAll, captureConsole, callsText } from './helpers.js';

const { createBookings, parseBookings, currentBooking, nextBooking, followingBooking } = await import('../../macros/shared/bookings.js');
const { createLogger } = await import('../../macros/shared/log.js');

let capture;
afterEach(() => {
  capture?.restore();
  cleanupAll();
});

const MINUTE = 60000;
const NOW = '2026-10-21T08:00:00Z';
const at = (minutes) => new Date(Date.parse(NOW) + minutes * MINUTE).toISOString();
const booking = (startMinutes, endMinutes, Id = 'b', Title = 'Secret title') => ({ Id, Title, Time: { StartTime: at(startMinutes), EndTime: at(endMinutes) } });
const log = createLogger('Test');

async function setup({ bookings = [], extraCommands, options } = {}) {
  capture = captureConsole();
  const run = await boot({ now: NOW, bookings, extraCommands });
  const changes = [];
  const service = createBookings({ log, onChange: (snapshot) => changes.push(snapshot), ...options });
  await service.start();
  await run.clock.advance(0);
  return { ...run, service, changes };
}

test('parseBookings reads id, title and times in ms and drops what is not a booking', () => {
  const list = parseBookings({ Booking: [booking(0, 30, 'x', 'T'), null, 'x', {}, { Time: 'x' }, { Time: { StartTime: 'x', EndTime: 'y' } }, { Time: { StartTime: at(5), EndTime: at(5) } }] });
  assert.deepEqual(list, [{ id: 'x', title: 'T', start: Date.parse(at(0)), end: Date.parse(at(30)) }]);
});

test('parseBookings accepts one booking as an object, a missing Id and a missing Title', () => {
  const list = parseBookings({ Booking: { Time: { StartTime: at(0), EndTime: at(10) } } });
  assert.equal(list.length, 1);
  assert.equal(list[0].id, `start-${Date.parse(at(0))}`);
  assert.equal('title' in list[0], false);
  assert.deepEqual(parseBookings(undefined), []);
  assert.deepEqual(parseBookings({}), []);
});

test('currentBooking and nextBooking', () => {
  const list = parseBookings({ Booking: [booking(-30, 60, 'long'), booking(-10, 20, 'short'), booking(30, 40, 'later'), booking(25, 50, 'soon')] });
  const now = Date.parse(NOW);
  assert.equal(currentBooking(list, now).id, 'short', 'the one that ends first');
  assert.equal(nextBooking(list, now + 20 * MINUTE).id, 'soon');
  assert.equal(nextBooking(list, now + 60 * MINUTE), undefined);
  assert.equal(currentBooking(list, Date.parse(at(60))), undefined, 'the end is exclusive');
});

test('start looks at the bookings: current and next', async () => {
  const run = await setup({ bookings: [booking(-10, 30, 'a'), booking(30, 60, 'b')] });
  assert.equal(run.changes.length, 1);
  assert.equal(run.changes[0].current.id, 'a');
  assert.equal(run.changes[0].next.id, 'b');
  assert.equal(run.changes[0].now, Date.parse(NOW));
});

test('the events of the bookings look again', async () => {
  const run = await setup({ bookings: [] });
  run.mock.bookings.push(booking(-5, 20));
  for (const name of ['Updated', 'Start', 'End']) {
    const before = run.changes.length;
    run.mock.emit(`Bookings ${name}`, {});
    await run.clock.advance(0);
    assert.equal(run.changes.length, before + 1, name);
  }
  assert.equal(run.changes.at(-1).current.id, 'b');
});

test('a timer wakes at the end of the current booking', async () => {
  const run = await setup({ bookings: [booking(-10, 30, 'a')] });
  await run.clock.advance(29 * MINUTE);
  const before = run.changes.length;
  run.mock.bookings.splice(0, 1);
  await run.clock.advance(2 * MINUTE);
  assert.ok(run.changes.length > before);
  assert.equal(run.changes.at(-1).current, undefined);
});

test('a timer wakes at the start of the next booking', async () => {
  const run = await setup({ bookings: [booking(10, 30, 'a')] });
  assert.equal(run.changes[0].current, undefined);
  assert.equal(run.changes[0].next.id, 'a');
  await run.clock.advance(11 * MINUTE);
  assert.equal(run.changes.at(-1).current.id, 'a');
});

test('without events the list is read every 15 minutes', async () => {
  const run = await setup({ bookings: [booking(-10, 600, 'a')] });
  const before = run.mock.commandsOf('bookings list').length;
  await run.clock.advance(46 * MINUTE);
  assert.equal(run.mock.commandsOf('bookings list').length - before, 3);
});

test('a timer sleeps at most an hour and then looks again', async () => {
  const run = await setup({ bookings: [booking(-10, 600, 'a')], options: { pollMs: 10 * 3600000 } });
  const before = run.changes.length;
  await run.clock.advance(61 * MINUTE);
  assert.equal(run.changes.length, before + 1);
});

test('Bookings List is asked for the configured days', async () => {
  const run = await setup({ options: { days: 3 } });
  assert.deepEqual(run.mock.commandsOf('bookings list')[0].args, { Days: 3 });
});

test('no calendar: one info line, no onChange, the look goes on', async () => {
  const run = await setup({ extraCommands: { 'bookings list': () => Promise.reject(new Error('No calendar configured')) } });
  await run.clock.advance(3 * 3600000);
  run.mock.emit('Bookings Updated', {});
  await run.clock.advance(MINUTE);
  const infos = capture.calls.filter((call) => call.level === 'info');
  assert.equal(infos.length, 1);
  assert.equal(run.changes.length, 0);
  assert.ok(run.mock.commandsOf('bookings list').length > 5, 'it keeps looking');
});

test('events the device does not have warn and the timers still work', async () => {
  capture = captureConsole();
  const run = await boot({ now: NOW, bookings: [booking(-10, 30, 'a')] });
  for (const name of ['Updated', 'Start', 'End']) run.mock.failRegistration(`Bookings ${name}`);
  const changes = [];
  await createBookings({ log, onChange: (snapshot) => changes.push(snapshot) }).start();
  assert.equal(capture.calls.filter((call) => call.level === 'warn').length, 3);
  run.mock.bookings.splice(0, 1);
  await run.clock.advance(31 * MINUTE);
  assert.equal(changes.at(-1).current, undefined);
});

test('an error of onChange is logged and the timers stay', async () => {
  capture = captureConsole();
  const run = await boot({ now: NOW, bookings: [booking(-10, 30, 'a')] });
  let calls = 0;
  await createBookings({ log, onChange: () => { calls++; throw new Error('boom'); } }).start();
  await run.clock.advance(20 * MINUTE);
  assert.ok(calls >= 2, 'looked again');
  assert.ok(capture.calls.some((call) => call.level === 'error'));
});

test('an async onChange that rejects is logged and the timers stay', async () => {
  capture = captureConsole();
  const run = await boot({ now: NOW, bookings: [booking(-10, 30, 'a')] });
  let calls = 0;
  await createBookings({ log, onChange: async () => { calls++; throw new Error('async boom'); } }).start();
  await run.clock.advance(20 * MINUTE);
  assert.ok(calls >= 2, 'looked again');
  assert.ok(capture.calls.some((call) => call.level === 'error' && /async boom/.test(callsText([call]))));
  assert.deepEqual(run.mock.unhandled, []);
});

test('titles never reach the log, times only at debug level', async () => {
  const run = await setup({ bookings: [booking(-10, 30, 'secret-id', 'Secret title')] });
  await run.clock.advance(40 * MINUTE);
  const text = callsText(capture.calls);
  assert.ok(!text.includes('Secret title'));
  assert.ok(!text.includes('secret-id'));
  assert.ok(capture.calls.some((call) => call.level === 'debug'), 'a debug line with the times');
  assert.deepEqual(capture.calls.filter((call) => call.level === 'info' || call.level === 'warn' || call.level === 'error'), []);
});

test('the no-calendar line is logged again after the calendar worked in between', async () => {
  const flaky = { 'bookings list': (_args, _body, { mock }) => (mock.listFails ? Promise.reject(new Error('Calendar not reachable')) : { Booking: mock.bookings }) };
  const run = await setup({ extraCommands: flaky });
  const infos = () => capture.calls.filter((call) => call.level === 'info').length;
  const look = async () => {
    run.mock.emit('Bookings Updated', {});
    await run.clock.advance(MINUTE);
  };
  assert.equal(infos(), 0);
  run.mock.listFails = true;
  await look();
  assert.equal(infos(), 1, 'first outage');
  await look();
  assert.equal(infos(), 1, 'not again during the outage');
  run.mock.listFails = false;
  await look();
  assert.equal(infos(), 1);
  run.mock.listFails = true;
  await look();
  assert.equal(infos(), 2, 'second outage');
});

test('a booking that overlaps the end of the current one is the next one', async () => {
  const { changes } = await setup({ bookings: [booking(-30, 20, 'now'), booking(10, 60, 'overlap'), booking(30, 40, 'later')] });
  assert.equal(changes[0].current.id, 'now');
  assert.equal(changes[0].next.id, 'overlap');
});

test('followingBooking: an overlapping one that begins later counts, a longer one that runs already does not', () => {
  const long = booking(-60, 240, 'long');
  const list = parseBookings({ Booking: [long, booking(-10, 20, 'short'), booking(10, 60, 'overlap'), booking(60, 90, 'later')] });
  const byId = (id) => list.find((entry) => entry.id === id);
  assert.equal(followingBooking(list, byId('short')).id, 'overlap');
  const [outer, inner] = parseBookings({ Booking: [long, booking(-10, 20, 'short')] });
  assert.equal(followingBooking([outer, inner], inner), undefined);
});
