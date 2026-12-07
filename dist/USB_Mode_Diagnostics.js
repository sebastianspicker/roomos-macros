/********************************************************
USB_Mode_Diagnostics 1-1-2

Read-only checks for the device test of USB Mode (Room 55 with an INOGENI 4KX-PLUS, see docs/usb-mode-device-test.md).

Paste dist/USB_Mode_Diagnostics.js as a new macro named "USB_Mode_Diagnostics", enable it and read the Macro Editor log.
It only READS configuration and status and logs events; it never changes anything on the device. Every read has a timeout, so a
call that hangs is given up (5 s, 15 s for the content of a storage macro) and the run goes on. Events are logged for config.eventMinutes minutes, at most
config.maxEventsPerKind lines per kind; then the line "Events end" follows and the macro logs nothing more. Deactivate the macro
again when the test is finished.

Every log line starts with [diag]. The checks end with one "Summary: n PASS, m WARN" line.
Never logged: the content of macros (only the size and the top-level keys of the storage macros), IP and MAC addresses, serial
numbers and SIP or Webex addresses.

Changelog
1-1-2  The list of UI extensions also logs Visibility
1-1-1  The list of UI extensions logs only PanelId, Name, Location and Type;
       a configuration block that lacks a setting no longer stops the macro (the default is used)
1-1-0  Timeouts on every read and a summary line

Requires RoomOS 11.28+

MIT License

Copyright (c) 2026 Sebastian J. Spicker

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
********************************************************/
import xapi from 'xapi';

//Configuration that is edited on the device
//[USB_Mode_Diagnostics Configuration Start]************************/
const config = {
  // How long the events are logged, in minutes (counted from the Events line). Then all listeners are removed and "Events end" is logged.
  eventMinutes: 30,
  // At most this many events are logged per kind, then one line says that the rest is suppressed.
  maxEventsPerKind: 20
};
//[USB_Mode_Diagnostics Configuration End]************************/

//DO NOT EDIT below this LINE. You do so at your own risk :)

//Tree-shaking would inline unchanged values of the object above, so a value edited on the device would have no effect.
//Rollup must see config passed to a call that may change it. The object stays extensible (not sealed), so the macro can add
//a default for a key that an older block lacks
Object.assign(config, {});

//Building blocks of the read-only diagnostic macros (Collection_Probe, USB_Mode_Diagnostics): a line prefix logger, scrub and redact for
//everything that is logged, one-line or chunked output, reads that never hang, questions with stable ids, and bounded event logging.
//The module reads nothing from the device itself and sends no command: the macros pass in what to read.

const TIMEOUT_MS = 5000;
//A logged line stays below this many characters, a longer value is split into parts of CHUNK_SIZE characters
const LINE_LIMIT = 1000;
const CHUNK_SIZE = 900;

//Removes what must never be logged from a text: IP and MAC addresses and SIP/Webex style addresses
function scrub(text) {
  return String(text)
    .replace(/\b\d{1,3}(\.\d{1,3}){3}\b/g, '<ip>')
    .replace(/\b(?:[0-9a-f]{1,4}:){4,7}[0-9a-f]{1,4}\b/gi, '<ip>')
    .replace(/\b[0-9a-f]{2}([:-][0-9a-f]{2}){5}\b/gi, '<mac>')
    .replace(/\b(?:sips?|webex|spark|tel|h323):[^\s,;"')]+/gi, '<uri>')
    .replace(/\S+@\S+/g, '<uri>');
}

const errorText = e => scrub((e && e.message !== undefined && e.message !== '') ? e.message : String(e));

//Keys whose values identify the device or a person (Cameras Camera n SerialNumber / MacAddress, an IP address, a URI)
const SECRET_KEY = /serial|address$|^ip(v[46])?$|uri$|email/i;

//The value with the values of those keys replaced; texts are not scrubbed here, a version like 11.28.1.5 would look like an IP
function redact(value) {
  if (Array.isArray(value)) {
    return value.map(redact);
  }
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).map(key => [key, SECRET_KEY.test(key) && (value[key] === null || typeof value[key] !== 'object') ? '<redacted>' : redact(value[key])]));
  }
  return value;
}

