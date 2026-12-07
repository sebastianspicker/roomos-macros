//Section G: the assumptions of the macros of round 2 (Call_Guard, Call_Feedback, Room_Usage, Mute_Guard of Soft_Mute, Room_Control, Health_Monitor,
//Macro_Manager), see docs/collection-probe.md. Last, so the ids of A to F stay as documented. Only reads: documentation, status, configuration
//and Macros Macro Get (the content is never logged, only the version of its banner). The listeners (status changes and events) only log during the
//window. Nothing here changes the device.
import xapi from 'xapi';
import { pick, shape, attempt, failed, show } from '../shared/probe.js';
import { parseVersion } from '../shared/version.js';
import { ask, askStatus, askEach, status, LONG_MS, keysOf } from './context.js';
import { IMAGE_SETTINGS } from './reads.js';
import { events } from './events.js';

const DOC_PATHS = [
  //Mute_Guard: the meter, repeated Start, and the level event
  'Command Audio VuMeter Start',
  'Command Audio VuMeter Stop',
  'Event Audio Input Connectors Microphone',
  //Call_Guard: Reject and Disconnect with CallId, and the events of a call that is set up or ended
  'Command Call Reject',
  'Command Call Disconnect',
  'Event OutgoingCallIndication',
  'Event CallDisconnect',
  //Room_Control: the values of SendingMode
  'Command Presentation Start'
];

const MAX_DEVICES = 5;
const DEVICE_ID = /^\d{1,6}$/;

//CallId and Duration are logged only as numbers, so nothing else (an address, a name) ends up in the log
const NUMERIC = /^\d+$/;
const numeric = value => (typeof value === 'number' || (typeof value === 'string' && NUMERIC.test(value)) ? value : '<non-numeric>');


//kind: label of the log line; format: what is logged of the payload. The path is a status path or, with type 'event', an event path.
//The kinds differ from those of section C, because the events of one kind are counted together.
const WATCHES = [
  { kind: 'NumberOfActiveCalls', type: 'status', path: 'SystemUnit State NumberOfActiveCalls', format: v => v },
  { kind: 'NumberOfInProgressCalls', type: 'status', path: 'SystemUnit State NumberOfInProgressCalls', format: v => v },
  //The number and address of a call are never logged: only the field names and the values of the fields that say nothing about the other side
  { kind: 'Call (fields)', type: 'status', path: 'Call', format: v => ({ fields: keysOf(v), values: pick(v, ['id', 'Direction', 'Status', 'CallType', 'ghost']) }) },
  { kind: 'PeoplePresence', type: 'status', path: 'RoomAnalytics PeoplePresence', format: v => v },
  { kind: 'PeopleCount Current', type: 'status', path: 'RoomAnalytics PeopleCount Current', format: v => v },
  { kind: 'AmbientNoise Level A', type: 'status', path: 'RoomAnalytics AmbientNoise Level A', format: v => v },
  { kind: 'LocalInstance', type: 'status', path: 'Conference Presentation LocalInstance', format: v => v },
  { kind: 'OutgoingCallIndication', type: 'event', path: 'OutgoingCallIndication', format: v => ({ fields: keysOf(v), CallId: v ? numeric(v.CallId) : undefined }) },
  { kind: 'CallDisconnect (CallId, Duration)', type: 'event', path: 'CallDisconnect', format: v => ({ fields: keysOf(v), CallId: v ? numeric(v.CallId) : undefined, Duration: v ? numeric(v.Duration) : undefined }) },
  { kind: 'Microphone level', type: 'event', path: 'Audio Input Connectors Microphone', format: v => v }
];

//Audio_Tuning: the configuration paths it looks for ({n}: the connector, asked for 1 to 3), as in macros/audio-tuning/catalogue.js
const AUDIO_PATHS = [
  'Audio DefaultVolume', 'Audio SoundsAndAlerts RingVolume', 'Audio Ultrasound MaxVolume', 'Audio Input MicrophoneMode', 'Audio Microphones PhantomPower',
  'Audio Microphones AGC', 'Audio Microphones NoiseRemoval Mode', 'Audio Output InternalSpeaker Mode',
  'Audio Output Line {n} Level', 'Audio Output Line {n} Mode', 'Audio Output Line {n} Equalizer ID', 'Audio Output Line {n} Equalizer Mode',
  'Audio Output HDMI {n} Level', 'Audio Input Microphone {n} Level', 'Audio Input Microphone {n} Mode', 'Audio Input Microphone {n} EchoControl Mode',
  'Audio Input Microphone {n} EchoControl NoiseReduction', 'Audio Input Microphone {n} EchoControl Dereverberation',
  'Audio Input Microphone {n} Equalizer ID', 'Audio Input Microphone {n} Equalizer Mode', 'Audio Input USBMicrophone {n} Level',
  'Audio Input USBMicrophone {n} EchoControl Mode', 'Audio Input HDMI {n} Level', 'Audio Input HDMI {n} Mode', 'Audio Input USBC {n} Level'
];

