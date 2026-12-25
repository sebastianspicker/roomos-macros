//The bookings of the device (Bookings List): the booking that contains now and the one after it, looked at again on the events of
//the bookings, at least every 15 minutes, and at the next start or end (a timer sleeps at most one hour and looks again).
//Titles and organizers are never logged; the log lines carry times only, at debug level
import xapi from 'xapi';
import { withTimeout, isPlainObject } from './xapi.js';
import { listen, guarded } from './listen.js';

const HOUR_MS = 3600000;
const POLL_MS = 900000;
const COMMAND_TIMEOUT_MS = 15000;

//ASSUMPTION, to verify on a device: Bookings List answers { Booking: [ { Id, Title, Time: { StartTime, EndTime } } ] } with ISO 8601 times
//(a single booking may come as an object); Id and Title may be missing (the id then comes from the start time), nothing else is read
export function parseBookings(answer) {
  const found = [];
  const list = isPlainObject(answer) ? [].concat(answer.Booking === undefined ? [] : answer.Booking) : [];
  for (const booking of list) {
    const time = isPlainObject(booking) ? booking.Time : undefined;
    if (!isPlainObject(time)) {
      continue;
    }
    const start = Date.parse(time.StartTime);
    const end = Date.parse(time.EndTime);
    if (isFinite(start) && isFinite(end) && end > start) {
      const given = booking.Id === undefined || booking.Id === null ? '' : String(booking.Id);
      const parsed = { id: given !== '' ? given : `start-${start}`, start, end };
      if (typeof booking.Title === 'string') {
        parsed.title = booking.Title;
      }
      found.push(parsed);
    }
  }
  return found;
}

//The booking that contains now; with overlapping bookings the one that ends first
export function currentBooking(bookings, now) {
  let found;
  for (const booking of bookings) {
    if (booking.start <= now && now < booking.end && (found === undefined || booking.end < found.end)) {
      found = booking;
    }
  }
  return found;
}

//The booking that holds the room after current: the one that starts first and ends later than current (it may overlap with it). A longer
//booking that began before current is no next one: it is running already
export function followingBooking(bookings, current) {
  return nextBooking(bookings.filter((booking) => booking !== current && booking.end > current.end), current.start);
}

//The booking that starts first at or after from
export function nextBooking(bookings, from) {
  let found;
  for (const booking of bookings) {
    if (booking.start >= from && (found === undefined || booking.start < found.start)) {
      found = booking;
    }
  }
  return found;
}

//After a failed look (no calendar, a timeout) the timer for the next start or end is not set: a new current booking is noticed at the next
//regular look (at most pollMs later), what was set before stays. The no-calendar line is logged once per outage: a successful look
//ends the outage, so a later one is logged again.
//onChange({ bookings, current, next, now }) runs after every successful look (the booking that contains now, and the one that
//holds the room after it, see followingBooking(), or that starts after now when none is current); an error of onChange is logged.
//days: how many days of bookings to ask for; maxSleepMs: the longest a timer sleeps; pollMs: the look that does not depend on events
export function createBookings({
  log, onChange, days = 1, maxSleepMs = HOUR_MS, pollMs = POLL_MS, timeoutMs = COMMAND_TIMEOUT_MS,
  noCalendarMessage = 'Bookings List does not work on this device (no calendar?), the bookings are not available'
}) {
  let generation = 0;
  let wakeTimer;
  let pollTimer;
  let noted = false;

  async function list() {
    //ASSUMPTION, to verify on a device: Bookings List accepts Days (the number of days from today)
    return parseBookings(await withTimeout(xapi.Command.Bookings.List({ Days: days }), timeoutMs, 'Bookings List'));
  }

  function sleep(mine, ms) {
    return setTimeout(() => {
      if (mine === generation) {
        refresh().catch((e) => log.error({ 'Error': e, 'Message': 'Looking at the bookings failed', 'Associated_Function': 'sleep()' }));
      }
    }, Math.min(maxSleepMs, Math.max(0, ms)));
  }

  //Looks at the bookings and sets both timers: the next start or end that matters, and the regular look
  async function refresh() {
    const mine = ++generation;
    clearTimeout(wakeTimer);
    clearTimeout(pollTimer);
    wakeTimer = undefined;
    pollTimer = undefined;
    let bookings;
    try {
      bookings = await list();
    } catch (e) {
      if (mine !== generation) {
        return;
      }
      if (!noted) {
        noted = true;
        log.info({ 'Error': e, 'Message': noCalendarMessage, 'Associated_Function': 'refresh()' });
      }
      pollTimer = sleep(mine, pollMs);
      return;
    }
    if (mine !== generation) {
      return;
    }
    noted = false;
    const now = Date.now();
    const current = currentBooking(bookings, now);
    const next = current !== undefined ? followingBooking(bookings, current) : nextBooking(bookings, now);
    const wake = current !== undefined ? current.end : (next !== undefined ? next.start : undefined);
    wakeTimer = sleep(mine, wake === undefined ? maxSleepMs : wake - now);
    pollTimer = sleep(mine, pollMs);
    log.debug({
      'Message': `Bookings: ${bookings.length} found, the current one ends ${current ? new Date(current.end).toISOString() : '-'}, the next one starts ${next ? new Date(next.start).toISOString() : '-'}`,
      'Associated_Function': 'refresh()'
    });
    //onChange may be async: a rejection is logged as well
    await Promise.resolve().then(() => onChange({ bookings, current, next, now })).catch((e) => {
      log.error({ 'Error': e, 'Message': 'Handling the bookings failed', 'Associated_Function': 'refresh()' });
    });
  }

  async function start() {
    //ASSUMPTION, to verify on a device: the events Bookings Start, Bookings End and Bookings Updated exist; without them the regular look
    //and the timers still work, a booking that changes in between is noticed at the next look
    for (const name of ['Updated', 'Start', 'End']) {
      listen(xapi.Event, ['Bookings', name], guarded(log, `Handling Event Bookings ${name}`, () => refresh()), log);
    }
    await refresh();
  }

  return { start, refresh };
}
