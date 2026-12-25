/********************************************************
Room_Usage 1-1-0

Room utilisation figures (aggregates, no names) for a Cisco RoomOS device, sent as JSON to a webhook (or Webex, Teams): every interval
(default 15 minutes) the minutes the room was occupied, the number of people (most and average), the ambient noise, the
minutes in a call and the minutes the room was booked. Optionally a booking that nobody attends gets a "no-show" notice (times only).
The state "occupied" is also published on the bus of the collection (topic room/occupied). Only counts and aggregates are
sent: no persons, no booking titles or organizers. The macro does not change any device setting and has no panel.

Changelog
1-1-0  The file holds no comments any more outside this header and the settings (smaller); Every target has its own
       queue, so one that is down does not hold up the others; a target with an id can move in the list; a redirect is
       not a delivery; Without a target, waiting messages are removed; The log says how to repair a damaged storage
       macro; A device that does not answer the language read no longer stops the start; the storage is also created
       when the list of macros failed at the start; A job is not lost when the clock is corrected after a boot; New
       option metrics.minPeople; people who come in after an interval count for the next one; A clock that is set back
       does not hold waiting messages; two targets with the same id each get their message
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
    // 0 to 10. A count of one or two can point to a single person. With 3, an interval with at most 2 people says "peopleBelow: 3"
    // instead of the figures. 0 = always the figures
    minPeople: 0,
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


Object.assign(config, {});


function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function hasOwn(obj, key) {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

const GET_TIMEOUT_MS = 15000;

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

function configNode(path) {
  return path.split(' ').reduce((node, part) => node[part], xapi.Config);
}

async function attempt(context, description, task) {
  try {
    return await task();
  } catch (e) {
    console.warn({ 'Error': e, 'Message': `${description} failed`, 'Associated_Function': context });
    return undefined;
  }
}

function getConfig(path, context) {
  return attempt(context, `Reading "${path}"`, () => withTimeout(configNode(path).get(), GET_TIMEOUT_MS, `Configuration ${path}`));
}


const STORAGE_MAX_LENGTH = 512 * 1024;
const STORAGE_TIMEOUT_MS = 15000;
const STORAGE_WRITE_ATTEMPTS = 3;
const PARSE_ATTEMPTS = 50;
const KEY_REGEX = /^[A-Za-z0-9_.$-]{1,128}$/;
const RESERVED_NAMES = ['__proto__', 'constructor', 'prototype'];

function storageError(message, code = 'STORAGE_ERROR') {
  const error = new Error(message);
  error.code = code;
  return error;
}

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
    }
    end = content.lastIndexOf('}', end - 1);
  }
  throw storageError(`${name} parse error: no JSON object found`);
}

function hasMacro(answer, name) {
  return Boolean(answer) && [].concat(answer.Macro || []).some(macro => macro && macro.Name === name);
}

function keyProblem(key) {
  if (typeof key !== 'string' || !KEY_REGEX.test(key) || RESERVED_NAMES.includes(key)) {
    return storageError(`Invalid storage key ${JSON.stringify(String(key)).slice(0, 140)}`, 'STORAGE_ERROR');
  }
  return null;
}

function createStorage({ storageMacro, template, localScript, legacyStorageMacro, logValues = true }) {
  if (RESERVED_NAMES.includes(localScript)) {
    throw new Error(`"${localScript}" cannot be used as a storage key`);
  }

  function getStorageMacro(args, name = storageMacro) {
    return withTimeout(xapi.Command.Macros.Macro.Get(args), STORAGE_TIMEOUT_MS, `Macros Macro Get ${name}`);
  }

  let listFailed = false;

  async function storageMissing(name = storageMacro) {
    const macros = await getStorageMacro(undefined, name).catch(() => undefined);
    listFailed = !macros;
    if (!macros || hasMacro(macros, name)) {
      return false;
    }
    return getStorageMacro({ Name: name }, name).then(answer => !hasMacro(answer, name), () => true);
  }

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
    try {
      return parseStore(content, name);
    } catch (e) {
      reportBroken(name, e);
      throw e;
    }
  }

  let brokenReported = false;
  function reportBroken(name, e) {
    if (name === storageMacro && !brokenReported) {
      brokenReported = true;
      console.error({ 'Error': e, 'Message': `${name} is damaged, so this macro can neither read nor store anything (a PIN stays locked). To repair it, delete ${name} in the Macro Editor and restart the macros; what it stored is lost`, 'Associated_Function': 'memLoadStore()' });
    }
  }

  async function loadOwnStore() {
    if (listFailed) {
      listFailed = false;
      await ensureStorage();
      if (legacyStorageMacro) {
        await migrateLegacyStorage((task) => task());
      }
      listFailed = false;
    }
    return memLoadStore();
  }

  function localEntry(store) {
    return hasOwn(store, localScript) ? store[localScript] : undefined;
  }

  function read(key) {
    const invalid = keyProblem(key);
    if (invalid) {
      return Promise.reject(invalid);
    }
    return memEnqueue(async () => {
      const store = await loadOwnStore();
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

  async function saveEntry(description, change, verify) {
    let lastError;
    for (let tries = 0; tries < STORAGE_WRITE_ATTEMPTS; tries++) {
      try {
        const store = await loadOwnStore();
        const local = isPlainObject(localEntry(store)) ? localEntry(store) : {};
        change(local);
        store[localScript] = local;
        const content = `var memory = ${JSON.stringify(store, null, 4)}`;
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

  async function migrateLegacyStorage(enqueue = memEnqueue) {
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
      listFailed = false;
      await enqueue(() => saveEntry('the migrated entry', (local) => {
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

const LEVELS = ['debug', 'info', 'warn', 'error'];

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


const pad$2 = (n) => (n < 10 ? '0' : '') + n;

function pick(table, key) {
  return table && hasOwn(table, key) && typeof table[key] === 'string' ? table[key] : undefined;
}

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

  function formatTime(date) {
    const d = toDate(date);
    return isNaN(d.getTime()) ? '' : `${pad$2(d.getHours())}:${pad$2(d.getMinutes())}`;
  }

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


function isMissing(e, pattern = /no match|not found|unknown/i) {
  return pattern.test(String(e && e.message !== undefined ? e.message : e));
}

function parsePresence(value) {
  return value === 'Yes' ? true : (value === 'No' ? false : undefined);
}


const PROBE_TIMEOUT_MS = 5000;
const MAX_SECOND_TRIES = 5;

function doc(path) {
  if (typeof xapi.doc !== 'function') {
    return Promise.reject(new Error('xapi.doc is not available'));
  }
  return withTimeout(Promise.resolve().then(() => xapi.doc(path)), PROBE_TIMEOUT_MS, `doc ${path}`);
}

function createCapabilities() {
  const cache = new Map();
  let secondTries = MAX_SECOND_TRIES;

  async function docTwice(path) {
    try {
      return await doc(path);
    } catch (e) {
      if (typeof xapi.doc !== 'function' || isMissing(e) || secondTries <= 0) {
        throw e;
      }
      secondTries--;
      try {
        return await doc(path);
      } catch (again) {
        secondTries = isMissing(again) ? secondTries : 0;
        throw again;
      }
    }
  }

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

  async function probe(docPath, get) {
    let docMissing;
    try {
      await doc(docPath);
      return { value: true, definitive: true };
    } catch (e) {
      docMissing = typeof xapi.doc !== 'function' || isMissing(e);
    }
    try {
      await withTimeout(Promise.resolve().then(get), PROBE_TIMEOUT_MS, `get ${docPath}`);
      return { value: true, definitive: true };
    } catch (e) {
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

  function hasCommand(path, options) {
    return commandProbe(path, options).then((result) => result.value);
  }

  function commandProbe(path, { fallback = true } = {}) {
    return detailed(`command ${path} ${fallback}`, async () => {
      if (typeof xapi.doc !== 'function') {
        return { value: fallback, definitive: true };
      }
      try {
        await docTwice(`Command ${path}`);
        return { value: true, definitive: true };
      } catch (e) {
        return { value: false, definitive: isMissing(e) };
      }
    });
  }

  function valueSpace(path) {
    return cached(`valuespace ${path}`, async () => {
      try {
        const space = (await docTwice(`Configuration ${path}`)).ValueSpace;
        if (space.type === 'Literal') {
          return { value: { type: 'Literal', values: [].concat(space.Value).map(String) }, definitive: true };
        }
        if (space.type === 'Integer' && isFinite(Number(space.Min)) && isFinite(Number(space.Max))) {
          return { value: { type: 'Integer', min: Number(space.Min), max: Number(space.Max) }, definitive: true };
        }
        return { value: undefined, definitive: true };
      } catch (e) {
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

  return {
    hasConfig, hasStatus, hasCommand, valueSpace, productPlatform,
    probeConfig: configProbe, probeStatus: statusProbe, probeCommand: commandProbe
  };
}


const METHODS = ['Get', 'Post', 'Put', 'Patch', 'Delete'];
const SHOWN_HEADERS = ['content-type', 'accept'];
const CONFIG_TIMEOUT_MS = 15000;
const DEVICE_TIMEOUT_MIN_S = 1;
const DEVICE_TIMEOUT_MAX_S = 30;
const TIMEOUT_MARGIN_MS = 5000;
const URL_REGEX = /[a-z][a-z0-9+.-]*:\/\/[^\s"'<>]*/gi;
const SCHEME_TOKEN_REGEX = /\b(Bearer|Basic|Token|Digest)\s+[^\s"',]+/gi;
const SECRET_HEADER_TEXT_REGEX = /\b(authorization|x-[\w-]*(?:key|token|secret|signature))\s*[:=]\s*\S+/gi;

function redactUrl(url) {
  const match = /^([a-z][a-z0-9+.-]*):\/\/([^/?#\s]*)/i.exec(String(url).trim());
  if (!match) {
    return '***';
  }
  const host = match[2].slice(match[2].lastIndexOf('@') + 1);
  return host ? `${match[1]}://${host}/…` : '***';
}

function redactHeaders(headers) {
  const result = {};
  for (const [name, value] of Object.entries(headers || {})) {
    result[name] = SHOWN_HEADERS.includes(name.toLowerCase()) ? value : '***';
  }
  return result;
}

function redactText(text) {
  return String(text)
    .replace(URL_REGEX, (found) => {
      const tail = /[.,;:!?)\]]*$/.exec(found)[0];
      return redactUrl(found.slice(0, found.length - tail.length)) + tail;
    })
    .replace(SCHEME_TOKEN_REGEX, '$1 ***')
    .replace(SECRET_HEADER_TEXT_REGEX, '$1: ***');
}

function isRetryable(result) {
  return Boolean(result) && !result.ok && (!result.status || result.status === 429 || result.status >= 500);
}

function normalizeMethod(method) {
  const text = String(method);
  const name = text.charAt(0).toUpperCase() + text.slice(1).toLowerCase();
  return METHODS.includes(name) ? name : undefined;
}

function createHttp({ log = createLogger('Http'), timeoutMs = 20000, retries = 2, backoffMs = [2000, 10000], maxPending = 20 } = {}) {
  let tail = Promise.resolve();
  let pending = 0;

  async function attemptOnce(method, url, headers, body, allowInsecure) {
    const params = {
      Url: url,
      Header: Object.entries(headers).map(([name, value]) => `${name}: ${value}`),
      AllowInsecureHTTPS: allowInsecure ? 'True' : 'False',
      Timeout: Math.min(DEVICE_TIMEOUT_MAX_S, Math.max(DEVICE_TIMEOUT_MIN_S, Math.ceil(timeoutMs / 1000))),
      ResultBody: 'PlainText'
    };
    const send = method === 'Get' || method === 'Delete'
      ? () => xapi.Command.HttpClient[method](params)
      : () => xapi.Command.HttpClient[method](params, typeof body === 'string' || body === undefined ? body : JSON.stringify(body));
    try {
      const answer = await withTimeout(send(), timeoutMs + TIMEOUT_MARGIN_MS, `HttpClient ${method}`);
      const status = Number(answer && answer.StatusCode) || 200;
      if (status >= 300) {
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

function createOutbox({ http, storage, key = 'outbox', max = 20, maxBytes = 64000, retryMs = 300000, ttlMs, onResult, resolve = (item) => item, laneOf = () => '', log = createLogger('Outbox') }) {
  let items = [];
  let loaded = false;
  let timer;
  const paused = new Map();
  let sequence = 0;
  const sentUnloaded = new Set();
  let ops = Promise.resolve();
  let flushing;
  let dirty = false;
  let forced = new Set();

  function enqueueOp(task) {
    const result = ops.then(task);
    ops = result.catch(() => { });
    return result;
  }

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

  const restOf = ({ due, wait }) => {
    const rest = due - Date.now();
    return rest > wait ? 0 : Math.max(0, rest);
  };
  const isDue = (lane) => !paused.has(lane) || restOf(paused.get(lane)) === 0;

  function arm() {
    clearTimeout(timer);
    timer = undefined;
    if (paused.size > 0) {
      timer = setTimeout(() => {
        timer = undefined;
        run();
      }, Math.min(...[...paused.values()].map(restOf)));
    }
  }

  function pause(lane) {
    if (!isDue(lane)) {
      return;
    }
    const cycles = (paused.has(lane) ? paused.get(lane).cycles : 0) + 1;
    const wait = typeof retryMs === 'function' ? retryMs(cycles) : retryMs;
    paused.set(lane, { cycles, wait, due: Date.now() + wait });
  }

  function nextItem(tried, force) {
    const open = items.filter((item) => !tried.has(laneOf(item)) && (force === true || force.has(laneOf(item)) || isDue(laneOf(item))));
    return open.find((item) => !paused.has(laneOf(item))) || open[0];
  }

  async function flushItems(force, tried) {
    await enqueueOp(load);
    await expire();
    for (let head = nextItem(tried, force); head !== undefined; head = nextItem(tried, force)) {
      const lane = laneOf(head);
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
        tried.add(lane);
        pause(lane);
        log.warn({ 'Message': `${size(lane)} request(s) stay in the outbox, next try in ${restOf(paused.get(lane))} ms`, 'Associated_Function': 'flush()' });
        continue;
      }
      paused.delete(lane);
      if (!result.ok) {
        log.error({ 'Message': `Request to ${redactUrl(request.url)} dropped: status ${result.status}, ${result.error}`, 'Associated_Function': 'flush()' });
      }
      await removeSent(head, result.ok ? 'sent' : 'refused');
    }
    for (const lane of [...paused.keys()]) {
      if (size(lane) === 0) {
        paused.delete(lane);
      }
    }
  }

  async function runFlush() {
    const tried = new Set();
    const isOpen = (item) => !tried.has(laneOf(item)) && (forced.has(laneOf(item)) || isDue(laneOf(item)));
    try {
      do {
        const force = forced;
        dirty = false;
        forced = new Set();
        if (force === true) {
          tried.clear();
        }
        await flushItems(force, tried);
      } while (dirty && (forced === true || items.some(isOpen)));
    } catch (e) {
      log.error({ 'Error': e, 'Message': 'Flushing the outbox failed', 'Associated_Function': 'flush()' });
      items.forEach((item) => { if (!paused.has(laneOf(item))) { pause(laneOf(item)); } });
    } finally {
      forced = new Set();
      flushing = undefined;
      arm();
    }
  }

  function run() {
    if (flushing) {
      dirty = true;
      return flushing;
    }
    flushing = runFlush();
    return flushing;
  }

  function flush(lanes) {
    if (lanes === undefined) {
      forced = true;
    } else if (forced !== true) {
      lanes.forEach((lane) => forced.add(lane));
    }
    return run();
  }

  function retryNow() {
    if (flushing) {
      return flushing.then(retryNow);
    }
    paused.clear();
    return flush();
  }

  const size = (lane) => (lane === undefined ? items : items.filter((item) => laneOf(item) === lane)).length;

  function nextRetryAt(lane) {
    const dues = [...paused].filter(([name]) => lane === undefined || name === lane).map(([, state]) => state.due);
    return dues.length > 0 ? Math.min(...dues) : undefined;
  }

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
    if (queued && isDue(laneOf(request))) {
      run();
    }
    return queued;
  }

  return {
    enqueue,
    flush,
    flushDue: run,
    retryNow,
    size,
    has: (id) => items.some((item) => item.id === id),
    nextRetryAt,
    setResolve: (fn) => { resolve = fn; }
  };
}

function hashText(text) {
  const str = String(text);
  let hash = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}


const READ_TIMEOUT_MS$1 = 15000;
const WEBEX_URL$1 = 'https://webexapis.com/v1/messages';
const JSON_HEADER = { 'Content-Type': 'application/json' };
const MAX_TITLE_LENGTH = 200;
const MAX_TEXT_LENGTH$1 = 2000;
const MAX_FIELD_TITLE_LENGTH = 100;
const MAX_FIELD_VALUE_LENGTH = 300;
const MAX_DEVICE_LENGTH = 300;
const MAX_BODY_LENGTH = 8000;
const MARKDOWN_REGEX = /[\\`*_~[\]()#|<>!]/g;

async function readValue(read) {
  try {
    const value = await withTimeout(read(), READ_TIMEOUT_MS$1, 'Reading device info');
    return value === undefined || value === null || String(value) === '' ? undefined : String(value);
  } catch {
    return undefined;
  }
}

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

function truncate(text, max) {
  const value = String(text);
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

function escapeMarkdown(text) {
  return String(text).replace(MARKDOWN_REGEX, '\\$&');
}

function deviceSummary(device) {
  return truncate([device.name, device.productId, device.softwareVersion, device.ip].filter(Boolean).join(', '), MAX_DEVICE_LENGTH);
}

function factsOf(fields) {
  return Object.entries(fields).map(([title, value]) => ({ title: escapeMarkdown(title), value: escapeMarkdown(value) }));
}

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

const isContentType = (name) => String(name).toLowerCase() === 'content-type';
const withoutContentType = (headers) => Object.fromEntries(Object.entries(headers || {}).filter(([name]) => !isContentType(name)));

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

function hostOf$1(url) {
  const match = typeof url === 'string' ? /^[a-z][a-z0-9+.-]*:\/\/(?:[^/?#@]*@)?([^/?#:]*)/i.exec(url) : null;
  return match ? match[1].toLowerCase() : '';
}

function fingerprint(target, index) {
  return hashText(JSON.stringify([target.type, target.id ?? index, hostOf$1(target.url), target.roomId, target.toPersonEmail]));
}

function createNotifier({ http, outbox, targets = [], deviceInfo, log = createLogger('Notify') }) {
  const reported = new Set();
  const list = targets || [];
  const checks = [];
  list.forEach((target, index) => {
    let check = target && fingerprint(target, index);
    while (target && checks.includes(check)) {
      check += '+';
    }
    checks[index] = check;
  });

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

  function resolveStored(item) {
    const target = item && item.check !== undefined ? list[checks.indexOf(item.check)] : undefined;
    const kind = target && TARGETS[target.type];
    if (!kind) {
      return null;
    }
    const endpoint = kind.endpoint(target);
    return typeof endpoint === 'string' ? null : { method: 'Post', ...endpoint, body: item.body, lane: item.check };
  }

  if (outbox && typeof outbox.setResolve === 'function') {
    outbox.setResolve(resolveStored);
  }

  async function deliver(index, target, endpoint, body) {
    if (outbox) {
      return Boolean(await outbox.enqueue({ check: checks[index], body }));
    }
    return (await http.request({ method: 'Post', ...endpoint, body })).ok;
  }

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


function listen(root, path, handler, log) {
  try {
    path.reduce((node, part) => node[part], root).on(handler);
  } catch (e) {
    log.warn({ 'Error': e, 'Message': `Cannot watch ${path.join(' ')}`, 'Associated_Function': 'listen()' });
  }
}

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

function createStep(log) {
  return async (what, task, fallback) => {
    try {
      return await task();
    } catch (e) {
      log.error({ 'Error': e, 'Message': `${what} failed to start, the rest keeps working`, 'Associated_Function': 'step()' });
      return fallback;
    }
  };
}


const TARGET_TYPES = ['webhook', 'webex', 'teams'];
const WEBEX_URL = 'https://webexapis.com/v1/messages';
const EMPTY = 'empty';
const BACKOFF_MS = [300000, 900000, 3600000];
const HOUR_MS$1 = 3600000;

const isText = (value) => typeof value === 'string' && value.trim() !== '';
const backoff = (cycles) => BACKOFF_MS[Math.min(Math.max(cycles, 1), BACKOFF_MS.length) - 1];
const hostOf = (url) => redactUrl(url).replace(/\/…$/, '');
const pad$1 = (n) => (n < 10 ? '0' : '') + n;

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

function setupUrl(targets) {
  const urls = targets.map((target) => (target.type === 'webex' ? WEBEX_URL : target.url));
  return urls.find((url) => /^http:\/\//i.test(url)) || urls[0];
}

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

function createDelivery({ config, storage, log, outboxKey = 'outbox', ttlMs, retryMs = backoff }) {
  const targets = config.targets;
  const failing = new Map();
  let device = {};
  let chain = Promise.resolve();
  let sequence = 0;
  let mine = [];
  const watching = new Set();
  const outcomes = new Map();

  const http = createHttp({ log: demote(log, () => true) });
  const setup = createHttp({ log });

  function note(result, lane, url) {
    const now = Date.now();
    const state = failing.get(lane);
    if (result.ok) {
      if (state) {
        failing.delete(lane);
        log.info({ 'Message': `Delivery to ${hostOf(url)} works again: ${Math.max(1, outbox.size(lane))} waiting message(s) delivered after ${Math.max(1, Math.round((now - state.since) / 60000))} min`, 'Associated_Function': 'delivery()' });
      }
    } else if (isRetryable(result)) {
      if (!state) {
        failing.set(lane, { since: now, lastHourly: now });
        log.warn({ 'Message': `Delivery to ${hostOf(url)} failed (${result.error}): ${outbox.size(lane)} message(s) waiting, next retry in ${Math.round(retryMs(1) / 60000)} min`, 'Associated_Function': 'delivery()' });
      } else if (now - state.lastHourly >= HOUR_MS$1) {
        state.lastHourly = now;
        const since = new Date(state.since);
        log.warn({ 'Message': `${outbox.size(lane)} message(s) waiting since ${pad$1(since.getHours())}:${pad$1(since.getMinutes())}`, 'Associated_Function': 'delivery()' });
      }
    }
  }

  const sender = {
    request: async ({ lane, ...request }) => {
      const result = await http.request({ ...request, allowHttp: config.allowHttp === true, retries: failing.has(lane) ? 0 : undefined });
      note(result, lane, request.url);
      return result;
    }
  };
  const outbox = createOutbox({
    http: sender,
    storage,
    key: outboxKey,
    retryMs,
    ttlMs,
    laneOf: (item) => item.check,
    onResult: ({ item, outcome }) => {
      if (watching.has(item.id)) {
        outcomes.set(item.id, outcome);
      }
    },
    log: demote(log, (entry) => /stay in the outbox/.test(String(entry && entry.Message)))
  });
  const tracked = {
    setResolve: (fn) => outbox.setResolve(fn),
    enqueue: async (item) => {
      sequence++;
      const id = `m${Date.now().toString(36)}-${sequence}`;
      watching.add(id);
      mine.push({ id, lane: item.check });
      return outbox.enqueue({ ...item, id });
    }
  };
  const notifier = createNotifier({ http: sender, outbox: tracked, targets, deviceInfo: async () => device, log });

  async function flushFor(lanes, maxWaitMs) {
    if (!(maxWaitMs > 0)) {
      await outbox.flushDue();
      return;
    }
    let timer;
    const late = new Promise((resolve) => { timer = setTimeout(resolve, maxWaitMs); });
    await Promise.race([outbox.flush(lanes), late]);
    clearTimeout(timer);
  }

  async function deliver(message, deviceInfo, maxWaitMs) {
    if (targets.length === 0) {
      return 'none';
    }
    device = deviceInfo || await collectDeviceInfo();
    mine = [];
    const counts = await notifier.send(message);
    const items = mine;
    const ids = items.map((item) => item.id);
    mine = [];
    try {
      if (counts.sent === 0 || ids.length === 0) {
        return 'failed';
      }
      await flushFor(items.map((item) => item.lane), maxWaitMs);
      const states = ids.map((id) => (outbox.has(id) ? 'queued' : (outcomes.get(id) === 'sent' ? 'sent' : 'failed')));
      if (states.includes('queued')) {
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

  function send(message, deviceInfo, { maxWaitMs } = {}) {
    const run = chain.then(() => deliver(message, deviceInfo, maxWaitMs));
    chain = run.catch(() => { });
    return run.catch((e) => {
      log.error({ 'Error': e, 'Message': 'Sending the message failed', 'Associated_Function': 'send()' });
      return 'failed';
    });
  }

  async function start() {
    if (targets.length === 0) {
      await outbox.flush();
      return;
    }
    try {
      await setup.checkSetup(setupUrl(targets));
    } catch (e) {
      log.warn({ 'Error': e, 'Message': 'The HttpClient setup could not be checked', 'Associated_Function': 'start()' });
    }
    listen(xapi.Config, ['HttpClient', 'Mode'], (value) => {
      if (String(value).toLowerCase() === 'on') {
        log.info({ 'Message': `HttpClient Mode is On: ${outbox.size()} waiting message(s) are sent now`, 'Associated_Function': 'start()' });
        outbox.retryNow();
      }
    }, log);
    outbox.flush();
  }

  return { send, start, configured: targets.length > 0, waiting: () => outbox.size() };
}


const COMMAND_TIMEOUT_MS$1 = 15000;
const MAX_TEXT_LENGTH = 255;
const MAX_RECEIVED_LENGTH = 4096;
const QUERY_ANSWER_INTERVAL_MS = 1000;
const ENVELOPE_VERSION = 1;
const QUERY_TOPIC = '$query';

const TOPICS = {
  ROOM_OCCUPIED: 'room/occupied'};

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


const HOUR_MS = 3600000;
const POLL_MS = 900000;
const COMMAND_TIMEOUT_MS = 15000;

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

function currentBooking(bookings, now) {
  let found;
  for (const booking of bookings) {
    if (booking.start <= now && now < booking.end && (found === undefined || booking.end < found.end)) {
      found = booking;
    }
  }
  return found;
}

function followingBooking(bookings, current) {
  return nextBooking(bookings.filter((booking) => booking !== current && booking.end > current.end), current.start);
}

function nextBooking(bookings, from) {
  let found;
  for (const booking of bookings) {
    if (booking.start >= from && (found === undefined || booking.start < found.start)) {
      found = booking;
    }
  }
  return found;
}

function createBookings({
  log, onChange, days = 1, maxSleepMs = HOUR_MS, pollMs = POLL_MS, timeoutMs = COMMAND_TIMEOUT_MS,
  noCalendarMessage = 'Bookings List does not work on this device (no calendar?), the bookings are not available'
}) {
  let generation = 0;
  let wakeTimer;
  let pollTimer;
  let noted = false;

  async function list() {
    return parseBookings(await withTimeout(xapi.Command.Bookings.List({ Days: days }), timeoutMs, 'Bookings List'));
  }

  function sleep(mine, ms) {
    return setTimeout(() => {
      if (mine === generation) {
        refresh().catch((e) => log.error({ 'Error': e, 'Message': 'Looking at the bookings failed', 'Associated_Function': 'sleep()' }));
      }
    }, Math.min(maxSleepMs, Math.max(0, ms)));
  }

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
    const next = current !== undefined ? followingBooking(bookings, current) : nextBooking(bookings, now);
    const wake = current !== undefined ? current.end : (next !== undefined ? next.start : undefined);
    wakeTimer = sleep(mine, wake === undefined ? maxSleepMs : wake - now);
    pollTimer = sleep(mine, pollMs);
    log.debug({
      'Message': `Bookings: ${bookings.length} found, the current one ends ${current ? new Date(current.end).toISOString() : '-'}, the next one starts ${next ? new Date(next.start).toISOString() : '-'}`,
      'Associated_Function': 'refresh()'
    });
    await Promise.resolve().then(() => onChange({ bookings, current, next, now })).catch((e) => {
      log.error({ 'Error': e, 'Message': 'Handling the bookings failed', 'Associated_Function': 'refresh()' });
    });
  }

  async function start() {
    for (const name of ['Updated', 'Start', 'End']) {
      listen(xapi.Event, ['Bookings', name], guarded(log, `Handling Event Bookings ${name}`, () => refresh()), log);
    }
    await refresh();
  }

  return { start, refresh };
}


const TIME_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;
const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6];
const WEEKDAYS = [1, 2, 3, 4, 5];
const CLOCK_BACK_MS = 60000;
const DAY_MS = 86400000;

function parseTime(text) {
  if (typeof text !== 'string' || !TIME_REGEX.test(text)) {
    return null;
  }
  const [hours, minutes] = text.split(':').map(Number);
  return { hours, minutes };
}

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

  function atTime({ name, time, days = 'daily', fn }) {
    let lastRun = -Infinity;   // the target time that was handled last; a target never runs twice
    const plan = (from) => {
      if (lastRun - from.getTime() > DAY_MS) {
        lastRun = -Infinity;
      }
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
      const sleep = Math.max(1, Math.min(remaining, maxSleepMs, graceMs / 2));
      expected = Math.max(0, remaining - sleep);
      timer = setTimeout(check, sleep);
    };

    const check = async () => {
      if (cancelled) {
        return;
      }
      const late = Date.now() - target.getTime();
      if (late < 0) {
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

  function every({ name, ms, fn }) {
    if (!(Number.isFinite(ms) && ms > 0) || typeof fn !== 'function') {
      log.error({ 'Message': `Job "${name}" is not scheduled: invalid interval "${ms}" or function`, 'Associated_Function': 'every()' });
      return () => { };
    }
    let timer;
    let cancelled = false;

    let left = ms;   // what is still to wait before the next run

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


function detectMacroName(fallback, url) {
  const name = rawMacroName(url);
  return name !== undefined && /^[A-Za-z0-9_.-]{1,64}$/.test(name) && !RESERVED_NAMES.includes(name) ? name : fallback;
}

function rawMacroName(url) {
  try {
    const source = url !== undefined ? url : (typeof import.meta !== 'undefined' ? import.meta.url : undefined);
    return source ? decodeURIComponent(String(source).split(/[?#]/)[0].split('/').pop()).replace(/\.m?js$/i, '') || undefined : undefined;
  } catch {
    return undefined;
  }
}


const macroName = detectMacroName('Room_Usage');

const STORAGE_MACRO = 'Room_Usage_Storage';
const STORAGE_TEMPLATE = `var memory = {
	"./_$Info": "Storage of the Room_Usage macro, do not edit"
}`;

const STATE_KEY = 'state';
const READ_TIMEOUT_MS = 15000;
const SAMPLE_MS = 60000;
const OUTBOX_TTL_MS = 24 * 3600000;
const STALE_INTERVALS = 2;
const WATCH_GAP_EXTRA_MS = 150000;
const MAX_WEIGHT_MS = 90000;
const MIN_PERSIST_MINUTES = 5;
const MAX_BOOKING_MS = 12 * 3600000;
const OCCUPIED_HOLD_MS = 30000;
const SEND_GRACE_MS = 3000;

const STATUS_PATHS = {
  presence: 'RoomAnalytics PeoplePresence',
  people: 'RoomAnalytics PeopleCount Current',
  noise: 'RoomAnalytics AmbientNoise Level A',
  calls: 'SystemUnit State NumberOfActiveCalls'
};

const configWarn = (log, context = 'checkConfig()') => (message) => log.warn({ 'Message': message, 'Associated_Function': context });

const isWhole = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;

const flagRule = [(value) => typeof value === 'boolean', 'true or false'];
const wholeRule = (min, max) => [(value) => isWhole(value, min, max), `a whole number from ${min} to ${max}`];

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


const KEYS = ['targets', 'allowHttp', 'intervalMinutes', 'metrics', 'noShow', 'publishOccupied', 'language', 'texts'];

const GROUPS = {
  metrics: {
    presence: { fallback: true, rule: flagRule },
    peopleCount: { fallback: true, rule: flagRule },
    minPeople: { fallback: 0, rule: wholeRule(0, 10) },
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


function parseNumber(value) {
  if (value === undefined || value === null || String(value).trim() === '') {
    return undefined;
  }
  const number = Number(value);
  return Number.isFinite(number) ? number : undefined;
}

const parsers = {
  presence: parsePresence,
  people: (value) => {
    const number = parseNumber(value);
    return number === undefined || number < 0 ? undefined : number;
  },
  noise: parseNumber,
  calls: (value) => {
    const number = parseNumber(value);
    return number === undefined ? undefined : number > 0;
  }
};

function createSensors({ needed, caps, log, onEvent }) {
  const names = Object.keys(STATUS_PATHS).filter((name) => needed[name]);
  const noted = new Set();
  let hinted = false;
  const watched = new Set();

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
    if (name === 'people' && value === undefined && raw !== undefined && !hinted) {
      hinted = true;
      log.info({
        'Message': 'The people count is not known (-1). Outside of calls it may need Configuration RoomAnalytics PeopleCountOutOfCall: On; this macro does not change any setting',
        'Associated_Function': 'readOne()'
      });
    }
    return value;
  }

  async function read() {
    const values = await Promise.all(names.map((name) => readOne(name)));
    const result = {};
    names.forEach((name, index) => { result[name] = values[index]; });
    return result;
  }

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

  async function watch() {
    for (const name of names) {
      if (await available(name)) {
        ensureWatch(name);
      }
    }
  }

  return { read, watch };
}


const clamp = (value, min, max) => Math.min(max, Math.max(min, value));


const MINUTE_MS$1 = 60000;
const MAX_ABS = 8.64e15;
const round1 = (n) => Math.round(n * 10) / 10;
const minutes = (ms) => round1(ms / MINUTE_MS$1);

const NUMBERS = [
  'from', 'end', 'samples', 'w', 'occ', 'occN', 'call', 'callN', 'booked', 'bookedN',
  'pSum', 'pW', 'pN', 'pMax', 'nSum', 'nW', 'nN', 'nMax'
];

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

function notePeak(agg, people) {
  if (Number.isFinite(people) && people >= 0) {
    agg.pMax = Math.max(agg.pMax, people);
  }
}

function toFields(agg, minPeople = 0) {
  const start = new Date(agg.from).toISOString();
  const fields = {
    type: 'room-usage', intervalId: start, from: start, to: new Date(agg.end).toISOString(),
    samples: agg.samples, observedMinutes: minutes(agg.w)
  };
  if (agg.occN > 0) {
    fields.occupiedMinutes = minutes(agg.occ);
    fields.occupiedSamples = agg.occN;
  }
  const few = agg.pMax > 0 && agg.pMax < minPeople;
  if (few) {
    fields.peopleBelow = minPeople;
  } else if (agg.pMax >= 0) {
    fields.peopleMax = agg.pMax;
  }
  if (agg.pN > 0 && !few) {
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


const MINUTE_MS = 60000;
const pad = (n) => (n < 10 ? '0' : '') + n;
const clock = (ms) => `${pad(new Date(ms).getHours())}:${pad(new Date(ms).getMinutes())}`;
const time = (value, fallback) => (Number.isFinite(value) && Math.abs(value) < 8.64e15 ? value : fallback);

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
  let late;

  function freshState(now) {
    return { agg: newAggregate(intervalStart(now, intervalMs)), lastPresence: now, lastCall: 0, lastSeen: 0, watchFrom: now, noShow: [] };
  }
  state = freshState(Date.now());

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
    const fields = toFields(agg, config.metrics.minPeople);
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

  async function persistIf(now, force) {
    if (force || forceWrite || now - lastWrite >= persistMs) {
      forceWrite = false;
      lastWrite = now;
      await persist();
    }
  }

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

  function candidates(now) {
    return bookingList.filter((booking) => !state.noShow.includes(keyOf(booking))
      && now >= booking.start + config.noShow.afterMinutes * MINUTE_MS && now < booking.end && booking.end - booking.start <= MAX_BOOKING_MS
      && state.watchFrom <= booking.start && state.lastPresence < booking.start && state.lastCall < booking.start);
  }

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
    const known = latest;
    latest = await sensors.read();
    noteEvidence(now);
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
      closed = state.agg;
      const people = late ? late.before : known.people;
      const before = config.metrics.peopleCount && Number.isFinite(people) ? { ...sample, people } : sample;
      addSample(closed, before, clamp(boundary - (now - weight), 0, weight), Math.min(boundary, now));
      state.agg = newAggregate(intervalStart(now, intervalMs));
      if (late && config.metrics.peopleCount) {
        notePeak(state.agg, late.peak);
      }
      addSample(state.agg, sample, clamp(now - state.agg.from, 0, weight), now);
    } else {
      addSample(state.agg, sample, clamp(now - state.agg.from, 0, weight), now);
    }
    late = undefined;
    const sending = closed && closed.samples > 0 ? sendUsage(closed) : undefined;
    await checkNoShow(now);
    updateOccupied();
    if (sending) {
      await Promise.race([sending, sleep(SEND_GRACE_MS)]);
    }
    await persistIf(now, closed !== undefined);
  }

  function onEvent(name, value) {
    const now = Date.now();
    if (name === 'people') {
      if (now >= state.agg.from + intervalMs) {
        late = { before: late ? late.before : latest.people, peak: Math.max(late ? late.peak : -1, Number.isFinite(value) ? value : -1) };
      } else if (config.metrics.peopleCount) {
        notePeak(state.agg, value);
      }
    }
    latest = { ...latest, [name]: value };
    noteEvidence(now);
    updateOccupied();
  }

  function setBookings(list) {
    bookingList = list;
    bookingsKnown = true;
    bookingsVersion++;
  }

  return { load, tick, onEvent, setBookings };
}


const log = createLogger(macroName);

const step = createStep(log);

async function init() {
  checkConfig(log);
  const storage = createStorage({ storageMacro: STORAGE_MACRO, template: STORAGE_TEMPLATE, localScript: macroName, logValues: false });
  try {
    await storage.memoryInit();
  } catch (e) {
    log.error({ 'Error': e, 'Message': `${STORAGE_MACRO} is not available, nothing is kept across a restart`, 'Associated_Function': 'init()' });
  }
  const i18n = createI18n({ texts, overrides: config.texts, language: config.language });
  await step('The language', () => i18n.init());
  const delivery = createDelivery({ config, storage, log, ttlMs: OUTBOX_TTL_MS });
  if (!delivery.configured) {
    log.warn({ 'Message': 'No notification target is configured, the figures are only written to the log', 'Associated_Function': 'init()' });
  }
  await step('The delivery', () => delivery.start());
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
