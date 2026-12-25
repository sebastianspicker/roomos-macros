//One sample a minute: the figures of the interval, the state "occupied" on the bus and the no-show notice. The state is kept in memory
//and stored when it matters (an interval closed, a no-show sent, the first sign of somebody during a booking) and otherwise every few
//minutes, so a restart of the macro continues close to where it was without a write every minute
import { isPlainObject, sleep } from '../shared/xapi.js';
import { TOPICS } from '../shared/bus.js';
import { currentBooking } from '../shared/bookings.js';
import { clamp } from '../shared/widgets.js';
import { config } from './config.js';
import {
  STATE_KEY, STALE_INTERVALS, WATCH_GAP_EXTRA_MS, MAX_NO_SHOW_KEYS, SAMPLE_MS, MAX_WEIGHT_MS, MIN_PERSIST_MINUTES,
  MAX_BOOKING_MS, OCCUPIED_HOLD_MS, SEND_GRACE_MS
} from './constants.js';
import { newAggregate, addSample, notePeak, toFields, sanitizeAggregate, intervalStart } from './aggregate.js';

const MINUTE_MS = 60000;
const pad = (n) => (n < 10 ? '0' : '') + n;
const clock = (ms) => `${pad(new Date(ms).getHours())}:${pad(new Date(ms).getMinutes())}`;
const time = (value, fallback) => (Number.isFinite(value) && Math.abs(value) < 8.64e15 ? value : fallback);

//true when somebody is there, false only when presence or the people count is known and says empty. A call can only prove somebody
//is there (a room without a call is not empty), so a device with calls only has no "empty"; undefined when it is not known
function occupiedOf(presence, people, calls) {
  if (presence === true || people > 0 || calls === true) {
    return true;
  }
  return presence === false || people === 0 ? false : undefined;
}

