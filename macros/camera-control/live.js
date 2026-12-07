//The live state of the device that the panel follows: status listeners (registered before the first read), events and a snapshot
import xapi from 'xapi';
import { withTimeout, isPlainObject, hasOwn } from '../shared/xapi.js';
import { COMMAND_TIMEOUT_MS } from './constants.js';

//key -> path of the status; the values are the raw strings of the device
const SOURCES = [
  ['mainSource', ['Video', 'Input', 'MainVideoSource']],
  ['speakerTrack', ['Cameras', 'SpeakerTrack', 'Status']],
  ['speakerTrackAvailability', ['Cameras', 'SpeakerTrack', 'Availability']],
  ['calls', ['SystemUnit', 'State', 'NumberOfActiveCalls']]
];

//The source ids in a value of Status Video Input MainVideoSource: a number, a text such as '1' or '1,2', an array of them,
//or an object with the id in SourceId / id / value
function sourceIdsOf(value, depth = 0) {
  if (value === undefined || value === null || depth > 3) {
    return [];
  }
  if (Array.isArray(value)) {
    return value.flatMap((item) => sourceIdsOf(item, depth + 1));
  }
  if (isPlainObject(value)) {
    const key = ['SourceId', 'id', 'Id', 'value', 'Value'].find((name) => hasOwn(value, name));
    return key === undefined ? [] : sourceIdsOf(value[key], depth + 1);
  }
  return String(value).split(/[\s,;]+/).filter(Boolean);
}

//Status Video Input Source answers an array of { id, ConnectorId, ... } on a device and an object keyed by the source id in other
//shapes; both are accepted. Resolves a Map of source id -> connector id (texts)
function parseSources(answer) {
  const map = new Map();
  const add = (id, item) => {
    if (id !== undefined && isPlainObject(item) && item.ConnectorId !== undefined && item.ConnectorId !== null && String(item.ConnectorId) !== '') {
      map.set(String(id), String(item.ConnectorId));
    }
  };
  if (Array.isArray(answer)) {
    for (const item of answer) {
      add(isPlainObject(item) ? item.id : undefined, item);
    }
  } else if (isPlainObject(answer)) {
    for (const id of Object.keys(answer)) {
      if (/^\d+$/.test(id)) {
        add(id, answer[id]);
      }
    }
  }
  return map;
}

//Does the answer of a status event mention the Connected status of a camera? (Position events of a moving camera do not)
function mentionsConnected(node, depth = 0) {
  if (!isPlainObject(node) || depth > 3) {
    return false;
  }
  return Object.keys(node).some((key) => key === 'Connected' || mentionsConnected(node[key], depth + 1));
}

