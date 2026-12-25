/********************************************************
Health_Monitor 1-2-0

Watches a Cisco RoomOS device without any screen: new diagnostics warnings and errors, touch panels and Navigators that
disconnect, video inputs that are not as expected (for example an HDMI to USB bridge), SIP and Webex registration, device
restarts and, once a day, a short summary. Each problem is sent once as JSON to a webhook (or Webex, or Microsoft Teams)
after a grace time, and again as "resolved" when it is over. An alert that cannot be delivered is kept and sent again
later. English and German texts.

Changelog
1-2-0  The file holds no comments any more outside this header and the settings (smaller); Every target has its own
       queue, so one that is down does not hold up the others; a target with an id can move in the list; a redirect is
       not a delivery; Without a target, waiting messages are removed; The log says how to repair a damaged storage
       macro; A device that does not answer the language read no longer stops the start; the storage is also created
       when the list of macros failed at the start; A job is not lost when the clock is corrected after a boot; A
       corrected clock is no restart and holds no alert back; an issue that comes back during the startup grace is not
       reported as fixed; a lookup that fails does not switch a check off; The daily summary counts the open issues
       without a plural; A clock that is set back does not hold waiting messages; two targets with the same id each
       get their message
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

  // Status Video Input Connector <n> Connected, e.g. for a document camera or the PC of the room. Example:
  // list: [{ connector: 3, name: 'Document camera', expect: 'Connected', graceSeconds: 120 }]   (expect and graceSeconds are optional)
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

const LEVELS$1 = ['debug', 'info', 'warn', 'error'];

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


function isMissing(e, pattern = /no match|not found|unknown/i) {
  return pattern.test(String(e && e.message !== undefined ? e.message : e));
}

const isNoEntry = (e) => isMissing(e, /no match/i);

function sameType(a, b) {
  return String(a).toLowerCase() === String(b).toLowerCase();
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
    heartbeatText: 'Open issues: {count} ({issues}). Uptime {uptime}, software {software}.',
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
    heartbeatText: 'Offene Probleme: {count} ({issues}). Laufzeit {uptime}, Software {software}.',
    heartbeatTextOk: 'Keine offenen Probleme. Laufzeit {uptime}, Software {software}.'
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


const macroName = detectMacroName('Health_Monitor');

const STORAGE_MACRO = 'Health_Monitor_Storage';
const STORAGE_TEMPLATE = `var memory = {
	"./_$Info": "Storage of the Health_Monitor macro, do not edit"
}`;

const READ_TIMEOUT_MS$1 = 15000;
const STATE_KEY = 'state';
const KNOWN_KEY = 'peripherals';
const REGISTERED_KEY = 'registered';
const REBOOT_KEY = 'reboot';

const LEVELS = ['Info', 'Warning', 'Error', 'Critical'];
const MAX_DIAGNOSTICS = 20;
const MAX_KNOWN_DEVICES = 50;
const MAX_NAME_LENGTH = 100;
const OUTBOX_TTL_MS = 24 * 3600000;
const MAX_KEY_LENGTH = 200;

const SIP_PATHS = ['SIP Registration 1 Status', 'SIP Registration Status'];
const WEBEX_PATHS = ['Webex Status'];
const UPTIME_PATH = 'SystemUnit Uptime';

const MAX_SLEEP_MS = 3600000;
const UPTIME_STORE_MS = 3600000;
const UPTIME_TOLERANCE_S = 120;
const CLOCK_JUMP_S = 600;
const QUIET_AFTER_MS = 30 * 60000;
const SCHEDULER_STORAGE = 'Scheduler_Storage';
const SCHEDULER_ENTRY = 'Scheduler';
const SCHEDULER_RECORD_MS = 60 * 60000;
const MAX_OPEN_SHOWN = 5;
const MAX_VERSIONS_CHARS = 1000;
const MAX_VERSION_FIELD_CHARS = 300;

const MAX_GRACE_SECONDS = 86400;
const MAX_COOLDOWN_MINUTES = 10080;
const MAX_STARTUP_SECONDS = 3600;
const MAX_INPUTS = 8;
const PERIPHERAL_TYPES_MAX = 10;


const TIME_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;
const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6];
const WEEKDAYS = [1, 2, 3, 4, 5];
const CLOCK_BACK_MS = 60000;
const DAY_MS$1 = 86400000;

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
      if (lastRun - from.getTime() > DAY_MS$1) {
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


const MAX_OPEN = 50;
const MAX_LAST_ALERTS = 200;
const MAX_HELD = 20;

function readIssue(value) {
  const ok = isPlainObject(value) && typeof value.kind === 'string' && typeof value.code === 'string' && isPlainObject(value.vars)
    && typeof value.severity === 'string' && Number.isFinite(value.since) && Number.isFinite(value.graceMs)
    && typeof value.alerted === 'boolean' && typeof value.alertEnd === 'boolean';
  return ok ? value : undefined;
}

function readHeld(value) {
  const ok = isPlainObject(value) && typeof value.key === 'string' && typeof value.kind === 'string' && typeof value.code === 'string'
    && isPlainObject(value.vars) && typeof value.severity === 'string' && typeof value.resolved === 'boolean';
  return ok ? value : undefined;
}

const rankOf = (issue) => (Number.isFinite(issue.rank) ? issue.rank : (issue.severity === 'error' ? 2 : 1));

function createIssues({ storage, delivery, i18n, log }) {
  const t = i18n.t;
  const startupEnd = Date.now() + config.startupGraceSeconds * 1000;
  const issues = new Map();
  const lastAlert = new Map();
  let held = [];
  const firing = new Map();
  let released = false;
  let graceOver = config.startupGraceSeconds <= 0;
  let timer;
  let sending = Promise.resolve();
  let writing;
  let dirty = false;
  let writeWarned = false;
  let capWarned = false;
  let heldWarned = false;
  let unread = false;
  let kept;

  const cooldownMs = () => config.cooldownMinutes * 60000;
  const inStartup = () => !graceOver;

  function clampTimes(now) {
    for (const [key, time] of lastAlert) {
      if (time > now) {
        lastAlert.set(key, now);
      }
    }
    for (const issue of issues.values()) {
      issue.since = Math.min(issue.since, now);
    }
  }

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

  function merge(stored) {
    const now = Date.now();
    for (const [key, value] of Object.entries(isPlainObject(stored.issues) ? stored.issues : {})) {
      if (readIssue(value) && (!kept || kept.includes(value.kind)) && !issues.has(key) && issues.size < MAX_OPEN) {
        issues.set(key, { ...value, since: Math.min(value.since, now) });
      }
    }
    for (const [key, time] of Object.entries(isPlainObject(stored.lastAlert) ? stored.lastAlert : {})) {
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
      log[message.severity === 'info' ? 'info' : 'warn']({ 'Message': `${line} (no target, logged only)`, 'Associated_Function': 'deliverAlert()' });
    } else if (result === 'failed') {
      log.warn({ 'Message': `${line} could not be delivered`, 'Associated_Function': 'deliverAlert()' });
    } else {
      log.info({ 'Message': `${line} ${result === 'queued' ? 'is queued, it is sent when the connection works' : 'was sent'}`, 'Associated_Function': 'deliverAlert()' });
    }
  }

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

  function fire(item, ref = item) {
    if (!item.resolved) {
      lastAlert.set(item.key, Date.now());
    }
    firing.set(ref, item);
    emit(item, ref);
  }

  function releaseHeld() {
    released = true;
    for (const item of held) {
      if (!firing.has(item)) {
        fire(item);
      }
    }
  }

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

  function dueAt(key, issue) {
    const last = lastAlert.get(key);
    return Math.max(issue.since + issue.graceMs, inStartup() ? Infinity : 0, last === undefined ? 0 : last + cooldownMs());
  }

  function schedule() {
    clearTimeout(timer);
    timer = undefined;
    const now = Date.now();
    clampTimes(now);
    let next = Infinity;
    for (const [key, issue] of issues) {
      if (!issue.alerted && !firing.has(issue)) {
        next = Math.min(next, dueAt(key, issue));
      }
    }
    if (next < Infinity) {
      timer = setTimeout(evaluate, Math.min(MAX_SLEEP_MS, Math.max(1, next - now)));
    }
  }

  function evaluate() {
    timer = undefined;
    const now = Date.now();
    clampTimes(now);
    const due = [...issues].filter(([key, issue]) => !issue.alerted && !firing.has(issue) && dueAt(key, issue) <= now);
    for (const [key, issue] of due) {
      fire({ ...issue, key }, issue);
    }
    schedule();
  }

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

  function update(kind, present, { keep } = {}) {
    let changed = false;
    for (const [key, spec] of Object.entries(present)) {
      const existing = issues.get(key);
      if (existing) {
        Object.assign(existing, spec);
      } else if (makeRoom(spec, present)) {
        const back = held.findIndex((entry) => entry.key === key && entry.resolved && !firing.has(entry));
        if (back >= 0) {
          held.splice(back, 1);
        }
        issues.set(key, { ...spec, kind, since: Date.now(), alerted: back >= 0 });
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

  function event({ key, kind, code, vars, severity }) {
    const now = Date.now();
    clampTimes(now);
    const last = lastAlert.get(key);
    if (last !== undefined && now - last < cooldownMs()) {
      log.info(`Alert "${key}" is not sent again: the last one is less than ${config.cooldownMinutes} minutes old`);
      return;
    }
    dispatch({ key, kind, code, vars, severity, resolved: false });
  }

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

  function summary() {
    const titles = [...issues.values()].map((issue) => t(`${issue.code}Title`, issue.vars));
    return { count: titles.length, text: titles.slice(0, MAX_OPEN_SHOWN).join('; ') + (titles.length > MAX_OPEN_SHOWN ? '; …' : '') };
  }

  function begin() {
    const over = () => {
      graceOver = true;
      releaseHeld();
      schedule();
    };
    const left = Math.min(startupEnd - Date.now(), config.startupGraceSeconds * 1000);
    if (left <= 0) {
      over();
    } else {
      setTimeout(over, left);
    }
    schedule();
  }

  return { load, update, event, keepKinds, summary, begin };
}


function capKey(key) {
  return key.length <= MAX_KEY_LENGTH ? key : `${key.slice(0, MAX_KEY_LENGTH - 9)}~${hashText(key)}`;
}


function readStatus(path, { list = false } = {}) {
  return attempt('readStatus()', `Reading "${path}"`, () => {
    const read = withTimeout(xapi.status.get(path), READ_TIMEOUT_MS$1, `Reading ${path}`);
    return list ? read.catch((e) => {
      if (isNoEntry(e)) {
        return [];
      }
      throw e;
    }) : read;
  });
}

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

const shown = (value) => (value === undefined || value === null || String(value) === '' ? 'unknown' : String(value));


const PATH$1 = 'Diagnostics Message';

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

async function startDiagnostics({ issues, caps, log }) {
  const probe = await caps.probeStatus(PATH$1);
  if (!probe.value && probe.definitive) {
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


const PATH = 'Peripherals ConnectedDevice';



async function startPeripherals({ issues, caps, storage, log }) {
  const probe = await caps.probeStatus(PATH);
  if (!probe.value && probe.definitive) {
    log.info(`Status ${PATH} does not exist on this device, the peripherals check is off`);
    return [];
  }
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


const pathOf = (connector) => `Video Input Connector ${connector} Connected`;

const SYNONYMS = { true: 'connected', connected: 'connected', false: 'disconnected', disconnected: 'disconnected' };
const normal = (value) => {
  const text = String(value).toLowerCase();
  return SYNONYMS[text] || text;
};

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
    followed = await follow(pathOf(item.connector), refresh, log) || followed;
  }
  return followed ? ['input'] : [];
}


const CHECKS = [
  { id: 'sip', paths: SIP_PATHS, option: 'sip' },
  { id: 'webex', paths: WEBEX_PATHS, option: 'webex' }
];

async function startRegistration({ issues, caps, storage, log }) {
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


async function readUptime(caps) {
  if (!await caps.hasStatus(UPTIME_PATH)) {
    return undefined;
  }
  const seconds = Number(await readStatus(UPTIME_PATH));
  return Number.isFinite(seconds) && seconds >= 0 ? seconds : undefined;
}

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
    return Number.isFinite(ago) && ago >= -60000 && ago <= SCHEDULER_RECORD_MS;
  } catch {
    return false;
  }
}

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
    const elapsed = Number.isFinite(stored.at) ? (Date.now() - stored.at) / 1000 : 0;
    const grown = uptime - stored.uptime;
    const clockJumped = elapsed < 0 || elapsed - grown > CLOCK_JUMP_S;
    if (uptime < stored.uptime || (stored.uptime <= CLOCK_JUMP_S && !clockJumped && elapsed - grown > UPTIME_TOLERANCE_S)) {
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


const COMMAND_TIMEOUT_MS = 15000;
const SIZE_BUDGET_MS = 60000;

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

async function readSize(name) {
  const answer = await withTimeout(xapi.Command.Macros.Macro.Get({ Name: name, Content: 'True' }), COMMAND_TIMEOUT_MS, `Macros Macro Get ${safeName(name)}`);
  const found = [].concat((answer && answer.Macro) || []).find((entry) => entry && entry.Name === name);
  if (!found || typeof found.Content !== 'string') {
    throw new Error('the answer has no content for this macro');
  }
  return { bytes: utf8Length(found.Content), version: parseVersion(found.Content) };
}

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

const byName = (a, b) => {
  const x = a.name.toLowerCase();
  const y = b.name.toLowerCase();
  return x < y ? -1 : x > y ? 1 : (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
};


const DAY_MS = 24 * 3600000;
const KEY = 'storage';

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
      issues.update(KEY, present, summary.warn || summary.unknown === 0 ? undefined : { keep: new Set([KEY]) });
      log.info({ 'Message': `Macro storage: ${summary.unknown > 0 ? 'at least ' : ''}${formatKb(summary.totalBytes, 'en')} KB of ${limitKb} KB (${Math.floor(summary.percent)} %) used by ${macros.length} macro(s)`, 'Associated_Function': 'measure()' });
    }
    return { macros, summary };
  }

  function run() {
    if (!running) {
      running = measure().finally(() => {
        running = undefined;
      });
    }
    return running;
  }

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


const PERIPHERALS = 'Peripherals ConnectedDevice';
const DEVICE_ID = /^\d{1,6}$/;
const MAX_DEVICES = 5;
const MAX_PROBE_MS = 20000;

const FIGURES = [
  { key: 'temperature', field: 'Temperature', suffix: ' °C', path: 'RoomAnalytics AmbientTemperature', min: -50, max: 100, digits: 1 },
  { key: 'humidity', field: 'Humidity', suffix: ' %', path: 'RoomAnalytics RelativeHumidity', min: 0, max: 100, digits: 0 },
  { key: 'airQuality', field: 'Air quality', suffix: '', path: 'RoomAnalytics AirQuality Index', min: 0, max: 100000, digits: 0 }
];

const DECIMAL = /^-?\d+(\.\d+)?$/;
const toNumber = (value) => (typeof value === 'number' ? value : typeof value === 'string' && DECIMAL.test(value) ? Number(value) : NaN);

function createRoomFigures({ caps, log }) {
  let deadline = 0;
  const timeLeft = () => deadline - Date.now();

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


function startHeartbeat({ issues, delivery, caps, usage, i18n, log }) {
  if (config.heartbeat.at === '') {
    return undefined;
  }
  const scheduler = createScheduler({ log });
  const room = createRoomFigures({ caps, log });

  async function send() {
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
  issues.keepKinds(kinds);
  if (config.reboot.enabled) {
    await step('The restart check', () => startReboot({ issues, caps, storage, log }));
  }
  await step('The summary', () => startHeartbeat({ issues, delivery, caps, usage, i18n, log }));
  issues.begin();
  log.info(`Health_Monitor is watching: ${kinds.join(', ') || 'nothing'}`);
}

init().catch((e) => log.error({ 'Error': e, 'Message': 'Health_Monitor stopped working (fail-safe), nothing is watched', 'Associated_Function': 'init()' }));
