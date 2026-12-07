/********************************************************
Collection_Probe 1-2-4

Answers the xAPI shapes that the macros of this collection only assume (docs/collection-probe.md): it reads configuration, status and
documentation, asks a few read-only commands and listens to events, and logs everything in a form you can copy from the Macro Editor log.

READ-ONLY by default. With config.active = true it also runs a few UI tests (a probe panel, a text input, Message Send); even then it
never changes a configuration value and never starts a call.

How to run it:
1. Paste dist/Collection_Probe.js as a new macro named "Collection_Probe", enable it and wait for the log line "[probe] Done".
2. Open the panels of the other macros and answer one PIN prompt and one text input (details in docs/collection-probe.md).
3. Copy the whole log of the Macro Editor, wait for "[probe] Events end" and deactivate and delete the macro.

Every log line starts with [probe]. Q<nn> is the id of a question, see the Summary lines at the end.
Never logged: the content of other macros, IP and MAC addresses, serial numbers, SIP and Webex URIs, booking titles, organizers and
participants, and the text of a text input (it can be a PIN).
The event window does log room occupancy (presence, people count), ambient noise and the start and end of calls (CallId and duration as
numbers, no phone numbers or names), so whoever runs it can tell when people are in the room.

Changelog
1-2-4  The list of UI extensions also logs Visibility; with active, Message Send also checks a JSON envelope and umlauts arrive unchanged (Q105, Q106)
1-2-3  Section G also asks the documentation of the Audio_Tuning paths (Q142) and the shape of Audio Equalizer List (Q143)
1-2-2  Section G also asks the documentation of <setting> DefaultLevel and DefaultMode of the image settings (Image_Tuning)
1-2-1  A probe panel left by an earlier run is removed at the start; the event window is at most 1440 minutes;
       a configuration block that lacks a setting no longer stops the macro (the default is used)
1-2-0  Section G: the assumptions of the macros of round 2 (documentation of VuMeter, Call Reject / Disconnect, Presentation Start and
       the call events, the microphone connectors, the version in the banner of each macro, the figures of a Room Navigator) and
       listeners for the call counts, Call, RoomAnalytics, LocalInstance, OutgoingCallIndication and CallDisconnect (CallId, Duration).
1-1-0  Section F: what the ASSUMPTION comments still assume after sections A to E.
1-0-0  First version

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
//[Collection_Probe Configuration Start]************************/
const config = {
  // true allows the UI tests (a probe panel, a text input and Message Send). false never changes anything.
  active: false,
  // How long the events are logged, in minutes (counted from the Done line).
  eventMinutes: 30,
  // At most this many events are logged per kind, then one line says that the rest is suppressed.
  maxEventsPerKind: 20
};
//[Collection_Probe Configuration End]************************/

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

//The keys of a value with each leaf replaced by its type: 'string(12)', 'number', ...
function shape(value) {
  if (Array.isArray(value)) {
    const items = value.slice(0, 3).map(shape);
    if (value.length > 3) {
      items.push(`+${value.length - 3} more`);
    }
    return items;
  }
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).map(key => [key, shape(value[key])]));
  }
  if (typeof value === 'string') {
    return `string(${value.length})`;
  }
  return value === null ? 'null' : typeof value;
}

//Only the leaves with one of the given names, with their path of keys (everything else is dropped)
function pick(value, names) {
  if (Array.isArray(value)) {
    return value.map(item => pick(item, names));
  }
  if (!value || typeof value !== 'object') {
    return undefined;
  }
  const result = {};
  for (const key of Object.keys(value)) {
    const item = value[key];
    if (item && typeof item === 'object') {
      const inner = pick(item, names);
      if (inner !== undefined && JSON.stringify(inner) !== '{}' && JSON.stringify(inner) !== '[]') {
        result[key] = inner;
      }
    } else if (names.includes(key)) {
      result[key] = typeof item === 'string' ? scrub(item) : item;
    }
  }
  return result;
}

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

//The probe of this macro (line prefix [probe], questions with ids) and the small helpers every section uses

const probe = createProbe({ prefix: 'probe' });
const { say, ask } = probe;

//Questions that ask several times (each call has its own timeout) may take longer
const LONG_MS = 120000;

const keysOf = value => (value && typeof value === 'object' ? Object.keys(value) : []);

const describeError = e => ({
  message: e && e.message !== undefined ? scrub(e.message) : String(e),
  code: e && e.code !== undefined ? e.code : null,
  json: scrub(serialise(e))
});

const get = path => xapi.config.get(path);
const status = path => xapi.status.get(path);

