/********************************************************
Health_Monitor 1-1-3

Watches a Cisco RoomOS device without any screen: new diagnostics warnings and errors, touch panels and Navigators that
disconnect, video inputs that are not as expected (for example an HDMI to USB bridge), SIP and Webex registration, device
restarts and, once a day, a short summary. Each problem is sent once as JSON to a webhook (or Webex, or Microsoft Teams)
after a grace time, and again as "resolved" when it is over. An alert that cannot be delivered is kept and sent again
later. English and German texts.

Changelog
1-1-3  An alert is stored as sent only once it is queued, so a restart while alerts wait repeats one instead of losing it;
       stored issues (of the checks that run) that could not be read at the start are read again before the first write;
       one warning when more than 20 alerts are held in the startup grace; the time window uses the shared day list
1-1-2  Switching HttpClient Mode to On sends the waiting webhook messages at once instead of after the retry timer
1-1-1  An empty list status ("No match on address expression") closes the open issues; an issue that starts in the
       future (the clock was set back) is still alerted after its grace; a content-type header of a webhook is replaced;
       a configuration block that lacks a setting no longer stops the macro (the default is used)
1-1-0  An alert when the macros use too much of the macro storage (storage); the daily summary also lists the versions of the
       macros and the storage use (heartbeat.versions) and, when the device has the sensors, the room temperature, humidity and
       air quality (roomFigures).
1-0-0  First version

Requires RoomOS 11.28+

Original macro.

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

Script Dependencies:
   Health_Monitor_Storage
   - Health_Monitor_Storage is created automatically when this script loads
   - It holds the open issues, the times of the last alerts, the last seen uptime and alerts that wait for delivery
********************************************************/
import xapi from 'xapi';

//Configuration that is edited on the device
//[Health_Monitor Configuration Start]************************/
const config = {
  // Where an alert goes. A list; without a usable target the checks still run and every alert is only written to the log. Types:
  //   { type: 'webhook', url: 'https://example.com/hook', headers: { 'Authorization': 'Bearer ...' } }  a generic JSON webhook
  //   { type: 'webex', token: '...', roomId: '...' }   (or toPersonEmail: 'name@example.com' instead of roomId)  a Webex bot message
  //   { type: 'teams', url: 'https://...' }            a Microsoft Teams Workflows (Power Automate) webhook
  // The url and the token are readable by everyone who can open this macro. A target may have an "id" (text or number): then it can
  // be moved in the list without the alerts that wait for delivery being dropped. The placeholder below (an empty url) is no target
  targets: [
    { type: 'webhook', url: '', headers: {} }
  ],

  // false: only https URLs are used. true also allows http:// URLs (unencrypted, on a trusted network only; the device
  // setting HttpClient AllowHTTP must be True as well)
  allowHttp: false,

  // Status Diagnostics Message: an alert for every new message of this level or above
  diagnostics: {
    enabled: true,
    // 'Info', 'Warning', 'Error' or 'Critical'
    minLevel: 'Warning',
    // true: also an alert when the message is gone
    notifyResolved: true
  },

  // Status Peripherals ConnectedDevice: touch panels and Navigators that were connected and are not any more
  peripherals: {
    enabled: true,
    // The types to watch
    types: ['TouchPanel', 'Navigator'],
    // Seconds a device may be away before the alert (0 to 86400)
    graceSeconds: 60,
    // IDs of devices that were removed on purpose and must not be watched any more
    ignoreIds: []
  },

  // Status Video Input Connector <n> Connected, e.g. for an HDMI to USB bridge. Example:
  // list: [{ connector: 2, name: 'INOGENI', expect: 'Connected', graceSeconds: 120 }]   (expect and graceSeconds are optional)
  // expect is 'Connected' (the status is True) or 'Disconnected' (the status is False)
  inputs: {
    enabled: true,
    // Seconds an input may differ before the alert (0 to 86400)
    graceSeconds: 120,
    list: []
  },

  // Status SIP Registration Status and Status Webex Status. An alert only when the status was 'Registered' before
  registration: {
    enabled: true,
    sip: true,
    webex: true,
    // Seconds the registration may be away before the alert (0 to 86400)
    graceSeconds: 300
  },

  // Status SystemUnit Uptime: tells a restart of the device from a restart of the macros
  reboot: {
    enabled: true,
    // true: also an alert when only the macros were restarted (the device kept running)
    notifyMacroRestart: false,
    // A planned restart does not alert: a restart of the device that is noticed at a macro start inside this window, or within 30 minutes
    // after its end, is only written to the log. Local time 'HH:MM'; both '' = off. Set it to the reboot window of the Scheduler macro
    quietWindow: { from: '', to: '' }
  },

  // The storage the macros use (Macros Macro Get, the sizes of all macros). Checked once after startupGraceSeconds, then once a day (at
  // heartbeat.at when that is set, else every 24 hours). At warnPercent or more an alert is sent, and again as "resolved" when the use
  // is lower again. The alert says "at least" when the size of some macros could not be read. It never contains macro content
  storage: {
    enabled: true,
    // ASSUMPTION: all macros together (the storage macros included) may use about 2 MB on the device. Adjust this if your device
    // documents another limit. It only decides the percentage and the alert, the macro does not enforce anything. In kilobytes
    limitKb: 2048,
    // 1 to 100
    warnPercent: 80
  },

  // A summary once a day at this local time, 'HH:MM'. '' = off
  heartbeat: {
    at: '',
    // true: the summary also lists the versions of the macros (read from their banners) and the storage use
    versions: true
  },

  // true: the summary also shows the room temperature, relative humidity and air quality index, when the device or a connected
  // Room Navigator reports them. A device without these sensors shows nothing
  roomFigures: {
    enabled: true
  },

  // The same problem is not alerted again within this many minutes (0 to 10080)
  cooldownMinutes: 60,

  // No alert in the first seconds after the macro started (0 to 3600). What is still wrong after that is alerted once
  startupGraceSeconds: 180,

  // 'auto' follows the device UI language (German -> 'de', anything else -> 'en'); 'en' or 'de' forces one
  language: 'auto',

  // Overrides of single texts (keys: see the README), e.g.
  // texts: { en: { diagTitle: 'Problem: {description}' }, de: { diagTitle: 'Problem: {description}' } }
  texts: { en: {}, de: {} }
};
//[Health_Monitor Configuration End]************************/

//DO NOT EDIT below this LINE. You do so at your own risk :)

//Tree-shaking would inline unchanged values of the object above, so a value edited on the device would have no effect.
//Rollup must see config passed to a call that may change it. The object stays extensible (not sealed), so the macro can add
//a default for a key that an older block lacks
Object.assign(config, {});

//Generic helpers around the xAPI, shared by the bundled macros: sleep, key paths, safe config access and the transition queue