function serialise(value) {
  if (typeof value === 'string') {
    return value;
  }
  try {
    const text = JSON.stringify(redact(value));
    return text === undefined ? String(value) : text;
  } catch (e) {
    return `<not serialisable: ${errorText(e)}>`;
  }
}

//One line, or several lines of at most about 1000 characters: <head> (part i/n): ... (without the line prefix)
function lines(head, value) {
  const text = serialise(value);
  const line = `${head}: ${text}`;
  if (line.length <= LINE_LIMIT) {
    return [line];
  }
  const parts = Math.ceil(text.length / CHUNK_SIZE);
  const result = [];
  for (let i = 0; i < parts; i++) {
    result.push(`${head} (part ${i + 1}/${parts}): ${text.slice(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE)}`);
  }
  return result;
}

//Resolves { value }, { error } or { timeout }, so one missing path or a hanging call never stops the run
function attempt(fn, ms = TIMEOUT_MS) {
  return new Promise(resolve => {
    const timer = setTimeout(() => resolve({ timeout: true }), ms);
    Promise.resolve().then(fn).then(
      value => {
        clearTimeout(timer);
        resolve({ value });
      },
      e => {
        clearTimeout(timer);
        resolve({ error: errorText(e) });
      }
    );
  });
}

const failed = result => result.timeout === true || result.error !== undefined;
const show = result => (result.timeout ? '<timeout>' : result.error !== undefined ? `<unavailable: ${result.error}>` : result.value);

//The answer of Command UserInterface Extensions List as PanelId, Name, Location, Type and Visibility of each panel: never the XML of a panel
function panelSummary(result) {
  const panels = [].concat((result && result.Extensions && result.Extensions.Panel) || []);
  return panels.map(panel => ({ PanelId: panel.PanelId, Name: panel.Name, Location: panel.Location, Type: panel.Type, Visibility: panel.Visibility }));
}

//A whole number of at least 0, else the fallback (a wrong value in a configuration block must not break the run)
const countOr = (value, fallback) => (Number.isInteger(value) && value >= 0 ? value : fallback);
//Minutes (0 or more, may be fractional, at most MAX_MINUTES: a timer above 2^31-1 ms fires at once) -> milliseconds, else the fallback minutes
const MAX_MINUTES = 1440;
const minutesToMs = (minutes, fallback) => Math.min(typeof minutes === 'number' && Number.isFinite(minutes) && minutes >= 0 ? minutes : fallback, MAX_MINUTES) * 60000;

//prefix: the text in the brackets in front of every line ([probe], [diag]).
//ask(label, fn, ms) logs "Q<nn> <label>: <value>" and remembers whether the question was answered; fn(q) may set q.answered = false
//to report a partial answer as unavailable. read(label, fn, ms) logs "<label>: <value>" and resolves the { value } | { error } | { timeout } result.
function createProbe({ prefix }) {
  const questions = [];
  const say = text => console.log(`[${prefix}] ${text}`);
  const out = (head, value) => {
    for (const line of lines(head, value)) {
      say(line);
    }
  };

  async function ask(label, fn, ms = TIMEOUT_MS) {
    const q = { id: `Q${String(questions.length + 1).padStart(2, '0')}`, label, answered: true };
    questions.push(q);
    const result = await attempt(() => fn(q), ms);
    if (failed(result)) {
      q.answered = false;
    }
    out(`${q.id} ${label}`, show(result));
    return failed(result) ? undefined : result.value;
  }

  async function read(label, fn, ms = TIMEOUT_MS) {
    const result = await attempt(fn, ms);
    out(label, show(result));
    return result;
  }

  //One line per question, after all of them were asked
  function summary() {
    for (const q of questions) {
      say(`Summary ${q.id} ${q.answered ? 'answered' : 'unavailable'} ${q.label}`);
    }
  }

  return { say, out, ask, read, summary, questions };
}

