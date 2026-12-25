import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  boot, advance, cleanupAll, alerts, sounds, logsOf, logText, booking, MINUTE, CALLS, PRESENCE, PRESENTATION
} from './helpers.js';
import { assertContract } from '../support/contract.js';

afterEach(cleanupAll);

const IN_CALL = { [CALLS]: '1' };

test('the warnings fire at T-10 and T-5 with title, text and duration', async () => {
  const run = await boot({ status: IN_CALL, bookings: [booking(-20, 30)] });
  await advance(run, 19 * MINUTE);
  assert.equal(alerts(run.mock).length, 0);
  await advance(run, 2 * MINUTE);
  assert.equal(alerts(run.mock).length, 1);
  assert.deepEqual(alerts(run.mock)[0], { Title: 'Meeting ends soon', Text: 'This meeting ends in 10 minutes (at 13:30).', Duration: 20 });
  await advance(run, 5 * MINUTE);
  assert.equal(alerts(run.mock).length, 2);
  assert.equal(alerts(run.mock)[1].Text, 'This meeting ends in 5 minutes (at 13:30).');
  await advance(run, 60 * MINUTE);
  assert.equal(alerts(run.mock).length, 2, 'nothing else');
  assert.equal(sounds(run.mock).length, 2);
  assert.deepEqual(sounds(run.mock)[0].args, { Sound: 'Alert' });
  assertContract(run.mock, { prefix: 'prjMEW_' });
});

