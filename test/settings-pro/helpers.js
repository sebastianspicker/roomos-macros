// Helpers of the Settings_Pro tests: boots dist/Settings_Pro.js with a PIN, the documentation of the settings that the panel
// needs (the device profiles do not document them: test-local docs) and the commands that the mock does not know
import { bootReady, restartReady, cleanupAll, widget, textInput, promptResponse } from '../support/macro-harness.js';
import { configVariant } from '../support/variant.js';
import { pinActions } from '../support/pin.js';
import { alerts, inputs, xmlOf as panelXml, setValues } from '../support/ui.js';
import { logsOf, allLogs } from '../support/logs.js';
import { literal, integer, schemaFromDocs } from '../../scripts/simulator/devices/common.js';

export { cleanupAll, widget, textInput, alerts, setValues, allLogs };
export { logsOf as logs };

export const NAME = 'Settings_Pro';
export const STORAGE_NAME = 'Settings_Pro_Storage';
export const PANEL = 'prjSP_panel';
export const PREFIX = 'prjSP_';
export const PIN = '4711';
export const W = {
  ultrasound: 'prjSP_ultrasound',
  hideAll: 'prjSP_hideall',
  halfwake: 'prjSP_halfwake',
  stStart: 'prjSP_st_start',
  stStop: 'prjSP_st_stop',
  usbc: 'prjSP_usbc',
  usbcText: 'prjSP_usbc_text',
  shareAudio: 'prjSP_shareaudio',
  fgPreset: 'prjSP_fg_preset',
  fgScale: 'prjSP_fg_scale',
  fgX: 'prjSP_fg_x',
  fgY: 'prjSP_fg_y',
  fgOpacity: 'prjSP_fg_opacity',
  webOpen: 'prjSP_web_open',
  webRecent: 'prjSP_web_recent',
  keepWebData: 'prjSP_keepwebdata',
  webClear: 'prjSP_web_clear',
  debugging: 'prjSP_debugging'
};

// What a real device documents (ASSUMED value spaces) and the values it has at the start
export const SETTING_DOCS = {
  'Configuration Audio Ultrasound MaxVolume': integer(0, 90),
  'Configuration UserInterface Features HideAll': literal('True', 'False'),
  'Configuration Standby Halfwake Mode': literal('Auto', 'Manual'),
  'Configuration Audio Input HDMI 1 VideoAssociation MuteOnInactiveVideo': literal('On', 'Off'),
  'Configuration RoomCleanup AutoRun ContentType WebData': literal('Off', 'Daily'),
  'Configuration WebEngine RemoteDebugging': literal('On', 'Off'),
  'Command Cameras SpeakerTrack Diagnostics Start': {},
  'Command Cameras SpeakerTrack Diagnostics Stop': {},
  'Command Cameras Background ForegroundParameters Set': {},
  'Command WebEngine DeleteStorage': {}
};
export const USBC_DOCS = { 'Configuration Audio Input USBC 1 Level': integer(-24, 0) };
export const SETTING_CONFIG = {
  'Audio Ultrasound MaxVolume': '60',
  'UserInterface Features HideAll': 'False',
  'Standby Halfwake Mode': 'Auto',
  'Audio Input HDMI 1 VideoAssociation MuteOnInactiveVideo': 'On',
  'RoomCleanup AutoRun ContentType WebData': 'Daily',
  'WebEngine RemoteDebugging': 'Off'
};
export const USBC_CONFIG = { 'Audio Input USBC 1 Level': '-12' };
// Without the settings the device has none of their values either (undefined removes a value of the profile, e.g. the HideAll of the Room 55)
const NO_SETTING_CONFIG = Object.fromEntries(Object.keys(SETTING_CONFIG).map((path) => [path, undefined]));

// The commands the mock does not implement: they are recorded in mock.records
const record = (kind) => (args, _body, { mock }) => {
  mock.records.push({ kind, args });
  return {};
};
const EXTRA_COMMANDS = {
  'cameras speakertrack diagnostics start': record('diagnostics start'),
  'cameras speakertrack diagnostics stop': record('diagnostics stop'),
  'cameras background foregroundparameters set': record('foreground set')
};

// The next `times` reads of this configuration fail with an error that does not say "path missing"
export const failGet = (path, times = 1) => `globalThis.__xapi.failConfigGet(${JSON.stringify(path)}, new Error('busy'), { times: ${times} });`;
export const failSet = (path, times = 1) => `globalThis.__xapi.failConfigSet(${JSON.stringify(path)}, new Error('busy'), { times: ${times} });`;
// xapi.doc() of the paths that match the pattern never answers (a probe that times out)
export const hangDoc = (pattern) => `{ const doc = globalThis.__xapi.doc; globalThis.__xapi.doc = (path) => (${pattern}.test(String(path)) ? new Promise(() => {}) : doc(path)); }`;

// overrides: deep-merged into the configuration of the macro (the PIN is set unless overrides has one);
// usbc: true adds the USB-C level setting to the device (default: on the deskPro only);
// docs/config/extraCommands: added to the defaults above; settings: false boots without the documentation and the values of the settings
export async function boot({ overrides = {}, profile = 'room55', docs, config, usbc = profile === 'deskPro', settings = true, extraCommands, prelude, ...options } = {}) {
  const file = configVariant(NAME, { pin: PIN, ...overrides }, { prelude });
  const allDocs = { ...(settings ? SETTING_DOCS : {}), ...(usbc ? USBC_DOCS : {}), ...docs };
  const allConfig = { ...(settings ? SETTING_CONFIG : NO_SETTING_CONFIG), ...(usbc ? USBC_CONFIG : {}), ...config };
  const boots = {
    name: NAME,
    file,
    profile,
    docs: allDocs,
    config: allConfig,
    extraConfigSchema: schemaFromDocs(allDocs),
    extraCommands: { ...EXTRA_COMMANDS, ...extraCommands },
    ...options
  };
  const run = await bootReady(boots);
  return { ...run, file, boots: { ...boots, overrides } };
}

// overrides: replaces the overrides of the first boot (the PIN stays unless it has one); prelude: see configVariant (not repeated)
export async function restart(prev, { overrides = prev.boots.overrides, prelude, ...options } = {}) {
  const { docs, extraConfigSchema, extraCommands } = prev.boots;
  const file = configVariant(NAME, { pin: PIN, ...overrides }, { prelude });
  return {
    ...(await restartReady(prev, { file, docs, extraConfigSchema, extraCommands, ...options })),
    file,
    boots: { ...prev.boots, overrides }
  };
}

export const advance = (run, ms = 0) => run.clock.advance(ms);
export const MINUTE = 60000;

export const xmlOf = (mock) => panelXml(mock, PANEL);
export const pinPrompts = (mock) => inputs(mock, { feedbackId: 'prjSP_pin' });
export const configSets = (mock, path) => mock.configLog.filter((c) => c.path.toLowerCase() === path.toLowerCase());

export const { press, enterPin, pressWithPin, cancelPin } = pinActions('prjSP_pin', PIN);

// The question before "Hide all": '2' hides, '1' cancels
export async function answerHide(run, option = '2') {
  promptResponse(run.mock, 'prjSP_hide', option);
  await advance(run, 100);
}
export async function hideAll(run) {
  await pressWithPin(run, W.hideAll, 'changed', 'on');
  await answerHide(run);
}