//A configuration value together with the documentation of its leaf
function askConfig(path) {
  return ask(`Config ${path} (value, doc)`, async q => {
    const value = await attempt(() => get(path));
    const doc = await attempt(() => xapi.doc(`Configuration ${path}`));
    q.answered = !failed(value) || !failed(doc);
    return { value: show(value), doc: show(doc) };
  }, LONG_MS);
}

const askStatus = path => ask(`Status ${path}`, () => status(path));
const askConfigTree = path => ask(`Config ${path}`, () => get(path));

//A question that asks the same thing for several keys: { key: value or <unavailable> }; unavailable when all failed
function askEach(label, keys, fn) {
  return ask(label, async q => {
    const result = {};
    let any = false;
    for (const key of keys) {
      const r = await attempt(() => fn(key));
      result[key] = show(r);
      any = any || !failed(r);
    }
    q.answered = any;
    return result;
  }, LONG_MS);
}

//Section A: xapi.doc and the shapes of errors

const DOC_PATHS$1 = [
  'Configuration Audio DefaultVolume',
  'Configuration UserInterface Language',
  'Status Audio Volume',
  'Configuration Cameras Camera 1 Brightness Mode'
];

const COMMAND_DOCS = [
  'UserInterface Extensions Panel Update',
  'UserInterface Extensions Panel Save',
  'WebEngine DeleteStorage',
  'HttpClient Post',
  'UserInterface Message TextInput Display',
  'UserInterface Message Prompt Display',
  'Cameras Background ForegroundParameters Set',
  'Video Input SetMainVideoSource',
  'Camera Ramp',
  'Camera PositionReset',
  'Message Send',
  'Call DTMFSend',
  'Conference DoNotDisturb Activate',
  'Dial',
  'Audio Microphones ToggleMute',
  'Video Selfview Set',
  'Bookings List'
];

const EVENT_DOCS = [
  'Event Camera PresetListUpdated',
  'Event UserInterface Extensions Event PageOpened',
  'Event UserInterface Extensions Event PageClosed',
  'Event Bookings'
];

//The exact error of a call that must fail (the paths do not exist, so nothing can change)
function askError(label, call) {
  return ask(label, async () => {
    try {
      return { resolved: shape(await call()) };
    } catch (e) {
      return describeError(e);
    }
  });
}

async function askDocs() {
  await ask('typeof xapi.doc', () => typeof xapi.doc);
  for (const path of DOC_PATHS$1) {
    await ask(`doc ${path}`, () => xapi.doc(path));
  }
  await ask('doc array form Configuration Audio DefaultVolume', () => xapi.doc(['Configuration', 'Audio', 'DefaultVolume']));
  for (const path of COMMAND_DOCS) {
    await ask(`doc Command ${path}`, () => xapi.doc(`Command ${path}`));
  }
  for (const path of EVENT_DOCS) {
    await ask(`doc ${path}`, () => xapi.doc(path));
  }
  await askError('error of xapi.doc(Configuration Does Not Exist)', () => xapi.doc('Configuration Does Not Exist'));
  await askError('error of xapi.config.get(Does Not Exist)', () => xapi.config.get('Does Not Exist'));
  await askError('error of xapi.status.get(Does Not Exist)', () => xapi.status.get('Does Not Exist'));
  await askError('error of xapi.Command.Does.Not.Exist()', () => xapi.Command.Does.Not.Exist());
}

//Section B: configuration and status reads

async function askCameras() {
  await askStatus('Cameras Camera');
  await askStatus('Cameras SpeakerTrack');
  await askStatus('Video Input MainVideoSource');
  await askStatus('Video Input Source');
  await ask('Config Video Input Connector <n> CameraControl CameraId (n = 1..8, existing ones)', async q => {
    const result = {};
    for (let n = 1; n <= 8; n++) {
      const r = await attempt(() => get(`Video Input Connector ${n} CameraControl CameraId`));
      if (r.timeout) {
        result[n] = '<timeout>';
      } else if (r.error === undefined) {
        result[n] = r.value;
      }
    }
    q.answered = Object.keys(result).length > 0;
    return result;
  }, LONG_MS);
  await ask('Command Camera Preset List', () => xapi.command('Camera Preset List'));
}

//Also asked with DefaultLevel and DefaultMode at the end of section G (round2.js), so the ids of section B stay as they are
const IMAGE_SETTINGS = ['ColorSaturation', 'ExposureCompensation', 'Brightness', 'Whitebalance', 'Gamma', 'Backlight', 'Focus'];

async function askImageTuning() {
  await askConfigTree('Cameras Camera');
  for (const name of IMAGE_SETTINGS) {
    const paths = [];
    for (const index of ['', ' 1']) {
      for (const suffix of ['', ' Level', ' Mode']) {
        paths.push(`Configuration Cameras Camera${index} ${name}${suffix}`);
      }
    }
    await askEach(`doc Configuration Cameras Camera[ 1] ${name}[ Level| Mode]`, paths, path => xapi.doc(path));
  }
}

