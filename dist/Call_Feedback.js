/********************************************************
Call_Feedback 1-0-4

After a call, a short question on the screen of a Cisco RoomOS device: how were the audio and video quality (1 to 5)?
A poor rating can be followed by a second question for the kind of problem. The answer is sent without a name and goes as JSON to
a webhook (or Webex, or Microsoft Teams) with the rating, the length of the call and the room name; never a number, an
address or anything about the participants. At most one question per cooldown; none after a short call, during another
call, in standby, in USB mode or in privacy mode. An answer that cannot be delivered is kept and sent again later.
English and German texts.

Changelog
1-0-4  A number of active calls that reads as null counts as unknown
1-0-3  The configuration check and the alert use the shared helpers (no change in behaviour)
1-0-2  A query for a retained state (USB mode, privacy mode) that comes within a second of the last answer is answered once that second is over
       instead of being dropped, so a macro that starts after another one still learns the state
       Switching HttpClient Mode to On sends the waiting webhook messages at once instead of after the retry timer
1-0-1  Storage writes keep a copy of the value; a request is not sent twice after a failed read of the outbox; a content-type
       header of a webhook is replaced;
       a configuration block that lacks a setting no longer stops the macro (the default is used)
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
   Call_Feedback_Storage
   - Call_Feedback_Storage is created automatically when this script loads
   - It holds the time of the last question (cooldown) and answers that wait for delivery
********************************************************/
import xapi from 'xapi';

//Configuration that is edited on the device
//[Call_Feedback Configuration Start]************************/
const config = {
  // Where an answer goes. A list; the macro asks only when at least one target is usable. Types:
  //   { type: 'webhook', url: 'https://example.com/hook', headers: { 'Authorization': 'Bearer ...' } }  a generic JSON webhook
  //   { type: 'webex', token: '...', roomId: '...' }   (or toPersonEmail: 'name@example.com' instead of roomId)  a Webex bot message
  //   { type: 'teams', url: 'https://...' }            a Microsoft Teams Workflows (Power Automate) webhook
  // The url and the token are readable by everyone who can open this macro. A target may have an "id" (text or number): then it can
  // be moved in the list without the answers that wait for delivery being dropped. The placeholder below (an empty url) is no target
  targets: [
    { type: 'webhook', url: '', headers: {} }
  ],

  // false: only https URLs are used. true also allows http:// URLs (unencrypted, on a trusted network only; the device
  // setting HttpClient AllowHTTP must be True as well)
  allowHttp: false,

  // A call shorter than this many minutes (from connected to ended) is not asked about (0 to 1440)
  minCallMinutes: 5,

  // At most one question in this many minutes, also across a restart of the macro (0 to 10080)
  cooldownMinutes: 60,

  // The question comes this many seconds after the last call ended (0 to 60)
  askAfterSeconds: 2,

  // The question disappears without an answer after this many seconds; nothing is sent then (10 to 300)
  promptSeconds: 45,

  // true: a rating of 1 or 2 is followed by a second question for the kind of problem
  askProblem: true,

  // true: a short alert thanks for an answer
  thanks: true,

  // 'auto' follows the device UI language (German -> 'de', anything else -> 'en'); 'en' or 'de' forces one
  language: 'auto',

  // Overrides of single texts (keys: see the README), e.g.
  // texts: { en: { ratingTitle: 'How was it?' }, de: { ratingTitle: 'Wie war es?' } }
  texts: { en: {}, de: {} }
};
//[Call_Feedback Configuration End]************************/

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

//Messages between macros on the same device: a small JSON envelope sent with Message Send and received as a Message Send event

const COMMAND_TIMEOUT_MS$1 = 15000;
//The real limit of Message Send is unverified: 255 is a conservative value until it is checked on a device.
//A longer Text is not sent at all rather than cut or rejected by the device
const MAX_TEXT_LENGTH$1 = 255;
//Received texts above this are ignored before JSON.parse
const MAX_RECEIVED_LENGTH = 4096;
//A retained topic answers a query at most once in this time; a query inside it is answered once when it is over
const QUERY_ANSWER_INTERVAL_MS = 1000;
const ENVELOPE_VERSION = 1;
const QUERY_TOPIC = '$query';