//Bounded event logging. maxPerKind: at most this many lines per kind, then one line says the rest is suppressed.
//word: the word in front of the time in the line ("Event", "Status"). endAfter() switches all listeners off after a time window.
function createEvents(probe, { maxPerKind, word = 'Event' }) {
  const max = countOr(maxPerKind, 20);
  const counts = {};
  const offs = [];
  let listening = true;

  //entry: { kind, format, word? }; subscribe(handler) registers the listener and returns the function that removes it
  function watch(entry, subscribe) {
    counts[entry.kind] = 0;
    const label = entry.word || word;
    const handler = payload => {
      if (!listening) {
        return;
      }
      counts[entry.kind]++;
      if (counts[entry.kind] > max) {
        if (counts[entry.kind] === max + 1) {
          probe.say(`${label} ${new Date().toISOString()} ${entry.kind}: suppressed, more than ${max} events`);
        }
        return;
      }
      let text;
      try {
        text = entry.format ? entry.format(payload) : payload;
      } catch (e) {
        text = `<not readable: ${errorText(e)}>`;
      }
      probe.out(`${label} ${new Date().toISOString()} ${entry.kind}`, text);
    };
    track(subscribe(handler));
  }

  //Remembers another function that removes a listener, so stop() removes it as well
  function track(off) {
    if (typeof off === 'function') {
      offs.push(off);
    }
  }

  //The off switch: the listeners log nothing from now on and are removed
  function stop() {
    listening = false;
    for (const off of offs.splice(0)) {
      try {
        off();
      } catch {
        //Already off
      }
    }
  }

  //After the window: stop(), then beforeEnd() (optional, may be async), then the line "Events end"
  function endAfter(minutes, beforeEnd) {
    const end = async () => {
      stop();
      if (beforeEnd) {
        await beforeEnd();
      }
      probe.say('Events end');
    };
    setTimeout(() => {
      end().catch(e => probe.say(`Events end failed: ${errorText(e)}`));
    }, minutesToMs(minutes, 30));
  }

  return { watch, track, stop, endAfter, isListening: () => listening };
}

//The probe of this macro: every line starts with [diag]

const probe = createProbe({ prefix: 'diag' });

//[diag] <label>: <value>
const log = (label, value) => probe.out(label, value);

//Reads that can hang get this long, the one that reads a whole macro more
const READ_MS = 5000;
const CONTENT_MS = 15000;

//The reads of the diagnostics: configuration, status, macros, storage and panels. Each has a timeout and logs what it got

//Configuration that USB mode or Cisco's native "Call from laptop" relies on
const CONFIG_PATHS = [
  'Video Monitors',
  'Video Output Connector 1 MonitorRole',
  'Video Output Connector 2 MonitorRole',
  'Video Output Connector 2 Location HorizontalOffset',
  'Video Output Connector 2 Resolution',
  'Video Presentation DefaultSource',
  'Video Input Connector 2 PresentationSelection',
  'Video Input Connector 3 PresentationSelection',
  'Video Output HDMI Passthrough Allowed',
  'Video Output HDMI Passthrough OutputConnector',
  'Video Output HDMI Passthrough AutoDisconnect Enabled',
  'Video Output HDMI Passthrough AutoDisconnect Delay',
  'Audio Output Line 1 Mode',
  'Audio Output Line 1 OutputType',
  'Audio Output HDMI 1 Mode',
  'Audio Output HDMI 2 Mode',
  'Audio Microphones AGC',
  'UserInterface Features HideAll',
  'UserInterface Language',
  'Standby Control',
  'Standby Delay'
];

const STATUS_PATHS = [
  'SystemUnit ProductPlatform',
  'SystemUnit Software DisplayName',
  'Video Input Connector',
  'Video Output Connector',
  'Video Selfview',
  'Conference Presentation LocalInstance',
  'Conference DoNotDisturb',
  'Audio Microphones Mute',
  'Standby State'
];

const STORAGE_MACROS = ['USB_Mode_Storage', 'Memory_Storage'];

//Logs "<rootName> <path>: <value>" for every path and resolves { path: { value } | { error } | { timeout } }
async function readAll(rootName, get, paths) {
  const result = {};
  for (const path of paths) {
    result[path] = await probe.read(`${rootName} ${path}`, () => get(path), READ_MS);
  }
  return result;
}

const readConfig = () => readAll('Config', path => xapi.config.get(path), CONFIG_PATHS);
const readStatus = () => readAll('Status', path => xapi.status.get(path), STATUS_PATHS);

