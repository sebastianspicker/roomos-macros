import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  boot, restart, advance, set, cleanupAll, delivered, events, busMessages, allLogs, infoLines, warnLines, booking, at,
  MINUTE, PRESENCE, PEOPLE, NOISE, CALLS, STORAGE, NOW, TARGETS
} from './helpers.js';
import { assertContract } from '../support/contract.js';

afterEach(cleanupAll);

const RICH = { [PRESENCE]: 'Yes', [PEOPLE]: '4', [NOISE]: '40', [CALLS]: '0' };
// The no-show message is off by default; the tests of its rules switch it on
const NO_SHOW_ON = { ...TARGETS, noShow: { enabled: true } };

test('an interval is aggregated from the samples of every minute', async () => {
  const run = await boot({ status: RICH, bookings: [booking(-60, 8)] });
  await advance(run, 7 * MINUTE + 30000);
  assert.equal(delivered(run.mock).length, 0, 'nothing before the interval is over');
  set(run, PEOPLE, '2');
  set(run, NOISE, '60');
  set(run, CALLS, '1');
  await advance(run, 9 * MINUTE);
  const sent = events(run.mock, 'room-usage');
  assert.equal(sent.length, 1);
  const fields = sent[0];
  assert.equal(fields.samples, 15);
  assert.equal(fields.intervalId, at(0));
  assert.equal(fields.from, at(0), 'aligned to the quarter hour');
  assert.equal(fields.to, at(15));
  assert.equal(fields.observedMinutes, 15);
  assert.equal(fields.occupiedMinutes, 15);
  assert.equal(fields.occupiedSamples, 15);
  assert.equal(fields.peopleMax, 4);
  assert.equal(fields.peopleAvg, 2.9);
  assert.equal(fields.peopleSamples, 15);
  assert.equal(fields.noiseAvg, 50.7);
  assert.equal(fields.noiseMax, 60);
  assert.equal(fields.noiseSamples, 15);
  assert.equal(fields.inCallMinutes, 8);
  assert.equal(fields.inCallSamples, 15);
  assert.equal(fields.bookedMinutes, 7);
  assert.equal(fields.bookedSamples, 15);
  assert.deepEqual(Object.keys(delivered(run.mock)[0].device).sort(), ['name', 'productId'], 'no IP address, no serial number');
  assert.equal(run.mock.configLog.length, 0, 'no setting is changed');
  assertContract(run.mock, { prefix: 'prjRU_', allowLogs: [/No notification target/] });
});

test('a figure the device does not have is left out and logged once', async () => {
  const run = await boot();
  await advance(run, 33 * MINUTE);
  const sent = events(run.mock, 'room-usage');
  assert.equal(sent.length, 2);
  for (const fields of sent) {
    assert.equal('peopleMax' in fields || 'peopleAvg' in fields || 'noiseAvg' in fields || 'noiseMax' in fields, false);
    assert.equal(typeof fields.occupiedMinutes, 'number');
    assert.equal(typeof fields.inCallMinutes, 'number');
  }
  assert.equal(infoLines(run.mock).filter((line) => /AmbientNoise.*not available/.test(line)).length, 1);
  assert.equal(infoLines(run.mock).filter((line) => /PeopleCount.*not available/.test(line)).length, 1);
});

test('without a calendar bookedMinutes is left out', async () => {
  const run = await boot({ extraCommands: { 'bookings list': () => Promise.reject(new Error('No calendar')) } });
  await advance(run, 16 * MINUTE);
  const fields = events(run.mock, 'room-usage')[0];
  assert.ok(fields);
  assert.equal('bookedMinutes' in fields, false);
});

test('metrics that are switched off are not sent', async () => {
  const run = await boot({
    status: RICH, bookings: [booking(-60, 60)],
    overrides: { ...TARGETS, metrics: { peopleCount: false, ambientNoise: false, booked: false } }
  });
  await advance(run, 16 * MINUTE);
  const fields = events(run.mock, 'room-usage')[0];
  assert.deepEqual(Object.keys(fields).sort(), ['from', 'inCallMinutes', 'inCallSamples', 'intervalId', 'observedMinutes', 'occupiedMinutes', 'occupiedSamples', 'samples', 'to', 'type']);
});

test('an unknown people count is ignored and hinted once', async () => {
  const run = await boot({ status: { [PEOPLE]: '-1', [PRESENCE]: 'No' } });
  await advance(run, 33 * MINUTE);
  for (const fields of events(run.mock, 'room-usage')) {
    assert.equal('peopleMax' in fields, false);
    assert.equal('peopleAvg' in fields, false);
    assert.equal(fields.occupiedMinutes, 0);
  }
  assert.equal(infoLines(run.mock).filter((line) => /PeopleCountOutOfCall/.test(line)).length, 1);
  assert.equal(run.mock.configLog.length, 0);
});