async function macroNames() {
  const r = await attempt(() => xapi.command('Macros Macro Get'));
  return failed(r) ? [] : [].concat((r.value && r.value.Macro) || []).filter(macro => macro && typeof macro === 'object' && typeof macro.Name === 'string').map(macro => macro.Name);
}

//The version found in the banner of each macro (parseVersion returns nothing but a version), never the content
async function askBanners(names) {
  await ask('Command Macros Macro Get Content (banner version only)', async q => {
    const items = [];
    for (const Name of names) {
      const r = await attempt(() => xapi.command('Macros Macro Get', { Name, Content: 'True' }));
      if (failed(r)) {
        items.push({ name: Name, version: show(r) });
        continue;
      }
      const macro = [].concat((r.value && r.value.Macro) || [])[0];
      const content = macro && typeof macro.Content === 'string' ? macro.Content : null;
      const version = content === null ? undefined : parseVersion(content);
      items.push({ name: Name, startsWithComment: content === null ? null : content.trimStart().startsWith('/*'), version: version === undefined ? null : version });
    }
    q.answered = items.length > 0;
    return items;
  }, LONG_MS);
}

//What a Room Navigator reports under its own entry of the list (the ID is a number): the three figures, nothing else
async function askNavigator() {
  await ask('Status Peripherals ConnectedDevice <ID> RoomAnalytics (per device)', async q => {
    const list = await status('Peripherals ConnectedDevice');
    const entries = [].concat(list || []);
    const ids = entries.filter(entry => entry && DEVICE_ID.test(String(entry.ID))).slice(0, MAX_DEVICES).map(entry => ({ id: String(entry.ID), type: entry.Type }));
    const result = {};
    let any = false;
    for (const { id, type } of ids) {
      const r = await attempt(() => status(`Peripherals ConnectedDevice ${id} RoomAnalytics`));
      result[`${type} ${id}`] = show(r);
      any = any || !failed(r);
    }
    q.answered = any;
    if (ids.length === 0) {
      return entries.length > 0 ? 'no device with a numeric ID' : 'no connected device';
    }
    return result;
  }, LONG_MS);
}

export async function askRound2() {
  for (const path of DOC_PATHS) {
    await ask(`doc ${path}`, () => xapi.doc(path));
  }
  await askStatus('Audio Input Connectors Microphone');
  await askBanners(await macroNames());
  await askNavigator();
  for (const entry of WATCHES) {
    await ask(`listen to ${entry.type} ${entry.path}`, () => {
      events.watch(entry, handler => (entry.type === 'status' ? xapi.status.on(entry.path, handler) : xapi.event.on(entry.path, handler)));
      return 'listening';
    });
  }
  //Image_Tuning: which name the device uses for a level or a mode (Room series: Brightness DefaultLevel, Backlight DefaultMode)
  const paths = [];
  for (const name of IMAGE_SETTINGS) {
    for (const index of ['', ' 1']) {
      for (const suffix of [' DefaultLevel', ' DefaultMode']) {
        paths.push(`Configuration Cameras Camera${index} ${name}${suffix}`);
      }
    }
  }
  await askEach('doc Configuration Cameras Camera[ 1] <setting> DefaultLevel|DefaultMode', paths, path => xapi.doc(path));
  //Audio_Tuning: which connectors each setting has (every setting its own range of n) and the runtime states of noise removal and music mode
  const audio = [];
  for (const path of AUDIO_PATHS) {
    for (const n of path.includes('{n}') ? [1, 2, 3] : [0]) {
      audio.push(`Configuration ${path.replace('{n}', n)}`);
    }
  }
  audio.push('Status Audio Microphones NoiseRemoval', 'Status Audio Microphones MusicMode');
  await askEach('doc Configuration <Audio_Tuning path> (n = 1 to 3), Status Audio Microphones NoiseRemoval|MusicMode', audio, path => xapi.doc(path));
  //Audio_Tuning: the answer of the equalizer list (only its shape), only where the command is documented; it only reads
  await ask('Command Audio Equalizer List {EqualizerId: 1} (shape)', async () => {
    const doc = await attempt(() => xapi.doc('Command Audio Equalizer List'));
    return failed(doc) ? 'not documented' : shape(await xapi.command('Audio Equalizer List', { EqualizerId: 1 }));
  });
}
