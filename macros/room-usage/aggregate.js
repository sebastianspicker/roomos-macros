//The figures of one interval. An interval starts on a wall-clock boundary (15 minutes: :00, :15, :30, :45). A sample counts for the time
//since the previous sample (at most 90 s), so the minutes are real minutes and a downtime is not counted. Times are in milliseconds,
//plain numbers only, so the aggregate can be stored as it is
import { isPlainObject } from '../shared/xapi.js';

const MINUTE_MS = 60000;
//A stored number beyond this is not a time (the range of a Date)
const MAX_ABS = 8.64e15;
const round1 = (n) => Math.round(n * 10) / 10;
const minutes = (ms) => round1(ms / MINUTE_MS);

const NUMBERS = [
  'from', 'end', 'samples', 'w', 'occ', 'occN', 'call', 'callN', 'booked', 'bookedN',
  'pSum', 'pW', 'pN', 'pMax', 'nSum', 'nW', 'nN', 'nMax'
];

//The start of the interval that contains now (counted from local midnight)
export function intervalStart(now, intervalMs) {
  const offset = new Date(now).getTimezoneOffset() * MINUTE_MS;
  return Math.floor((now - offset) / intervalMs) * intervalMs + offset;
}

export function newAggregate(from) {
  return {
    from, end: from, samples: 0, w: 0,
    occ: 0, occN: 0, call: 0, callN: 0, booked: 0, bookedN: 0,
    pSum: 0, pW: 0, pN: 0, pMax: -1, nSum: 0, nW: 0, nN: 0, nMax: 0
  };
}

//sample: { occupied, people, noise, call, booked }; a value that is not known (or not wanted) is undefined and not counted.
//ms: the time the sample stands for (nothing happens for 0), end: the end of that time
export function addSample(agg, sample, ms, end) {
  if (!(ms > 0)) {
    return;
  }
  agg.samples++;
  agg.w += ms;
  agg.end = Math.max(agg.end, end);
  if (typeof sample.occupied === 'boolean') {
    agg.occN++;
    agg.occ += sample.occupied ? ms : 0;
  }
  if (typeof sample.call === 'boolean') {
    agg.callN++;
    agg.call += sample.call ? ms : 0;
  }
  if (typeof sample.booked === 'boolean') {
    agg.bookedN++;
    agg.booked += sample.booked ? ms : 0;
  }
  if (Number.isFinite(sample.people) && sample.people >= 0) {
    agg.pN++;
    agg.pW += ms;
    agg.pSum += sample.people * ms;
    agg.pMax = Math.max(agg.pMax, sample.people);
  }
  if (Number.isFinite(sample.noise)) {
    agg.nMax = agg.nN === 0 ? sample.noise : Math.max(agg.nMax, sample.noise);
    agg.nN++;
    agg.nW += ms;
    agg.nSum += sample.noise * ms;
  }
}

//A count between two samples (from an event) can raise the maximum
export function notePeak(agg, people) {
  if (Number.isFinite(people) && people >= 0) {
    agg.pMax = Math.max(agg.pMax, people);
  }
}

//The event that is sent; a figure without a single value is left out. intervalId is the start of the interval: a receiver that gets a
//message twice (a send that was repeated after a restart) keeps one per intervalId. The xxxSamples are the denominators of each figure
//minPeople: when fewer people than this were the most in the interval, the message only says so (peopleBelow); an empty room is no secret
export function toFields(agg, minPeople = 0) {
  const start = new Date(agg.from).toISOString();
  const fields = {
    type: 'room-usage', intervalId: start, from: start, to: new Date(agg.end).toISOString(),
    samples: agg.samples, observedMinutes: minutes(agg.w)
  };
  if (agg.occN > 0) {
    fields.occupiedMinutes = minutes(agg.occ);
    fields.occupiedSamples = agg.occN;
  }
  const few = agg.pMax > 0 && agg.pMax < minPeople;
  if (few) {
    fields.peopleBelow = minPeople;
  } else if (agg.pMax >= 0) {
    fields.peopleMax = agg.pMax;
  }
  if (agg.pN > 0 && !few) {
    fields.peopleAvg = round1(agg.pSum / agg.pW);
    fields.peopleSamples = agg.pN;
  }
  if (agg.nN > 0) {
    fields.noiseAvg = round1(agg.nSum / agg.nW);
    fields.noiseMax = round1(agg.nMax);
    fields.noiseSamples = agg.nN;
  }
  if (agg.callN > 0) {
    fields.inCallMinutes = minutes(agg.call);
    fields.inCallSamples = agg.callN;
  }
  if (agg.bookedN > 0) {
    fields.bookedMinutes = minutes(agg.booked);
    fields.bookedSamples = agg.bookedN;
  }
  return fields;
}

//A stored aggregate, or undefined when it is not usable
export function sanitizeAggregate(value) {
  if (!isPlainObject(value) || !NUMBERS.every((key) => Number.isFinite(value[key]) && Math.abs(value[key]) < MAX_ABS)) {
    return undefined;
  }
  const agg = {};
  for (const key of NUMBERS) {
    agg[key] = value[key];
  }
  return agg.samples >= 0 && agg.end >= agg.from && agg.w >= 0 ? agg : undefined;
}
