// Helpers of the SIP_Join tests: boots dist/SIP_Join.js, optionally with other values in its configuration block
import { createBooter, cleanupAll, panelClicked, promptResponse, textInput } from '../support/macro-harness.js';
import { uiOf, alerts as alertsOf, prompts, inputs, xmlOf as panelXml } from '../support/ui.js';
import { logsOf, messageOf, warnings, infoLines, logDump } from '../support/logs.js';
import { connectCall as connect, endCall as end } from '../support/calls.js';

export { cleanupAll, panelClicked, promptResponse, textInput, uiOf, prompts, inputs, logsOf, messageOf, warnings, infoLines };
export { setCalls } from '../support/calls.js';
export { logDump as allLogs };

export const NAME = 'SIP_Join';
export const STORAGE_NAME = 'SIP_Join_Storage';
export const PREFIX = 'prjSIP_';
export const PANEL = 'prjSIP_join';
export const FB = { provider: 'prjSIP_fb_provider', number: 'prjSIP_fb_number', pin: 'prjSIP_fb_pin' };

// Providers for the tests (the default configuration holds DFNconf)
export const DFN = {
  id: 'dfnconf', name: 'DFNconf', verified: true, dialTemplate: '{number}@conf.dfn.de', numberDigits: { min: 4, max: 12 },
  pin: { ask: 'optional', digits: { min: 4, max: 10 }, dtmfTemplate: '{pin}#', delaySeconds: 4 }
};
export const PEXIP = {
  id: 'pexip', name: 'Pexip', verified: false, dialTemplate: '{number}@pexip.example.com', numberDigits: { min: 4, max: 8 },
  pin: { ask: 'required', digits: { min: 4, max: 8 }, dtmfTemplate: '{pin}#', delaySeconds: 2 }
};
export const NEVER = { ...PEXIP, id: 'plain', name: 'Plain', dialTemplate: '{number}@plain.example.com', pin: { ask: 'never' } };
export const IN_DIAL = {
  ...PEXIP, id: 'indial', name: 'InDial', dialTemplate: '{number}*{pin}@bridge.example.org',
  pin: { ask: 'required', digits: { min: 4, max: 8 }, dtmfTemplate: '', delaySeconds: 0 }
};
export const providers = (...list) => ({ providers: list });

// overrides: deep-merged into the configuration of the macro (arrays replace); other options go to bootMacro
export const { boot, restart } = createBooter({ name: NAME });

export const advance = (run, ms = 0) => run.clock.advance(ms);
export const MINUTE = 60000;

export const alerts = (mock) => alertsOf(mock, { args: true });
export const dials = (mock) => mock.records.filter((r) => r.kind === 'dial').map((r) => r.args.Number);
export const dtmf = (mock) => mock.commandsOf('call dtmfsend').map((c) => c.args);

export const xmlOf = (mock) => panelXml(mock, PANEL);

// The FeedbackId the latest display of a step was shown with (each flow has its own number)
export function idOf(mock, which) {
  const shown = which === 'provider' ? prompts(mock) : inputs(mock).filter((input) => input.args.FeedbackId.startsWith(`${FB[which]}_`));
  return shown.at(-1)?.args.FeedbackId ?? `${FB[which]}_0`;
}
export const lastInput = (mock) => inputs(mock).at(-1)?.args;
export const tap = async (run) => { panelClicked(run.mock, PANEL); await advance(run, 100); };
export const choose = async (run, option) => { promptResponse(run.mock, idOf(run.mock, 'provider'), String(option)); await advance(run, 100); };
export const answer = async (run, which, text) => { textInput(run.mock, idOf(run.mock, which), text); await advance(run, 100); };

// A dismissal of a step: the device reports it later than the echo
export async function dismiss(run, which) {
  const id = idOf(run.mock, which);
  await advance(run, 1000);
  run.mock.emit(which === 'provider' ? 'UserInterface Message Prompt Cleared' : 'UserInterface Message TextInput Clear', { FeedbackId: id });
  await advance(run, 100);
}

// A call of the device (see support/calls.js), the macro gets 100 ms to react
export const connectCall = (run, remoteNumber, id = '1') => connect(run, remoteNumber, id, { ms: 100 });
export const endCall = (run, id = '1', cause = {}) => end(run, id, { cause, ms: 100 });