test('a restart of the macro keeps the running interval', async () => {
  const first = await boot({ status: RICH });
  await advance(first, 6 * MINUTE);
  const second = await restart(first);
  await advance(second, 10 * MINUTE);
  const sent = events(second.mock, 'room-usage');
  assert.equal(sent.length, 1);
  assert.equal(Date.parse(sent[0].from) - Date.parse(NOW) < 10000, true, 'the interval started before the restart');
  assert.ok(sent[0].samples >= 13 && sent[0].samples <= 16, `samples ${sent[0].samples}`);
  assert.equal(sent[0].peopleMax, 4);
});

test('a stored interval that is too old is sent as it is when it is half full, else dropped', async () => {
  const full = await boot({ status: RICH });
  await advance(full, 10 * MINUTE);
  const late = await restart(full, { now: '2026-10-21T09:00:00' });
  const sent = events(late.mock, 'room-usage');
  assert.equal(sent.length, 1, 'sent at the start');
  assert.ok(sent[0].samples >= 10 && sent[0].samples <= 12);

  const thin = await boot({ status: RICH });
  await advance(thin, 2 * MINUTE);
  const later = await restart(thin, { now: '2026-10-21T09:00:00' });
  await advance(later, MINUTE);
  assert.equal(events(later.mock, 'room-usage').length, 0, 'dropped');
  assert.ok(infoLines(later.mock).some((line) => /dropped/.test(line)));
});

test('a message that cannot be delivered waits in the outbox and is sent later', async () => {
  const run = await boot({ status: RICH });
  run.mock.endpoint.up = false;
  await advance(run, 16 * MINUTE);
  assert.equal(events(run.mock, 'room-usage').length, 0);
  run.mock.endpoint.up = true;
  await advance(run, 70 * MINUTE);
  const sent = events(run.mock, 'room-usage');
  assert.ok(sent.length >= 1, 'the waiting message arrived');
  assert.equal(sent[0].samples, 15);
});

test('the stored state holds no more than counts and times', async () => {
  const run = await boot({ status: RICH, bookings: [booking(-5, 60)] });
  await advance(run, 20 * MINUTE);
  const stored = run.mock.macros.get(STORAGE);
  assert.ok(stored.includes('"state"'));
  assert.doesNotMatch(stored, /SECRET/);
});

test('the figures are only logged without a target', async () => {
  const run = await boot({ status: RICH, overrides: {} });
  await advance(run, 16 * MINUTE);
  assert.equal(delivered(run.mock).length, 0);
  assert.equal(warnLines(run.mock).filter((line) => /No notification target/.test(line)).length, 1);
  assert.ok(infoLines(run.mock).some((line) => /room usage \(no target\).*room-usage/.test(line)));
});

test('a wrong intervalMinutes falls back to 15', async () => {
  const run = await boot({ overrides: { ...TARGETS, intervalMinutes: 3 } });
  assert.ok(warnLines(run.mock).some((line) => /intervalMinutes must be/.test(line)));
});

test('an intervalMinutes that does not divide 60 falls back to 15 (its boundaries would move at a daylight saving change)', async () => {
  const run = await boot({ overrides: { ...TARGETS, intervalMinutes: 25 } });
  assert.ok(warnLines(run.mock).some((line) => /intervalMinutes must be one of 5, 10, 12, 15, 20, 30, 60/.test(line)));
});

test('the state occupied is published on a change only', async () => {
  const run = await boot({ status: { [PRESENCE]: 'No' } });
  assert.deepEqual(busMessages(run.mock), [{ occupied: false }]);
  set(run, PRESENCE, 'Yes');
  await advance(run, 10000);
  assert.equal(busMessages(run.mock).length, 1, 'a change must hold 30 s');
  await advance(run, 30000);
  assert.deepEqual(busMessages(run.mock), [{ occupied: false }, { occupied: true }]);
  set(run, CALLS, '1');
  await advance(run, 2 * MINUTE);
  assert.equal(busMessages(run.mock).length, 2, 'still occupied');
  set(run, PRESENCE, 'No');
  await advance(run, 40000);
  assert.equal(busMessages(run.mock).length, 2, 'the call keeps the room occupied');
  set(run, CALLS, '0');
  await advance(run, 40000);
  assert.deepEqual(busMessages(run.mock), [{ occupied: false }, { occupied: true }, { occupied: false }]);
});

test('publishOccupied: false publishes nothing', async () => {
  const run = await boot({ status: { [PRESENCE]: 'Yes' }, overrides: { publishOccupied: false } });
  await advance(run, 3 * MINUTE);
  assert.equal(run.mock.recordsOf('message send').length, 0);
});

