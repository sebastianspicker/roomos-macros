/********************************************************
Call_Feedback 1-1-0

After a call, a short question on the screen of a Cisco RoomOS device: how were the audio and video quality (1 to 5)?
A poor rating can be followed by a second question for the kind of problem. The answer is sent without a name and goes as JSON to
a webhook (or Webex, or Microsoft Teams) with the rating, the length of the call and the room name; never a number, an
address or anything about the participants. At most one question per cooldown; none after a short call, during another
call, in standby, in USB mode or in privacy mode. An answer that cannot be delivered is kept and sent again later.
English and German texts.

Changelog
1-1-0  The file holds no comments any more outside this header and the settings (smaller); Every target has its own
       queue, so one that is down does not hold up the others; a target with an id can move in the list; a redirect is
       not a delivery; Without a target, waiting messages are removed; The log says how to repair a damaged storage
       macro; A device that does not answer the language read no longer stops the start; the storage is also created
       when the list of macros failed at the start; A new call takes the open question down; the question says that
       room, time and length of the call are sent; A call that begins while the question comes up takes it down too; A
       clock that is set back does not hold waiting messages; two targets with the same id each get their message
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


const pad$1 = (n) => (n < 10 ? '0' : '') + n;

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
    return isNaN(d.getTime()) ? '' : `${pad$1(d.getHours())}:${pad$1(d.getMinutes())}`;
  }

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


const COMMAND_TIMEOUT_MS$1 = 15000;
const MAX_TEXT_LENGTH$1 = 255;
const MAX_RECEIVED_LENGTH = 4096;
const QUERY_ANSWER_INTERVAL_MS = 1000;
const ENVELOPE_VERSION = 1;
const QUERY_TOPIC = '$query';

const TOPICS = {
  USB_MODE: 'usb-mode/state',
  PRIVACY: 'privacy/state'};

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


const READ_TIMEOUT_MS = 15000;
const WEBEX_URL$1 = 'https://webexapis.com/v1/messages';
const JSON_HEADER = { 'Content-Type': 'application/json' };
const MAX_TITLE_LENGTH = 200;
const MAX_TEXT_LENGTH = 2000;
const MAX_FIELD_TITLE_LENGTH = 100;
const MAX_FIELD_VALUE_LENGTH = 300;
const MAX_DEVICE_LENGTH = 300;
const MAX_BODY_LENGTH = 8000;
const MARKDOWN_REGEX = /[\\`*_~[\]()#|<>!]/g;

async function readValue(read) {
  try {
    const value = await withTimeout(read(), READ_TIMEOUT_MS, 'Reading device info');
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
    text: message.text === undefined || message.text === null ? message.text : truncate(message.text, MAX_TEXT_LENGTH),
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
const HOUR_MS = 3600000;

const isText = (value) => typeof value === 'string' && value.trim() !== '';
const backoff = (cycles) => BACKOFF_MS[Math.min(Math.max(cycles, 1), BACKOFF_MS.length) - 1];
const hostOf = (url) => redactUrl(url).replace(/\/…$/, '');
const pad = (n) => (n < 10 ? '0' : '') + n;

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
      } else if (now - state.lastHourly >= HOUR_MS) {
        state.lastHourly = now;
        const since = new Date(state.since);
        log.warn({ 'Message': `${outbox.size(lane)} message(s) waiting since ${pad(since.getHours())}:${pad(since.getMinutes())}`, 'Associated_Function': 'delivery()' });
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

const texts = {
  en: {
    ratingTitle: 'How was the call?',
    ratingText: 'Please rate the audio and video quality. Your answer is sent with the room, the time and the length of the call, without names or numbers.',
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
    ratingText: 'Bitte bewerten Sie die Audio- und Videoqualität. Gesendet werden auch Raum, Uhrzeit und Dauer des Anrufs, aber keine Namen oder Nummern.',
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


const macroName = detectMacroName('Call_Feedback');

const STORAGE_MACRO = 'Call_Feedback_Storage';
const STORAGE_TEMPLATE = `var memory = {
	"./_$Info": "Storage of the Call_Feedback macro, do not edit"
}`;

const FB_RATING = 'prjCF_rating';
const FB_PROBLEM = 'prjCF_problem';
const PROBLEMS = ['audio', 'video', 'connection', 'sharing', 'other'];

const LAST_ASKED_KEY = 'lastAsked';
const COMMAND_TIMEOUT_MS = 15000;
const FLUSH_WAIT_MS = 12000;
const OUTBOX_TTL_MS = 24 * 3600000;
const ALERT_SECONDS = 4;
const CLEAR_ECHO_MS = 500;
const PROMPT_SLACK_MS = 1000;
const BUS_QUERY_MS = 2000;
const MAX_CALL_SECONDS = 86400;
const DURATION_TOLERANCE_SECONDS = 120;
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

function checkFlags(config, rows, warn) {
  for (const [key, fallback] of rows) {
    if (typeof config[key] !== 'boolean') {
      warn(`${key} must be true or false, ${fallback} is used`);
      config[key] = fallback;
    }
  }
}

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


function runCommand(description, task, { context = 'runCommand()', timeoutMs = 15000, label = description } = {}) {
  return attempt(context, description, async () => {
    await withTimeout(task(), timeoutMs, label);
    return true;
  }).then(Boolean);
}

function showAlert(title, text, seconds, context, description = 'Showing the alert') {
  return runCommand(description, () => xapi.Command.UserInterface.Message.Alert.Display({
    Title: title, Text: text, Duration: seconds
  }), { context, label: 'Alert Display' });
}

function isMissing(e, pattern = /no match|not found|unknown/i) {
  return pattern.test(String(e && e.message !== undefined ? e.message : e));
}

const isNoEntry = (e) => isMissing(e, /no match/i);

function liveCalls(answer) {
  const list = Array.isArray(answer) ? answer : (isPlainObject(answer) ? [answer] : []);
  return list.filter((call) => call && call.id !== undefined && call.ghost !== 'True');
}


const CONNECTED = ['Connected', 'OnHold'];
const GONE_MS = 60000;

function normalize(answer) {
  return liveCalls(answer).map((call) => ({ id: String(call.id), connected: CONNECTED.includes(String(call.Status)) }));
}

function createCalls({ log }) {
  const tracked = new Map();
  const gone = new Map();
  let session;
  const startListeners = [];
  const endListeners = [];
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
      if (isNoEntry(e)) {
        return [];
      }
      log.debug({ 'Message': 'Status Call cannot be read, the calls stay as they are', 'Associated_Function': 'readCalls()' });
      return undefined;
    }
  }

  const plausible = (seconds) => Number.isFinite(seconds) && seconds >= 0 && seconds <= MAX_CALL_SECONDS;

  function pruneGone(now) {
    for (const [id, at] of gone) {
      if (now - at > GONE_MS) {
        gone.delete(id);
      }
    }
  }

  const believable = (seconds, measured, exact) => plausible(seconds) && (measured === undefined || !exact || seconds <= measured + DURATION_TOLERANCE_SECONDS);

  function upgrade(id, durationSeconds) {
    const entry = session && session.calls.get(id);
    if (entry && !entry.fromDevice && believable(durationSeconds, entry.measured, entry.exact)) {
      entry.seconds = durationSeconds;
      entry.fromDevice = true;
    }
  }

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
    await refresh();
  }

  const running = () => tracked.size > 0;

  function longest() {
    if (!session || session.calls.size === 0) {
      return undefined;
    }
    return Math.max(...[...session.calls.values()].map((entry) => entry.seconds));
  }

  const consume = () => { session = undefined; };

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


function createPeers({ bus, log }) {
  const topics = [TOPICS.USB_MODE, TOPICS.PRIVACY];
  const active = {};

  function accept(topic, data) {
    if (isPlainObject(data) && typeof data.active === 'boolean') {
      active[topic] = data.active;
      return;
    }
    log.debug({ 'Message': `Data of "${topic}" ignored: it is not { active: true | false }`, 'Associated_Function': 'accept()' });
  }

  async function start() {
    for (const topic of topics) {
      active[topic] = false;
      bus.subscribe(topic, (data) => accept(topic, data));
    }
    await Promise.all(topics.map((topic) => bus.query(topic, BUS_QUERY_MS)));
  }

  const blocked = () => topics.some((topic) => active[topic] === true);

  return { start, blocked };
}


function createAsk({ calls, peers, delivery, storage, i18n, log }) {
  const t = i18n.t;
  let lastAsked = 0;
  let askTimer;
  let open;
  let promptTimer;
  let retryTimer;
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
    if (calls.running()) {
      cancel();
    }
    return true;
  }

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
      fields.at = `${new Date().toISOString().slice(0, 16)}:00Z`;
      result = await delivery.send({ title: t('messageTitle'), text: '', severity: 'info', fields }, device, { maxWaitMs: FLUSH_WAIT_MS });
    } catch (e) {
      log.error({ 'Error': e, 'Message': 'Sending the answer failed', 'Associated_Function': 'send()' });
    }
    log.info({ 'Message': `Call feedback: ${result}`, 'Associated_Function': 'send()' });
  }

  async function answered(rating, problem, minutes) {
    if (config.thanks) {
      await alert(t('alertThanks'));
    }
    await send(rating, problem, minutes);
  }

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

  const standbyState = () => attempt('standbyState()', 'Reading the standby state', () => withTimeout(
    xapi.Status.Standby.State.get(), COMMAND_TIMEOUT_MS, 'Status Standby State'));

  function drop(why) {
    calls.consume();
    log.debug({ 'Message': `No question: ${why}`, 'Associated_Function': 'maybeAsk()' });
  }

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
      if (calls.running()) {
        return;
      }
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
      if (await display(FB_RATING, 'rating', Math.round(seconds / 60))) {
        await remember(Date.now());
      }
    } finally {
      asking = false;
    }
  }

  function schedule() {
    clearTimeout(askTimer);
    clearTimeout(retryTimer);
    retryTimer = undefined;
    askTimer = setTimeout(() => {
      askTimer = undefined;
      maybeAsk().catch((e) => log.error({ 'Error': e, 'Message': 'Asking for feedback failed', 'Associated_Function': 'schedule()' }));
    }, config.askAfterSeconds * 1000);
  }

  function cancel() {
    clearTimeout(askTimer);
    clearTimeout(retryTimer);
    askTimer = undefined;
    retryTimer = undefined;
    if (open) {
      const feedbackId = open.stage === 'rating' ? FB_RATING : FB_PROBLEM;
      attempt('cancel()', 'Taking the question down', () => withTimeout(xapi.Command.UserInterface.Message.Prompt.Clear({ FeedbackId: feedbackId }), COMMAND_TIMEOUT_MS, 'Prompt Clear'));
      finishUnanswered('a new call began').catch((e) => log.error({ 'Error': e, 'Message': 'Closing the question failed', 'Associated_Function': 'cancel()' }));
    }
  }

  async function onResponse(event) {
    if (!event || (event.FeedbackId !== FB_RATING && event.FeedbackId !== FB_PROBLEM)) {
      return;
    }
    const question = open;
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
  const bus = createBus({ from: macroName, log });
  bus.start();
  const delivery = createDelivery({ config, storage, log, ttlMs: OUTBOX_TTL_MS });
  if (!delivery.configured) {
    log.warn({ 'Message': 'No notification target is configured, no question is asked', 'Associated_Function': 'init()' });
    await step('The delivery', () => delivery.start());
    return;
  }
  const calls = createCalls({ log });
  const peers = createPeers({ bus, log });
  const ask = createAsk({ calls, peers, delivery, storage, i18n, log });
  await step('The cooldown', () => ask.load());

  calls.onLastEnded(() => ask.schedule());
  calls.onStarted(() => ask.cancel());
  listen(xapi.Event, ['UserInterface', 'Message', 'Prompt', 'Response'], guarded(log, 'Handling an answer', ask.onResponse), log);
  listen(xapi.Event, ['UserInterface', 'Message', 'Prompt', 'Cleared'], guarded(log, 'Handling a dismissed question', ask.onCleared), log);
  await step('The state of USB mode and privacy', () => peers.start());
  await step('The calls', () => calls.start());
  await step('The delivery', () => delivery.start());
}

init().catch((e) => log.error({ 'Error': e, 'Message': 'Call_Feedback stopped working (fail-safe), no question is asked', 'Associated_Function': 'init()' }));
