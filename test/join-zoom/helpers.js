// Helpers of the Join_Zoom tests: boots dist/Join_Zoom.js, optionally with other values in its configuration block
import { bootMacro, restartMacro, cleanupAll, widget, textInput, promptResponse, panelClicked } from '../support/macro-harness.js';
import { configVariant } from '../support/variant.js';
import { xmlOf as panelXml, hasWidget as widgetIn, inputs as inputsOf, prompts as promptsOf } from '../support/ui.js';
import { logsOf, logDump } from '../support/logs.js';
import { setCalls, connectCall as connect, endCall as end } from '../support/calls.js';

export { cleanupAll, widget, textInput, promptResponse, panelClicked, setCalls, logDump };
export { logsOf as logs };

export const NAME = 'Join_Zoom';
export const STORAGE_NAME = 'Join_Zoom_Storage';
export const PREFIX = 'prjZOOM_';
export const PANEL = 'prjZOOM_join';
export const TOOLS_PANEL = 'prjZOOM_tools';
export const W = {
  meetingId: 'prjZOOM_meetingid',
  meetingIdEnter: 'prjZOOM_meetingid_enter',
  passcode: 'prjZOOM_passcode',
  passcodeEnter: 'prjZOOM_passcode_enter',
  role: 'prjZOOM_role',
  hostKey: 'prjZOOM_hostkey',
  connect: 'prjZOOM_connect',
  personalInfo: 'prjZOOM_personal_info',
  storeMeetingId: 'prjZOOM_store_meetingid',
  storePasscode: 'prjZOOM_store_passcode',
  storeHostKey: 'prjZOOM_store_hostkey',
  personalStart: 'prjZOOM_personal_start',
  personalClear: 'prjZOOM_personal_clear'
};
export const FB = {
  meetingId: 'prjZOOM_fb_meetingid',
  role: 'prjZOOM_fb_role',
  passcode: 'prjZOOM_fb_passcode',
  hostKey: 'prjZOOM_fb_hostkey',
  confirm: 'prjZOOM_fb_confirm',
  missingPasscode: 'prjZOOM_fb_missing_passcode',
  connecting: 'prjZOOM_fb_connecting',
  personalMeetingId: 'prjZOOM_fb_p_meetingid',
  personalPasscode: 'prjZOOM_fb_p_passcode',
  personalHostKey: 'prjZOOM_fb_p_hostkey',
  personalClear: 'prjZOOM_fb_p_clear',
  pin: 'prjZOOM_fb_pin'
};
export const tool = (name) => `prjZOOM_tool_${name}`;

const enumOf = (values) => (v) => typeof v === 'string' && values.includes(v);

// Commands and config of the device that the offline mock does not know (by default); only for the tests that need them
export function extras() {
  return {
    extraCommands: {
      'audio sound play': (args, _body, { mock }) => {
        mock.records.push({ kind: 'audio sound play', args });
        return {};
      },
      'callhistory get': (args, _body, { mock }) => {
        mock.records.push({ kind: 'callhistory get', args });
        return { Entry: mock.history.slice(0, Number(args?.Limit ?? mock.history.length)) };
      },
      'callhistory deleteentry': (args, _body, { mock }) => {
        mock.records.push({ kind: 'callhistory deleteentry', args });
        mock.history = mock.history.filter((entry) => String(entry.CallHistoryId) !== String(args?.CallHistoryId));
        return {};
      }
    },
    extraConfigSchema: [[/^UserInterface Features Call JoinWebex$/i, enumOf(['Auto', 'Hidden'])]]
  };
}

// (Not bootReady: the call history exists before the macro's first read at the start)
async function ready(run) {
  await run.mock.loaded;
  run.mock.history ??= [];
  await run.clock.advance(5000);
  return run;
}

// overrides: deep-merged into the configuration of the macro; other options go to bootMacro
export async function boot({ overrides, ...options } = {}) {
  const file = configVariant(NAME, overrides);
  const withExtras = extras();
  const run = await ready(await bootMacro({
    name: NAME, file, ...withExtras, ...options,
    extraCommands: { ...withExtras.extraCommands, ...options.extraCommands },
    extraConfigSchema: [...withExtras.extraConfigSchema, ...(options.extraConfigSchema ?? [])]
  }));
  return { ...run, file };
}

export async function restart(prev, options = {}) {
  const withExtras = extras();
  return ready(await restartMacro(prev, { file: prev.file, ...withExtras, ...options }));
}

export const advance = (run, ms = 0) => run.clock.advance(ms);

export async function tap(run, id, value) {
  widget(run.mock, id, 'pressed', value);
  await advance(run);
  widget(run.mock, id, 'released', value);
  await advance(run);
}

export async function answer(run, feedbackId, text) {
  textInput(run.mock, feedbackId, text);
  await advance(run);
}

export async function choose(run, feedbackId, optionId) {
  promptResponse(run.mock, feedbackId, String(optionId));
  await advance(run);
}

// The user dismisses a text input: a Clear event that is no echo of the display or of an answer
export async function dismiss(run, feedbackId) {
  await advance(run, 1000);
  run.mock.emit('UserInterface Message TextInput Clear', { FeedbackId: feedbackId });
  await advance(run);
}

export const xmlOf = (mock, id = PANEL) => panelXml(mock, id);
export const entryOf = (mock) => mock.getStore(STORAGE_NAME)?.Join_Zoom ?? {};
export const dials = (mock) => mock.records.filter((r) => r.kind === 'dial').map((r) => r.args.Number);
export const dtmf = (mock) => mock.commandsOf('call dtmfsend').map((c) => c.args);
export const inputs = (mock) => inputsOf(mock, { args: true });
export const prompts = (mock) => promptsOf(mock, { args: true });
export const lastInput = (mock) => inputs(mock).at(-1);
export const lastPrompt = (mock) => prompts(mock).at(-1);
export const widgetValue = (mock, id) => mock.widgets.get(id);
export const hasWidget = (mock, id, panel = PANEL) => widgetIn(mock, id, panel);

// A call of the device (see support/calls.js)
export const connectCall = (run, remoteNumber, id = '1') => connect(run, remoteNumber, id);
export const endCall = (run, id = '1') => end(run, id);