test('the order and number of warnings follow the configuration; one minute is singular', async () => {
  const run = await boot({ overrides: { warnings: [1, 15, 30], sound: false, alertSeconds: 5 }, status: IN_CALL, bookings: [booking(-5, 60)] });
  await advance(run, 31 * MINUTE);
  assert.equal(alerts(run.mock).length, 1);
  assert.equal(alerts(run.mock)[0].Text, 'This meeting ends in 30 minutes (at 14:00).');
  assert.equal(alerts(run.mock)[0].Duration, 5);
  await advance(run, 30 * MINUTE);
  assert.deepEqual(alerts(run.mock).map((a) => a.Text.replace(/ \(at.*/, '')), [
    'This meeting ends in 30 minutes', 'This meeting ends in 15 minutes', 'This meeting ends in 1 minute'
  ]);
  assert.equal(sounds(run.mock).length, 0, 'sound: false');
});

test('when: call - only in a call', async () => {
  const run = await boot({ overrides: { when: 'call' }, status: { [PRESENCE]: 'Yes', [PRESENTATION]: [{ Source: '2' }] }, bookings: [booking(-20, 30)] });
  await advance(run, 21 * MINUTE);
  assert.equal(alerts(run.mock).length, 0, 'presence and presentation do not count');
  run.mock.setStatus(CALLS, '1');
  await advance(run, 5 * MINUTE);
  assert.equal(alerts(run.mock).length, 1, 'the call is read when the warning is due');
});

test('when: callOrPresence - a call, a presentation or people present', async () => {
  const cases = [
    ['a call', { [CALLS]: '1' }, true],
    ['a presentation', { [PRESENTATION]: [{ Source: '2' }] }, true],
    ['people present', { [PRESENCE]: 'Yes' }, true],
    ['an empty room', { [PRESENCE]: 'No' }, false]
  ];
  for (const [label, status, expected] of cases) {
    const run = await boot({ status, bookings: [booking(-20, 30)] });
    await advance(run, 21 * MINUTE);
    assert.equal(alerts(run.mock).length, expected ? 1 : 0, label);
    cleanupAll();
  }
});

test('when: callOrPresence without PeoplePresence falls back to call or presentation and says so once', async () => {
  const run = await boot({ bookings: [booking(-20, 30)] });
  run.mock.failStatus(PRESENCE);
  await advance(run, 26 * MINUTE);
  assert.equal(alerts(run.mock).length, 0, 'an empty room without presence data: no alert');
  const notes = logsOf(run.mock, 'info').map(logText).filter((line) => /PeoplePresence is not available/.test(line));
  assert.equal(notes.length, 1, 'one line for both warnings');
  run.mock.setStatus(CALLS, '1');
  run.mock.setStatus(CALLS, '1');
  await advance(run, 1);
  assertContract(run.mock, { prefix: 'prjMEW_' });
});

test('when: callOrPresence without PeoplePresence still warns for a call', async () => {
  const run = await boot({ status: IN_CALL, bookings: [booking(-20, 30)] });
  run.mock.failStatus(PRESENCE);
  await advance(run, 21 * MINUTE);
  assert.equal(alerts(run.mock).length, 1);
});

test('when: always - also in an empty room', async () => {
  const run = await boot({ overrides: { when: 'always' }, status: { [PRESENCE]: 'No' }, bookings: [booking(-20, 30)] });
  await advance(run, 26 * MINUTE);
  assert.equal(alerts(run.mock).length, 2);
});

test('a warning whose time has passed when it is armed is skipped', async () => {
  const run = await boot({ status: IN_CALL, bookings: [booking(-25, 8)] });
  await advance(run, MINUTE);
  assert.equal(alerts(run.mock).length, 0, 'T-10 is in the past');
  await advance(run, 5 * MINUTE);
  assert.equal(alerts(run.mock).length, 1, 'T-5 is still ahead');
  assert.match(alerts(run.mock)[0].Text, /5 minutes/);
});

test('a booking that is extended arms the warnings again', async () => {
  const run = await boot({ status: IN_CALL, bookings: [booking(-20, 30)] });
  await advance(run, 21 * MINUTE);
  await advance(run, 5 * MINUTE);
  assert.equal(alerts(run.mock).length, 2);
  // 4 minutes before the old end: extended by 30 minutes, both times lie ahead again
  run.mock.bookings.splice(0, 1, booking(-20, 60));
  run.mock.emit('Bookings Updated', {});
  await advance(run, 10 * MINUTE);
  assert.equal(alerts(run.mock).length, 2, 'T-10 of the new end is 24 minutes away');
  await advance(run, 15 * MINUTE);
  assert.equal(alerts(run.mock).length, 3);
  assert.match(alerts(run.mock)[2].Text, /10 minutes \(at 14:00\)/);
  await advance(run, 5 * MINUTE);
  assert.equal(alerts(run.mock).length, 4);
});

test('a booking that is extended before the first warning moves the warnings', async () => {
  const run = await boot({ status: IN_CALL, bookings: [booking(-5, 20)] });
  run.mock.bookings.splice(0, 1, booking(-5, 60));
  run.mock.emit('Bookings Updated', {});
  await advance(run, 45 * MINUTE);
  assert.equal(alerts(run.mock).length, 0, 'the old T-10 does not fire');
  await advance(run, 6 * MINUTE);
  assert.equal(alerts(run.mock).length, 1);
  assert.match(alerts(run.mock)[0].Text, /at 14:00/);
});

test('a booking that is shortened warns at the new times', async () => {
  const run = await boot({ status: IN_CALL, bookings: [booking(-5, 60)] });
  run.mock.bookings.splice(0, 1, booking(-5, 30));
  run.mock.emit('Bookings Updated', {});
  await advance(run, 21 * MINUTE);
  assert.equal(alerts(run.mock).length, 1);
  assert.match(alerts(run.mock)[0].Text, /10 minutes \(at 13:30\)/);
  await advance(run, 60 * MINUTE);
  assert.equal(alerts(run.mock).length, 2, 'not at the old times');
});

test('a booking that is shortened so that a warning has passed skips it', async () => {
  const run = await boot({ status: IN_CALL, bookings: [booking(-5, 60)] });
  run.mock.bookings.splice(0, 1, booking(-5, 8));
  run.mock.emit('Bookings Updated', {});
  await advance(run, 4 * MINUTE);
  assert.equal(alerts(run.mock).length, 1, 'only T-5');
  assert.match(alerts(run.mock)[0].Text, /5 minutes/);
});

test('a booking that is cancelled has no warnings', async () => {
  const run = await boot({ status: IN_CALL, bookings: [booking(-5, 30)] });
  run.mock.bookings.splice(0, 1);
  run.mock.emit('Bookings Updated', {});
  await advance(run, 120 * MINUTE);
  assert.equal(alerts(run.mock).length, 0);
});

test('a new current booking gets its own warnings', async () => {
  const run = await boot({ status: IN_CALL, bookings: [booking(-20, 30, 'a'), booking(30, 90, 'b')] });
  await advance(run, 26 * MINUTE);
  assert.equal(alerts(run.mock).length, 2);
  await advance(run, 5 * MINUTE);
  assert.equal(alerts(run.mock).length, 2, 'the end of a');
  await advance(run, 48 * MINUTE);
  assert.equal(alerts(run.mock).length, 2);
  await advance(run, 2 * MINUTE);
  assert.equal(alerts(run.mock).length, 3);
  assert.match(alerts(run.mock)[2].Text, /10 minutes \(at 14:30\)/);
});

test('no duplicates after Bookings Updated events and polling', async () => {
  const run = await boot({ status: IN_CALL, bookings: [booking(-20, 30)] });
  for (let i = 0; i < 5; i++) {
    await advance(run, 5 * MINUTE);
    run.mock.emit('Bookings Updated', {});
    run.mock.emit('Bookings Start', {});
  }
  await advance(run, 60 * MINUTE);
  assert.equal(alerts(run.mock).length, 2);
  run.mock.emit('Bookings Updated', {});
  await advance(run, 60 * MINUTE);
  assert.equal(alerts(run.mock).length, 2, 'not again after the warning time');
});

test('an event at the very time of a warning does not lose it', async () => {
  const run = await boot({ status: IN_CALL, bookings: [booking(-20, 30)] });
  await advance(run, 19 * MINUTE + 59500);
  run.mock.emit('Bookings Updated', {});
  await advance(run, 1000);
  assert.equal(alerts(run.mock).length, 1);
});

test('the next booking is mentioned when it starts within 15 minutes of the end', async () => {
  const run = await boot({ status: IN_CALL, bookings: [booking(-20, 30, 'a'), booking(40, 90, 'b')] });
  await advance(run, 21 * MINUTE);
  assert.equal(alerts(run.mock)[0].Text, 'This meeting ends in 10 minutes (at 13:30). The room is booked again from 13:40.');
});

test('the next booking is not mentioned when it is later or when the option is off; one that overlaps counts from the end', async () => {
  let run = await boot({ status: IN_CALL, bookings: [booking(-20, 30, 'a'), booking(46, 90, 'b')] });
  await advance(run, 21 * MINUTE);
  assert.doesNotMatch(alerts(run.mock)[0].Text, /booked again/);
  cleanupAll();
  run = await boot({ overrides: { mentionNextBooking: false }, status: IN_CALL, bookings: [booking(-20, 30, 'a'), booking(30, 90, 'b')] });
  await advance(run, 21 * MINUTE);
  assert.doesNotMatch(alerts(run.mock)[0].Text, /booked again/);
  cleanupAll();
  run = await boot({ status: IN_CALL, bookings: [booking(-20, 30, 'a'), booking(10, 90, 'b')] });
  await advance(run, 21 * MINUTE);
  assert.match(alerts(run.mock)[0].Text, /booked again from 13:30/);
});

test('German texts and 24 hour time', async () => {
  const run = await boot({ overrides: { language: 'de' }, status: IN_CALL, bookings: [booking(-20, 60 * 6 + 5, 'a'), booking(60 * 6 + 5, 60 * 7, 'b')] });
  await advance(run, 356 * MINUTE);
  const german = alerts(run.mock);
  assert.ok(german.length >= 1);
  assert.equal(german[0].Title, 'Meeting endet bald');
  assert.equal(german[0].Text, 'Dieses Meeting endet in 10 Minuten (um 19:05 Uhr). Der Raum ist ab 19:05 Uhr wieder gebucht.');
});

test('the device language is followed with language auto', async () => {
  const run = await boot({ config: { 'UserInterface Language': 'German' }, status: IN_CALL, bookings: [booking(-20, 30)] });
  await advance(run, 21 * MINUTE);
  assert.equal(alerts(run.mock)[0].Title, 'Meeting endet bald');
  assert.equal(alerts(run.mock)[0].Text, 'Dieses Meeting endet in 10 Minuten (um 13:30 Uhr).');
});

test('single texts can be overridden', async () => {
  const run = await boot({
    overrides: { texts: { en: { alertTitle: 'Time is nearly up', alertText: 'Out in {minutes} at {time}' } } }, status: IN_CALL, bookings: [booking(-20, 30)]
  });
  await advance(run, 21 * MINUTE);
  assert.deepEqual(alerts(run.mock)[0], { Title: 'Time is nearly up', Text: 'Out in 10 at 13:30', Duration: 20 });
});

test('a failing Alert Display or Sound Play is a warning, not a stop', async () => {
  const run = await boot({
    status: IN_CALL, bookings: [booking(-20, 30)],
    extraCommands: { 'audio sound play': () => Promise.reject(new Error('No such sound')) }
  });
  await advance(run, 26 * MINUTE);
  assert.equal(alerts(run.mock).length, 2);
});

test('titles and ids of the bookings never reach the log', async () => {
  const run = await boot({ status: IN_CALL, bookings: [booking(-20, 30, 'secret-id', 'Secret title')] });
  await advance(run, 40 * MINUTE);
  const text = run.mock.logs.map(logText).join('\n');
  assert.ok(!text.includes('Secret title'));
  assert.ok(!text.includes('secret-id'));
});


test('a timer that fires more than 2 minutes late (the clock was set) is skipped', async () => {
  const run = await boot({ status: IN_CALL, bookings: [booking(-5, 18)] });
  // the timers keep their delay, so they now fire 4 minutes after their time
  await run.clock.set(new Date(run.clock.now + 4 * MINUTE).toISOString());
  await advance(run, 30 * MINUTE);
  assert.equal(alerts(run.mock).length, 0);
  assert.ok(logsOf(run.mock, 'debug').map(logText).some((line) => /seconds late, skipped/.test(line)));
});

test('a timer that fires 1 minute late still warns', async () => {
  const run = await boot({ status: IN_CALL, bookings: [booking(-5, 18)] });
  await run.clock.set(new Date(run.clock.now + MINUTE).toISOString());
  await advance(run, 30 * MINUTE);
  assert.equal(alerts(run.mock).length, 2);
});
