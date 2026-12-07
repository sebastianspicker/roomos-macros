//The status values of the room: probed once, read every sample and watched for changes
import xapi from 'xapi';
import { attempt, withTimeout } from '../shared/xapi.js';
import { parsePresence } from '../shared/common.js';
import { listen, guarded } from '../shared/listen.js';
import { READ_TIMEOUT_MS, STATUS_PATHS } from './constants.js';

//ASSUMPTION, to verify on a device: Status RoomAnalytics PeopleCount Current is a number as text, -1 (or empty) when it is not known
function parseNumber(value) {
  if (value === undefined || value === null || String(value).trim() === '') {
    return undefined;
  }
  const number = Number(value);
  return Number.isFinite(number) ? number : undefined;
}

const parsers = {
  //ASSUMPTION, to verify on a device: Status RoomAnalytics PeoplePresence is 'Yes' or 'No' (and only filled with presence detection on)
  presence: parsePresence,
  people: (value) => {
    const number = parseNumber(value);
    return number === undefined || number < 0 ? undefined : number;
  },
  //ASSUMPTION, to verify on a device: Status RoomAnalytics AmbientNoise Level A is the noise level in dBA as a number as text
  noise: parseNumber,
  calls: (value) => {
    const number = parseNumber(value);
    return number === undefined ? undefined : number > 0;
  }
};

//needed: { presence, people, noise, calls } booleans, which of them are looked at
export function createSensors({ needed, caps, log, onEvent }) {
  const names = Object.keys(STATUS_PATHS).filter((name) => needed[name]);
  const noted = new Set();
  let hinted = false;
  const watched = new Set();

  //true when the device has the status; a probe that is not sure counts as false for now and is asked again
  async function available(name) {
    const probe = await caps.probeStatus(STATUS_PATHS[name]);
    if (!probe.value && probe.definitive && !noted.has(name)) {
      noted.add(name);
      log.info({ 'Message': `Status ${STATUS_PATHS[name]} is not available on this device, it is left out`, 'Associated_Function': 'available()' });
    }
    return probe.value;
  }

  async function readOne(name) {
    if (!await available(name)) {
      return undefined;
    }
    ensureWatch(name);
    const path = STATUS_PATHS[name];
    const raw = await attempt('read()', `Reading Status ${path}`, () => withTimeout(xapi.status.get(path), READ_TIMEOUT_MS, `Status ${path}`));
    const value = parsers[name](raw);
    //ASSUMPTION, to verify on a device: outside a call the count may stay unknown (-1) unless Configuration RoomAnalytics PeopleCountOutOfCall is On
    if (name === 'people' && value === undefined && raw !== undefined && !hinted) {
      hinted = true;
      log.info({
        'Message': 'The people count is not known (-1). Outside of calls it may need Configuration RoomAnalytics PeopleCountOutOfCall: On; this macro does not change any setting',
        'Associated_Function': 'readOne()'
      });
    }
    return value;
  }

  //{ presence, people, noise, calls }: a value is undefined when it is missing or not known
  async function read() {
    const values = await Promise.all(names.map((name) => readOne(name)));
    const result = {};
    names.forEach((name, index) => { result[name] = values[index]; });
    return result;
  }

  //Registers the listener of a status once. A status whose probe was not sure at the start is registered by the first read that finds it
  //ASSUMPTION, to verify on a device: these statuses report a change as a status event with the new value (without it the sample
  //of the next minute still sees the change)
  function ensureWatch(name) {
    if (name === 'noise' || watched.has(name)) {
      return;
    }
    watched.add(name);
    listen(xapi.Status, STATUS_PATHS[name].split(' '), guarded(log, `Handling Status ${STATUS_PATHS[name]}`, (value) => {
      const parsed = parsers[name](value);
      if (parsed !== undefined) {
        onEvent(name, parsed);
      }
    }), log);
  }

  //Watches what is available now (onEvent(name, value) for presence, people and calls, not for the noise, which changes all the time)
  async function watch() {
    for (const name of names) {
      if (await available(name)) {
        ensureWatch(name);
      }
    }
  }

  return { read, watch };
}
