/********************************************************
Call_Guard 1-0-5

Call policy for a Cisco RoomOS device: outgoing calls are allowed only to destinations on a list (domains, numbers, number
prefixes). Any other outgoing call is hung up at once and the room sees an alert in German or English. Emergency numbers are
never blocked. Optionally incoming calls from other remotes are rejected too. With a PIN in the configuration a button lets
an administrator allow every call for a limited time. With an empty list the macro does nothing.

Changelog
1-0-5  The log says the bypass stays locked while Call_Guard_Storage is not available
1-0-4  An @ after ; or >, a ? header or a % in the parameters makes an address unclear (blocked, no emergency call); a number with parameters
       is no emergency call; an allow list that is not a list or whose entries are all invalid blocks every call except alwaysAllow and
       the bypass; the panel is saved again when its stored hash cannot be read
1-0-3  The configuration example names the Zoom X domain (zmeu.us) that a zoomcrc.com call can show
1-0-2  The log names only the kind of the destination (number, SIP URI, other), no part of the address
1-0-1  A blocked call that was answered meanwhile is disconnected instead of rejected; a Reject that fails falls back to Disconnect;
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
   Call_Guard_Storage
   - Call_Guard_Storage is created automatically when this script loads, only when a bypass PIN is configured
   - It holds the lockout state of the PIN and the hash of the bypass button
********************************************************/
import xapi from 'xapi';

//Configuration that is edited on the device
//[Call_Guard Configuration Start]************************/
const config = {
  // The destinations that may be called (empty = Call_Guard is inactive and does nothing). Each entry is one of:
  //   a domain:        'zoomcrc.com' matches user@zoomcrc.com and user@x.zoomcrc.com; '.zoomcrc.com' (leading dot) only subdomains
  //   an exact number: '+493413355' (spaces, hyphens and brackets are ignored; write the number as the device shows it: with + or 00)
  //   a number prefix: 'prefix:+49341' (every number that starts with it)
  //   an IPv4 address: '10.1.2.3' matches that address only
  // A SIP address (user@host) is judged by its host only, a number without @ only by the number entries. A domain needs a dot and
  // must be plain ASCII (an international name in punycode: xn--...). An address that is not clear (more than one @, a maddr
  // parameter, another scheme than sip, sips, h323 or tel, an IPv6 address) is never allowed.
  // Zoom X (Telekom) shows a zoomcrc.com call as ...@lej.zmeu.us: list both, ['zoomcrc.com', 'zmeu.us']
  allow: [],

  // Exact numbers that are never blocked (a bare number only, no @ and no host). Extend it per country, for example '911' or '999'
  alwaysAllow: ['112', '110'],

  // true: incoming calls from remotes that are not allowed are rejected (or hung up) too
  blockIncoming: false,

  // An outgoing call is decided as soon as its remote number is known. When it is not known after numberWaitMs milliseconds
  // (500 to 30000), or when the call connects without one, unknownAction applies: 'allow' (a warning is logged) or 'disconnect'.
  // WARNING: with 'disconnect' an emergency call whose number the device never reports would be hung up
  numberWaitMs: 5000,
  unknownAction: 'allow',

  // A button that allows every call for a limited time after a PIN. Without a valid pin (4 to 8 digits as text) there is no button
  bypass: {
    pin: '',
    // How long the bypass lasts, in minutes (1 to 60). It also ends when the device goes to standby
    minutes: 10,
    // Where the button is shown: 'HomeScreen', 'HomeScreenAndCallControls', 'CallControls' or 'ControlPanel'
    location: 'HomeScreenAndCallControls'
  },

  // 'auto' follows the device UI language (German -> 'de', anything else -> 'en'); 'en' or 'de' forces one
  language: 'auto',

  // Overrides of single texts (the keys are in texts.js), e.g.
  // texts: { en: { blockedTitle: 'Call blocked' }, de: { blockedTitle: 'Anruf gesperrt' } }
  texts: { en: {}, de: {} }
};
//[Call_Guard Configuration End]************************/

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

function escapeXml(text) {
  return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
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

const pad = (n) => (n < 10 ? '0' : '') + n;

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
    return isNaN(d.getTime()) ? '' : `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  //de: 'DD.MM.YYYY', en: 'YYYY-MM-DD'
  function formatDate(date) {
    const d = toDate(date);
    if (isNaN(d.getTime())) {
      return '';
    }
    const day = pad(d.getDate());
    const month = pad(d.getMonth() + 1);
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

//Builders for the XML of UI extensions (RoomOS 11, Extensions version 1.11) and the install of a panel

const XML_VERSION = '1.11';
const LOCATIONS$1 = ['HomeScreen', 'HomeScreenAndCallControls', 'CallControls', 'ControlPanel', 'Hidden'];
const ID_REGEX = /^[A-Za-z0-9_-]+$/;
//The values of the Options of a widget (icon, style, align, fontSize, columns, size)
const OPTION_REGEX = /^[A-Za-z0-9_.#-]+$/;
//Drops the characters that XML 1.0 does not allow (control characters except tab, newline and carriage return)
const stripInvalidXml = (value) => Array.from(String(value)).filter((ch) => {
  const code = ch.charCodeAt(0);
  return code >= 0x20 || code === 0x09 || code === 0x0A || code === 0x0D;
}).join('');
const COMMAND_TIMEOUT_MS$3 = 15000;

//*****[Builders]***********************/
const tag = (name, content) => `<${name}>${content}</${name}>`;
const textTag = (name, value) => tag(name, escapeXml(stripInvalidXml(value)));
const defined = (value) => value !== undefined && value !== null;

//'size=2;icon=power', keys with an undefined value are left out
function options(map) {
  return Object.keys(map).filter(key => defined(map[key])).map(key => {
    if (!OPTION_REGEX.test(String(map[key]))) {
      throw new Error(`Invalid value "${map[key]}" for the option ${key}: only A-Z, a-z, 0-9, _, ., # and - are allowed`);
    }
    return `${key}=${map[key]}`;
  }).join(';');
}

function makeBuilders(checkId) {
  const id = (value) => {
    if (typeof value !== 'string' || !ID_REGEX.test(value)) {
      throw new Error(`Invalid id "${value}": only A-Z, a-z, 0-9, _ and - are allowed`);
    }
    checkId(value);
    return value;
  };

  const widget = (widgetId, type, name, opts, extra = '') => tag('Widget', [
    textTag('WidgetId', id(widgetId)),
    defined(name) ? textTag('Name', name) : '',
    textTag('Type', type),
    opts ? textTag('Options', opts) : '',
    extra
  ].join(''));

  const joined = (items) => (items || []).filter(Boolean).join('');

  return {
    //pages empty: the panel is an action button. icon is a built-in RoomOS icon name (Info, Camera, Help, Language, Microphone, Sliders, ...)
    panel({ id: panelId, name, location = 'HomeScreen', icon = 'Info', color, order, activityType = 'Custom', pages = [] }) {
      if (!LOCATIONS$1.includes(location)) {
        throw new Error(`Invalid panel location "${location}"`);
      }
      if (!OPTION_REGEX.test(String(icon))) {
        throw new Error(`Invalid panel icon "${icon}"`);
      }
      return `<Extensions>${tag('Version', XML_VERSION)}${tag('Panel', [
        defined(order) ? textTag('Order', order) : '',
        textTag('PanelId', id(panelId)),
        tag('Origin', 'local'),
        textTag('Location', location),
        textTag('Icon', icon),
        defined(color) ? textTag('Color', color) : '',
        textTag('Name', name),
        textTag('ActivityType', activityType),
        joined(pages)
      ].join(''))}</Extensions>`;
    },
    page({ id: pageId, name, rows, hideRowNames }) {
      return tag('Page', [
        textTag('Name', name),
        joined(rows),
        textTag('PageId', id(pageId)),
        hideRowNames ? textTag('Options', 'hideRowNames=1') : ''
      ].join(''));
    },
    //A row without any widget is left out (an empty row is invalid)
    row({ name, widgets }) {
      const content = joined(widgets);
      return content ? tag('Row', (defined(name) ? textTag('Name', name) : '') + content) : '';
    },
    button: ({ id: widgetId, text, size = 2 }) => widget(widgetId, 'Button', text, options({ size })),
    iconButton: ({ id: widgetId, icon, size = 1 }) => widget(widgetId, 'Button', undefined, options({ size, icon })),
    toggle: ({ id: widgetId }) => widget(widgetId, 'ToggleButton', undefined, options({ size: 1 })),
    slider: ({ id: widgetId, size = 4 }) => widget(widgetId, 'Slider', undefined, options({ size })),
    groupButton({ id: widgetId, options: choices = [], columns, size = 4 }) {
      const values = choices.map(({ key, name }) => tag('Value', textTag('Key', key) + textTag('Name', name)));
      return widget(widgetId, 'GroupButton', undefined, options({ size, columns }), tag('ValueSpace', values.join('')));
    },
    spinner: ({ id: widgetId, style = 'horizontal' }) => widget(widgetId, 'Spinner', undefined, options({ size: 2, style })),
    text: ({ id: widgetId, text, size = 4, fontSize, align }) => widget(widgetId, 'Text', text, options({ size, fontSize, align })),
    dpad: ({ id: widgetId }) => widget(widgetId, 'DirectionalPad', undefined, options({ size: 3 }))
  };
}