export function createTracker({ storage, delivery, i18n, sensors, bus, device, refreshBookings, log }) {
  const intervalMs = config.intervalMinutes * MINUTE_MS;
  const persistMs = Math.max(MIN_PERSIST_MINUTES, Math.ceil(config.intervalMinutes / 3)) * MINUTE_MS;
  const keyOf = (booking) => String(booking.start);
  let state;
  let latest = {};
  let bookingList = [];
  let bookingsKnown = false;
  let bookingsVersion = 0;
  let published;
  let pending;
  let lastWrite = 0;
  let writeFailing = false;
  let judgeNoted = false;
  let forceWrite = false;
  //After the end of an interval, until the sample that closes it: the last count before that end, and the highest one since
  let late;

  //lastSeen: the time of the last sample, 0 when there is none to measure from
  function freshState(now) {
    return { agg: newAggregate(intervalStart(now, intervalMs)), lastPresence: now, lastCall: 0, lastSeen: 0, watchFrom: now, noShow: [] };
  }
  state = freshState(Date.now());

  //Sends a message without waiting for it; the delivery keeps what it cannot send now. Without a target the figures go to the log.
  //Resolves when the delivery is done, never rejects
  function send(message, what) {
    return delivery.send(message, device).then((result) => {
      if (result === 'none') {
        log.info({ 'Message': `${what} (no target): ${JSON.stringify(message.fields)}`, 'Associated_Function': 'send()' });
      } else {
        log.debug({ 'Message': `${what}: ${result}`, 'Associated_Function': 'send()' });
      }
    }).catch((e) => log.error({ 'Error': e, 'Message': `Sending the ${what} failed`, 'Associated_Function': 'send()' }));
  }

  function sendUsage(agg) {
    const fields = toFields(agg, config.metrics.minPeople);
    return send({
      title: i18n.t('usageTitle'),
      text: i18n.t('usageText', { from: clock(agg.from), to: clock(agg.end), samples: fields.samples }),
      severity: 'info',
      fields
    }, 'room usage');
  }

  function sendNoShow(booking) {
    return send({
      title: i18n.t('noShowTitle'),
      text: i18n.t('noShowText', { start: clock(booking.start), end: clock(booking.end) }),
      severity: 'info',
      fields: { type: 'no-show', bookingStart: new Date(booking.start).toISOString(), bookingEnd: new Date(booking.end).toISOString() }
    }, 'no-show notice');
  }

  async function persist() {
    try {
      await storage.write(STATE_KEY, state);
      writeFailing = false;
    } catch (e) {
      if (!writeFailing) {
        writeFailing = true;
        log.warn({ 'Error': e, 'Message': 'The state could not be stored, a restart starts a new interval', 'Associated_Function': 'persist()' });
      }
    }
  }

  //Stores the state now, or when the storage period is over
  async function persistIf(now, force) {
    if (force || forceWrite || now - lastWrite >= persistMs) {
      forceWrite = false;
      lastWrite = now;
      await persist();
    }
  }

  //Reads the stored state. A running interval that is not on an interval boundary or is older than STALE_INTERVALS intervals is not
  //continued: it is sent as it is when it covers at least half an interval, else dropped. A younger one is continued (the gap is not
  //counted: observedMinutes says so). A stored state older than one sample sets lastPresence to now: after a restart a booking that
  //started meanwhile is not judged (no-show suppressed rather than invented)
  async function load() {
    const now = Date.now();
    let saved;
    try {
      saved = await storage.read(STATE_KEY);
    } catch (e) {
      if (!e || e.code !== 'NOT_FOUND') {
        log.warn({ 'Error': e, 'Message': 'The stored state could not be read, a new interval is started', 'Associated_Function': 'load()' });
      }
    }
    saved = isPlainObject(saved) ? saved : {};
    const seen = time(saved.lastSeen, undefined);
    const gap = seen === undefined || seen > now ? Infinity : now - seen;
    const next = freshState(now);
    next.lastPresence = gap > SAMPLE_MS ? now : time(saved.lastPresence, now);
    next.lastCall = gap > SAMPLE_MS ? 0 : time(saved.lastCall, 0);
    next.lastSeen = gap <= MAX_WEIGHT_MS ? seen : 0;
    const watchFrom = time(saved.watchFrom, undefined);
    next.watchFrom = watchFrom !== undefined && watchFrom <= now && gap <= persistMs + WATCH_GAP_EXTRA_MS ? watchFrom : now;
    next.noShow = Array.isArray(saved.noShow) ? saved.noShow.filter((key) => typeof key === 'string').slice(-MAX_NO_SHOW_KEYS) : [];
    const agg = sanitizeAggregate(saved.agg);
    if (agg) {
      if (agg.from <= now && now - agg.from <= STALE_INTERVALS * intervalMs && intervalStart(agg.from, intervalMs) === agg.from) {
        next.agg = agg;
      } else if (agg.samples > 0 && agg.w * 2 >= intervalMs) {
        log.info({ 'Message': `The stored interval is old (${agg.samples} samples), it is sent as it is`, 'Associated_Function': 'load()' });
        sendUsage(agg);
      } else {
        log.info({ 'Message': `The stored interval is old and covers too little (${agg.samples} samples), it is dropped`, 'Associated_Function': 'load()' });
      }
    }
    state = next;
  }

  //The first sign of somebody during a booking that is still unjudged is stored at once: a restart must not turn it into a no-show
  function noteEvidence(now) {
    const before = Math.max(state.lastPresence, state.lastCall);
    if (latest.presence === true || latest.people > 0) {
      state.lastPresence = now;
    }
    if (latest.calls === true) {
      state.lastCall = now;
    }
    const after = Math.max(state.lastPresence, state.lastCall);
    if (after > before && bookingList.some((b) => b.start <= now && now < b.end && b.start > before && !state.noShow.includes(keyOf(b)))) {
      lastWrite = now;
      persist();
    }
  }

  function clearPending() {
    if (pending) {
      clearTimeout(pending.timer);
      pending = undefined;
    }
  }

  function confirm() {
    const wanted = pending.value;
    pending = undefined;
    if (occupiedOf(latest.presence, latest.people, latest.calls) === wanted && wanted !== published) {
      published = wanted;
      bus.publish(TOPICS.ROOM_OCCUPIED, { occupied: wanted });
    }
  }

  //Starts the bus with the first known state at once. A later change is published when it has lasted OCCUPIED_HOLD_MS
  function updateOccupied() {
    if (!bus) {
      return;
    }
    const occupied = occupiedOf(latest.presence, latest.people, latest.calls);
    if (occupied === undefined) {
      return;
    }
    if (published === undefined) {
      published = occupied;
      bus.retain(TOPICS.ROOM_OCCUPIED, () => ({ occupied: published === true }));
      bus.start();
    } else if (occupied === published) {
      clearPending();
    } else if (!pending || pending.value !== occupied) {
      clearPending();
      pending = { value: occupied, timer: setTimeout(confirm, OCCUPIED_HOLD_MS) };
    }
  }

  //Bookings where nobody was present and no call was made since the start, past afterMinutes. Once per start time (an extended
  //booking keeps its start), not for an all-day booking, not for one that started while the macro was not watching
  function candidates(now) {
    return bookingList.filter((booking) => !state.noShow.includes(keyOf(booking))
      && now >= booking.start + config.noShow.afterMinutes * MINUTE_MS && now < booking.end && booking.end - booking.start <= MAX_BOOKING_MS
      && state.watchFrom <= booking.start && state.lastPresence < booking.start && state.lastCall < booking.start);
  }

  //The bookings are listed again just before a message, so a booking that was cancelled or moved meanwhile gets none
  async function checkNoShow(now) {
    if (!config.noShow.enabled || !bookingsKnown) {
      return;
    }
    if (latest.presence === undefined && latest.people === undefined) {
      if (!judgeNoted) {
        judgeNoted = true;
        log.info({ 'Message': 'Neither presence nor a people count is available, no-shows cannot be told', 'Associated_Function': 'checkNoShow()' });
      }
      return;
    }
    if (candidates(now).length === 0) {
      return;
    }
    const version = bookingsVersion;
    try {
      await refreshBookings();
    } catch (e) {
      log.warn({ 'Error': e, 'Message': 'The bookings could not be listed again', 'Associated_Function': 'checkNoShow()' });
    }
    //No new list: the next sample tries again
    if (bookingsVersion === version) {
      return;
    }
    for (const booking of candidates(Date.now())) {
      if (state.noShow.includes(keyOf(booking))) {
        continue;
      }
      state.noShow.push(keyOf(booking));
      state.noShow = state.noShow.slice(-MAX_NO_SHOW_KEYS);
      forceWrite = true;
      log.info({ 'Message': `No-show: nobody came to the booking of ${clock(booking.start)} to ${clock(booking.end)}`, 'Associated_Function': 'checkNoShow()' });
      sendNoShow(booking);
    }
  }

  function sampleOf(read, now) {
    const m = config.metrics;
    const sample = { occupied: occupiedOf(m.presence ? read.presence : undefined, m.peopleCount ? read.people : undefined, m.inCall ? read.calls : undefined) };
    if (m.peopleCount) {
      sample.people = read.people;
    }
    if (m.ambientNoise) {
      sample.noise = read.noise;
    }
    if (m.inCall) {
      sample.call = read.calls;
    }
    if (m.booked && bookingsKnown) {
      sample.booked = currentBooking(bookingList, now) !== undefined;
    }
    return sample;
  }

  async function tick() {
    const now = Date.now();
    const known = latest;
    latest = await sensors.read();
    noteEvidence(now);
    //A clock that went back starts a new interval without sending the old one
    if (now < state.agg.from || now < state.lastSeen) {
      state.agg = newAggregate(intervalStart(now, intervalMs));
      state.lastSeen = 0;
    }
    const weight = state.lastSeen > 0 ? Math.min(now - state.lastSeen, MAX_WEIGHT_MS) : 0;
    state.lastSeen = now;
    const sample = sampleOf(latest, now);
    const boundary = state.agg.from + intervalMs;
    let closed;
    if (now >= boundary) {
      //The sample stands for the time before it: the part before the boundary belongs to the closed interval, the rest to the new one
      closed = state.agg;
      //Who came after the end counts for the new interval only
      const people = late ? late.before : known.people;
      const before = config.metrics.peopleCount && Number.isFinite(people) ? { ...sample, people } : sample;
      addSample(closed, before, clamp(boundary - (now - weight), 0, weight), Math.min(boundary, now));
      state.agg = newAggregate(intervalStart(now, intervalMs));
      if (late && config.metrics.peopleCount) {
        notePeak(state.agg, late.peak);
      }
      addSample(state.agg, sample, clamp(now - state.agg.from, 0, weight), now);
    } else {
      addSample(state.agg, sample, clamp(now - state.agg.from, 0, weight), now);
    }
    late = undefined;
    const sending = closed && closed.samples > 0 ? sendUsage(closed) : undefined;
    await checkNoShow(now);
    updateOccupied();
    if (sending) {
      //Stored after the message had the time to reach the outbox: a crash in between repeats a message (same intervalId), never loses one
      await Promise.race([sending, sleep(SEND_GRACE_MS)]);
    }
    await persistIf(now, closed !== undefined);
  }

  //A change reported by the device between two samples
  function onEvent(name, value) {
    const now = Date.now();
    if (name === 'people') {
      if (now >= state.agg.from + intervalMs) {
        late = { before: late ? late.before : latest.people, peak: Math.max(late ? late.peak : -1, Number.isFinite(value) ? value : -1) };
      } else if (config.metrics.peopleCount) {
        notePeak(state.agg, value);
      }
    }
    latest = { ...latest, [name]: value };
    noteEvidence(now);
    updateOccupied();
  }

  function setBookings(list) {
    bookingList = list;
    bookingsKnown = true;
    bookingsVersion++;
  }

  return { load, tick, onEvent, setBookings };
}