const SETTINGS_PRO_PATHS = [
  'Standby Halfwake Mode',
  'RoomCleanup AutoRun ContentType WebData',
  'WebEngine RemoteDebugging',
  'Audio Input USBC 1 Level',
  'Audio Ultrasound MaxVolume',
  'Audio Input HDMI 1 VideoAssociation MuteOnInactiveVideo',
  'UserInterface Features HideAll',
  'Audio Microphones Mute Enabled',
  'UserInterface Language'
];

async function askSettingsPro() {
  for (const path of SETTINGS_PRO_PATHS) {
    await askConfig(path);
  }
}

async function askTime() {
  await askStatus('Time SystemTime');
  await askConfig('Time Zone');
  await askConfig('Time TimeFormat');
  await ask('Date (toString, toISOString, getTimezoneOffset, now)', () => ({
    toString: new Date().toString(),
    toISOString: new Date().toISOString(),
    timezoneOffset: new Date().getTimezoneOffset(),
    now: Date.now()
  }));
  await ask('Date.now() minus Status Time SystemTime (seconds)', async () => {
    const systemTime = await status('Time SystemTime');
    const parsed = Date.parse(systemTime);
    return { systemTime, parsedMs: Number.isNaN(parsed) ? null : parsed, seconds: Number.isNaN(parsed) ? null : (Date.now() - parsed) / 1000 };
  });
  await ask('getTimezoneOffset on 2026-03-29 12:00 (DST data?)', () => new Date(2026, 2, 29, 12).getTimezoneOffset());
}

async function askMeetings() {
  await ask('Command Bookings List {DayOffset: 0, Days: 1} (shape)', async () => {
    const withArgs = await attempt(async () => shape(await xapi.command('Bookings List', { DayOffset: 0, Days: 1 })));
    if (!failed(withArgs)) {
      return { withArguments: withArgs.value };
    }
    const without = await attempt(async () => shape(await xapi.command('Bookings List')));
    return { withArguments: show(withArgs), withoutArguments: show(without) };
  }, LONG_MS);
  await ask('Status Bookings (shape)', async () => shape(await status('Bookings')));
  await askStatus('RoomAnalytics');
  await askConfigTree('RoomAnalytics');
}

//Type, Status, Name (peripherals) or Type, Level, Description (diagnostics) of each entry
function describeEntries(value, fields) {
  const list = Array.isArray(value) ? value : (value && typeof value === 'object' ? [value] : []);
  return list.map(item => Object.fromEntries(fields.map(field => [field, item[field] === undefined ? null : scrub(item[field])])));
}

async function askHealth() {
  await ask('Status Peripherals ConnectedDevice (shape, Type/Status/Name)', async () => {
    const value = await status('Peripherals ConnectedDevice');
    return { shape: shape(value), devices: describeEntries(value, ['Type', 'Status', 'Name']) };
  });
  await ask('Status Diagnostics Message (Type, Level, Description)', async () => describeEntries(await status('Diagnostics Message'), ['Type', 'Level', 'Description']));
  await askStatus('SystemUnit Uptime');
  await askStatus('SystemUnit Software');
  await askStatus('SystemUnit ProductPlatform');
  await askStatus('SystemUnit ProductId');
  await ask('Status SIP Registration (Status, Reason)', async () => pick(await status('SIP Registration'), ['Status', 'Reason']));
  await ask('Status Webex (Status, Reason)', async () => pick(await status('Webex'), ['Status', 'Reason']));
  await askConfigTree('HttpClient');
  await askConfigTree('UserInterface Features Call');
}

//Name, Active and the number of characters of each macro; the content itself is never logged
async function askMacros() {
  const names = await ask('Command Macros Macro Get (Name, Active)', async () => {
    const result = await xapi.command('Macros Macro Get');
    return [].concat((result && result.Macro) || []).map(macro => ({ Name: macro.Name, Active: macro.Active }));
  });
  if (!names) {
    return;
  }
  await ask('Command Macros Macro Get Content (length only)', async () => {
    const items = [];
    let total = 0;
    for (const { Name } of names) {
      const r = await attempt(() => xapi.command('Macros Macro Get', { Name, Content: 'True' }));
      if (failed(r)) {
        items.push({ name: Name, length: show(r) });
        continue;
      }
      const macro = [].concat((r.value && r.value.Macro) || [])[0];
      const length = macro && typeof macro.Content === 'string' ? macro.Content.length : null;
      total += length || 0;
      items.push({ name: Name, length });
    }
    return { macros: items, totalCharacters: total };
  }, LONG_MS);
}