//Builders that also require every id to start with prefix (the prefix of the macro)
function createPanelKit(prefix) {
  if (!ID_REGEX.test(prefix)) {
    throw new Error(`Invalid prefix "${prefix}"`);
  }
  return makeBuilders((value) => {
    if (!value.startsWith(prefix)) {
      throw new Error(`Id "${value}" does not start with "${prefix}"`);
    }
  });
}

//*****[Install]************************/
const validId = (value) => ID_REGEX.test(value);

//Every PanelId in an Extensions List answer
function collectPanelIds(node, ids = []) {
  if (node === null || typeof node !== 'object') {
    return ids;
  }
  for (const key of Object.keys(node)) {
    if (key === 'Panel') {
      for (const entry of [].concat(node[key])) {
        if (entry && entry.PanelId !== undefined) {
          ids.push(String(entry.PanelId));
        }
      }
    } else {
      collectPanelIds(node[key], ids);
    }
  }
  return ids;
}

//Every PanelId on the device; resolves [] when the list cannot be read
async function listPanelIds() {
  const ids = await attempt('listPanelIds()', 'Reading the UI extensions', async () => collectPanelIds(
    await withTimeout(xapi.Command.UserInterface.Extensions.List(), COMMAND_TIMEOUT_MS$3, 'UserInterface Extensions List')));
  return ids || [];
}

//Saves the panel only when it is missing on the device or its XML changed since the last save
//(the hash is kept in the storage of the macro; without storage only a missing panel is saved).
//Saving a panel drops its widget values, so callers reset their widget cache after { saved: true }.
//ok: the panel with this XML is on the device afterwards (saved now, or unchanged); false when it is invalid or the save failed
async function installPanel({ id, xml, storage, log = createLogger('panel') }) {
  if (!validId(id)) {
    log.error({ 'Message': `Invalid PanelId "${id}", the panel is not saved`, 'Associated_Function': 'installPanel()' });
    return { saved: false, ok: false };
  }
  const hash = hashText(xml);
  const key = `panelHash.${id}`;

  let missing = false;
  try {
    const list = await withTimeout(xapi.Command.UserInterface.Extensions.List(), COMMAND_TIMEOUT_MS$3, 'UserInterface Extensions List');
    missing = !collectPanelIds(list).includes(id);
  } catch (e) {
    log.warn({ 'Error': e, 'Message': 'The panel list cannot be read, the stored hash decides', 'Associated_Function': 'installPanel()' });
  }

  let changed = false;
  let unknownHash = false;
  if (storage) {
    let stored;
    try {
      stored = await storage.read(key);
    } catch (e) {
      //NOT_FOUND: the panel was never saved with a hash. Another error: the hash is unknown, so the panel is saved again
      if (!e || e.code !== 'NOT_FOUND') {
        unknownHash = true;
        log.warn({ 'Error': e, 'Message': `The hash of the panel "${id}" cannot be read, the panel is saved again`, 'Associated_Function': 'installPanel()' });
      }
    }
    changed = unknownHash || stored !== hash;
  }
  if (!missing && !changed) {
    return { saved: false, ok: true };
  }

  try {
    await withTimeout(xapi.Command.UserInterface.Extensions.Panel.Save({ PanelId: id }, xml), COMMAND_TIMEOUT_MS$3, `Panel Save ${id}`);
  } catch (e) {
    log.error({ 'Error': e, 'Message': `Saving the panel "${id}" failed`, 'Associated_Function': 'installPanel()' });
    return { saved: false, ok: false };
  }
  if (storage) {
    try {
      await storage.write(key, hash);
    } catch (e) {
      log.error({ 'Error': e, 'Message': `The hash of the panel "${id}" could not be stored`, 'Associated_Function': 'installPanel()' });
    }
  }
  return { saved: true, ok: true };
}

//Resolves true when the command worked
function removePanel(id) {
  if (!validId(id)) {
    createLogger('panel').error({ 'Message': `Invalid PanelId "${id}", the panel is not removed`, 'Associated_Function': 'removePanel()' });
    return Promise.resolve(false);
  }
  return attempt('removePanel()', `Removing panel "${id}"`, async () => {
    await withTimeout(xapi.Command.UserInterface.Extensions.Panel.Remove({ PanelId: id }), COMMAND_TIMEOUT_MS$3, `Panel Remove ${id}`);
    return true;
  }).then(Boolean);
}

//Widget events and values of UI extensions: dispatch by exact id, cached SetValue and a guard against slider feedback

const COMMAND_TIMEOUT_MS$2 = 5000;
//After a slider was released the device may still send older status; feedback in that window would snap the slider back
const RELEASE_WINDOW_MS = 1500;
//A drag whose 'released' event got lost does not block the widget for good
const DRAG_STALE_MS = 10000;

function createWidgets({ log = createLogger('widgets') } = {}) {
  const handlers = new Map();
  const panelHandlers = new Map();
  const cache = new Map();   // WidgetId -> last value sent
  const drags = new Map();   // WidgetId -> { down, slider, last }
  let started = false;

  function run(handler, event, what) {
    try {
      const result = handler(event);
      if (result && typeof result.catch === 'function') {
        result.catch(e => log.error({ 'Error': e, 'Message': `The handler of ${what} failed`, 'Associated_Function': 'createWidgets()' }));
      }
    } catch (e) {
      log.error({ 'Error': e, 'Message': `The handler of ${what} failed`, 'Associated_Function': 'createWidgets()' });
    }
  }

  //'pressed' or a numeric 'changed' (a toggle sends 'on'/'off') starts a drag, 'released' ends it.
  //Only a widget that sent numeric 'changed' events is a slider and keeps the guard for RELEASE_WINDOW_MS
  function track(event) {
    const id = event.WidgetId;
    const now = Date.now();
    const state = drags.get(id) || { down: false, slider: false, last: 0 };
    const numeric = /^\d+$/.test(String(event.Value));
    if (event.Type === 'pressed' || (event.Type === 'changed' && numeric)) {
      state.down = true;
      state.slider = state.slider || event.Type === 'changed';
      state.last = now;
    } else if (event.Type === 'released') {
      state.down = false;
      state.last = now;
    } else {
      return;
    }
    drags.set(id, state);
  }

  function dragging(id) {
    const state = drags.get(id);
    if (!state) {
      return false;
    }
    const age = Date.now() - state.last;
    return state.down ? age < DRAG_STALE_MS : state.slider && age < RELEASE_WINDOW_MS;
  }

  function onAction(event) {
    if (!event || event.WidgetId === undefined) {
      return;
    }
    track(event);
    //The user changed the widget, so the device may no longer show the value that was sent last
    cache.delete(event.WidgetId);
    const handler = handlers.get(event.WidgetId);
    if (handler) {
      run(handler, { Type: event.Type, Value: event.Value, WidgetId: event.WidgetId }, `widget "${event.WidgetId}"`);
    }
  }

  function onPanelClicked(event) {
    const handler = event && panelHandlers.get(event.PanelId);
    if (handler) {
      run(handler, event, `panel "${event.PanelId}"`);
    }
  }

  //One listener per event for all widgets and panels; calling start() again does nothing
  function start() {
    if (started) {
      return;
    }
    started = true;
    try {
      xapi.Event.UserInterface.Extensions.Widget.Action.on(onAction);
      xapi.Event.UserInterface.Extensions.Panel.Clicked.on(onPanelClicked);
    } catch (e) {
      log.error({ 'Error': e, 'Message': 'Cannot listen to widget and panel events', 'Associated_Function': 'start()' });
    }
  }

  //Resolves true when the value was sent
  async function set(id, value) {
    const text = String(value);
    if (cache.get(id) === text || dragging(id)) {
      return false;
    }
    cache.set(id, text);
    try {
      await withTimeout(xapi.Command.UserInterface.Extensions.Widget.SetValue({ WidgetId: id, Value: text }), COMMAND_TIMEOUT_MS$2, `Widget SetValue ${id}`);
      return true;
    } catch (e) {
      if (cache.get(id) === text) {
        cache.delete(id);
      }
      log.error({ 'Error': e, 'Message': `Setting the widget "${id}" failed`, 'Associated_Function': 'set()' });
      return false;
    }
  }

  async function unset(id) {
    cache.delete(id);
    try {
      await withTimeout(xapi.Command.UserInterface.Extensions.Widget.UnsetValue({ WidgetId: id }), COMMAND_TIMEOUT_MS$2, `Widget UnsetValue ${id}`);
      return true;
    } catch (e) {
      log.error({ 'Error': e, 'Message': `Unsetting the widget "${id}" failed`, 'Associated_Function': 'unset()' });
      return false;
    }
  }

  return {
    on: (id, handler) => { handlers.set(id, handler); },
    onPanel: (panelId, handler) => { panelHandlers.set(panelId, handler); },
    set,
    unset,
    //After a panel was saved the device has dropped all values
    reset: () => { cache.clear(); },
    start
  };
}

