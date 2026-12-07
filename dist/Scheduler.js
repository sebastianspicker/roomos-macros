/********************************************************
Scheduler 1-0-3

Timed housekeeping for a Cisco RoomOS device, with three jobs that all do nothing until they are configured: a nightly
reboot inside a time window (only when the room is idle and the device has been up for some hours), standby at fixed
times (only when the room is idle) and timed configuration profiles (a set of configuration values applied at a time,
optionally only when the room is idle). The room is idle when there is no call, no presentation, nobody in the room and
neither USB mode nor privacy mode is active. A reboot is written to the storage before the device is restarted, so it
cannot repeat.

Changelog
1-0-3  The unused option language and the stored lastProfile are gone (an old block with language gets an unknown-key warning)
1-0-2  A query for a retained state (USB mode, privacy mode) that comes within a second of the last answer is answered once that second is over
       instead of being dropped, so a macro that starts after another one still learns the state;
       a profile that changes a setting of USB mode (HideAll, Video Monitors, the outputs) waits while USB mode is active,
       also with onlyWhenIdle: false
1-0-1  true/false in a profile become 'True'/'False'; entries with a repeated time or name are ignored; a refused Boot is an error and is tried again;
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
   Scheduler_Storage
   - Scheduler_Storage is created automatically when this script loads
   - It holds the date of the last reboot, the last profile and the time of the last run of each job
********************************************************/
import xapi from 'xapi';

//Configuration that is edited on the device
//[Scheduler Configuration Start]************************/
const config = {
  // The nightly reboot. Off by default. The device restarts once per window, only when the room is idle (see idle below) and
  // the uptime is at least minUptimeHours. A busy room is looked at again every retryMinutes until the window ends.
  // The window may cross midnight ('23:00' to '01:00'); the days are the days the window starts on
  reboot: {
    enabled: false,
    // 'HH:MM' device local time, from and to must differ
    from: '02:00',
    to: '04:00',
    // 'daily', 'weekdays' or a list of day numbers (0 = Sunday ... 6 = Saturday), e.g. [1, 3, 5]
    days: 'daily',
    // 1 to 120
    retryMinutes: 15,
    // 0 to 8760. 0 = no minimum. A device that was restarted more recently is left alone
    minUptimeHours: 20
  },

  // Standby at fixed times, only when the room is idle. A busy room is looked at again every 5 minutes for 60 minutes. Example:
  // standby: [{ at: '19:00', days: 'weekdays' }]
  standby: [],

  // Timed configuration profiles. Every entry: name (text), at ('HH:MM'), days (optional, default 'daily'), set (a non-empty object of
  // 'Configuration path': value), onlyWhenIdle (optional, default true), maxDelayMinutes (optional, default 60, 0 to 1440: how long a
  // busy room is waited for, looked at every 5 minutes). Paths that start with Macros, Network, NetworkServices, Security, Provisioning,
  // HttpClient, SystemUnit, UserManagement or Peripherals Pairing are refused. Example:
  // profiles: [{ name: 'Evening', at: '18:00', days: 'weekdays', set: { 'Audio DefaultVolume': '40' }, onlyWhenIdle: true, maxDelayMinutes: 60 }]
  profiles: [],

  // The room is idle when every condition that is true here holds. The state of USB mode and privacy mode comes from the macros
  // USB_Mode_Version_2 and Soft_Mute (no answer counts as not active)
  idle: {
    noCall: true,
    noPresentation: true,
    noPeople: true,
    noUsbMode: true,
    noPrivacy: true
  }
};
//[Scheduler Configuration End]************************/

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
  USB_MODE: 'usb-mode/state',
  PRIVACY: 'privacy/state',
  SCHEDULER_REBOOT: 'scheduler/reboot'};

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

//Helpers that many macros repeat (not in xapi.js, which USB Mode bundles whole)