//PanelId, Name, Location and Type of each panel, no XML
async function askPanels() {
  await ask('Command UserInterface Extensions List (PanelId, Name, Location, Type)', async () => {
    return panelSummary(await xapi.command('UserInterface Extensions List'));
  });
}

//Section C: passive events (only listeners; the lines are bounded by config.maxEventsPerKind and config.eventMinutes)

const events = createEvents(probe, { maxPerKind: config.maxEventsPerKind });

const fieldsOf = (value, keys) => Object.fromEntries(keys.map(key => [key, value ? value[key] : undefined]));

//kind: label of the log line; type: 'event' or 'status'; format: what is logged of the payload
const WATCHES$1 = [
  { kind: 'PageOpened', type: 'event', path: 'UserInterface Extensions Event PageOpened', format: v => v },
  { kind: 'PageClosed', type: 'event', path: 'UserInterface Extensions Event PageClosed', format: v => v },
  { kind: 'Panel Clicked', type: 'event', path: 'UserInterface Extensions Panel Clicked', format: v => v },
  { kind: 'Panel Open', type: 'event', path: 'UserInterface Extensions Panel Open', format: v => v },
  { kind: 'Panel Close', type: 'event', path: 'UserInterface Extensions Panel Close', format: v => v },
  { kind: 'Widget Action', type: 'event', path: 'UserInterface Extensions Widget Action', format: v => v },
  //The Text can be a PIN: only the field names and the length are logged
  {
    kind: 'TextInput Response', type: 'event', path: 'UserInterface Message TextInput Response',
    format: v => ({ fields: keysOf(v), textLength: v && typeof v.Text === 'string' ? v.Text.length : null })
  },
  { kind: 'TextInput Clear', type: 'event', path: 'UserInterface Message TextInput Clear', format: v => v },
  { kind: 'Prompt Response', type: 'event', path: 'UserInterface Message Prompt Response', format: v => v },
  { kind: 'Prompt Cleared', type: 'event', path: 'UserInterface Message Prompt Cleared', format: v => v },
  { kind: 'Alert Cleared', type: 'event', path: 'UserInterface Message Alert Cleared', format: v => v },
  { kind: 'Camera PresetListUpdated', type: 'event', path: 'Camera PresetListUpdated', format: v => v },
  {
    kind: 'Message Send', type: 'event', path: 'Message Send',
    format: v => ({
      fields: keysOf(v),
      textLength: v && typeof v.Text === 'string' ? v.Text.length : null,
      startsWithBrace: Boolean(v && typeof v.Text === 'string' && v.Text.startsWith('{'))
    })
  },
  { kind: 'Bookings', type: 'event', path: 'Bookings', format: v => ({ fields: keysOf(v) }) },
  { kind: 'CallDisconnect', type: 'event', path: 'CallDisconnect', format: v => fieldsOf(v, ['CauseType', 'CauseValue']) },
  { kind: 'Standby State', type: 'status', path: 'Standby State', format: v => v },
  { kind: 'Audio Microphones Mute', type: 'status', path: 'Audio Microphones Mute', format: v => v },
  { kind: 'Video Input MainVideoSource', type: 'status', path: 'Video Input MainVideoSource', format: v => v }
];

//A path the device does not know is logged unavailable and the rest goes on
async function askEvents() {
  for (const entry of WATCHES$1) {
    await ask(`listen to ${entry.type} ${entry.path}`, () => {
      events.watch(entry, handler => (entry.type === 'status' ? xapi.status.on(entry.path, handler) : xapi.event.on(entry.path, handler)));
      return 'listening';
    });
  }
}

//Generic helpers around the xAPI, shared by the bundled macros: sleep, key paths, safe config access and the transition queue

//*****[Helpers]************************/
function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

//Section D: UI tests, only with config.active = true (a probe panel, a text input and Message Send; nothing else is changed)

const PANEL_ID = 'prjPROBE_panel';
const MESSAGE_LENGTHS = [255, 256, 1024, 4096, 8192];

const PANEL_XML = '<Extensions><Version>1.11</Version><Panel><Order>99</Order><PanelId>prjPROBE_panel</PanelId>'
  + '<Location>HomeScreen</Location><Icon>Info</Icon><Name>Probe</Name><ActivityType>Custom</ActivityType>'
  + '<Page><Name>Probe</Name><Row><Name>Row</Name><Widget><WidgetId>prjPROBE_btn</WidgetId><Name>Probe</Name>'
  + '<Type>Button</Type><Options>size=2</Options></Widget></Row><PageId>prjPROBE_page</PageId><Options/></Page></Panel></Extensions>';