// --- No-show -----------------------------------------------------------------------------------------------------------------
test('a booking nobody attends gets one no-show message with times only', async () => {
  const run = await boot({ overrides: NO_SHOW_ON, bookings: [booking(5, 60)] });
  await advance(run, 14 * MINUTE);
  assert.equal(events(run.mock, 'no-show').length, 0, 'not before afterMinutes');
  await advance(run, 2 * MINUTE);
  const sent = events(run.mock, 'no-show');
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0], { type: 'no-show', bookingStart: at(5), bookingEnd: at(60) });
  await advance(run, 40 * MINUTE);
  assert.equal(events(run.mock, 'no-show').length, 1, 'once per booking');
  const again = await restart(run);
  await advance(again, 5 * MINUTE);
  assert.equal(events(again.mock, 'no-show').length, 0, 'a restart does not repeat it');
});

test('no no-show when somebody was present', async () => {
  const run = await boot({ overrides: NO_SHOW_ON, bookings: [booking(5, 60)] });
  await advance(run, 6 * MINUTE);
  set(run, PRESENCE, 'Yes');
  await advance(run, 2 * MINUTE);
  set(run, PRESENCE, 'No');
  await advance(run, 30 * MINUTE);
  assert.equal(events(run.mock, 'no-show').length, 0);
});

test('no no-show when there was a call', async () => {
  const run = await boot({ overrides: NO_SHOW_ON, bookings: [booking(5, 60)] });
  await advance(run, 7 * MINUTE);
  set(run, CALLS, '1');
  await advance(run, 2 * MINUTE);
  set(run, CALLS, '0');
  await advance(run, 30 * MINUTE);
  assert.equal(events(run.mock, 'no-show').length, 0);
});

test('a booking that began while the macro was not watching is not judged', async () => {
  const run = await boot({ overrides: NO_SHOW_ON, bookings: [booking(-30, 60)] });
  await advance(run, 30 * MINUTE);
  assert.equal(events(run.mock, 'no-show').length, 0);
});

test('by default a booking nobody attends gets no no-show message (the times can identify whoever booked the room)', async () => {
  const run = await boot({ bookings: [booking(5, 60)] });
  await advance(run, 30 * MINUTE);
  assert.equal(events(run.mock, 'no-show').length, 0);
});

test('noShow.enabled: false sends no notice', async () => {
  const run = await boot({ overrides: { ...TARGETS, noShow: { enabled: false } }, bookings: [booking(5, 60)] });
  await advance(run, 30 * MINUTE);
  assert.equal(events(run.mock, 'no-show').length, 0);
});

test('no title, organizer or id appears in a message, the log or the storage', async () => {
  const run = await boot({ overrides: NO_SHOW_ON, status: RICH, bookings: [booking(-5, 3), booking(30, 90)] });
  await advance(run, 50 * MINUTE);
  assert.ok(delivered(run.mock).length >= 2);
  const everything = [JSON.stringify(delivered(run.mock)), allLogs(run.mock), run.mock.macros.get(STORAGE)].join('\n');
  for (const secret of ['SECRET-TITLE', 'SECRET-ORGANIZER', 'SECRET-ID-1']) {
    assert.equal(everything.includes(secret), false, secret);
  }
  assert.equal(run.mock.configLog.length, 0);
});

test('a change that does not last 30 s is not published', async () => {
  const run = await boot({ status: { [PRESENCE]: 'No' } });
  set(run, PRESENCE, 'Yes');
  await advance(run, 10000);
  set(run, PRESENCE, 'No');
  await advance(run, 60000);
  assert.deepEqual(busMessages(run.mock), [{ occupied: false }]);
});

test('a device with calls only has no "empty": nothing is published and occupiedMinutes is left out until a call', async () => {
  const run = await boot({ status: { [PRESENCE]: undefined, [CALLS]: '0' } });
  await advance(run, 16 * MINUTE);
  const first = events(run.mock, 'room-usage')[0];
  assert.ok(first);
  assert.equal('occupiedMinutes' in first, false);
  assert.equal('occupiedSamples' in first, false);
  assert.equal(first.inCallMinutes, 0);
  assert.equal(busMessages(run.mock).length, 0);
  set(run, CALLS, '1');
  await advance(run, 15 * MINUTE);
  assert.deepEqual(busMessages(run.mock), [{ occupied: true }]);
  const second = events(run.mock, 'room-usage')[1];
  assert.ok(second.occupiedMinutes > 0);
});

test('the storage is written rarely: a few saves per interval', async () => {
  const run = await boot({ status: RICH });
  await advance(run, 45 * MINUTE);
  const saves = run.mock.commandsOf('macros macro save').filter((command) => command.args?.Name === STORAGE).length;
  assert.equal(events(run.mock, 'room-usage').length, 3);
  assert.ok(saves <= 20, `${saves} saves`);
});

