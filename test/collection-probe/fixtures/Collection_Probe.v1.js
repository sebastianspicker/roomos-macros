/********************************************************
 * Collection Probe - answers the xAPI shapes that the macros of this collection only assume (docs/collection-probe.md)
 *
 * READ-ONLY by default: it only reads configuration, status and documentation and listens to events. With
 * config.active = true it also runs a few UI tests (a probe panel, a text input, Message Send); even then it never
 * changes a configuration value and never starts a call.
 *
 * How to run it:
 * 1. Paste dist/Collection_Probe.js as a new macro named "Collection_Probe", enable it and wait for the log line "[probe] Done".
 * 2. Open the panels of the other macros and answer one PIN prompt and one text input (details in docs/collection-probe.md).
 * 3. Copy the whole log of the Macro Editor, wait for "[probe] Events end" and deactivate and delete the macro.
 *
 * Every log line starts with [probe]. Q<nn> is the id of a question, see the Summary lines at the end.
 * Never logged: the content of other macros, IP and MAC addresses, serial numbers, SIP and Webex URIs, booking titles,
 * organizers and participants, and the text of a text input (it can be a PIN).
 ********************************************************/
import xapi from 'xapi';

//[Collection_Probe Configuration Start]
const config = {
  // true allows the UI tests (a probe panel, a text input and Message Send). false never changes anything.
  active: false,
  // How long the events are logged, in minutes (counted from the Done line).
  eventMinutes: 30,
  // At most this many events are logged per kind, then one line says that the rest is suppressed.
  maxEventsPerKind: 20
};
//[Collection_Probe Configuration End]

const TIMEOUT_MS = 5000;
//Questions that ask several times (each call has its own timeout) may take longer
const LONG_MS = 120000;
const LINE_LIMIT = 1000;
const CHUNK_SIZE = 900;
const PANEL_ID = 'prjPROBE_panel';
const MESSAGE_LENGTHS = [255, 256, 1024, 4096, 8192];

const questions = [];
const offs = [];
let listening = true;

function say(text) {
  console.log(`[probe] ${text}`);
}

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

//One line, or several lines of at most about 1000 characters: [probe] <head> (part i/n): ...
function out(head, value) {
  const text = serialise(value);
  const line = `${head}: ${text}`;
  if (line.length <= LINE_LIMIT) {
    say(line);
    return;
  }
  const parts = Math.ceil(text.length / CHUNK_SIZE);
  for (let i = 0; i < parts; i++) {
    say(`${head} (part ${i + 1}/${parts}): ${text.slice(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE)}`);
  }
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

//Asks one question: logs "Q<nn> <label>: <value>" and remembers whether it was answered.
//fn(q) may set q.answered = false to report a partial answer as unavailable
async function ask(label, fn, ms = TIMEOUT_MS) {
  const q = { id: `Q${String(questions.length + 1).padStart(2, '0')}`, label, answered: true };
  questions.push(q);
  const head = `${q.id} ${label}`;
  const result = await attempt(() => fn(q), ms);
  if (failed(result)) {
    q.answered = false;
  }
  out(head, show(result));
  return failed(result) ? undefined : result.value;
}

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

// --- A. xapi.doc and error shapes ---------------------------------------------------------------------------------

const DOC_PATHS = [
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
  for (const path of DOC_PATHS) {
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

// --- B. Configuration and status reads ----------------------------------------------------------------------------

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
    const result = await xapi.command('UserInterface Extensions List');
    const panels = [].concat((result && result.Extensions && result.Extensions.Panel) || []);
    return panels.map(panel => ({ PanelId: panel.PanelId, Name: panel.Name, Location: panel.Location, Type: panel.Type }));
  });
}

// --- C. Passive events --------------------------------------------------------------------------------------------

const keysOf = value => (value && typeof value === 'object' ? Object.keys(value) : []);
const fieldsOf = (value, keys) => Object.fromEntries(keys.map(key => [key, value ? value[key] : undefined]));