async function askUi() {
  await ask('Command UserInterface Extensions Panel Save prjPROBE_panel', () => xapi.command('UserInterface Extensions Panel Save', { PanelId: PANEL_ID }, PANEL_XML));
  await ask('Command Panel Update {PanelId, Name, Color}', () => xapi.command('UserInterface Extensions Panel Update', { PanelId: PANEL_ID, Name: 'Probe', Color: '#1170CF' }));
  await ask('Command Panel Update {PanelId, Name}', () => xapi.command('UserInterface Extensions Panel Update', { PanelId: PANEL_ID, Name: 'Probe' }));
  const display = { FeedbackId: 'prjPROBE_ti', Title: 'Probe', Text: 'Type anything (not a real PIN) and confirm' };
  let shown = false;
  await ask('Command TextInput Display with Duration: 10', async () => {
    const result = await xapi.command('UserInterface Message TextInput Display', { ...display, Duration: 10 });
    shown = true;
    return result;
  });
  if (!shown) {
    await ask('Command TextInput Display without Duration (retry)', () => xapi.command('UserInterface Message TextInput Display', display));
  }

  //Subscribed first: which length comes back for each length sent
  let received = null;
  let receivedText = null;
  try {
    const off = xapi.event.on('Message Send', event => {
      receivedText = event && typeof event.Text === 'string' ? event.Text : null;
      received = receivedText === null ? null : receivedText.length;
    });
    events.track(off);
  } catch (e) {
    say(`Message Send listener: <unavailable: ${errorText(e)}>`);
  }
  const send = async (text, compare) => {
    received = null;
    receivedText = null;
    let resolved = true;
    let error;
    try {
      await xapi.command('Message Send', { Text: text });
    } catch (e) {
      resolved = false;
      error = errorText(e);
    }
    await sleep(1000);
    const result = { sent: text.length, resolved, error, receivedLength: received };
    if (compare) {
      result.unchanged = receivedText === text;
      if (!result.unchanged) {
        result.received = receivedText; //the probe's own test text
      }
    }
    return result;
  };
  for (const length of MESSAGE_LENGTHS) {
    await ask(`Command Message Send with ${length} characters`, () => send('x'.repeat(length), false));
  }
  //The bus sends JSON.stringify of an envelope: quotes, braces, a backslash and non-ASCII text must arrive as sent
  const envelope = JSON.stringify({ v: 1, from: 'Collection_Probe', topic: 'probe/check', data: { text: 'quote " brace { } backslash \\ end' } });
  await ask('Command Message Send with a JSON envelope', () => send(envelope, true));
  await ask('Command Message Send with umlauts', () => send('Grüße: äöü ÄÖÜ ß € …', true));
}

//Called at the start of every run: a probe panel that an earlier run left behind (it was restarted or deactivated before its event
//window ended) is removed. Nothing is logged and nothing is sent when there is none
async function removeLeftoverPanel() {
  const listed = await attempt(() => xapi.command('UserInterface Extensions List'));
  if (failed(listed) || !JSON.stringify(listed.value).includes(`"${PANEL_ID}"`)) {
    return;
  }
  const result = await attempt(() => xapi.command('UserInterface Extensions Panel Remove', { PanelId: PANEL_ID }));
  say(`Panel Remove ${PANEL_ID} (left by an earlier run): ${failed(result) ? show(result) : 'ok'}`);
}

//Called at the end of the event window
async function removePanel() {
  const result = await attempt(() => xapi.command('UserInterface Extensions Panel Remove', { PanelId: PANEL_ID }));
  say(`Panel Remove ${PANEL_ID}: ${failed(result) ? show(result) : 'ok'}`);
}

//Section E, added later (Room_Reset, Join_Zoom, Macro_Manager); after sections A to D, so their ids stay as documented

const LATE_COMMAND_DOCS = [
  'Presentation Stop',
  'UserInterface WebView Clear',
  'CallHistory Get',
  'CallHistory DeleteEntry',
  'CallHistory DeleteAll',
  'Audio Sound Play'
];

async function askLate() {
  //NumberOfActiveCalls and NumberOfInProgressCalls (is a call that is dialling or ringing counted?)
  await askStatus('SystemUnit State');
  await ask('doc Status SystemUnit State NumberOfInProgressCalls', () => xapi.doc('Status SystemUnit State NumberOfInProgressCalls'));
  //What Conference Presentation shows with nothing shared (LocalInstance empty?)
  await askStatus('Conference Presentation');
  for (const path of LATE_COMMAND_DOCS) {
    await ask(`doc Command ${path}`, () => xapi.doc(`Command ${path}`));
  }
  //Macro_Manager: the shape of the answer (logged as returned; it holds no macro content)
  await ask('Command Macros Runtime Status', () => xapi.command('Macros Runtime Status'));
}

