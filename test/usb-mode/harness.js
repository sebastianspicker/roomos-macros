import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { createMock, parseStoreContent } from '../../scripts/simulator/xapiMock.js';
import { loadMacro } from '../../scripts/simulator/run.js';
import { ROOM55_SINGLE_OUTPUTS } from '../../scripts/simulator/devices/room55.js';
import { formatArgs } from '../support/contract.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '..', '..');

export const MACRO_NAME = 'USB_Mode_Version_2';

const realSetTimeout = globalThis.setTimeout;
const realClearTimeout = globalThis.clearTimeout;
const realSetInterval = globalThis.setInterval;
const realNow = Date.now.bind(Date);

// --- Timers and clock of the macro -----------------------------------------------------------------------------
// While a macro runs, every setTimeout fires after 0 ms. The requested delays are recorded in timers.delays.
// timers.hold(ms) keeps back the timers with exactly that delay until timers.step() / timers.release(), so a test
// can interleave events with the ticks of a source-loss window. timers.live holds the 0 ms timeouts that have not
// fired yet: the macro is quiet when none is left and no xapi call happens for a few turns of the event loop.
class HeldTimer {
  constructor(fn, args, delay) {
    Object.assign(this, { fn, args, delay, cancelled: false, fired: false });
  }
  unref() { return this; }
  ref() { return this; }
  hasRef() { return false; }
}

export const timers = {
  delays: [],
  holding: undefined,
  pending: [],
  live: new Set(),
  mark() {
    return this.delays.length;
  },
  // Requested delays equal to ms since `from` (a timers.mark())
  count(ms, from = 0) {
    return this.delays.slice(from).filter((delay) => delay === ms).length;
  },
  hold(ms) {
    this.holding = ms;
  },
  // Number of held timers that still wait
  waiting() {
    return this.pending.filter((t) => !t.cancelled && !t.fired).length;
  },
  // Fires the oldest held timer and waits until the macro is quiet again; false when none was waiting
  async step(mock) {
    const timer = this.pending.find((t) => !t.cancelled && !t.fired);
    if (!timer) return false;
    timer.fired = true;
    timer.fn(...timer.args);
    await quiesce(mock);
    return true;
  },
  // Stops holding and fires what is still waiting
  release() {
    this.holding = undefined;
    for (const timer of this.pending.splice(0)) {
      if (!timer.cancelled && !timer.fired) {
        timer.fired = true;
        timer.fn(...timer.args);
      }
    }
  },
  reset() {
    this.delays = [];
    this.holding = undefined;
    this.pending = [];
    this.live.clear();
  }
};

// Date.now of the macro (PIN lockout, own-stop window); the harness itself uses the real clock
export const clock = {
  offset: 0,
  advance(ms) {
    this.offset += ms;
  }
};

function installTimers() {
  timers.reset();
  clock.offset = 0;
  globalThis.setTimeout = (fn, ms, ...args) => {
    timers.delays.push(ms);
    if (timers.holding !== undefined && ms === timers.holding) {
      const timer = new HeldTimer(fn, args, ms);
      timers.pending.push(timer);
      return timer;
    }
    const handle = realSetTimeout((...callArgs) => {
      timers.live.delete(handle);
      fn(...callArgs);
    }, 0, ...args);
    timers.live.add(handle);
    return handle;
  };
  globalThis.clearTimeout = (handle) => {
    if (handle instanceof HeldTimer) {
      handle.cancelled = true;
    } else {
      timers.live.delete(handle);
      realClearTimeout(handle);
    }
  };
  // Intervals do not keep node alive
  globalThis.setInterval = (fn, ms, ...args) => realSetInterval(fn, ms, ...args).unref();
  Date.now = () => realNow() + clock.offset;
}

function restoreTimers() {
  globalThis.setTimeout = realSetTimeout;
  globalThis.clearTimeout = realClearTimeout;
  globalThis.setInterval = realSetInterval;
  Date.now = realNow;
  timers.reset();
  clock.offset = 0;
}