test('a downtime is not counted: the minutes are real minutes', async () => {
  const first = await boot({ status: RICH, overrides: { ...TARGETS, intervalMinutes: 60 } });
  await advance(first, 21 * MINUTE);
  const second = await restart(first, { now: '2026-10-21T08:41:00' });
  await advance(second, 21 * MINUTE);
  const sent = events(second.mock, 'room-usage');
  assert.equal(sent.length, 1);
  assert.equal(sent[0].from, at(0));
  assert.equal(sent[0].to, at(60));
  assert.ok(sent[0].observedMinutes > 36 && sent[0].observedMinutes < 42, `observed ${sent[0].observedMinutes}`);
  assert.ok(sent[0].occupiedMinutes <= sent[0].observedMinutes);
});

test('a stored state with absurd numbers is ignored and the macro goes on', async () => {
  const run = await boot({ status: RICH, macros: { [STORAGE]: 'var memory = { "Room_Usage": { "state": { "agg": { "from": 1e300, "end": 1e300, "samples": 1, "w": 1, "occ": 0, "occN": 0, "call": 0, "callN": 0, "booked": 0, "bookedN": 0, "pSum": 0, "pW": 0, "pN": 0, "pMax": -1, "nSum": 0, "nW": 0, "nN": 0, "nMax": 0 }, "lastSeen": 1e300, "lastPresence": 1e300, "watchFrom": 1e300 } } }' } });
  await advance(run, 16 * MINUTE);
  assert.equal(events(run.mock, 'room-usage').length, 1);
});

test('the intervalId is the start of the interval', async () => {
  const run = await boot({ status: RICH });
  await advance(run, 31 * MINUTE);
  assert.deepEqual(events(run.mock, 'room-usage').map((fields) => fields.intervalId), [at(0), at(15)]);
});

test('an extended booking gets no second no-show message', async () => {
  const run = await boot({ overrides: NO_SHOW_ON, bookings: [booking(5, 60)] });
  await advance(run, 16 * MINUTE);
  assert.equal(events(run.mock, 'no-show').length, 1);
  run.mock.bookings[0].Time.EndTime = at(120);
  run.mock.emit('Bookings Updated', {});
  await advance(run, 10 * MINUTE);
  assert.equal(events(run.mock, 'no-show').length, 1);
});

test('a booking that was cancelled before the notice gets none (the bookings are listed again)', async () => {
  const run = await boot({ overrides: NO_SHOW_ON, bookings: [booking(5, 60)] });
  await advance(run, 14 * MINUTE);
  run.mock.bookings.length = 0;
  await advance(run, 10 * MINUTE);
  assert.equal(events(run.mock, 'no-show').length, 0);
});

test('an all-day booking gets no no-show notice', async () => {
  const run = await boot({ overrides: NO_SHOW_ON, bookings: [booking(5, 24 * 60)] });
  await advance(run, 30 * MINUTE);
  assert.equal(events(run.mock, 'no-show').length, 0);
});

test('a restart after the start of a booking suppresses the no-show notice', async () => {
  const first = await boot({ overrides: NO_SHOW_ON, bookings: [booking(5, 60)] });
  await advance(first, 3 * MINUTE);
  const second = await restart(first, { now: '2026-10-21T08:12:00' });
  await advance(second, 20 * MINUTE);
  assert.equal(events(second.mock, 'no-show').length, 0);
});

test('people who come in after the end of an interval count for the next one', async () => {
  const run = await boot({ status: { ...RICH, [PEOPLE]: '1' } });
  const boundary = Date.parse(at(15));
  await advance(run, boundary - run.clock.now + 1);
  assert.equal(events(run.mock, 'room-usage').length, 0, 'the sample that closes the interval comes later');
  set(run, PEOPLE, '9');
  await advance(run, 500);
  set(run, PEOPLE, '6');
  await advance(run, 16 * MINUTE);
  assert.deepEqual(events(run.mock, 'room-usage').map((fields) => [fields.peopleMax, fields.peopleAvg]), [[1, 1], [9, 6]]);
});

test('metrics.minPeople: few people are not counted in the message, an empty room and more people are', async () => {
  const overrides = { ...TARGETS, metrics: { minPeople: 3 } };
  const run = await boot({ overrides, status: { ...RICH, [PEOPLE]: '2' } });
  await advance(run, 16 * MINUTE);
  set(run, PEOPLE, '0');
  await advance(run, 15 * MINUTE);
  set(run, PEOPLE, '3');
  await advance(run, 30 * MINUTE);
  const sent = events(run.mock, 'room-usage');
  assert.deepEqual([sent[0].peopleBelow, sent[0].peopleMax, sent[0].peopleAvg, sent[0].peopleSamples], [3, undefined, undefined, undefined]);
  assert.deepEqual([sent.at(-1).peopleBelow, sent.at(-1).peopleMax], [undefined, 3]);
});
