import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { boot, advance, cleanupAll, alerts, prompts, MINUTE, CALLS } from './helpers.js';

afterEach(cleanupAll);

// 21 October 23:30 local time; a booking is given as minutes from then
const START = '2026-10-21T23:30:00';
const booking = (startMinutes, endMinutes, Id) => ({
  Id, Time: { StartTime: new Date(Date.parse(START) + startMinutes * MINUTE).toISOString(), EndTime: new Date(Date.parse(START) + endMinutes * MINUTE).toISOString() }
});
const IN_CALL = { [CALLS]: '1' };

test('a booking that ends at 23:50 and the next that starts at 00:05 (the next day): both are seen', async () => {
  const run = await boot({
    now: START, overrides: { endPrompt: true }, status: IN_CALL, bookings: [booking(-30, 20, 'a'), booking(35, 95, 'b')]
  });
  await advance(run, 11 * MINUTE);
  assert.equal(alerts(run.mock).length, 1);
  assert.equal(alerts(run.mock)[0].Text, 'This meeting ends in 10 minutes (at 23:50). The room is booked again from 00:05.');
  await advance(run, 10 * MINUTE);
  assert.equal(prompts(run.mock).length, 1);
  assert.match(prompts(run.mock)[0].Text, /00:05/);
});

test('a booking that spans midnight keeps its warnings', async () => {
  const run = await boot({ now: START, status: IN_CALL, bookings: [booking(-30, 60, 'long')] });
  await advance(run, 49 * MINUTE);
  assert.equal(alerts(run.mock).length, 0);
  await advance(run, 2 * MINUTE);
  assert.equal(alerts(run.mock).length, 1);
  assert.equal(alerts(run.mock)[0].Text, 'This meeting ends in 10 minutes (at 00:30).');
  await advance(run, 5 * MINUTE);
  assert.equal(alerts(run.mock).length, 2);
  assert.equal(alerts(run.mock)[1].Text, 'This meeting ends in 5 minutes (at 00:30).');
});
