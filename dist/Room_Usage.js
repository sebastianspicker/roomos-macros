/********************************************************
Room_Usage 1-0-4

Room utilisation figures (aggregates, no names) for a Cisco RoomOS device, sent as JSON to a webhook (or Webex, Teams): every interval
(default 15 minutes) the minutes the room was occupied, the number of people (most and average), the ambient noise, the
minutes in a call and the minutes the room was booked. Optionally a booking that nobody attends gets a "no-show" notice (times only).
The state "occupied" is also published on the bus of the collection (topic room/occupied). Only counts and aggregates are
sent: no persons, no booking titles or organizers. The macro does not change any device setting and has no panel.

Changelog
1-0-4  intervalMinutes must divide 60 (5, 10, 12, 15, 20, 30, 60), so the intervals stay on the clock across a daylight saving change
1-0-3  The configuration check uses the shared helpers (no change in behaviour)
1-0-2  A query for a retained state (USB mode, privacy mode) that comes within a second of the last answer is answered once that second is over
       instead of being dropped, so a macro that starts after another one still learns the state
       Switching HttpClient Mode to On sends the waiting webhook messages at once instead of after the retry timer
       The banner no longer calls the figures anonymous: a no-show message or a small people count can be linked to a booking
       The no-show message is off by default (noShow.enabled: false)
1-0-1  Storage writes keep a copy of the value; a request is not sent twice after a failed read of the outbox; a content-type
       header of a webhook is replaced; a failing async handler of the bookings is logged;
       a configuration block that lacks a setting no longer stops the macro (the default is used)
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

Script Dependencies:
   Room_Usage_Storage
   - Room_Usage_Storage is created automatically when this script loads
   - It holds the figures of the running interval, the messages that wait for delivery and the times of the last presence
********************************************************/
import xapi from 'xapi';

//Configuration that is edited on the device
//[Room_Usage Configuration Start]************************/
const config = {
  // Where the figures go. A list; without a usable target the macro still runs and the figures are only written to the log. Types:
  //   { type: 'webhook', url: 'https://example.com/hook', headers: { 'Authorization': 'Bearer ...' } }  a generic JSON webhook
  //   { type: 'webex', token: '...', roomId: '...' }   (or toPersonEmail: 'name@example.com' instead of roomId)  a Webex bot message
  //   { type: 'teams', url: 'https://...' }            a Microsoft Teams Workflows (Power Automate) webhook
  // The url and the token are readable by everyone who can open this macro. A target may have an "id" (text or number): then it can
  // be moved in the list without the messages that wait for delivery being dropped. The placeholder below (an empty url) is no target
  targets: [
    { type: 'webhook', url: '', headers: {} }
  ],

  // false: only https URLs are used. true also allows http:// URLs (unencrypted, on a trusted network only; the device
  // setting HttpClient AllowHTTP must be True as well)
  allowHttp: false,

  // Minutes of one set of figures: 5, 10, 12, 15, 20, 30 or 60. The room is sampled once a minute
  intervalMinutes: 15,

  // What is sent. A figure that the device cannot deliver is left out of the message (once in the log)
  metrics: {
    // occupiedMinutes: the minutes with a person present (presence, people count or a call)
    presence: true,
    // peopleMax and peopleAvg: needs people counting on the device
    peopleCount: true,
    // noiseAvg and noiseMax in dBA
    ambientNoise: true,
    // inCallMinutes
    inCall: true,
    // bookedMinutes: needs a calendar
    booked: true
  },

  // A booking where nobody was present and no call was made in the first minutes gets one message { type: 'no-show', bookingStart,
  // bookingEnd }: the times only, never the title or the organizer. Off by default: the times can tell who booked the room
  noShow: {
    enabled: false,
    // Minutes after the start of the booking (a whole number from 1 to 120)
    afterMinutes: 10
  },

  // true: the state "occupied" (presence, people or a call) is published on the bus of the collection (topic room/occupied)
  publishOccupied: true,

  // 'auto' follows the device UI language (German -> 'de', anything else -> 'en'); 'en' or 'de' forces one
  language: 'auto',

  // Overrides of single texts (keys: see the README), e.g.
  // texts: { en: { usageTitle: 'Room usage' }, de: { usageTitle: 'Raumnutzung' } }
  texts: { en: {}, de: {} }
};
//[Room_Usage Configuration End]************************/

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
const LEVELS = ['debug', 'info', 'warn', 'error'];

//console[level] is looked up on every call, so a replaced console is honoured
function createLogger(macro) {
  const logger = {};
  for (const level of LEVELS) {
    logger[level] = (entry) => {
      const fields = typeof entry === 'string' ? { 'Message': entry } : entry;
      console[level]({ 'Macro': macro, ...fields });
    };
  }
  return logger;
}

//Texts of a macro in English and German, with the language following UserInterface Language of the device