//*****[Helpers]************************/
function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function hasOwn(obj, key) {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

//The deadline is a chain of short timers rather than one long one, so it also holds when timers fire early
const TIMEOUT_TICK_MS = 500;

function withTimeout(promise, ms, label) {
  return new Promise((resolve, reject) => {
    let ticks = Math.max(1, Math.ceil(ms / TIMEOUT_TICK_MS));
    let timer;
    const tick = () => {
      timer = setTimeout(() => {
        if (--ticks > 0) {
          tick();
        } else {
          reject(new Error(`${label} timed out after ${ms} ms`));
        }
      }, TIMEOUT_TICK_MS);
    };
    tick();
    Promise.resolve(promise).then((value) => {
      clearTimeout(timer);
      resolve(value);
    }, (e) => {
      clearTimeout(timer);
      reject(e);
    });
  });
}

//'Video Output Connector 2 MonitorRole' -> xapi.Config.Video.Output.Connector[2].MonitorRole
function configNode(path) {
  return path.split(' ').reduce((node, part) => node[part], xapi.Config);
}

//Runs one xAPI call; a failure is logged and resolves undefined so the calling sequence carries on
async function attempt(context, description, task) {
  try {
    return await task();
  } catch (e) {
    console.warn({ 'Error': e, 'Message': `${description} failed`, 'Associated_Function': context });
    return undefined;
  }
}

function getConfig(path, context) {
  return attempt(context, `Reading "${path}"`, () => configNode(path).get());
}

//A macro's data in its own storage macro ("var memory = {...}", one entry per macro), and a one-time legacy migration

const STORAGE_MAX_LENGTH = 512 * 1024;
const STORAGE_TIMEOUT_MS = 15000;
const STORAGE_WRITE_ATTEMPTS = 3;
const PARSE_ATTEMPTS = 50;
const KEY_REGEX = /^[A-Za-z0-9_.$-]{1,128}$/;
//Object property names that would reach the prototype of the storage object; never used as a macro name
const RESERVED_NAMES = ['__proto__', 'constructor', 'prototype'];

//code 'NOT_FOUND': the key is not stored; 'STORAGE_ERROR': the storage macro could not be read, parsed or written
function storageError(message, code = 'STORAGE_ERROR') {
  const error = new Error(message);
  error.code = code;
  return error;
}

//"var memory = {...}" with or without ";" (Join Zoom writes it); the object ends at one of the last '}' (skips a trailing comment)
function parseStore(content, name) {
  if (content.length > STORAGE_MAX_LENGTH) {
    throw storageError(`${name} is larger than ${STORAGE_MAX_LENGTH} characters`);
  }
  const start = content.indexOf('{');
  let end = content.lastIndexOf('}');
  for (let tries = 0; start >= 0 && end > start && tries < PARSE_ATTEMPTS; tries++) {
    try {
      const store = JSON.parse(content.slice(start, end + 1));
      if (isPlainObject(store)) {
        return store;
      }
      break;
    } catch {
      //Not valid JSON up to this '}', the previous one is tried
    }
    end = content.lastIndexOf('}', end - 1);
  }
  throw storageError(`${name} parse error: no JSON object found`);
}

//The macro in the answer of a Macros Macro Get; RoomOS may resolve with an empty list for a missing macro
function hasMacro(answer, name) {
  return Boolean(answer) && [].concat(answer.Macro || []).some(macro => macro && macro.Name === name);
}

//A key of read and write: a short string of safe characters that is not a reserved name; null when it is fine
function keyProblem(key) {
  if (typeof key !== 'string' || !KEY_REGEX.test(key) || RESERVED_NAMES.includes(key)) {
    return storageError(`Invalid storage key ${JSON.stringify(String(key)).slice(0, 140)}`, 'STORAGE_ERROR');
  }
  return null;
}

//storageMacro is created from template when missing; localScript: the key of this macro's entry; legacyStorageMacro: only
//read, for the migration; logValues: false logs only the key and the length of a written value
function createStorage({ storageMacro, template, localScript, legacyStorageMacro, logValues = true }) {
  if (RESERVED_NAMES.includes(localScript)) {
    throw new Error(`"${localScript}" cannot be used as a storage key`);
  }

  function getStorageMacro(args, name = storageMacro) {
    return withTimeout(xapi.Command.Macros.Macro.Get(args), STORAGE_TIMEOUT_MS, `Macros Macro Get ${name}`);
  }

  //Missing only when a listing lacks it and a Get by name fails or lacks it too (a failed listing does not count)
  async function storageMissing(name = storageMacro) {
    const macros = await getStorageMacro(undefined, name).catch(() => undefined);
    if (!macros || hasMacro(macros, name)) {
      return false;
    }
    return getStorageMacro({ Name: name }, name).then(answer => !hasMacro(answer, name), () => true);
  }

  //Creates the storage macro only when it is missing twice, so existing data is never overwritten; it is read with Macros
  //Macro Get, so no runtime restart is needed. Then the legacy entry is copied once
  async function memoryInit() {
    await ensureStorage();
    if (legacyStorageMacro) {
      await migrateLegacyStorage();
    }
  }

  async function ensureStorage() {
    if (!await storageMissing()) {
      return;
    }
    await sleep(1000);
    if (!await storageMissing()) {
      return;
    }
    console.debug(`Uh-Oh, no storage Macro found, building "${storageMacro}"`);
    await withTimeout(xapi.Command.Macros.Macro.Save({ Name: storageMacro }, template), STORAGE_TIMEOUT_MS, `Macros Macro Save ${storageMacro}`);
    await sleep(500);
  }

  //A write replaces the whole storage macro: one read or write at a time, so overlapping writes keep each other's keys
  let memQueue = Promise.resolve();

  function memEnqueue(task) {
    const run = memQueue.then(task);
    memQueue = run.catch(() => { });
    return run;
  }

  async function memLoadStore(name = storageMacro) {
    let content;
    try {
      const event = await getStorageMacro({ Content: 'True', Name: name }, name);
      const found = event && [].concat(event.Macro || [])[0];
      if (!found) {
        throw new Error('the macro does not exist');
      }
      content = String(found.Content);
    } catch (e) {
      throw storageError(`${name} could not be read: ${e && e.message}`);
    }
    return parseStore(content, name);
  }

  //The entry of this macro, undefined when there is none
  function localEntry(store) {
    return hasOwn(store, localScript) ? store[localScript] : undefined;
  }

  function read(key) {
    const invalid = keyProblem(key);
    if (invalid) {
      return Promise.reject(invalid);
    }
    return memEnqueue(async () => {
      const store = await memLoadStore();
      const local = localEntry(store);
      if (local !== undefined && !isPlainObject(local)) {
        throw storageError(`The entry of "${localScript}" in '${storageMacro}' is not an object`);
      }
      if (local && hasOwn(local, key)) {
        return local[key];
      }
      throw storageError(`Local Read Error. Object Key: "${key}" not found in '${storageMacro}' from script "${localScript}"`, 'NOT_FOUND');
    });
  }

  //Read, change(local), save, verify(written) the read-back entry; retried, as a parallel save of another macro can drop it
  async function saveEntry(description, change, verify) {
    let lastError;
    for (let tries = 0; tries < STORAGE_WRITE_ATTEMPTS; tries++) {
      try {
        const store = await memLoadStore();
        const local = isPlainObject(localEntry(store)) ? localEntry(store) : {};
        change(local);
        store[localScript] = local;
        const content = `var memory = ${JSON.stringify(store, null, 4)}`;
        //Longer content could be saved but never read again, so nothing is saved and trying again does not help
        if (content.length > STORAGE_MAX_LENGTH) {
          throw Object.assign(storageError(`Writing ${description} to '${storageMacro}' failed: the content (${content.length} characters) exceeds ${STORAGE_MAX_LENGTH}`, 'STORAGE_ERROR'), { final: true });
        }
        await withTimeout(xapi.Command.Macros.Macro.Save({ Name: storageMacro }, content),
          STORAGE_TIMEOUT_MS, `Macros Macro Save ${storageMacro}`);
        if (verify(localEntry(await memLoadStore()))) {
          return;
        }
        lastError = new Error('the value read back differs');
      } catch (e) {
        if (e && e.final) {
          throw e;
        }
        lastError = e;
      }
    }
    throw storageError(`Writing ${description} to '${storageMacro}' failed: ${lastError && lastError.message}`);
  }

  function write(key, value) {
    const invalid = keyProblem(key);
    if (invalid) {
      return Promise.reject(invalid);
    }
    //The value is copied now: a change by the caller while the write waits or runs must not fail the verification
    const expected = JSON.stringify(value);
    if (expected === undefined) {
      return Promise.reject(storageError(`The value of "${key}" cannot be stored: it has no JSON form`, 'STORAGE_ERROR'));
    }
    const snapshot = JSON.parse(expected);
    return memEnqueue(async () => {
      await saveEntry(`"${key}"`, (local) => { local[key] = snapshot; },
        (written) => isPlainObject(written) && hasOwn(written, key) && JSON.stringify(written[key]) === expected);
      console.debug(logValues
        ? `Local Write Complete => "${localScript}" : {"${key}" : ${expected}}`
        : `Local Write Complete => "${localScript}" : {"${key}" : <${expected.length} characters>}`);
      return value;
    });
  }

  //Once: without an own entry the legacy entry is copied (an own entry wins, the legacy storage is only read; unreadable: skipped)
  async function migrateLegacyStorage() {
    try {
      const own = await memLoadStore().catch(() => undefined);
      if (!own || localEntry(own) !== undefined) {
        return;
      }
      if (await storageMissing(legacyStorageMacro)) {
        return;
      }
      let legacy;
      try {
        legacy = localEntry(await memLoadStore(legacyStorageMacro));
      } catch (e) {
        console.warn({ 'Error': e, 'Message': `${legacyStorageMacro} cannot be read, its data is not migrated`, 'Associated_Function': 'migrateLegacyStorage()' });
        return;
      }
      if (!isPlainObject(legacy)) {
        return;
      }
      const expected = JSON.stringify(legacy);
      await memEnqueue(() => saveEntry('the migrated entry', (local) => {
        //defineProperty, so a key like "__proto__" becomes a plain property and never reaches the prototype
        for (const name of Object.keys(legacy)) {
          Object.defineProperty(local, name, { value: legacy[name], enumerable: true, writable: true, configurable: true });
        }
      }, (written) => JSON.stringify(written) === expected));
      console.log({ 'Message': `The data of "${localScript}" was copied from ${legacyStorageMacro} to ${storageMacro}. ${legacyStorageMacro} is left unchanged` });
    } catch (e) {
      console.warn({ 'Error': e, 'Message': 'Migrating the data from the legacy storage failed', 'Associated_Function': 'migrateLegacyStorage()' });
    }
  }

  return {
    localScript,
    memoryInit,
    read,
    write
  };
}

//Logger of a macro: every line is an object with the macro name first
const LEVELS$1 = ['debug', 'info', 'warn', 'error'];

//console[level] is looked up on every call, so a replaced console is honoured
function createLogger(macro) {
  const logger = {};
  for (const level of LEVELS$1) {
    logger[level] = (entry) => {
      const fields = typeof entry === 'string' ? { 'Message': entry } : entry;
      console[level]({ 'Macro': macro, ...fields });
    };
  }
  return logger;
}

//Texts of a macro in English and German, with the language following UserInterface Language of the device

const pad$1 = (n) => (n < 10 ? '0' : '') + n;

function pick(table, key) {
  return table && hasOwn(table, key) && typeof table[key] === 'string' ? table[key] : undefined;
}

//texts: { en: {...}, de: {...} }; overrides (optional, same shape) win over texts;
//language: 'auto' follows the device, 'en' or 'de' is fixed
function createI18n({ texts, overrides, language = 'auto' }) {
  const fixed = language === 'en' || language === 'de' ? language : undefined;
  const listeners = [];
  const log = createLogger('i18n');
  let current = fixed || 'en';

  function toLang(value) {
    return value === 'German' ? 'de' : 'en';
  }

  function setLang(next) {
    if (next === current) {
      return;
    }
    current = next;
    for (const fn of listeners) {
      try {
        fn(current);
      } catch (e) {
        log.error({ 'Error': e, 'Message': 'A language listener failed', 'Associated_Function': 'createI18n()' });
      }
    }
  }

  function t(key, vars) {
    let text = pick(overrides && overrides[current], key);
    if (text === undefined) {
      text = pick(texts[current], key);
    }
    if (text === undefined) {
      text = pick(texts.en, key);
    }
    if (text === undefined) {
      return key;
    }
    return text.replace(/\{(\w+)\}/g, (match, name) => (vars && hasOwn(vars, name) ? String(vars[name]) : match));
  }

  //Reads the language and, for 'auto', follows later changes; resolves the language
  async function init() {
    if (fixed) {
      return current;
    }
    current = toLang(await getConfig('UserInterface Language', 'init()'));
    try {
      xapi.Config.UserInterface.Language.on((value) => setLang(toLang(value)));
    } catch (e) {
      log.warn({ 'Error': e, 'Message': 'Cannot follow the UserInterface Language', 'Associated_Function': 'init()' });
    }
    return current;
  }

  function toDate(date) {
    return date === undefined ? new Date() : new Date(date);
  }

  //'HH:MM', 24 hours
  function formatTime(date) {
    const d = toDate(date);
    return isNaN(d.getTime()) ? '' : `${pad$1(d.getHours())}:${pad$1(d.getMinutes())}`;
  }

  //de: 'DD.MM.YYYY', en: 'YYYY-MM-DD'
  function formatDate(date) {
    const d = toDate(date);
    if (isNaN(d.getTime())) {
      return '';
    }
    const day = pad$1(d.getDate());
    const month = pad$1(d.getMonth() + 1);
    return current === 'de' ? `${day}.${month}.${d.getFullYear()}` : `${d.getFullYear()}-${month}-${day}`;
  }

  return {
    t,
    lang: () => current,
    init,
    onChange: (fn) => { listeners.push(fn); },
    formatTime,
    formatDate
  };
}

//Helpers that many macros repeat (not in xapi.js, which USB Mode bundles whole)

//Whether an error says that a path does not exist (pattern: how broad)
function isMissing(e, pattern = /no match|not found|unknown/i) {
  return pattern.test(String(e && e.message !== undefined ? e.message : e));
}

//A status read without an entry ("No match on address expression"): no call, an empty list
const isNoEntry = (e) => isMissing(e, /no match/i);

function sameType(a, b) {
  return String(a).toLowerCase() === String(b).toLowerCase();
}

//What the device supports, asked through xapi.doc() or, where that is missing, by trying the call

const PROBE_TIMEOUT_MS = 5000;

//ASSUMPTION, to verify on a device: xapi.doc(path) resolves with the documentation of the node as an object whose
//ValueSpace has type 'Literal' (Value: [...]) or 'Integer' (Min, Max as strings), and rejects when the path does not exist
function doc(path) {
  if (typeof xapi.doc !== 'function') {
    return Promise.reject(new Error('xapi.doc is not available'));
  }
  return withTimeout(Promise.resolve().then(() => xapi.doc(path)), PROBE_TIMEOUT_MS, `doc ${path}`);
}

//The definitive results are cached per instance, so each path is asked once; a timeout or another error is not cached
function createCapabilities() {
  const cache = new Map();

  //load resolves { value, definitive }; only a definitive result is kept (also while it is still being loaded).
  //detailed() resolves the whole result, cached() only its value
  function detailed(key, load) {
    if (!cache.has(key)) {
      const promise = load().then((result) => {
        if (!result.definitive && cache.get(key) === promise) {
          cache.delete(key);
        }
        return result;
      });
      cache.set(key, promise);
    }
    return cache.get(key);
  }
  const cached = (key, load) => detailed(key, load).then((result) => result.value);

  //doc first; when that fails or does not exist, the path counts if a get resolves.
  //false is definitive only when doc and get both say the path is missing
  async function probe(docPath, get) {
    let docMissing;
    try {
      await doc(docPath);
      return { value: true, definitive: true };
    } catch (e) {
      //No doc for the path (or no doc function): try to read it
      docMissing = typeof xapi.doc !== 'function' || isMissing(e);
    }
    try {
      await withTimeout(Promise.resolve().then(get), PROBE_TIMEOUT_MS, `get ${docPath}`);
      return { value: true, definitive: true };
    } catch (e) {
      //Without xapi.doc a missing path and an empty list answer alike ("No match on address expression"): false, but it is not kept
      return { value: false, definitive: isMissing(e) && docMissing && typeof xapi.doc === 'function' };
    }
  }

  const configProbe = (path) => detailed(`config ${path}`, () => probe(`Configuration ${path}`, () => configNode(path).get()));
  const statusProbe = (path) => detailed(`status ${path}`, () => probe(`Status ${path}`, () => xapi.status.get(path)));

  function hasConfig(path) {
    return configProbe(path).then((result) => result.value);
  }

  function hasStatus(path) {
    return statusProbe(path).then((result) => result.value);
  }

  //Without xapi.doc a command cannot be probed (calling it would run it), so fallback is the answer
  function hasCommand(path, options) {
    return commandProbe(path, options).then((result) => result.value);
  }

  function commandProbe(path, { fallback = true } = {}) {
    return detailed(`command ${path} ${fallback}`, async () => {
      if (typeof xapi.doc !== 'function') {
        return { value: fallback, definitive: true };
      }
      try {
        await doc(`Command ${path}`);
        return { value: true, definitive: true };
      } catch (e) {
        return { value: false, definitive: isMissing(e) };
      }
    });
  }

  //{ type: 'Literal', values: [...] }, { type: 'Integer', min, max } or undefined
  function valueSpace(path) {
    return cached(`valuespace ${path}`, async () => {
      try {
        const space = (await doc(`Configuration ${path}`)).ValueSpace;
        if (space.type === 'Literal') {
          return { value: { type: 'Literal', values: [].concat(space.Value).map(String) }, definitive: true };
        }
        if (space.type === 'Integer' && isFinite(Number(space.Min)) && isFinite(Number(space.Max))) {
          return { value: { type: 'Integer', min: Number(space.Min), max: Number(space.Max) }, definitive: true };
        }
        //An unexpected shape stays the same
        return { value: undefined, definitive: true };
      } catch (e) {
        //No doc, or a timeout
        return { value: undefined, definitive: typeof xapi.doc !== 'function' || isMissing(e) };
      }
    });
  }

  function productPlatform() {
    return cached('platform', async () => {
      try {
        const value = await withTimeout(Promise.resolve().then(() => xapi.Status.SystemUnit.ProductPlatform.get()), PROBE_TIMEOUT_MS, 'ProductPlatform');
        const usable = typeof value === 'string' && value !== '';
        return { value: usable ? value : undefined, definitive: usable };
      } catch {
        return { value: undefined, definitive: false };
      }
    });
  }

  //probe*: the same questions, resolving { value, definitive }; definitive false means the answer is not known (a timeout ...),
  //so a caller can keep an earlier answer instead of treating it as missing
  return {
    hasConfig, hasStatus, hasCommand, valueSpace, productPlatform,
    probeConfig: configProbe, probeStatus: statusProbe, probeCommand: commandProbe
  };
}

//Default texts of the alerts; single texts can be overridden in config.texts.
//Per check <code>: <code>Title and <code>Text for the problem, <code>ResolvedTitle and <code>ResolvedText for the end of it
const texts = {
  en: {
    diagTitle: 'Diagnostics {level}: {description}',
    diagText: '{description} (type: {type})',
    diagResolvedTitle: 'Diagnostics resolved: {description}',
    diagResolvedText: 'The diagnostics message is gone: {description}',
    peripheralTitle: '{type} not connected: {name}',
    peripheralText: '{name} ({type}) reports "{status}" instead of "Connected".',
    peripheralResolvedTitle: '{type} connected again: {name}',
    peripheralResolvedText: '{name} ({type}) is connected again.',
    inputTitle: 'Video input not as expected: {name}',
    inputText: 'Connector {connector} ({name}) reports "{actual}", expected "{expect}".',
    inputResolvedTitle: 'Video input as expected again: {name}',
    inputResolvedText: 'Connector {connector} ({name}) is as expected again.',
    sipTitle: 'SIP registration lost',
    sipText: 'The SIP registration status is "{status}" instead of "Registered".',
    sipResolvedTitle: 'SIP registered again',
    sipResolvedText: 'The SIP registration status is "Registered" again.',
    webexTitle: 'Webex registration lost',
    webexText: 'The Webex status is "{status}" instead of "Registered".',
    webexResolvedTitle: 'Webex registered again',
    webexResolvedText: 'The Webex status is "Registered" again.',
    rebootTitle: 'Device restarted',
    rebootText: 'The device restarted (uptime {uptime}). Restarts seen by this macro: {boots}.',
    macroTitle: 'Macros restarted',
    macroText: 'The macros were restarted, the device was not (uptime {uptime}).',
    storageTitle: 'Macro storage use is high: {atLeast}{percent} %',
    storageText: 'The macros use {atLeast}{total} KB of {limit} KB ({percent} %). The alert starts at {warn} %.',
    storageResolvedTitle: 'Macro storage use is back to normal',
    storageResolvedText: 'The macros use less than {warn} % of the storage again.',
    storageAtLeast: 'at least ',
    heartbeatTitle: 'Health summary',
    heartbeatText: '{count} open issue(s): {issues}. Uptime {uptime}, software {software}.',
    heartbeatTextOk: 'No open issues. Uptime {uptime}, software {software}.'
  },
  de: {
    diagTitle: 'Diagnose {level}: {description}',
    diagText: '{description} (Typ: {type})',
    diagResolvedTitle: 'Diagnose behoben: {description}',
    diagResolvedText: 'Die Diagnosemeldung ist verschwunden: {description}',
    peripheralTitle: '{type} nicht verbunden: {name}',
    peripheralText: '{name} ({type}) meldet "{status}" statt "Connected".',
    peripheralResolvedTitle: '{type} wieder verbunden: {name}',
    peripheralResolvedText: '{name} ({type}) ist wieder verbunden.',
    inputTitle: 'Videoeingang nicht wie erwartet: {name}',
    inputText: 'Anschluss {connector} ({name}) meldet "{actual}", erwartet wurde "{expect}".',
    inputResolvedTitle: 'Videoeingang wieder wie erwartet: {name}',
    inputResolvedText: 'Anschluss {connector} ({name}) ist wieder wie erwartet.',
    sipTitle: 'SIP-Registrierung verloren',
    sipText: 'Der SIP-Registrierungsstatus ist "{status}" statt "Registered".',
    sipResolvedTitle: 'SIP wieder registriert',
    sipResolvedText: 'Der SIP-Registrierungsstatus ist wieder "Registered".',
    webexTitle: 'Webex-Registrierung verloren',
    webexText: 'Der Webex-Status ist "{status}" statt "Registered".',
    webexResolvedTitle: 'Webex wieder registriert',
    webexResolvedText: 'Der Webex-Status ist wieder "Registered".',
    rebootTitle: 'Gerät neu gestartet',
    rebootText: 'Das Gerät wurde neu gestartet (Laufzeit {uptime}). Neustarts, die dieses Makro gesehen hat: {boots}.',
    macroTitle: 'Makros neu gestartet',
    macroText: 'Die Makros wurden neu gestartet, das Gerät nicht (Laufzeit {uptime}).',
    storageTitle: 'Makro-Speicher stark belegt: {atLeast}{percent} %',
    storageText: 'Die Makros belegen {atLeast}{total} KB von {limit} KB ({percent} %). Die Meldung beginnt bei {warn} %.',
    storageResolvedTitle: 'Makro-Speicher wieder im Rahmen',
    storageResolvedText: 'Die Makros belegen wieder weniger als {warn} % des Speichers.',
    storageAtLeast: 'mindestens ',
    heartbeatTitle: 'Zustandsübersicht',
    heartbeatText: '{count} offene Probleme: {issues}. Laufzeit {uptime}, Software {software}.',
    heartbeatTextOk: 'Keine offenen Probleme. Laufzeit {uptime}, Software {software}.'
  }
};

//The name a macro runs under on the device

//RoomOS 11.28+ runs macros as ES modules (QuickJS) without CommonJS globals,
//so the macro name comes from import.meta.url, falling back to the shipped macro name.
//The name is the key in the macro's storage, so only plain names are accepted.
//url is only passed by tests; Rollup bundles this module into the macro, so import.meta.url is the macro's own file
function detectMacroName(fallback, url) {
  try {
    const source = url !== undefined ? url : (typeof import.meta !== 'undefined' ? import.meta.url : undefined);
    if (source) {
      const name = decodeURIComponent(String(source).split(/[?#]/)[0].split('/').pop()).replace(/\.m?js$/i, '');
      if (/^[A-Za-z0-9_.-]{1,64}$/.test(name) && !RESERVED_NAMES.includes(name)) {
        return name;
      }
    }
  } catch {
    //Malformed URL, the shipped name is used
  }
  return fallback;
}

//Constants shared by the Health_Monitor modules

//The name is the key in Health_Monitor_Storage, so detectMacroName only accepts plain names (else the shipped name is used)
const macroName = detectMacroName('Health_Monitor');

const STORAGE_MACRO = 'Health_Monitor_Storage';
const STORAGE_TEMPLATE = `var memory = {
	"./_$Info": "Storage of the Health_Monitor macro, do not edit"
}`;

const READ_TIMEOUT_MS$1 = 15000;
//The storage keys
const STATE_KEY = 'state';
const KNOWN_KEY = 'peripherals';
const REGISTERED_KEY = 'registered';
const REBOOT_KEY = 'reboot';

//Levels of Status Diagnostics Message, lowest first
const LEVELS = ['Info', 'Warning', 'Error', 'Critical'];
const MAX_DIAGNOSTICS = 20;
const MAX_KNOWN_DEVICES = 50;
const MAX_NAME_LENGTH = 100;
//A waiting alert is dropped after this long
const OUTBOX_TTL_MS = 24 * 3600000;
const MAX_KEY_LENGTH = 200;

const SIP_PATHS = ['SIP Registration 1 Status', 'SIP Registration Status'];
const WEBEX_PATHS = ['Webex Status'];
const UPTIME_PATH = 'SystemUnit Uptime';

//An alert is not sent later than this after the timer was set (a timer sleeps at most this long and then looks again)
const MAX_SLEEP_MS = 3600000;
//The last seen uptime is stored this often
const UPTIME_STORE_MS = 3600000;
//A device whose uptime is less than this much below what the stored uptime and the clock predict has restarted
const UPTIME_TOLERANCE_S = 120;
//The clock and the uptime differ by more than this: the clock was changed
const CLOCK_JUMP_S = 600;
//A restart this long after the end of reboot.quietWindow still counts as planned
const QUIET_AFTER_MS = 30 * 60000;
//The Scheduler macro: its storage macro, the key of its entry, and how long before the detection its lastReboot may be
const SCHEDULER_STORAGE = 'Scheduler_Storage';
const SCHEDULER_ENTRY = 'Scheduler';
const SCHEDULER_RECORD_MS = 60 * 60000;
const MAX_OPEN_SHOWN = 5;
//The list of versions in the summary is cut to this many characters
const MAX_VERSIONS_CHARS = 1000;
//One field of the summary holds at most this many characters of it (the notification target shortens a longer value to 300)
const MAX_VERSION_FIELD_CHARS = 300;

const MAX_GRACE_SECONDS = 86400;
const MAX_COOLDOWN_MINUTES = 10080;
const MAX_STARTUP_SECONDS = 3600;
const MAX_INPUTS = 8;
const PERIPHERAL_TYPES_MAX = 10;

//Jobs at a time of day (atTime, device local time) or at an interval (every), in chained timers that survive clock changes

const TIME_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;
const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6];
const WEEKDAYS = [1, 2, 3, 4, 5];
//A clock that went back by more than this is noticed after a sleep
const CLOCK_BACK_MS = 60000;

//'07:30' -> { hours: 7, minutes: 30 }, null for anything else
function parseTime(text) {
  if (typeof text !== 'string' || !TIME_REGEX.test(text)) {
    return null;
  }
  const [hours, minutes] = text.split(':').map(Number);
  return { hours, minutes };
}

//'daily' (default), 'weekdays' or an array of 0-6 (0 = Sunday) -> sorted day numbers, null when invalid
function normalizeDays(days = 'daily') {
  if (days === 'daily') {
    return ALL_DAYS;
  }
  if (days === 'weekdays') {
    return WEEKDAYS;
  }
  if (Array.isArray(days) && days.length > 0 && days.every(day => Number.isInteger(day) && day >= 0 && day <= 6)) {
    return [...new Set(days)].sort((a, b) => a - b);
  }
  return null;
}

//The first time after fromDate that is HH:MM on one of the days, as a Date (local time; the Date takes care of DST).
//time is 'HH:MM' or { hours, minutes }; null for a string, days or hours that are not valid, an Error for an invalid object
function nextOccurrence(fromDate, time, days = 'daily') {
  if (typeof time !== 'string') {
    if (!time || typeof time !== 'object' || !Number.isInteger(time.hours) || time.hours < 0 || time.hours > 23
      || !Number.isInteger(time.minutes) || time.minutes < 0 || time.minutes > 59) {
      throw new Error(`Invalid time ${JSON.stringify(time)}: hours 0-23 and minutes 0-59 as integers are required`);
    }
  }
  const parsed = typeof time === 'string' ? parseTime(time) : time;
  const allowed = normalizeDays(days);
  if (!parsed || !allowed) {
    return null;
  }
  for (let offset = 0; offset <= 8; offset++) {
    const candidate = new Date(fromDate.getFullYear(), fromDate.getMonth(), fromDate.getDate() + offset, parsed.hours, parsed.minutes);
    if (candidate.getTime() > fromDate.getTime() && allowed.includes(candidate.getDay())) {
      return candidate;
    }
  }
  return null;
}

function createScheduler({ log = createLogger('Scheduler'), maxSleepMs = 3600000, graceMs = 300000 } = {}) {
  const cancels = new Set();

  //Runs fn, its error is logged; resolves when it is done
  async function runJob(name, fn) {
    try {
      await fn();
    } catch (e) {
      log.error({ 'Error': e, 'Message': `Job "${name}" failed`, 'Associated_Function': 'runJob()' });
    }
  }

  function register(cancel) {
    const wrapped = () => {
      cancel();
      cancels.delete(wrapped);
    };
    cancels.add(wrapped);
    return wrapped;
  }

  //A job waits, runs and then waits again, so two runs of a job never overlap
  function atTime({ name, time, days = 'daily', fn }) {
    let lastRun = -Infinity;   // the target time that was handled last; a target never runs twice
    //The first occurrence after from that has not run yet
    const plan = (from) => {
      let next = nextOccurrence(from, time, days);
      while (next && next.getTime() <= lastRun) {
        next = nextOccurrence(next, time, days);
      }
      return next;
    };
    let target = null;
    try {
      target = typeof fn === 'function' ? plan(new Date()) : null;
    } catch (e) {
      log.error({ 'Error': e, 'Message': `Job "${name}" is not scheduled: invalid time`, 'Associated_Function': 'atTime()' });
      return () => { };
    }
    if (!target) {
      log.error({ 'Message': `Job "${name}" is not scheduled: invalid time "${time}", days or function`, 'Associated_Function': 'atTime()' });
      return () => { };
    }
    let timer;
    let cancelled = false;
    let expected = 0;   // the time to the target that is expected after the current sleep

    const arm = () => {
      const remaining = target.getTime() - Date.now();
      const sleep = Math.max(1, Math.min(remaining, maxSleepMs));
      expected = Math.max(0, remaining - sleep);
      timer = setTimeout(check, sleep);
    };

    //Re-checks the clock after every sleep, so a changed clock is picked up
    const check = async () => {
      if (cancelled) {
        return;
      }
      const late = Date.now() - target.getTime();
      if (late < 0) {
        //The time to the target grew more than the sleep allows: the clock went back, so the target is planned again
        if (-late > expected + CLOCK_BACK_MS) {
          log.info({ 'Message': `Job "${name}": the clock went back, the next run is planned again` });
          target = plan(new Date());
        }
        arm();
        return;
      }
      lastRun = target.getTime();
      if (late <= graceMs) {
        await runJob(name, fn);
      } else {
        log.info({ 'Message': `Job "${name}" skipped: it is ${Math.round(late / 1000)} s past its time of ${time}` });
      }
      if (!cancelled) {
        target = plan(new Date());
        arm();
      }
    };

    arm();
    return register(() => {
      cancelled = true;
      clearTimeout(timer);
    });
  }

  //The next run starts ms after the previous one has finished
  function every({ name, ms, fn }) {
    if (!(Number.isFinite(ms) && ms > 0) || typeof fn !== 'function') {
      log.error({ 'Message': `Job "${name}" is not scheduled: invalid interval "${ms}" or function`, 'Associated_Function': 'every()' });
      return () => { };
    }
    let timer;
    let cancelled = false;

    let left = ms;   // what is still to wait before the next run

    //Sleeps in chunks of maxSleepMs, so a long interval never reaches setTimeout above its limit
    const arm = () => {
      const sleep = Math.min(left, maxSleepMs);
      timer = setTimeout(async () => {
        if (cancelled) {
          return;
        }
        left -= sleep;
        if (left > 0) {
          arm();
          return;
        }
        await runJob(name, fn);
        if (!cancelled) {
          left = ms;
          arm();
        }
      }, sleep);
    };

    arm();
    return register(() => {
      cancelled = true;
      clearTimeout(timer);
    });
  }

  function stop() {
    for (const cancel of [...cancels]) {
      cancel();
    }
  }

  return { atTime, every, stop };
}

//HTTP requests of a macro through xapi.Command.HttpClient: one request at a time, retries with backoff, log output without secrets,
//a check of the HttpClient configuration and an outbox that keeps requests across restarts

const METHODS = ['Get', 'Post', 'Put', 'Patch', 'Delete'];
const SHOWN_HEADERS = ['content-type', 'accept'];
const CONFIG_TIMEOUT_MS = 15000;
//The device gives up this long before our own deadline (withTimeout), so a late answer does not block the next request
const DEVICE_TIMEOUT_MIN_S = 1;
const DEVICE_TIMEOUT_MAX_S = 30;
const TIMEOUT_MARGIN_MS = 5000;
const URL_REGEX = /[a-z][a-z0-9+.-]*:\/\/[^\s"'<>]*/gi;
const SCHEME_TOKEN_REGEX = /\b(Bearer|Basic|Token|Digest)\s+[^\s"',]+/gi;
const SECRET_HEADER_TEXT_REGEX = /\b(authorization|x-[\w-]*(?:key|token|secret|signature))\s*[:=]\s*\S+/gi;

//Only scheme://host is kept, always followed by /… (a path can be a secret, e.g. a Slack hook). Userinfo, path, query and
//fragment are dropped completely. Unparseable input becomes '***'
function redactUrl(url) {
  const match = /^([a-z][a-z0-9+.-]*):\/\/([^/?#\s]*)/i.exec(String(url).trim());
  if (!match) {
    return '***';
  }
  const host = match[2].slice(match[2].lastIndexOf('@') + 1);
  return host ? `${match[1]}://${host}/…` : '***';
}

//Only the values of Content-Type and Accept are shown, every other value is hidden
function redactHeaders(headers) {
  const result = {};
  for (const [name, value] of Object.entries(headers || {})) {
    result[name] = SHOWN_HEADERS.includes(name.toLowerCase()) ? value : '***';
  }
  return result;
}

//An error text can contain URLs or a header value
function redactText(text) {
  return String(text)
    .replace(URL_REGEX, (found) => {
      const tail = /[.,;:!?)\]]*$/.exec(found)[0];
      return redactUrl(found.slice(0, found.length - tail.length)) + tail;
    })
    .replace(SCHEME_TOKEN_REGEX, '$1 ***')
    .replace(SECRET_HEADER_TEXT_REGEX, '$1: ***');
}

//A result worth another try: no answer of the server (status 0), 429 and 5xx. Other 4xx will not change by repeating
function isRetryable(result) {
  return Boolean(result) && !result.ok && (!result.status || result.status === 429 || result.status >= 500);
}

function normalizeMethod(method) {
  const text = String(method);
  const name = text.charAt(0).toUpperCase() + text.slice(1).toLowerCase();
  return METHODS.includes(name) ? name : undefined;
}

//maxPending: requests waiting or running; more are refused at once with 'queue full'
function createHttp({ log = createLogger('Http'), timeoutMs = 20000, retries = 2, backoffMs = [2000, 10000], maxPending = 20 } = {}) {
  //The device allows one HTTP connection at a time
  let tail = Promise.resolve();
  let pending = 0;

  async function attemptOnce(method, url, headers, body, allowInsecure) {
    const params = {
      Url: url,
      Header: Object.entries(headers).map(([name, value]) => `${name}: ${value}`),
      AllowInsecureHTTPS: allowInsecure ? 'True' : 'False',
      //ASSUMPTION, to verify on a device: HttpClient takes a Timeout parameter in seconds (1..30)
      Timeout: Math.min(DEVICE_TIMEOUT_MAX_S, Math.max(DEVICE_TIMEOUT_MIN_S, Math.ceil(timeoutMs / 1000))),
      ResultBody: 'PlainText'
    };
    const send = method === 'Get' || method === 'Delete'
      ? () => xapi.Command.HttpClient[method](params)
      : () => xapi.Command.HttpClient[method](params, typeof body === 'string' || body === undefined ? body : JSON.stringify(body));
    try {
      const answer = await withTimeout(send(), timeoutMs + TIMEOUT_MARGIN_MS, `HttpClient ${method}`);
      const status = Number(answer && answer.StatusCode) || 200;
      if (status >= 400) {
        return { ok: false, status, error: `HTTP ${status}` };
      }
      return { ok: true, status, body: answer && answer.Body };
    } catch (e) {
      const status = Number(e && e.data && e.data.StatusCode) || 0;
      return { ok: false, status, error: redactText(String((e && e.message) || e)) };
    }
  }

  async function run({ method = 'Post', url, headers = {}, body, allowInsecure = false, retries: retriesOverride }) {
    const name = normalizeMethod(method);
    if (!name) {
      return { ok: false, status: 0, error: `Unsupported method "${method}"` };
    }
    if (typeof url !== 'string' || !url) {
      return { ok: false, status: 0, error: 'No URL' };
    }
    const shownUrl = redactUrl(url);
    //A request can ask for fewer retries (a background retry makes a single attempt); the default is the one of createHttp
    const maxRetries = Number.isInteger(retriesOverride) && retriesOverride >= 0 ? retriesOverride : retries;
    let result;
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      if (attempt > 0) {
        const delay = backoffMs[Math.min(attempt - 1, backoffMs.length - 1)];
        log.info({ 'Message': `Retry ${attempt}/${maxRetries} of ${name} ${shownUrl} in ${delay} ms`, 'Headers': redactHeaders(headers), 'Associated_Function': 'request()' });
        await sleep(delay);
      }
      result = await attemptOnce(name, url, headers, body, allowInsecure);
      if (result.ok || !isRetryable(result)) {
        break;
      }
      log.warn({ 'Message': `${name} ${shownUrl} failed (status ${result.status}): ${result.error}`, 'Associated_Function': 'request()' });
    }
    if (result.ok) {
      log.debug({ 'Message': `${name} ${shownUrl} answered ${result.status}`, 'Associated_Function': 'request()' });
    } else {
      log.warn({ 'Message': `${name} ${shownUrl} gave up (status ${result.status}): ${result.error}`, 'Associated_Function': 'request()' });
    }
    return result;
  }

  //Never rejects; requests wait for the ones before them. Only https URLs are sent, unless allowHttp is true
  function request(options) {
    const settings = options || {};
    if (typeof settings.url === 'string' && settings.url && !/^https:\/\//i.test(settings.url)) {
      if (settings.allowHttp !== true) {
        return Promise.resolve({ ok: false, status: 0, error: 'https required' });
      }
      log.warn({ 'Message': `Request to ${redactUrl(settings.url)} is sent without https (allowHttp)`, 'Associated_Function': 'request()' });
    }
    if (pending >= maxPending) {
      log.warn({ 'Message': `${pending} requests are waiting, the request is refused (queue full)`, 'Associated_Function': 'request()' });
      return Promise.resolve({ ok: false, status: 0, error: 'queue full' });
    }
    pending++;
    const result = tail.then(() => run(settings)).catch(e => ({ ok: false, status: 0, error: redactText(String((e && e.message) || e)) }))
      .then((answer) => {
        pending--;
        return answer;
      });
    tail = result;
    return result;
  }

  async function readConfig(path) {
    try {
      return String(await withTimeout(configNode(path).get(), CONFIG_TIMEOUT_MS, `Reading "${path}"`));
    } catch (e) {
      log.warn({ 'Error': e, 'Message': `Reading "${path}" failed`, 'Associated_Function': 'checkSetup()' });
      return undefined;
    }
  }

  //The HttpClient configuration a request to url needs. allowInsecure: the requests are sent with AllowInsecureHTTPS.
  //It never suggests to allow http or untrusted certificates: the fix is an https URL with a certificate the device trusts
  async function checkSetup(url, { allowInsecure = false } = {}) {
    const problems = [];
    const report = (message) => {
      problems.push(message);
      log.warn({ 'Message': message, 'Associated_Function': 'checkSetup()' });
    };
    const mode = await readConfig('HttpClient Mode');
    if (mode !== undefined && mode.toLowerCase() !== 'on') {
      report(`HttpClient Mode is "${mode}", so no HTTP request is sent. Fix: xConfiguration HttpClient Mode: On`);
    }
    if (/^http:\/\//i.test(String(url))) {
      const allowHttp = await readConfig('HttpClient AllowHTTP');
      if (allowHttp !== undefined && allowHttp.toLowerCase() !== 'true') {
        report(`HttpClient AllowHTTP is "${allowHttp}", and ${redactUrl(url)} is not https. Fix: use an https URL`);
      }
    }
    if (allowInsecure) {
      const insecure = await readConfig('HttpClient AllowInsecureHTTPS');
      if (insecure !== undefined && insecure.toLowerCase() !== 'true') {
        report(`HttpClient AllowInsecureHTTPS is "${insecure}", so certificates that are not trusted are refused. Fix: use a certificate the device trusts (https)`);
      }
    }
    return { ok: problems.length === 0, problems };
  }

  return { request, checkSetup };
}

//Requests that survive a restart: kept in the macro's storage (createStorage) until they were delivered
//resolve(item) turns a stored item into the request to send, or null to drop it. The storage logs what it writes
//(unless it was created with logValues: false), so items should not contain secrets: a caller stores a reference and
//resolve adds the URL and credentials (see notify.js).
//max: number of items, maxBytes: length of the items as JSON; when either is exceeded the oldest items are dropped
//retryMs: ms until the next try after a failed flush, or a function (failedCycles) => ms (failedCycles counts the flushes that failed
//one after another, 1 for the first), so the pause can grow
//ttlMs: an item older than this is dropped (one warning with the count); undefined = items never expire
//Every item gets an id and the time it was queued (at); onResult({ item, outcome }) is called when an item left the outbox for good,
//with outcome 'sent', 'refused' (the server refused it, or it is no longer valid) or 'expired'
function createOutbox({ http, storage, key = 'outbox', max = 20, maxBytes = 64000, retryMs = 300000, ttlMs, onResult, resolve = (item) => item, log = createLogger('Outbox') }) {
  let items = [];
  let loaded = false;
  let timer;
  let timerDue;
  let failedCycles = 0;
  let sequence = 0;
  //The ids of the items that were sent while the stored list could not be read: they are not taken from the list when it is read
  const sentUnloaded = new Set();
  //Operations on the list (load, add, remove, store) run one at a time. Sending is not part of this chain,
  //so storing a request never waits for a running flush
  let ops = Promise.resolve();
  //The running flush, and whether something was added while it ran
  let flushing;
  let dirty = false;

  function enqueueOp(task) {
    const result = ops.then(task);
    ops = result.catch(() => { });
    return result;
  }

  //The stored list is read once; without it nothing is written, so a storage that cannot be read is not overwritten
  async function load() {
    if (loaded) {
      return;
    }
    try {
      const stored = await storage.read(key);
      const left = (Array.isArray(stored) ? stored : []).filter((item) => !(item && sentUnloaded.has(item.id)));
      const changed = Array.isArray(stored) && left.length !== stored.length;
      items = left.concat(items);
      loaded = true;
      sentUnloaded.clear();
      if (changed) {
        await persist();
      }
    } catch (e) {
      if (e && e.code === 'NOT_FOUND') {
        loaded = true;
      } else {
        log.warn({ 'Error': e, 'Message': 'The stored requests could not be read', 'Associated_Function': 'load()' });
      }
    }
  }

  async function persist() {
    if (!loaded) {
      return;
    }
    try {
      await storage.write(key, items);
    } catch (e) {
      log.warn({ 'Error': e, 'Message': 'The requests could not be stored; they are kept in memory only', 'Associated_Function': 'persist()' });
    }
  }

  function describe(dropped) {
    return dropped && dropped.url ? ` to ${redactUrl(dropped.url)}` : '';
  }

  //Drops the oldest items until the count and the size fit
  function enforceLimits() {
    while (items.length > max) {
      const dropped = items.shift();
      log.warn({ 'Message': `The outbox is full (${max}), the oldest request${describe(dropped)} is dropped`, 'Associated_Function': 'enqueue()' });
      report(dropped, 'dropped');
    }
    while (items.length > 0 && JSON.stringify(items).length > maxBytes) {
      const dropped = items.shift();
      log.warn({ 'Message': `The outbox exceeds ${maxBytes} characters, the oldest request${describe(dropped)} is dropped`, 'Associated_Function': 'enqueue()' });
      report(dropped, 'dropped');
    }
  }

  //Removes the item that was just sent; it may have been dropped by the limits meanwhile
  function removeSent(sent, outcome) {
    return enqueueOp(async () => {
      const index = items.indexOf(sent);
      if (index >= 0) {
        items.splice(index, 1);
      }
      if (!loaded && sent.id !== undefined) {
        sentUnloaded.add(sent.id);
      }
      await persist();
    }).then(() => report(sent, outcome));
  }

  function report(item, outcome) {
    if (typeof onResult === 'function') {
      try {
        onResult({ item, outcome });
      } catch (e) {
        log.error({ 'Error': e, 'Message': 'The result of a stored request could not be handled', 'Associated_Function': 'report()' });
      }
    }
  }

  //Drops the items that are older than ttlMs; only a count is logged
  function expire() {
    return enqueueOp(async () => {
      const now = Date.now();
      const gone = items.filter((item) => Number.isFinite(item.at) && now - item.at > ttlMs);
      if (gone.length === 0) {
        return;
      }
      items = items.filter((item) => !gone.includes(item));
      log.warn({ 'Message': `${gone.length} stored request(s) expired and were dropped`, 'Associated_Function': 'expire()' });
      await persist();
      gone.forEach((item) => report(item, 'expired'));
    });
  }

  function scheduleRetry() {
    if (timer !== undefined) {
      return;
    }
    failedCycles++;
    const delay = typeof retryMs === 'function' ? retryMs(failedCycles) : retryMs;
    timerDue = Date.now() + delay;
    timer = setTimeout(() => {
      timer = undefined;
      timerDue = undefined;
      flush();
    }, delay);
  }

  async function flushItems() {
    await enqueueOp(load);
    await expire();
    while (items.length > 0) {
      const head = items[0];
      let request;
      try {
        request = resolve(head);
      } catch (e) {
        log.error({ 'Error': e, 'Message': 'A stored request could not be prepared', 'Associated_Function': 'flush()' });
      }
      if (!request) {
        log.warn({ 'Message': 'A stored request is no longer valid and is dropped', 'Associated_Function': 'flush()' });
        await removeSent(head, 'refused');
        continue;
      }
      const result = await http.request(request);
      if (!result.ok && isRetryable(result)) {
        scheduleRetry();
        log.warn({ 'Message': `${items.length} request(s) stay in the outbox, next try in ${Math.max(0, (timerDue || Date.now()) - Date.now())} ms`, 'Associated_Function': 'flush()' });
        return;
      }
      failedCycles = 0;
      if (!result.ok) {
        log.error({ 'Message': `Request to ${redactUrl(request.url)} dropped: status ${result.status}, ${result.error}`, 'Associated_Function': 'flush()' });
      }
      await removeSent(head, result.ok ? 'sent' : 'refused');
    }
  }

  async function runFlush() {
    try {
      do {
        dirty = false;
        await flushItems();
      } while (dirty && timer === undefined);
    } catch (e) {
      log.error({ 'Error': e, 'Message': 'Flushing the outbox failed', 'Associated_Function': 'flush()' });
      if (items.length > 0) {
        scheduleRetry();
      }
    } finally {
      flushing = undefined;
    }
  }

  //Sends the stored requests in order; stops at the first one that has to be retried. At most one flush runs:
  //a call during a flush makes it look again for new items when it is done
  function flush() {
    if (flushing) {
      dirty = true;
      return flushing;
    }
    flushing = runFlush();
    return flushing;
  }

  //Sends now, without waiting for the retry timer (the endpoint may work again), and starts the backoff over. A flush under way
  //finishes first, so a retry that it plans is replaced too
  function retryNow() {
    if (flushing) {
      return flushing.then(retryNow);
    }
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
      timerDue = undefined;
    }
    failedCycles = 0;
    return flush();
  }

  //Resolves true once the request is stored (or at least kept in memory), false when it could not be queued.
  //It is sent in the background, and not at all before the retry timer fires while the endpoint is down
  async function enqueue(given) {
    let queued = false;
    sequence++;
    const request = { ...given, id: given.id === undefined ? `${Date.now().toString(36)}${sequence}` : given.id, at: Date.now() };
    try {
      await enqueueOp(async () => {
        await load();
        items.push(request);
        try {
          enforceLimits();
        } catch (e) {
          const index = items.indexOf(request);
          if (index >= 0) {
            items.splice(index, 1);
          }
          throw e;
        }
        queued = items.indexOf(request) >= 0;
        await persist();
      });
    } catch (e) {
      log.error({ 'Error': e, 'Message': 'Queueing the request failed', 'Associated_Function': 'enqueue()' });
      queued = false;
    }
    if (queued && timer === undefined) {
      flush();
    }
    return queued;
  }

  return {
    enqueue,
    flush,
    retryNow,
    size: () => items.length,
    has: (id) => items.some((item) => item.id === id),
    //When the retry timer fires (ms since 1970), undefined while no retry is planned
    nextRetryAt: () => timerDue,
    setResolve: (fn) => { resolve = fn; }
  };
}

//Hash of texts, shared by the panel install and the outbox of notify.js
//FNV-1a, 32 bit, as 8 hex digits: tells whether a text (e.g. the XML of a panel) changed
function hashText(text) {
  const str = String(text);
  let hash = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

//Notifications to webhooks, Webex and Microsoft Teams (Power Automate Workflows), sent through the HTTP queue or the outbox

const READ_TIMEOUT_MS = 15000;
const WEBEX_URL$1 = 'https://webexapis.com/v1/messages';
const JSON_HEADER = { 'Content-Type': 'application/json' };
const MAX_TITLE_LENGTH = 200;
const MAX_TEXT_LENGTH = 2000;
const MAX_FIELD_TITLE_LENGTH = 100;
const MAX_FIELD_VALUE_LENGTH = 300;
const MAX_DEVICE_LENGTH = 300;
//A whole body stays below this; fields are dropped from the end, then the text is shortened, until it fits
const MAX_BODY_LENGTH = 8000;
//Characters that start markdown (emphasis, links, images, mentions like <@all>, tables) in Webex and Teams
const MARKDOWN_REGEX = /[\\`*_~[\]()#|<>!]/g;

//One status value, undefined when it cannot be read or is empty
async function readValue(read) {
  try {
    const value = await withTimeout(read(), READ_TIMEOUT_MS, 'Reading device info');
    return value === undefined || value === null || String(value) === '' ? undefined : String(value);
  } catch {
    return undefined;
  }
}

//Name, product, software, IP address and uptime of this device; what cannot be read is left out
async function collectDeviceInfo() {
  const name = await readValue(() => configNode('SystemUnit Name').get())
    || await readValue(() => xapi.Status.UserInterface.ContactInfo.Name.get());
  const info = {
    name,
    productId: await readValue(() => xapi.Status.SystemUnit.ProductId.get()),
    softwareVersion: await readValue(() => xapi.Status.SystemUnit.Software.Version.get()),
    ip: await readValue(() => xapi.Status.Network[1].IPv4.Address.get()),
    uptime: await readValue(() => xapi.Status.SystemUnit.Uptime.get())
  };
  for (const key of Object.keys(info)) {
    if (info[key] === undefined) {
      delete info[key];
    }
  }
  return info;
}

//Longer text is cut and ends with '…'
function truncate(text, max) {
  const value = String(text);
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

//User text is shown literally: no formatting, links, images or mentions
function escapeMarkdown(text) {
  return String(text).replace(MARKDOWN_REGEX, '\\$&');
}

function deviceSummary(device) {
  return truncate([device.name, device.productId, device.softwareVersion, device.ip].filter(Boolean).join(', '), MAX_DEVICE_LENGTH);
}

//Escaped title/value pairs of the fields, for the markdown of Webex and Teams
function factsOf(fields) {
  return Object.entries(fields).map(([title, value]) => ({ title: escapeMarkdown(title), value: escapeMarkdown(value) }));
}

//The message with the length limits applied (strings only, other values of fields stay as they are)
function limitMessage(message) {
  const fields = {};
  for (const [title, value] of Object.entries(message.fields)) {
    fields[truncate(title, MAX_FIELD_TITLE_LENGTH)] = typeof value === 'string' ? truncate(value, MAX_FIELD_VALUE_LENGTH) : value;
  }
  return {
    title: truncate(message.title, MAX_TITLE_LENGTH),
    text: message.text === undefined || message.text === null ? message.text : truncate(message.text, MAX_TEXT_LENGTH),
    severity: message.severity,
    fields
  };
}

//The body of a target, kept below MAX_BODY_LENGTH
function buildBody(kind, target, message, device) {
  let limited = limitMessage(message);
  let body = kind.body(target, limited, device);
  while (body.length > MAX_BODY_LENGTH) {
    const titles = Object.keys(limited.fields);
    if (titles.length > 0) {
      delete limited.fields[titles[titles.length - 1]];
    } else if (typeof limited.text === 'string' && limited.text.length > 20) {
      limited = { ...limited, text: truncate(limited.text, Math.floor(limited.text.length / 2)) };
    } else {
      break;
    }
    body = kind.body(target, limited, device);
  }
  return body;
}

//The header names are compared without regard to case: a user header "content-type" must not stay next to ours
const isContentType = (name) => String(name).toLowerCase() === 'content-type';
const withoutContentType = (headers) => Object.fromEntries(Object.entries(headers || {}).filter(([name]) => !isContentType(name)));

//Per target type: endpoint(target) -> { url, headers } or a string with the reason the target is not usable,
//body(target, message, device) -> the JSON text. They are separate so the outbox stores only the body (see below)
const TARGETS = {
  webhook: {
    endpoint: (target) => (target.url ? { url: target.url, headers: { ...withoutContentType(target.headers), ...JSON_HEADER } } : 'it has no url'),
    body: (target, message, device) => JSON.stringify({ title: message.title, text: message.text, severity: message.severity, fields: message.fields, device })
  },

  webex: {
    endpoint: (target) => (target.token && (target.roomId || target.toPersonEmail)
      ? { url: WEBEX_URL$1, headers: { 'Authorization': `Bearer ${target.token}`, ...JSON_HEADER } }
      : 'it needs a token and a roomId or toPersonEmail'),
    body: (target, message, device) => {
      const lines = [`**${escapeMarkdown(message.title)}**`];
      if (message.text) {
        lines.push('', escapeMarkdown(message.text));
      }
      const facts = factsOf(message.fields);
      if (facts.length) {
        lines.push('', ...facts.map(fact => `- ${fact.title}: ${fact.value}`));
      }
      lines.push('', `_${escapeMarkdown(message.severity)}${deviceSummary(device) ? ` - ${escapeMarkdown(deviceSummary(device))}` : ''}_`);
      const body = { markdown: lines.join('\n') };
      if (target.roomId) {
        body.roomId = target.roomId;
      } else {
        body.toPersonEmail = target.toPersonEmail;
      }
      return JSON.stringify(body);
    }
  },

  teams: {
    endpoint: (target) => (target.url ? { url: target.url, headers: { ...JSON_HEADER } } : 'it has no url'),
    body: (target, message, device) => {
      const content = [
        { type: 'TextBlock', text: escapeMarkdown(message.title), weight: 'Bolder', size: 'Large', wrap: true },
        { type: 'TextBlock', text: escapeMarkdown(message.text || ''), wrap: true }
      ];
      const facts = factsOf(message.fields);
      if (facts.length) {
        content.push({ type: 'FactSet', facts });
      }
      if (deviceSummary(device)) {
        content.push({ type: 'TextBlock', text: escapeMarkdown(deviceSummary(device)), isSubtle: true, size: 'Small', wrap: true });
      }
      return JSON.stringify({
        type: 'message',
        attachments: [{
          contentType: 'application/vnd.microsoft.card.adaptive',
          content: { type: 'AdaptiveCard', version: '1.4', $schema: 'http://adaptivecards.io/schemas/adaptive-card.json', body: content }
        }]
      });
    }
  }
};

//The host of a URL, '' when there is none
function hostOf$1(url) {
  const match = typeof url === 'string' ? /^[a-z][a-z0-9+.-]*:\/\/(?:[^/?#@]*@)?([^/?#:]*)/i.exec(url) : null;
  return match ? match[1].toLowerCase() : '';
}

//Identifies a configured target by non-secret parts only (no token, no path or query of the URL): a stored request whose
//target was changed or removed in the configuration is dropped instead of being sent to the wrong place.
//A target can have an optional "id"; with it the target can be moved in the list, without it the position counts
function fingerprint(target, index) {
  return hashText(JSON.stringify([target.type, target.id ?? index, hostOf$1(target.url), target.roomId, target.toPersonEmail]));
}

//targets: { type, ...}, each with an optional id (see fingerprint); deviceInfo: async () => object, e.g. collectDeviceInfo;
//outbox (optional): createOutbox, requests are then delivered later and retried. The outbox (and so the storage, which logs what it writes) only gets { notifyTarget, check, body }: the URL
//and the credentials (Webex token, webhook headers, the signature in a Teams URL) are added from the configuration when sending
function createNotifier({ http, outbox, targets = [], deviceInfo, log = createLogger('Notify') }) {
  const reported = new Set();
  const list = targets || [];

  function reportOnce(key, message) {
    if (!reported.has(key)) {
      reported.add(key);
      log.error({ 'Message': message, 'Associated_Function': 'send()' });
    }
  }

  function warnOnce(key, message) {
    if (!reported.has(key)) {
      reported.add(key);
      log.warn({ 'Message': message, 'Associated_Function': 'send()' });
    }
  }

  async function readDevice() {
    if (typeof deviceInfo !== 'function') {
      return {};
    }
    try {
      return (await deviceInfo()) || {};
    } catch (e) {
      log.warn({ 'Error': e, 'Message': 'The device info could not be read, it is left out', 'Associated_Function': 'send()' });
      return {};
    }
  }

  //A stored item -> the request, or null when its target is gone or changed
  function resolveStored(item) {
    const target = item && list[item.notifyTarget];
    const kind = target && TARGETS[target.type];
    if (!kind || item.check !== fingerprint(target, item.notifyTarget)) {
      return null;
    }
    const endpoint = kind.endpoint(target);
    return typeof endpoint === 'string' ? null : { method: 'Post', ...endpoint, body: item.body };
  }

  if (outbox && typeof outbox.setResolve === 'function') {
    outbox.setResolve(resolveStored);
  }

  async function deliver(index, target, endpoint, body) {
    if (outbox) {
      return Boolean(await outbox.enqueue({ notifyTarget: index, check: fingerprint(target, index), body }));
    }
    return (await http.request({ method: 'Post', ...endpoint, body })).ok;
  }

  //Resolves how many targets got the message (queued in the outbox counts) and how many did not
  async function send({ title, text, severity = 'info', fields = {} }) {
    const counts = { sent: 0, failed: 0 };
    try {
      const device = await readDevice();
      const message = { title: String(title), text, severity, fields: fields || {} };
      for (const [index, target] of list.entries()) {
        const kind = target && TARGETS[target.type];
        if (!kind) {
          reportOnce(`type:${target && target.type}`, `Unknown notification target type "${target && target.type}", skipped`);
          continue;
        }
        const endpoint = kind.endpoint(target);
        if (target.type === 'webhook' && Object.keys(target.headers || {}).some(isContentType)) {
          warnOnce(`header:${index}`, `The webhook target ${index + 1} has a Content-Type header, it is dropped: the content type is always application/json`);
        }
        if (typeof endpoint === 'string') {
          reportOnce(`target:${index}`, `The ${target.type} target ${index + 1} is skipped: ${endpoint}`);
          counts.failed++;
          continue;
        }
        try {
          counts[await deliver(index, target, endpoint, buildBody(kind, target, message, device)) ? 'sent' : 'failed']++;
        } catch (e) {
          log.error({ 'Error': e, 'Message': `Sending to the ${target.type} target ${index + 1} failed`, 'Associated_Function': 'send()' });
          counts.failed++;
        }
      }
    } catch (e) {
      log.error({ 'Error': e, 'Message': 'Sending the notification failed', 'Associated_Function': 'send()' });
    }
    return counts;
  }

  return { send };
}

//Registering listeners so that an unknown path or a failing handler never stops the macro

//root: xapi.Status or xapi.Event, path: ['Standby', 'State']
function listen(root, path, handler, log) {
  try {
    path.reduce((node, part) => node[part], root).on(handler);
  } catch (e) {
    log.warn({ 'Error': e, 'Message': `Cannot watch ${path.join(' ')}`, 'Associated_Function': 'listen()' });
  }
}

//Messages to notification targets (generic webhook, Webex, Teams) through the notifier and the outbox, for macros that report
//on their own: a message that cannot be delivered now stays in the outbox and is sent again later, with a quiet log during an outage

const TARGET_TYPES = ['webhook', 'webex', 'teams'];
const WEBEX_URL = 'https://webexapis.com/v1/messages';
//A target that is still the placeholder of the default configuration (an empty url or token) is not warned about
const EMPTY = 'empty';
//The outbox tries again after 5, then 15, then every 60 minutes
const BACKOFF_MS = [300000, 900000, 3600000];
const HOUR_MS = 3600000;

const isText = (value) => typeof value === 'string' && value.trim() !== '';
const backoff = (cycles) => BACKOFF_MS[Math.min(Math.max(cycles, 1), BACKOFF_MS.length) - 1];
const hostOf = (url) => redactUrl(url).replace(/\/…$/, '');
const pad = (n) => (n < 10 ? '0' : '') + n;

//Why a target cannot be used, EMPTY for a placeholder, or undefined when it is fine. The text never contains a value of the target
function targetProblem(target, allowHttp) {
  if (!isPlainObject(target)) {
    return 'must be an object';
  }
  if (!TARGET_TYPES.includes(target.type)) {
    return `needs a type of ${TARGET_TYPES.join(', ')}`;
  }
  if (target.id !== undefined && typeof target.id !== 'string' && typeof target.id !== 'number') {
    return 'has an id that is neither text nor a number';
  }
  if (target.type === 'webex') {
    if (target.token === undefined || target.token === '') {
      return EMPTY;
    }
    return isText(target.token) && (isText(target.roomId) || isText(target.toPersonEmail)) ? undefined : 'needs a token and a roomId or toPersonEmail';
  }
  if (target.url === undefined || target.url === '') {
    return EMPTY;
  }
  if (!isText(target.url)) {
    return 'needs a url (text)';
  }
  if (!/^https:\/\//i.test(target.url) && !(allowHttp === true && /^http:\/\//i.test(target.url))) {
    return /^http:\/\//i.test(target.url) ? 'uses http, but allowHttp is false' : 'needs a url that starts with https://';
  }
  if (target.type === 'webhook' && target.headers !== undefined
    && !(isPlainObject(target.headers) && Object.keys(target.headers).every((name) => typeof target.headers[name] === 'string'))) {
    return 'needs headers that are an object with text values';
  }
  return undefined;
}

//Keeps the usable targets in config.targets (config: the config object of the macro with targets and allowHttp).
//The others are warned about (without their values) and left out
function checkTargets(config, log) {
  const warn = (message) => log.warn({ 'Message': message, 'Associated_Function': 'checkTargets()' });
  if (typeof config.allowHttp !== 'boolean') {
    warn('allowHttp must be true or false, false is used');
    config.allowHttp = false;
  }
  if (!Array.isArray(config.targets)) {
    warn('targets must be a list, no target is used');
    config.targets = [];
    return;
  }
  const usable = [];
  config.targets.forEach((target, index) => {
    const problem = targetProblem(target, config.allowHttp);
    if (problem === undefined) {
      usable.push(target);
    } else if (problem !== EMPTY) {
      warn(`targets[${index}] ${problem}, it is ignored`);
    }
  });
  config.targets = usable;
}

//The URL that checkSetup looks at: an http one if there is one (it needs more settings), else the first
function setupUrl(targets) {
  const urls = targets.map((target) => (target.type === 'webex' ? WEBEX_URL : target.url));
  return urls.find((url) => /^http:\/\//i.test(url)) || urls[0];
}

//The same logger, but the lines for which isChatter(entry) is true go to debug
function demote(log, isChatter) {
  const wrapped = {};
  for (const level of ['debug', 'info', 'warn', 'error']) {
    wrapped[level] = (entry) => {
      const quiet = (level === 'info' || level === 'warn') && isChatter(entry);
      log[quiet ? 'debug' : level](entry);
    };
  }
  return wrapped;
}

//config: { targets, allowHttp } of the macro, already checked with checkTargets; storage: createStorage (it holds the outbox under
//outboxKey; create it with logValues: false, a waiting message is stored); ttlMs: a waiting message older than this is dropped.
//send(message, deviceInfo, { maxWaitMs }) resolves the outcome of this message: 'sent' (delivered), 'queued' (kept in the outbox, it is sent
//as soon as the connection works; also when delivering takes longer than maxWaitMs), 'failed', or 'none' (no target is configured);
//it never rejects. message: { title, text, severity, fields }
//The log: while the endpoint is down it shows one warning at the first failure, one per hour ("N waiting since HH:MM") and one line
//when delivery works again; the lines of http and the outbox about single tries go to debug
function createDelivery({ config, storage, log, outboxKey = 'outbox', ttlMs, retryMs = backoff }) {
  const targets = config.targets;
  let failing = false;
  let failedAt = 0;
  let lastHourly = 0;
  //No new attempt before this time after a message had to be queued; the outbox tries again by itself
  let holdUntil = 0;
  let device = {};
  let chain = Promise.resolve();
  let sequence = 0;
  //The ids of the outbox items of the message being sent, and how the items of messages in progress ended
  let mine = [];
  const watching = new Set();
  const outcomes = new Map();

  const http = createHttp({ log: demote(log, () => true) });
  //The hint about the HttpClient setup is not chatter
  const setup = createHttp({ log });

  function note(result, request) {
    const now = Date.now();
    if (result.ok) {
      holdUntil = 0;
      if (failing) {
        failing = false;
        log.info({ 'Message': `Delivery to ${hostOf(request.url)} works again: ${Math.max(1, outbox.size())} waiting message(s) delivered after ${Math.max(1, Math.round((now - failedAt) / 60000))} min`, 'Associated_Function': 'delivery()' });
      }
    } else if (isRetryable(result)) {
      if (!failing) {
        failing = true;
        failedAt = now;
        lastHourly = now;
        log.warn({ 'Message': `Delivery to ${hostOf(request.url)} failed (${result.error}): ${outbox.size()} message(s) waiting, next retry in ${Math.round(retryMs(1) / 60000)} min`, 'Associated_Function': 'delivery()' });
      } else if (now - lastHourly >= HOUR_MS) {
        lastHourly = now;
        const since = new Date(failedAt);
        log.warn({ 'Message': `${outbox.size()} message(s) waiting since ${pad(since.getHours())}:${pad(since.getMinutes())}`, 'Associated_Function': 'delivery()' });
      }
    }
  }

  //The same http, with the allowHttp setting; while the endpoint is down a try is a single attempt
  const sender = {
    request: async (request) => {
      const result = await http.request({ ...request, allowHttp: config.allowHttp === true, retries: failing ? 0 : undefined });
      note(result, request);
      return result;
    }
  };
  const outbox = createOutbox({
    http: sender,
    storage,
    key: outboxKey,
    retryMs,
    ttlMs,
    onResult: ({ item, outcome }) => {
      if (watching.has(item.id)) {
        outcomes.set(item.id, outcome);
      }
    },
    log: demote(log, (entry) => /stay in the outbox/.test(String(entry && entry.Message)))
  });
  //The notifier queues with an id of its own for every item, so the outcome of this message can be told from the others
  const tracked = {
    setResolve: (fn) => outbox.setResolve(fn),
    enqueue: async (item) => {
      sequence++;
      const id = `m${Date.now().toString(36)}-${sequence}`;
      watching.add(id);
      mine.push(id);
      return outbox.enqueue({ ...item, id });
    }
  };
  const notifier = createNotifier({ http: sender, outbox: tracked, targets, deviceInfo: async () => device, log });

  //Flushes the outbox, but does not wait longer than maxWaitMs (the delivery goes on in the background)
  async function flushFor(maxWaitMs) {
    if (!(maxWaitMs > 0)) {
      await outbox.flush();
      return;
    }
    let timer;
    const late = new Promise((resolve) => { timer = setTimeout(resolve, maxWaitMs); });
    await Promise.race([outbox.flush(), late]);
    clearTimeout(timer);
  }

  async function deliver(message, deviceInfo, maxWaitMs) {
    if (targets.length === 0) {
      return 'none';
    }
    device = deviceInfo || await collectDeviceInfo();
    mine = [];
    const counts = await notifier.send(message);
    const ids = mine;
    mine = [];
    try {
      if (counts.sent === 0 || ids.length === 0) {
        return 'failed';
      }
      if (Date.now() >= holdUntil) {
        await flushFor(maxWaitMs);
      }
      const states = ids.map((id) => (outbox.has(id) ? 'queued' : (outcomes.get(id) === 'sent' ? 'sent' : 'failed')));
      if (states.includes('queued')) {
        holdUntil = outbox.nextRetryAt() || Date.now() + retryMs(1);
        return 'queued';
      }
      return states.includes('sent') ? 'sent' : 'failed';
    } finally {
      for (const id of ids) {
        watching.delete(id);
        outcomes.delete(id);
      }
    }
  }

  //One message at a time, so the device info of one message never ends up in another
  function send(message, deviceInfo, { maxWaitMs } = {}) {
    const run = chain.then(() => deliver(message, deviceInfo, maxWaitMs));
    chain = run.catch(() => { });
    return run.catch((e) => {
      log.error({ 'Error': e, 'Message': 'Sending the message failed', 'Associated_Function': 'send()' });
      return 'failed';
    });
  }

  //Logs a hint once when the HttpClient configuration does not allow requests, and sends what a restart left in the outbox
  async function start() {
    if (targets.length === 0) {
      return;
    }
    try {
      await setup.checkSetup(setupUrl(targets));
    } catch (e) {
      log.warn({ 'Error': e, 'Message': 'The HttpClient setup could not be checked', 'Associated_Function': 'start()' });
    }
    //ASSUMPTION, to verify on a device: a change of Configuration HttpClient Mode fires the config listener with the new value
    listen(xapi.Config, ['HttpClient', 'Mode'], (value) => {
      if (String(value).toLowerCase() === 'on') {
        holdUntil = 0;
        log.info({ 'Message': `HttpClient Mode is On: ${outbox.size()} waiting message(s) are sent now`, 'Associated_Function': 'start()' });
        outbox.retryNow();
      }
    }, log);
    outbox.flush();
  }

  return { send, start, configured: targets.length > 0, waiting: () => outbox.size() };
}

const configWarn = (log, context = 'checkConfig()') => (message) => log.warn({ 'Message': message, 'Associated_Function': context });

const isWhole = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;

//A rule is [test, text] for "must be <text>"
const flagRule = [(value) => typeof value === 'boolean', 'true or false'];
const wholeRule = (min, max) => [(value) => isWhole(value, min, max), `a whole number from ${min} to ${max}`];

//Checks the values of config[name] against its table { key: { fallback, rule } }; unknown keys are warned about and left alone
function checkGroup(config, name, table, { warn, macro }) {
  if (!isPlainObject(config[name])) {
    warn(`${name} must be an object, the defaults are used`);
    config[name] = {};
  }
  const group = config[name];
  for (const key of Object.keys(group)) {
    if (!hasOwn(table, key)) {
      warn(`${name}.${key} is not an option of ${macro}, it is ignored`);
    }
  }
  for (const key of Object.keys(table)) {
    const { fallback, rule } = table[key];
    if (!rule[0](group[key])) {
      if (group[key] !== undefined) {
        warn(`${name}.${key} must be ${rule[1]}, ${JSON.stringify(fallback)} is used`);
      }
      group[key] = Array.isArray(fallback) ? [...fallback] : isPlainObject(fallback) ? { ...fallback } : fallback;
    }
  }
}

function warnUnknownKeys(config, keys, warn, macro) {
  for (const key of Object.keys(config)) {
    if (!keys.includes(key)) {
      warn(`${key} is not an option of ${macro}, it is ignored`);
    }
  }
}

function checkLanguageAndTexts(config, warn) {
  if (!['auto', 'en', 'de'].includes(config.language)) {
    warn(`language "${config.language}" is not valid, 'auto' is used`);
    config.language = 'auto';
  }
  if (!isPlainObject(config.texts)) {
    warn('texts must be an object, the default texts are used');
    config.texts = { en: {}, de: {} };
  }
}

//A wrong value in the configuration falls back to the default with a warning instead of breaking the macro

const KEYS = [
  'targets', 'allowHttp', 'diagnostics', 'peripherals', 'inputs', 'registration', 'reboot', 'storage', 'heartbeat', 'roomFigures',
  'cooldownMinutes', 'startupGraceSeconds', 'language', 'texts'
];

const flag = flagRule;
const grace = wholeRule(0, MAX_GRACE_SECONDS);
const textList = (max) => [
  (value) => Array.isArray(value) && value.length <= max && value.every((entry) => typeof entry === 'string' && entry.trim() !== ''),
  `a list of at most ${max} texts`
];

//reboot.quietWindow: { from: '', to: '' } (off) or two different times
function quietWindowOk(value) {
  if (!isPlainObject(value)) {
    return false;
  }
  return (value.from === '' && value.to === '') || (parseTime(value.from) !== null && parseTime(value.to) !== null && value.from !== value.to);
}

const GROUPS = {
  diagnostics: {
    enabled: { fallback: true, rule: flag },
    minLevel: { fallback: 'Warning', rule: [(value) => LEVELS.includes(value), LEVELS.map((level) => `'${level}'`).join(', ')] },
    notifyResolved: { fallback: true, rule: flag }
  },
  peripherals: {
    enabled: { fallback: true, rule: flag },
    types: { fallback: ['TouchPanel', 'Navigator'], rule: textList(PERIPHERAL_TYPES_MAX) },
    graceSeconds: { fallback: 60, rule: grace },
    ignoreIds: { fallback: [], rule: textList(50) }
  },
  inputs: {
    enabled: { fallback: true, rule: flag },
    graceSeconds: { fallback: 120, rule: grace },
    list: { fallback: [], rule: [Array.isArray, 'a list'] }
  },
  registration: {
    enabled: { fallback: true, rule: flag },
    sip: { fallback: true, rule: flag },
    webex: { fallback: true, rule: flag },
    graceSeconds: { fallback: 300, rule: grace }
  },
  reboot: {
    enabled: { fallback: true, rule: flag },
    notifyMacroRestart: { fallback: false, rule: flag },
    quietWindow: {
      fallback: { from: '', to: '' },
      rule: [quietWindowOk, "an object { from, to } with two different times like '02:00', or both ''"]
    }
  },
  storage: {
    enabled: { fallback: true, rule: flag },
    limitKb: { fallback: 2048, rule: wholeRule(1, 1048576) },
    warnPercent: { fallback: 80, rule: wholeRule(1, 100) }
  },
  heartbeat: {
    at: { fallback: '', rule: [(value) => value === '' || parseTime(value) !== null, "'' (off) or a time like '08:00'"] },
    versions: { fallback: true, rule: flag }
  },
  roomFigures: {
    enabled: { fallback: true, rule: flag }
  }
};

function checkConfig(log) {
  const warn = configWarn(log);

  //inputs.list: { connector, name, expect, graceSeconds } -> all four set; an entry that is not valid is left out
  function checkInputs() {
    const list = [];
    config.inputs.list.forEach((item, index) => {
      const where = `inputs.list[${index}]`;
      if (!isPlainObject(item) || !isWhole(item.connector, 1, 99)) {
        warn(`${where} needs a connector (a whole number from 1 to 99), it is ignored`);
      } else if (item.name !== undefined && (typeof item.name !== 'string' || item.name.trim() === '')) {
        warn(`${where}.name must be a text, it is ignored`);
      } else if (item.expect !== undefined && !['Connected', 'Disconnected'].includes(item.expect)) {
        warn(`${where}.expect must be 'Connected' or 'Disconnected', it is ignored`);
      } else if (item.graceSeconds !== undefined && !grace[0](item.graceSeconds)) {
        warn(`${where}.graceSeconds must be ${grace[1]}, it is ignored`);
      } else if (list.some((entry) => entry.connector === item.connector)) {
        warn(`${where} repeats connector ${item.connector}, it is ignored`);
      } else {
        list.push({
          connector: item.connector,
          name: item.name === undefined ? `Input ${item.connector}` : item.name.trim(),
          expect: item.expect === undefined ? 'Connected' : item.expect,
          graceSeconds: item.graceSeconds === undefined ? config.inputs.graceSeconds : item.graceSeconds
        });
      }
    });
    if (list.length > MAX_INPUTS) {
      warn(`inputs.list may have at most ${MAX_INPUTS} entries, the first ${MAX_INPUTS} are used`);
    }
    config.inputs.list = list.slice(0, MAX_INPUTS);
  }

  warnUnknownKeys(config, KEYS, warn, 'Health_Monitor');
  checkTargets(config, log);
  for (const name of Object.keys(GROUPS)) {
    checkGroup(config, name, GROUPS[name], { warn, macro: 'Health_Monitor' });
  }
  checkInputs();
  for (const [key, fallback, max] of [['cooldownMinutes', 60, MAX_COOLDOWN_MINUTES], ['startupGraceSeconds', 180, MAX_STARTUP_SECONDS]]) {
    if (!isWhole(config[key], 0, max)) {
      warn(`${key} must be a whole number from 0 to ${max}, ${fallback} is used`);
      config[key] = fallback;
    }
  }
  checkLanguageAndTexts(config, warn);
}

//The open issues of the checks and the alerts about them. An issue is alerted once, when it has been open for its grace time
//and the startup grace is over; the same key is not alerted again within the cooldown. The open issues are kept in the storage,
//so a restart of the macro neither alerts them again nor forgets them

const MAX_OPEN = 50;
const MAX_LAST_ALERTS = 200;
const MAX_HELD = 20;

//A stored issue that has the shape this module wrote, or undefined
function readIssue(value) {
  const ok = isPlainObject(value) && typeof value.kind === 'string' && typeof value.code === 'string' && isPlainObject(value.vars)
    && typeof value.severity === 'string' && Number.isFinite(value.since) && Number.isFinite(value.graceMs)
    && typeof value.alerted === 'boolean' && typeof value.alertEnd === 'boolean';
  return ok ? value : undefined;
}

//A held alert that has the shape this module wrote, or undefined
function readHeld(value) {
  const ok = isPlainObject(value) && typeof value.key === 'string' && typeof value.kind === 'string' && typeof value.code === 'string'
    && isPlainObject(value.vars) && typeof value.severity === 'string' && typeof value.resolved === 'boolean';
  return ok ? value : undefined;
}

const rankOf = (issue) => (Number.isFinite(issue.rank) ? issue.rank : (issue.severity === 'error' ? 2 : 1));

//An issue: { kind, code, vars, severity, graceMs, alertEnd, since, alerted }. code selects the texts (texts.js), vars fill them,
//alertEnd says whether the end of the issue is alerted as well
function createIssues({ storage, delivery, i18n, log }) {
  const t = i18n.t;
  const startupEnd = Date.now() + config.startupGraceSeconds * 1000;
  const issues = new Map();
  //key -> when it was alerted last (ms)
  const lastAlert = new Map();
  //Alerts held back by the startup grace
  //(kept in the storage, so a restart in the grace does not lose them)
  let held = [];
  //Alerts on their way (issue or held item -> alert): stored as alerted, or dropped from held, only once sent
  const firing = new Map();
  let released = false;
  let timer;
  //Alerts are sent one after another
  let sending = Promise.resolve();
  //At most one write runs, and one more is pending when something changed meanwhile
  let writing;
  let dirty = false;
  let writeWarned = false;
  let capWarned = false;
  let heldWarned = false;
  //load() failed: read once more before the first write, so the write does not replace what is stored
  let unread = false;
  //The kinds keepKinds was given (undefined before: all)
  let kept;

  const cooldownMs = () => config.cooldownMinutes * 60000;
  const inStartup = () => Date.now() < startupEnd;

  //*****[Storage]************************/
  //Only the alerts of the last cooldown matter, and at most MAX_LAST_ALERTS of them
  function pruneAlerts() {
    const now = Date.now();
    for (const [key, time] of [...lastAlert]) {
      if (!(now - Math.min(time, now) < cooldownMs())) {
        lastAlert.delete(key);
      }
    }
    const surplus = lastAlert.size - MAX_LAST_ALERTS;
    if (surplus > 0) {
      [...lastAlert].sort((a, b) => a[1] - b[1]).slice(0, surplus).forEach(([key]) => lastAlert.delete(key));
    }
  }

  function snapshot() {
    pruneAlerts();
    const alerts = Object.fromEntries(lastAlert);
    //The cooldown of an alert on its way is stored once it is sent
    for (const item of firing.values()) {
      if (!item.resolved) {
        delete alerts[item.key];
      }
    }
    return { issues: Object.fromEntries(issues), lastAlert: alerts, held };
  }

  async function drain() {
    try {
      if (unread) {
        unread = false;
        await reread();
      }
      while (dirty) {
        dirty = false;
        await storage.write(STATE_KEY, snapshot());
      }
    } catch (e) {
      if (!writeWarned) {
        writeWarned = true;
        log.warn({ 'Error': e, 'Message': 'The open issues could not be stored, they are kept in memory only', 'Associated_Function': 'persist()' });
      }
    } finally {
      writing = undefined;
    }
  }

  function persist() {
    dirty = true;
    if (!writing) {
      writing = drain();
    }
    return writing;
  }

  //Adds the stored state to what is in memory: no key twice, the later alert time wins
  function merge(stored) {
    const now = Date.now();
    for (const [key, value] of Object.entries(isPlainObject(stored.issues) ? stored.issues : {})) {
      if (readIssue(value) && (!kept || kept.includes(value.kind)) && !issues.has(key) && issues.size < MAX_OPEN) {
        //A start in the future (the clock was set back) would delay the alert
        issues.set(key, { ...value, since: Math.min(value.since, now) });
      }
    }
    for (const [key, time] of Object.entries(isPlainObject(stored.lastAlert) ? stored.lastAlert : {})) {
      //Older than the cooldown is of no use
      if (Number.isFinite(time) && now - time < cooldownMs() && !(lastAlert.get(key) >= time)) {
        lastAlert.set(key, time);
      }
    }
    for (const value of Array.isArray(stored.held) ? stored.held : []) {
      if (readHeld(value) && !held.some((entry) => entry.key === value.key && entry.resolved === value.resolved) && held.length < MAX_HELD) {
        held.push({ ...value });
      }
    }
  }

  async function load() {
    let stored;
    try {
      stored = await storage.read(STATE_KEY);
    } catch (e) {
      if (!e || e.code !== 'NOT_FOUND') {
        unread = true;
        log.warn({ 'Error': e, 'Message': 'The open issues could not be read, they start empty', 'Associated_Function': 'load()' });
      }
    }
    if (!isPlainObject(stored)) {
      return;
    }
    merge(stored);
    if (issues.size > 0) {
      log.info(`${issues.size} open issue(s) from before the restart`);
    }
  }

  async function reread() {
    let stored;
    try {
      stored = await storage.read(STATE_KEY);
    } catch (e) {
      if (!e || e.code !== 'NOT_FOUND') {
        log.warn({ 'Error': e, 'Message': 'The open issues could still not be read, the stored ones are replaced', 'Associated_Function': 'persist()' });
      }
      return;
    }
    if (isPlainObject(stored)) {
      merge(stored);
      if (released) {
        releaseHeld();
      }
      schedule();
    }
  }

  //*****[Alerts]*************************/
  async function deliverAlert(item) {
    const { key, kind, code, vars, resolved } = item;
    const message = {
      title: t(`${code}${resolved ? 'ResolvedTitle' : 'Title'}`, vars),
      text: t(`${code}${resolved ? 'ResolvedText' : 'Text'}`, vars),
      severity: resolved ? 'info' : item.severity,
      fields: { 'Check': kind, 'Open issues': issues.size }
    };
    if (Number.isFinite(item.since)) {
      message.fields.Since = new Date(item.since).toISOString();
    }
    const result = await delivery.send(message);
    const line = `Alert "${key}"${resolved ? ' (resolved)' : ''}: ${message.title}`;
    if (result === 'none') {
      //No target: the log is the only place for the alert
      log[message.severity === 'info' ? 'info' : 'warn']({ 'Message': `${line} (no target, logged only)`, 'Associated_Function': 'deliverAlert()' });
    } else if (result === 'failed') {
      log.warn({ 'Message': `${line} could not be delivered`, 'Associated_Function': 'deliverAlert()' });
    } else {
      log.info({ 'Message': `${line} ${result === 'queued' ? 'is queued, it is sent when the connection works' : 'was sent'}`, 'Associated_Function': 'deliverAlert()' });
    }
  }

  //After the send its issue is alerted (if still the same one) and a held item goes
  function markDone(item, ref) {
    firing.delete(ref);
    if (issues.get(item.key) === ref) {
      ref.alerted = true;
    }
    held = held.filter((entry) => entry !== ref);
    persist();
  }

  function emit(item, ref) {
    sending = sending.then(() => deliverAlert(item)).catch((e) => {
      log.error({ 'Error': e, 'Message': `Alert "${item.key}" failed`, 'Associated_Function': 'emit()' });
    }).then(() => markDone(item, ref));
    return sending;
  }

  //The alert goes out now and a problem alert starts its cooldown; ref (issue or held item) is stored as done once it is sent
  function fire(item, ref = item) {
    if (!item.resolved) {
      lastAlert.set(item.key, Date.now());
    }
    firing.set(ref, item);
    emit(item, ref);
  }

  //After the startup grace the alerts that were held back go out; they leave held once sent
  function releaseHeld() {
    released = true;
    for (const item of held) {
      if (!firing.has(item)) {
        fire(item);
      }
    }
  }

  //Alerts without an issue behind them (the end of an issue, an event) wait for the end of the startup grace
  function dispatch(item) {
    if (!inStartup()) {
      fire(item);
    } else if (held.some((entry) => entry.key === item.key && entry.resolved === item.resolved)) {
      return;
    } else if (held.length < MAX_HELD) {
      held.push({ key: item.key, kind: item.kind, code: item.code, vars: item.vars, severity: item.severity, resolved: item.resolved });
      persist();
    } else if (!heldWarned) {
      heldWarned = true;
      log.warn({ 'Message': `The limit of ${MAX_HELD} alerts held in the startup grace is reached, further ones are dropped`, 'Associated_Function': 'dispatch()' });
    }
  }

  //The time an issue is due: its grace is over, the startup grace is over and the cooldown of its key is over
  function dueAt(key, issue, now) {
    const last = lastAlert.get(key);
    return Math.max(Math.min(issue.since, now) + issue.graceMs, startupEnd, last === undefined ? 0 : Math.min(last, now) + cooldownMs());
  }

  function schedule() {
    clearTimeout(timer);
    timer = undefined;
    const now = Date.now();
    let next = Infinity;
    for (const [key, issue] of issues) {
      if (!issue.alerted && !firing.has(issue)) {
        next = Math.min(next, dueAt(key, issue, now));
      }
    }
    if (next < Infinity) {
      timer = setTimeout(evaluate, Math.min(MAX_SLEEP_MS, Math.max(1, next - now)));
    }
  }

  function evaluate() {
    timer = undefined;
    const now = Date.now();
    const due = [...issues].filter(([key, issue]) => !issue.alerted && !firing.has(issue) && dueAt(key, issue, now) <= now);
    for (const [key, issue] of due) {
      fire({ ...issue, key }, issue);
    }
    schedule();
  }

  //*****[Checks]*************************/
  //Room for one more issue: at the cap the oldest one of the lowest severity goes, if it is less severe than the new one.
  //An issue that is still reported by the same check (present) stays
  function makeRoom(spec, present) {
    if (issues.size < MAX_OPEN) {
      return true;
    }
    const [victimKey, victim] = [...issues].filter(([key]) => !hasOwn(present, key))
      .sort((a, b) => rankOf(a[1]) - rankOf(b[1]) || a[1].since - b[1].since)[0] || [];
    if (victim && rankOf(victim) < rankOf(spec)) {
      issues.delete(victimKey);
      log.info(`Issue "${victimKey}" is dropped: the limit of ${MAX_OPEN} open issues is reached and a more severe one came`);
      return true;
    }
    if (!capWarned) {
      capWarned = true;
      log.warn({ 'Message': `The limit of ${MAX_OPEN} open issues is reached, new issues that are not more severe are not tracked`, 'Associated_Function': 'update()' });
    }
    return false;
  }

  //present: { key: { code, vars, severity, graceMs, alertEnd } }, everything that is wrong now for this kind of check.
  //Issues of the kind that are not in it are over. keep: keys of issues that could not be checked this time, they stay as they are
  function update(kind, present, { keep } = {}) {
    let changed = false;
    for (const [key, spec] of Object.entries(present)) {
      const existing = issues.get(key);
      if (existing) {
        Object.assign(existing, spec);
      } else if (makeRoom(spec, present)) {
        issues.set(key, { ...spec, kind, since: Date.now(), alerted: false });
        changed = true;
        log.info(`Issue "${key}" opened${inStartup() ? ' (startup grace: it is alerted afterwards if it is still open)' : ''}`);
      }
    }
    for (const [key, issue] of [...issues]) {
      if (issue.kind === kind && !hasOwn(present, key) && !(keep && keep.has(key))) {
        issues.delete(key);
        changed = true;
        log.info(`Issue "${key}" is over`);
        if ((issue.alerted || firing.has(issue)) && issue.alertEnd) {
          dispatch({ ...issue, key, resolved: true });
        }
      }
    }
    if (changed) {
      persist();
    }
    schedule();
  }

  //An alert without a state, e.g. a restart. The same key is not sent again within the cooldown
  function event({ key, kind, code, vars, severity }) {
    const now = Date.now();
    const last = lastAlert.get(key);
    if (last !== undefined && now - Math.min(last, now) < cooldownMs()) {
      log.info(`Alert "${key}" is not sent again: the last one is less than ${config.cooldownMinutes} minutes old`);
      return;
    }
    dispatch({ key, kind, code, vars, severity, resolved: false });
  }

  //Forgets the issues of checks that are not running (switched off, or the status does not exist)
  function keepKinds(kinds) {
    kept = kinds;
    let changed = false;
    for (const [key, issue] of [...issues]) {
      if (!kinds.includes(issue.kind)) {
        issues.delete(key);
        changed = true;
      }
    }
    if (changed) {
      persist();
      schedule();
    }
  }

  //The titles of the open issues, for the summary
  function summary() {
    const titles = [...issues.values()].map((issue) => t(`${issue.code}Title`, issue.vars));
    return { count: titles.length, text: titles.slice(0, MAX_OPEN_SHOWN).join('; ') + (titles.length > MAX_OPEN_SHOWN ? '; …' : '') };
  }

  //Starts the timers; the checks have reported their first state by now
  function begin() {
    if (!inStartup()) {
      releaseHeld();
    } else {
      setTimeout(() => {
        releaseHeld();
        schedule();
      }, startupEnd - Date.now());
    }
    schedule();
  }

  return { load, update, event, keepKinds, summary, begin };
}

//Keys of issues: a long text is cut and ends with a short hash of the whole text, so two long texts with the same beginning stay apart

function capKey(key) {
  return key.length <= MAX_KEY_LENGTH ? key : `${key.slice(0, MAX_KEY_LENGTH - 9)}~${hashText(key)}`;
}

//Reading and following a status path for the checks: a missing path or a failing read never stops the macro

//The value of a status path, undefined when it cannot be read. With list, an error "No match on address expression" is an empty list
//(the path exists and nothing is listed), so the issues of a list that became empty are closed
function readStatus(path, { list = false } = {}) {
  return attempt('readStatus()', `Reading "${path}"`, () => {
    const read = withTimeout(xapi.status.get(path), READ_TIMEOUT_MS$1, `Reading ${path}`);
    return list ? read.catch((e) => {
      //ASSUMPTION, to verify on a device: a list status without entries answers "No match on address expression" instead of an empty list
      if (isNoEntry(e)) {
        return [];
      }
      throw e;
    }) : read;
  });
}

//Makes task run one at a time: a call while it runs makes it run once more afterwards. The returned function never rejects
function serial(task, log, what) {
  let running = false;
  let again = false;
  return async function run() {
    if (running) {
      again = true;
      return;
    }
    running = true;
    try {
      do {
        again = false;
        await task();
      } while (again);
    } catch (e) {
      log.error({ 'Error': e, 'Message': `${what} failed`, 'Associated_Function': 'serial()' });
    } finally {
      running = false;
    }
  };
}

//Calls refresh() now and at every change of the path. Resolves true when the path is followed
async function follow(path, refresh, log) {
  try {
    xapi.status.on(path, () => { refresh(); });
  } catch (e) {
    log.warn({ 'Error': e, 'Message': `Cannot watch ${path}`, 'Associated_Function': 'follow()' });
    return false;
  }
  await refresh();
  return true;
}

//Text for a status value (empty or missing -> 'unknown')
const shown = (value) => (value === undefined || value === null || String(value) === '' ? 'unknown' : String(value));

//Status Diagnostics Message: an issue for every message of the configured level or above, until it is gone

const PATH$1 = 'Diagnostics Message';

//ASSUMPTION, to verify on a device: Status Diagnostics Message is a list of { Type, Level, Description } with Level one of
//'Info', 'Warning', 'Error', 'Critical'; an entry that was removed can show up as { ghost: true }
function toIssues(value) {
  const minimum = LEVELS.indexOf(config.diagnostics.minLevel);
  const entries = [];
  for (const entry of [].concat(value === undefined || value === null ? [] : value)) {
    if (!isPlainObject(entry) || entry.ghost === true) {
      continue;
    }
    const level = LEVELS.find((name) => name.toLowerCase() === String(entry.Level).toLowerCase());
    if (level !== undefined && LEVELS.indexOf(level) >= minimum) {
      entries.push({ level, rank: LEVELS.indexOf(level), type: entry.Type === undefined ? '-' : String(entry.Type), description: entry.Description === undefined ? '-' : String(entry.Description) });
    }
  }
  //The most severe first, so the limit cuts the least severe
  entries.sort((a, b) => b.rank - a.rank);
  const present = {};
  for (const { level, rank, type, description } of entries) {
    const key = capKey(`diagnostics:${type}|${level}|${description}`);
    if (Object.keys(present).length < MAX_DIAGNOSTICS || hasOwn(present, key)) {
      present[key] = {
        code: 'diag',
        vars: { level, type, description },
        severity: rank >= LEVELS.indexOf('Error') ? 'error' : 'warning',
        rank,
        graceMs: 0,
        alertEnd: config.diagnostics.notifyResolved
      };
    }
  }
  return present;
}

//Resolves the kinds of issue that are watched
async function startDiagnostics({ issues, caps, log }) {
  if (!await caps.hasStatus(PATH$1)) {
    log.info(`Status ${PATH$1} does not exist on this device, the diagnostics check is off`);
    return [];
  }
  const followed = await follow(PATH$1, serial(async () => {
    const value = await readStatus(PATH$1, { list: true });
    if (value !== undefined) {
      issues.update('diagnostics', toIssues(value));
    }
  }, log, 'The diagnostics check'), log);
  return followed ? ['diagnostics'] : [];
}

//Status Peripherals ConnectedDevice: a touch panel or Navigator that was connected and is not any more is an issue until it is back.
//Which devices were connected is kept in the storage, so a device that is gone (and no longer listed) is still noticed after a restart

const PATH = 'Peripherals ConnectedDevice';

//ASSUMPTION, to verify on a device: Status Peripherals ConnectedDevice is a list of { ID, Type, Name, Status } with Type 'TouchPanel'
//or 'Navigator' and Status 'Connected' for a device that works; a removed entry can show up as { ghost: true }


async function startPeripherals({ issues, caps, storage, log }) {
  if (!await caps.hasStatus(PATH)) {
    log.info(`Status ${PATH} does not exist on this device, the peripherals check is off`);
    return [];
  }
  //ID -> { type, name } of the devices that were connected
  let known = {};
  try {
    const stored = await storage.read(KNOWN_KEY);
    known = Object.fromEntries(Object.entries(isPlainObject(stored) ? stored : {})
      .filter(([, device]) => isPlainObject(device) && typeof device.type === 'string' && typeof device.name === 'string'));
  } catch (e) {
    if (!e || e.code !== 'NOT_FOUND') {
      log.warn({ 'Error': e, 'Message': 'The connected devices could not be read, they start empty', 'Associated_Function': 'startPeripherals()' });
    }
  }

  const refresh = serial(async () => {
    const value = await readStatus(PATH, { list: true });
    if (value === undefined) {
      return;
    }
    const { types, graceSeconds, ignoreIds } = config.peripherals;
    const listed = {};
    let changed = false;
    for (const entry of [].concat(value === null ? [] : value)) {
      if (isPlainObject(entry) && entry.ghost !== true && entry.ID !== undefined && types.some((type) => sameType(type, entry.Type))) {
        listed[String(entry.ID)] = entry;
      }
    }
    //Devices that are ignored, or of a type that is not watched (any more), are forgotten: they must not be reported as missing
    for (const id of Object.keys(known)) {
      if (ignoreIds.includes(id) || !types.some((type) => sameType(type, known[id].type))) {
        delete known[id];
        changed = true;
      }
    }
    for (const [id, entry] of Object.entries(listed)) {
      if (!ignoreIds.includes(id) && entry.Status === 'Connected') {
        const device = { type: String(entry.Type).slice(0, MAX_NAME_LENGTH), name: String(entry.Name === undefined ? id : entry.Name).slice(0, MAX_NAME_LENGTH) };
        const old = known[id];
        if ((old === undefined && Object.keys(known).length < MAX_KNOWN_DEVICES) || (old !== undefined && (old.name !== device.name || old.type !== device.type))) {
          known[id] = device;
          changed = true;
        }
      }
    }
    const present = {};
    for (const [id, device] of Object.entries(known)) {
      const entry = listed[id];
      if (!entry || entry.Status !== 'Connected') {
        present[capKey(`peripheral:${id}`)] = {
          code: 'peripheral',
          vars: { type: device.type, name: device.name, status: entry ? shown(entry.Status) : 'not listed' },
          severity: 'warning',
          graceMs: graceSeconds * 1000,
          alertEnd: true
        };
      }
    }
    if (changed) {
      try {
        await storage.write(KNOWN_KEY, known);
      } catch (e) {
        log.warn({ 'Error': e, 'Message': 'The connected devices could not be stored', 'Associated_Function': 'startPeripherals()' });
      }
    }
    issues.update('peripherals', present);
  }, log, 'The peripherals check');

  return (await follow(PATH, refresh, log)) ? ['peripherals'] : [];
}

//Status Video Input Connector <n> Connected for the inputs in config.inputs.list: an issue while an input differs from what is expected

const pathOf = (connector) => `Video Input Connector ${connector} Connected`;

//ASSUMPTION, to verify on a device: Status Video Input Connector <n> Connected is 'True' or 'False' (some software versions may
//say 'Connected' or 'Disconnected'). The expected value 'Connected' matches 'True' and 'Connected', 'Disconnected' matches 'False' and 'Disconnected'
const SYNONYMS = { true: 'connected', connected: 'connected', false: 'disconnected', disconnected: 'disconnected' };
const normal = (value) => {
  const text = String(value).toLowerCase();
  return SYNONYMS[text] || text;
};

//Resolves the kinds of issue that are watched
async function startInputs({ issues, caps, log }) {
  const watched = [];
  for (const item of config.inputs.list) {
    if (await caps.hasStatus(pathOf(item.connector))) {
      watched.push(item);
    } else {
      log.info(`Status ${pathOf(item.connector)} does not exist on this device, the check of input ${item.connector} (${item.name}) is off`);
    }
  }
  if (watched.length === 0) {
    return [];
  }

  const refresh = serial(async () => {
    const present = {};
    //Inputs that could not be read stay as they are
    const keep = new Set();
    for (const item of watched) {
      const key = `input:${item.connector}`;
      const value = await readStatus(pathOf(item.connector));
      if (value === undefined) {
        keep.add(key);
      } else if (normal(value) !== normal(item.expect)) {
        present[key] = {
          code: 'input',
          vars: { connector: item.connector, name: item.name, actual: shown(value), expect: item.expect },
          severity: 'warning',
          graceMs: item.graceSeconds * 1000,
          alertEnd: true
        };
      }
    }
    issues.update('input', present, { keep });
  }, log, 'The input check');

  let followed = false;
  for (const item of watched) {
    //The first call of follow() reads everything, the others only register
    followed = await follow(pathOf(item.connector), refresh, log) || followed;
  }
  return followed ? ['input'] : [];
}

//SIP and Webex registration: an issue when the status is not 'Registered' after it has been 'Registered' before

//ASSUMPTION, to verify on a device: Status SIP Registration 1 Status (or Status SIP Registration Status) and Status Webex Status exist and
//are 'Registered' while the registration works. The first of the paths that exists is used. 'Registered' is compared without regard to case
const CHECKS = [
  { id: 'sip', paths: SIP_PATHS, option: 'sip' },
  { id: 'webex', paths: WEBEX_PATHS, option: 'webex' }
];

//Resolves the kinds of issue that are watched
async function startRegistration({ issues, caps, storage, log }) {
  //id -> true once the status was 'Registered'
  let registered = {};
  try {
    const stored = await storage.read(REGISTERED_KEY);
    registered = isPlainObject(stored) ? stored : {};
  } catch (e) {
    if (!e || e.code !== 'NOT_FOUND') {
      log.warn({ 'Error': e, 'Message': 'The registration history could not be read, it starts empty', 'Associated_Function': 'startRegistration()' });
    }
  }

  const kinds = [];
  for (const check of CHECKS.filter((entry) => config.registration[entry.option])) {
    let path;
    for (const candidate of check.paths) {
      if (path === undefined && await caps.hasStatus(candidate)) {
        path = candidate;
      }
    }
    if (path === undefined) {
      log.info(`Status ${check.paths[0]} does not exist on this device, the ${check.id.toUpperCase()} registration check is off`);
      continue;
    }
    const refresh = serial(async () => {
      const value = await readStatus(path);
      if (value === undefined) {
        return;
      }
      const ok = String(value).toLowerCase() === 'registered';
      if (ok && registered[check.id] !== true) {
        registered[check.id] = true;
        try {
          await storage.write(REGISTERED_KEY, registered);
        } catch (e) {
          log.warn({ 'Error': e, 'Message': 'The registration history could not be stored', 'Associated_Function': 'startRegistration()' });
        }
      }
      //Never registered: SIP or Webex may simply not be in use, so nothing is alerted
      const present = {};
      if (!ok && registered[check.id] === true) {
        present[`registration:${check.id}`] = {
          code: check.id,
          vars: { status: shown(value) },
          severity: 'error',
          graceMs: config.registration.graceSeconds * 1000,
          alertEnd: true
        };
      }
      issues.update(check.id, present);
    }, log, `The ${check.id} registration check`);
    if (await follow(path, refresh, log)) {
      kinds.push(check.id);
    }
  }
  return kinds;
}

//A daily time window ('02:00' to '04:00', may cross midnight) in device local time

//'YYYY-MM-DD' of the local date
function dateKey(date) {
  const two = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}

//The window that contains now, or undefined: { start, end, date } (Dates; date is the local date the window started on).
//from, to: 'HH:MM' (different); days: as in schedule.js, the days the window may start on (invalid days: no window); afterMs: the window counts that long past its end
function windowAt(now, from, to, { days = 'daily', afterMs = 0 } = {}) {
  const begin = parseTime(from);
  const finish = parseTime(to);
  if (!begin || !finish) {
    return undefined;
  }
  const crossing = finish.hours * 60 + finish.minutes < begin.hours * 60 + begin.minutes;
  const allowed = normalizeDays(days);
  if (!allowed) {
    return undefined;
  }
  //A window that crosses midnight and started yesterday still contains the early hours of today
  for (const offset of [0, -1]) {
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset, begin.hours, begin.minutes);
    const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset + (crossing ? 1 : 0), finish.hours, finish.minutes);
    if (now.getTime() >= start.getTime() && now.getTime() < end.getTime() + afterMs && allowed.includes(start.getDay())) {
      return { start, end, date: dateKey(start) };
    }
  }
  return undefined;
}

//Restart of the device versus restart of the macros, told apart by the uptime that was stored last

//ASSUMPTION, to verify on a device: Status SystemUnit Uptime is the number of seconds since the device started
async function readUptime(caps) {
  if (!await caps.hasStatus(UPTIME_PATH)) {
    return undefined;
  }
  const seconds = Number(await readStatus(UPTIME_PATH));
  return Number.isFinite(seconds) && seconds >= 0 ? seconds : undefined;
}

//True when the restart is the planned one of the Scheduler macro: now is inside reboot.quietWindow or within QUIET_AFTER_MS after its end,
//and Scheduler_Storage (only read, never written) holds lastReboot.at within SCHEDULER_RECORD_MS before now. Without the storage, or when it
//cannot be read, the restart is not planned
async function isPlannedRestart(now) {
  const { from, to } = config.reboot.quietWindow;
  if (from === '' || windowAt(now, from, to, { afterMs: QUIET_AFTER_MS }) === undefined) {
    return false;
  }
  try {
    const answer = await withTimeout(xapi.Command.Macros.Macro.Get({ Name: SCHEDULER_STORAGE, Content: 'True' }), READ_TIMEOUT_MS$1, `Macros Macro Get ${SCHEDULER_STORAGE}`);
    const found = [].concat((answer && answer.Macro) || [])[0];
    if (!found || typeof found.Content !== 'string') {
      return false;
    }
    const store = parseStore(found.Content, SCHEDULER_STORAGE);
    const entry = hasOwn(store, SCHEDULER_ENTRY) ? store[SCHEDULER_ENTRY] : undefined;
    const rebooted = isPlainObject(entry) && isPlainObject(entry.lastReboot) ? Date.parse(entry.lastReboot.at) : NaN;
    const ago = now.getTime() - rebooted;
    //A little tolerance for a clock that differs by seconds
    return Number.isFinite(ago) && ago >= -60000 && ago <= SCHEDULER_RECORD_MS;
  } catch {
    return false;
  }
}

//'3 d 4 h 12 min'
function formatUptime(seconds) {
  const minutes = Math.floor(seconds / 60);
  const parts = [];
  if (minutes >= 1440) {
    parts.push(`${Math.floor(minutes / 1440)} d`);
  }
  if (minutes >= 60) {
    parts.push(`${Math.floor(minutes / 60) % 24} h`);
  }
  parts.push(`${minutes % 60} min`);
  return parts.join(' ');
}

//Resolves the scheduler that keeps the uptime up to date, or undefined when the check is off
async function startReboot({ issues, caps, storage, log }) {
  const uptime = await readUptime(caps);
  if (uptime === undefined) {
    log.info(`Status ${UPTIME_PATH} does not exist or cannot be read, the restart check is off`);
    return undefined;
  }
  let stored;
  try {
    stored = await storage.read(REBOOT_KEY);
  } catch (e) {
    if (!e || e.code !== 'NOT_FOUND') {
      log.warn({ 'Error': e, 'Message': 'The last uptime could not be read, a restart is not noticed this time', 'Associated_Function': 'startReboot()' });
    }
  }
  let boots = isPlainObject(stored) && Number.isInteger(stored.boots) ? stored.boots : 0;

  function save(seconds) {
    return storage.write(REBOOT_KEY, { uptime: seconds, at: Date.now(), boots }).catch((e) => {
      log.warn({ 'Error': e, 'Message': 'The uptime could not be stored', 'Associated_Function': 'startReboot()' });
    });
  }

  if (isPlainObject(stored) && Number.isFinite(stored.uptime)) {
    //Seconds that passed on the clock, and by how much the uptime grew. Without a restart both are about the same
    const elapsed = Number.isFinite(stored.at) ? (Date.now() - stored.at) / 1000 : 0;
    const grown = uptime - stored.uptime;
    //A clock that was set back, or one that went on much faster than the uptime, has been changed (NTP): then only the uptime counts
    const clockJumped = elapsed < 0 || elapsed - grown > CLOCK_JUMP_S;
    //What the uptime would be now if the device had not restarted; the clock may be off, so it only adds a margin
    if (uptime < stored.uptime || (!clockJumped && elapsed - grown > UPTIME_TOLERANCE_S)) {
      boots++;
      log.info(`The device restarted (uptime ${formatUptime(uptime)}, ${boots} restart(s) seen)`);
      if (await isPlannedRestart(new Date())) {
        log.info('The restart is inside reboot.quietWindow and the Scheduler macro rebooted the device (a planned restart), no alert is sent');
      } else {
        issues.event({ key: 'reboot', kind: 'reboot', code: 'reboot', vars: { uptime: formatUptime(uptime), boots }, severity: 'warning' });
      }
    } else {
      log.info(`The macros were restarted, the device was not (uptime ${formatUptime(uptime)})`);
      if (config.reboot.notifyMacroRestart) {
        issues.event({ key: 'macroRestart', kind: 'reboot', code: 'macro', vars: { uptime: formatUptime(uptime) }, severity: 'info' });
      }
    }
  }
  await save(uptime);

  const scheduler = createScheduler({ log });
  scheduler.every({
    name: 'uptime',
    ms: UPTIME_STORE_MS,
    fn: async () => {
      const seconds = await readUptime(caps);
      if (seconds !== undefined) {
        await save(seconds);
      }
    }
  });
  return scheduler;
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

//Reading the macros of the device (Macro_Manager, Health_Monitor). Only names, sizes, versions and the Active state are ever kept:
//the content of a macro is measured and dropped, never logged, stored or shown

const COMMAND_TIMEOUT_MS = 15000;
//Reading all sizes may take this long, then the remaining sizes are unknown
const SIZE_BUDGET_MS = 60000;

//The size of the text in UTF-8 bytes (the macro is stored as UTF-8 text). Characters outside the BMP are surrogate pairs in
//JavaScript and 4 bytes in UTF-8; a lone surrogate counts as 3 (the replacement character)
function utf8Length(text) {
  const value = String(text);
  let bytes = 0;
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code < 0x80) {
      bytes += 1;
    } else if (code < 0x800) {
      bytes += 2;
    } else if (code >= 0xD800 && code <= 0xDBFF && i + 1 < value.length && value.charCodeAt(i + 1) >= 0xDC00 && value.charCodeAt(i + 1) <= 0xDFFF) {
      bytes += 4;
      i++;
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

//A name as it is shown or logged: control characters and lone surrogates become ?, at most 64 characters. Commands get the real name
function safeName(name) {
  const text = String(name).slice(0, 64);
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    const next = i + 1 < text.length ? text.charCodeAt(i + 1) : 0;
    if (code < 0x20 || (code >= 0x7F && code <= 0x9F)) {
      out += '?';
    } else if (code >= 0xD800 && code <= 0xDBFF && next >= 0xDC00 && next <= 0xDFFF) {
      out += text[i] + text[i + 1];
      i++;
    } else if (code >= 0xD800 && code <= 0xDFFF) {
      out += '?';
    } else {
      out += text[i];
    }
  }
  return out;
}

//ASSUMPTION: Macros Macro Get without arguments answers { Macro: [{ Name, Active: 'True' | 'False' }] } (the storage module
//relies on Name only). A macro without a usable Active has an unknown state
async function listMacros() {
  const answer = await attempt('listMacros()', 'Macros Macro Get', () => withTimeout(xapi.Command.Macros.Macro.Get(), COMMAND_TIMEOUT_MS, 'Macros Macro Get'));
  if (!isPlainObject(answer)) {
    return undefined;
  }
  const seen = new Set();
  const macros = [];
  for (const entry of [].concat(answer.Macro || [])) {
    if (isPlainObject(entry) && typeof entry.Name === 'string' && entry.Name !== '' && !seen.has(entry.Name)) {
      seen.add(entry.Name);
      macros.push({ name: entry.Name, active: entry.Active === 'True' || entry.Active === 'False' ? entry.Active : undefined });
    }
  }
  return macros;
}

//The size of one macro in bytes and its version (undefined when it has none); throws when it cannot be read.
//The content stays inside this function
async function readSize(name) {
  const answer = await withTimeout(xapi.Command.Macros.Macro.Get({ Name: name, Content: 'True' }), COMMAND_TIMEOUT_MS, `Macros Macro Get ${safeName(name)}`);
  const found = [].concat((answer && answer.Macro) || []).find((entry) => entry && entry.Name === name);
  if (!found || typeof found.Content !== 'string') {
    throw new Error('the answer has no content for this macro');
  }
  return { bytes: utf8Length(found.Content), version: parseVersion(found.Content) };
}

//Every macro with its Active state, size and version, one read after the other; undefined when the list cannot be read.
//A size that cannot be read is undefined (never 0), and so is its version. After the first timeout, or when budgetMs is used up,
//no further size is read
async function readMacros(budgetMs = SIZE_BUDGET_MS) {
  const list = await listMacros();
  if (!list) {
    return undefined;
  }
  const deadline = Date.now() + budgetMs;
  let stopped = false;
  const macros = [];
  for (const entry of list) {
    let bytes;
    let version;
    if (!stopped && Date.now() >= deadline) {
      stopped = true;
    }
    if (!stopped) {
      try {
        ({ bytes, version } = await readSize(entry.name));
      } catch (e) {
        console.warn({ 'Error': e, 'Message': `Reading the size of "${safeName(entry.name)}" failed`, 'Associated_Function': 'readMacros()' });
        stopped = /timed out/.test(String(e && e.message));
      }
    }
    macros.push({ ...entry, bytes, version });
  }
  if (stopped) {
    console.warn({ 'Message': 'The reading of the sizes was stopped (timeout or time budget), the remaining sizes are unknown', 'Associated_Function': 'readMacros()' });
  }
  return macros;
}

//totalBytes counts the sizes that are known; unknown: how many sizes are not, so the total is "at least" when it is above 0
function summarize(macros, { limitKb, warnPercent }) {
  let totalBytes = 0;
  let unknown = 0;
  for (const macro of macros) {
    if (macro.bytes === undefined) {
      unknown++;
    } else {
      totalBytes += macro.bytes;
    }
  }
  const percent = totalBytes / (limitKb * 1024) * 100;
  return { totalBytes, unknown, percent, warn: percent >= warnPercent };
}

function formatKb(bytes, lang) {
  const text = (bytes / 1024).toFixed(1);
  return lang === 'de' ? text.replace('.', ',') : text;
}

//Sorts macros by name, ignoring upper and lower case (then by the exact name)
const byName = (a, b) => {
  const x = a.name.toLowerCase();
  const y = b.name.toLowerCase();
  return x < y ? -1 : x > y ? 1 : (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
};

//The macros on the device: the storage they use (an issue from storage.warnPercent) and their versions (for the summary).
//Only names, sizes and versions are used: the content of a macro is measured by readMacros() and dropped there

const DAY_MS = 24 * 3600000;
const KEY = 'storage';

//Items joined with ', ' into fields of at most fieldLimit characters, together at most totalLimit; { chunks, shown }
function pack(items, totalLimit, fieldLimit) {
  const chunks = [];
  let total = 0;
  let shown = 0;
  for (const item of items) {
    const added = (total === 0 ? 0 : 2) + item.length;
    if (total + added > totalLimit) {
      break;
    }
    const last = chunks.length - 1;
    if (last >= 0 && chunks[last].length + 2 + item.length <= fieldLimit) {
      chunks[last] += `, ${item}`;
    } else {
      chunks.push(item);
    }
    total += added;
    shown++;
  }
  return { chunks, shown };
}

//The macros with a version, sorted by name, as the fields of the summary: { Versions: 'Call_Guard 1-0-0, Room_Usage 1-0-0, ...',
//'Versions 2': ... }. The whole list is at most MAX_VERSIONS_CHARS characters and one field at most MAX_VERSION_FIELD_CHARS, because
//the notification target shortens longer values. A list that does not fit is cut with room left for a final ', …'. When the size
//of some macros could not be read, their version is missing: 'Versions note' says so. {} when there is nothing to say
function versionsFields(macros) {
  const items = macros.filter((macro) => macro.version).sort(byName).map((macro) => `${safeName(macro.name)} ${macro.version}`);
  let { chunks, shown } = pack(items, MAX_VERSIONS_CHARS, MAX_VERSION_FIELD_CHARS);
  if (shown < items.length) {
    ({ chunks, shown } = pack(items, MAX_VERSIONS_CHARS - 3, MAX_VERSION_FIELD_CHARS - 3));
    if (chunks.length > 0) {
      chunks[chunks.length - 1] += ', …';
    }
  }
  const fields = {};
  chunks.forEach((chunk, index) => {
    fields[index === 0 ? 'Versions' : `Versions ${index + 1}`] = chunk;
  });
  const unreadable = macros.filter((macro) => macro.bytes === undefined).length;
  if (unreadable > 0) {
    fields['Versions note'] = `incomplete: ${unreadable} macro(s) could not be read`;
  }
  return fields;
}

function createUsage({ issues, i18n, log }) {
  let running;

  //Reads the macros and, with storage.enabled, raises or ends the storage issue. Resolves the reading
  //{ macros, summary } or undefined when the macros cannot be read (the issue stays as it is)
  async function measure() {
    const macros = await readMacros();
    if (!macros) {
      log.warn({ 'Message': 'The macros could not be read, the storage use is not checked', 'Associated_Function': 'measure()' });
      return undefined;
    }
    const { limitKb, warnPercent } = config.storage;
    const summary = summarize(macros, { limitKb, warnPercent });
    if (config.storage.enabled) {
      const present = {};
      if (summary.warn) {
        present[KEY] = {
          code: 'storage',
          vars: {
            atLeast: summary.unknown > 0 ? i18n.t('storageAtLeast') : '',
            total: formatKb(summary.totalBytes, i18n.lang()),
            limit: limitKb,
            percent: Math.floor(summary.percent),
            warn: warnPercent
          },
          severity: 'warning',
          graceMs: 0,
          alertEnd: true
        };
      }
      //Below the limit with sizes that are unknown: the use may be higher, so an open issue stays
      issues.update(KEY, present, summary.warn || summary.unknown === 0 ? undefined : { keep: new Set([KEY]) });
      log.info({ 'Message': `Macro storage: ${summary.unknown > 0 ? 'at least ' : ''}${formatKb(summary.totalBytes, 'en')} KB of ${limitKb} KB (${Math.floor(summary.percent)} %) used by ${macros.length} macro(s)`, 'Associated_Function': 'measure()' });
    }
    return { macros, summary };
  }

  //One reading at a time; a call during a reading gets the same one
  function run() {
    if (!running) {
      running = measure().finally(() => {
        running = undefined;
      });
    }
    return running;
  }

  //The first check after the startup grace, then once a day: at heartbeat.at the summary runs it, else every 24 hours.
  //Resolves the kinds of issue that are watched
  function start() {
    if (!config.storage.enabled) {
      return [];
    }
    const scheduler = createScheduler({ log });
    const guarded = () => run().catch((e) => log.error({ 'Error': e, 'Message': 'The storage check failed', 'Associated_Function': 'start()' }));
    setTimeout(guarded, config.startupGraceSeconds * 1000);
    if (config.heartbeat.at === '') {
      scheduler.every({ name: 'storage', ms: DAY_MS, fn: guarded });
    }
    return [KEY];
  }

  return { run, start };
}

//Temperature, humidity and air quality of the room for the summary. A device without these sensors has none of the paths, and then
//nothing is shown and nothing above debug is logged

const PERIPHERALS = 'Peripherals ConnectedDevice';
//The number in the path of a connected device is its ID
const DEVICE_ID = /^\d{1,6}$/;
const MAX_DEVICES = 5;
//All the probing of one summary may take this long
const MAX_PROBE_MS = 20000;

//ASSUMPTION, to verify on a device: Status RoomAnalytics AmbientTemperature is the temperature in degrees Celsius, as a number or a
//number as text
//ASSUMPTION, to verify on a device: Status RoomAnalytics RelativeHumidity is the relative humidity in percent, as a number or a
//number as text
//ASSUMPTION, to verify on a device: Status RoomAnalytics AirQuality Index is the air quality index, as a number or a number as text
//ASSUMPTION, to verify on a device: a Room Navigator reports the same three values under Status Peripherals ConnectedDevice[n]
//RoomAnalytics (n is the ID of the entry of Status Peripherals ConnectedDevice)
const FIGURES = [
  { key: 'temperature', field: 'Temperature', suffix: ' °C', path: 'RoomAnalytics AmbientTemperature', min: -50, max: 100, digits: 1 },
  { key: 'humidity', field: 'Humidity', suffix: ' %', path: 'RoomAnalytics RelativeHumidity', min: 0, max: 100, digits: 0 },
  { key: 'airQuality', field: 'Air quality', suffix: '', path: 'RoomAnalytics AirQuality Index', min: 0, max: 100000, digits: 0 }
];

//A number, or a decimal number as text; nothing else (not null, [], false, '0x10', '')
const DECIMAL = /^-?\d+(\.\d+)?$/;
const toNumber = (value) => (typeof value === 'number' ? value : typeof value === 'string' && DECIMAL.test(value) ? Number(value) : NaN);

function createRoomFigures({ caps, log }) {
  //The end of the time for one summary, so a device that answers slowly cannot hold it back
  let deadline = 0;
  const timeLeft = () => deadline - Date.now();

  //The value of a status path as a number in the range of the figure, undefined when there is none. The paths of the device are
  //checked with the capability probe (the device does not change); the paths of a Navigator are read directly every time, so an
  //answer of "missing" never sticks (a Navigator can be connected later)
  async function readNumber(path, figure, { probe }) {
    try {
      if (timeLeft() <= 0) {
        return undefined;
      }
      if (probe && !await caps.hasStatus(path)) {
        return undefined;
      }
      if (timeLeft() <= 0) {
        return undefined;
      }
      const value = await withTimeout(xapi.status.get(path), Math.min(READ_TIMEOUT_MS$1, timeLeft()), `Reading ${path}`);
      const number = toNumber(value);
      return Number.isFinite(number) && number >= figure.min && number <= figure.max ? number : undefined;
    } catch (e) {
      log.debug({ 'Message': `Status ${path} cannot be read: ${e && e.message}`, 'Associated_Function': 'readNumber()' });
      return undefined;
    }
  }

  //The IDs of the connected Navigators (the first MAX_DEVICES), only when the list exists
  async function navigatorIds() {
    try {
      if (timeLeft() <= 0 || !await caps.hasStatus(PERIPHERALS)) {
        return [];
      }
      const list = await withTimeout(xapi.status.get(PERIPHERALS), Math.min(READ_TIMEOUT_MS$1, Math.max(1, timeLeft())), `Reading ${PERIPHERALS}`);
      return [].concat(list || []).filter((entry) => isPlainObject(entry) && entry.ghost !== true && sameType(entry.Type, 'Navigator')
        && entry.Status === 'Connected' && DEVICE_ID.test(String(entry.ID)))
        .map((entry) => String(entry.ID)).slice(0, MAX_DEVICES);
    } catch (e) {
      log.debug({ 'Message': `${PERIPHERALS} cannot be read: ${e && e.message}`, 'Associated_Function': 'navigatorIds()' });
      return [];
    }
  }

  //Resolves { 'Temperature': '22.5 °C', ... } with the figures that are available (the device first, else the first connected
  //Navigator that has it); {} when there are none. At most MAX_PROBE_MS for all of it
  async function read() {
    deadline = Date.now() + MAX_PROBE_MS;
    const found = {};
    for (const figure of FIGURES) {
      found[figure.key] = await readNumber(figure.path, figure, { probe: true });
    }
    if (FIGURES.some((figure) => found[figure.key] === undefined)) {
      for (const id of await navigatorIds()) {
        for (const figure of FIGURES) {
          if (found[figure.key] === undefined) {
            found[figure.key] = await readNumber(`${PERIPHERALS} ${id} ${figure.path}`, figure, { probe: false });
          }
        }
      }
    }
    const fields = {};
    for (const figure of FIGURES) {
      if (found[figure.key] !== undefined) {
        fields[figure.field] = `${found[figure.key].toFixed(figure.digits)}${figure.suffix}`;
      }
    }
    return fields;
  }

  return { read };
}

//A summary once a day

function startHeartbeat({ issues, delivery, caps, usage, i18n, log }) {
  if (config.heartbeat.at === '') {
    return undefined;
  }
  const scheduler = createScheduler({ log });
  const room = createRoomFigures({ caps, log });

  async function send() {
    //One reading of the macros serves the storage check, the versions and the storage figure. It comes first, so the open issues
    //below include a storage issue that this reading opened or ended; a failing reading does not stop the summary
    let reading;
    if (config.storage.enabled || config.heartbeat.versions) {
      try {
        reading = await usage.run();
      } catch (e) {
        log.error({ 'Error': e, 'Message': 'The macros could not be read for the summary', 'Associated_Function': 'send()' });
      }
    }
    const summary = issues.summary();
    const uptime = await readUptime(caps);
    const software = await attempt('send()', 'Reading the software version', () => withTimeout(xapi.Status.SystemUnit.Software.Version.get(), READ_TIMEOUT_MS$1, 'Reading the software version'));
    const vars = { count: summary.count, issues: summary.text, uptime: uptime === undefined ? 'unknown' : formatUptime(uptime), software: shown(software) };
    const fields = { 'Check': 'heartbeat', 'Open issues': summary.count };
    if (reading && config.heartbeat.versions) {
      Object.assign(fields, versionsFields(reading.macros));
    }
    if (reading && config.storage.enabled) {
      const { summary: stored } = reading;
      fields.Storage = `${stored.unknown > 0 ? 'at least ' : ''}${Math.floor(stored.percent)} % (${formatKb(stored.totalBytes, 'en')} KB of ${config.storage.limitKb} KB)`;
    }
    if (config.roomFigures.enabled) {
      try {
        Object.assign(fields, await room.read());
      } catch (e) {
        log.error({ 'Error': e, 'Message': 'The room figures could not be read for the summary', 'Associated_Function': 'send()' });
      }
    }
    const result = await delivery.send({
      title: i18n.t('heartbeatTitle'),
      text: i18n.t(summary.count === 0 ? 'heartbeatTextOk' : 'heartbeatText', vars),
      severity: summary.count === 0 ? 'info' : 'warning',
      fields
    });
    log.info({ 'Message': `Health summary: ${summary.count} open issue(s), ${result === 'none' ? 'logged only (no target)' : result}`, 'Associated_Function': 'send()' });
  }

  scheduler.atTime({ name: 'heartbeat', time: config.heartbeat.at, fn: send });
  return scheduler;
}

//Entry point: watches the device (diagnostics, peripherals, video inputs, registration, restarts) and sends alerts to a webhook

const log = createLogger(macroName);

//One part that fails to start must not stop the others
async function step(what, task, fallback) {
  try {
    return await task();
  } catch (e) {
    log.error({ 'Error': e, 'Message': `${what} failed to start, the rest keeps working`, 'Associated_Function': 'step()' });
    return fallback;
  }
}

async function init() {
  checkConfig(log);
  //logValues: false keeps what the storage holds (the alerts that wait for delivery) out of the log
  const storage = createStorage({ storageMacro: STORAGE_MACRO, template: STORAGE_TEMPLATE, localScript: macroName, logValues: false });
  try {
    await storage.memoryInit();
  } catch (e) {
    log.error({ 'Error': e, 'Message': `${STORAGE_MACRO} is not available, nothing is kept across a restart`, 'Associated_Function': 'init()' });
  }
  const i18n = createI18n({ texts, overrides: config.texts, language: config.language });
  //Without the device language the texts are English
  await step('The language', () => i18n.init());
  const delivery = createDelivery({ config, storage, log, ttlMs: OUTBOX_TTL_MS });
  if (!delivery.configured) {
    log.warn({ 'Message': 'No notification target is configured, alerts are only written to the log', 'Associated_Function': 'init()' });
  }
  const issues = createIssues({ storage, delivery, i18n, log });
  await step('The open issues', () => issues.load());
  await step('The delivery', () => delivery.start());

  const caps = createCapabilities();
  const usage = createUsage({ issues, i18n, log });
  const kinds = [];
  const checks = [
    [config.diagnostics.enabled, 'The diagnostics check', () => startDiagnostics({ issues, caps, log })],
    [config.peripherals.enabled, 'The peripherals check', () => startPeripherals({ issues, caps, storage, log })],
    [config.inputs.enabled && config.inputs.list.length > 0, 'The input check', () => startInputs({ issues, caps, log })],
    [config.registration.enabled, 'The registration check', () => startRegistration({ issues, caps, storage, log })],
    [config.storage.enabled, 'The storage check', () => usage.start()]
  ];
  for (const [enabled, what, start] of checks) {
    if (enabled) {
      kinds.push(...await step(what, start, []));
    }
  }
  //Open issues of a check that does not run any more would never be closed
  issues.keepKinds(kinds);
  if (config.reboot.enabled) {
    await step('The restart check', () => startReboot({ issues, caps, storage, log }));
  }
  await step('The summary', () => startHeartbeat({ issues, delivery, caps, usage, i18n, log }));
  issues.begin();
  log.info(`Health_Monitor is watching: ${kinds.join(', ') || 'nothing'}`);
}

init().catch((e) => log.error({ 'Error': e, 'Message': 'Health_Monitor stopped working (fail-safe), nothing is watched', 'Associated_Function': 'init()' }));
