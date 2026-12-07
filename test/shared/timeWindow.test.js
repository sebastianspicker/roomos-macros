// The window helper is tested in the time zone of the target devices' typical rooms, with both DST changes of 2026
process.env.TZ = 'Europe/Berlin';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { windowAt, dateKey } from '../../macros/shared/timeWindow.js';

const local = (y, m, d, h = 0, min = 0) => new Date(y, m - 1, d, h, min);
const STEP = 10 * 60000;

// Every 10 minutes (absolute time) from `from` to `to`: the samples inside a window and the dates of their windows
function sweep(from, to, ...args) {
  const dates = new Set();
  let inside = 0;
  for (let t = from.getTime(); t <= to.getTime(); t += STEP) {
    const win = windowAt(new Date(t), ...args);
    if (win) {
      inside++;
      dates.add(win.date);
    }
  }
  return { inside, dates: [...dates] };
}

test('the timezone of the test is Europe/Berlin', () => {
  assert.equal(local(2026, 7, 1, 12).getTimezoneOffset(), -120);
  assert.equal(local(2026, 1, 1, 12).getTimezoneOffset(), -60);
});

test('dateKey is the local date with two digits', () => {
  assert.equal(dateKey(local(2026, 1, 5, 0, 5)), '2026-01-05');
  assert.equal(dateKey(local(2026, 12, 31, 23, 59)), '2026-12-31');
  //just after midnight local time is still the new date although UTC is the day before
  assert.equal(dateKey(local(2026, 7, 1, 0, 30)), '2026-07-01');
});

test('a window inside a day: start included, end excluded', () => {
  const at = (h, m) => windowAt(local(2026, 10, 21, h, m), '02:00', '04:00');
  assert.equal(at(1, 59), undefined);
  assert.equal(at(2, 0).date, '2026-10-21');
  assert.equal(at(3, 59).date, '2026-10-21');
  assert.equal(at(4, 0), undefined);
});

test('a window across midnight has the date it started on', () => {
  const at = (d, h, m) => windowAt(local(2026, 10, d, h, m), '23:00', '01:00');
  assert.equal(at(21, 22, 59), undefined);
  assert.equal(at(21, 23, 0).date, '2026-10-21');
  assert.equal(at(22, 0, 30).date, '2026-10-21');
  assert.equal(at(22, 0, 59).date, '2026-10-21');
  assert.equal(at(22, 1, 0), undefined);
  assert.equal(at(22, 12, 0), undefined);
  //at the turn of the month and of the year
  assert.equal(windowAt(local(2027, 1, 1, 0, 10), '23:00', '01:00').date, '2026-12-31');
});

test('days are the days the window starts on, also across midnight', () => {
  //2026-10-21 is a Wednesday (3)
  assert.equal(windowAt(local(2026, 10, 21, 3), '02:00', '04:00', { days: [3] }).date, '2026-10-21');
  assert.equal(windowAt(local(2026, 10, 21, 3), '02:00', '04:00', { days: [4] }), undefined);
  assert.equal(windowAt(local(2026, 10, 21, 3), '02:00', '04:00', { days: 'weekdays' }).date, '2026-10-21');
  assert.equal(windowAt(local(2026, 10, 24, 3), '02:00', '04:00', { days: 'weekdays' }), undefined);
  assert.equal(windowAt(local(2026, 10, 22, 0, 30), '23:00', '01:00', { days: [3] }).date, '2026-10-21');
  assert.equal(windowAt(local(2026, 10, 22, 0, 30), '23:00', '01:00', { days: [4] }), undefined);
  assert.equal(windowAt(local(2026, 10, 21, 3), '02:00', '04:00', { days: undefined }).date, '2026-10-21');
});

test('invalid days give no window (they are never all days)', () => {
  for (const days of [[], ['x'], [7], [-1], [1.5], 'sometimes', 'weekly', null, 3, {}, [3, 'x']]) {
    assert.equal(windowAt(local(2026, 10, 21, 3), '02:00', '04:00', { days }), undefined, JSON.stringify(days));
  }
});

test('invalid times give no window', () => {
  assert.equal(windowAt(local(2026, 10, 21, 3), '25:00', '04:00'), undefined);
  assert.equal(windowAt(local(2026, 10, 21, 3), '02:00', 'x'), undefined);
});

test('afterMs extends the end', () => {
  const at = (h, m) => windowAt(local(2026, 10, 21, h, m), '02:00', '04:00', { afterMs: 30 * 60000 });
  assert.equal(at(4, 29).date, '2026-10-21');
  assert.equal(at(4, 30), undefined);
});

test('spring DST change (2026-03-29): exactly one window, one date, no hour counted twice', () => {
  //02:00 does not exist; the window starts at 03:00 and ends at 04:00
  const result = sweep(local(2026, 3, 28, 12), local(2026, 3, 29, 12), '02:00', '04:00');
  assert.deepEqual(result.dates, ['2026-03-29']);
  assert.equal(result.inside, 6);
  //a Sunday only list: still the one window
  assert.deepEqual(sweep(local(2026, 3, 28, 12), local(2026, 3, 29, 12), '02:00', '04:00', { days: [0] }).dates, ['2026-03-29']);
  //across midnight, from Saturday evening
  const night = sweep(local(2026, 3, 28, 22), local(2026, 3, 29, 12), '23:00', '03:30');
  assert.deepEqual(night.dates, ['2026-03-28']);
  assert.equal(night.inside, 21, '23:00 to 03:30 local is 3.5 hours long on that night: the hour 02:00 to 03:00 is missing');
});

test('autumn DST change (2026-10-25): exactly one window, one date, the repeated hour counted once', () => {
  //02:00 to 04:00 local contains the hour 02:00-03:00 twice: 3 hours = 18 samples
  const result = sweep(local(2026, 10, 24, 12), local(2026, 10, 25, 12), '02:00', '04:00');
  assert.deepEqual(result.dates, ['2026-10-25']);
  assert.equal(result.inside, 18);
  const crossing = sweep(local(2026, 10, 24, 22), local(2026, 10, 25, 12), '23:00', '03:00');
  assert.deepEqual(crossing.dates, ['2026-10-24']);
  assert.equal(crossing.inside, 30, '23:00 to 03:00 local is 5 hours on that night');
});
