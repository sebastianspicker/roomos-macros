// Helpers of the Call_Guard tests: boots dist/Call_Guard.js, optionally with other values in its configuration block
import { bootReady, restartReady, cleanupAll, panelClicked, textInput } from '../support/macro-harness.js';
import { configVariant } from '../support/variant.js';
import { alerts as alertsOf, inputs } from '../support/ui.js';
import { logsOf, messageOf, warnings, errors, logDump } from '../support/logs.js';
import { setCalls as setCallsWith } from '../support/calls.js';

export { cleanupAll, logsOf, messageOf, warnings, errors };
export { logDump as allLogs };

export const NAME = 'Call_Guard';
export const STORAGE_NAME = 'Call_Guard_Storage';
export const PREFIX = 'prjCG_';
export const PANEL = 'prjCG_bypass';
export const PIN_FEEDBACK = 'prjCG_fb_pin';
export const PIN = '4711';
export const MINUTE = 60000;

// The allow list of most tests
export const LIST = ['zoomcrc.com', '.uni.example', '+4930123456', 'prefix:+49341'];
export const WITH_BYPASS = { bypass: { pin: PIN, minutes: 10 } };

const record = (kind) => (args, _body, { mock }) => {
  mock.records.push({ kind, args });
  return {};
};
// The commands that the mock does not implement (or answers differently); every one is recorded
const EXTRA = {
  'call reject': record('call reject'),
  'userinterface extensions panel update': record('panel update')
};

// overrides: deep-merged into the configuration of the macro (arrays replace); the allow list is LIST unless overridden;
// other options go to bootMacro. (Not createBooter: boot merges extraCommands with EXTRA, restart replaces EXTRA)
export async function boot({ overrides, extraCommands, ...options } = {}) {
  const file = configVariant(NAME, { allow: LIST, ...overrides });
  const run = await bootReady({ name: NAME, file, extraCommands: { ...EXTRA, ...extraCommands }, ...options });
  return { ...run, file };
}

export async function restart(prev, options = {}) {
  return restartReady(prev, { file: prev.file, extraCommands: EXTRA, ...options });
}

export const advance = (run, ms = 0) => run.clock.advance(ms);

// --- Calls --------------------------------------------------------------------------------------------------------------
export const outgoing = (id, RemoteNumber, extra = {}) => ({ id, Direction: 'Outgoing', Status: 'Dialling', RemoteNumber, ...extra });
export const incoming = (id, RemoteNumber, extra = {}) => ({ id, Direction: 'Incoming', Status: 'Ringing', RemoteNumber, ...extra });

// The status Call as the feedback reports it
export const setCalls = (mock, calls) => setCallsWith(mock, calls, { defaults: { CallType: 'Video' } });
export async function calls(run, list) {
  setCalls(run.mock, list);
  await advance(run, 100);
}

// --- What happened ------------------------------------------------------------------------------------------------------
export const disconnects = (mock) => mock.recordsOf('call disconnect').map((r) => r.args);
export const rejects = (mock) => mock.recordsOf('call reject').map((r) => r.args);
export const alerts = (mock) => alertsOf(mock, { args: true });
export const prompts = (mock) => inputs(mock, { feedbackId: PIN_FEEDBACK });
export const labels = (mock) => mock.recordsOf('panel update').map((r) => r.args.Name);

// --- The bypass ---------------------------------------------------------------------------------------------------------
export const tap = async (run) => { panelClicked(run.mock, PANEL); await advance(run, 100); };
export const enterPin = async (run, pin = PIN) => { textInput(run.mock, PIN_FEEDBACK, pin); await advance(run, 100); };
export async function unlock(run) {
  await tap(run);
  await enterPin(run);
}
