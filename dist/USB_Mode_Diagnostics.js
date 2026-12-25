/********************************************************
USB_Mode_Diagnostics 1-2-0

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
1-2-0  The file holds no comments any more outside this header and the settings (smaller); The resolution is read from
       the input source; Video Monitors must be Single for a PASS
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

//[USB_Mode_Diagnostics Configuration Start]************************/
const config = {
  // How long the events are logged, in minutes (counted from the Events line). Then all listeners are removed and "Events end" is logged.
  eventMinutes: 30,
  // At most this many events are logged per kind, then one line says that the rest is suppressed.
  maxEventsPerKind: 20
};
//[USB_Mode_Diagnostics Configuration End]************************/


Object.assign(config, {});


const TIMEOUT_MS = 5000;
const LINE_LIMIT = 1000;
const CHUNK_SIZE = 900;

function scrub(text) {
  return String(text)
    .replace(/\b\d{1,3}(\.\d{1,3}){3}\b/g, '<ip>')
    .replace(/\b(?:[0-9a-f]{1,4}:){4,7}[0-9a-f]{1,4}\b/gi, '<ip>')
    .replace(/\b[0-9a-f]{2}([:-][0-9a-f]{2}){5}\b/gi, '<mac>')
    .replace(/\b(?:sips?|webex|spark|tel|h323):[^\s,;"')]+/gi, '<uri>')
    .replace(/\S+@\S+/g, '<uri>');
}

const errorText = e => scrub((e && e.message !== undefined && e.message !== '') ? e.message : String(e));

const SECRET_KEY = /serial|address$|^ip(v[46])?$|uri$|email/i;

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

function panelSummary(result) {
  const panels = [].concat((result && result.Extensions && result.Extensions.Panel) || []);
  return panels.map(panel => ({ PanelId: panel.PanelId, Name: panel.Name, Location: panel.Location, Type: panel.Type, Visibility: panel.Visibility }));
}

const countOr = (value, fallback) => (Number.isInteger(value) && value >= 0 ? value : fallback);
const MAX_MINUTES = 1440;
const minutesToMs = (minutes, fallback) => Math.min(typeof minutes === 'number' && Number.isFinite(minutes) && minutes >= 0 ? minutes : fallback, MAX_MINUTES) * 60000;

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

  function summary() {
    for (const q of questions) {
      say(`Summary ${q.id} ${q.answered ? 'answered' : 'unavailable'} ${q.label}`);
    }
  }

  return { say, out, ask, read, summary, questions };
}

function createEvents(probe, { maxPerKind, word = 'Event' }) {
  const max = countOr(maxPerKind, 20);
  const counts = {};
  const offs = [];
  let listening = true;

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

  function track(off) {
    if (typeof off === 'function') {
      offs.push(off);
    }
  }

  function stop() {
    listening = false;
    for (const off of offs.splice(0)) {
      try {
        off();
      } catch {
      }
    }
  }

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


const probe = createProbe({ prefix: 'diag' });

const log = (label, value) => probe.out(label, value);

const READ_MS = 5000;
const CONTENT_MS = 15000;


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

async function readAll(rootName, get, paths) {
  const result = {};
  for (const path of paths) {
    result[path] = await probe.read(`${rootName} ${path}`, () => get(path), READ_MS);
  }
  return result;
}

const readConfig = () => readAll('Config', path => xapi.config.get(path), CONFIG_PATHS);
const readStatus = () => readAll('Status', path => xapi.status.get(path), STATUS_PATHS);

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

const readRuntime = () => probe.read('Macros Runtime Status', () => xapi.command('Macros Runtime Status'), READ_MS);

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

async function readResolution(connector) {
  const source = await attempt(() => xapi.status.get(`Video Input Connector ${connector} SourceId`), READ_MS);
  const id = failed(source) || !/^\d+$/.test(String(source.value)) ? connector : source.value;
  return attempt(() => xapi.status.get(`Video Input Source ${id} Resolution`), READ_MS);
}

async function readSignal(source) {
  if (source === undefined || !/^\d+$/.test(String(source))) {
    return {};
  }
  const [state, resolution] = await Promise.all([
    attempt(() => xapi.status.get(`Video Input Connector ${source} SignalState`), READ_MS),
    readResolution(source)
  ]);
  const size = resolution.value;
  const text = size && typeof size === 'object' && size.Width !== undefined && size.Height !== undefined
    ? `${size.Width}x${size.Height}${size.RefreshRate === undefined ? '' : `@${size.RefreshRate}`}`
    : undefined;
  return { state: failed(state) ? undefined : state.value, resolution: text };
}


const text = result => (failed(result) ? show(result) : result.value);

function check({ config, status, signal, macros, storage }) {
  const checks = [];
  const add = (ok, line) => checks.push(`${ok ? 'PASS' : 'WARN'} ${line}`);
  const value = (results, path) => (failed(results[path]) ? undefined : results[path].value);

  add(value(status, 'SystemUnit ProductPlatform') === 'Room 55', `ProductPlatform is "${text(status['SystemUnit ProductPlatform'])}" (planned: Room 55)`);
  add(value(config, 'Video Monitors') === 'Single',
    `Video Monitors is "${text(config['Video Monitors'])}" (the planned room needs Single; USB mode sets Dual only while it is on)`);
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
