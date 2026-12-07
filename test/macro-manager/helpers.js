// Helpers of the Macro_Manager tests: boots dist/Macro_Manager.js with a PIN, and the commands that the mock does not know
// (Macros Macro Activate, Macros Runtime Status) or knows without state (Deactivate, Runtime Restart, the Active field of the listing)
import { bootReady, restartReady, cleanupAll, widget, textInput, promptResponse } from '../support/macro-harness.js';
import { configVariant } from '../support/variant.js';
import { pinActions } from '../support/pin.js';
import { alerts, prompts as promptsOf, inputs, xmlOf as panelXml, setValues, saves } from '../support/ui.js';
import { logsOf, allLogs } from '../support/logs.js';

export { cleanupAll, widget, textInput, promptResponse, alerts, setValues };
export { logsOf as logs, saves as panelSaves };

export const NAME = 'Macro_Manager';
export const STORAGE_NAME = 'Macro_Manager_Storage';
export const PANEL = 'prjMM_panel';
export const PREFIX = 'prjMM_';
export const PIN = '4711';
export const W = {
  notice: 'prjMM_notice',
  runtime: 'prjMM_runtime',
  count: 'prjMM_count',
  usage: 'prjMM_usage',
  warning: 'prjMM_warning',
  pending: 'prjMM_pending',
  refresh: 'prjMM_refresh',
  apply: 'prjMM_apply'
};
export const macroId = (index) => `prjMM_macro_${index}`;
export const sizeId = (index) => `prjMM_size_${index}`;
export const OPENED = 'UserInterface Extensions Event PageOpened';
export const CLOSED = 'UserInterface Extensions Event PageClosed';

// The marker is in the content of a macro: it must never reach a log, a prompt, the storage or a panel
export const MARKER = 'MARKER_SECRET_4f9a';

// The macros of the tests besides the manager, its storage (created at the start) and USB_Mode_Version_2 (the mock adds it).
// Sorted without regard to case the rows are: Fake_A 0, Fake_B 1, Fake_C 2, Macro_Manager 3, Macro_Manager_Storage 4, USB_Mode_Version_2 5
export const MACROS = {
  Fake_A: `/* ${MARKER} */`,
  Fake_B: 'b'.repeat(1536),
  Fake_C: 'c'.repeat(100)
};

const active = (mock) => (mock.macroActive ??= new Map());

// 'macros macro get' keeps the built-in answer and adds Active (default 'True'; mock.macroActive.set(name, null) leaves it out)
const COMMANDS = {
  'macros macro get': (args, body, { mock, builtin }) => builtin('macros macro get', args, body).then((answer) => {
    //mock.noContent: names of macros whose answer has no Content; mock.hangSizes: names whose size read never answers
    if (args?.Name !== undefined && args.Content === 'True' && mock.hangSizes?.has(args.Name)) return new Promise(() => { });
    if (args?.Name !== undefined) return args.Content === 'True' && mock.noContent?.has(args.Name) ? { Macro: [{ Name: args.Name }] } : answer;
    return { Macro: answer.Macro.map((macro) => {
      const state = active(mock).has(macro.Name) ? active(mock).get(macro.Name) : 'True';
      return state === null ? macro : { ...macro, Active: state };
    }) };
  }),
  'macros macro activate': (args, _body, { mock }) => {
    if (!mock.macros.has(args?.Name)) return Promise.reject(new Error(`Macro not found: ${args?.Name}`));
    active(mock).set(args.Name, 'True');
    return {};
  },
  'macros macro deactivate': (args, _body, { mock }) => {
    if (!mock.macros.has(args?.Name)) return Promise.reject(new Error(`Macro not found: ${args?.Name}`));
    active(mock).set(args.Name, 'False');
    return {};
  },
  'macros runtime status': (_args, _body, { mock }) => ({ Status: mock.runtimeState ?? 'Running' }),
  'macros runtime restart': () => ({})
};

// overrides: deep-merged into the configuration of the macro (the PIN is set unless overrides has one); macros: the macros of the
// device besides the ones of MACROS (undefined removes one); extraCommands: added to the defaults above
export async function boot({ overrides = {}, macros, extraCommands, prelude, ...options } = {}) {
  const file = configVariant(NAME, { pin: PIN, ...overrides }, { prelude });
  const boots = { name: NAME, file, macros: { ...MACROS, ...macros }, extraCommands: { ...COMMANDS, ...extraCommands }, ...options };
  const run = await bootReady(boots);
  return { ...run, file, boots: { ...boots, overrides } };
}

export async function restart(prev, { overrides = prev.boots.overrides, ...options } = {}) {
  const file = configVariant(NAME, { pin: PIN, ...overrides });
  return {
    ...(await restartReady(prev, { file, extraCommands: prev.boots.extraCommands, ...options })),
    file,
    boots: { ...prev.boots, overrides }
  };
}

export const advance = (run, ms = 0) => run.clock.advance(ms);

export const xmlOf = (mock) => panelXml(mock, PANEL);
export const prompts = (mock) => promptsOf(mock, { feedbackId: 'prjMM_confirm' });
export const pinPrompts = (mock) => inputs(mock, { feedbackId: 'prjMM_pin' });
// The quotes that JSON.stringify escapes are put back, so a test can match the message as it was written
export const unescapedLogs = (mock) => allLogs(mock).replace(/\\"/g, '"');
export const switches = (mock) => mock.commands.filter((c) => c.key === 'macros macro activate' || c.key === 'macros macro deactivate')
  .map((c) => `${c.key.split(' ')[2]} ${c.args.Name}`);
export const restarts = (mock) => mock.commandsOf('macros runtime restart');
// Reads of a macro by name (sizes), not those of the storage
export const sizeReads = (mock) => mock.commandsOf('macros macro get').filter((c) => c.args?.Name !== undefined && c.args.Name !== STORAGE_NAME);

export const { press, enterPin, pressWithPin, cancelPin } = pinActions('prjMM_pin', PIN);

// The panel is opened (the PIN prompt shows), the PIN is entered and the device is read
export async function open(run, { pin = PIN, page = 'prjMM_page_overview' } = {}) {
  run.mock.emit(OPENED, { PageId: page });
  await advance(run, 50);
  if (pin !== undefined) await enterPin(run, pin);
  await advance(run, 200);
}

export const answer = async (run, option) => {
  promptResponse(run.mock, 'prjMM_confirm', option);
  await advance(run, 100);
};

export const MINUTE = 60000;

// The first opening after an install only reads the device (the panel on the screen is saved when it is closed). This opens the
// panel, closes it, waits for the save and opens it again, so the rows of the device are on the panel and the widgets show them
export async function openReady(run, options) {
  await open(run, options);
  run.mock.emit(CLOSED, { PageId: options?.page ?? 'prjMM_page_overview' });
  await advance(run, 1200);
  await open(run, options);
}

// "Apply changes" always asks for a fresh PIN, also inside the unlock window
export async function pressApply(run, pin = PIN) {
  await press(run, W.apply, 'clicked', '');
  await enterPin(run, pin);
  await advance(run, 100);
}
