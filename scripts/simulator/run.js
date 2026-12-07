//Boots a macro in the offline RoomOS simulator: a reactive xapi mock of a device profile, a virtual clock, and the macro
//source served through the module load hook (loader.js), so nothing is written to disk. Used by the tests and by the
//preflight of scripts/deploy/preflight.js
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { registerSource } from './loader.js';
import { createMock } from './xapiMock.js';
import { root } from '../paths.js';
import { commonCommands, prepareMock } from './devices/commands.js';
import { PROFILES } from './devices/index.js';
import { real, settle, createClock, installGlobals, restoreGlobals } from './clock.js';

export { PROFILES, settle };

const definedOnly = (object) => Object.fromEntries(Object.entries(object ?? {}).filter(([, v]) => v !== undefined));
const rejectionListeners = [];

//Runs macro source against a mock: the macro gets its own console (collected in mock.logs, printed only with forwardLogs)
//and `import xapi from 'xapi'` resolves to the mock. Returns the import() promise of the macro module
export function loadMacro({ name, source, mock, forwardLogs = false }) {
  globalThis.__xapi = mock;
  globalThis.__macroConsole = Object.fromEntries(['log', 'info', 'warn', 'error', 'debug'].map((level) => [
    level,
    (...args) => {
      mock.logs.push({ level, args });
      if (forwardLogs) console[level](...args);
    }
  ]));
  //Same line as the start of the source, so line numbers stay unchanged. The import is of the macro itself: a URL that only the
  //load hook of loader.js serves, never a module of the repository
  //eslint-disable-next-line no-restricted-syntax -- the one computed import(): the source registered just above
  return import(registerSource(name, `const console = globalThis.__macroConsole;${source}`));
}

//name: file name of the macro (its key in the macro list); source: text to run, or file: path of the source to run;
//without both dist/<name>.js of the repository runs; forwardLogs: print the console of the macro too;
//profile: 'room55' | 'deskPro' | 'codecProDualPtz' | 'boardPro'; config/status/docs: overrides of the profile (undefined removes);
//macros: storage and other macros of the device; panels: UI extensions of other macros; now: start of the virtual clock;
//audio: true adds the audio settings to the profile (devices/audio.js, opt-in)
export async function bootMacro({
  name, source, file, forwardLogs = false, profile = 'room55', config, status, docs, macros, panels, bookings, now = '2026-10-21T08:00:00',
  strictWidgets = true, extraCommands, extraConfigSchema, carry, emptyListRejects, audio = false
} = {}) {
  if (!name) throw new Error('bootMacro: name is required');
  const device = PROFILES[profile]?.({ audio });
  if (!device) throw new Error(`bootMacro: unknown profile ${profile}`);

  const mock = createMock({
    reactive: true,
    emptyListRejects,
    config: definedOnly({ ...device.config, ...carry?.config, ...config }),
    status: definedOnly({ ...device.status, ...carry?.status, ...status }),
    docs: { ...device.docs, ...docs },
    extraConfigSchema: [...device.configSchema, ...(extraConfigSchema ?? [])],
    macros: definedOnly({ [name]: '/* macro */', ...macros }),
    panels,
    extraCommands: { ...commonCommands(), ...extraCommands }
  });
  mock.profile = device.name;
  mock.audio = audio;
  mock.macroName = name;
  mock.strictWidgets = strictWidgets;
  mock.forwardLogs = forwardLogs;
  mock.bookings = bookings ?? [];
  mock.cameraPresets = device.cameraPresets;
  mock.panelXml = new Map(carry?.panelXml ?? []);
  mock.widgets = new Map(carry?.widgets ?? []);
  mock.initialPanelXml = new Map(mock.panelXml);
  prepareMock(mock);
  mock.logs = [];
  mock.unhandled = [];
  mock.timerWarnings = [];
  mock.timerErrors = [];

  const clock = createClock(mock, new real.Date(now).getTime());
  mock.clock = clock;
  installGlobals(clock);

  const onRejection = (reason) => mock.unhandled.push(reason);
  process.on('unhandledRejection', onRejection);
  rejectionListeners.push(onRejection);

  const text = source ?? readFileSync(file ?? path.join(root, 'dist', `${name}.js`), 'utf8');

  //A macro may wait for a virtual timer at the top level, so the import is not awaited before the macro is quiet
  let failure;
  mock.loaded = loadMacro({ name, source: text, mock, forwardLogs }).catch((error) => { failure = error; });
  await settle(mock);
  if (failure) throw failure;
  return { mock, clock };
}

//Boots the macro again on the state the previous one left: storage and other macros, panels (and their XML), config,
//status, widget values and the time. overrides are the bootMacro options.
export async function restartMacro(prev, overrides = {}) {
  const prevMock = prev.mock ?? prev;
  const clock = prev.clock ?? prevMock.clock;
  return bootMacro({
    name: overrides.name ?? prevMock.macroName,
    profile: prevMock.profile,
    audio: prevMock.audio,
    forwardLogs: prevMock.forwardLogs,
    macros: Object.fromEntries(prevMock.macros),
    panels: [...prevMock.panels.values()],
    bookings: prevMock.bookings,
    strictWidgets: prevMock.strictWidgets,
    now: new real.Date(clock.now).toISOString().slice(0, 19) + 'Z',
    ...overrides,
    carry: { config: prevMock.dumpConfig(), status: prevMock.dumpStatus(), panelXml: prevMock.panelXml, widgets: prevMock.widgets }
  });
}

//bootMacro, then the start of the macro: waits for the import and lets the virtual clock run for warmupMs
export async function bootReady(options, { warmupMs = 5000 } = {}) {
  const run = await bootMacro(options);
  await run.mock.loaded;
  await run.clock.advance(warmupMs);
  return run;
}

//restartMacro, then the same start
export async function restartReady(prev, options, { warmupMs = 5000 } = {}) {
  const run = await restartMacro(prev, options);
  await run.mock.loaded;
  await run.clock.advance(warmupMs);
  return run;
}

//Restores the globals (timers, Date) and removes the unhandledRejection listeners
export function cleanupAll() {
  restoreGlobals();
  while (rejectionListeners.length) process.off('unhandledRejection', rejectionListeners.pop());
}