//Section F: what the assumptions noted in macros/ still assume after sections A to E (docs/collection-probe.md, table "Assumption to Q-id").
//Last, so the ids of A to E stay as documented. Only reads: documentation, status, configuration and CallHistory Get (the answer is
//logged as a shape, never its values). Nothing here changes the device.

//Commands of which only the documentation is read (the commands themselves are never sent)
const DOC_COMMANDS = ['Standby Activate', 'SystemUnit Boot'];
const DOC_COMMANDS_LATE = ['UserInterface WebView Display', 'Audio Volume Set', 'Macros Macro Activate', 'Macros Macro Deactivate'];

async function askAssumptions() {
  //Scheduler: 'Standby' in standby, 'Halfwake' or 'Off' otherwise
  await askStatus('Standby State');
  for (const path of DOC_COMMANDS) {
    await ask(`doc Command ${path}`, () => xapi.doc(`Command ${path}`));
  }
  //Join engine: the list of calls (one object for a single call) and its fields; the status is missing without a call
  await ask('Status Call (shape)', async () => shape(await status('Call')));
  //Bookings: the events the regular look is backed up with
  await askEach('doc Event Bookings Updated|Start|End', ['Event Bookings Updated', 'Event Bookings Start', 'Event Bookings End'], path => xapi.doc(path));
  //Join_Zoom, Quick_Help: the history entry of the latest call (shape only: the number is never logged)
  await ask('Command CallHistory Get {Limit: 1} (shape)', async () => shape(await xapi.command('CallHistory Get', { Limit: 1 })));
  for (const path of DOC_COMMANDS_LATE) {
    await ask(`doc Command ${path}`, () => xapi.doc(`Command ${path}`));
  }
  //Quick_Help: the web view needs WebEngine Mode not Off
  await askConfig('WebEngine Mode');
  //Join_Zoom (dual screen), Health_Monitor (inputs that differ): 'True' / 'False' or 'Connected' / 'Disconnected'
  await ask('Status Video Output Connector (id, Connected)', async () => pick(await status('Video Output Connector'), ['id', 'Connected']));
  await ask('Status Video Input Connector (id, Connected, SignalState)', async () => pick(await status('Video Input Connector'), ['id', 'Connected', 'SignalState']));
  //Join_Zoom: the volume as a number or text
  await askStatus('Audio Volume');
}

//The version of a macro, read from its banner. Pure (no xapi), so the deploy script in Node uses it too.
//Only text that is a version (1 to 3 digits, three parts) is ever returned: nothing else of the content can leak
const HEAD_CHARS = 2000;
//Line 2 of a bundle of this collection: "<Name> <a-b-c>"
const BANNER_LINE = /^[A-Za-z][A-Za-z0-9_]*[ \t]+(\d{1,3}-\d{1,3}-\d{1,3})[ \t]*$/;
//" * Version: 2-5-0" in the header of USB_Mode_Version_2
const HEADER_LINE = /^[ \t*]*Version:[ \t]*(\d{1,3}-\d{1,3}-\d{1,3})[ \t]*$/;

//ASSUMPTION, to verify on a device: the content that Macros Macro Get returns is the text of the macro as it was saved, so the banner
//is still line 2 (bundles of this collection) or inside the first comment block (USB_Mode_Version_2)
//Resolves the version text ('1-0-0') or undefined
function parseVersion(content) {
  if (typeof content !== 'string') {
    return undefined;
  }
  //A leading BOM and blank space are ignored; lines end with LF, CRLF or CR
  const lines = content.slice(0, HEAD_CHARS).replace(/^\uFEFF/, '').replace(/^\s+/, '').split(/\r\n|\r|\n/);
  //Both forms are inside a comment that starts on line 1
  if (!lines[0].startsWith('/*')) {
    return undefined;
  }
  const banner = lines.length > 1 ? BANNER_LINE.exec(lines[1]) : null;
  if (banner) {
    return banner[1];
  }
  //Otherwise the first comment block only, up to its end
  for (const line of lines) {
    const found = HEADER_LINE.exec(line);
    if (found) {
      return found[1];
    }
    if (line.includes('*/')) {
      break;
    }
  }
  return undefined;
}

//Section G: the assumptions of the macros of round 2 (Call_Guard, Call_Feedback, Room_Usage, Mute_Guard of Soft_Mute, Room_Control, Health_Monitor,
//Macro_Manager), see docs/collection-probe.md. Last, so the ids of A to F stay as documented. Only reads: documentation, status, configuration
//and Macros Macro Get (the content is never logged, only the version of its banner). The listeners (status changes and events) only log during the
//window. Nothing here changes the device.