export function createLive({ log }) {
  const raw = {};
  const listeners = [];
  //source id -> connector id from Status Video Input Source; undefined while that cannot be read (the source id is then the connector id)
  let sources;
  let sourcesBusy = false;
  let sourcesAgain = false;
  let fallbackLogged = false;

  //The raw value of a status as the snapshot keeps it: a text, the source ids of MainVideoSource joined by commas
  function normalize(key, value) {
    if (key === 'mainSource') {
      const ids = sourceIdsOf(value);
      return ids.length === 0 ? undefined : ids.join(',');
    }
    return value === undefined || value === null ? undefined : String(value);
  }

  //The decoded state; a value the device did not report is undefined
  function snapshot() {
    const calls = raw.calls === undefined || raw.calls === '' ? NaN : Number(raw.calls);
    const ids = raw.mainSource === undefined || raw.mainSource === '' ? undefined : raw.mainSource.split(',');
    return {
      //The source ids of Status Video Input MainVideoSource as text, for example '1' or '1,2' (a composite may report several)
      mainSource: ids === undefined ? undefined : ids.join(','),
      //The connector ids of those sources through Status Video Input Source[n] ConnectorId (undefined for a source without one)
      mainConnectors: ids === undefined ? undefined : ids.map((id) => (sources === undefined ? id : sources.get(id))),
      speakerTrack: raw.speakerTrack === 'Active' ? true : raw.speakerTrack === 'Inactive' ? false : undefined,
      //true / false when the device reports the availability of SpeakerTrack, undefined when it cannot be read
      speakerTrackAvailable: raw.speakerTrackAvailability === undefined || raw.speakerTrackAvailability === '' ? undefined : raw.speakerTrackAvailability === 'Available',
      calls: isNaN(calls) ? undefined : calls
    };
  }

  //fn(key, payload) runs on every status or event after it was registered. Keys: the SOURCES, 'cameras' (a camera
  //connected or disconnected), 'pageOpened' and 'pageClosed' (payload: the PageId), 'presetListUpdated'
  const onChange = (fn) => { listeners.push(fn); };

  function notify(key, payload) {
    for (const fn of listeners) {
      try {
        fn(key, payload);
      } catch (e) {
        log.error({ 'Error': e, 'Message': 'A state listener failed', 'Associated_Function': 'notify()' });
      }
    }
  }

  function listen(root, path, handler) {
    try {
      path.reduce((node, part) => node[part], root).on(handler);
    } catch (e) {
      log.warn({ 'Error': e, 'Message': `Cannot watch ${path.join(' ')}`, 'Associated_Function': 'listen()' });
    }
  }

  //Reads Status Video Input Source; a source without a connector, or a status that cannot be read, leaves the source id as it is
  async function loadSources() {
    try {
      const answer = await withTimeout(Promise.resolve().then(() => xapi.Status.Video.Input.Source.get()), COMMAND_TIMEOUT_MS, 'Status Video Input Source');
      const map = parseSources(answer);
      if (map.size === 0) {
        throw new Error('no Source with a ConnectorId');
      }
      sources = map;
      fallbackLogged = false;
    } catch (e) {
      sources = undefined;
      if (!fallbackLogged) {
        fallbackLogged = true;
        log.debug({ 'Error': e, 'Message': 'Status Video Input Source cannot be read, the source id of the main video source is used as connector id', 'Associated_Function': 'loadSources()' });
      }
    }
  }

  //One read at a time; a change that arrives while one runs makes it run again, so an older answer never wins
  async function refreshSources() {
    if (sourcesBusy) {
      sourcesAgain = true;
      return;
    }
    sourcesBusy = true;
    try {
      do {
        sourcesAgain = false;
        await loadSources();
      } while (sourcesAgain);
    } finally {
      sourcesBusy = false;
    }
  }

  //The listeners come first; an event that arrives while the initial value is read is newer and wins
  async function start() {
    const seen = {};
    for (const [key, path] of SOURCES) {
      listen(xapi.Status, path, (value) => {
        seen[key] = true;
        raw[key] = normalize(key, value);
        notify(key);
      });
    }
    listen(xapi.Status, ['Video', 'Input', 'Source'], () => {
      refreshSources().then(() => notify('mainSource'));
    });
    listen(xapi.Status, ['Cameras', 'Camera'], (payload) => {
      if (mentionsConnected(payload)) {
        notify('cameras');
      }
    });
    listen(xapi.Event, ['UserInterface', 'Extensions', 'Event', 'PageOpened'], (event) => notify('pageOpened', event && event.PageId));
    listen(xapi.Event, ['UserInterface', 'Extensions', 'Event', 'PageClosed'], (event) => notify('pageClosed', event && event.PageId));
    //ASSUMPTION, to verify on a device: Event Camera PresetListUpdated exists; where it does not, the list is read when a page opens
    listen(xapi.Event, ['Camera', 'PresetListUpdated'], () => notify('presetListUpdated'));
    await Promise.all([refreshSources(), ...SOURCES.map(async ([key, path]) => {
      //An unknown status (SpeakerTrack on a device without it) stays undefined
      let value;
      try {
        value = await withTimeout(path.reduce((node, part) => node[part], xapi.Status).get(), COMMAND_TIMEOUT_MS, `Status ${path.join(' ')}`);
      } catch (e) {
        log.debug({ 'Error': e, 'Message': `Status ${path.join(' ')} cannot be read`, 'Associated_Function': 'start()' });
      }
      if (!seen[key] && value !== undefined && value !== null) {
        raw[key] = normalize(key, value);
      }
    })]);
  }

  //Reads one status again (a command may have failed or an event may have been missed); resolves true when the value was read
  async function refresh(key) {
    const source = SOURCES.find(([name]) => name === key);
    if (!source) {
      return false;
    }
    const path = source[1];
    try {
      const value = await withTimeout(path.reduce((node, part) => node[part], xapi.Status).get(), COMMAND_TIMEOUT_MS, `Status ${path.join(' ')}`);
      if (value === undefined || value === null) {
        return false;
      }
      raw[key] = normalize(key, value);
      return true;
    } catch (e) {
      log.debug({ 'Error': e, 'Message': `Status ${path.join(' ')} cannot be read`, 'Associated_Function': 'refresh()' });
      return false;
    }
  }

  return { start, snapshot, onChange, refresh };
}