// The macro of the USB mode data, and the legacy store of 2-5-0 and earlier that the macro only reads (migration)
export const STORAGE_MACRO = 'USB_Mode_Storage';
export const LEGACY_STORAGE = 'Memory_Storage';

// USB_Mode_Storage as created by the macro's memoryInit()
export const USB_STORAGE_TEMPLATE = `var memory = {\n\t"./_$Info": "Storage of the USB Mode macro, do not edit"\n}`;

// The Memory_Storage template of the other macros and earlier versions (legacy)
export const MEMORY_TEMPLATE = `var memory = {\n\t"./_$Info": {\n\t\t"Warning": "Do NOT modify this document, as other Scripts/Macros may rely on this information", \n\t\t"AvailableFunctions": {\n\t\t\t"local": ["mem.read('key')", "mem.write('key', 'value')", "mem.remove('key')", "mem.print()"],\n\t\t\t"global": ["mem.read.global('key')", "mem.write.global('key', 'value')", "mem.remove.global('key')", "mem.print.global()"]\n\t\t},\n\t\t"Guide": "https://github.com/Bobby-McGonigle/Cisco-RoomDevice-Macro-Projects-Examples/tree/master/Macro%20Memory%20Storage"\n\t},\n\t"ExampleKey": "Example Value"\n}`;

// The outputs of the Room 55 Single of the simulator profile (the same values the deploy preflight boots with)
export const room55Config = () => ({ 'UserInterface Language': 'English', ...ROOM55_SINGLE_OUTPUTS });

export const room55Status = () => ({
  'SystemUnit ProductPlatform': 'Room 55',
  'SystemUnit State NumberOfActiveCalls': '0',
  'SystemUnit State NumberOfInProgressCalls': '0',
  'Conference DoNotDisturb': 'Inactive',
  'Audio Microphones Mute': 'Off',
  'Video Selfview Mode': 'Off',
  'Video Selfview FullscreenMode': 'Off',
  'Video Selfview OnMonitorRole': 'First',
  'Video Selfview PIPPosition': 'UpperRight'
});

// Stored USB status/defaults exactly as the (old) macro writes them on a Room 55
export const room55StoredDefaults = () => ({
  info: { platform: 'Room 55', compatibilityLevel: 'room55' },
  defaults: {
    info: 'defaults collected every time USB mode is enabled. The "saved_Defaults" the most recent defaults found for USB mode.',
    saved_Defaults: {
      monitor_Role: { conx_2: 'First' },
      audioOut_1: { mode: 'Off', outputType: 'LocalOutput' },
      hzOffset_2: '0',
      video_Monitors: 'Single',
      selfView: { fullscreenMode: 'Off', onMonitorRole: 'First', pipPosition: 'UpperRight', mode: 'Off' }
    }
  }
});

// Storage content with the USB macro's keys (and any other macro entries) added; USB_Mode_Storage by default,
// `legacy: true` builds the content of the shared Memory_Storage.
// `trailer` is appended after the closing brace (e.g. ';').
export function storageWith({ usb = {}, others = {}, trailer = '', name = MACRO_NAME, legacy = false } = {}) {
  const store = parseStoreContent(legacy ? MEMORY_TEMPLATE : USB_STORAGE_TEMPLATE);
  Object.assign(store, others);
  if (Object.keys(usb).length) store[name] = usb;
  return `var memory = ${JSON.stringify(store, null, 4)}${trailer}`;
}

export const storedUsbRoom55 = (state = false) => ({
  usbMode_Status: { state, fts: false },
  usbMode_Defaults: room55StoredDefaults()
});

const definedOnly = (object) => Object.fromEntries(Object.entries(object).filter(([, v]) => v !== undefined));

let current;

// One turn of the event loop (setImmediate is not replaced while a macro runs)
const turn = () => new Promise((resolve) => setImmediate(resolve));

