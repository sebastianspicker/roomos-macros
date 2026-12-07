//A daily time window ('02:00' to '04:00', may cross midnight) in device local time
import { parseTime, normalizeDays } from './schedule.js';

//'YYYY-MM-DD' of the local date
export function dateKey(date) {
  const two = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}

//The window that contains now, or undefined: { start, end, date } (Dates; date is the local date the window started on).
//from, to: 'HH:MM' (different); days: as in schedule.js, the days the window may start on (invalid days: no window); afterMs: the window counts that long past its end
export function windowAt(now, from, to, { days = 'daily', afterMs = 0 } = {}) {
  const begin = parseTime(from);
  const finish = parseTime(to);
  if (!begin || !finish) {
    return undefined;
  }
  const crossing = finish.hours * 60 + finish.minutes < begin.hours * 60 + begin.minutes;
  const allowed = normalizeDays(days);
  if (!allowed) {
    return undefined;
  }
  //A window that crosses midnight and started yesterday still contains the early hours of today
  for (const offset of [0, -1]) {
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset, begin.hours, begin.minutes);
    const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset + (crossing ? 1 : 0), finish.hours, finish.minutes);
    if (now.getTime() >= start.getTime() && now.getTime() < end.getTime() + afterMs && allowed.includes(start.getDay())) {
      return { start, end, date: dateKey(start) };
    }
  }
  return undefined;
}
