//The trigger "the booking ended": the end of the booking that contains now, from the shared bookings module
//(timers of at most an hour, a look at every change of the bookings)
import { createBookings as createSharedBookings } from '../shared/bookings.js';
import { BOOKING_MAX_SLEEP_MS, BOOKING_DAYS, BOOKING_LATE_MS, COMMAND_TIMEOUT_MS } from './constants.js';

export function createBookings({ reset, log }) {
  //The end that the last look waited for; when it has passed at the next look, the booking is over
  //(also when a change event came in right at its end)
  let armedEnd;

  function onChange({ current, now }) {
    if (armedEnd !== undefined && now >= armedEnd) {
      if (current !== undefined && current.start < armedEnd) {
        //An overlapping booking is still running (A 9-10, B 9:30-11): the reset waits for its end. A booking that starts at or after
        //the armed end (back to back) does not hold it back
        log.debug({ 'Message': 'A booking ended while an overlapping one runs, no reset yet', 'Associated_Function': 'onChange()' });
      } else if (now - armedEnd <= BOOKING_LATE_MS) {
        //After a failed look the end can be noticed hours late, when the room is in use again
        reset.request('bookingEnded');
      } else {
        log.debug({ 'Message': 'The end of a booking was noticed too late, no reset', 'Associated_Function': 'onChange()' });
      }
      armedEnd = undefined;
    }
    armedEnd = current !== undefined ? current.end : undefined;
  }

  return createSharedBookings({
    log, onChange, days: BOOKING_DAYS, maxSleepMs: BOOKING_MAX_SLEEP_MS, timeoutMs: COMMAND_TIMEOUT_MS,
    noCalendarMessage: 'Bookings List does not work on this device (no calendar?), triggers.bookingEnded does nothing'
  });
}
