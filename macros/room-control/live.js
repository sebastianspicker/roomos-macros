//The live state of the device that the panel shows: status listeners (registered before the first read) and a snapshot
import xapi from 'xapi';
import { withTimeout } from '../shared/xapi.js';
import { isSharing, isMissing } from '../shared/common.js';
import { COMMAND_TIMEOUT_MS } from './constants.js';

//key -> path of the status; the values are the raw strings of the device
const SOURCES = [
  ['volume', ['Audio', 'Volume']],
  ['selfviewMode', ['Video', 'Selfview', 'Mode']],
  ['selfviewFullscreen', ['Video', 'Selfview', 'FullscreenMode']],
  ['standby', ['Standby', 'State']],
  ['speakerTrack', ['Cameras', 'SpeakerTrack', 'Status']],
  ['speakerTrackAvailability', ['Cameras', 'SpeakerTrack', 'Availability']],
  ['dnd', ['Conference', 'DoNotDisturb']],
  ['calls', ['SystemUnit', 'State', 'NumberOfActiveCalls']],
  ['presentation', ['Conference', 'Presentation', 'LocalInstance']]
];

//ASSUMPTION, to verify on a device (isSharing, shared/common.js): Status Conference Presentation LocalInstance is an empty list when nothing is shared
//and a list (or object) with the instance otherwise, and an event of it is about one instance (so the whole list is read again)

//The value of a status as it is kept in raw; the instances of a presentation are a list, which is read as shared
//or not, and whether the far end sees one of them ('Remote'). SendingMode: LocalOnly, LocalRemote or Off; one that is missing counts as remote
const reachesFarEnd = (value) => (Array.isArray(value) ? value : [value]).some((entry) => !entry || !['LocalOnly', 'Off'].includes(entry.SendingMode));
const decode = (key, value) => (key === 'presentation' ? (!isSharing(value) ? 'No' : (reachesFarEnd(value) ? 'Remote' : 'Local')) : String(value));

//ASSUMPTION, to verify on a device: without a local presentation the status may be missing ("No match on address expression");
//for the presentation that counts as nothing shared, any other failure as unknown (the value stays as it was)
const NO_MATCH_REGEX = /no match on address expression/i;
const noPresentation = (key, e) => key === 'presentation' && isMissing(e, NO_MATCH_REGEX);

const STANDBY = { Off: 'awake', Halfwake: 'halfwake', Standby: 'standby', EnteringStandby: 'standby' };

export function createLive({ log }) {
  const raw = {};
  const listeners = [];

  //The decoded state; a value the device did not report is undefined
  function snapshot() {
    const volume = raw.volume === undefined || raw.volume === '' ? NaN : Number(raw.volume);
    let selfview;
    if (raw.selfviewMode === 'Off') {
      selfview = 'off';
    } else if (raw.selfviewMode === 'On') {
      selfview = raw.selfviewFullscreen === 'On' ? 'fullscreen' : 'pip';
    }
    return {
      volume: isNaN(volume) ? undefined : volume,
      selfview,
      standby: STANDBY[raw.standby],
      speakerTrack: raw.speakerTrack === 'Active' ? true : raw.speakerTrack === 'Inactive' ? false : undefined,
      //true / false when the device reports the availability of SpeakerTrack, undefined when it cannot be read
      speakerTrackAvailable: raw.speakerTrackAvailability === undefined || raw.speakerTrackAvailability === '' ? undefined : raw.speakerTrackAvailability === 'Available',
      dnd: raw.dnd === 'Active' ? true : raw.dnd === 'Inactive' ? false : undefined,
      //The number of active calls, undefined when it cannot be read
      calls: raw.calls === undefined || raw.calls === '' || isNaN(Number(raw.calls)) ? undefined : Number(raw.calls),
      //Whether a presentation is shared from this device
      presenting: raw.presentation === undefined ? undefined : raw.presentation !== 'No',
      //Whether the far end of a call sees it
      presentingRemote: raw.presentation === undefined ? undefined : raw.presentation === 'Remote'
    };
  }

  //fn(key) runs on every status event after the first reads
  const onChange = (fn) => { listeners.push(fn); };

  function notify(key) {
    for (const fn of listeners) {
      try {
        fn(key);
      } catch (e) {
        log.error({ 'Error': e, 'Message': 'A state listener failed', 'Associated_Function': 'notify()' });
      }
    }
  }

  //The listeners come first; an event that arrives while the initial value is read is newer and wins
  async function start() {
    const seen = {};
    for (const [key, path] of SOURCES) {
      try {
        path.reduce((node, part) => node[part], xapi.Status).on((value) => {
          seen[key] = true;
          if (key === 'presentation') {
            //An event of a list status is about one instance (also when it is gone), so the whole list is read again
            refresh(key).then(() => notify(key));
            return;
          }
          raw[key] = value === undefined || value === null ? undefined : String(value);
          notify(key);
        });
      } catch (e) {
        log.warn({ 'Error': e, 'Message': `Cannot watch Status ${path.join(' ')}`, 'Associated_Function': 'start()' });
      }
    }
    await Promise.all(SOURCES.map(async ([key, path]) => {
      //An unknown status (SpeakerTrack on a device without it) stays undefined
      let value;
      let failed = false;
      try {
        value = await withTimeout(path.reduce((node, part) => node[part], xapi.Status).get(), COMMAND_TIMEOUT_MS, `Status ${path.join(' ')}`);
      } catch (e) {
        if (noPresentation(key, e)) {
          value = [];
        } else {
          failed = true;
          log.debug({ 'Error': e, 'Message': `Status ${path.join(' ')} cannot be read`, 'Associated_Function': 'start()' });
        }
      }
      //An empty answer for the presentation means nothing is shared
      const answered = !failed && (key === 'presentation' || (value !== undefined && value !== null));
      if (!seen[key] && answered) {
        raw[key] = decode(key, value);
      }
    }));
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
      if ((value === undefined || value === null) && key !== 'presentation') {
        return false;
      }
      raw[key] = decode(key, value);
      return true;
    } catch (e) {
      if (noPresentation(key, e)) {
        raw[key] = decode(key, []);
        return true;
      }
      log.debug({ 'Error': e, 'Message': `Status ${path.join(' ')} cannot be read`, 'Associated_Function': 'refresh()' });
      return false;
    }
  }

  return { start, snapshot, onChange, refresh };
}
