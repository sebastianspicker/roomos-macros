/********************************************************
Scheduler 1-1-0

Timed housekeeping for a Cisco RoomOS device, with three jobs that all do nothing until they are configured: a nightly
reboot inside a time window (only when the room is idle and the device has been up for some hours), standby at fixed
times (only when the room is idle) and timed configuration profiles (a set of configuration values applied at a time,
optionally only when the room is idle). The room is idle when there is no call, no presentation, nobody in the room and
neither USB mode nor privacy mode is active. A reboot is written to the storage before the device is restarted, so it
cannot repeat.

Changelog
1-1-0  The file holds no comments any more outside this header and the settings (smaller); The log says how to repair
       a damaged storage macro; the storage is also created when the list of macros failed at the start; A job is not
       lost when the clock is corrected after a boot; A waiting profile leaves a path alone that a later one set;
       profiles wait for USB mode also with noUsbMode false; an unknown presence is named; A later profile that was
       skipped holds nothing back; USB mode is asked again before a profile changes one of its settings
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


const COMMAND_TIMEOUT_MS$1 = 15000;
const MAX_TEXT_LENGTH = 255;
const MAX_RECEIVED_LENGTH = 4096;
const QUERY_ANSWER_INTERVAL_MS = 1000;
const ENVELOPE_VERSION = 1;
const QUERY_TOPIC = '$query';

const TOPICS = {
  USB_MODE: 'usb-mode/state',
  PRIVACY: 'privacy/state',
  SCHEDULER_REBOOT: 'scheduler/reboot'};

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


function isMissing(e, pattern = /no match|not found|unknown/i) {
  return pattern.test(String(e && e.message !== undefined ? e.message : e));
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


const macroName = detectMacroName('Scheduler');

const STORAGE_MACRO = 'Scheduler_Storage';
const STORAGE_TEMPLATE = `var memory = {
	"./_$Info": "Storage of the Scheduler macro, do not edit"
}`;

const LAST_REBOOT_KEY = 'lastReboot';
const LAST_RUN_KEY = 'lastRun';

const COMMAND_TIMEOUT_MS = 15000;
const RETRY_MS = 300000;
const STANDBY_GIVE_UP_MINUTES = 60;
const MAX_RETRY_MINUTES = 120;
const MAX_UPTIME_HOURS = 8760;
const MAX_DELAY_MINUTES = 1440;
const MAX_NAME_LENGTH = 60;
const MAX_ENTRIES = 20;

const DENYLIST = [
  'Macros', 'Network', 'NetworkServices', 'Security', 'Provisioning', 'HttpClient', 'SystemUnit', 'UserManagement', 'Peripherals Pairing',
  'SIP', 'H323', 'Webex', 'Time'
];

const configWarn = (log, context = 'checkConfig()') => (message) => log.warn({ 'Message': message, 'Associated_Function': context });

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


const flag = [(value) => typeof value === 'boolean', 'true or false'];
const whole = (min, max) => (value) => Number.isInteger(value) && value >= min && value <= max;
const time = [(value) => parseTime(value) !== null, "a time like '02:00'"];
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

const PATH_REGEX = /^[A-Za-z][A-Za-z0-9]*(?: [A-Za-z0-9]+)*$/;

function isDenied(path) {
  const words = String(path).trim().split(/\s+/).map((word) => word.toLowerCase());
  return DENYLIST.some((entry) => entry.split(' ').every((word, index) => words[index] === word.toLowerCase()));
}

function checkConfig(log) {
  const warn = configWarn(log);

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


function createPeers({ bus, log, watchUsb, watchPrivacy }) {
  const active = {};
  const owned = new Set();
  const clearListeners = [];
  const reasons = {
    [TOPICS.USB_MODE]: { code: 'usb', text: 'USB mode is active' },
    [TOPICS.PRIVACY]: { code: 'privacy', text: 'privacy mode is active' }
  };

  function accept(topic, data) {
    if (isPlainObject(data) && typeof data.active === 'boolean') {
      owned.add(topic);
      const was = active[topic] === true;
      active[topic] = data.active;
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

  async function start() {
    const topics = watched();
    for (const topic of topics) {
      active[topic] = false;
      bus.subscribe(topic, (data) => accept(topic, data));
    }
    await Promise.all(topics.map((topic) => bus.query(topic)));
  }

  async function refresh() {
    await Promise.all(watched().filter((topic) => owned.has(topic)).map((topic) => bus.query(topic)));
  }

  function blocked() {
    const topic = watched().find((name) => active[name] === true);
    return topic === undefined ? undefined : reasons[topic];
  }

  const onClear = (fn) => { clearListeners.push(fn); };

  const usbModeActive = () => active[TOPICS.USB_MODE] === true;

  return { start, refresh, blocked, onClear, usbModeActive };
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


const ACTIVE_CALLS = 'SystemUnit State NumberOfActiveCalls';
const IN_PROGRESS_CALLS = 'SystemUnit State NumberOfInProgressCalls';
const PRESENTATION = 'Conference Presentation LocalInstance';
const PRESENCE = 'RoomAnalytics PeoplePresence';
const NO_MATCH_REGEX = /no match on address expression/i;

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
    if (value === 'No') {
      return undefined;
    }
    return value === 'Yes' ? 'people are in the room' : 'the presence is unknown (is presence detection on?)';
  }

  async function check() {
    const peerReason = () => (peers.blocked() || {}).text;
    if (peers.blocked() === undefined) {
      await peers.refresh();
    }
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


function dateKey(date) {
  const two = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}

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
  for (const offset of [0, -1]) {
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset, begin.hours, begin.minutes);
    const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset + (crossing ? 1 : 0), finish.hours, finish.minutes);
    if (now.getTime() >= start.getTime() && now.getTime() < end.getTime() + afterMs && allowed.includes(start.getDay())) {
      return { start, end, date: dateKey(start) };
    }
  }
  return undefined;
}


const UPTIME = 'SystemUnit Uptime';
const TIMEOUT_REGEX = /timed out after/;

function createReboot({ idle, storage, publish, scheduler, record, log }) {
  let pending;
  let doneDate;
  let busy = false;

  const windowNow = () => windowAt(new Date(), config.reboot.from, config.reboot.to, { days: config.reboot.days });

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

    const at = new Date().toISOString();
    try {
      await storage.write(LAST_REBOOT_KEY, { date: win.date, at });
    } catch (e) {
      log.error({ 'Error': e, 'Message': 'The date of the reboot could not be stored, the device is not rebooted', 'Associated_Function': 'step()' });
      fail('the storage cannot be written');
      return;
    }
    doneDate = win.date;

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
      await withTimeout(xapi.Command.SystemUnit.Boot({ Action: 'Restart' }), COMMAND_TIMEOUT_MS, 'SystemUnit Boot');
    } catch (e) {
      if (!TIMEOUT_REGEX.test(String(e && e.message))) {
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
      log.warn({ 'Error': e, 'Message': 'SystemUnit Boot did not answer (the device may be restarting)', 'Associated_Function': 'step()' });
    }
  }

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

  function start() {
    scheduler.atTime({ name: 'reboot window start', time: config.reboot.from, days: config.reboot.days, fn: tick });
    scheduler.atTime({ name: 'reboot window end', time: config.reboot.to, days: 'daily', fn: tick });
    scheduler.every({ name: 'reboot retry', ms: config.reboot.retryMinutes * 60000, fn: tick });
    return tick();
  }

  return { start };
}

function createRetrier({ scheduler, intervalMs, log }) {
  let cancel;

  function stop() {
    if (cancel) {
      cancel();
      cancel = undefined;
    }
  }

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


function createStandby({ idle, scheduler, record, log }) {
  async function activate(entry) {
    const job = `standby ${entry.at}`;
    const state = await withTimeout(xapi.status.get('Standby State'), COMMAND_TIMEOUT_MS, 'Status Standby State').catch(() => undefined);
    if (state === 'Standby' || state === 'EnteringStandby') {
      log.info(`Standby at ${entry.at}: the device is in standby already`);
      await record(job, 'already in standby');
      return undefined;
    }
    const reason = await idle.check();
    if (reason !== undefined) {
      return reason;
    }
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

const USB_MODE_PATH = /^(UserInterface Features HideAll|Video Monitors|Video Output Connector|Audio Output (Line|HDMI))\b/i;

function createProfiles({ idle, peers, scheduler, record, caps = createCapabilities(), log }) {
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

  const owner = new Map();
  let sequence = 0;
  let applying = Promise.resolve();
  const pathKey = (path) => path.trim().replace(/\s+/g, ' ').toLowerCase();

  async function apply(profile, turn) {
    let changed = 0;
    let failed = 0;
    let replaced = 0;
    for (const path of Object.keys(profile.set)) {
      if ((owner.get(pathKey(path)) || 0) > turn) {
        replaced++;
        continue;
      }
      owner.set(pathKey(path), turn);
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
    return { changed, failed, replaced };
  }

  async function run(profile, turn) {
    if (profile.onlyWhenIdle) {
      const reason = await idle.check();
      if (reason !== undefined) {
        return reason;
      }
    }
    if (peers && Object.keys(profile.set).some((path) => USB_MODE_PATH.test(path))) {
      await peers.refresh();
      if (peers.usbModeActive()) {
        return 'USB mode is active and the profile changes a setting of USB mode';
      }
    }
    const applied = applying.then(() => apply(profile, turn));
    applying = applied.catch(() => {});
    const { changed, failed, replaced } = await applied;
    const notes = `${failed > 0 ? `, ${failed} failed` : ''}${replaced > 0 ? `, ${replaced} left to a later profile` : ''}`;
    log.info(`Profile "${profile.name}" applied: ${changed} value(s) changed${notes}`);
    await record(`profile ${profile.name}`, `${changed} changed${notes}`);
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
        fn: () => {
          const turn = ++sequence;
          return retrier.run({
            name: job,
            tries: Math.floor(profile.maxDelayMinutes * 60000 / RETRY_MS),
            attempt: () => run(profile, turn),
            giveUp: (reason) => {
              log.info(`Profile "${profile.name}" skipped: ${reason}`);
              return record(job, `skipped: ${reason}`);
            }
          });
        }
      });
    }
  }

  return { start };
}


const log = createLogger(macroName);

const step = createStep(log);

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
  const usbPeers = config.idle.noUsbMode ? peers : createPeers({ bus, log, watchUsb: () => true, watchPrivacy: () => false });
  const caps = createCapabilities();
  const idle = createIdle({ peers, caps, log });
  await step('The state of USB mode and privacy', () => Promise.all([peers.start(), usbPeers === peers ? undefined : usbPeers.start()]));
  const scheduler = createScheduler({ log });
  const recorder = createRecorder({ storage, log });
  await step('The record of the last runs', () => recorder.load());
  await step('The standby times', () => createStandby({ idle, scheduler, record: recorder.record, log }).start());
  await step('The profiles', () => createProfiles({ idle, peers: usbPeers, scheduler, record: recorder.record, caps, log }).start());
  if (config.reboot.enabled) {
    await step('The reboot', () => createReboot({ idle, storage, publish: bus.publish, scheduler, record: recorder.record, log }).start());
  }
}

init().catch((e) => log.error({ 'Error': e, 'Message': 'Scheduler stopped working (fail-safe), the device is left as it is', 'Associated_Function': 'init()' }));