const DOC_PATHS = [
  //Mute_Guard: the meter, repeated Start, and the level event
  'Command Audio VuMeter Start',
  'Command Audio VuMeter Stop',
  'Event Audio Input Connectors Microphone',
  //Call_Guard: Reject and Disconnect with CallId, and the events of a call that is set up or ended
  'Command Call Reject',
  'Command Call Disconnect',
  'Event OutgoingCallIndication',
  'Event CallDisconnect',
  //Room_Control: the values of SendingMode
  'Command Presentation Start'
];

const MAX_DEVICES = 5;
const DEVICE_ID = /^\d{1,6}$/;

//CallId and Duration are logged only as numbers, so nothing else (an address, a name) ends up in the log
const NUMERIC = /^\d+$/;
const numeric = value => (typeof value === 'number' || (typeof value === 'string' && NUMERIC.test(value)) ? value : '<non-numeric>');


//kind: label of the log line; format: what is logged of the payload. The path is a status path or, with type 'event', an event path.
//The kinds differ from those of section C, because the events of one kind are counted together.
const WATCHES = [
  { kind: 'NumberOfActiveCalls', type: 'status', path: 'SystemUnit State NumberOfActiveCalls', format: v => v },
  { kind: 'NumberOfInProgressCalls', type: 'status', path: 'SystemUnit State NumberOfInProgressCalls', format: v => v },
  //The number and address of a call are never logged: only the field names and the values of the fields that say nothing about the other side
  { kind: 'Call (fields)', type: 'status', path: 'Call', format: v => ({ fields: keysOf(v), values: pick(v, ['id', 'Direction', 'Status', 'CallType', 'ghost']) }) },
  { kind: 'PeoplePresence', type: 'status', path: 'RoomAnalytics PeoplePresence', format: v => v },
  { kind: 'PeopleCount Current', type: 'status', path: 'RoomAnalytics PeopleCount Current', format: v => v },
  { kind: 'AmbientNoise Level A', type: 'status', path: 'RoomAnalytics AmbientNoise Level A', format: v => v },
  { kind: 'LocalInstance', type: 'status', path: 'Conference Presentation LocalInstance', format: v => v },
  { kind: 'OutgoingCallIndication', type: 'event', path: 'OutgoingCallIndication', format: v => ({ fields: keysOf(v), CallId: v ? numeric(v.CallId) : undefined }) },
  { kind: 'CallDisconnect (CallId, Duration)', type: 'event', path: 'CallDisconnect', format: v => ({ fields: keysOf(v), CallId: v ? numeric(v.CallId) : undefined, Duration: v ? numeric(v.Duration) : undefined }) },
  { kind: 'Microphone level', type: 'event', path: 'Audio Input Connectors Microphone', format: v => v }
];

//Audio_Tuning: the configuration paths it looks for ({n}: the connector, asked for 1 to 3), as in macros/audio-tuning/catalogue.js
const AUDIO_PATHS = [
  'Audio DefaultVolume', 'Audio SoundsAndAlerts RingVolume', 'Audio Ultrasound MaxVolume', 'Audio Input MicrophoneMode', 'Audio Microphones PhantomPower',
  'Audio Microphones AGC', 'Audio Microphones NoiseRemoval Mode', 'Audio Output InternalSpeaker Mode',
  'Audio Output Line {n} Level', 'Audio Output Line {n} Mode', 'Audio Output Line {n} Equalizer ID', 'Audio Output Line {n} Equalizer Mode',
  'Audio Output HDMI {n} Level', 'Audio Input Microphone {n} Level', 'Audio Input Microphone {n} Mode', 'Audio Input Microphone {n} EchoControl Mode',
  'Audio Input Microphone {n} EchoControl NoiseReduction', 'Audio Input Microphone {n} EchoControl Dereverberation',
  'Audio Input Microphone {n} Equalizer ID', 'Audio Input Microphone {n} Equalizer Mode', 'Audio Input USBMicrophone {n} Level',
  'Audio Input USBMicrophone {n} EchoControl Mode', 'Audio Input HDMI {n} Level', 'Audio Input HDMI {n} Mode', 'Audio Input USBC {n} Level'
];

async function macroNames() {
  const r = await attempt(() => xapi.command('Macros Macro Get'));
  return failed(r) ? [] : [].concat((r.value && r.value.Macro) || []).filter(macro => macro && typeof macro === 'object' && typeof macro.Name === 'string').map(macro => macro.Name);
}

