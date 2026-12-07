import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { boot, advance, cleanupAll, resets, MINUTE, DIRTY } from './helpers.js';

afterEach(cleanupAll);

const NOW = '2026-10-21T08:00:00Z';
const BOOKINGS = { triggers: { bookingEnded: true } };
const booking = (startMinutes, endMinutes, Id = 'b') => ({
  Id,
  Time: { StartTime: new Date(Date.parse(NOW) + startMinutes * MINUTE).toISOString(), EndTime: new Date(Date.parse(NOW) + endMinutes * MINUTE).toISOString() }
});

// Bookings List fails while mock.listFails is true
const flaky = { 'bookings list': (_args, _body, { mock }) => (mock.listFails ? Promise.reject(new Error('Calendar not reachable')) : { Booking: mock.bookings }) };

async function endWithFailingCalendar() {
  const run = await boot({ now: NOW, overrides: BOOKINGS, status: DIRTY, bookings: [booking(-30, 30)], extraCommands: flaky });
  await advance(run, 29 * MINUTE);
  run.mock.listFails = true;
  await advance(run, 2 * MINUTE);
  assert.equal(resets(run.mock).length, 0, 'the end was not noticed');
  return run;
}

test('the list fails at the end and works again 5 minutes later: one reset', async () => {
  const run = await endWithFailingCalendar();
  await advance(run, 3 * MINUTE);
  run.mock.listFails = false;
  run.mock.bookings.splice(0, 1);
  run.mock.emit('Bookings Updated', {});
  await advance(run, 5 * MINUTE);
  assert.deepEqual(resets(run.mock).map((m) => m.data.trigger), ['bookingEnded']);
  await advance(run, 120 * MINUTE);
  assert.equal(resets(run.mock).length, 1);
});

test('the list fails at the end and works again 30 minutes later: no reset', async () => {
  const run = await endWithFailingCalendar();
  await advance(run, 28 * MINUTE);
  run.mock.listFails = false;
  run.mock.bookings.splice(0, 1);
  run.mock.emit('Bookings Updated', {});
  await advance(run, 5 * MINUTE);
  assert.equal(resets(run.mock).length, 0);
  await advance(run, 120 * MINUTE);
  assert.equal(resets(run.mock).length, 0);
});