//kind: label of the log line; type: 'event' or 'status'; format: what is logged of the payload
const WATCHES = [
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

function watch(entry, counts) {
  counts[entry.kind] = 0;
  const handler = payload => {
    if (!listening) {
      return;
    }
    counts[entry.kind]++;
    if (counts[entry.kind] > config.maxEventsPerKind) {
      if (counts[entry.kind] === config.maxEventsPerKind + 1) {
        say(`Event ${new Date().toISOString()} ${entry.kind}: suppressed, more than ${config.maxEventsPerKind} events`);
      }
      return;
    }
    let text;
    try {
      text = entry.format(payload);
    } catch (e) {
      text = `<not readable: ${errorText(e)}>`;
    }
    out(`Event ${new Date().toISOString()} ${entry.kind}`, text);
  };
  const off = entry.type === 'status' ? xapi.status.on(entry.path, handler) : xapi.event.on(entry.path, handler);
  if (typeof off === 'function') {
    offs.push(off);
  }
}

//A path the device does not know is logged unavailable and the rest goes on
async function askEvents() {
  const counts = {};
  for (const entry of WATCHES) {
    await ask(`listen to ${entry.type} ${entry.path}`, () => {
      watch(entry, counts);
      return 'listening';
    });
  }
}

// --- D. UI tests, only with config.active = true -------------------------------------------------------------------

const PANEL_XML = '<Extensions><Version>1.11</Version><Panel><Order>99</Order><PanelId>prjPROBE_panel</PanelId>'
  + '<Location>HomeScreen</Location><Icon>Info</Icon><Name>Probe</Name><ActivityType>Custom</ActivityType>'
  + '<Page><Name>Probe</Name><Row><Name>Row</Name><Widget><WidgetId>prjPROBE_btn</WidgetId><Name>Probe</Name>'
  + '<Type>Button</Type><Options>size=2</Options></Widget></Row><PageId>prjPROBE_page</PageId><Options/></Page></Panel></Extensions>';

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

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
  try {
    const off = xapi.event.on('Message Send', event => {
      received = event && typeof event.Text === 'string' ? event.Text.length : null;
    });
    if (typeof off === 'function') {
      offs.push(off);
    }
  } catch (e) {
    say(`Message Send listener: <unavailable: ${errorText(e)}>`);
  }
  for (const length of MESSAGE_LENGTHS) {
    await ask(`Command Message Send with ${length} characters`, async () => {
      received = null;
      let resolved = true;
      let error;
      try {
        await xapi.command('Message Send', { Text: 'x'.repeat(length) });
      } catch (e) {
        resolved = false;
        error = errorText(e);
      }
      await sleep(1000);
      return { sent: length, resolved, error, receivedLength: received };
    });
  }
}

// --- Run ----------------------------------------------------------------------------------------------------------

async function removePanel() {
  const result = await attempt(() => xapi.command('UserInterface Extensions Panel Remove', { PanelId: PANEL_ID }));
  say(`Panel Remove ${PANEL_ID}: ${failed(result) ? show(result) : 'ok'}`);
}

async function stopEvents() {
  listening = false;
  for (const off of offs.splice(0)) {
    try {
      off();
    } catch {
      //Already off
    }
  }
  if (config.active) {
    await removePanel();
  }
  say('Events end');
}

// --- E. Added later (Room_Reset, Join_Zoom); last, so the ids of sections A to D stay as documented -----------------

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

async function run() {
  say(`Start ${new Date().toISOString()} active=${config.active} eventMinutes=${config.eventMinutes} maxEventsPerKind=${config.maxEventsPerKind}`);
  await askDocs();
  await askCameras();
  await askImageTuning();
  await askSettingsPro();
  await askTime();
  await askMeetings();
  await askHealth();
  await askMacros();
  await askPanels();
  await askEvents();
  if (config.active === true) {
    await askUi();
  }
  await askLate();
  for (const q of questions) {
    say(`Summary ${q.id} ${q.answered ? 'answered' : 'unavailable'} ${q.label}`);
  }
  setTimeout(() => {
    stopEvents().catch(e => say(`Events end failed: ${errorText(e)}`));
  }, config.eventMinutes * 60000);
  say('Done');
}

run().catch(e => say(`Failed: ${errorText(e)}`));
