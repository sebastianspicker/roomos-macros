// Helpers of the Room_Reset tests: boots dist/Room_Reset.js, optionally with another macro configuration
import { createBooter, cleanupAll, panelClicked, promptResponse } from '../support/macro-harness.js';
import { envelope, fromPeer, forged, answering, published as publishedOn } from '../support/bus.js';
import { logsOf, logText, warningTexts, infoTexts } from '../support/logs.js';

export { cleanupAll, panelClicked, promptResponse, envelope, fromPeer, forged, answering, logsOf, logText };
export { warningTexts as warnings, infoTexts as infoLines };

export const NAME = 'Room_Reset';
export const PREFIX = 'prjRR_';
export const PANEL = 'prjRR_panel';
export const FEEDBACK = 'prjRR_fb_confirm';
export const STORAGE = 'Room_Reset_Storage';
export const CALLS = 'SystemUnit State NumberOfActiveCalls';
export const STANDBY = 'Standby State';
export const PRESENCE = 'RoomAnalytics PeoplePresence';

// The commands a reset can send, in the order it sends them
export const ACTION_COMMANDS = [
  'presentation stop', 'video selfview set', 'video input mainvideo unmute', 'camera preset activate', 'audio volume set',
  'audio microphones unmute', 'conference donotdisturb deactivate', 'userinterface webview clear', 'callhistory deleteall'
];

// The profiles document few commands; a device that has them answers xapi.doc() for them
export const COMMAND_DOCS = {
  'Command Presentation Stop': {},
  'Command Video Selfview Set': {},
  'Command Video Input MainVideo Unmute': {},
  'Command Camera Preset Activate': {},
  'Command Audio Microphones Unmute': {},
  'Command Conference DoNotDisturb Deactivate': {},
  'Command UserInterface WebView Clear': {},
  'Command CallHistory DeleteAll': {}
};

// A room that somebody left in a state a reset has to change
export const DIRTY = {
  'Conference Presentation LocalInstance': [{ Source: '2' }],
  'Video Selfview Mode': 'On',
  'Video Input MainVideoMute': 'On',
  'Audio Volume': '80',
  'Audio Microphones Mute': 'On',
  'Conference DoNotDisturb': 'Active'
};

// overrides: values of the macro configuration (deep-merged); other options go to bootMacro
export const { boot, restart } = createBooter({ name: NAME, defaults: { docs: COMMAND_DOCS, extraCommands: answering() }, restartDefaults: { docs: COMMAND_DOCS, extraCommands: answering() } });

export const advance = (run, ms = 0) => run.clock.advance(ms);
export const MINUTE = 60000;

// --- The bus ------------------------------------------------------------------------------------------------------------
export const USB = 'usb-mode/state';
export const PRIVACY = 'privacy/state';

// What Room_Reset published: the messages on Message Send with the given topic
export const published = (mock, topic = 'room-reset/done') => publishedOn(mock, topic);
export const resets = (mock) => published(mock);

// --- Commands -----------------------------------------------------------------------------------------------------------
export const actionKeys = (mock) => mock.commands.map((command) => command.key).filter((key) => ACTION_COMMANDS.includes(key));

// Listeners for these paths cannot be registered (the device does not know them). The macro registers its listeners after its
// first Message Send (the query for USB mode), so the paths are marked then
export function unknownPaths(...paths) {
  const send = answering({})['message send'];
  return {
    'message send': (args, body, api) => {
      for (const path of paths) api.mock.failRegistration(path);
      return send(args, body, api);
    }
  };
}

// Commands with this key wait until release() (the mock's hold)
export const hold = (mock, key) => mock.hold(key);