//The macros with their Active state ({ ok, entries: [{ Name, Active }] }); only the names are logged
async function listMacros() {
  const result = await attempt(() => xapi.command('Macros Macro Get'), READ_MS);
  if (failed(result)) {
    log('Macros', show(result));
    return { ok: false, entries: [] };
  }
  const entries = [].concat((result.value && result.value.Macro) || []).map(macro => ({ Name: macro.Name, Active: macro.Active }));
  log('Macros', entries.map(macro => macro.Name));
  return { ok: true, entries };
}

//The state of the macro runtime, logged as the device returns it
const readRuntime = () => probe.read('Macros Runtime Status', () => xapi.command('Macros Runtime Status'), READ_MS);

//Only the size and the top-level keys are logged, never the stored values. Resolves { [name]: { present, keys } }
async function describeStorage(macros) {
  const names = macros.entries.map(macro => macro.Name);
  const result = {};
  for (const name of STORAGE_MACROS) {
    if (!names.includes(name)) {
      log(`Storage ${name}`, macros.ok ? 'not present' : '<unknown: the macro list is not available>');
      result[name] = { present: false };
      continue;
    }
    const answer = await attempt(() => xapi.command('Macros Macro Get', { Name: name, Content: 'True' }), CONTENT_MS);
    let description;
    try {
      if (failed(answer)) {
        throw new Error(answer.timeout ? 'timeout' : answer.error);
      }
      const content = String(answer.value.Macro[0].Content);
      let keys = '<not parseable>';
      try {
        keys = Object.keys(JSON.parse(content.slice(content.indexOf('{'), content.lastIndexOf('}') + 1)));
      } catch {
        //Logged as not parseable
      }
      description = { characters: content.length, endsWithSemicolon: /;\s*$/.test(content), keys };
      result[name] = { present: true, keys };
    } catch (e) {
      description = `<not readable: ${errorText(e)}>`;
      result[name] = { present: true };
    }
    log(`Storage ${name}`, description);
  }
  return result;
}

const readPanels = () => probe.read('UserInterface Extensions List', async () => panelSummary(await xapi.command('UserInterface Extensions List')), READ_MS);

//SignalState and resolution of one video input connector ({ state, resolution } as texts, undefined when not readable)
async function readSignal(source) {
  if (source === undefined || !/^\d+$/.test(String(source))) {
    return {};
  }
  const [state, resolution] = await Promise.all([
    attempt(() => xapi.status.get(`Video Input Connector ${source} SignalState`), READ_MS),
    attempt(() => xapi.status.get(`Video Input Connector ${source} Resolution`), READ_MS)
  ]);
  const size = resolution.value;
  const text = size && typeof size === 'object' && size.Width !== undefined && size.Height !== undefined
    ? `${size.Width}x${size.Height}${size.RefreshRate === undefined ? '' : `@${size.RefreshRate}`}`
    : undefined;
  return { state: failed(state) ? undefined : state.value, resolution: text };
}

//PASS/WARN lines for the settings the planned room depends on, and the line that counts them

//The value of a read for a text, or why there is none
const text = result => (failed(result) ? show(result) : result.value);

