//One timer per warning of the current booking, set again whenever the bookings change
import { config } from './config.js';
import { MINUTE_MS, NEXT_BOOKING_MS, MAX_SLEEP_MS, GRACE_MS, LATE_MS } from './constants.js';

export function createWarnings({ conditions, display, i18n, log }) {
  //key (booking id, end time, kind) -> { key, kind, at, end, minutes, nextStart, timer }: the timers that wait
  const armed = new Map();
  //key -> end time: what was shown or decided already, so a warning comes at most once per booking id and end time
  const fired = new Map();

  const rightAfter = (entry) => entry.nextStart !== undefined && entry.nextStart - entry.end <= NEXT_BOOKING_MS;

  function alertText(entry) {
    const time = i18n.formatTime(entry.end);
    let text = i18n.t(entry.minutes === 1 ? 'alertTextOne' : 'alertText', { minutes: entry.minutes, time });
    if (config.mentionNextBooking && rightAfter(entry)) {
      text += ` ${i18n.t('alertNext', { time: i18n.formatTime(entry.nextStart) })}`;
    }
    return text;
  }

  async function fire(entry) {
    if (fired.has(entry.key)) {
      return;
    }
    fired.set(entry.key, entry.end);
    if (entry.kind === 'end') {
      if (rightAfter(entry) && await conditions.inCall()) {
        log.info({ 'Message': 'The booking has ended during a call and the room is booked again, asking whether to end the call', 'Associated_Function': 'fire()' });
        await display.prompt(i18n.t('promptText', { time: i18n.formatTime(entry.nextStart) }));
      }
      return;
    }
    //A timer that fires after the end (the clock was set) has nothing to warn about
    if (Date.now() >= entry.end) {
      return;
    }
    if (!await conditions.inUse(config.when)) {
      log.debug({ 'Message': `Warning ${entry.minutes} minutes before the end skipped: the room is not in use`, 'Associated_Function': 'fire()' });
      return;
    }
    log.info({ 'Message': `Warning ${entry.minutes} minutes before the end of the booking`, 'Associated_Function': 'fire()' });
    await display.alert(alertText(entry));
  }

  //Sleeps in steps of at most an hour and checks the time each time, so a clock that was set is noticed
  function wait(entry) {
    const left = entry.at - Date.now();
    if (left > 0) {
      entry.timer = setTimeout(() => wait(entry), Math.min(left, MAX_SLEEP_MS));
      return;
    }
    armed.delete(entry.key);
    if (-left > LATE_MS) {
      fired.set(entry.key, entry.end);
      log.debug({ 'Message': `A timer fired ${Math.round(-left / 1000)} seconds late, skipped`, 'Associated_Function': 'wait()' });
      return;
    }
    fire(entry).catch((e) => log.error({ 'Error': e, 'Message': 'Showing the warning failed', 'Associated_Function': 'wait()' }));
  }

  //Sets the timers for the bookings as they are now: kept where nothing changed, new where the end moved, gone where the booking is gone.
  //A time that has passed when the timer would be set is skipped
  function update({ current, next, now }) {
    const wanted = new Map();
    if (current !== undefined) {
      //A booking that overlaps with this one holds the room from its end
      const nextStart = next !== undefined ? Math.max(next.start, current.end) : undefined;
      const base = `${current.id}|${current.end}`;
      for (const minutes of config.warnings) {
        wanted.set(`${base}|${minutes}`, { kind: 'warning', at: current.end - minutes * MINUTE_MS, end: current.end, minutes, nextStart });
      }
      if (config.endPrompt) {
        wanted.set(`${base}|end`, { kind: 'end', at: current.end, end: current.end, minutes: 0, nextStart });
      }
    }
    for (const [key, entry] of armed) {
      //A timer that is due now stays: the look at the bookings can come in the same instant as the timer
      if (!wanted.has(key) && !(entry.at <= now && now - entry.at < GRACE_MS)) {
        clearTimeout(entry.timer);
        armed.delete(key);
      }
    }
    for (const [key, spec] of wanted) {
      if (fired.has(key)) {
        continue;
      }
      const existing = armed.get(key);
      if (existing !== undefined) {
        existing.nextStart = spec.nextStart;
      } else if (spec.at > now) {
        const entry = { key, ...spec };
        armed.set(key, entry);
        wait(entry);
      }
    }
    for (const [key, end] of fired) {
      if (now > end + MAX_SLEEP_MS) {
        fired.delete(key);
      }
    }
  }

  return { update };
}