//PIN protection of an action: a TextInput prompt, wrong-entry counting and a lockout that doubles up to a maximum

const PIN_REGEX = /^\d{4,8}$/;
const COMMAND_TIMEOUT_MS$1 = 15000;
const ALERT_SECONDS$1 = 10;
//A Clear event this soon after a PIN was sent (or after this gate displayed a prompt) belongs to the prompt that was just answered, not to the next one
const CLEAR_ECHO_MS = 500;
//A prompt that nobody answers or closes is taken down after this long
const DEFAULT_PROMPT_TIMEOUT_MS = 120000;
const STATE_KEY = 'pinState';
//handleEntry() resolves NEXT when the prompt stays open for another entry
const NEXT = Symbol('next');

//Default texts, to be merged into the texts of the macro: { en: { ...PIN_TEXTS.en, ... }, de: { ...PIN_TEXTS.de, ... } }
const PIN_TEXTS = {
  en: {
    pinTitle: 'Enter PIN',
    pinText: 'This function is protected by a PIN.<p>Please enter the 4-8 digit PIN.',
    pinPlaceholder: '4-8 digit PIN',
    pinSubmit: 'OK',
    pinFailTitle: 'Wrong PIN, try again',
    pinLockedTitle: 'Too many wrong PIN entries',
    pinLockedText: 'Locked after too many wrong PIN entries. Please try again in {time}.',
    pinConfigInvalidTitle: 'PIN not set up correctly',
    pinConfigInvalidText: 'The PIN is not set up correctly, so this function is not available. Please contact your administrator.'
  },
  de: {
    pinTitle: 'PIN eingeben',
    pinText: 'Diese Funktion ist durch eine PIN geschützt.<p>Bitte geben Sie die 4- bis 8-stellige PIN ein.',
    pinPlaceholder: '4- bis 8-stellige PIN',
    pinSubmit: 'OK',
    pinFailTitle: 'Falsche PIN, bitte erneut versuchen',
    pinLockedTitle: 'Zu viele falsche PIN-Eingaben',
    pinLockedText: 'Nach zu vielen falschen PIN-Eingaben gesperrt. Bitte versuchen Sie es in {time} erneut.',
    pinConfigInvalidTitle: 'PIN nicht korrekt eingerichtet',
    pinConfigInvalidText: 'Die PIN ist nicht korrekt eingerichtet, daher ist diese Funktion nicht verfügbar. Bitte wenden Sie sich an Ihre Administration.'
  }
};

