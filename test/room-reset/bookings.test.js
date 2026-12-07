import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { boot, advance, cleanupAll, resets, infoLines, logsOf, logText, warnings, unknownPaths, MINUTE, CALLS, DIRTY } from './helpers.js';
import { assertContract } from '../support/contract.js';

afterEach(cleanupAll);

const NOW = '2026-10-21T08:00:00Z';
const BOOKINGS = { triggers: { bookingEnded: true } };
const booking = (startMinutes, endMinutes, Id = 'b') => ({
  Id,
  Title: 'Meeting',
  Time: { StartTime: new Date(Date.parse(NOW) + startMinutes * MINUTE).toISOString(), EndTime: new Date(Date.parse(NOW) + endMinutes * MINUTE).toISOString() }
});

test('bookingEnded is off by default: no Bookings List', async () => {
  const run = await boot({ now: NOW, bookings: [booking(-30, 30)] });
  await advance(run, 60 * MINUTE);
  assert.equal(run.mock.commandsOf('bookings list').length, 0);
  assert.equal(resets(run.mock).length, 0);
});

test('the end of the current booking arms a timer and resets', async () => {
  const run = await boot({ now: NOW, overrides: BOOKINGS, status: DIRTY, bookings: [booking(-30, 30)] });
  assert.ok(run.mock.commandsOf('bookings list').length >= 1);
  await advance(run, 29 * MINUTE);
  assert.equal(resets(run.mock).length, 0);
  await advance(run, 2 * MINUTE);
  assert.deepEqual(resets(run.mock).map((m) => m.data.trigger), ['bookingEnded']);
  assert.equal(run.mock.getStatus('Audio Microphones Mute'), 'Off');
  await advance(run, 180 * MINUTE);
  assert.equal(resets(run.mock).length, 1, 'one reset per booking');
  assertContract(run.mock, { prefix: 'prjRR_' });
});

test('a booking in the future is waited for, then its end resets', async () => {
  const run = await boot({ now: NOW, overrides: BOOKINGS, bookings: [booking(90, 150)] });
  await advance(run, 149 * MINUTE);
  assert.equal(resets(run.mock).length, 0);
  await advance(run, 2 * MINUTE);
  assert.equal(resets(run.mock).length, 1);
});

test('the timer is capped at one hour: a booking of three hours is looked at again', async () => {
  const run = await boot({ now: NOW, overrides: BOOKINGS, bookings: [booking(-10, 180)] });
  const before = run.mock.commandsOf('bookings list').length;
  await advance(run, 61 * MINUTE);
  assert.ok(run.mock.commandsOf('bookings list').length > before, 'looked again');
  assert.equal(resets(run.mock).length, 0);
  await advance(run, 120 * MINUTE);
  assert.equal(resets(run.mock).length, 1);
});

test('back to back bookings reset at the end of each', async () => {
  const run = await boot({ now: NOW, overrides: { ...BOOKINGS, debounceSeconds: 0 }, bookings: [booking(-10, 30, 'a'), booking(30, 60, 'b')] });
  await advance(run, 31 * MINUTE);
  assert.equal(resets(run.mock).length, 1);
  await advance(run, 30 * MINUTE);
  assert.equal(resets(run.mock).length, 2);
});

test('overlapping bookings: the end of the first does not reset while the second runs', async () => {
  const run = await boot({ now: NOW, overrides: { ...BOOKINGS, debounceSeconds: 0 }, status: DIRTY, bookings: [booking(-60, 120, 'a'), booking(-30, 180, 'b')] });
  await advance(run, 125 * MINUTE);
  assert.equal(resets(run.mock).length, 0, 'booking b still runs');
  await advance(run, 60 * MINUTE);
  assert.deepEqual(resets(run.mock).map((m) => m.data.trigger), ['bookingEnded'], 'the reset comes at the end of b');
});