const TOPICS = {
  USB_MODE: 'usb-mode/state',
  PRIVACY: 'privacy/state'};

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
      if (typeof text !== 'string' || text.length > MAX_TEXT_LENGTH$1) {
        log.warn({ 'Message': `Message for "${topic}" not sent: ${text && text.length} characters exceed ${MAX_TEXT_LENGTH$1}`, 'Associated_Function': 'publish()' });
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

//Default texts; single texts can be overridden in config.texts
const texts = {
  en: {
    ratingTitle: 'How was the call?',
    ratingText: 'Please rate the audio and video quality. Your answer is sent without your name or any call details.',
    rating1: '1 – very poor',
    rating2: '2 – poor',
    rating3: '3 – okay',
    rating4: '4 – good',
    rating5: '5 – very good',
    problemTitle: 'What was the problem?',
    problemText: 'Please choose what fits best.',
    problem1: 'Audio',
    problem2: 'Video',
    problem3: 'Connection',
    problem4: 'Content sharing',
    problem5: 'Other',
    alertTitle: 'Call feedback',
    alertThanks: 'Thank you for your feedback.',
    messageTitle: 'Call feedback'
  },
  de: {
    ratingTitle: 'Wie war der Anruf?',
    ratingText: 'Bitte bewerten Sie die Audio- und Videoqualität. Ihre Antwort wird ohne Ihren Namen und ohne Anrufdetails gesendet.',
    rating1: '1 – sehr schlecht',
    rating2: '2 – schlecht',
    rating3: '3 – mittelmäßig',
    rating4: '4 – gut',
    rating5: '5 – sehr gut',
    problemTitle: 'Was war das Problem?',
    problemText: 'Bitte wählen Sie, was am besten passt.',
    problem1: 'Audio',
    problem2: 'Video',
    problem3: 'Verbindung',
    problem4: 'Inhalte teilen',
    problem5: 'Sonstiges',
    alertTitle: 'Anruf-Feedback',
    alertThanks: 'Vielen Dank für Ihre Rückmeldung.',
    messageTitle: 'Anruf-Feedback'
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

//Constants shared by the Call_Feedback modules

//The name is the key in Call_Feedback_Storage, so detectMacroName only accepts plain names (else the shipped name is used)
const macroName = detectMacroName('Call_Feedback');

const STORAGE_MACRO = 'Call_Feedback_Storage';
const STORAGE_TEMPLATE = `var memory = {
	"./_$Info": "Storage of the Call_Feedback macro, do not edit"
}`;

//The FeedbackIds of the two questions; only the answer to the question that is open counts
const FB_RATING = 'prjCF_rating';
const FB_PROBLEM = 'prjCF_problem';
//The options of the problem question, in the order shown; the English word is what is sent
const PROBLEMS = ['audio', 'video', 'connection', 'sharing', 'other'];

const LAST_ASKED_KEY = 'lastAsked';
const COMMAND_TIMEOUT_MS = 15000;
//Delivering takes longer than this: the answer is queued and the delivery goes on in the background
const FLUSH_WAIT_MS = 12000;
//A waiting answer is dropped after this long
const OUTBOX_TTL_MS = 24 * 3600000;
const ALERT_SECONDS = 4;
//A Clear event this soon after a question was shown belongs to the question itself, not to a dismissal
const CLEAR_ECHO_MS = 500;
//The question is taken as unanswered this long after the device should have removed it
const PROMPT_SLACK_MS = 1000;
const BUS_QUERY_MS = 2000;
//A call longer than this is not plausible (the duration of the device is then ignored)
const MAX_CALL_SECONDS = 86400;
//The duration of the device may exceed the measured one by this much (seconds) before it is taken as implausible
const DURATION_TOLERANCE_SECONDS = 120;
//Looked at again this long after the device still counted a call or could not be read
const RECHECK_MS = 10000;

const configWarn = (log, context = 'checkConfig()') => (message) => log.warn({ 'Message': message, 'Associated_Function': context });

const isWhole = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;

function warnUnknownKeys(config, keys, warn, macro) {
  for (const key of Object.keys(config)) {
    if (!keys.includes(key)) {
      warn(`${key} is not an option of ${macro}, it is ignored`);
    }
  }
}

//rows: [[key, fallback], ...]
function checkFlags(config, rows, warn) {
  for (const [key, fallback] of rows) {
    if (typeof config[key] !== 'boolean') {
      warn(`${key} must be true or false, ${fallback} is used`);
      config[key] = fallback;
    }
  }
}

//rows: [[key, fallback, min, max], ...]
function checkNumbers(config, rows, warn) {
  for (const [key, fallback, min, max] of rows) {
    if (!isWhole(config[key], min, max)) {
      warn(`${key} must be a whole number from ${min} to ${max}, ${fallback} is used`);
      config[key] = fallback;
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
  'targets', 'allowHttp', 'minCallMinutes', 'cooldownMinutes', 'askAfterSeconds', 'promptSeconds', 'askProblem', 'thanks', 'language', 'texts'
];

function checkConfig(log) {
  const warn = configWarn(log);

  warnUnknownKeys(config, KEYS, warn, 'Call_Feedback');
  checkTargets(config, log);

  checkFlags(config, [['askProblem', true], ['thanks', true]], warn);
  checkNumbers(config, [
    ['minCallMinutes', 5, 0, 1440],
    ['cooldownMinutes', 60, 0, 10080],
    ['askAfterSeconds', 2, 0, 60],
    ['promptSeconds', 45, 10, 300]
  ], warn);
  checkLanguageAndTexts(config, warn);
}

//Helpers that many macros repeat (not in xapi.js, which USB Mode bundles whole)

//Resolves true when the command worked, false after a logged failure; label is what a timeout says
function runCommand(description, task, { context = 'runCommand()', timeoutMs = 15000, label = description } = {}) {
  return attempt(context, description, async () => {
    await withTimeout(task(), timeoutMs, label);
    return true;
  }).then(Boolean);
}

//Resolves true when the alert was shown; description is what the log says when it fails
function showAlert(title, text, seconds, context, description = 'Showing the alert') {
  return runCommand(description, () => xapi.Command.UserInterface.Message.Alert.Display({
    Title: title, Text: text, Duration: seconds
  }), { context, label: 'Alert Display' });
}

//Whether an error says that a path does not exist (pattern: how broad)
function isMissing(e, pattern = /no match|not found|unknown/i) {
  return pattern.test(String(e && e.message !== undefined ? e.message : e));
}

//A status read without an entry ("No match on address expression"): no call, an empty list
const isNoEntry = (e) => isMissing(e, /no match/i);

//Status Call as the calls that still exist (a single call may come as an object; an ended one is a ghost)
function liveCalls(answer) {
  const list = Array.isArray(answer) ? answer : (isPlainObject(answer) ? [answer] : []);
  return list.filter((call) => call && call.id !== undefined && call.ghost !== 'True');
}

//Follows the calls: which ones reached Connected, how long each lasted, and the longest connected call since the room was last idle.
//Only the id, the status and the ghost flag of a call are looked at; the other fields of the answer (number, address) are neither
//copied nor stored

//ASSUMPTION, to verify on a device: Status Call resolves with a list of { id, Status } (one object when there is a single call,
//an error "No match on address expression" or an empty answer without a call), Status is 'Connected' (or 'OnHold') once the call
//is up, and a call that ended is reported by the feedback with { id, ghost: 'True' }
const CONNECTED = ['Connected', 'OnHold'];
//ASSUMPTION, to verify on a device: CallIds are not reused within an uptime of the device (an ended call is remembered by its id
//for this long, so that a stale read of Status Call and the second report of the same end are recognized)
const GONE_MS = 60000;

//ASSUMPTION, to verify on a device: Event CallDisconnect has { CallId, Duration } with Duration in seconds
//(used only when it is a plausible number)
function normalize(answer) {
  return liveCalls(answer).map((call) => ({ id: String(call.id), connected: CONNECTED.includes(String(call.Status)) }));
}

function createCalls({ log }) {
  //id -> { connected (reached Connected), connectedAt (ms), exact (false when the call was already running at the first read) }
  const tracked = new Map();
  //id -> when it ended
  const gone = new Map();
  //The connected calls that ended since the session began: id -> { seconds, measured, exact, fromDevice }; undefined without one
  let session;
  const startListeners = [];
  const endListeners = [];
  //The first successful read of Status Call: the calls on it were running before the macro started
  let firstRead = true;
  let inFlight;
  let queued = false;

  const notify = (listeners) => {
    for (const fn of listeners) {
      try {
        fn();
      } catch (e) {
        log.error({ 'Error': e, 'Message': 'A call listener failed', 'Associated_Function': 'notify()' });
      }
    }
  };

  async function readCalls() {
    try {
      return normalize(await withTimeout(xapi.Status.Call.get(), COMMAND_TIMEOUT_MS, 'Status Call'));
    } catch (e) {
      //No call is answered with an error
      if (isNoEntry(e)) {
        return [];
      }
      log.debug({ 'Message': 'Status Call cannot be read, the calls stay as they are', 'Associated_Function': 'readCalls()' });
      return undefined;
    }
  }

  const plausible = (seconds) => Number.isFinite(seconds) && seconds >= 0 && seconds <= MAX_CALL_SECONDS;

  //Forgets ended calls that are older than GONE_MS
  function pruneGone(now) {
    for (const [id, at] of gone) {
      if (now - at > GONE_MS) {
        gone.delete(id);
      }
    }
  }

  //A device duration is believed when it is plausible and not far above the measured length (unless the measurement is not exact)
  const believable = (seconds, measured, exact) => plausible(seconds) && (measured === undefined || !exact || seconds <= measured + DURATION_TOLERANCE_SECONDS);

  //The second report of an end that was seen already: a duration of the device improves the length, as long as the session is open
  //(after the question was decided the session is gone and the late duration cannot help)
  function upgrade(id, durationSeconds) {
    const entry = session && session.calls.get(id);
    if (entry && !entry.fromDevice && believable(durationSeconds, entry.measured, entry.exact)) {
      entry.seconds = durationSeconds;
      entry.fromDevice = true;
    }
  }

  //A call ended. durationSeconds: the Duration of the device, undefined when only the status told
  function finish(id, durationSeconds) {
    const now = Date.now();
    pruneGone(now);
    const record = tracked.get(id);
    if (!record && gone.has(id)) {
      upgrade(id, durationSeconds);
      return;
    }
    tracked.delete(id);
    gone.set(id, now);
    //A call that was never seen counts as connected only when the device reports a duration
    const connected = record ? record.connected : (plausible(durationSeconds) && durationSeconds > 0);
    if (connected) {
      const exact = record ? record.exact : false;
      const measured = record && record.connectedAt !== undefined ? Math.max(0, Math.round((now - record.connectedAt) / 1000)) : undefined;
      const fromDevice = believable(durationSeconds, measured, exact);
      session = session || { calls: new Map() };
      session.calls.set(id, { seconds: fromDevice ? durationSeconds : (measured === undefined ? 0 : measured), measured, exact, fromDevice });
    }
    if (tracked.size === 0) {
      notify(endListeners);
    }
  }

  function apply(list) {
    const now = Date.now();
    pruneGone(now);
    const exact = !firstRead;
    firstRead = false;
    const seen = new Set();
    let started = false;
    for (const call of list) {
      seen.add(call.id);
      if (gone.has(call.id)) {
        continue;
      }
      if (!tracked.has(call.id)) {
        tracked.set(call.id, { connected: false, connectedAt: undefined, exact });
        started = true;
      }
      const record = tracked.get(call.id);
      if (call.connected && !record.connected) {
        record.connected = true;
        record.connectedAt = now;
      }
    }
    for (const id of [...tracked.keys()]) {
      if (!seen.has(id)) {
        finish(id, undefined);
      }
    }
    if (started && tracked.size > 0) {
      notify(startListeners);
    }
  }

  //Reads Status Call; at most one read is in flight and one more is queued, however many events arrive meanwhile
  function refresh() {
    if (inFlight) {
      queued = true;
      return inFlight;
    }
    inFlight = (async () => {
      try {
        do {
          queued = false;
          const list = await readCalls();
          if (list) {
            apply(list);
          }
        } while (queued);
      } catch (e) {
        log.error({ 'Error': e, 'Message': 'Following the calls failed', 'Associated_Function': 'refresh()' });
      } finally {
        inFlight = undefined;
      }
    })();
    return inFlight;
  }

  async function start() {
    listen(xapi.Status, ['Call'], guarded(log, 'Handling a call', () => refresh()), log);
    listen(xapi.Status, ['SystemUnit', 'State', 'NumberOfActiveCalls'], guarded(log, 'Handling the number of calls', () => refresh()), log);
    listen(xapi.Event, ['CallDisconnect'], guarded(log, 'Handling the end of a call', (event) => {
      const id = event && event.CallId !== undefined ? String(event.CallId) : '';
      if (id !== '') {
        finish(id, event.Duration === undefined ? undefined : Number(event.Duration));
      }
      return refresh();
    }), log);
    //A call that is running at the start has no known start: its length counts from now
    await refresh();
  }

  //Another call (or an unknown one) is running now
  const running = () => tracked.size > 0;

  //The length in seconds of the longest connected call since the session began, undefined when no call reached Connected
  function longest() {
    if (!session || session.calls.size === 0) {
      return undefined;
    }
    return Math.max(...[...session.calls.values()].map((entry) => entry.seconds));
  }

  //The question for this session is decided: the next call begins a new one
  const consume = () => { session = undefined; };

  //The number of active calls as the device counts them, undefined when it cannot be read
  async function activeCalls() {
    const value = await attempt('activeCalls()', 'Reading the number of calls', () => withTimeout(
      xapi.Status.SystemUnit.State.NumberOfActiveCalls.get(), COMMAND_TIMEOUT_MS, 'Status SystemUnit State NumberOfActiveCalls'));
    const number = Number(value);
    return value === undefined || value === null || value === '' || isNaN(number) ? undefined : number;
  }

  return {
    start,
    running,
    longest,
    consume,
    activeCalls,
    onStarted: (fn) => { startListeners.push(fn); },
    onLastEnded: (fn) => { endListeners.push(fn); }
  };
}

//What the other macros report on the bus: USB mode (usb-mode/state) and privacy mode (privacy/state).
//No answer to the first query counts as "not active"; later messages update the state

function createPeers({ bus, log }) {
  const topics = [TOPICS.USB_MODE, TOPICS.PRIVACY];
  const active = {};

  //Data from the bus is untrusted: only { active: boolean } counts
  function accept(topic, data) {
    if (isPlainObject(data) && typeof data.active === 'boolean') {
      active[topic] = data.active;
      return;
    }
    log.debug({ 'Message': `Data of "${topic}" ignored: it is not { active: true | false }`, 'Associated_Function': 'accept()' });
  }

  //The answer to a query reaches the subscription as well, so the resolved value of query() is not needed
  async function start() {
    for (const topic of topics) {
      active[topic] = false;
      bus.subscribe(topic, (data) => accept(topic, data));
    }
    await Promise.all(topics.map((topic) => bus.query(topic, BUS_QUERY_MS)));
  }

  //true while USB mode or privacy mode is active
  const blocked = () => topics.some((topic) => active[topic] === true);

  return { start, blocked };
}

//The question after a call: decides whether to ask, shows the rating prompt (and for a poor rating the problem prompt), and
//sends the answer. Only the answer to the question that is open counts; an unanswered or dismissed question sends nothing

function createAsk({ calls, peers, delivery, storage, i18n, log }) {
  const t = i18n.t;
  //When the last question was shown (ms), kept in the storage
  let lastAsked = 0;
  let askTimer;
  //The open question: { stage: 'rating' | 'problem', rating, minutes, shownAt }, undefined when none
  let open;
  let promptTimer;
  let retryTimer;
  //A decision is being made or a question is being shown
  let asking = false;

  async function load() {
    try {
      const stored = await storage.read(LAST_ASKED_KEY);
      if (isPlainObject(stored) && Number.isFinite(stored.at)) {
        lastAsked = stored.at;
        await clampLastAsked(Date.now());
      }
    } catch (e) {
      if (!e || e.code !== 'NOT_FOUND') {
        log.warn({ 'Error': e, 'Message': 'The time of the last question could not be read, the cooldown starts empty', 'Associated_Function': 'load()' });
      }
    }
  }

  async function remember(now) {
    lastAsked = now;
    try {
      await storage.write(LAST_ASKED_KEY, { at: now });
    } catch (e) {
      log.warn({ 'Error': e, 'Message': 'The time of the question could not be stored, the cooldown is kept in memory only', 'Associated_Function': 'remember()' });
    }
  }

  //A time in the future (the clock was set back) counts as now; the corrected time is stored
  async function clampLastAsked(now) {
    if (lastAsked > now) {
      await remember(now);
    }
  }

  const alert = (text) => showAlert(t('alertTitle'), text, ALERT_SECONDS, 'alert()');

  function closeTimer() {
    clearTimeout(promptTimer);
    promptTimer = undefined;
  }

  //Shows a question with five options; resolves true when the device took it
  async function display(feedbackId, kind, minutes, rating) {
    const args = { Title: t(`${kind}Title`), Text: t(`${kind}Text`), FeedbackId: feedbackId, Duration: config.promptSeconds };
    for (let i = 1; i <= 5; i++) {
      args[`Option.${i}`] = t(`${kind === 'rating' ? 'rating' : 'problem'}${i}`);
    }
    const shown = await attempt('display()', 'Showing the question', () => withTimeout(
      xapi.Command.UserInterface.Message.Prompt.Display(args), COMMAND_TIMEOUT_MS, 'Prompt Display').then(() => true));
    if (!shown) {
      return false;
    }
    open = { stage: kind, rating, minutes, shownAt: Date.now() };
    closeTimer();
    promptTimer = setTimeout(() => {
      promptTimer = undefined;
      finishUnanswered('timeout').catch((e) => log.error({ 'Error': e, 'Message': 'Closing the question failed', 'Associated_Function': 'display()' }));
    }, config.promptSeconds * 1000 + PROMPT_SLACK_MS);
    return true;
  }

  //The payload goes into the fields of the shared message, whose webhook body is { title, text, severity, fields, device }.
  //Nothing about the call or its participants but the length; the device is only named
  async function send(rating, problem, minutes) {
    let result = 'failed';
    try {
      const info = await collectDeviceInfo();
      const device = {};
      for (const key of ['name', 'productId']) {
        if (info[key] !== undefined) {
          device[key] = info[key];
        }
      }
      const fields = { type: 'call-feedback', rating };
      if (problem !== undefined) {
        fields.problem = problem;
      }
      fields.callMinutes = minutes;
      //The time of the answer, to the minute
      fields.at = `${new Date().toISOString().slice(0, 16)}:00Z`;
      result = await delivery.send({ title: t('messageTitle'), text: '', severity: 'info', fields }, device, { maxWaitMs: FLUSH_WAIT_MS });
    } catch (e) {
      log.error({ 'Error': e, 'Message': 'Sending the answer failed', 'Associated_Function': 'send()' });
    }
    //Only the result is logged, never the target or the payload
    log.info({ 'Message': `Call feedback: ${result}`, 'Associated_Function': 'send()' });
  }

  //The answer is complete: thank, then send
  async function answered(rating, problem, minutes) {
    if (config.thanks) {
      await alert(t('alertThanks'));
    }
    await send(rating, problem, minutes);
  }

  //The question went away without an answer. A rating that was given before the problem question is still sent
  async function finishUnanswered(why) {
    const question = open;
    open = undefined;
    closeTimer();
    if (!question) {
      return;
    }
    log.info({ 'Message': `The ${question.stage} question was not answered (${why})`, 'Associated_Function': 'finishUnanswered()' });
    if (question.stage === 'problem') {
      await answered(question.rating, undefined, question.minutes);
    }
  }

  //ASSUMPTION, to verify on a device: Status Standby State is 'Off', 'Halfwake' or 'Standby'
  //The state, undefined when it cannot be read
  const standbyState = () => attempt('standbyState()', 'Reading the standby state', () => withTimeout(
    xapi.Status.Standby.State.get(), COMMAND_TIMEOUT_MS, 'Status Standby State'));

  //The question for this session is decided (asked, or not to be asked): the next call begins a new session
  function drop(why) {
    calls.consume();
    log.debug({ 'Message': `No question: ${why}`, 'Associated_Function': 'maybeAsk()' });
  }

  //Decides whether to ask, from the longest connected call since the room was last idle. attemptNo 1 is the re-check after a
  //reading that lagged or failed
  async function maybeAsk(attemptNo = 0) {
    if (asking) {
      return;
    }
    asking = true;
    try {
      const seconds = calls.longest();
      if (seconds === undefined) {
        drop('no call reached Connected');
        return;
      }
      if (seconds < config.minCallMinutes * 60) {
        drop('the call was short');
        return;
      }
      if (open) {
        drop('a question is open');
        return;
      }
      //The end of the last call asks again
      if (calls.running()) {
        return;
      }
      //The device may count the ended call for a moment longer: look again once, then give up
      const active = await calls.activeCalls();
      if (active === undefined || active > 0) {
        if (attemptNo === 0) {
          clearTimeout(retryTimer);
          retryTimer = setTimeout(() => {
            retryTimer = undefined;
            maybeAsk(1).catch((e) => log.error({ 'Error': e, 'Message': 'Asking for feedback failed', 'Associated_Function': 'maybeAsk()' }));
          }, RECHECK_MS);
          log.debug({ 'Message': 'The number of calls is not 0 yet, looking again', 'Associated_Function': 'maybeAsk()' });
        } else {
          drop('the number of active calls is not 0 or cannot be read');
        }
        return;
      }
      //Only the state 'Off' (awake) allows a question; a failed read does not
      if (await standbyState() !== 'Off') {
        drop('the device is not awake or its state cannot be read');
        return;
      }
      if (calls.running()) {
        return;
      }
      if (peers.blocked()) {
        drop('USB mode or privacy mode is active');
        return;
      }
      const now = Date.now();
      await clampLastAsked(now);
      if (lastAsked > 0 && now - lastAsked < config.cooldownMinutes * 60000) {
        drop('the cooldown is not over');
        return;
      }
      calls.consume();
      log.info({ 'Message': 'Asking for feedback after a call', 'Associated_Function': 'maybeAsk()' });
      //The cooldown starts only when the device took the question
      if (await display(FB_RATING, 'rating', Math.round(seconds / 60))) {
        await remember(Date.now());
      }
    } finally {
      asking = false;
    }
  }

  //(Re)starts the wait for the question; the longest call of the session is read when the wait is over
  function schedule() {
    clearTimeout(askTimer);
    clearTimeout(retryTimer);
    retryTimer = undefined;
    askTimer = setTimeout(() => {
      askTimer = undefined;
      maybeAsk().catch((e) => log.error({ 'Error': e, 'Message': 'Asking for feedback failed', 'Associated_Function': 'schedule()' }));
    }, config.askAfterSeconds * 1000);
  }

  //A new call began: no question for the one that ended
  function cancel() {
    clearTimeout(askTimer);
    clearTimeout(retryTimer);
    askTimer = undefined;
    retryTimer = undefined;
  }

  //The answer to a question: the number of the option, 1 to 5
  async function onResponse(event) {
    if (!event || (event.FeedbackId !== FB_RATING && event.FeedbackId !== FB_PROBLEM)) {
      return;
    }
    const question = open;
    //An answer to a question that is not open (stale, late, or forged) is dropped
    if (!question || (question.stage === 'rating' ? FB_RATING : FB_PROBLEM) !== event.FeedbackId) {
      log.debug({ 'Message': 'An answer to a question that is not open was ignored', 'Associated_Function': 'onResponse()' });
      return;
    }
    const option = Number(event.OptionId);
    if (!Number.isInteger(option) || option < 1 || option > 5) {
      return;
    }
    open = undefined;
    closeTimer();
    if (question.stage === 'problem') {
      await answered(question.rating, PROBLEMS[option - 1], question.minutes);
      return;
    }
    if (option <= 2 && config.askProblem) {
      if (!await display(FB_PROBLEM, 'problem', question.minutes, option)) {
        await answered(option, undefined, question.minutes);
      }
      return;
    }
    await answered(option, undefined, question.minutes);
  }

  //The question was dismissed. A Clear event of the macro's own display or answer is not a dismissal
  async function onCleared(event) {
    const question = open;
    if (!event || !question || (question.stage === 'rating' ? FB_RATING : FB_PROBLEM) !== event.FeedbackId) {
      return;
    }
    if (Date.now() - question.shownAt < CLEAR_ECHO_MS) {
      return;
    }
    await finishUnanswered('dismissed');
  }

  return { load, schedule, cancel, onResponse, onCleared };
}

//Entry point: asks for an anonymous rating of the audio and video quality after a call and sends it to a webhook

const log = createLogger(macroName);

//One part that fails to start must not stop the others
async function step(what, task) {
  try {
    await task();
  } catch (e) {
    log.error({ 'Error': e, 'Message': `${what} failed to start, the rest keeps working`, 'Associated_Function': 'step()' });
  }
}

async function init() {
  checkConfig(log);
  //logValues: false keeps what the storage holds (the answers that wait for delivery) out of the log
  const storage = createStorage({ storageMacro: STORAGE_MACRO, template: STORAGE_TEMPLATE, localScript: macroName, logValues: false });
  try {
    await storage.memoryInit();
  } catch (e) {
    log.error({ 'Error': e, 'Message': `${STORAGE_MACRO} is not available, nothing is kept across a restart`, 'Associated_Function': 'init()' });
  }
  const i18n = createI18n({ texts, overrides: config.texts, language: config.language });
  //Without the device language the texts are English
  await step('The language', () => i18n.init());
  const bus = createBus({ from: macroName, log });
  bus.start();
  const delivery = createDelivery({ config, storage, log, ttlMs: OUTBOX_TTL_MS });
  if (!delivery.configured) {
    log.warn({ 'Message': 'No notification target is configured, no question is asked', 'Associated_Function': 'init()' });
    return;
  }
  const calls = createCalls({ log });
  const peers = createPeers({ bus, log });
  const ask = createAsk({ calls, peers, delivery, storage, i18n, log });
  await step('The cooldown', () => ask.load());

  calls.onLastEnded(() => ask.schedule());
  calls.onStarted(() => ask.cancel());
  //ASSUMPTION, to verify on a device: Event UserInterface Message Prompt Response has { FeedbackId, OptionId } (the number of the option),
  //and Prompt Cleared has { FeedbackId } and comes when the user dismisses the prompt (or when its Duration is over)
  listen(xapi.Event, ['UserInterface', 'Message', 'Prompt', 'Response'], guarded(log, 'Handling an answer', ask.onResponse), log);
  listen(xapi.Event, ['UserInterface', 'Message', 'Prompt', 'Cleared'], guarded(log, 'Handling a dismissed question', ask.onCleared), log);
  //The state of USB mode and privacy is known before the first call can end
  await step('The state of USB mode and privacy', () => peers.start());
  await step('The calls', () => calls.start());
  await step('The delivery', () => delivery.start());
}

init().catch((e) => log.error({ 'Error': e, 'Message': 'Call_Feedback stopped working (fail-safe), no question is asked', 'Associated_Function': 'init()' }));