const pad$2 = (n) => (n < 10 ? '0' : '') + n;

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
    return isNaN(d.getTime()) ? '' : `${pad$2(d.getHours())}:${pad$2(d.getMinutes())}`;
  }

  //de: 'DD.MM.YYYY', en: 'YYYY-MM-DD'
  function formatDate(date) {
    const d = toDate(date);
    if (isNaN(d.getTime())) {
      return '';
    }
    const day = pad$2(d.getDate());
    const month = pad$2(d.getMonth() + 1);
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

//Status RoomAnalytics PeoplePresence
function parsePresence(value) {
  return value === 'Yes' ? true : (value === 'No' ? false : undefined);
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

const READ_TIMEOUT_MS$1 = 15000;
const WEBEX_URL$1 = 'https://webexapis.com/v1/messages';
const JSON_HEADER = { 'Content-Type': 'application/json' };
const MAX_TITLE_LENGTH = 200;
const MAX_TEXT_LENGTH$1 = 2000;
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
    const value = await withTimeout(read(), READ_TIMEOUT_MS$1, 'Reading device info');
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
    text: message.text === undefined || message.text === null ? message.text : truncate(message.text, MAX_TEXT_LENGTH$1),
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

//An event handler that returns a promise must not leave a rejection behind
function guarded(log, what, handler) {
  return (event) => {
    try {
      const result = handler(event);
      if (result && typeof result.catch === 'function') {
        result.catch((e) => log.error({ 'Error': e, 'Message': `${what} failed`, 'Associated_Function': 'guarded()' }));
      }
    } catch (e) {
      log.error({ 'Error': e, 'Message': `${what} failed`, 'Associated_Function': 'guarded()' });
    }
  };
}

//Messages to notification targets (generic webhook, Webex, Teams) through the notifier and the outbox, for macros that report
//on their own: a message that cannot be delivered now stays in the outbox and is sent again later, with a quiet log during an outage

const TARGET_TYPES = ['webhook', 'webex', 'teams'];
const WEBEX_URL = 'https://webexapis.com/v1/messages';
//A target that is still the placeholder of the default configuration (an empty url or token) is not warned about
const EMPTY = 'empty';
//The outbox tries again after 5, then 15, then every 60 minutes
const BACKOFF_MS = [300000, 900000, 3600000];
const HOUR_MS$1 = 3600000;

const isText = (value) => typeof value === 'string' && value.trim() !== '';
const backoff = (cycles) => BACKOFF_MS[Math.min(Math.max(cycles, 1), BACKOFF_MS.length) - 1];
const hostOf = (url) => redactUrl(url).replace(/\/…$/, '');
const pad$1 = (n) => (n < 10 ? '0' : '') + n;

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
      } else if (now - lastHourly >= HOUR_MS$1) {
        lastHourly = now;
        const since = new Date(failedAt);
        log.warn({ 'Message': `${outbox.size()} message(s) waiting since ${pad$1(since.getHours())}:${pad$1(since.getMinutes())}`, 'Associated_Function': 'delivery()' });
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

//Messages between macros on the same device: a small JSON envelope sent with Message Send and received as a Message Send event

const COMMAND_TIMEOUT_MS$1 = 15000;
//The real limit of Message Send is unverified: 255 is a conservative value until it is checked on a device.
//A longer Text is not sent at all rather than cut or rejected by the device
const MAX_TEXT_LENGTH = 255;
//Received texts above this are ignored before JSON.parse
const MAX_RECEIVED_LENGTH = 4096;
//A retained topic answers a query at most once in this time; a query inside it is answered once when it is over
const QUERY_ANSWER_INTERVAL_MS = 1000;
const ENVELOPE_VERSION = 1;
const QUERY_TOPIC = '$query';

const TOPICS = {
  ROOM_OCCUPIED: 'room/occupied'
};

//True when a parsed value has an own key named __proto__ at any depth
function hasProtoKey(value) {
  const stack = [value];
  while (stack.length > 0) {
    const node = stack.pop();
    if (node === null || typeof node !== 'object') {
      continue;
    }
    for (const key of Object.keys(node)) {
      if (key === '__proto__') {
        return true;
      }
      stack.push(node[key]);
    }
  }
  return false;
}

//from: the name of this macro, used to ignore its own messages.
//The sender name in an envelope ("from") is advisory: any macro can send any name. Handlers must validate the data
//and never use "from" for a trust decision
function createBus({ from, log = createLogger(from) }) {
  const handlers = new Map(); //topic -> [{ fn }], one entry per subscribe() call
  const retained = new Map(); //topic -> getData
  const waiters = new Set(); //{ topic, resolve }
  const lastAnswer = new Map(); //topic -> time of the last answer to a query
  const lateAnswers = new Map(); //topic -> timer of the answer that waits for the interval
  let started = false;

  async function publish(topic, data) {
    if (typeof topic !== 'string' || !topic) {
      log.warn({ 'Message': 'Bus publish needs a topic', 'Associated_Function': 'publish()' });
      return false;
    }
    try {
      const text = JSON.stringify({ v: ENVELOPE_VERSION, from, topic, data });
      if (typeof text !== 'string' || text.length > MAX_TEXT_LENGTH) {
        log.warn({ 'Message': `Message for "${topic}" not sent: ${text && text.length} characters exceed ${MAX_TEXT_LENGTH}`, 'Associated_Function': 'publish()' });
        return false;
      }
      await withTimeout(xapi.Command.Message.Send({ Text: text }), COMMAND_TIMEOUT_MS$1, 'Message Send');
      return true;
    } catch (e) {
      log.warn({ 'Error': e, 'Message': `Message for "${topic}" could not be sent`, 'Associated_Function': 'publish()' });
      return false;
    }
  }

  function subscribe(topic, fn) {
    if (!handlers.has(topic)) {
      handlers.set(topic, []);
    }
    //An entry of its own: the same function subscribed twice stays subscribed once when one of them is removed
    const entry = { fn };
    handlers.get(topic).push(entry);
    return () => {
      handlers.set(topic, (handlers.get(topic) || []).filter(h => h !== entry));
    };
  }

  async function publishRetained(topic) {
    try {
      await publish(topic, await retained.get(topic)());
    } catch (e) {
      log.warn({ 'Error': e, 'Message': `The state of "${topic}" could not be read`, 'Associated_Function': 'publishRetained()' });
    }
  }

  function retain(topic, getData) {
    retained.set(topic, getData);
    if (started) {
      publishRetained(topic);
    }
  }

  function query(topic, timeoutMs = 2000) {
    return new Promise((resolve) => {
      const waiter = {
        topic,
        resolve: (data) => {
          clearTimeout(timer);
          waiters.delete(waiter);
          resolve(data);
        }
      };
      waiters.add(waiter);
      const timer = setTimeout(() => waiter.resolve(undefined), timeoutMs);
      publish(QUERY_TOPIC, { topic }).then((sent) => {
        if (!sent) {
          waiter.resolve(undefined);
        }
      });
    });
  }

  function deliver(topic, data, sender) {
    for (const waiter of [...waiters]) {
      if (waiter.topic === topic) {
        waiter.resolve(data);
      }
    }
    for (const { fn } of [...(handlers.get(topic) || [])]) {
      try {
        Promise.resolve(fn(data, sender)).catch(e => logHandlerError(e, topic));
      } catch (e) {
        logHandlerError(e, topic);
      }
    }
  }

  function logHandlerError(e, topic) {
    log.error({ 'Error': e, 'Message': `A handler of "${topic}" failed`, 'Associated_Function': 'deliver()' });
  }

  function onMessage(event) {
    const text = event && event.Text;
    //Other macros use Message Send for their own strings
    if (typeof text !== 'string' || text[0] !== '{' || text.length > MAX_RECEIVED_LENGTH) {
      return;
    }
    let envelope;
    try {
      envelope = JSON.parse(text);
    } catch {
      return;
    }
    if (!isPlainObject(envelope) || envelope.v !== ENVELOPE_VERSION || typeof envelope.topic !== 'string' || typeof envelope.from !== 'string') {
      return;
    }
    if (envelope.from === from || hasProtoKey(envelope.data)) {
      return;
    }
    if (envelope.topic === QUERY_TOPIC) {
      const wanted = isPlainObject(envelope.data) ? envelope.data.topic : undefined;
      if (typeof wanted === 'string' && retained.has(wanted)) {
        answerQuery(wanted);
      }
      return;
    }
    deliver(envelope.topic, envelope.data, envelope.from);
  }

  //The answer is a broadcast, so a macro that subscribed after the last answer would miss it: a query inside the interval
  //is answered once when the interval is over (several such queries share that answer). The wait is never longer than the
  //interval, also when the clock was set back
  function answerQuery(topic) {
    if (lateAnswers.has(topic)) {
      return;
    }
    const answer = () => {
      lateAnswers.delete(topic);
      lastAnswer.set(topic, Date.now());
      publishRetained(topic);
    };
    const wait = lastAnswer.has(topic) ? Math.min(lastAnswer.get(topic) + QUERY_ANSWER_INTERVAL_MS - Date.now(), QUERY_ANSWER_INTERVAL_MS) : 0;
    if (wait <= 0) {
      answer();
      return;
    }
    lateAnswers.set(topic, setTimeout(answer, wait));
  }

  //Listens for messages and publishes the retained topics once
  function start() {
    if (started) {
      return;
    }
    try {
      xapi.Event.Message.Send.on(onMessage);
    } catch (e) {
      log.error({ 'Error': e, 'Message': 'Listening for messages failed', 'Associated_Function': 'start()' });
      return;
    }
    started = true;
    for (const topic of retained.keys()) {
      publishRetained(topic);
    }
  }

  return { start, publish, subscribe, retain, query };
}

//The bookings of the device (Bookings List): the booking that contains now and the one after it, looked at again on the events of
//the bookings, at least every 15 minutes, and at the next start or end (a timer sleeps at most one hour and looks again).
//Titles and organizers are never logged; the log lines carry times only, at debug level

const HOUR_MS = 3600000;
const POLL_MS = 900000;
const COMMAND_TIMEOUT_MS = 15000;

//ASSUMPTION, to verify on a device: Bookings List answers { Booking: [ { Id, Title, Time: { StartTime, EndTime } } ] } with ISO 8601 times
//(a single booking may come as an object); Id and Title may be missing (the id then comes from the start time), nothing else is read
function parseBookings(answer) {
  const found = [];
  const list = isPlainObject(answer) ? [].concat(answer.Booking === undefined ? [] : answer.Booking) : [];
  for (const booking of list) {
    const time = isPlainObject(booking) ? booking.Time : undefined;
    if (!isPlainObject(time)) {
      continue;
    }
    const start = Date.parse(time.StartTime);
    const end = Date.parse(time.EndTime);
    if (isFinite(start) && isFinite(end) && end > start) {
      const given = booking.Id === undefined || booking.Id === null ? '' : String(booking.Id);
      const parsed = { id: given !== '' ? given : `start-${start}`, start, end };
      if (typeof booking.Title === 'string') {
        parsed.title = booking.Title;
      }
      found.push(parsed);
    }
  }
  return found;
}

//The booking that contains now; with overlapping bookings the one that ends first
function currentBooking(bookings, now) {
  let found;
  for (const booking of bookings) {
    if (booking.start <= now && now < booking.end && (found === undefined || booking.end < found.end)) {
      found = booking;
    }
  }
  return found;
}

//The booking that starts first at or after from
function nextBooking(bookings, from) {
  let found;
  for (const booking of bookings) {
    if (booking.start >= from && (found === undefined || booking.start < found.start)) {
      found = booking;
    }
  }
  return found;
}

//After a failed look (no calendar, a timeout) the timer for the next start or end is not set: a new current booking is noticed at the next
//regular look (at most pollMs later), what was set before stays. The no-calendar line is logged once per outage: a successful look
//ends the outage, so a later one is logged again.
//onChange({ bookings, current, next, now }) runs after every successful look (the booking that contains now, and the one that
//starts at or after its end, or after now when none is current); an error of onChange is logged.
//days: how many days of bookings to ask for; maxSleepMs: the longest a timer sleeps; pollMs: the look that does not depend on events
function createBookings({
  log, onChange, days = 1, maxSleepMs = HOUR_MS, pollMs = POLL_MS, timeoutMs = COMMAND_TIMEOUT_MS,
  noCalendarMessage = 'Bookings List does not work on this device (no calendar?), the bookings are not available'
}) {
  let generation = 0;
  let wakeTimer;
  let pollTimer;
  let noted = false;

  async function list() {
    //ASSUMPTION, to verify on a device: Bookings List accepts Days (the number of days from today)
    return parseBookings(await withTimeout(xapi.Command.Bookings.List({ Days: days }), timeoutMs, 'Bookings List'));
  }

  function sleep(mine, ms) {
    return setTimeout(() => {
      if (mine === generation) {
        refresh().catch((e) => log.error({ 'Error': e, 'Message': 'Looking at the bookings failed', 'Associated_Function': 'sleep()' }));
      }
    }, Math.min(maxSleepMs, Math.max(0, ms)));
  }

  //Looks at the bookings and sets both timers: the next start or end that matters, and the regular look
  async function refresh() {
    const mine = ++generation;
    clearTimeout(wakeTimer);
    clearTimeout(pollTimer);
    wakeTimer = undefined;
    pollTimer = undefined;
    let bookings;
    try {
      bookings = await list();
    } catch (e) {
      if (mine !== generation) {
        return;
      }
      if (!noted) {
        noted = true;
        log.info({ 'Error': e, 'Message': noCalendarMessage, 'Associated_Function': 'refresh()' });
      }
      pollTimer = sleep(mine, pollMs);
      return;
    }
    if (mine !== generation) {
      return;
    }
    noted = false;
    const now = Date.now();
    const current = currentBooking(bookings, now);
    const next = nextBooking(bookings, current !== undefined ? current.end : now);
    const wake = current !== undefined ? current.end : (next !== undefined ? next.start : undefined);
    wakeTimer = sleep(mine, wake === undefined ? maxSleepMs : wake - now);
    pollTimer = sleep(mine, pollMs);
    log.debug({
      'Message': `Bookings: ${bookings.length} found, the current one ends ${current ? new Date(current.end).toISOString() : '-'}, the next one starts ${next ? new Date(next.start).toISOString() : '-'}`,
      'Associated_Function': 'refresh()'
    });
    //onChange may be async: a rejection is logged as well
    await Promise.resolve().then(() => onChange({ bookings, current, next, now })).catch((e) => {
      log.error({ 'Error': e, 'Message': 'Handling the bookings failed', 'Associated_Function': 'refresh()' });
    });
  }

  async function start() {
    //ASSUMPTION, to verify on a device: the events Bookings Start, Bookings End and Bookings Updated exist; without them the regular look
    //and the timers still work, a booking that changes in between is noticed at the next look
    for (const name of ['Updated', 'Start', 'End']) {
      listen(xapi.Event, ['Bookings', name], guarded(log, `Handling Event Bookings ${name}`, () => refresh()), log);
    }
    await refresh();
  }

  return { start, refresh };
}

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

//Default texts of the messages; single texts can be overridden in config.texts.
//The text of a message holds times only, never a title or an organizer
const texts = {
  en: {
    usageTitle: 'Room usage',
    usageText: 'Figures from {from} to {to} ({samples} samples).',
    noShowTitle: 'Booking without attendance',
    noShowText: 'Nobody came to the booking from {start} to {end}.'
  },
  de: {
    usageTitle: 'Raumnutzung',
    usageText: 'Zahlen von {from} bis {to} ({samples} Messungen).',
    noShowTitle: 'Buchung ohne Anwesenheit',
    noShowText: 'Zur Buchung von {start} bis {end} ist niemand gekommen.'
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

//Constants shared by the Room_Usage modules

//The name is the key in Room_Usage_Storage, so detectMacroName only accepts plain names (else the shipped name is used)
const macroName = detectMacroName('Room_Usage');

const STORAGE_MACRO = 'Room_Usage_Storage';
const STORAGE_TEMPLATE = `var memory = {
	"./_$Info": "Storage of the Room_Usage macro, do not edit"
}`;

const STATE_KEY = 'state';
const READ_TIMEOUT_MS = 15000;
//One sample a minute
const SAMPLE_MS = 60000;
//A waiting message is dropped after this long
const OUTBOX_TTL_MS = 24 * 3600000;
//A stored interval older than this many intervals at the start is closed as it is (or dropped), not continued
const STALE_INTERVALS = 2;
//The macro was watching without a gap if it was last seen at most the storage period plus this long before the start
const WATCH_GAP_EXTRA_MS = 150000;
//A sample stands for the time since the previous one, at most this long (a downtime is not counted)
const MAX_WEIGHT_MS = 90000;
//The state is stored at least this many minutes apart (and at most every third of an interval), besides the moments that matter
const MIN_PERSIST_MINUTES = 5;
//A booking longer than this (an all-day booking) gets no no-show notice
const MAX_BOOKING_MS = 12 * 3600000;
//A change of the state occupied is published when it has lasted this long
const OCCUPIED_HOLD_MS = 30000;
//The state is stored after a send had this long to reach the outbox
const SEND_GRACE_MS = 3000;

const STATUS_PATHS = {
  presence: 'RoomAnalytics PeoplePresence',
  people: 'RoomAnalytics PeopleCount Current',
  noise: 'RoomAnalytics AmbientNoise Level A',
  calls: 'SystemUnit State NumberOfActiveCalls'
};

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

const KEYS = ['targets', 'allowHttp', 'intervalMinutes', 'metrics', 'noShow', 'publishOccupied', 'language', 'texts'];

const GROUPS = {
  metrics: {
    presence: { fallback: true, rule: flagRule },
    peopleCount: { fallback: true, rule: flagRule },
    ambientNoise: { fallback: true, rule: flagRule },
    inCall: { fallback: true, rule: flagRule },
    booked: { fallback: true, rule: flagRule }
  },
  noShow: {
    enabled: { fallback: false, rule: flagRule },
    afterMinutes: { fallback: 10, rule: wholeRule(1, 120) }
  }
};

function checkConfig(log) {
  const warn = configWarn(log);

  warnUnknownKeys(config, KEYS, warn, 'Room_Usage');
  checkTargets(config, log);
  for (const name of Object.keys(GROUPS)) {
    checkGroup(config, name, GROUPS[name], { warn, macro: 'Room_Usage' });
  }
  //A divisor of 60: the interval boundaries stay on the clock when the UTC offset changes by an hour (daylight saving)
  const INTERVALS = [5, 10, 12, 15, 20, 30, 60];
  if (!INTERVALS.includes(config.intervalMinutes)) {
    warn(`intervalMinutes must be one of ${INTERVALS.join(', ')}, 15 is used`);
    config.intervalMinutes = 15;
  }
  if (typeof config.publishOccupied !== 'boolean') {
    warn('publishOccupied must be true or false, true is used');
    config.publishOccupied = true;
  }
  checkLanguageAndTexts(config, warn);
}

//The status values of the room: probed once, read every sample and watched for changes

//ASSUMPTION, to verify on a device: Status RoomAnalytics PeopleCount Current is a number as text, -1 (or empty) when it is not known
function parseNumber(value) {
  if (value === undefined || value === null || String(value).trim() === '') {
    return undefined;
  }
  const number = Number(value);
  return Number.isFinite(number) ? number : undefined;
}

const parsers = {
  //ASSUMPTION, to verify on a device: Status RoomAnalytics PeoplePresence is 'Yes' or 'No' (and only filled with presence detection on)
  presence: parsePresence,
  people: (value) => {
    const number = parseNumber(value);
    return number === undefined || number < 0 ? undefined : number;
  },
  //ASSUMPTION, to verify on a device: Status RoomAnalytics AmbientNoise Level A is the noise level in dBA as a number as text
  noise: parseNumber,
  calls: (value) => {
    const number = parseNumber(value);
    return number === undefined ? undefined : number > 0;
  }
};

//needed: { presence, people, noise, calls } booleans, which of them are looked at
function createSensors({ needed, caps, log, onEvent }) {
  const names = Object.keys(STATUS_PATHS).filter((name) => needed[name]);
  const noted = new Set();
  let hinted = false;
  const watched = new Set();

  //true when the device has the status; a probe that is not sure counts as false for now and is asked again
  async function available(name) {
    const probe = await caps.probeStatus(STATUS_PATHS[name]);
    if (!probe.value && probe.definitive && !noted.has(name)) {
      noted.add(name);
      log.info({ 'Message': `Status ${STATUS_PATHS[name]} is not available on this device, it is left out`, 'Associated_Function': 'available()' });
    }
    return probe.value;
  }

  async function readOne(name) {
    if (!await available(name)) {
      return undefined;
    }
    ensureWatch(name);
    const path = STATUS_PATHS[name];
    const raw = await attempt('read()', `Reading Status ${path}`, () => withTimeout(xapi.status.get(path), READ_TIMEOUT_MS, `Status ${path}`));
    const value = parsers[name](raw);
    //ASSUMPTION, to verify on a device: outside a call the count may stay unknown (-1) unless Configuration RoomAnalytics PeopleCountOutOfCall is On
    if (name === 'people' && value === undefined && raw !== undefined && !hinted) {
      hinted = true;
      log.info({
        'Message': 'The people count is not known (-1). Outside of calls it may need Configuration RoomAnalytics PeopleCountOutOfCall: On; this macro does not change any setting',
        'Associated_Function': 'readOne()'
      });
    }
    return value;
  }

  //{ presence, people, noise, calls }: a value is undefined when it is missing or not known
  async function read() {
    const values = await Promise.all(names.map((name) => readOne(name)));
    const result = {};
    names.forEach((name, index) => { result[name] = values[index]; });
    return result;
  }

  //Registers the listener of a status once. A status whose probe was not sure at the start is registered by the first read that finds it
  //ASSUMPTION, to verify on a device: these statuses report a change as a status event with the new value (without it the sample
  //of the next minute still sees the change)
  function ensureWatch(name) {
    if (name === 'noise' || watched.has(name)) {
      return;
    }
    watched.add(name);
    listen(xapi.Status, STATUS_PATHS[name].split(' '), guarded(log, `Handling Status ${STATUS_PATHS[name]}`, (value) => {
      const parsed = parsers[name](value);
      if (parsed !== undefined) {
        onEvent(name, parsed);
      }
    }), log);
  }

  //Watches what is available now (onEvent(name, value) for presence, people and calls, not for the noise, which changes all the time)
  async function watch() {
    for (const name of names) {
      if (await available(name)) {
        ensureWatch(name);
      }
    }
  }

  return { read, watch };
}

//Widget events and values of UI extensions: dispatch by exact id, cached SetValue and a guard against slider feedback

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

//The figures of one interval. An interval starts on a wall-clock boundary (15 minutes: :00, :15, :30, :45). A sample counts for the time
//since the previous sample (at most 90 s), so the minutes are real minutes and a downtime is not counted. Times are in milliseconds,
//plain numbers only, so the aggregate can be stored as it is

const MINUTE_MS$1 = 60000;
//A stored number beyond this is not a time (the range of a Date)
const MAX_ABS = 8.64e15;
const round1 = (n) => Math.round(n * 10) / 10;
const minutes = (ms) => round1(ms / MINUTE_MS$1);

const NUMBERS = [
  'from', 'end', 'samples', 'w', 'occ', 'occN', 'call', 'callN', 'booked', 'bookedN',
  'pSum', 'pW', 'pN', 'pMax', 'nSum', 'nW', 'nN', 'nMax'
];

//The start of the interval that contains now (counted from local midnight)
function intervalStart(now, intervalMs) {
  const offset = new Date(now).getTimezoneOffset() * MINUTE_MS$1;
  return Math.floor((now - offset) / intervalMs) * intervalMs + offset;
}

function newAggregate(from) {
  return {
    from, end: from, samples: 0, w: 0,
    occ: 0, occN: 0, call: 0, callN: 0, booked: 0, bookedN: 0,
    pSum: 0, pW: 0, pN: 0, pMax: -1, nSum: 0, nW: 0, nN: 0, nMax: 0
  };
}

//sample: { occupied, people, noise, call, booked }; a value that is not known (or not wanted) is undefined and not counted.
//ms: the time the sample stands for (nothing happens for 0), end: the end of that time
function addSample(agg, sample, ms, end) {
  if (!(ms > 0)) {
    return;
  }
  agg.samples++;
  agg.w += ms;
  agg.end = Math.max(agg.end, end);
  if (typeof sample.occupied === 'boolean') {
    agg.occN++;
    agg.occ += sample.occupied ? ms : 0;
  }
  if (typeof sample.call === 'boolean') {
    agg.callN++;
    agg.call += sample.call ? ms : 0;
  }
  if (typeof sample.booked === 'boolean') {
    agg.bookedN++;
    agg.booked += sample.booked ? ms : 0;
  }
  if (Number.isFinite(sample.people) && sample.people >= 0) {
    agg.pN++;
    agg.pW += ms;
    agg.pSum += sample.people * ms;
    agg.pMax = Math.max(agg.pMax, sample.people);
  }
  if (Number.isFinite(sample.noise)) {
    agg.nMax = agg.nN === 0 ? sample.noise : Math.max(agg.nMax, sample.noise);
    agg.nN++;
    agg.nW += ms;
    agg.nSum += sample.noise * ms;
  }
}

//A count between two samples (from an event) can raise the maximum
function notePeak(agg, people) {
  if (Number.isFinite(people) && people >= 0) {
    agg.pMax = Math.max(agg.pMax, people);
  }
}

//The event that is sent; a figure without a single value is left out. intervalId is the start of the interval: a receiver that gets a
//message twice (a send that was repeated after a restart) keeps one per intervalId. The xxxSamples are the denominators of each figure
function toFields(agg) {
  const start = new Date(agg.from).toISOString();
  const fields = {
    type: 'room-usage', intervalId: start, from: start, to: new Date(agg.end).toISOString(),
    samples: agg.samples, observedMinutes: minutes(agg.w)
  };
  if (agg.occN > 0) {
    fields.occupiedMinutes = minutes(agg.occ);
    fields.occupiedSamples = agg.occN;
  }
  if (agg.pMax >= 0) {
    fields.peopleMax = agg.pMax;
  }
  if (agg.pN > 0) {
    fields.peopleAvg = round1(agg.pSum / agg.pW);
    fields.peopleSamples = agg.pN;
  }
  if (agg.nN > 0) {
    fields.noiseAvg = round1(agg.nSum / agg.nW);
    fields.noiseMax = round1(agg.nMax);
    fields.noiseSamples = agg.nN;
  }
  if (agg.callN > 0) {
    fields.inCallMinutes = minutes(agg.call);
    fields.inCallSamples = agg.callN;
  }
  if (agg.bookedN > 0) {
    fields.bookedMinutes = minutes(agg.booked);
    fields.bookedSamples = agg.bookedN;
  }
  return fields;
}

//A stored aggregate, or undefined when it is not usable
function sanitizeAggregate(value) {
  if (!isPlainObject(value) || !NUMBERS.every((key) => Number.isFinite(value[key]) && Math.abs(value[key]) < MAX_ABS)) {
    return undefined;
  }
  const agg = {};
  for (const key of NUMBERS) {
    agg[key] = value[key];
  }
  return agg.samples >= 0 && agg.end >= agg.from && agg.w >= 0 ? agg : undefined;
}

//One sample a minute: the figures of the interval, the state "occupied" on the bus and the no-show notice. The state is kept in memory
//and stored when it matters (an interval closed, a no-show sent, the first sign of somebody during a booking) and otherwise every few
//minutes, so a restart of the macro continues close to where it was without a write every minute

const MINUTE_MS = 60000;
const pad = (n) => (n < 10 ? '0' : '') + n;
const clock = (ms) => `${pad(new Date(ms).getHours())}:${pad(new Date(ms).getMinutes())}`;
const time = (value, fallback) => (Number.isFinite(value) && Math.abs(value) < 8.64e15 ? value : fallback);

//true when somebody is there, false only when presence or the people count is known and says empty. A call can only prove somebody
//is there (a room without a call is not empty), so a device with calls only has no "empty"; undefined when it is not known
function occupiedOf(presence, people, calls) {
  if (presence === true || people > 0 || calls === true) {
    return true;
  }
  return presence === false || people === 0 ? false : undefined;
}

function createTracker({ storage, delivery, i18n, sensors, bus, device, refreshBookings, log }) {
  const intervalMs = config.intervalMinutes * MINUTE_MS;
  const persistMs = Math.max(MIN_PERSIST_MINUTES, Math.ceil(config.intervalMinutes / 3)) * MINUTE_MS;
  const keyOf = (booking) => String(booking.start);
  let state;
  let latest = {};
  let bookingList = [];
  let bookingsKnown = false;
  let bookingsVersion = 0;
  let published;
  let pending;
  let lastWrite = 0;
  let writeFailing = false;
  let judgeNoted = false;
  let forceWrite = false;

  //lastSeen: the time of the last sample, 0 when there is none to measure from
  function freshState(now) {
    return { agg: newAggregate(intervalStart(now, intervalMs)), lastPresence: now, lastCall: 0, lastSeen: 0, watchFrom: now, noShow: [] };
  }
  state = freshState(Date.now());

  //Sends a message without waiting for it; the delivery keeps what it cannot send now. Without a target the figures go to the log.
  //Resolves when the delivery is done, never rejects
  function send(message, what) {
    return delivery.send(message, device).then((result) => {
      if (result === 'none') {
        log.info({ 'Message': `${what} (no target): ${JSON.stringify(message.fields)}`, 'Associated_Function': 'send()' });
      } else {
        log.debug({ 'Message': `${what}: ${result}`, 'Associated_Function': 'send()' });
      }
    }).catch((e) => log.error({ 'Error': e, 'Message': `Sending the ${what} failed`, 'Associated_Function': 'send()' }));
  }

  function sendUsage(agg) {
    const fields = toFields(agg);
    return send({
      title: i18n.t('usageTitle'),
      text: i18n.t('usageText', { from: clock(agg.from), to: clock(agg.end), samples: fields.samples }),
      severity: 'info',
      fields
    }, 'room usage');
  }

  function sendNoShow(booking) {
    return send({
      title: i18n.t('noShowTitle'),
      text: i18n.t('noShowText', { start: clock(booking.start), end: clock(booking.end) }),
      severity: 'info',
      fields: { type: 'no-show', bookingStart: new Date(booking.start).toISOString(), bookingEnd: new Date(booking.end).toISOString() }
    }, 'no-show notice');
  }

  async function persist() {
    try {
      await storage.write(STATE_KEY, state);
      writeFailing = false;
    } catch (e) {
      if (!writeFailing) {
        writeFailing = true;
        log.warn({ 'Error': e, 'Message': 'The state could not be stored, a restart starts a new interval', 'Associated_Function': 'persist()' });
      }
    }
  }

  //Stores the state now, or when the storage period is over
  async function persistIf(now, force) {
    if (force || forceWrite || now - lastWrite >= persistMs) {
      forceWrite = false;
      lastWrite = now;
      await persist();
    }
  }

  //Reads the stored state. A running interval that is not on an interval boundary or is older than STALE_INTERVALS intervals is not
  //continued: it is sent as it is when it covers at least half an interval, else dropped. A younger one is continued (the gap is not
  //counted: observedMinutes says so). A stored state older than one sample sets lastPresence to now: after a restart a booking that
  //started meanwhile is not judged (no-show suppressed rather than invented)
  async function load() {
    const now = Date.now();
    let saved;
    try {
      saved = await storage.read(STATE_KEY);
    } catch (e) {
      if (!e || e.code !== 'NOT_FOUND') {
        log.warn({ 'Error': e, 'Message': 'The stored state could not be read, a new interval is started', 'Associated_Function': 'load()' });
      }
    }
    saved = isPlainObject(saved) ? saved : {};
    const seen = time(saved.lastSeen, undefined);
    const gap = seen === undefined || seen > now ? Infinity : now - seen;
    const next = freshState(now);
    next.lastPresence = gap > SAMPLE_MS ? now : time(saved.lastPresence, now);
    next.lastCall = gap > SAMPLE_MS ? 0 : time(saved.lastCall, 0);
    next.lastSeen = gap <= MAX_WEIGHT_MS ? seen : 0;
    const watchFrom = time(saved.watchFrom, undefined);
    next.watchFrom = watchFrom !== undefined && watchFrom <= now && gap <= persistMs + WATCH_GAP_EXTRA_MS ? watchFrom : now;
    next.noShow = Array.isArray(saved.noShow) ? saved.noShow.filter((key) => typeof key === 'string').slice(-20) : [];
    const agg = sanitizeAggregate(saved.agg);
    if (agg) {
      if (agg.from <= now && now - agg.from <= STALE_INTERVALS * intervalMs && intervalStart(agg.from, intervalMs) === agg.from) {
        next.agg = agg;
      } else if (agg.samples > 0 && agg.w * 2 >= intervalMs) {
        log.info({ 'Message': `The stored interval is old (${agg.samples} samples), it is sent as it is`, 'Associated_Function': 'load()' });
        sendUsage(agg);
      } else {
        log.info({ 'Message': `The stored interval is old and covers too little (${agg.samples} samples), it is dropped`, 'Associated_Function': 'load()' });
      }
    }
    state = next;
  }

  //The first sign of somebody during a booking that is still unjudged is stored at once: a restart must not turn it into a no-show
  function noteEvidence(now) {
    const before = Math.max(state.lastPresence, state.lastCall);
    if (latest.presence === true || latest.people > 0) {
      state.lastPresence = now;
    }
    if (latest.calls === true) {
      state.lastCall = now;
    }
    const after = Math.max(state.lastPresence, state.lastCall);
    if (after > before && bookingList.some((b) => b.start <= now && now < b.end && b.start > before && !state.noShow.includes(keyOf(b)))) {
      lastWrite = now;
      persist();
    }
  }

  function clearPending() {
    if (pending) {
      clearTimeout(pending.timer);
      pending = undefined;
    }
  }

  function confirm() {
    const wanted = pending.value;
    pending = undefined;
    if (occupiedOf(latest.presence, latest.people, latest.calls) === wanted && wanted !== published) {
      published = wanted;
      bus.publish(TOPICS.ROOM_OCCUPIED, { occupied: wanted });
    }
  }

  //Starts the bus with the first known state at once. A later change is published when it has lasted OCCUPIED_HOLD_MS
  function updateOccupied() {
    if (!bus) {
      return;
    }
    const occupied = occupiedOf(latest.presence, latest.people, latest.calls);
    if (occupied === undefined) {
      return;
    }
    if (published === undefined) {
      published = occupied;
      bus.retain(TOPICS.ROOM_OCCUPIED, () => ({ occupied: published === true }));
      bus.start();
    } else if (occupied === published) {
      clearPending();
    } else if (!pending || pending.value !== occupied) {
      clearPending();
      pending = { value: occupied, timer: setTimeout(confirm, OCCUPIED_HOLD_MS) };
    }
  }

  //Bookings where nobody was present and no call was made since the start, past afterMinutes. Once per start time (an extended
  //booking keeps its start), not for an all-day booking, not for one that started while the macro was not watching
  function candidates(now) {
    return bookingList.filter((booking) => !state.noShow.includes(keyOf(booking))
      && now >= booking.start + config.noShow.afterMinutes * MINUTE_MS && now < booking.end && booking.end - booking.start <= MAX_BOOKING_MS
      && state.watchFrom <= booking.start && state.lastPresence < booking.start && state.lastCall < booking.start);
  }

  //The bookings are listed again just before a message, so a booking that was cancelled or moved meanwhile gets none
  async function checkNoShow(now) {
    if (!config.noShow.enabled || !bookingsKnown) {
      return;
    }
    if (latest.presence === undefined && latest.people === undefined) {
      if (!judgeNoted) {
        judgeNoted = true;
        log.info({ 'Message': 'Neither presence nor a people count is available, no-shows cannot be told', 'Associated_Function': 'checkNoShow()' });
      }
      return;
    }
    if (candidates(now).length === 0) {
      return;
    }
    const version = bookingsVersion;
    try {
      await refreshBookings();
    } catch (e) {
      log.warn({ 'Error': e, 'Message': 'The bookings could not be listed again', 'Associated_Function': 'checkNoShow()' });
    }
    //No new list: the next sample tries again
    if (bookingsVersion === version) {
      return;
    }
    for (const booking of candidates(Date.now())) {
      if (state.noShow.includes(keyOf(booking))) {
        continue;
      }
      state.noShow.push(keyOf(booking));
      state.noShow = state.noShow.slice(-20);
      forceWrite = true;
      log.info({ 'Message': `No-show: nobody came to the booking of ${clock(booking.start)} to ${clock(booking.end)}`, 'Associated_Function': 'checkNoShow()' });
      sendNoShow(booking);
    }
  }

  function sampleOf(read, now) {
    const m = config.metrics;
    const sample = { occupied: occupiedOf(m.presence ? read.presence : undefined, m.peopleCount ? read.people : undefined, m.inCall ? read.calls : undefined) };
    if (m.peopleCount) {
      sample.people = read.people;
    }
    if (m.ambientNoise) {
      sample.noise = read.noise;
    }
    if (m.inCall) {
      sample.call = read.calls;
    }
    if (m.booked && bookingsKnown) {
      sample.booked = currentBooking(bookingList, now) !== undefined;
    }
    return sample;
  }

  async function tick() {
    const now = Date.now();
    latest = await sensors.read();
    noteEvidence(now);
    //A clock that went back starts a new interval without sending the old one
    if (now < state.agg.from || now < state.lastSeen) {
      state.agg = newAggregate(intervalStart(now, intervalMs));
      state.lastSeen = 0;
    }
    const weight = state.lastSeen > 0 ? Math.min(now - state.lastSeen, MAX_WEIGHT_MS) : 0;
    state.lastSeen = now;
    const sample = sampleOf(latest, now);
    const boundary = state.agg.from + intervalMs;
    let closed;
    if (now >= boundary) {
      //The sample stands for the time before it: the part before the boundary belongs to the closed interval, the rest to the new one
      closed = state.agg;
      addSample(closed, sample, clamp(boundary - (now - weight), 0, weight), Math.min(boundary, now));
      state.agg = newAggregate(intervalStart(now, intervalMs));
      addSample(state.agg, sample, clamp(now - state.agg.from, 0, weight), now);
    } else {
      addSample(state.agg, sample, clamp(now - state.agg.from, 0, weight), now);
    }
    const sending = closed && closed.samples > 0 ? sendUsage(closed) : undefined;
    await checkNoShow(now);
    updateOccupied();
    if (sending) {
      //Stored after the message had the time to reach the outbox: a crash in between repeats a message (same intervalId), never loses one
      await Promise.race([sending, sleep(SEND_GRACE_MS)]);
    }
    await persistIf(now, closed !== undefined);
  }

  //A change reported by the device between two samples
  function onEvent(name, value) {
    latest = { ...latest, [name]: value };
    noteEvidence(Date.now());
    if (name === 'people' && config.metrics.peopleCount) {
      notePeak(state.agg, value);
    }
    updateOccupied();
  }

  function setBookings(list) {
    bookingList = list;
    bookingsKnown = true;
    bookingsVersion++;
  }

  return { load, tick, onEvent, setBookings };
}

//Entry point: room usage figures (aggregates, no names) to a webhook, a no-show notice for bookings nobody attends, and room/occupied on the bus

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
  //logValues: false keeps what the storage holds (the figures that wait for delivery) out of the log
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
    log.warn({ 'Message': 'No notification target is configured, the figures are only written to the log', 'Associated_Function': 'init()' });
  }
  await step('The delivery', () => delivery.start());
  //Only the name and the product identify the device in a message: no IP address, no serial number
  const info = await step('The device info', () => collectDeviceInfo(), {});
  const device = {};
  for (const key of ['name', 'productId']) {
    if (info[key] !== undefined) {
      device[key] = info[key];
    }
  }

  const caps = createCapabilities();
  const m = config.metrics;
  const needed = {
    presence: m.presence || config.noShow.enabled || config.publishOccupied,
    people: m.peopleCount || config.noShow.enabled || config.publishOccupied,
    noise: m.ambientNoise,
    calls: m.inCall || config.noShow.enabled || config.publishOccupied
  };
  const bus = config.publishOccupied ? createBus({ from: macroName, log }) : undefined;
  let bookings;
  const sensors = createSensors({ needed, caps, log, onEvent: (name, value) => tracker.onEvent(name, value) });
  const tracker = createTracker({ storage, delivery, i18n, sensors, bus, device, refreshBookings: () => (bookings ? bookings.refresh() : undefined), log });
  //A stored state that cannot be used starts a new interval
  await step('The stored state', () => tracker.load());
  await step('The status events', () => sensors.watch());
  if (m.booked || config.noShow.enabled) {
    bookings = createBookings({
      log,
      onChange: (found) => tracker.setBookings(found.bookings),
      noCalendarMessage: 'Bookings List does not work on this device (no calendar?), bookedMinutes and the no-show notice are not available'
    });
    await step('The bookings', () => bookings.start());
  }
  await step('The first sample', () => tracker.tick());
  createScheduler({ log }).every({ name: 'sample', ms: SAMPLE_MS, fn: () => tracker.tick() });
  log.info(`Room_Usage is sampling every minute, a set of figures every ${config.intervalMinutes} minutes`);
}

init().catch((e) => log.error({ 'Error': e, 'Message': 'Room_Usage stopped working (fail-safe), nothing is measured', 'Associated_Function': 'init()' }));