//config, status: { path: result }; signal: { state, resolution } of the DefaultSource; macros: the list of listMacros();
//storage: the answer of describeStorage()
function check({ config, status, signal, macros, storage }) {
  const checks = [];
  const add = (ok, line) => checks.push(`${ok ? 'PASS' : 'WARN'} ${line}`);
  const value = (results, path) => (failed(results[path]) ? undefined : results[path].value);

  add(value(status, 'SystemUnit ProductPlatform') === 'Room 55', `ProductPlatform is "${text(status['SystemUnit ProductPlatform'])}" (planned: Room 55)`);
  add(value(config, 'Video Monitors') !== undefined && value(config, 'Video Monitors') !== 'Auto',
    `Video Monitors is "${text(config['Video Monitors'])}" (USB mode needs Single, not Auto)`);
  add(value(config, 'UserInterface Features HideAll') === 'False', `HideAll is "${text(config['UserInterface Features HideAll'])}" (False outside USB mode)`);
  add(!failed(config['Audio Output HDMI 2 Mode']),
    'Audio Output HDMI 2 Mode exists (USB mode turns it off; otherwise set the Inogeni audio to the analog input only)');
  add(!failed(config['Audio Output Line 1 OutputType']), 'Audio Output Line 1 OutputType exists');
  const passthrough = text(config['Video Output HDMI Passthrough Allowed']);
  add(passthrough !== 'True', `Native HDMI Passthrough Allowed is "${passthrough}" (the USB mode macro stays idle while it is True)`);
  const source = text(config['Video Presentation DefaultSource']);
  add(signal.state === 'OK',
    `DefaultSource ${source} has SignalState "${signal.state}", resolution ${signal.resolution || 'unknown'} (connect the laptop for this check)`);

  const usbMode = macros.entries.find(macro => macro.Name === 'USB_Mode_Version_2');
  add(Boolean(usbMode) && usbMode.Active === 'True',
    `USB_Mode_Version_2 is ${!macros.ok ? 'unknown (the macro list is not available)' : usbMode ? `installed, Active is "${usbMode.Active}"` : 'not installed'} (Part B needs it active, Part A needs it deactivated)`);
  const keys = storage.USB_Mode_Storage && storage.USB_Mode_Storage.keys;
  add(Array.isArray(keys) && keys.length > 0,
    `USB_Mode_Storage ${Array.isArray(keys) ? `has ${keys.length} key(s)` : 'is missing or has no readable keys'} (USB_Mode_Version_2 creates it on the first start)`);

  checks.forEach(line => log('Check', line));
  const passed = checks.filter(line => line.startsWith('PASS ')).length;
  log('Summary', `${passed} PASS, ${checks.length - passed} WARN`);
}

//Events and status changes of the test: bounded by config.maxEventsPerKind and config.eventMinutes

//type: 'event' or 'status'; word: the word in front of the time in the line
const WATCHES = [
  { kind: 'PresentationPreviewStarted', type: 'event', path: 'PresentationPreviewStarted', word: 'Event' },
  { kind: 'PresentationPreviewStopped', type: 'event', path: 'PresentationPreviewStopped', word: 'Event' },
  { kind: 'Panel Clicked', type: 'event', path: 'UserInterface Extensions Panel Clicked', word: 'Event' },
  { kind: 'Standby State', type: 'status', path: 'Standby State', word: 'Status' },
  { kind: 'Video Input Connector', type: 'status', path: 'Video Input Connector', word: 'Status' },
  { kind: 'Audio Microphones Mute', type: 'status', path: 'Audio Microphones Mute', word: 'Status' },
  { kind: 'Conference DoNotDisturb', type: 'status', path: 'Conference DoNotDisturb', word: 'Status' },
  { kind: 'Video Selfview', type: 'status', path: 'Video Selfview', word: 'Status' }
];

function watchEvents() {
  const events = createEvents(probe, { maxPerKind: config.maxEventsPerKind });
  for (const entry of WATCHES) {
    try {
      events.watch(entry, handler => (entry.type === 'status' ? xapi.status.on(entry.path, handler) : xapi.event.on(entry.path, handler)));
    } catch (e) {
      log(`${entry.word} ${entry.kind}`, `<unavailable: ${errorText(e)}>`);
    }
  }
  log('Events', 'watching presentation, panel, standby, input, mute, DND and selfview changes');
  events.endAfter(config.eventMinutes);
}

//Entry point: read-only checks for the device test of USB Mode (configuration, status, macros, storage keys, panels, then events)

async function run() {
  log('Start', new Date().toISOString());
  log('Settings', { eventMinutes: config.eventMinutes, maxEventsPerKind: config.maxEventsPerKind });
  log('import.meta.url', scrub((typeof import.meta !== 'undefined' && import.meta.url) || '<undefined>'));
  const configValues = await readConfig();
  const status = await readStatus();
  const macros = await listMacros();
  await readRuntime();
  const storage = await describeStorage(macros);
  await readPanels();
  const source = configValues['Video Presentation DefaultSource'];
  const signal = await readSignal(source.value);
  check({ config: configValues, status, signal, macros, storage });
  watchEvents();
}

run().catch(e => log('Failed', errorText(e)));