// Waits until the macro has finished what it was doing: no 0 ms timeout is left (held timers do not count) and no xapi
// call was made for `rounds` turns of the event loop
export async function quiesce(mock, { rounds = 3, timeout = 10000 } = {}) {
  if (!mock) return;
  const start = realNow();
  let stable = 0;
  for (;;) {
    const seen = mock.activity;
    await turn();
    stable = mock.activity === seen && timers.live.size === 0 ? stable + 1 : 0;
    if (stable >= rounds) return;
    if (realNow() - start > timeout) throw new Error('quiesce: macro kept calling xapi for too long');
  }
}

// Checks the predicate after every turn of the event loop
export async function until(predicate, { timeout = 5000, message } = {}) {
  const start = realNow();
  for (;;) {
    if (await predicate()) return;
    if (realNow() - start > timeout) {
      throw new Error(`until() timed out after ${timeout}ms waiting for: ${message ?? predicate.toString()}`);
    }
    await turn();
  }
}

// file: macro source to run instead of the built macro; name: file name of the macro (its key in the storage);
// panels: UI extensions of other macros that exist on the device
// prepare(mock): runs before the macro starts (failures, holds, hooks that must be in place from the first call)
// holdTimers: delay in ms of the timers to hold from the first moment (see timers.hold)
// A config or status value passed as undefined does not exist on the device
export async function boot({ config, status, macros, edit, file: sourceFile, name = MACRO_NAME, panels, holdTimers, prepare } = {}) {
  // Let the previous macro instance finish so it cannot touch the next mock
  await quiesce(current);

  const mock = createMock({
    config: definedOnly({ ...room55Config(), ...config }),
    status: definedOnly({ ...room55Status(), ...status }),
    // A macro passed as undefined (e.g. { USB_Mode_Storage: undefined }) does not exist on the device.
    // Memory_Storage does not exist unless a test passes it (an installation of an earlier version, Join Zoom)
    macros: definedOnly({ [STORAGE_MACRO]: USB_STORAGE_TEMPLATE, ...macros }),
    panels
  });
  current = mock;
  if (prepare) prepare(mock);
  globalThis.__xapi = mock;
  // The macro gets its own console: output is collected in mock.logs and only printed with USB_MODE_DEBUG=1
  mock.logs = [];

  let src = fs.readFileSync(sourceFile ?? macroFile(), 'utf8');
  if (edit) src = edit(src);

  // Fast timers: sleeps in the macro resolve immediately (the requested delays are recorded in timers.delays)
  installTimers();
  if (holdTimers !== undefined) timers.hold(holdTimers);

  await loadMacro({ name, source: src, mock, forwardLogs: process.env.USB_MODE_DEBUG === '1' });
  return mock;
}

export function macroFile() {
  return path.join(ROOT, 'dist', 'USB_Mode_Version_2.js');
}

// Lets the last macro instance finish (as boot() does before the next one), then gives the real timers back; without the wait
// its remaining sleeps would run on the real timers and keep the test process alive
export async function cleanup() {
  await quiesce(current);
  current = undefined;
  restoreTimers();
}

// --- Convenience helpers for tests ---
export const usbStore = (mock, name = MACRO_NAME) => mock.getStore()?.[name] ?? {};
export const usbState = (mock) => usbStore(mock).usbMode_Status?.state;
export const hasCommand = (mock, key) => mock.commandsOf(key).length > 0;

// Boot has settled once the panels were saved/updated and the macro went quiet.
export async function settle(mock) {
  await until(
    () => hasCommand(mock, 'userinterface extensions panel save') || hasCommand(mock, 'userinterface extensions panel update'),
    { message: 'panels saved/updated' }
  );
  await quiesce(mock);
}

export const click = (mock, PanelId) => mock.emit('UserInterface Extensions Panel Clicked', { PanelId });