//Whether an error says that a path does not exist (pattern: how broad)
function isMissing(e, pattern = /no match|not found|unknown/i) {
  return pattern.test(String(e && e.message !== undefined ? e.message : e));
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

//Constants shared by the Scheduler modules

//The name is the key in Scheduler_Storage, so detectMacroName only accepts plain names (else the shipped name is used)
const macroName = detectMacroName('Scheduler');

const STORAGE_MACRO = 'Scheduler_Storage';
const STORAGE_TEMPLATE = `var memory = {
	"./_$Info": "Storage of the Scheduler macro, do not edit"
}`;

const LAST_REBOOT_KEY = 'lastReboot';
const LAST_RUN_KEY = 'lastRun';

const COMMAND_TIMEOUT_MS = 15000;
//Standby and profiles that wait for an idle room look again this often
const RETRY_MS = 300000;
const STANDBY_GIVE_UP_MINUTES = 60;
const MAX_RETRY_MINUTES = 120;
const MAX_UPTIME_HOURS = 8760;
const MAX_DELAY_MINUTES = 1440;
const MAX_NAME_LENGTH = 60;
const MAX_ENTRIES = 20;

//Configuration that is never changed by a profile (the first words of the path): it could lock an admin out or break the macros
const DENYLIST = [
  'Macros', 'Network', 'NetworkServices', 'Security', 'Provisioning', 'HttpClient', 'SystemUnit', 'UserManagement', 'Peripherals Pairing',
  'SIP', 'H323', 'Webex', 'Time'
];

const configWarn = (log, context = 'checkConfig()') => (message) => log.warn({ 'Message': message, 'Associated_Function': context });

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

//A wrong value in the configuration falls back to the default with a warning instead of breaking the macro.
//A standby entry or a profile that is not valid is left out with a warning

const flag = [(value) => typeof value === 'boolean', 'true or false'];
const whole = (min, max) => (value) => Number.isInteger(value) && value >= min && value <= max;
const time = [(value) => parseTime(value) !== null, "a time like '02:00'"];
//schedule.js accepts 'daily', 'weekdays' and a list of 0-6; nextOccurrence answers null for anything else
const days = [(value) => nextOccurrence(new Date(), '00:00', value) !== null, "'daily', 'weekdays' or a list of day numbers (0 = Sunday to 6)"];

const REBOOT = {
  enabled: { fallback: false, rule: flag },
  from: { fallback: '02:00', rule: time },
  to: { fallback: '04:00', rule: time },
  days: { fallback: 'daily', rule: days },
  retryMinutes: { fallback: 15, rule: [whole(1, MAX_RETRY_MINUTES), `a whole number from 1 to ${MAX_RETRY_MINUTES}`] },
  minUptimeHours: { fallback: 20, rule: [whole(0, MAX_UPTIME_HOURS), `a whole number from 0 to ${MAX_UPTIME_HOURS}`] }
};

const IDLE = {
  noCall: { fallback: true, rule: flag },
  noPresentation: { fallback: true, rule: flag },
  noPeople: { fallback: true, rule: flag },
  noUsbMode: { fallback: true, rule: flag },
  noPrivacy: { fallback: true, rule: flag }
};

//Configuration paths are words (and index numbers) separated by one space
const PATH_REGEX = /^[A-Za-z][A-Za-z0-9]*(?: [A-Za-z0-9]+)*$/;

//True when the path starts with one of the words of the denylist (not case sensitive)
function isDenied(path) {
  const words = String(path).trim().split(/\s+/).map((word) => word.toLowerCase());
  return DENYLIST.some((entry) => entry.split(' ').every((word, index) => words[index] === word.toLowerCase()));
}

function checkConfig(log) {
  const warn = configWarn(log);

  //The part of an entry (standby or profile) that is the same: at and days. Returns false (with the warning) when one is not valid
  function checkWhen(where, entry) {
    if (!time[0](entry.at)) {
      warn(`${where}.at must be ${time[1]}, the entry is ignored`);
      return false;
    }
    if (entry.days !== undefined && !days[0](entry.days)) {
      warn(`${where}.days must be ${days[1]}, the entry is ignored`);
      return false;
    }
    return true;
  }

  function checkStandby() {
    const list = [];
    config.standby.forEach((entry, index) => {
      const where = `standby[${index}]`;
      if (!isPlainObject(entry)) {
        warn(`${where} must be an object like { at: '19:00', days: 'weekdays' }, it is ignored`);
      } else if (checkWhen(where, entry)) {
        //The last run of a standby entry is kept under its time, so a time may be used once
        if (list.some((other) => other.at === entry.at)) {
          warn(`${where}.at '${entry.at}' is used by an earlier standby entry, the entry is ignored (use days for several days)`);
          return;
        }
        for (const key of Object.keys(entry)) {
          if (key !== 'at' && key !== 'days') {
            warn(`${where}.${key} is not an option of a standby entry, it is ignored`);
          }
        }
        list.push({ at: entry.at, days: entry.days === undefined ? 'daily' : entry.days });
      }
    });
    config.standby = list;
  }

  //The values of a profile are text, numbers or true/false
  const settable = (value) => ['string', 'number', 'boolean'].includes(typeof value);

  function checkProfiles() {
    const list = [];
    config.profiles.forEach((entry, index) => {
      const where = `profiles[${index}]`;
      if (!isPlainObject(entry)) {
        warn(`${where} must be an object like { name: 'Evening', at: '18:00', set: { ... } }, it is ignored`);
        return;
      }
      if (typeof entry.name !== 'string' || entry.name.trim() === '' || entry.name.length > MAX_NAME_LENGTH) {
        warn(`${where}.name must be a text of 1 to ${MAX_NAME_LENGTH} characters, the entry is ignored`);
        return;
      }
      const name = entry.name.trim();
      //The last run of a profile is kept under its name, so a name may be used once
      if (list.some((other) => other.name === name)) {
        warn(`${where}.name "${name}" is used by an earlier profile, the entry is ignored`);
        return;
      }
      if (!checkWhen(`profile "${name}"`, entry)) {
        return;
      }
      if (!isPlainObject(entry.set) || Object.keys(entry.set).length === 0) {
        warn(`profile "${name}": set must be a non-empty object of 'Configuration path': value, the entry is ignored`);
        return;
      }
      const paths = Object.keys(entry.set);
      const denied = paths.filter((path) => isDenied(path));
      if (denied.length > 0) {
        log.error({
          'Message': `profile "${name}" is refused: it sets ${denied.join(', ')}, which a profile may not change (${DENYLIST.join(', ')})`,
          'Associated_Function': 'checkConfig()'
        });
        return;
      }
      const bad = paths.find((path) => !PATH_REGEX.test(path) || !settable(entry.set[path]));
      if (bad !== undefined) {
        warn(`profile "${name}": "${bad}" is not a configuration path with a text, number or true/false value, the entry is ignored`);
        return;
      }
      //The device takes text: true and false are written as 'True' and 'False'
      const set = {};
      for (const path of paths) {
        const value = entry.set[path];
        set[path] = typeof value === 'boolean' ? (value ? 'True' : 'False') : value;
      }
      if (entry.onlyWhenIdle !== undefined && typeof entry.onlyWhenIdle !== 'boolean') {
        warn(`profile "${name}": onlyWhenIdle must be true or false, true is used`);
      }
      if (entry.maxDelayMinutes !== undefined && !whole(0, MAX_DELAY_MINUTES)(entry.maxDelayMinutes)) {
        warn(`profile "${name}": maxDelayMinutes must be a whole number from 0 to ${MAX_DELAY_MINUTES}, 60 is used`);
      }
      list.push({
        name,
        at: entry.at,
        days: entry.days === undefined ? 'daily' : entry.days,
        set,
        onlyWhenIdle: typeof entry.onlyWhenIdle === 'boolean' ? entry.onlyWhenIdle : true,
        maxDelayMinutes: whole(0, MAX_DELAY_MINUTES)(entry.maxDelayMinutes) ? entry.maxDelayMinutes : 60
      });
    });
    config.profiles = list;
  }

  for (const key of Object.keys(config)) {
    if (!['reboot', 'standby', 'profiles', 'idle'].includes(key)) {
      warn(`${key} is not an option of Scheduler, it is ignored`);
    }
  }
  //A reboot with a window that is not valid is switched off, never moved to a default window
  const wasEnabled = isPlainObject(config.reboot) && config.reboot.enabled === true;
  const badWindow = wasEnabled ? ['from', 'to', 'days'].filter((key) => config.reboot[key] !== undefined && !REBOOT[key].rule[0](config.reboot[key])) : [];
  checkGroup(config, 'reboot', REBOOT, { warn, macro: 'Scheduler' });
  if (config.reboot.from === config.reboot.to) {
    badWindow.push('from/to');
    warn(`reboot.from and reboot.to must differ, '${config.reboot.from}' is used for both`);
  }
  if (wasEnabled && badWindow.length > 0) {
    config.reboot.enabled = false;
    log.error({
      'Message': `reboot.${badWindow.join(', reboot.')} is not valid: the reboot is switched off (no default window is used)`,
      'Associated_Function': 'checkConfig()'
    });
  }
  checkGroup(config, 'idle', IDLE, { warn, macro: 'Scheduler' });
  for (const name of ['standby', 'profiles']) {
    if (!Array.isArray(config[name])) {
      warn(`${name} must be a list, it is empty`);
      config[name] = [];
    } else if (config[name].length > MAX_ENTRIES) {
      warn(`${name} may have at most ${MAX_ENTRIES} entries, the first ${MAX_ENTRIES} are used`);
      config[name] = config[name].slice(0, MAX_ENTRIES);
    }
  }
  checkStandby();
  checkProfiles();
}

//What the other macros report on the bus: USB mode (usb-mode/state) and privacy mode (privacy/state).
//No answer to the first query counts as "not active"; later messages update the state.
//watchUsb() and watchPrivacy() say which of the two the calling macro cares about; they are read when used

function createPeers({ bus, log, watchUsb, watchPrivacy }) {
  const active = {};
  const clearListeners = [];
  //code: the key of the alert text of the button
  const reasons = {
    [TOPICS.USB_MODE]: { code: 'usb', text: 'USB mode is active' },
    [TOPICS.PRIVACY]: { code: 'privacy', text: 'privacy mode is active' }
  };

  //Data from the bus is untrusted: only { active: boolean } counts
  function accept(topic, data) {
    if (isPlainObject(data) && typeof data.active === 'boolean') {
      const was = active[topic] === true;
      active[topic] = data.active;
      //The last thing that blocked is over
      if (was && !data.active && blocked() === undefined) {
        for (const fn of clearListeners) {
          fn();
        }
      }
      return;
    }
    log.debug({ 'Message': `Data of "${topic}" ignored: it is not { active: true | false }`, 'Associated_Function': 'accept()' });
  }

  function watched() {
    const topics = [];
    if (watchUsb()) {
      topics.push(TOPICS.USB_MODE);
    }
    if (watchPrivacy()) {
      topics.push(TOPICS.PRIVACY);
    }
    return topics;
  }

  //The answer to a query reaches the subscription as well, so the resolved value of query() is not needed
  async function start() {
    const topics = watched();
    for (const topic of topics) {
      active[topic] = false;
      bus.subscribe(topic, (data) => accept(topic, data));
    }
    await Promise.all(topics.map((topic) => bus.query(topic)));
  }

  //{ code, text }: why the macro must not act now, or undefined
  function blocked() {
    const topic = watched().find((name) => active[name] === true);
    return topic === undefined ? undefined : reasons[topic];
  }

  //fn() runs when a watched topic went from active to not active and nothing else is active
  const onClear = (fn) => { clearListeners.push(fn); };

  const usbModeActive = () => active[TOPICS.USB_MODE] === true;

  return { start, blocked, onClear, usbModeActive };
}

//Whether the room is idle: every enabled condition of config.idle holds. Every condition is read from the device right now
//(USB mode and privacy come from the bus, see shared/peers.js). Resolves undefined for an idle room, else the reason as text

const ACTIVE_CALLS = 'SystemUnit State NumberOfActiveCalls';
//ASSUMPTION, to verify on a device: Status SystemUnit State NumberOfInProgressCalls counts calls that are dialling or ringing
const IN_PROGRESS_CALLS = 'SystemUnit State NumberOfInProgressCalls';
const PRESENTATION = 'Conference Presentation LocalInstance';
const PRESENCE = 'RoomAnalytics PeoplePresence';
const NO_MATCH_REGEX = /no match on address expression/i;

//ASSUMPTION, to verify on a device: Status Conference Presentation LocalInstance is an empty list when nothing is shared.
//Only an empty list counts as nothing shared; anything else (a filled list, an object, a text, undefined, null) counts as a presentation
const isIdlePresentation = (value) => Array.isArray(value) && value.length === 0;

function createIdle({ peers, caps, log }) {
  let presenceNoted = false;

  const read = (path) => attempt('read()', `Reading Status ${path}`, () => withTimeout(xapi.status.get(path), COMMAND_TIMEOUT_MS, `Status ${path}`));

  async function readNumber(path) {
    const value = await read(path);
    const number = Number(value);
    return value === undefined || value === '' || !isFinite(number) ? undefined : number;
  }

  async function callsReason() {
    const active = await readNumber(ACTIVE_CALLS);
    if (active === undefined) {
      return 'the number of calls cannot be read';
    }
    //Only a definitive "missing" means the device has no such status; an unsure probe or a failing read is not idle
    const probe = await caps.probeStatus(IN_PROGRESS_CALLS);
    if (!probe.value && !probe.definitive) {
      return 'the number of calls cannot be read';
    }
    let progressing = 0;
    if (probe.value) {
      progressing = await readNumber(IN_PROGRESS_CALLS);
      if (progressing === undefined) {
        return 'the number of calls cannot be read';
      }
    }
    return active + progressing > 0 ? 'a call is running' : undefined;
  }

  //ASSUMPTION, to verify on a device: without a local presentation the status may be missing ("No match on address expression");
  //that counts as no presentation, any other failure as unknown
  async function presentationReason() {
    let value;
    try {
      value = await withTimeout(xapi.status.get(PRESENTATION), COMMAND_TIMEOUT_MS, `Status ${PRESENTATION}`);
    } catch (e) {
      if (isMissing(e, NO_MATCH_REGEX)) {
        return undefined;
      }
      log.debug({ 'Error': e, 'Message': `Reading Status ${PRESENTATION} failed`, 'Associated_Function': 'presentationReason()' });
      return 'the presentation state cannot be read';
    }
    return isIdlePresentation(value) ? undefined : 'a presentation is running';
  }

  //ASSUMPTION, to verify on a device: Status RoomAnalytics PeoplePresence is 'Yes' when somebody is in the room, and exists only with presence detection on
  async function peopleReason() {
    const probe = await caps.probeStatus(PRESENCE);
    if (!probe.value) {
      if (!probe.definitive) {
        return 'the presence status cannot be checked';
      }
      if (!presenceNoted) {
        presenceNoted = true;
        log.info(`Status ${PRESENCE} is not available, the room counts as idle for the people condition`);
      }
      return undefined;
    }
    const value = await read(PRESENCE);
    if (value === undefined) {
      return 'the presence cannot be read';
    }
    //Only 'No' is idle: 'Yes', 'Unknown' and anything else counts as people
    return value === 'No' ? undefined : 'people are in the room';
  }

  //The reason the room is not idle, or undefined. USB mode and privacy are looked at before and after the device is read,
  //because a message may arrive meanwhile
  async function check() {
    const peerReason = () => (peers.blocked() || {}).text;
    let reason = peerReason();
    if (reason === undefined && config.idle.noCall) {
      reason = await callsReason();
    }
    if (reason === undefined && config.idle.noPresentation) {
      reason = await presentationReason();
    }
    if (reason === undefined && config.idle.noPeople) {
      reason = await peopleReason();
    }
    return reason === undefined ? peerReason() : reason;
  }

  return { check };
}

//For diagnostics: the time and the result of the last run of each job, kept in Scheduler_Storage (nothing reads it back except this macro at start)

function createRecorder({ storage, log }) {
  let runs = {};

  async function load() {
    try {
      const stored = await storage.read(LAST_RUN_KEY);
      if (isPlainObject(stored)) {
        runs = stored;
      }
    } catch (e) {
      if (!e || e.code !== 'NOT_FOUND') {
        log.warn({ 'Error': e, 'Message': 'The times of the last runs could not be read', 'Associated_Function': 'load()' });
      }
    }
  }

  //job: 'reboot', 'standby 19:00', 'profile Evening'; result: a short text without values
  async function record(job, result) {
    runs[job] = { at: new Date().toISOString(), result };
    try {
      await storage.write(LAST_RUN_KEY, runs);
    } catch (e) {
      log.warn({ 'Error': e, 'Message': `The last run of "${job}" could not be stored`, 'Associated_Function': 'record()' });
    }
  }

  return { load, record };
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

//The nightly reboot. Device-changing, so every step is a check:
//inside the window of a listed day -> not rebooted in this window yet (storage) -> uptime -> idle room -> date written to the storage
//(and read back) -> window checked again -> bus message -> idle room again -> window again -> SystemUnit Boot.
//The storage is written before the Boot: if that fails the device is not rebooted, and a restart of the macros after the reboot
//finds the date and does nothing

const UPTIME = 'SystemUnit Uptime';
//The message of withTimeout()
const TIMEOUT_REGEX = /timed out after/;

//publish: bus.publish; record(job, result): the recorder of lastRun
function createReboot({ idle, storage, publish, scheduler, record, log }) {
  //The window (date) that is being tried and why the last try did not reboot; undefined outside a window
  let pending;
  //The date of the window that has been handled (rebooted)
  let doneDate;
  let busy = false;

  const windowNow = () => windowAt(new Date(), config.reboot.from, config.reboot.to, { days: config.reboot.days });

  //ASSUMPTION, to verify on a device: Status SystemUnit Uptime is the number of seconds since the device started
  async function uptimeReason() {
    if (config.reboot.minUptimeHours === 0) {
      return undefined;
    }
    let seconds;
    try {
      seconds = Number(await withTimeout(xapi.status.get(UPTIME), COMMAND_TIMEOUT_MS, `Status ${UPTIME}`));
    } catch {
      seconds = NaN;
    }
    if (!isFinite(seconds) || seconds < 0) {
      return 'the uptime cannot be read';
    }
    return seconds < config.reboot.minUptimeHours * 3600 ? `the uptime is below ${config.reboot.minUptimeHours} h` : undefined;
  }

  //The date of the last reboot: a text, '' for none, undefined when the storage cannot be read
  async function lastRebootDate() {
    try {
      const stored = await storage.read(LAST_REBOOT_KEY);
      return isPlainObject(stored) && typeof stored.date === 'string' ? stored.date : '';
    } catch (e) {
      if (e && e.code === 'NOT_FOUND') {
        return '';
      }
      log.error({ 'Error': e, 'Message': 'The date of the last reboot cannot be read, the device is not rebooted', 'Associated_Function': 'lastRebootDate()' });
      return undefined;
    }
  }

  async function step() {
    const win = windowNow();
    if (win === undefined) {
      if (pending !== undefined) {
        log.info(`no reboot tonight: ${pending.reason}`);
        await record('reboot', `no reboot: ${pending.reason}`);
        pending = undefined;
      }
      return;
    }
    if (doneDate === win.date) {
      return;
    }
    if (pending === undefined || pending.date !== win.date) {
      pending = { date: win.date, reason: 'no check has finished' };
    }
    const fail = (reason) => {
      pending.reason = reason;
      log.debug(`No reboot yet: ${reason}`);
    };

    const last = await lastRebootDate();
    if (last === undefined) {
      fail('the storage cannot be read');
      return;
    }
    if (last === win.date) {
      doneDate = win.date;
      pending = undefined;
      return;
    }
    let reason = await uptimeReason();
    if (reason === undefined) {
      reason = await idle.check();
    }
    if (reason !== undefined) {
      fail(reason);
      return;
    }

    //The date goes to the storage first, and is read back by the storage. Without it the device is not rebooted
    const at = new Date().toISOString();
    try {
      await storage.write(LAST_REBOOT_KEY, { date: win.date, at });
    } catch (e) {
      log.error({ 'Error': e, 'Message': 'The date of the reboot could not be stored, the device is not rebooted', 'Associated_Function': 'step()' });
      fail('the storage cannot be written');
      return;
    }
    doneDate = win.date;

    //The storage and the bus take time and the clock may have been changed: the window has to hold now, and again right before the Boot
    const stillInside = () => {
      const now = windowNow();
      return now !== undefined && now.date === win.date;
    };
    if (!stillInside()) {
      log.info('The window ended while the reboot was prepared, the device is not rebooted');
      fail('the window ended before the reboot');
      return;
    }
    await publish(TOPICS.SCHEDULER_REBOOT, { at });

    //The last steps before the Boot: the room is idle (a call, people, USB mode ... may have come while the date was stored and the
    //bus message went out), then the window holds. The stored date is taken back so a later look in this window can try again;
    //if that fails, there is no reboot in this window
    const late = await idle.check();
    if (late !== undefined) {
      try {
        await storage.write(LAST_REBOOT_KEY, last === '' ? null : { date: last });
        doneDate = undefined;
      } catch (e) {
        log.warn({ 'Error': e, 'Message': 'The date of the reboot could not be taken back, no reboot in this window', 'Associated_Function': 'step()' });
      }
      fail(late);
      return;
    }
    if (!stillInside()) {
      log.info('The window ended while the reboot was prepared, the device is not rebooted');
      fail('the window ended before the reboot');
      return;
    }
    pending = undefined;
    log.info(`Rebooting the device (window ${config.reboot.from} to ${config.reboot.to})`);
    try {
      //ASSUMPTION, to verify on a device: SystemUnit Boot takes Action: Restart
      await withTimeout(xapi.Command.SystemUnit.Boot({ Action: 'Restart' }), COMMAND_TIMEOUT_MS, 'SystemUnit Boot');
    } catch (e) {
      if (!TIMEOUT_REGEX.test(String(e && e.message))) {
        //The device refused the Boot: it is not restarting, so the date is taken back and a later look in this window tries again
        log.error({ 'Error': e, 'Message': 'SystemUnit Boot was refused, the device is not rebooted', 'Associated_Function': 'step()' });
        try {
          await storage.write(LAST_REBOOT_KEY, last === '' ? null : { date: last });
          doneDate = undefined;
        } catch (writeError) {
          log.warn({ 'Error': writeError, 'Message': 'The date of the reboot could not be taken back, no reboot in this window', 'Associated_Function': 'step()' });
        }
        pending = { date: win.date, reason: 'SystemUnit Boot was refused' };
        return;
      }
      //The device may go down before it answers
      log.warn({ 'Error': e, 'Message': 'SystemUnit Boot did not answer (the device may be restarting)', 'Associated_Function': 'step()' });
    }
  }

  //Ticks never overlap and never throw
  async function tick() {
    if (busy) {
      return;
    }
    busy = true;
    try {
      await step();
    } catch (e) {
      log.error({ 'Error': e, 'Message': 'The reboot check failed', 'Associated_Function': 'tick()' });
    } finally {
      busy = false;
    }
  }

  //Looks at the start and the end of the window and every retryMinutes in between, so a busy room is tried again
  function start() {
    scheduler.atTime({ name: 'reboot window start', time: config.reboot.from, days: config.reboot.days, fn: tick });
    scheduler.atTime({ name: 'reboot window end', time: config.reboot.to, days: 'daily', fn: tick });
    scheduler.every({ name: 'reboot retry', ms: config.reboot.retryMinutes * 60000, fn: tick });
    return tick();
  }

  return { start };
}

//A job that is not allowed to run yet (the room is busy) is tried again at an interval, a limited number of times.
//All timers are those of the shared scheduler
function createRetrier({ scheduler, intervalMs, log }) {
  let cancel;

  function stop() {
    if (cancel) {
      cancel();
      cancel = undefined;
    }
  }

  //attempt() resolves undefined when the job is done (or has nothing to do), else the reason it did not run (text);
  //giveUp(reason) is called when the last try failed. A new run() of the same retrier ends the one that waits
  async function run({ name, tries, attempt, giveUp }) {
    stop();
    const safe = async () => {
      try {
        return await attempt();
      } catch (e) {
        log.error({ 'Error': e, 'Message': `${name} failed`, 'Associated_Function': 'run()' });
        return 'an error occurred';
      }
    };
    const reason = await safe();
    if (reason === undefined) {
      return;
    }
    if (tries <= 0) {
      giveUp(reason);
      return;
    }
    let left = tries;
    const mine = scheduler.every({
      name: `${name} (again)`,
      ms: intervalMs,
      fn: async () => {
        left--;
        const again = await safe();
        if (again === undefined) {
          mine();
        } else if (left <= 0) {
          mine();
          giveUp(again);
        }
      }
    });
    cancel = mine;
  }

  return { run, stop };
}

//Standby at fixed times, only when the room is idle. A busy room is looked at again every RETRY_MS for STANDBY_GIVE_UP_MINUTES

function createStandby({ idle, scheduler, record, log }) {
  async function activate(entry) {
    const job = `standby ${entry.at}`;
    //ASSUMPTION, to verify on a device: Status Standby State is 'Standby' in standby (and 'Halfwake' or 'Off' otherwise)
    const state = await withTimeout(xapi.status.get('Standby State'), COMMAND_TIMEOUT_MS, 'Status Standby State').catch(() => undefined);
    if (state === 'Standby') {
      log.info(`Standby at ${entry.at}: the device is in standby already`);
      await record(job, 'already in standby');
      return undefined;
    }
    const reason = await idle.check();
    if (reason !== undefined) {
      return reason;
    }
    //ASSUMPTION, to verify on a device: Standby Activate takes no arguments and puts the device in standby
    await withTimeout(xapi.Command.Standby.Activate(), COMMAND_TIMEOUT_MS, 'Standby Activate');
    log.info(`Standby at ${entry.at}: the device was put in standby`);
    await record(job, 'standby');
    return undefined;
  }

  function start() {
    for (const entry of config.standby) {
      const job = `standby ${entry.at}`;
      const retrier = createRetrier({ scheduler, intervalMs: RETRY_MS, log });
      scheduler.atTime({
        name: job,
        time: entry.at,
        days: entry.days,
        fn: () => retrier.run({
          name: job,
          tries: Math.floor(STANDBY_GIVE_UP_MINUTES * 60000 / RETRY_MS),
          attempt: () => activate(entry),
          giveUp: (reason) => {
            log.info(`Standby at ${entry.at} skipped: ${reason}`);
            return record(job, `skipped: ${reason}`);
          }
        })
      });
    }
  }

  return { start };
}

//Timed configuration profiles. At the start every profile is checked against the device (the paths exist, the values are in
//their value space); a profile that is not valid is left out. A profile writes only the values that differ and never touches
//a path of the denylist

//True when the value space is known and the value is not in it
function outsideSpace(space, value) {
  if (space === undefined) {
    return false;
  }
  if (space.type === 'Literal') {
    return !space.values.includes(String(value));
  }
  const number = Number(value);
  return typeof value === 'boolean' || String(value).trim() === '' || !Number.isInteger(number) || number < space.min || number > space.max;
}

//The settings USB mode changes for its session: a profile that sets one of them waits while USB mode is active, also with
//onlyWhenIdle: false
const USB_MODE_PATH = /^(UserInterface Features HideAll|Video Monitors|Video Output Connector|Audio Output (Line|HDMI))\b/i;

function createProfiles({ idle, peers, scheduler, record, caps = createCapabilities(), log }) {
  //The settings of a profile that the device does not reject, or undefined (with the warning) when the profile is not valid
  async function checkDevice(profile) {
    for (const path of Object.keys(profile.set)) {
      const probe = await caps.probeConfig(path);
      if (!probe.value && probe.definitive) {
        log.warn({ 'Message': `profile "${profile.name}" is ignored: Configuration ${path} does not exist on this device`, 'Associated_Function': 'checkDevice()' });
        return false;
      }
      if (outsideSpace(await caps.valueSpace(path), profile.set[path])) {
        log.warn({ 'Message': `profile "${profile.name}" is ignored: the value for ${path} is outside the values the device accepts`, 'Associated_Function': 'checkDevice()' });
        return false;
      }
    }
    return true;
  }

  async function currentValue(path) {
    try {
      return await withTimeout(configNode(path).get(), COMMAND_TIMEOUT_MS, `Configuration ${path}`);
    } catch {
      return undefined;
    }
  }

  //Writes the values that differ; resolves the number of values changed. A value that cannot be written is logged by its path
  async function apply(profile) {
    let changed = 0;
    let failed = 0;
    for (const path of Object.keys(profile.set)) {
      //Checked again right before the write
      if (isDenied(path)) {
        log.error({ 'Message': `Configuration ${path} is refused, a profile may not change it`, 'Associated_Function': 'apply()' });
        failed++;
        continue;
      }
      const value = profile.set[path];
      const current = await currentValue(path);
      if (current !== undefined && String(current) === String(value)) {
        continue;
      }
      try {
        await withTimeout(configNode(path).set(value), COMMAND_TIMEOUT_MS, `Configuration ${path}`);
        changed++;
      } catch (e) {
        failed++;
        log.warn({ 'Error': e, 'Message': `Configuration ${path} could not be set`, 'Associated_Function': 'apply()' });
      }
    }
    return { changed, failed };
  }

  async function run(profile) {
    if (profile.onlyWhenIdle) {
      const reason = await idle.check();
      if (reason !== undefined) {
        return reason;
      }
    } else if (peers && peers.usbModeActive() && Object.keys(profile.set).some((path) => USB_MODE_PATH.test(path))) {
      return 'USB mode is active and the profile changes a setting of USB mode';
    }
    const { changed, failed } = await apply(profile);
    log.info(`Profile "${profile.name}" applied: ${changed} value(s) changed${failed > 0 ? `, ${failed} failed` : ''}`);
    await record(`profile ${profile.name}`, failed > 0 ? `${changed} changed, ${failed} failed` : `${changed} changed`);
    return undefined;
  }

  async function start() {
    for (const profile of config.profiles) {
      if (!await checkDevice(profile)) {
        continue;
      }
      const job = `profile ${profile.name}`;
      const retrier = createRetrier({ scheduler, intervalMs: RETRY_MS, log });
      scheduler.atTime({
        name: job,
        time: profile.at,
        days: profile.days,
        fn: () => retrier.run({
          name: job,
          tries: Math.floor(profile.maxDelayMinutes * 60000 / RETRY_MS),
          attempt: () => run(profile),
          giveUp: (reason) => {
            log.info(`Profile "${profile.name}" skipped: ${reason}`);
            return record(job, `skipped: ${reason}`);
          }
        })
      });
    }
  }

  return { start };
}

//Entry point: timed housekeeping of the device: a nightly reboot window, standby at fixed times and timed configuration profiles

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
  if (!config.reboot.enabled && config.standby.length === 0 && config.profiles.length === 0) {
    log.info('Nothing is scheduled: the reboot is off and there is no standby time or profile. The macro does nothing');
    return;
  }
  const storage = createStorage({ storageMacro: STORAGE_MACRO, template: STORAGE_TEMPLATE, localScript: macroName, logValues: false });
  try {
    await storage.memoryInit();
  } catch (e) {
    log.error({ 'Error': e, 'Message': `${STORAGE_MACRO} is not available, the reboot is not done without it`, 'Associated_Function': 'init()' });
  }
  const bus = createBus({ from: macroName, log });
  bus.start();
  const peers = createPeers({ bus, log, watchUsb: () => config.idle.noUsbMode, watchPrivacy: () => config.idle.noPrivacy });
  const caps = createCapabilities();
  const idle = createIdle({ peers, caps, log });
  //The first query is answered (or not) before the first job can ask whether the room is idle
  await step('The state of USB mode and privacy', () => peers.start());
  //Timers: all of them are those of this scheduler
  const scheduler = createScheduler({ log });
  const recorder = createRecorder({ storage, log });
  await step('The record of the last runs', () => recorder.load());
  await step('The standby times', () => createStandby({ idle, scheduler, record: recorder.record, log }).start());
  await step('The profiles', () => createProfiles({ idle, peers, scheduler, record: recorder.record, caps, log }).start());
  if (config.reboot.enabled) {
    await step('The reboot', () => createReboot({ idle, storage, publish: bus.publish, scheduler, record: recorder.record, log }).start());
  }
}

init().catch((e) => log.error({ 'Error': e, 'Message': 'Scheduler stopped working (fail-safe), the device is left as it is', 'Associated_Function': 'init()' }));