//t(key, vars) returns the text; storage (optional) is the object of createStorage and keeps the lockout over a restart
function createPinGate({
  feedbackId, pin, t, log = createLogger('pin'), maxAttempts = 5, lockoutMs = 60000, maxLockoutMs = 900000, unlockWindowMs = 0, promptTimeoutMs = DEFAULT_PROMPT_TIMEOUT_MS, storage
}) {
  const pinValid = PIN_REGEX.test(String(pin));
  if (pinValid && !storage) {
    log.warn({ 'Message': 'A PIN is configured but no storage was given, the lockout is lost when the macro restarts', 'Associated_Function': 'createPinGate()' });
  }
  let state = { failures: 0, lockouts: 0, lockedUntil: 0 };
  let loaded = false;
  let readFailedUntil = 0;   // the gate counts as locked until then after the state could not be read
  let listening = false;
  let handling = false;
  let unlockedAt;
  let answeredAt = -Infinity;
  let displayedAt = -Infinity;
  let current;   // { resolve, timer } of the prompt on screen
  let pending;   // the promise of request() while a request runs
  let pendingFresh = false;   // the pending request ignores the unlock window
  let pendingInfo;   // { prompted }: the pending request asks (or asked) for the PIN
  //Counts lock() calls: an answer that belongs to a prompt from before a lock() is ignored
  let generation = 0;

  //Resolves true when the state is known. A storage error other than NOT_FOUND locks the gate for lockoutMs and the
  //state is read again with the next request
  async function load() {
    if (loaded) {
      return true;
    }
    //No new read while the last failure is in effect
    if (Date.now() < readFailedUntil) {
      return false;
    }
    if (!storage) {
      loaded = true;
      return true;
    }
    try {
      const stored = await storage.read(STATE_KEY);
      const now = Date.now();
      state = {
        failures: Math.max(0, Number(stored.failures) || 0),
        lockouts: Math.max(0, Number(stored.lockouts) || 0),
        //A clock that was far ahead when the lockout was stored must not lock for longer than the maximum
        lockedUntil: Math.min(Number(stored.lockedUntil) || 0, now + maxLockoutMs)
      };
    } catch (e) {
      if (!e || e.code !== 'NOT_FOUND') {
        readFailedUntil = Date.now() + lockoutMs;
        log.error({ 'Error': e, 'Message': `The PIN state cannot be read, the gate is locked for ${lockoutMs / 1000} seconds`, 'Associated_Function': 'load()' });
        return false;
      }
    }
    loaded = true;
    return true;
  }

  //Resolves true when the state is stored (or there is no storage)
  async function persist() {
    if (!storage) {
      return true;
    }
    try {
      await storage.write(STATE_KEY, state);
      return true;
    } catch (e) {
      log.error({ 'Error': e, 'Message': 'The PIN state cannot be stored', 'Associated_Function': 'persist()' });
      return false;
    }
  }

  function alert(titleKey, textKey, vars) {
    return attempt('createPinGate()', `Alert "${titleKey}"`, () => withTimeout(xapi.Command.UserInterface.Message.Alert.Display({
      Title: t(titleKey),
      Text: t(textKey, vars),
      Duration: ALERT_SECONDS$1
    }), COMMAND_TIMEOUT_MS$1, 'Alert Display'));
  }

  function showLocked() {
    const seconds = Math.max(1, Math.ceil((Math.max(state.lockedUntil, readFailedUntil) - Date.now()) / 1000));
    const time = seconds < 60 ? `${seconds} s` : `${Math.ceil(seconds / 60)} min`;
    return alert('pinLockedTitle', 'pinLockedText', { time });
  }

  function finish(result) {
    const prompt = current;
    current = undefined;
    if (prompt) {
      clearTimeout(prompt.timer);
      prompt.resolve(result);
    }
  }

  function onResponse(event) {
    if (!current || !event || event.FeedbackId !== feedbackId) {
      return;
    }
    if (handling) {
      return;
    }
    handling = true;
    answeredAt = Date.now();
    const prompt = current;
    //A prompt that timed out meanwhile must not be finished by the answer to an older one
    handleEntry(String(event.Text), generation).then((result) => {
      handling = false;
      if (result !== NEXT && current === prompt) {
        finish(result);
      }
    }, (e) => {
      handling = false;
      log.error({ 'Error': e, 'Message': 'Checking the PIN failed', 'Associated_Function': 'onResponse()' });
      if (current === prompt) {
        finish(false);
      }
    });
  }

  //The user closed the prompt
  function onClear(event) {
    if (current && event && event.FeedbackId === feedbackId && Date.now() - answeredAt > CLEAR_ECHO_MS && Date.now() - displayedAt > CLEAR_ECHO_MS) {
      finish(false);
    }
  }

  function listen() {
    if (listening) {
      return;
    }
    listening = true;
    try {
      xapi.Event.UserInterface.Message.TextInput.Response.on(onResponse);
      xapi.Event.UserInterface.Message.TextInput.Clear.on(onClear);
    } catch (e) {
      log.error({ 'Error': e, 'Message': 'Cannot listen to the PIN prompt', 'Associated_Function': 'listen()' });
    }
  }

  //The ASSUMED fields of the TextInput events: Response { FeedbackId, Text }, Clear { FeedbackId }
  async function showPrompt(titleKey) {
    displayedAt = Date.now();
    const shown = await attempt('showPrompt()', 'TextInput', () => withTimeout(xapi.Command.UserInterface.Message.TextInput.Display({
      Title: t(titleKey),
      Text: t('pinText'),
      Placeholder: t('pinPlaceholder'),
      SubmitText: t('pinSubmit'),
      FeedbackId: feedbackId,
      InputType: 'PIN',
      KeyboardState: 'Open'
    }), COMMAND_TIMEOUT_MS$1, 'TextInput Display').then(() => true));
    displayedAt = Date.now();
    if (!shown) {
      finish(false);
    }
  }

  function clearPrompt(context) {
    return attempt(context, 'TextInput Clear', () => withTimeout(xapi.Command.UserInterface.Message.TextInput.Clear({
      FeedbackId: feedbackId
    }), COMMAND_TIMEOUT_MS$1, 'TextInput Clear'));
  }

  //Nobody answered or closed the prompt: take it down and give up
  function expire(prompt) {
    if (current !== prompt) {
      return;
    }
    log.warn({ 'Message': `The PIN prompt was not answered within ${promptTimeoutMs / 1000} seconds, it is closed`, 'Associated_Function': 'expire()' });
    finish(false);
    clearPrompt('expire()');
  }

  //Decides on one entry; the prompt stays open (current) while another entry is asked for.
  //gen: the generation of the prompt; after a lock() the entry is ignored (resolves false, no unlock window, no new prompt)
  async function handleEntry(text, gen) {
    if (PIN_REGEX.test(text) && text === String(pin)) {
      const dirty = state.failures > 0 || state.lockouts > 0 || state.lockedUntil > 0;
      state = { failures: 0, lockouts: 0, lockedUntil: 0 };
      if (dirty) {
        await persist();
      }
      if (gen !== generation) {
        return false;
      }
      unlockedAt = Date.now();
      return true;
    }
    log.debug({ 'Message': PIN_REGEX.test(text) ? 'Incorrect PIN entered' : 'The PIN entered is not 4 to 8 digits', 'Associated_Function': 'handleEntry()' });
    state.failures++;
    //When the failure cannot be stored, the gate locks now instead of accepting attempts that would be forgotten
    if (state.failures < maxAttempts && await persist()) {
      if (gen !== generation) {
        return false;
      }
      await showPrompt('pinFailTitle');
      return NEXT;
    }
    const lockout = Math.min(lockoutMs * Math.pow(2, state.lockouts), maxLockoutMs);
    state = { failures: 0, lockouts: state.lockouts + 1, lockedUntil: Date.now() + lockout };
    log.warn({ 'Message': `Too many wrong PIN entries, locked for ${lockout / 1000} seconds`, 'Associated_Function': 'handleEntry()' });
    await persist();
    await showLocked();
    return false;
  }

  async function start(fresh, info) {
    if (!pinValid) {
      log.error({ 'Message': 'The configured PIN is not 4 to 8 digits, the PIN gate stays closed', 'Associated_Function': 'request()' });
      await alert('pinConfigInvalidTitle', 'pinConfigInvalidText');
      return false;
    }
    const gen = generation;
    //A clock that stepped back must not stretch the lockout of a read error
    readFailedUntil = Math.min(readFailedUntil, Date.now() + lockoutMs);
    const known = await load();
    //A lock() while the state was read ends this request
    if (gen !== generation) {
      return false;
    }
    //A clock that stepped back (age < 0) does not extend the window
    const age = Date.now() - unlockedAt;
    if (!fresh && known && Date.now() >= readFailedUntil && unlockWindowMs > 0 && unlockedAt !== undefined && age >= 0 && age < unlockWindowMs) {
      return true;
    }
    if (!known || Date.now() < Math.max(state.lockedUntil, readFailedUntil)) {
      await showLocked();
      return false;
    }
    listen();
    info.prompted = true;
    return new Promise((resolve) => {
      const prompt = { resolve, timer: undefined };
      prompt.timer = setTimeout(() => expire(prompt), promptTimeoutMs);
      current = prompt;
      showPrompt('pinTitle');
    });
  }

  //Resolves true when the PIN was entered right (or was within unlockWindowMs), false when it was not
  //(locked, cancelled, too many wrong entries, PIN not valid).
  //fresh: true always asks, also within the unlock window; a right entry opens (or refreshes) the window as usual
  function request({ fresh = false } = {}) {
    if (pending && fresh && !pendingFresh) {
      //A running request that did not ask is no proof of a fresh entry
      const base = pending;
      const info = pendingInfo;
      return base.then((result) => (result && !info.prompted ? request({ fresh: true }) : result));
    }
    if (!pending) {
      pendingFresh = fresh;
      pendingInfo = { prompted: false };
      pending = start(fresh, pendingInfo).catch((e) => {
        log.error({ 'Error': e, 'Message': 'The PIN request failed', 'Associated_Function': 'request()' });
        return false;
      }).then((result) => {
        pending = undefined;
        return result;
      });
    }
    return pending;
  }

  return {
    request,
    //Ends the unlock window and cancels a prompt on screen: its request resolves false, a late answer is ignored
    lock: () => {
      unlockedAt = undefined;
      generation++;
      if (current) {
        finish(false);
        clearPrompt('lock()');
      }
    }
  };
}

//Default texts; single texts can be overridden in config.texts. The PIN texts are merged in from shared/pin.js