// --- Log assertions ---
// Fails when the macro logged a warning or an error that is not in `allowed` (strings are matched as substrings of the
// formatted log line, regular expressions with test())
export function assertNoUnexpectedLogs(mock, allowed = []) {
  const unexpected = mock.logs
    .filter((l) => l.level === 'warn' || l.level === 'error')
    .map((l) => `${l.level}: ${formatArgs(l.args)}`)
    .filter((line) => !allowed.some((a) => (a instanceof RegExp ? a.test(line) : line.includes(a))));
  assert.deepEqual(unexpected, [], 'unexpected warnings or errors logged by the macro');
}

// --- Shared scenario helpers ---
export const ENABLE = 'prjUSB_widget_disabled';
export const DISABLE = 'prjUSB_widget_enabled';
export const ALERT = 'userinterface message alert display';
export const ALERT_CLEAR = 'userinterface message alert clear';
export const PANEL_UPDATE = 'userinterface extensions panel update';
export const PANEL_SAVE = 'userinterface extensions panel save';
export const PROMPT = 'userinterface message prompt display';
export const TEXTINPUT = 'userinterface message textinput display';
export const PIN_FEEDBACK = 'prjUSB_feedback_pin';
export const PRESENTING = { 'Conference Presentation LocalInstance': [{ Source: '2' }] };

// Boot options with a stored USB state (and the defaults of a Room 55) in USB_Mode_Storage
export const storedBoot = (state = false, extra = {}) => ({
  macros: { [STORAGE_MACRO]: storageWith({ usb: storedUsbRoom55(state), ...extra }) }
});

// Boot options with the stored USB state only in the legacy Memory_Storage (an installation of 2-5-0 and earlier)
export const legacyBoot = (state = false, extra = {}) => ({
  macros: { [LEGACY_STORAGE]: storageWith({ usb: storedUsbRoom55(state), legacy: true, ...extra }) }
});

// The configuration USB mode leaves on a Room 55; resuming after a restart requires it
export const usbConfig = {
  'Video Monitors': 'Dual', 'Audio Output Line 1 Mode': 'On', 'Audio Output Line 1 OutputType': 'Microphone',
  'Audio Output HDMI 2 Mode': 'Off', 'UserInterface Features HideAll': 'True'
};

// Replaces `from` with `to` in the macro source and asserts that `from` exists
export const replaceIn = (from, to) => (src) => {
  assert.ok(src.includes(from), `macro source must contain: ${from}`);
  return src.replace(from, to);
};

// Applies several replaceIn() edits
export const editAll = (...edits) => (src) => edits.reduce((text, edit) => edit(text), src);

// A macro that is ready, USB mode off, then Enable pressed and finished
export async function bootEnabled(options = {}) {
  const mock = await boot({ ...storedBoot(false), ...options });
  await settle(mock);
  click(mock, ENABLE);
  await until(() => usbState(mock) === true, { message: 'USB mode on' });
  await quiesce(mock);
  return mock;
}

// Titles of the alerts shown since `mark` (a mock.commands.length)
export const alertTitles = (mock, mark = 0) => mock.commands.slice(mark).filter((c) => c.key === ALERT).map((c) => c.args?.Title);

// Visibility values set for one panel since `mark`
export const panelUpdates = (mock, panelId, mark = 0) => mock.commands.slice(mark)
  .filter((c) => c.key === PANEL_UPDATE && c.args?.PanelId === panelId).map((c) => c.args.Visibility);

// Config values set for one path since `mark` (a mock.configLog.length)
export const configSets = (mock, path, mark = 0) => mock.configLog.slice(mark).filter((e) => e.path === path).map((e) => e.value);

// Stored defaults of the macro (what the next restore uses)
export const savedDefaults = (mock, name = MACRO_NAME) => usbStore(mock, name).usbMode_Defaults?.defaults?.saved_Defaults;

