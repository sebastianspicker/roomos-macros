// Bookings of the room in the tests, relative to a start time (local time, so the HH:MM in the texts does not depend on the time zone)
export const MINUTE = 60000;

// at(minutes): the ISO time that many minutes after `now`; booking(start, end, fields): a booking with these fields (Id, Title ...)
export function bookingsFrom(now) {
  const at = (minutes) => new Date(Date.parse(now) + minutes * MINUTE).toISOString();
  const booking = (startMinutes, endMinutes, fields = {}) => ({ Time: { StartTime: at(startMinutes), EndTime: at(endMinutes) }, ...fields });
  return { at, booking };
}
