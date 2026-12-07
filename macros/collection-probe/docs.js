//Section A: xapi.doc and the shapes of errors
import xapi from 'xapi';
import { shape } from '../shared/probe.js';
import { ask, describeError } from './context.js';

const DOC_PATHS = [
  'Configuration Audio DefaultVolume',
  'Configuration UserInterface Language',
  'Status Audio Volume',
  'Configuration Cameras Camera 1 Brightness Mode'
];

const COMMAND_DOCS = [
  'UserInterface Extensions Panel Update',
  'UserInterface Extensions Panel Save',
  'WebEngine DeleteStorage',
  'HttpClient Post',
  'UserInterface Message TextInput Display',
  'UserInterface Message Prompt Display',
  'Cameras Background ForegroundParameters Set',
  'Video Input SetMainVideoSource',
  'Camera Ramp',
  'Camera PositionReset',
  'Message Send',
  'Call DTMFSend',
  'Conference DoNotDisturb Activate',
  'Dial',
  'Audio Microphones ToggleMute',
  'Video Selfview Set',
  'Bookings List'
];

const EVENT_DOCS = [
  'Event Camera PresetListUpdated',
  'Event UserInterface Extensions Event PageOpened',
  'Event UserInterface Extensions Event PageClosed',
  'Event Bookings'
];

//The exact error of a call that must fail (the paths do not exist, so nothing can change)
function askError(label, call) {
  return ask(label, async () => {
    try {
      return { resolved: shape(await call()) };
    } catch (e) {
      return describeError(e);
    }
  });
}

export async function askDocs() {
  await ask('typeof xapi.doc', () => typeof xapi.doc);
  for (const path of DOC_PATHS) {
    await ask(`doc ${path}`, () => xapi.doc(path));
  }
  await ask('doc array form Configuration Audio DefaultVolume', () => xapi.doc(['Configuration', 'Audio', 'DefaultVolume']));
  for (const path of COMMAND_DOCS) {
    await ask(`doc Command ${path}`, () => xapi.doc(`Command ${path}`));
  }
  for (const path of EVENT_DOCS) {
    await ask(`doc ${path}`, () => xapi.doc(path));
  }
  await askError('error of xapi.doc(Configuration Does Not Exist)', () => xapi.doc('Configuration Does Not Exist'));
  await askError('error of xapi.config.get(Does Not Exist)', () => xapi.config.get('Does Not Exist'));
  await askError('error of xapi.status.get(Does Not Exist)', () => xapi.status.get('Does Not Exist'));
  await askError('error of xapi.Command.Does.Not.Exist()', () => xapi.Command.Does.Not.Exist());
}