// The macro gave up (fail-safe): the admin was told once, both panels are hidden, nothing was restarted or deactivated,
// and the macro is not ready, so Enable does nothing
export async function assertGaveUp(mock, { alert = 'Laptop mode not available' } = {}) {
  await quiesce(mock);
  // The alert of a first time setup that was running is not the admin alert
  assert.deepEqual(alertTitles(mock).filter((title) => !/Setting up/.test(title)), [alert], 'admin alert');
  assert.equal(panelUpdates(mock, ENABLE).at(-1), 'Hidden', 'Enable hidden');
  assert.equal(panelUpdates(mock, DISABLE).at(-1), 'Hidden', 'Disable hidden');
  assert.ok(!hasCommand(mock, 'macros runtime restart'), 'no runtime restart');
  assert.ok(!hasCommand(mock, 'macros macro deactivate'), 'macro not deactivated');
  const mark = mock.commands.length;
  click(mock, ENABLE);
  await quiesce(mock);
  assert.equal(mock.commands.length, mark, 'macro is not ready, Enable does nothing');
}

// ---- Helpers and constants that several test files share ----

export const UNAVAILABLE = 'Laptop mode not available';
export const INCOMPLETE = 'Settings not fully restored';
export const LOCKED = 'Too many wrong PIN entries';
export const LINE_MODE = 'Audio Output Line 1 Mode';
export const LINE_TYPE = 'Audio Output Line 1 OutputType';
export const ZOOM = { PanelId: 'join_zoom', Name: 'Zoom', Visibility: 'Auto' };

export const selfview = {
  'Video Selfview Mode': 'Off', 'Video Selfview FullscreenMode': 'Off', 'Video Selfview OnMonitorRole': 'First', 'Video Selfview PIPPosition': 'UpperRight'
};
export const outputs = (count, offsets = ['0', '0', '0']) => Object.fromEntries(Array.from({ length: count }, (_, i) => [
  [`Video Output Connector ${i + 1} MonitorRole`, i === 0 ? 'First' : 'Second'],
  [`Video Output Connector ${i + 1} Location HorizontalOffset`, offsets[i]]
]).flat());
export const selfviewSets = (mock) => mock.commandsOf('video selfview set').map((c) => c.args);
export const logged = (mock, level, text) => mock.logs.some((l) => l.level === level && JSON.stringify(l.args).includes(text));

// First time setup, then a fresh boot of the macro with the stored result
export async function bootProfile({ platform, config, edit }) {
  const base = {
    edit,
    config: { ...config, 'Video Presentation DefaultSource': '2', 'UserInterface Features HideAll': 'False' },
    status: { 'SystemUnit ProductPlatform': platform, ...selfview }
  };
  const setup = await boot(base);
  await until(() => setup.commandsOf(ALERT_CLEAR).length > 0, { message: 'first time setup finished' });
  await quiesce(setup);
  const mock = await boot({ ...base, macros: Object.fromEntries(setup.macros) });
  await settle(mock);
  return mock;
}
export async function enable(mock) {
  click(mock, ENABLE);
  await until(() => usbState(mock) === true, { message: 'USB mode on' });
  await quiesce(mock);
}
export async function disable(mock) {
  click(mock, DISABLE);
  await until(() => usbState(mock) === false, { message: 'USB mode off' });
  await quiesce(mock);
}

// The PIN prompt: the PIN line of the macro source, the answers to it, and Enable pressed until the macro is quiet
export const PIN_LINE = "pinProtection: { enabled: false, pin: '0000', promptDuration: 30 },";
export const enter = (mock, Text, FeedbackId = PIN_FEEDBACK) => mock.emit('UserInterface Message TextInput Response', { FeedbackId, Text });
export const prompts = (mock) => mock.commandsOf(TEXTINPUT).filter((c) => c.args?.FeedbackId === PIN_FEEDBACK);
export async function pressEnable(mock) {
  click(mock, ENABLE);
  await quiesce(mock);
}
export async function wrongEntries(mock, count, text = '9999') {
  for (let i = 0; i < count; i++) enter(mock, text);
  await quiesce(mock);
}