//The version found in the banner of each macro (parseVersion returns nothing but a version), never the content
async function askBanners(names) {
  await ask('Command Macros Macro Get Content (banner version only)', async q => {
    const items = [];
    for (const Name of names) {
      const r = await attempt(() => xapi.command('Macros Macro Get', { Name, Content: 'True' }));
      if (failed(r)) {
        items.push({ name: Name, version: show(r) });
        continue;
      }
      const macro = [].concat((r.value && r.value.Macro) || [])[0];
      const content = macro && typeof macro.Content === 'string' ? macro.Content : null;
      const version = content === null ? undefined : parseVersion(content);
      items.push({ name: Name, startsWithComment: content === null ? null : content.trimStart().startsWith('/*'), version: version === undefined ? null : version });
    }
    q.answered = items.length > 0;
    return items;
  }, LONG_MS);
}

//What a Room Navigator reports under its own entry of the list (the ID is a number): the three figures, nothing else
async function askNavigator() {
  await ask('Status Peripherals ConnectedDevice <ID> RoomAnalytics (per device)', async q => {
    const list = await status('Peripherals ConnectedDevice');
    const entries = [].concat(list || []);
    const ids = entries.filter(entry => entry && DEVICE_ID.test(String(entry.ID))).slice(0, MAX_DEVICES).map(entry => ({ id: String(entry.ID), type: entry.Type }));
    const result = {};
    let any = false;
    for (const { id, type } of ids) {
      const r = await attempt(() => status(`Peripherals ConnectedDevice ${id} RoomAnalytics`));
      result[`${type} ${id}`] = show(r);
      any = any || !failed(r);
    }
    q.answered = any;
    if (ids.length === 0) {
      return entries.length > 0 ? 'no device with a numeric ID' : 'no connected device';
    }
    return result;
  }, LONG_MS);
}

async function askRound2() {
  for (const path of DOC_PATHS) {
    await ask(`doc ${path}`, () => xapi.doc(path));
  }
  await askStatus('Audio Input Connectors Microphone');
  await askBanners(await macroNames());
  await askNavigator();
  for (const entry of WATCHES) {
    await ask(`listen to ${entry.type} ${entry.path}`, () => {
      events.watch(entry, handler => (entry.type === 'status' ? xapi.status.on(entry.path, handler) : xapi.event.on(entry.path, handler)));
      return 'listening';
    });
  }
  //Image_Tuning: which name the device uses for a level or a mode (Room series: Brightness DefaultLevel, Backlight DefaultMode)
  const paths = [];
  for (const name of IMAGE_SETTINGS) {
    for (const index of ['', ' 1']) {
      for (const suffix of [' DefaultLevel', ' DefaultMode']) {
        paths.push(`Configuration Cameras Camera${index} ${name}${suffix}`);
      }
    }
  }
  await askEach('doc Configuration Cameras Camera[ 1] <setting> DefaultLevel|DefaultMode', paths, path => xapi.doc(path));
  //Audio_Tuning: which connectors each setting has (every setting its own range of n) and the runtime states of noise removal and music mode
  const audio = [];
  for (const path of AUDIO_PATHS) {
    for (const n of path.includes('{n}') ? [1, 2, 3] : [0]) {
      audio.push(`Configuration ${path.replace('{n}', n)}`);
    }
  }
  audio.push('Status Audio Microphones NoiseRemoval', 'Status Audio Microphones MusicMode');
  await askEach('doc Configuration <Audio_Tuning path> (n = 1 to 3), Status Audio Microphones NoiseRemoval|MusicMode', audio, path => xapi.doc(path));
  //Audio_Tuning: the answer of the equalizer list (only its shape), only where the command is documented; it only reads
  await ask('Command Audio Equalizer List {EqualizerId: 1} (shape)', async () => {
    const doc = await attempt(() => xapi.doc('Command Audio Equalizer List'));
    return failed(doc) ? 'not documented' : shape(await xapi.command('Audio Equalizer List', { EqualizerId: 1 }));
  });
}

//Entry point: the read-only Collection_Probe (questions in sections A to G, then the events of the window)

async function run() {
  say(`Start ${new Date().toISOString()} active=${config.active} eventMinutes=${config.eventMinutes} maxEventsPerKind=${config.maxEventsPerKind}`);
  await removeLeftoverPanel();
  await askDocs();
  await askCameras();
  await askImageTuning();
  await askSettingsPro();
  await askTime();
  await askMeetings();
  await askHealth();
  await askMacros();
  await askPanels();
  //The listeners start with askEvents(); the window must end even when a later section throws
  try {
    await askEvents();
    if (config.active === true) {
      await askUi();
    }
    await askLate();
    await askAssumptions();
    await askRound2();
    probe.summary();
  } finally {
    events.endAfter(config.eventMinutes, config.active ? removePanel : undefined);
  }
  say('Done');
}

run().catch(e => say(`Failed: ${errorText(e)}`));