const texts = {
  en: {
    ...PIN_TEXTS.en,
    blockedTitle: 'Call not permitted',
    blockedText: 'Calls to this destination are not permitted. The call was ended.',
    blockedHostText: 'Calls to {host} are not permitted. The call was ended.',
    unknownText: 'The destination of this call could not be checked. The call was ended.',
    incomingText: 'Calls from this caller are not permitted. The call was ended.',
    panelName: 'Allow other call',
    panelNameActive: 'Calls allowed: {min} min',
    bypassActiveText: 'Other calls are allowed for another {min} min.',
    endNow: 'End now',
    close: 'Close'
  },
  de: {
    ...PIN_TEXTS.de,
    blockedTitle: 'Anruf nicht erlaubt',
    blockedText: 'Anrufe zu diesem Ziel sind nicht erlaubt. Der Anruf wurde beendet.',
    blockedHostText: 'Anrufe zu {host} sind nicht erlaubt. Der Anruf wurde beendet.',
    unknownText: 'Das Ziel dieses Anrufs konnte nicht geprüft werden. Der Anruf wurde beendet.',
    incomingText: 'Anrufe von diesem Anrufer sind nicht erlaubt. Der Anruf wurde beendet.',
    panelName: 'Anderen Anruf erlauben',
    panelNameActive: 'Anrufe erlaubt: {min} Min.',
    bypassActiveText: 'Andere Anrufe sind noch {min} Min. erlaubt.',
    endNow: 'Jetzt beenden',
    close: 'Schließen'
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

//Constants shared by the Call_Guard modules

//The name is the key in Call_Guard_Storage, so detectMacroName only accepts plain names (else the shipped name is used)
const macroName = detectMacroName('Call_Guard');

const STORAGE_MACRO = 'Call_Guard_Storage';
const STORAGE_TEMPLATE = `var memory = {
	"./_$Info": "Storage of the Call_Guard macro, do not edit"
}`;

const PREFIX = 'prjCG_';
const PANEL_ID = 'prjCG_bypass';
const PIN_FEEDBACK_ID = 'prjCG_fb_pin';
const END_FEEDBACK_ID = 'prjCG_fb_end';

const LOCATIONS = ['HomeScreen', 'HomeScreenAndCallControls', 'CallControls', 'ControlPanel'];
const COMMAND_TIMEOUT_MS = 15000;
const ALERT_SECONDS = 10;
//The bypass is counted in ticks of this length (the clock of the device is only used to notice a clock that went back)
const TICK_MS = 5000;
//A label that could not be set is tried again after this long
const LABEL_RETRY_MS = 15000;
//Hang-up attempts of one round, the pause before the next one is attempt number times this
const HANGUP_ATTEMPTS = 3;
const HANGUP_BACKOFF_MS = 1000;
//At most one alert in this time
const ALERT_GAP_MS = 3000;
const PROMPT_SECONDS = 30;

const MAX_ENTRIES = 200;
const UNKNOWN_ACTIONS = ['disconnect', 'allow'];
const DEFAULT_ALWAYS_ALLOW = ['112', '110'];

const configWarn = (log, context = 'checkConfig()') => (message) => log.warn({ 'Message': message, 'Associated_Function': context });

//A host name: labels of letters, digits and hyphens (no hyphen at the ends), separated by dots
const HOSTNAME_REGEX = /^(?=.{1,253}$)[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*$/;

const isHostname = (value) => typeof value === 'string' && HOSTNAME_REGEX.test(value);

//The rules for destinations as pure functions: parsing an address, the entries of the allow list, matching and masking.
//An address that is not clear is never allowed: more than one @, a maddr parameter, a % in the parameters, a ? header, a scheme
//that is not known, a host name that is not plain ASCII, an IPv6 literal

const MAX_ENTRY_LENGTH = 100;
const KNOWN_SCHEMES = ['sip', 'sips', 'h323', 'tel'];
const SCHEME_REGEX = /^([A-Za-z][A-Za-z0-9+.-]*):/;
const PORT_REGEX = /^\d+(?:[;?/]|$)/;
const NUMBER_REGEX = /^\+?\d+$/;
const PREFIX_REGEX = /^\+?\d{2,}$/;
const IPV4_REGEX = /^\d+(?:\.\d+){1,3}$/;
const IPV6_REGEX = /^\[|^[0-9A-Fa-f.]*:[0-9A-Fa-f.]*:[0-9A-Fa-f:.]*$/;
//Only these are dropped from a number: never '.' or '/', so 1.2.3.4 and 11/2 are no numbers
const NOISE_REGEX = /[\s\-()]/g;

const text$1 = (value) => (value === undefined || value === null ? '' : String(value));
const compact = (value) => value.replace(NOISE_REGEX, '');
const unclear = (bad, extra) => ({ user: '', host: '', number: '', bad, ...extra });

//The part of an address that is compared:
//'sip:Alice@Host.example:5060;transport=tcp' -> { user: 'alice', host: 'host.example', number: '' }
//'tel:+49 341-3355;phone-context=x' -> { user: '', host: '', number: '+493413355' }
//A host name or an IPv4 address without @ -> { host }. An address that is not clear has nothing to compare and a `bad` reason
//('scheme' with the scheme, 'header', 'multiple-at', 'maddr', 'host')
function parseAddress(address) {
  const raw = text$1(address).trim();
  let rest = raw;
  const found = SCHEME_REGEX.exec(raw);
  if (found) {
    const scheme = found[1].toLowerCase();
    const after = raw.slice(found[0].length);
    if (KNOWN_SCHEMES.includes(scheme)) {
      rest = after;
    } else if (!PORT_REGEX.test(after)) {
      return unclear('scheme', { scheme });
    }
  }
  //Headers such as Route can steer the call
  if (rest.includes('?')) {
    return unclear('header');
  }
  const cut = rest.split('>')[0];
  const semicolon = cut.indexOf(';');
  const main = (semicolon >= 0 ? cut.slice(0, semicolon) : cut).trim();
  const params = semicolon >= 0 ? cut.slice(semicolon) : '';
  //% could escape maddr
  if (/(?:^|;)\s*maddr\s*=|%/i.test(params)) {
    return unclear('maddr');
  }
  const parts = main.split('@');
  //An @ after the cut (in parameters or headers) could be the real host: not clear
  if (parts.length > 2 || rest.split('@').length !== parts.length) {
    return unclear('multiple-at');
  }
  if (parts.length === 2) {
    const host = parts[1].replace(/:\d*$/, '');
    //Checked before lower-casing: toLowerCase turns some non-ASCII characters into ASCII ones
    return isHostname(host) ? { user: parts[0].toLowerCase(), host: host.toLowerCase(), number: '' } : unclear('host');
  }
  if (IPV6_REGEX.test(main)) {
    return unclear('host');
  }
  const digits = compact(main);
  if (NUMBER_REGEX.test(digits)) {
    return { user: '', host: '', number: digits };
  }
  const host = main.replace(/:\d*$/, '');
  return isHostname(host) ? { user: '', host: host.toLowerCase(), number: '' } : unclear('host');
}

//An entry of the configuration -> { kind: 'domain' | 'number' | 'prefix', value, subdomainsOnly, exact } or { problem }.
//An IPv4 address is a domain entry that matches that address only (exact)
function parseEntry(entry) {
  if (typeof entry !== 'string' || entry.trim() === '' || entry.length > MAX_ENTRY_LENGTH) {
    return { problem: `it must be a text of 1 to ${MAX_ENTRY_LENGTH} characters` };
  }
  const trimmed = entry.trim();
  if (trimmed.toLowerCase().startsWith('prefix:')) {
    const value = compact(trimmed.slice('prefix:'.length));
    return PREFIX_REGEX.test(value) ? { kind: 'prefix', value } : { problem: "a prefix must be 'prefix:' and at least 2 digits, optionally with a leading +" };
  }
  const digits = compact(trimmed);
  if (NUMBER_REGEX.test(digits)) {
    return { kind: 'number', value: digits };
  }
  const subdomainsOnly = trimmed.startsWith('.');
  const name = subdomainsOnly ? trimmed.slice(1) : trimmed;
  //Checked before lower-casing, so a non-ASCII name is refused (an international name must be given in punycode, xn--...)
  if (!isHostname(name)) {
    return { problem: "it must be a domain like 'example.com' or '.example.com', a number like '+493413355' or 'prefix:+49341'" };
  }
  if (IPV4_REGEX.test(name)) {
    return subdomainsOnly ? { problem: 'an IP address has no subdomains' } : { kind: 'domain', value: name, subdomainsOnly: false, exact: true };
  }
  if (!name.includes('.')) {
    return { problem: 'a domain needs at least one dot (a name without a dot would allow a whole top-level domain or a local name)' };
  }
  return { kind: 'domain', value: name.toLowerCase(), subdomainsOnly, exact: false };
}

function matches(entry, address) {
  if (entry.kind === 'domain') {
    if (address.host === '') {
      return false;
    }
    if (entry.exact) {
      return address.host === entry.value;
    }
    return (!entry.subdomainsOnly && address.host === entry.value) || address.host.endsWith(`.${entry.value}`);
  }
  if (address.number === '') {
    return false;
  }
  return entry.kind === 'number' ? address.number === entry.value : address.number.startsWith(entry.value);
}

//True when one of the parsed entries allows the address. An address that is not clear is never allowed
function isAllowed(entries, address) {
  const parsed = parseAddress(address);
  return parsed.bad === undefined && entries.some((entry) => matches(entry, parsed));
}

//An emergency call is a bare number (no host, no parameters, nothing else) that equals a number entry exactly
function isEmergency(entries, address) {
  const parsed = parseAddress(address);
  return parsed.bad === undefined && !text$1(address).includes(';') && parsed.host === '' && parsed.number !== '' && entries.some((entry) => entry.kind === 'number' && entry.value === parsed.number);
}

//For the log: only the kind of the destination, no part of the address
function addressKind(address) {
  const parsed = parseAddress(address);
  if (parsed.bad !== undefined) {
    return 'other';
  }
  return parsed.host !== '' ? 'SIP URI' : (parsed.number !== '' ? 'number' : 'other');
}

//The host of a SIP address (user@host) for the alert, '' for a number or when there is none
function hostForAlert(address) {
  const parsed = parseAddress(address);
  return parsed.user !== '' ? parsed.host : '';
}

//A wrong value in the configuration falls back to the default with a warning instead of breaking the macro;
//an entry of a list that is not valid is dropped with a warning

//Returns { allow, alwaysAllow, bypassPin }: the parsed lists and the PIN of the bypass ('' when there is no usable one)
function checkConfig(log) {
  const warn = configWarn(log);

  function checkList(name, fallback, numbersOnly) {
    if (!Array.isArray(config[name])) {
      warn(`${name} must be a list of texts, ${JSON.stringify(fallback)} is used`);
      config[name] = fallback.slice();
    }
    const list = [];
    config[name].forEach((entry, index) => {
      const parsed = parseEntry(entry);
      if (parsed.problem) {
        warn(`${name}[${index}] is ignored: ${parsed.problem}`);
      } else if (numbersOnly && parsed.kind !== 'number') {
        warn(`${name}[${index}] is ignored: only exact numbers are allowed here`);
      } else if (list.length >= MAX_ENTRIES) {
        warn(`${name}[${index}] is ignored: at most ${MAX_ENTRIES} entries are used`);
      } else {
        list.push(parsed);
      }
    });
    return list;
  }

  const allow = checkList('allow', [], false);
  const alwaysAllow = checkList('alwaysAllow', DEFAULT_ALWAYS_ALLOW, true);
  if (typeof config.blockIncoming !== 'boolean') {
    warn('blockIncoming must be true or false, false is used');
    config.blockIncoming = false;
  }
  if (!Number.isInteger(config.numberWaitMs) || config.numberWaitMs < 500 || config.numberWaitMs > 30000) {
    warn('numberWaitMs must be a whole number from 500 to 30000, 5000 is used');
    config.numberWaitMs = 5000;
  }
  if (!UNKNOWN_ACTIONS.includes(config.unknownAction)) {
    warn("unknownAction must be 'disconnect' or 'allow', 'allow' is used");
    config.unknownAction = 'allow';
  }
  if (!isPlainObject(config.bypass)) {
    warn('bypass must be an object, the defaults are used');
    config.bypass = {};
  }
  const bypass = config.bypass;
  if (!Number.isInteger(bypass.minutes) || bypass.minutes < 1 || bypass.minutes > 60) {
    if (bypass.minutes !== undefined) {
      warn('bypass.minutes must be a whole number from 1 to 60, 10 is used');
    }
    bypass.minutes = 10;
  }
  if (!LOCATIONS.includes(bypass.location)) {
    if (bypass.location !== undefined) {
      warn(`bypass.location "${bypass.location}" is not valid, 'HomeScreenAndCallControls' is used`);
    }
    bypass.location = 'HomeScreenAndCallControls';
  }
  //The value of the PIN is never logged
  let bypassPin = '';
  if (typeof bypass.pin === 'string' && PIN_REGEX.test(bypass.pin)) {
    bypassPin = bypass.pin;
  } else if (bypass.pin !== '' && bypass.pin !== undefined) {
    log.error({ 'Message': 'bypass.pin is not valid (4 to 8 digits as text), so there is no bypass button', 'Associated_Function': 'checkConfig()' });
  }
  return { allow, alwaysAllow, bypassPin };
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

//Helpers that many macros repeat (not in xapi.js, which USB Mode bundles whole)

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

//Follows the calls and decides each one once: an outgoing call (and, if configured, an incoming one) to a destination that is not
//allowed is hung up and the room is told why. Every call is handled on its own: a slow hang-up or alert delays no other call

//A call whose hang-up was accepted but that is still listed after this long is hung up again
const STILL_LISTED_MS = 10000;
const READ_ATTEMPTS = 3;
const READ_PAUSE_MS = 500;

const text = (value) => (value === undefined || value === null ? '' : String(value));
//Command.Call.Disconnect takes the CallId as a number
const commandId = (id) => (/^\d+$/.test(id) ? Number(id) : id);

//ASSUMPTION, to verify on a device: Status Call resolves with a list of { id, Direction, Status, RemoteNumber, CallbackNumber } (one object
//when there is a single call) with Direction 'Outgoing' or 'Incoming'; for a dialled call RemoteNumber (or CallbackNumber) holds the
//dialled address and may be empty for a moment; a call that ended is reported by the feedback with { id, ghost: 'True' };
//calls of a native meeting app (Teams, Zoom, Webex app) may not be listed at all
function normalizeCalls(answer) {
  return liveCalls(answer).map((call) => ({
    id: text(call.id),
    direction: text(call.Direction).toLowerCase(),
    status: text(call.Status),
    number: text(call.RemoteNumber) || text(call.CallbackNumber)
  }));
}

//lists: { allow, alwaysAllow } (parsed entries); bypass: { isActive() }
function createGuard({ lists, bypass, i18n, log }) {
  //call id -> { id, indicated, seen, decided, direction, status, number, timer, blocked, hanging, hungUpAt, alertKey, alertVars }
  const entries = new Map();
  let running = false;
  let again = false;
  let current = Promise.resolve();
  let lastReadOk = true;
  let lastAlertAt = -Infinity;

  const forget = (id) => {
    const entry = entries.get(id);
    if (entry) {
      clearTimeout(entry.timer);
      entries.delete(id);
    }
  };

  const newEntry = (id, props) => ({
    id, indicated: false, seen: false, decided: false, direction: '', status: '', number: '', timer: undefined,
    blocked: false, hanging: false, hungUpAt: undefined, alertKey: 'blockedText', alertVars: undefined, ...props
  });

  //Runs a task on its own; a failure is logged and never reaches the caller
  const detach = (what, task) => {
    guarded(log, what, task)();
  };

  //At most one alert in ALERT_GAP_MS, so a burst of blocked calls does not cover the screen
  function alert(textKey, vars) {
    const gap = Date.now() - lastAlertAt;
    if (gap >= 0 && gap < ALERT_GAP_MS) {
      log.debug({ 'Message': 'The alert is skipped, another one was shown a moment ago', 'Associated_Function': 'alert()' });
      return Promise.resolve();
    }
    lastAlertAt = Date.now();
    return attempt('createGuard()', 'Showing the alert', () => withTimeout(xapi.Command.UserInterface.Message.Alert.Display({
      Title: i18n.t('blockedTitle'),
      Text: i18n.t(textKey, vars),
      Duration: ALERT_SECONDS
    }), COMMAND_TIMEOUT_MS, 'Alert Display'));
  }

  //ASSUMPTION, to verify on a device: Call Reject { CallId } rejects a ringing incoming call, Call Disconnect { CallId } ends any call
  //A ringing incoming call is rejected, any other one disconnected; a Reject that fails falls back to Disconnect
  async function sendHangUp(entry) {
    const args = { CallId: commandId(entry.id) };
    const send = async (reject) => Boolean(await attempt('hangUp()', reject ? 'Rejecting the call' : 'Disconnecting the call', () => withTimeout(
      reject ? xapi.Command.Call.Reject(args) : xapi.Command.Call.Disconnect(args), COMMAND_TIMEOUT_MS,
      reject ? 'Call Reject' : 'Call Disconnect').then(() => true)));
    if (entry.direction === 'incoming' && entry.status === 'Ringing' && await send(true)) {
      return true;
    }
    return send(false);
  }

  //One round: up to HANGUP_ATTEMPTS attempts with a pause that grows (1 s, 2 s). The error is logged after the last one;
  //the next update of Status Call starts another round while the call is still listed
  async function hangUp(entry) {
    for (let attemptNo = 1; attemptNo <= HANGUP_ATTEMPTS; attemptNo++) {
      if (entries.get(entry.id) !== entry) {
        return false;
      }
      if (await sendHangUp(entry)) {
        return true;
      }
      if (attemptNo < HANGUP_ATTEMPTS) {
        await sleep(attemptNo * HANGUP_BACKOFF_MS);
      }
    }
    log.error({ 'Message': `A call that is not allowed could not be ended (${HANGUP_ATTEMPTS} attempts), it is tried again with the next update`, 'Associated_Function': 'hangUp()' });
    return false;
  }

  function startRound(entry) {
    if (entry.hanging) {
      return;
    }
    entry.hanging = true;
    detach('Ending a call', async () => {
      try {
        if (await hangUp(entry)) {
          entry.hungUpAt = Date.now();
          if (entry.alertKey !== undefined) {
            const key = entry.alertKey;
            entry.alertKey = undefined;
            //Not waited for: the alert is not part of the decision
            alert(key, entry.alertVars);
          }
        }
      } finally {
        entry.hanging = false;
      }
    });
  }

  //address: the number of the call, '' when it is not known
  function decide(entry, address) {
    entry.decided = true;
    clearTimeout(entry.timer);
    entry.timer = undefined;
    const known = address !== '';
    const parsed = known ? parseAddress(address) : undefined;
    if (parsed && parsed.bad === 'scheme') {
      log.debug({ 'Message': `The address has the scheme "${parsed.scheme}", which is not supported, so it is not allowed`, 'Associated_Function': 'decide()' });
    }
    const emergency = known && isEmergency(lists.alwaysAllow, address);
    const bypassed = !emergency && bypass.isActive();
    const listed = known && !emergency && !bypassed && isAllowed(lists.allow, address);
    const unknownAllowed = !known && config.unknownAction === 'allow';
    const allowed = emergency || bypassed || listed || unknownAllowed;
    const fields = {
      'Direction': entry.direction,
      'Destination_Kind': known ? addressKind(address) : 'unknown',
      'Reason': emergency ? 'emergency' : (bypassed ? 'bypass' : (known ? 'list' : 'unknown destination'))
    };
    if (unknownAllowed) {
      log.warn({ 'Message': 'Call allowed: its destination was not reported in time (unknownAction is allow)', ...fields, 'Associated_Function': 'decide()' });
    } else {
      log.info({ 'Message': allowed ? 'Call allowed' : 'Call blocked', ...fields });
    }
    if (allowed) {
      return;
    }
    entry.blocked = true;
    if (entry.direction === 'incoming') {
      entry.alertKey = 'incomingText';
    } else if (!known) {
      entry.alertKey = 'unknownText';
    } else {
      const host = hostForAlert(address);
      entry.alertKey = host === '' ? 'blockedText' : 'blockedHostText';
      entry.alertVars = host === '' ? undefined : { host };
    }
    startRound(entry);
  }

  //The number or the direction did not show up in time
  async function onWait(entry) {
    entry.timer = undefined;
    if (entries.get(entry.id) !== entry || entry.decided) {
      return;
    }
    await refresh();
    if (entries.get(entry.id) !== entry || entry.decided) {
      return;
    }
    //Never decide on a read that failed: look again later
    if (!lastReadOk) {
      arm(entry);
      return;
    }
    if (!entry.seen) {
      //The call is not listed (any more): nothing to decide
      log.debug({ 'Message': 'A call that was announced is not listed, it is forgotten', 'Associated_Function': 'onWait()' });
      forget(entry.id);
      return;
    }
    //No direction by now: not an incoming call, so an outgoing one
    entry.direction = entry.direction || 'outgoing';
    if (entry.direction === 'incoming' && !config.blockIncoming) {
      entry.decided = true;
      return;
    }
    decide(entry, entry.number);
  }

  function arm(entry) {
    if (entry.timer === undefined && !entry.decided) {
      entry.timer = setTimeout(() => guarded(log, 'Waiting for the number', onWait)(entry), config.numberWaitMs);
    }
  }

  function evaluate(entry, call) {
    if (entry.decided) {
      return;
    }
    entry.status = call.status;
    entry.number = call.number || entry.number;
    const direction = call.direction || (entry.indicated ? 'outgoing' : '');
    if (direction !== 'outgoing' && direction !== 'incoming') {
      //Without a direction the call waits: if it is not incoming by then it is outgoing
      entry.direction = '';
      arm(entry);
      return;
    }
    entry.direction = direction;
    if (direction === 'incoming' && !config.blockIncoming) {
      entry.decided = true;
      clearTimeout(entry.timer);
      entry.timer = undefined;
      return;
    }
    if (call.number !== '' || call.status === 'Connected') {
      decide(entry, call.number);
      return;
    }
    arm(entry);
  }

  function apply(list) {
    const seen = new Set(list.map((call) => call.id));
    for (const call of list) {
      let entry = entries.get(call.id);
      if (!entry) {
        entry = newEntry(call.id);
        entries.set(call.id, entry);
      }
      entry.seen = true;
      evaluate(entry, call);
      //A blocked call that was answered meanwhile (AutoAnswer) is not ringing any more: it is disconnected, not rejected
      if (entry.blocked) {
        entry.status = call.status;
        entry.direction = call.direction || entry.direction;
      }
      //A call that is not allowed and still listed is hung up again
      const now = Date.now();
      if (entry.blocked && !entry.hanging && (entry.hungUpAt === undefined || now - entry.hungUpAt > STILL_LISTED_MS || now < entry.hungUpAt)) {
        startRound(entry);
      }
    }
    //A call that is gone is forgotten; one that was only announced and is not listed yet stays until it is decided
    for (const [id, entry] of [...entries]) {
      if (!seen.has(id) && (entry.seen || entry.decided)) {
        forget(id);
      }
    }
  }

  //Status Call, read up to READ_ATTEMPTS times; undefined when it cannot be read
  async function read() {
    for (let attemptNo = 1; attemptNo <= READ_ATTEMPTS; attemptNo++) {
      try {
        const calls = normalizeCalls(await withTimeout(xapi.Status.Call.get(), COMMAND_TIMEOUT_MS, 'Status Call'));
        lastReadOk = true;
        return calls;
      } catch (e) {
        //An answer of Status Call without a call means that there is no call
        if (isNoEntry(e)) {
          lastReadOk = true;
          return [];
        }
        log.debug({ 'Error': e, 'Message': 'Status Call cannot be read', 'Associated_Function': 'read()' });
        if (attemptNo < READ_ATTEMPTS) {
          await sleep(READ_PAUSE_MS);
        }
      }
    }
    lastReadOk = false;
    return undefined;
  }

  //Reads Status Call and decides new calls; requests that arrive meanwhile share one more read
  function refresh() {
    if (running) {
      again = true;
      return current;
    }
    running = true;
    current = (async () => {
      try {
        do {
          again = false;
          const list = await read();
          if (list) {
            apply(list);
          }
        } while (again);
      } catch (e) {
        log.error({ 'Error': e, 'Message': 'Following the calls failed', 'Associated_Function': 'refresh()' });
      } finally {
        running = false;
      }
    })();
    return current;
  }

  //ASSUMPTION, to verify on a device: Event OutgoingCallIndication has { CallId } and comes when a call is being set up
  function onIndication(event) {
    const id = text(event && event.CallId);
    if (id !== '' && !entries.has(id)) {
      const entry = newEntry(id, { indicated: true, direction: 'outgoing' });
      entries.set(id, entry);
      arm(entry);
    }
    return refresh();
  }

  function onDisconnect(event) {
    const id = text(event && event.CallId);
    if (id !== '') {
      forget(id);
    }
    return refresh();
  }

  //The listeners come first, then the calls that are running already are looked at
  async function start() {
    listen(xapi.Event, ['OutgoingCallIndication'], guarded(log, 'Handling a new outgoing call', onIndication), log);
    listen(xapi.Event, ['CallDisconnect'], guarded(log, 'Handling an ended call', onDisconnect), log);
    listen(xapi.Status, ['Call'], guarded(log, 'Following the calls', () => refresh()), log);
    await refresh();
  }

  return { start };
}

//The bypass: a button that allows every call for a limited time after a fresh PIN. The time is counted in ticks of a timer (a clock
//that is set back cannot make it longer) and kept in memory only, so a restart of the macros ends it

//A button of an earlier configuration goes away
async function removeStalePanel() {
  if ((await listPanelIds()).includes(PANEL_ID)) {
    await removePanel(PANEL_ID);
  }
}

//pin: the valid PIN of the configuration
function createBypass({ pin, kit, widgets, storage, i18n, log }) {
  const gate = createPinGate({ feedbackId: PIN_FEEDBACK_ID, pin, t: i18n.t, log, storage });
  let active = false;
  let ticks = 0;
  let total = 0;        // the length of the bypass in ms
  let startWall = 0;    // Date.now() at the start and at the last tick: only used to notice a clock that moved
  let lastWall = 0;
  let timer;
  let labelTimer;
  let asking = false;
  let shown;            // the name the button has on the device, undefined when unknown

  const remainingMs = () => total - ticks * TICK_MS;
  //Over when the ticks are used up, when the clock moved forward past the length, or when it was set back by more than a tick
  const isActive = () => active && remainingMs() > 0 && Date.now() - startWall < total && Date.now() >= lastWall - TICK_MS;
  const minutesLeft = () => Math.max(1, Math.ceil(remainingMs() / 60000));

  function save() {
    return installPanel({
      id: PANEL_ID,
      xml: kit.panel({ id: PANEL_ID, name: i18n.t('panelName'), location: config.bypass.location, icon: 'Handset' }),
      storage,
      log
    });
  }

  //ASSUMPTION, to verify on a device: UserInterface Extensions Panel Update takes Name and changes the label of the button
  //without saving the panel again. The name counts as shown only when the command worked; otherwise it is tried again
  async function showLabel(force) {
    const name = isActive() ? i18n.t('panelNameActive', { min: minutesLeft() }) : i18n.t('panelName');
    if (force) {
      shown = undefined;
    }
    if (name === shown) {
      return;
    }
    const done = await attempt('showLabel()', 'Changing the label of the button', () => withTimeout(
      xapi.Command.UserInterface.Extensions.Panel.Update({ PanelId: PANEL_ID, Name: name }), COMMAND_TIMEOUT_MS, 'Panel Update').then(() => true));
    if (done) {
      shown = name;
    } else if (labelTimer === undefined) {
      labelTimer = setTimeout(() => {
        labelTimer = undefined;
        guarded(log, 'Updating the button', () => showLabel(false))();
      }, LABEL_RETRY_MS);
    }
  }

  function end(why) {
    if (!active) {
      return;
    }
    active = false;
    clearTimeout(timer);
    timer = undefined;
    log.info({ 'Message': `The bypass ended: ${why}`, 'Associated_Function': 'end()' });
    showLabel(false);
  }

  function schedule() {
    timer = setTimeout(guarded(log, 'Counting the bypass', tick), TICK_MS);
  }

  function tick() {
    timer = undefined;
    if (!active) {
      return;
    }
    const now = Date.now();
    if (now < lastWall - TICK_MS) {
      end('the clock of the device was set back');
      return;
    }
    lastWall = now;
    ticks++;
    if (!isActive()) {
      end('the time is over');
      return;
    }
    showLabel(false);
    schedule();
  }

  function begin() {
    active = true;
    ticks = 0;
    total = config.bypass.minutes * 60000;
    startWall = Date.now();
    lastWall = startWall;
    log.info({ 'Message': `Every call is allowed for ${config.bypass.minutes} minutes`, 'Associated_Function': 'begin()' });
    clearTimeout(timer);
    showLabel(false);
    schedule();
  }

  //The time left, with a choice to end the bypass now
  function showLeft() {
    return attempt('showLeft()', 'Showing the time left', () => withTimeout(xapi.Command.UserInterface.Message.Prompt.Display({
      Title: i18n.t('panelName'),
      Text: i18n.t('bypassActiveText', { min: minutesLeft() }),
      FeedbackId: END_FEEDBACK_ID,
      'Option.1': i18n.t('endNow'),
      'Option.2': i18n.t('close'),
      Duration: PROMPT_SECONDS
    }), COMMAND_TIMEOUT_MS, 'Prompt Display'));
  }

  async function onTap() {
    if (isActive()) {
      await showLeft();
      return;
    }
    if (asking) {
      return;
    }
    asking = true;
    try {
      //Always a fresh entry of the PIN
      if (await gate.request({ fresh: true })) {
        begin();
      }
    } finally {
      asking = false;
    }
  }

  //ASSUMPTION, to verify on a device: Event UserInterface Message Prompt Response has { FeedbackId, OptionId } (the number of the option)
  function onPrompt(event) {
    if (event && event.FeedbackId === END_FEEDBACK_ID && String(event.OptionId) === '1') {
      end('ended from the button');
    }
  }

  async function start() {
    widgets.onPanel(PANEL_ID, guarded(log, 'Handling the button', onTap));
    listen(xapi.Event, ['UserInterface', 'Message', 'Prompt', 'Response'], guarded(log, 'Handling the answer', onPrompt), log);
    listen(xapi.Status, ['Standby', 'State'], guarded(log, 'Ending the bypass at standby', (value) => {
      if (value === 'Standby' || value === 'EnteringStandby') {
        gate.lock();
        end('the device went to standby');
      }
    }), log);
    i18n.onChange(() => {
      save().then(() => showLabel(true)).catch((e) => log.error({ 'Error': e, 'Message': 'The button could not be updated after a language change', 'Associated_Function': 'start()' }));
    });
    await save();
    await showLabel(true);
  }

  return { start, isActive };
}

//Entry point: Call_Guard, a call policy that hangs up outgoing calls to destinations that are not on the allow list

const log = createLogger(macroName);

//The bypass button, set up after the guard is running
async function startBypass(bypassPin, i18n) {
  const storage = createStorage({ storageMacro: STORAGE_MACRO, template: STORAGE_TEMPLATE, localScript: macroName, logValues: false });
  try {
    await storage.memoryInit();
  } catch (e) {
    log.error({ 'Error': e, 'Message': `${STORAGE_MACRO} is not available, the PIN bypass stays locked until it can be read`, 'Associated_Function': 'startBypass()' });
  }
  const widgets = createWidgets({ log });
  widgets.start();
  const bypass = createBypass({ pin: bypassPin, kit: createPanelKit(PREFIX), widgets, storage, i18n, log });
  //The bypass counts from here on, whatever happens to its button
  await bypass.start().catch((e) => log.error({ 'Error': e, 'Message': 'The bypass button failed to start, the bypass may not work', 'Associated_Function': 'startBypass()' }));
  return bypass;
}

async function init() {
  const configured = config.allow;
  const { allow, alwaysAllow, bypassPin } = checkConfig(log);
  //A mistyped allow (a text, null) fails closed
  if (configured === undefined || (Array.isArray(configured) && configured.length === 0)) {
    log.warn({ 'Message': 'There is no allow list, Call_Guard does nothing', 'Associated_Function': 'init()' });
    await removeStalePanel();
    return;
  }
  if (allow.length === 0) {
    log.error({ 'Message': 'Every entry of allow is invalid: all calls are blocked except alwaysAllow and the PIN bypass', 'Associated_Function': 'init()' });
  }
  const i18n = createI18n({ texts, overrides: config.texts, language: config.language });
  //The guard starts first, so the time without a check is as short as possible; the bypass is added later through the getter
  let bypass;
  const guard = createGuard({ lists: { allow, alwaysAllow }, bypass: { isActive: () => (bypass ? bypass.isActive() : false) }, i18n, log });
  await guard.start();
  //Without the device language the texts are English
  try {
    await i18n.init();
  } catch (e) {
    log.error({ 'Error': e, 'Message': 'The language cannot be read, English is used', 'Associated_Function': 'init()' });
  }
  if (bypassPin === '') {
    //A button of an earlier configuration goes away
    await removeStalePanel();
    return;
  }
  try {
    bypass = await startBypass(bypassPin, i18n);
  } catch (e) {
    //Without the button the guard still works, with no bypass
    log.error({ 'Error': e, 'Message': 'The bypass button failed to start, the guard works without it', 'Associated_Function': 'init()' });
  }
}

init().catch((e) => log.error({ 'Error': e, 'Message': 'Call_Guard stopped working (fail-safe), calls are not checked', 'Associated_Function': 'init()' }));