test('in a call at the end of the booking nothing is reset', async () => {
  const run = await boot({ now: NOW, overrides: BOOKINGS, status: { ...DIRTY, [CALLS]: '1' }, bookings: [booking(-30, 30)] });
  await advance(run, 40 * MINUTE);
  assert.equal(resets(run.mock).length, 0);
  assert.match(infoLines(run.mock).join('\n'), /Room reset \(bookingEnded\) skipped: a call is running/);
});

test('a change of the bookings (Event Bookings Updated) arms the timer again', async () => {
  const run = await boot({ now: NOW, overrides: BOOKINGS, bookings: [] });
  await advance(run, 5 * MINUTE);
  run.mock.bookings.push(booking(-5, 20));
  run.mock.emit('Bookings Updated', {});
  await advance(run, 14 * MINUTE);
  assert.equal(resets(run.mock).length, 0);
  await advance(run, 2 * MINUTE);
  assert.equal(resets(run.mock).length, 1);
});

test('a booking that is shortened ends at the new time', async () => {
  const run = await boot({ now: NOW, overrides: BOOKINGS, bookings: [booking(-10, 60)] });
  await advance(run, 5 * MINUTE);
  run.mock.bookings.splice(0, 1, booking(-15, 20));
  run.mock.emit('Bookings Updated', {});
  await advance(run, 16 * MINUTE);
  assert.equal(resets(run.mock).length, 1);
});

test('a booking that is cancelled does not reset', async () => {
  const run = await boot({ now: NOW, overrides: BOOKINGS, bookings: [booking(-10, 30)] });
  await advance(run, 5 * MINUTE);
  run.mock.bookings.splice(0, 1);
  run.mock.emit('Bookings Updated', {});
  await advance(run, 120 * MINUTE);
  assert.equal(resets(run.mock).length, 0);
});

test('Event Bookings End at the end of the booking does not lose the reset', async () => {
  const run = await boot({ now: NOW, overrides: BOOKINGS, bookings: [booking(-10, 30)] });
  await advance(run, 29 * MINUTE + 59000);
  run.mock.bookings.splice(0, 1);
  await advance(run, 1000);
  run.mock.emit('Bookings End', {});
  await advance(run, 1000);
  assert.equal(resets(run.mock).length, 1);
});

test('answers that are not bookings are ignored', async () => {
  const run = await boot({
    now: NOW, overrides: BOOKINGS,
    bookings: [null, 'x', {}, { Time: 'x' }, { Time: { StartTime: 'x', EndTime: 'y' } }, { Time: { StartTime: NOW, EndTime: NOW } }]
  });
  await advance(run, 120 * MINUTE);
  assert.equal(resets(run.mock).length, 0);
  assertContract(run.mock, { prefix: 'prjRR_' });
});

test('no calendar (Bookings List fails): logged once at info level, nothing else', async () => {
  const run = await boot({
    now: NOW, overrides: BOOKINGS,
    extraCommands: { 'bookings list': () => Promise.reject(new Error('No calendar configured')) }
  });
  await advance(run, 5 * 60 * MINUTE);
  run.mock.emit('Bookings Updated', {});
  await advance(run, MINUTE);
  const notes = logsOf(run.mock, 'info').map(logText).filter((line) => /Bookings List does not work/.test(line));
  assert.equal(notes.length, 1);
  assert.equal(resets(run.mock).length, 0);
  assertContract(run.mock, { prefix: 'prjRR_' });
});

test('events that the device does not have do not stop the start', async () => {
  const run = await boot({
    now: NOW, overrides: BOOKINGS, bookings: [booking(-10, 30)], extraCommands: unknownPaths('Bookings End', 'Bookings Start', 'Bookings Updated')
  });
  await advance(run, 31 * MINUTE);
  assert.equal(resets(run.mock).length, 1, 'the timer works without the events');
  assert.equal(warnings(run.mock).filter((line) => /Cannot watch Bookings/.test(line)).length, 3);
  assertContract(run.mock, { prefix: 'prjRR_', allowLogs: [/Cannot watch Bookings/] });
});
