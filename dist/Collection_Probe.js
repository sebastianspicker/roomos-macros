/********************************************************
Collection_Probe 1-3-0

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
1-3-0  The file holds no comments any more outside this header and the settings (smaller); Messages of other macros no
       longer disturb the length test; the preset event has its documented name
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


const probe = createProbe({ prefix: 'probe' });
const { say, ask } = probe;

const LONG_MS = 120000;

const keysOf = value => (value && typeof value === 'object' ? Object.keys(value) : []);

const describeError = e => ({
  message: e && e.message !== undefined ? scrub(e.message) : String(e),
  code: e && e.code !== undefined ? e.code : null,
  json: scrub(serialise(e))
});

const get = path => xapi.config.get(path);
const status = path => xapi.status.get(path);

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
  'Event CameraPresetListUpdated',
  'Event UserInterface Extensions Event PageOpened',
  'Event UserInterface Extensions Event PageClosed',
  'Event Bookings'
];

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

async function askPanels() {
  await ask('Command UserInterface Extensions List (PanelId, Name, Location, Type)', async () => {
    return panelSummary(await xapi.command('UserInterface Extensions List'));
  });
}


const events = createEvents(probe, { maxPerKind: config.maxEventsPerKind });

const fieldsOf = (value, keys) => Object.fromEntries(keys.map(key => [key, value ? value[key] : undefined]));

const WATCHES$1 = [
  { kind: 'PageOpened', type: 'event', path: 'UserInterface Extensions Event PageOpened', format: v => v },
  { kind: 'PageClosed', type: 'event', path: 'UserInterface Extensions Event PageClosed', format: v => v },
  { kind: 'Panel Clicked', type: 'event', path: 'UserInterface Extensions Panel Clicked', format: v => v },
  { kind: 'Panel Open', type: 'event', path: 'UserInterface Extensions Panel Open', format: v => v },
  { kind: 'Panel Close', type: 'event', path: 'UserInterface Extensions Panel Close', format: v => v },
  { kind: 'Widget Action', type: 'event', path: 'UserInterface Extensions Widget Action', format: v => v },
  {
    kind: 'TextInput Response', type: 'event', path: 'UserInterface Message TextInput Response',
    format: v => ({ fields: keysOf(v), textLength: v && typeof v.Text === 'string' ? v.Text.length : null })
  },
  { kind: 'TextInput Clear', type: 'event', path: 'UserInterface Message TextInput Clear', format: v => v },
  { kind: 'Prompt Response', type: 'event', path: 'UserInterface Message Prompt Response', format: v => v },
  { kind: 'Prompt Cleared', type: 'event', path: 'UserInterface Message Prompt Cleared', format: v => v },
  { kind: 'Alert Cleared', type: 'event', path: 'UserInterface Message Alert Cleared', format: v => v },
  { kind: 'CameraPresetListUpdated', type: 'event', path: 'CameraPresetListUpdated', format: v => v },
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

async function askEvents() {
  for (const entry of WATCHES$1) {
    await ask(`listen to ${entry.type} ${entry.path}`, () => {
      events.watch(entry, handler => (entry.type === 'status' ? xapi.status.on(entry.path, handler) : xapi.event.on(entry.path, handler)));
      return 'listening';
    });
  }
}


function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}


const PANEL_ID = 'prjPROBE_panel';
const startOf = (text) => text.replace(/[^ -~]/g, '').slice(0, 24);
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

  let texts = [];
  try {
    const off = xapi.event.on('Message Send', event => {
      if (event && typeof event.Text === 'string') {
        texts.push(event.Text);
      }
    });
    events.track(off);
  } catch (e) {
    say(`Message Send listener: <unavailable: ${errorText(e)}>`);
  }
  const send = async (text, compare) => {
    texts = [];
    let resolved = true;
    let error;
    try {
      await xapi.command('Message Send', { Text: text });
    } catch (e) {
      resolved = false;
      error = errorText(e);
    }
    await sleep(1000);
    const own = texts.find((entry) => entry === text) || texts.find((entry) => startOf(entry) === startOf(text));
    const result = { sent: text.length, resolved, error, receivedLength: own === undefined ? null : own.length };
    if (compare) {
      result.unchanged = own === text;
      if (!result.unchanged) {
        result.received = own === undefined ? null : own; //the probe's own test text
      }
    }
    return result;
  };
  for (const length of MESSAGE_LENGTHS) {
    await ask(`Command Message Send with ${length} characters`, () => send('x'.repeat(length), false));
  }
  const envelope = JSON.stringify({ v: 1, from: 'Collection_Probe', topic: 'probe/check', data: { text: 'quote " brace { } backslash \\ end' } });
  await ask('Command Message Send with a JSON envelope', () => send(envelope, true));
  await ask('Command Message Send with umlauts', () => send('Grüße: äöü ÄÖÜ ß € …', true));
}

async function removeLeftoverPanel() {
  const listed = await attempt(() => xapi.command('UserInterface Extensions List'));
  if (failed(listed) || !JSON.stringify(listed.value).includes(`"${PANEL_ID}"`)) {
    return;
  }
  const result = await attempt(() => xapi.command('UserInterface Extensions Panel Remove', { PanelId: PANEL_ID }));
  say(`Panel Remove ${PANEL_ID} (left by an earlier run): ${failed(result) ? show(result) : 'ok'}`);
}

async function removePanel() {
  const result = await attempt(() => xapi.command('UserInterface Extensions Panel Remove', { PanelId: PANEL_ID }));
  say(`Panel Remove ${PANEL_ID}: ${failed(result) ? show(result) : 'ok'}`);
}


const LATE_COMMAND_DOCS = [
  'Presentation Stop',
  'UserInterface WebView Clear',
  'CallHistory Get',
  'CallHistory DeleteEntry',
  'CallHistory DeleteAll',
  'Audio Sound Play'
];

async function askLate() {
  await askStatus('SystemUnit State');
  await ask('doc Status SystemUnit State NumberOfInProgressCalls', () => xapi.doc('Status SystemUnit State NumberOfInProgressCalls'));
  await askStatus('Conference Presentation');
  for (const path of LATE_COMMAND_DOCS) {
    await ask(`doc Command ${path}`, () => xapi.doc(`Command ${path}`));
  }
  await ask('Command Macros Runtime Status', () => xapi.command('Macros Runtime Status'));
}


const DOC_COMMANDS = ['Standby Activate', 'SystemUnit Boot'];
const DOC_COMMANDS_LATE = ['UserInterface WebView Display', 'Audio Volume Set', 'Macros Macro Activate', 'Macros Macro Deactivate'];

async function askAssumptions() {
  await askStatus('Standby State');
  for (const path of DOC_COMMANDS) {
    await ask(`doc Command ${path}`, () => xapi.doc(`Command ${path}`));
  }
  await ask('Status Call (shape)', async () => shape(await status('Call')));
  await askEach('doc Event Bookings Updated|Start|End', ['Event Bookings Updated', 'Event Bookings Start', 'Event Bookings End'], path => xapi.doc(path));
  await ask('Command CallHistory Get {Limit: 1} (shape)', async () => shape(await xapi.command('CallHistory Get', { Limit: 1 })));
  for (const path of DOC_COMMANDS_LATE) {
    await ask(`doc Command ${path}`, () => xapi.doc(`Command ${path}`));
  }
  await askConfig('WebEngine Mode');
  await ask('Status Video Output Connector (id, Connected)', async () => pick(await status('Video Output Connector'), ['id', 'Connected']));
  await ask('Status Video Input Connector (id, Connected, SignalState)', async () => pick(await status('Video Input Connector'), ['id', 'Connected', 'SignalState']));
  await askStatus('Audio Volume');
}

const HEAD_CHARS = 2000;
const BANNER_LINE = /^[A-Za-z][A-Za-z0-9_]*[ \t]+(\d{1,3}-\d{1,3}-\d{1,3})[ \t]*$/;
const HEADER_LINE = /^[ \t*]*Version:[ \t]*(\d{1,3}-\d{1,3}-\d{1,3})[ \t]*$/;

function parseVersion(content) {
  if (typeof content !== 'string') {
    return undefined;
  }
  const lines = content.slice(0, HEAD_CHARS).replace(/^\uFEFF/, '').replace(/^\s+/, '').split(/\r\n|\r|\n/);
  if (!lines[0].startsWith('/*')) {
    return undefined;
  }
  const banner = lines.length > 1 ? BANNER_LINE.exec(lines[1]) : null;
  if (banner) {
    return banner[1];
  }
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


const DOC_PATHS = [
  'Command Audio VuMeter Start',
  'Command Audio VuMeter Stop',
  'Event Audio Input Connectors Microphone',
  'Command Call Reject',
  'Command Call Disconnect',
  'Event OutgoingCallIndication',
  'Event CallDisconnect',
  'Command Presentation Start'
];

const MAX_DEVICES = 5;
const DEVICE_ID = /^\d{1,6}$/;

const NUMERIC = /^\d+$/;
const numeric = value => (typeof value === 'number' || (typeof value === 'string' && NUMERIC.test(value)) ? value : '<non-numeric>');


const WATCHES = [
  { kind: 'NumberOfActiveCalls', type: 'status', path: 'SystemUnit State NumberOfActiveCalls', format: v => v },
  { kind: 'NumberOfInProgressCalls', type: 'status', path: 'SystemUnit State NumberOfInProgressCalls', format: v => v },
  { kind: 'Call (fields)', type: 'status', path: 'Call', format: v => ({ fields: keysOf(v), values: pick(v, ['id', 'Direction', 'Status', 'CallType', 'ghost']) }) },
  { kind: 'PeoplePresence', type: 'status', path: 'RoomAnalytics PeoplePresence', format: v => v },
  { kind: 'PeopleCount Current', type: 'status', path: 'RoomAnalytics PeopleCount Current', format: v => v },
  { kind: 'AmbientNoise Level A', type: 'status', path: 'RoomAnalytics AmbientNoise Level A', format: v => v },
  { kind: 'LocalInstance', type: 'status', path: 'Conference Presentation LocalInstance', format: v => v },
  { kind: 'OutgoingCallIndication', type: 'event', path: 'OutgoingCallIndication', format: v => ({ fields: keysOf(v), CallId: v ? numeric(v.CallId) : undefined }) },
  { kind: 'CallDisconnect (CallId, Duration)', type: 'event', path: 'CallDisconnect', format: v => ({ fields: keysOf(v), CallId: v ? numeric(v.CallId) : undefined, Duration: v ? numeric(v.Duration) : undefined }) },
  { kind: 'Microphone level', type: 'event', path: 'Audio Input Connectors Microphone', format: v => v }
];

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
  const paths = [];
  for (const name of IMAGE_SETTINGS) {
    for (const index of ['', ' 1']) {
      for (const suffix of [' DefaultLevel', ' DefaultMode']) {
        paths.push(`Configuration Cameras Camera${index} ${name}${suffix}`);
      }
    }
  }
  await askEach('doc Configuration Cameras Camera[ 1] <setting> DefaultLevel|DefaultMode', paths, path => xapi.doc(path));
  const audio = [];
  for (const path of AUDIO_PATHS) {
    for (const n of path.includes('{n}') ? [1, 2, 3] : [0]) {
      audio.push(`Configuration ${path.replace('{n}', n)}`);
    }
  }
  audio.push('Status Audio Microphones NoiseRemoval', 'Status Audio Microphones MusicMode');
  await askEach('doc Configuration <Audio_Tuning path> (n = 1 to 3), Status Audio Microphones NoiseRemoval|MusicMode', audio, path => xapi.doc(path));
  await ask('Command Audio Equalizer List {EqualizerId: 1} (shape)', async () => {
    const doc = await attempt(() => xapi.doc('Command Audio Equalizer List'));
    return failed(doc) ? 'not documented' : shape(await xapi.command('Audio Equalizer List', { EqualizerId: 1 }));
  });
}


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
