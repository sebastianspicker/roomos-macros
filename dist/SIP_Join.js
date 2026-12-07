/********************************************************
SIP_Join 1-1-5

Join SIP video conferences from the touch panel of a Cisco RoomOS device: DFNconf, Pexip or any bridge that is reached by a
SIP address. A tap on the button asks for the provider (when there are several), the meeting number and an optional PIN, dials
the address that the provider's template builds from the number, and sends the PIN as DTMF after the call connected. English
and German texts. Favourites are buttons that dial a saved meeting number.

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

Changelog:
   1-1-5  A late failure to show an earlier prompt no longer ends the current join; a call without a number is taken as the dialled
          call only when it is the only new call; the entry with the PIN leaves the call history also when another call ended just after
   1-1-3  A call that could not be set up is logged with its Cause_Type and Cause_Value (no number, PIN or CauseString)
   1-1-3  The join engine passes the call id to the call watchers (no change for SIP_Join)
   1-1-2  The meeting number is no longer logged, not even partly; the call history is cleared only for the entry of the call itself; a Dial that
          times out is followed; a reset does not interrupt a dial; the history is read for 3 seconds at most before a dial and, if it cannot be read,
          the newest entry with the host of the provider is removed after the call; errors in the join engine and of the PIN are logged redacted;
          a configuration block that lacks a setting no longer stops the macro (the default is used)
   1-1-1  Errors of Dial and Call DTMFSend are logged without the dial string, address or digits
   1-1-0  Favourites: one button per saved meeting number (the PIN is still asked on the touch panel)
   1-0-0  First version

Script Dependencies:
   SIP_Join_Storage
   - SIP_Join_Storage is created automatically when this script loads
   - It holds only the hash of the saved button; meeting numbers and PINs are never stored (a favourite's number is only in the configuration)
********************************************************/
import xapi from 'xapi';

//Configuration that is edited on the device
//[SIP_Join Configuration Start]************************/
const config = {
  // The conference providers (1 to 4 are used). Each one:
  //   id:           a short unique name (letters, digits, _ and -)
  //   name:         what the touch panel shows (1 to 40 characters)
  //   verified:     true when the dial format and the PIN handling were checked against the provider. false is only noted once in the log
  //   dialTemplate: the SIP address that is dialled. {number} (once, required) is the meeting number, {pin} (once, optional, only with
  //                 pin.ask 'required') is the PIN for bridges that take it in the address. Everything else is literal text from
  //                 A-Z a-z 0-9 . @ _ + * # -. The result must be user@host with one @, both placeholders in front of it and a valid host name
  //   numberDigits: how many digits a meeting number has (1 to 20, min not above max)
  //   pin:          ask: 'never', 'optional' (an empty entry is allowed) or 'required'; digits: how many digits the PIN has (1 to 20);
  //                 dtmfTemplate: what is sent as DTMF after the call connected, only {pin} and 0-9 * # ('' sends nothing, for a
  //                 {pin} in the dialTemplate); delaySeconds: how long after connecting it is sent (0 to 60)
  // Example of a generic Pexip bridge:
  //   { id: 'pexip', name: 'Pexip', verified: false, dialTemplate: '{number}@pexip.example.com', numberDigits: { min: 4, max: 12 },
  //     pin: { ask: 'optional', digits: { min: 4, max: 10 }, dtmfTemplate: '{pin}#', delaySeconds: 4 } }
  providers: [
    {
      id: 'dfnconf', name: 'DFNconf',
      // The address form KONFERENZ-ID@conf.dfn.de is documented by DFN (example 97912345@conf.dfn.de, test call 9791@conf.dfn.de):
      // https://www.conf.dfn.de/dfnconf/anleitungen-und-dokumentation/pexip/zugangswege/sip-und-h-323/
      verified: true,
      dialTemplate: '{number}@conf.dfn.de',
      numberDigits: { min: 4, max: 12 },
      // UNVERIFIED: DFN only says that the host PIN (Veranstalter-PIN) is entered in the waiting room. PIN entry via DTMF '{pin}#' is
      // the usual behaviour of Pexip, not stated by DFN: check it on the first real call. Guests join without a PIN, so it is optional
      pin: { ask: 'optional', digits: { min: 4, max: 10 }, dtmfTemplate: '{pin}#', delaySeconds: 4 }
    }
  ],

  // Favourites (0 to 6): a button on the panel for a meeting that is dialled often. Each one:
  //   id:       a short unique name (1 to 20 characters: letters, digits, _ and -; not case sensitive), the only thing that is logged about it
  //   name:     the text of the button, 1 to 40 characters; a text or { en: '...', de: '...' }
  //   Neither the id nor the name may contain the number or any run of 4 or more digits. No other key is allowed
  //   provider: the id of a provider above
  //   number:   the meeting number as digits in a text, valid for numberDigits of that provider
  // A favourite never holds a PIN: it is asked on the touch panel as for a typed number. The number is readable by everyone who can open the macro
  // Example: { id: 'lecture', name: { en: 'Lecture room', de: 'Hörsaal' }, provider: 'dfnconf', number: '97912345' }
  favourites: [],

  // Where the button is shown: 'HomeScreen', 'HomeScreenAndCallControls', 'CallControls' or 'ControlPanel'
  location: 'HomeScreen',

  // Icon of the button. The name must be an icon that RoomOS has built in (for example 'Briefing', 'Handset', 'Webex')
  icon: 'Briefing',

  // Deletes the call-history entry of a SIP_Join call after it ended (also after a dial that failed), when its number has the host of the provider.
  // 'auto': for providers with {pin} in the dialTemplate (the PIN is part of the entry) and for every call of a favourite (its number is sensitive);
  // true: for every SIP_Join call; false: never, also not for favourites
  clearCallHistory: 'auto',

  // 'auto' follows the device UI language (German -> 'de', anything else -> 'en'); 'en' or 'de' forces one
  language: 'auto',

  // Overrides of single texts (the keys are in texts.js), e.g.
  // texts: { en: { panelName: 'Conference' }, de: { panelName: 'Konferenz' } }
  texts: { en: {}, de: {} }
};
//[SIP_Join Configuration End]************************/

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
const COMMAND_TIMEOUT_MS$4 = 15000;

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
    await withTimeout(xapi.Command.UserInterface.Extensions.List(), COMMAND_TIMEOUT_MS$4, 'UserInterface Extensions List')));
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
    const list = await withTimeout(xapi.Command.UserInterface.Extensions.List(), COMMAND_TIMEOUT_MS$4, 'UserInterface Extensions List');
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
    await withTimeout(xapi.Command.UserInterface.Extensions.Panel.Save({ PanelId: id }, xml), COMMAND_TIMEOUT_MS$4, `Panel Save ${id}`);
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
    await withTimeout(xapi.Command.UserInterface.Extensions.Panel.Remove({ PanelId: id }), COMMAND_TIMEOUT_MS$4, `Panel Remove ${id}`);
    return true;
  }).then(Boolean);
}

//Widget events and values of UI extensions: dispatch by exact id, cached SetValue and a guard against slider feedback

const COMMAND_TIMEOUT_MS$3 = 5000;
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
      await withTimeout(xapi.Command.UserInterface.Extensions.Widget.SetValue({ WidgetId: id, Value: text }), COMMAND_TIMEOUT_MS$3, `Widget SetValue ${id}`);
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
      await withTimeout(xapi.Command.UserInterface.Extensions.Widget.UnsetValue({ WidgetId: id }), COMMAND_TIMEOUT_MS$3, `Widget UnsetValue ${id}`);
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

//Generic join engine: dials a number and follows the call it started, sends DTMF one at a time (also after the call connected),
//and reports calls that were placed elsewhere (the native dialler, a booking). It knows nothing about a conferencing service

//grace: how long a call is looked for after a Dial that timed out (the device may have placed it nevertheless)
const DEFAULT_TIMEOUTS = { command: 15000, connect: 120000, grace: 5000 };
const GRACE_STEP_MS = 1000;
//The message of withTimeout()
const TIMEOUT_REGEX = /timed out after/;

const text = (value) => (value === undefined || value === null ? '' : String(value));
//Command.Call.DTMFSend takes the CallId as a number
const commandId = (id) => (/^\d+$/.test(id) ? Number(id) : id);

//The error of a dial or a DTMF may quote the number, the passcode or the PIN (a PIN may have a single digit): only its code and its message
//are logged. In the message the secrets of the operation (the dial string and its user part, the DTMF sequence) are replaced by a literal
//search (no regular expression is built from them), then anything that looks like an address, then every run of digits
function redactError(e, secrets = []) {
  let message = e && e.message !== undefined ? String(e.message) : String(e);
  const parts = secrets.map(text).filter((secret) => secret !== '').sort((a, b) => b.length - a.length);
  for (const secret of parts) {
    message = message.split(secret).join('•••');
  }
  return { code: e && e.code !== undefined ? e.code : undefined, message: message.replace(/\S+@\S+/g, '<uri>').replace(/\d+/g, '•••') };
}

//The log fields of a call that could not be set up: only the code of the cause (CauseString may hold the remote address; the error of Dial the dial string)
function failureFields(reason, cause) {
  const fields = { 'Reason': reason };
  if (cause && cause.CauseType !== undefined) {
    fields['Cause_Type'] = text(cause.CauseType);
  }
  if (cause && cause.CauseValue !== undefined) {
    fields['Cause_Value'] = text(cause.CauseValue);
  }
  return fields;
}

//The part in front of the @ of a number, lower case ('' for an empty number)
const userPart = (number) => text(number).split('@')[0].toLowerCase();

//ASSUMPTION, to verify on a device: Status Call resolves with a list of { id, Status, RemoteNumber, CallType } (one object when
//there is a single call), a call that ended is reported by the feedback with { id, ghost: 'True' } and by the event
//CallDisconnect { CallId, CauseType, CauseValue, CauseString }; the answer of Dial has the CallId of the new call
function normalizeCalls(answer) {
  return liveCalls(answer)
    .map((call) => ({ id: text(call.id), status: text(call.Status), remoteNumber: text(call.RemoteNumber), callType: text(call.CallType) }));
}

function createJoin({ log = createLogger('join'), timeouts } = {}) {
  const limits = { ...DEFAULT_TIMEOUTS, ...timeouts };
  const calls = new Map();     // call id -> { id, remoteNumber, callType, connected, watchers: Set }
  const dials = new Map();     // call id -> the record of the dial that started the call
  const watchers = [];         // { match, onConnected, onDisconnected }
  const gone = new Set();      // ids that a CallDisconnect event ended; a stale read that still lists them is ignored
  const afters = new Set();    // { id, delayMs, sequence, options, resolve, timer, started }
  let busy;                    // the record of the dial that is not connected, failed or timed out yet
  let listening = false;
  let refreshing = Promise.resolve();
  let refreshQueued = false;
  let dtmfQueue = Promise.resolve();

  const run = (fn, what, ...args) => {
    try {
      const result = fn(...args);
      if (result && typeof result.catch === 'function') {
        result.catch((e) => log.error({ 'Error': redactError(e, []), 'Message': `${what} failed`, 'Associated_Function': 'createJoin()' }));
      }
    } catch (e) {
      log.error({ 'Error': redactError(e, []), 'Message': `${what} failed`, 'Associated_Function': 'createJoin()' });
    }
  };

  const snapshot = (entry) => ({ callId: entry.id, remoteNumber: entry.remoteNumber, callType: entry.callType });

  //*****[Calls]**************************/
  //A match that throws counts as no match
  function matches(watcher, entry) {
    try {
      return Boolean(watcher.match(entry.remoteNumber, entry.id));
    } catch (e) {
      log.error({ 'Error': redactError(e, [entry.remoteNumber]), 'Message': 'The match function of a call watcher failed', 'Associated_Function': 'createJoin()' });
      return false;
    }
  }

  function deliver(entry) {
    if (!entry.connected) {
      return;
    }
    for (const watcher of watchers) {
      if (!entry.watchers.has(watcher) && matches(watcher, entry)) {
        entry.watchers.add(watcher);
        run(watcher.onConnected, 'A call watcher (connected)', snapshot(entry));
      }
    }
  }

  function linkConnected(record, id) {
    record.connected = true;
    clearTimeout(record.timer);
    if (busy === record) {
      busy = undefined;
    }
    //A call taken without a CallId and without a matching number (see adoptable) is reported with { certain: false }
    if (record.certain === false) {
      run(record.onConnected, 'onConnected', id, { certain: false });
    } else {
      run(record.onConnected, 'onConnected', id);
    }
  }

  function connected(entry) {
    entry.connected = true;
    const record = dials.get(entry.id);
    if (record && !record.abandoned && !record.connected) {
      linkConnected(record, entry.id);
    }
    deliver(entry);
    for (const job of afters) {
      if (job.id === entry.id && !job.started) {
        start(job);
      }
    }
  }

  //The call is gone: cause is the CallDisconnect event, undefined when only the status told
  function finish(id, cause) {
    const entry = calls.get(id);
    const record = dials.get(id);
    calls.delete(id);
    dials.delete(id);
    for (const job of [...afters]) {
      if (job.id === id) {
        clearTimeout(job.timer);
        afters.delete(job);
        job.resolve(false);
      }
    }
    if (!entry && !record && busy && busy.callId === undefined) {
      //The event came before the answer of Dial
      busy.early = busy.early || new Map();
      busy.early.set(id, cause);
    }
    if (entry && entry.connected) {
      //A watch that was stopped meanwhile is not told
      for (const watcher of entry.watchers) {
        if (watchers.includes(watcher)) {
          run(watcher.onDisconnected, 'A call watcher (disconnected)', snapshot(entry));
        }
      }
    }
    if (record) {
      clearTimeout(record.timer);
      if (busy === record) {
        busy = undefined;
      }
      if (!record.abandoned) {
        if (record.connected) {
          run(record.onDisconnected, 'onDisconnected', id, cause);
        } else {
          run(record.onFailed, 'onFailed', 'disconnected', cause);
        }
      }
      //Finished: the answer of Dial that may still come must not arm the timeout or link the call again
      record.abandoned = true;
    }
  }

  //The new call that a dial without a CallId in its answer takes: the one whose number holds the user part of the dialled number,
  //else the only new call (as long as just one appeared, it can only be the dialled one); undefined when it is not clear
  function adoptable(list) {
    if (!busy || busy.callId !== undefined) {
      return undefined;
    }
    const fresh = list.filter((call) => !calls.has(call.id) && !busy.known.has(call.id) && !gone.has(call.id));
    const named = fresh.find((call) => busy.user !== '' && call.remoteNumber.toLowerCase().includes(busy.user));
    if (named) {
      return { id: named.id, certain: true };
    }
    //A call that has no number yet is taken (a dialled call often shows its number only later); certain only when it is the only new call
    const blank = fresh.find((call) => call.remoteNumber === '');
    if (blank) {
      return { id: blank.id, certain: fresh.length === 1 };
    }
    return fresh.length === 1 ? { id: fresh[0].id, certain: false } : undefined;
  }

  function apply(list) {
    const adopt = adoptable(list);
    const seen = new Set(list.map((call) => call.id));
    for (const id of [...gone]) {
      if (!seen.has(id)) {
        gone.delete(id);
      }
    }
    for (const call of list) {
      if (gone.has(call.id)) {
        continue;
      }
      let entry = calls.get(call.id);
      if (!entry) {
        //A dial whose answer had no CallId takes the new call chosen before the loop (see adoptable)
        if (busy && busy.callId === undefined && adopt && call.id === adopt.id) {
          busy.callId = call.id;
          busy.certain = adopt.certain;
          dials.set(call.id, busy);
        }
        entry = { id: call.id, remoteNumber: '', callType: '', connected: false, watchers: new Set() };
        calls.set(call.id, entry);
      }
      entry.remoteNumber = call.remoteNumber || entry.remoteNumber;
      entry.callType = call.callType || entry.callType;
      if (call.status === 'Connected' && !entry.connected) {
        connected(entry);
      } else {
        deliver(entry);
      }
    }
    for (const id of [...calls.keys()]) {
      if (!seen.has(id)) {
        finish(id, undefined);
      }
    }
  }

  async function readCalls() {
    try {
      return normalizeCalls(await withTimeout(xapi.Status.Call.get(), limits.command, 'Status Call'));
    } catch (e) {
      //An answer of Status Call without a call means that there is no call
      if (isNoEntry(e)) {
        return [];
      }
      log.debug({ 'Error': redactError(e, []), 'Message': 'Status Call cannot be read, the calls stay as they are', 'Associated_Function': 'refresh()' });
      return undefined;
    }
  }

  //Reads Status Call and compares it with the calls that are known; reads are queued and requests that arrive meanwhile share one read
  function refresh() {
    if (refreshQueued) {
      return refreshing;
    }
    refreshQueued = true;
    refreshing = refreshing.then(async () => {
      refreshQueued = false;
      const list = await readCalls();
      if (list) {
        apply(list);
      }
    }).catch((e) => {
      log.error({ 'Error': redactError(e, []), 'Message': 'Following the calls failed', 'Associated_Function': 'refresh()' });
    });
    return refreshing;
  }

  function startListening() {
    if (listening) {
      return;
    }
    listening = true;
    try {
      xapi.Status.Call.on(() => { refresh(); });
    } catch (e) {
      log.warn({ 'Error': redactError(e, []), 'Message': 'Cannot watch Status Call', 'Associated_Function': 'startListening()' });
    }
    try {
      xapi.Event.CallDisconnect.on((event) => {
        const id = text(event && event.CallId);
        if (id !== '') {
          finish(id, event);
          gone.add(id);
        }
        refresh();
      });
    } catch (e) {
      log.warn({ 'Error': redactError(e, []), 'Message': 'Cannot watch the event CallDisconnect', 'Associated_Function': 'startListening()' });
    }
  }

  //*****[Dial]***************************/
  //After a Dial that timed out: reads Status Call until the new call is linked to the dial (see adoptable) or the grace period is over.
  //Resolves true when the dial has a call now
  async function adoptLate(record) {
    for (let waited = 0; ; waited += GRACE_STEP_MS) {
      await refresh();
      if (record.callId !== undefined) {
        return true;
      }
      if (waited >= limits.grace) {
        return false;
      }
      await sleep(GRACE_STEP_MS);
    }
  }

  //Dials number and follows the call. Resolves { ok, callId } when the device took the dial (ok false: it refused it, onFailed
  //was called). A call that ends before it connected calls onFailed, one that ends after connecting calls onDisconnected.
  //Rejects with code 'DIAL_BUSY' while an earlier dial is not connected, failed or timed out
  async function dial({ number, callType, onConnected, onFailed, onDisconnected }) {
    if (busy) {
      throw Object.assign(new Error('Another call is being dialled, wait until it is connected'), { code: 'DIAL_BUSY' });
    }
    const record = {
      callId: undefined, certain: undefined, user: userPart(number), connected: false, abandoned: false, timer: undefined, known: new Set(calls.keys()), early: undefined,
      onConnected: onConnected || (() => { }), onFailed: onFailed || (() => { }), onDisconnected: onDisconnected || (() => { })
    };
    busy = record;
    startListening();
    let answer;
    try {
      const args = callType ? { Number: number, CallType: callType } : { Number: number };
      answer = await withTimeout(xapi.Command.Dial(args), limits.command, 'Dial');
    } catch (e) {
      const timedOut = TIMEOUT_REGEX.test(String(e && e.message));
      //A Dial that timed out may still have placed the call: the engine stays busy (a second tap must not dial twice) and
      //looks for the new call for a while; the call is followed (DTMF, PIN) when it shows up
      if (timedOut && await adoptLate(record)) {
        answer = { CallId: record.callId };
      } else {
        busy = undefined;
        record.abandoned = true;
        log.warn({ 'Error': redactError(e, [number, text(number).split('@')[0]]), 'Message': timedOut ? 'The dial timed out and no call appeared' : 'The dial was refused by the device', 'Associated_Function': 'dial()' });
        run(record.onFailed, 'onFailed', 'refused', e);
        return { ok: false, callId: undefined };
      }
    }
    const callId = answer && answer.CallId !== undefined ? text(answer.CallId) : undefined;
    if (record.abandoned) {
      //The call was linked through Status Call and has ended before the answer came: onFailed was called already
      return { ok: true, callId, ended: true };
    }
    record.callId = callId;
    if (callId !== undefined) {
      dials.set(callId, record);
    }
    record.timer = setTimeout(() => {
      if (busy === record) {
        busy = undefined;
      }
      if (!record.connected && !record.abandoned) {
        record.abandoned = true;
        //The user was told it failed: a late connect would get no PIN and no history clean-up; an uncertain call may be somebody else's
        if (record.callId !== undefined && record.certain !== false) {
          withTimeout(xapi.Command.Call.Disconnect({ CallId: commandId(record.callId) }), limits.command, 'Call Disconnect').catch((e) => log.warn({
            'Error': redactError(e, []), 'Message': 'The call that did not connect in time cannot be hung up', 'Associated_Function': 'dial()'
          }));
        }
        run(record.onFailed, 'onFailed', 'timeout');
      }
    }, limits.connect);
    //Connected before the Dial answer came
    const entry = callId !== undefined ? calls.get(callId) : undefined;
    if (entry && entry.connected && !record.connected) {
      linkConnected(record, callId);
    }
    if (callId !== undefined && record.early && record.early.has(callId)) {
      finish(callId, record.early.get(callId));
      return { ok: true, callId, ended: true };
    } else {
      await refresh();
    }
    return { ok: true, callId };
  }

  //*****[DTMF]***************************/
  async function sendNow(callId, sequence, { feedback, before, after } = {}) {
    let context;
    try {
      if (before) {
        context = await before();
      }
    } catch (e) {
      log.warn({ 'Error': redactError(e, [sequence]), 'Message': 'Preparing the DTMF failed', 'Associated_Function': 'sendDtmf()' });
    }
    try {
      const args = { CallId: commandId(text(callId)), DTMFString: sequence };
      if (feedback === 'Silent') {
        args.Feedback = 'Silent';
      }
      try {
        await withTimeout(xapi.Command.Call.DTMFSend(args), limits.command, 'Call DTMFSend');
      } catch (e) {
        //A timeout may have sent the DTMF already, so it is not sent twice
        if (feedback !== 'Silent' || TIMEOUT_REGEX.test(String(e && e.message))) {
          throw e;
        }
        //An older device does not know the argument Feedback
        log.debug({ 'Error': redactError(e, [sequence]), 'Message': 'Call DTMFSend with Feedback Silent was refused, it is sent again without Feedback', 'Associated_Function': 'sendDtmf()' });
        delete args.Feedback;
        await withTimeout(xapi.Command.Call.DTMFSend(args), limits.command, 'Call DTMFSend');
      }
      return true;
    } catch (e) {
      log.warn({ 'Error': redactError(e, [sequence]), 'Message': 'Call DTMFSend failed', 'Associated_Function': 'sendDtmf()' });
      return false;
    } finally {
      if (after) {
        try {
          await after(context);
        } catch (e) {
          log.warn({ 'Error': redactError(e, [sequence]), 'Message': 'Cleaning up after the DTMF failed', 'Associated_Function': 'sendDtmf()' });
        }
      }
    }
  }

  //Sends the DTMF to the call one at a time. Resolves true when it was sent, false when it failed (logged, never rejects).
  //The sequence is never logged. options: feedback 'Silent' (sent again without it when refused), before() runs just before
  //the send and its result is given to after(result), which runs afterwards even when the send failed
  function sendDtmf(callId, sequence, options = {}) {
    const result = dtmfQueue.then(() => sendNow(callId, sequence, options));
    dtmfQueue = result.catch(() => { });
    return result;
  }

  function start(job) {
    job.started = true;
    job.timer = setTimeout(async () => {
      afters.delete(job);
      if (!calls.has(job.id)) {
        job.resolve(false);
        return;
      }
      job.resolve(await sendDtmf(job.id, job.sequence, job.options));
    }, job.delayMs);
  }

  //Sends the sequence delayMs after the call connected (at once counted from now when it is connected already). Resolves true
  //when it was sent, false when the call ended first or the send failed
  function afterConnect(callId, sequence, delayMs, options = {}) {
    startListening();
    return new Promise((resolve) => {
      const job = { id: text(callId), sequence, delayMs, options, resolve, timer: undefined, started: false };
      afters.add(job);
      const entry = calls.get(job.id);
      if (entry && entry.connected) {
        start(job);
      } else {
        //A call that neither exists nor is being dialled cannot connect
        refresh().then(() => {
          if (afters.has(job) && !job.started && !calls.has(job.id) && !dials.has(job.id)) {
            afters.delete(job);
            resolve(false);
          }
        });
      }
    });
  }

  //match(remoteNumber, callId) -> boolean; onConnected(call) once for every call that matches and is connected (also one that was connected
  //before), onDisconnected(call) when such a call ends. call: { callId, remoteNumber, callType }. Returns a function that stops the watch
  function watchCalls({ match, onConnected, onDisconnected }) {
    const watcher = { match, onConnected: onConnected || (() => { }), onDisconnected: onDisconnected || (() => { }) };
    watchers.push(watcher);
    startListening();
    refresh().then(() => {
      for (const entry of calls.values()) {
        deliver(entry);
      }
    }).catch((e) => {
      log.error({ 'Error': redactError(e, []), 'Message': 'Delivering the calls to a watcher failed', 'Associated_Function': 'watchCalls()' });
    });
    return () => {
      const at = watchers.indexOf(watcher);
      if (at >= 0) {
        watchers.splice(at, 1);
      }
    };
  }

  return { dial, sendDtmf, afterConnect, watchCalls, refresh };
}

//Default texts; single texts can be overridden in config.texts
const texts = {
  en: {
    panelName: 'Video conference',
    rowFavourites: 'Favourites',
    rowOther: 'Other meeting',
    otherNumber: 'Enter a number',
    providerTitle: 'Join a conference',
    providerText: 'Which service?',
    optionCancel: 'Cancel',
    numberTitle: '{provider}: meeting number',
    numberText: 'Enter the meeting number ({min}-{max} digits).',
    numberError: 'The meeting number is not valid. Enter {min}-{max} digits, nothing else.',
    numberPlaceholder: 'Meeting number',
    pinTitle: '{provider}: PIN',
    pinTextOptional: 'Enter the PIN ({min}-{max} digits) or leave it empty.',
    pinTextRequired: 'Enter the PIN ({min}-{max} digits).',
    pinError: 'The PIN is not valid. Enter {min}-{max} digits, nothing else.',
    pinPlaceholder: 'PIN',
    next: 'Next',
    connect: 'Connect',
    alertTitle: 'Video conference',
    connecting: 'Connecting …',
    dialFailed: 'The call could not be set up.',
    dialBusy: 'A call is already being set up, please wait.',
    pinFailed: 'The PIN could not be sent, enter it with the keypad.'
  },
  de: {
    panelName: 'Videokonferenz',
    rowFavourites: 'Favoriten',
    rowOther: 'Andere Konferenz',
    otherNumber: 'Nummer eingeben',
    providerTitle: 'Konferenz beitreten',
    providerText: 'Welcher Dienst?',
    optionCancel: 'Abbrechen',
    numberTitle: '{provider}: Konferenznummer',
    numberText: 'Geben Sie die Konferenznummer ein ({min}-{max} Ziffern).',
    numberError: 'Die Konferenznummer ist nicht gültig. Geben Sie {min}-{max} Ziffern ein, sonst nichts.',
    numberPlaceholder: 'Konferenznummer',
    pinTitle: '{provider}: PIN',
    pinTextOptional: 'Geben Sie die PIN ein ({min}-{max} Ziffern) oder lassen Sie das Feld leer.',
    pinTextRequired: 'Geben Sie die PIN ein ({min}-{max} Ziffern).',
    pinError: 'Die PIN ist nicht gültig. Geben Sie {min}-{max} Ziffern ein, sonst nichts.',
    pinPlaceholder: 'PIN',
    next: 'Weiter',
    connect: 'Verbinden',
    alertTitle: 'Videokonferenz',
    connecting: 'Verbindung wird aufgebaut …',
    dialFailed: 'Der Anruf konnte nicht aufgebaut werden.',
    dialBusy: 'Es wird bereits ein Anruf aufgebaut, bitte warten Sie.',
    pinFailed: 'Die PIN konnte nicht gesendet werden, geben Sie sie über die Tastatur ein.'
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

//Constants shared by the SIP_Join modules

//The name is the key in SIP_Join_Storage, so detectMacroName only accepts plain names (else the shipped name is used)
const macroName = detectMacroName('SIP_Join');

const STORAGE_MACRO = 'SIP_Join_Storage';
const STORAGE_TEMPLATE = `var memory = {
	"./_$Info": "Storage of the SIP_Join macro, do not edit"
}`;

const PREFIX = 'prjSIP_';
const PANEL_ID = 'prjSIP_join';
const PAGE_ID = 'prjSIP_page';
//The widgets of the panel with favourites: one button per favourite (FAVOURITE_PREFIX + its id) and one for any other number
const FAVOURITE_PREFIX = 'prjSIP_fav_';
const OTHER_WIDGET = 'prjSIP_other';
//The FeedbackIds get the number of the flow as a suffix (prjSIP_fb_number_3), so a late answer of an earlier flow is not taken
const FB = {
  provider: 'prjSIP_fb_provider',
  number: 'prjSIP_fb_number',
  pin: 'prjSIP_fb_pin'
};

const LOCATIONS = ['HomeScreen', 'HomeScreenAndCallControls', 'CallControls', 'ControlPanel'];
const COMMAND_TIMEOUT_MS$2 = 15000;
//An abandoned flow is dropped after this long
const FLOW_TIMEOUT_MS = 300000;
const ALERT_SECONDS = 10;
const CONNECTING_SECONDS = 5;

const MAX_PROVIDERS = 4;
const MAX_FAVOURITES = 6;
const MAX_NAME_LENGTH = 40;
const MAX_DIGITS = 20;
const MAX_DELAY_SECONDS = 60;
const MAX_TEMPLATE_LENGTH = 100;
const MAX_DTMF_LENGTH = 64;
const PIN_ASK = ['never', 'optional', 'required'];
const CLEAR_HISTORY = ['auto', true, false];

//Shared checks of the configuration block, one export each (a bundle holds only the ones it uses); keep the comments short, they are bundled
const ICON_REGEX = /^[A-Za-z0-9_-]+$/;

const configWarn = (log, context = 'checkConfig()') => (message) => log.warn({ 'Message': message, 'Associated_Function': context });

const isWhole = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;

function warnUnknownKeys(config, keys, warn, macro) {
  for (const key of Object.keys(config)) {
    if (!keys.includes(key)) {
      warn(`${key} is not an option of ${macro}, it is ignored`);
    }
  }
}

function checkOneOf(config, key, allowed, fallback, warn) {
  if (!allowed.includes(config[key])) {
    warn(`${key} "${config[key]}" is not valid, '${fallback}' is used`);
    config[key] = fallback;
  }
}

function checkIcon(config, fallback, warn) {
  if (typeof config.icon !== 'string' || !ICON_REGEX.test(config.icon)) {
    warn(`icon "${config.icon}" is not valid, '${fallback}' is used`);
    config.icon = fallback;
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

//A host name: labels of letters, digits and hyphens (no hyphen at the ends), separated by dots
const HOSTNAME_REGEX = /^(?=.{1,253}$)[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*$/;

const isHostname = (value) => typeof value === 'string' && HOSTNAME_REGEX.test(value);

//The host of a dial template or of the number of a call-history entry: 'sip:4711@Host.example:5060;transport=tcp' -> 'host.example'
function hostOf(address) {
  const text = String(address === undefined || address === null ? '' : address);
  const afterAt = text.slice(text.lastIndexOf('@') + 1).replace(/^[A-Za-z]+:(?=\/\/)/, '');
  return afterAt.split(/[;:?\s>]/)[0].toLowerCase().replace(/\.$/, '');
}

//The rules for the templates, the entries and the strings that are built from them, as pure functions

//Literal characters of a dial template (the one @ is checked separately)
const LITERAL_REGEX = /^[A-Za-z0-9.@_+*#-]*$/;
const DTMF_LITERAL_REGEX = /^[0-9*#]*$/;
const PLACEHOLDER_SPLIT = /\{number\}|\{pin\}/;
//user@host: the user part has no @, the host is checked with isHostname
const DIAL_REGEX = /^([A-Za-z0-9._+*#-]+)@([A-Za-z0-9.-]+)$/;
const DTMF_REGEX = /^[0-9*#]+$/;

const count = (text, needle) => text.split(needle).length - 1;

//An entry is checked as a whole: digits only, so it can never change the structure of a dial string
const digitsOk = (value, range) => typeof value === 'string' && /^[0-9]+$/.test(value) && value.length >= range.min && value.length <= range.max;

//Placeholders are replaced in one pass: a value is never scanned for placeholders again
const fill = (template, values) => template.replace(/\{(number|pin)\}/g, (match, name) => values[name]);

//The dial string is valid when it is user@host with a valid host name
function isDialString(value) {
  const match = typeof value === 'string' ? DIAL_REGEX.exec(value) : null;
  return match !== null && isHostname(match[2]);
}

//A problem of a dial template as a text, undefined when it is valid
function dialTemplateProblem(template) {
  if (typeof template !== 'string' || template.length === 0 || template.length > MAX_TEMPLATE_LENGTH) {
    return `dialTemplate must be a text of 1 to ${MAX_TEMPLATE_LENGTH} characters`;
  }
  if (count(template, '{number}') !== 1) {
    return 'dialTemplate must contain {number} exactly once';
  }
  if (count(template, '{pin}') > 1) {
    return 'dialTemplate may contain {pin} only once';
  }
  if (!template.split(PLACEHOLDER_SPLIT).every((part) => LITERAL_REGEX.test(part))) {
    return 'dialTemplate may only hold {number}, {pin} and the characters A-Z a-z 0-9 . @ _ + * # -';
  }
  const at = template.indexOf('@');
  if (at <= 0 || template.indexOf('@', at + 1) >= 0) {
    return 'dialTemplate must have exactly one @ with a user part in front of it';
  }
  if (Math.max(template.indexOf('{number}'), template.indexOf('{pin}')) > at) {
    return 'the placeholders of dialTemplate must be in front of the @';
  }
  if (!isHostname(template.slice(at + 1))) {
    return 'the part of dialTemplate after the @ must be a valid host name';
  }
  return undefined;
}

const dialTemplateUsesPin = (template) => template.includes('{pin}');

//A problem of a dtmf template as a text, undefined when it is valid. '' sends nothing
function dtmfTemplateProblem(template) {
  if (typeof template !== 'string') {
    return 'dtmfTemplate must be a text';
  }
  if (template === '') {
    return undefined;
  }
  if (count(template, '{pin}') < 1) {
    return 'dtmfTemplate must contain {pin}';
  }
  if (!template.split('{pin}').every((part) => DTMF_LITERAL_REGEX.test(part))) {
    return 'dtmfTemplate may only hold {pin} and the characters 0-9 * #';
  }
  return undefined;
}

//The string to dial, or undefined when an entry or the result is not valid. provider: { dialTemplate, numberDigits, pin }
function buildDialString(provider, number, pin) {
  if (!digitsOk(number, provider.numberDigits)) {
    return undefined;
  }
  if (dialTemplateUsesPin(provider.dialTemplate) && !digitsOk(pin, provider.pin.digits)) {
    return undefined;
  }
  const result = fill(provider.dialTemplate, { number, pin });
  //Checked again as a whole, and the host must be the one of the template
  const host = provider.dialTemplate.slice(provider.dialTemplate.indexOf('@') + 1);
  return isDialString(result) && result.endsWith(`@${host}`) ? result : undefined;
}

//The DTMF to send, or undefined when the PIN or the result is not valid
function buildDtmf(provider, pin) {
  if (!digitsOk(pin, provider.pin.digits) || provider.pin.dtmfTemplate === '') {
    return undefined;
  }
  const result = provider.pin.dtmfTemplate.replace(/\{pin\}/g, () => pin);
  return DTMF_REGEX.test(result) && result.length <= MAX_DTMF_LENGTH ? result : undefined;
}

//A wrong value in the configuration falls back to the default with a warning instead of breaking the macro;
//a provider that is not valid is skipped

const KEYS = ['providers', 'favourites', 'location', 'icon', 'clearCallHistory', 'language', 'texts'];
const rangeOk = (range) => isPlainObject(range) && isWhole(range.min, 1, MAX_DIGITS) && isWhole(range.max, 1, MAX_DIGITS) && range.min <= range.max;

//A provider from the configuration -> { provider } (a normalized copy) or { problem } (a text)
function toProvider(entry) {
  if (!isPlainObject(entry)) {
    return { problem: 'it must be an object' };
  }
  if (typeof entry.id !== 'string' || !/^[A-Za-z0-9_-]{1,32}$/.test(entry.id)) {
    return { problem: 'id must be a text of 1 to 32 characters: letters, digits, _ and -' };
  }
  if (typeof entry.name !== 'string' || entry.name.trim() === '' || entry.name.length > MAX_NAME_LENGTH) {
    return { problem: `name must be a text of 1 to ${MAX_NAME_LENGTH} characters` };
  }
  if (typeof entry.verified !== 'boolean') {
    return { problem: 'verified must be true or false' };
  }
  const templateProblem = dialTemplateProblem(entry.dialTemplate);
  if (templateProblem) {
    return { problem: templateProblem };
  }
  if (!rangeOk(entry.numberDigits)) {
    return { problem: `numberDigits must be { min, max } of whole numbers from 1 to ${MAX_DIGITS} with min not above max` };
  }
  const source = entry.pin === undefined ? { ask: 'never' } : entry.pin;
  if (!isPlainObject(source) || !PIN_ASK.includes(source.ask)) {
    return { problem: "pin.ask must be 'never', 'optional' or 'required'" };
  }
  const usesPin = dialTemplateUsesPin(entry.dialTemplate);
  let pin = { ask: 'never', digits: { min: 1, max: 1 }, dtmfTemplate: '', delaySeconds: 0 };
  if (source.ask !== 'never') {
    if (!rangeOk(source.digits)) {
      return { problem: `pin.digits must be { min, max } of whole numbers from 1 to ${MAX_DIGITS} with min not above max` };
    }
    const dtmfProblem = dtmfTemplateProblem(source.dtmfTemplate);
    if (dtmfProblem) {
      return { problem: `pin.${dtmfProblem}` };
    }
    if (!isWhole(source.delaySeconds, 0, MAX_DELAY_SECONDS)) {
      return { problem: `pin.delaySeconds must be a whole number from 0 to ${MAX_DELAY_SECONDS}` };
    }
    if (source.dtmfTemplate === '' && !usesPin) {
      return { problem: 'the PIN would be asked for but used nowhere: set pin.dtmfTemplate or put {pin} into dialTemplate' };
    }
    pin = {
      ask: source.ask,
      digits: { min: source.digits.min, max: source.digits.max },
      dtmfTemplate: source.dtmfTemplate,
      delaySeconds: source.delaySeconds
    };
  }
  if (usesPin && pin.ask !== 'required') {
    return { problem: "dialTemplate has {pin}, so pin.ask must be 'required'" };
  }
  const provider = {
    id: entry.id,
    name: entry.name.trim(),
    verified: entry.verified,
    dialTemplate: entry.dialTemplate,
    numberDigits: { min: entry.numberDigits.min, max: entry.numberDigits.max },
    pin
  };
  //The longest entries must give valid strings, so a template that cannot is found now and not at the first dial
  const longest = { number: '1'.repeat(provider.numberDigits.max), pin: '1'.repeat(pin.digits.max) };
  if (buildDialString(provider, longest.number, longest.pin) === undefined) {
    return { problem: 'dialTemplate does not give a valid user@host address' };
  }
  if (pin.ask !== 'never' && pin.dtmfTemplate !== '' && buildDtmf(provider, longest.pin) === undefined) {
    return { problem: `pin.dtmfTemplate gives more than ${MAX_DTMF_LENGTH} characters` };
  }
  return { provider };
}

const FAVOURITE_KEYS = ['id', 'name', 'provider', 'number'];
const nameOk = (value) => typeof value === 'string' && value.trim() !== '' && value.length <= MAX_NAME_LENGTH;

//A favourite from the configuration -> { favourite } or { problem }. A problem never quotes the number
function toFavourite(entry, providers) {
  if (!isPlainObject(entry)) {
    return { problem: 'it must be an object' };
  }
  //A favourite holds nothing but these four keys; a key that looks like a PIN gets its own text. Only the name of the key is quoted
  const extra = Object.keys(entry).find((key) => !FAVOURITE_KEYS.includes(key));
  if (extra !== undefined) {
    return { problem: /pin|passcode|password|dtmf/i.test(extra)
      ? 'a favourite must not hold a PIN: PINs are entered only on the touch panel'
      : `"${extra.replace(/\d{4,}/g, '•••').slice(0, 30)}" is not an option of a favourite (id, name, provider, number)` };
  }
  if (typeof entry.id !== 'string' || !/^[A-Za-z0-9_-]{1,20}$/.test(entry.id)) {
    return { problem: 'id must be a text of 1 to 20 characters: letters, digits, _ and -' };
  }
  const named = isPlainObject(entry.name) ? entry.name : { en: entry.name, de: entry.name };
  if (!nameOk(named.en) || !nameOk(named.de)) {
    return { problem: `name must be a text or { en, de } of texts of 1 to ${MAX_NAME_LENGTH} characters` };
  }
  //The id and the names are logged and shown: they must not hold the number or any other long run of digits
  const shown = [entry.id, named.en, named.de];
  if (shown.some((text) => /\d{4,}/.test(text) || (typeof entry.number === 'string' && entry.number !== '' && text.includes(entry.number)))) {
    return { problem: 'id and name must not contain the number or a run of 4 or more digits' };
  }
  const provider = typeof entry.provider === 'string' ? providers.find((other) => other.id === entry.provider) : undefined;
  if (provider === undefined) {
    return { problem: 'provider must be the id of a valid provider' };
  }
  if (!digitsOk(entry.number, provider.numberDigits)) {
    return { problem: `number must be a text of ${provider.numberDigits.min} to ${provider.numberDigits.max} digits (numberDigits of the provider)` };
  }
  return { favourite: { id: entry.id, name: { en: named.en.trim(), de: named.de.trim() }, provider: provider.id, number: entry.number } };
}

function checkConfig(log) {
  const warn = configWarn(log);

  warnUnknownKeys(config, KEYS, warn, 'SIP_Join');
  const valid = [];
  if (Array.isArray(config.providers)) {
    config.providers.forEach((entry, index) => {
      const { provider, problem } = toProvider(entry);
      if (problem) {
        warn(`providers[${index}] is skipped: ${problem}`);
      } else if (valid.some((other) => other.id === provider.id)) {
        warn(`providers[${index}] is skipped: the id "${provider.id}" is used already`);
      } else {
        valid.push(provider);
      }
    });
  } else {
    warn('providers must be a list');
  }
  if (valid.length > MAX_PROVIDERS) {
    warn(`At most ${MAX_PROVIDERS} providers are used, the others are left out`);
  }
  config.providers = valid.slice(0, MAX_PROVIDERS);
  if (config.providers.length === 0) {
    warn('No valid provider is configured, the SIP_Join button is not shown');
  }
  const favourites = [];
  if (Array.isArray(config.favourites)) {
    config.favourites.forEach((entry, index) => {
      const { favourite, problem } = toFavourite(entry, config.providers);
      if (problem) {
        warn(`favourites[${index}] is skipped: ${problem}`);
      } else if (favourites.some((other) => other.id.toLowerCase() === favourite.id.toLowerCase())) {
        warn(`favourites[${index}] is skipped: the id "${favourite.id}" is used already`);
      } else {
        favourites.push(favourite);
      }
    });
  } else {
    warn('favourites must be a list, none is used');
  }
  if (favourites.length > MAX_FAVOURITES) {
    warn(`At most ${MAX_FAVOURITES} favourites are used, the others are left out`);
  }
  config.favourites = favourites.slice(0, MAX_FAVOURITES);
  for (const provider of config.providers.filter((entry) => dialTemplateUsesPin(entry.dialTemplate))) {
    warn(`Provider "${provider.id}" has {pin} in its dialTemplate: the PIN is part of the dialled address and shows in the call UI and in Recents. Prefer pin.dtmfTemplate (see clearCallHistory)`);
  }
  for (const provider of config.providers.filter((entry) => !entry.verified)) {
    log.info({ 'Message': `Provider "${provider.id}" (unverified): confirm the dial format with the provider before use`, 'Associated_Function': 'checkConfig()' });
  }

  checkOneOf(config, 'location', LOCATIONS, 'HomeScreen', warn);
  checkIcon(config, 'Briefing', warn);
  checkOneOf(config, 'clearCallHistory', CLEAR_HISTORY, 'auto', warn);
  checkLanguageAndTexts(config, warn);
}

//Clearing the entry of a call from the call history (the entry of a call holds the dial string, which can hold a PIN)

//The entry is written shortly after the call ended, so it is looked for a few times
const DELAYS_MS = [500, 1500, 3000];
const COMMAND_TIMEOUT_MS$1 = 15000;
//For the read before a dial: short, so that a slow history does not hold up the dial
const HISTORY_READ_TIMEOUT_MS = 3000;

//The newest entry of the call history, null when the history is empty, undefined when it cannot be read
//ASSUMPTION, to verify on a device: CallHistory Get { Limit: 1 } answers { Entry: [{ CallHistoryId, CallbackNumber }] } with the latest call first
async function newestEntry(what, timeoutMs = COMMAND_TIMEOUT_MS$1, limit = 1) {
  const answer = await attempt(what, 'Reading the call history', () => withTimeout(
    xapi.Command.CallHistory.Get({ Limit: limit }), timeoutMs, 'CallHistory Get'));
  if (!answer) {
    return undefined;
  }
  const list = [].concat(answer.Entry || []);
  return limit > 1 ? list : list[0] || null;
}

//The CallHistoryId of the newest entry as text, '' when the history is empty, undefined when it cannot be read.
//Read it before the call starts and give it to clearLatest() as before. Never rejects.
//timeoutMs: how long the read may take; before a dial it is short, so that the dial is not held up
async function newestHistoryId(timeoutMs = COMMAND_TIMEOUT_MS$1) {
  try {
    const entry = await newestEntry('newestHistoryId()', timeoutMs);
    if (entry === undefined) {
      return undefined;
    }
    return entry && entry.CallHistoryId !== undefined ? String(entry.CallHistoryId) : '';
  } catch {
    return undefined;
  }
}

//Removes the entry of the call: one newer than before (newestHistoryId() from before the call) for which match(entry) is true, so an
//older call is never removed. before unknown (undefined): the newest entry if it matches, as a dial string with a PIN must not stay.
//Resolves true when an entry was removed. Never rejects
async function clearLatest({ match, before, log = createLogger('callHistory') }) {
  try {
    if (before === undefined) {
      log.info({ 'Message': 'The call history was not readable before the call, the newest entry is removed when it matches the call', 'Associated_Function': 'clearLatest()' });
    }
    for (const delay of DELAYS_MS) {
      await sleep(delay);
      //A call that ended just after this one can be the newest
      const list = await newestEntry('clearLatest()', COMMAND_TIMEOUT_MS$1, before === undefined ? 1 : 3) || [];
      const newer = [];
      for (const item of [].concat(list)) {
        if (!item || item.CallHistoryId === undefined || String(item.CallHistoryId) === before) {
          break;
        }
        newer.push(item);
      }
      if (newer.length === 0) {
        //Not written yet (or not readable): look again
        continue;
      }
      const entry = newer.find(match);
      if (!entry) {
        //The newer entries are other calls
        return false;
      }
      const removed = await attempt('clearLatest()', 'Removing the call history entry', () => withTimeout(
        xapi.Command.CallHistory.DeleteEntry({ CallHistoryId: entry.CallHistoryId, DeleteConsecutiveDuplicates: 'True' }),
        COMMAND_TIMEOUT_MS$1, 'CallHistory DeleteEntry').then(() => true));
      return Boolean(removed);
    }
  } catch (e) {
    log.error({ 'Error': e, 'Message': 'Clearing the call history failed', 'Associated_Function': 'clearLatest()' });
  }
  return false;
}

//A flow of steps on the screen: a prompt first, then text inputs. Its FeedbackIds end with the number of the flow, so a late
//answer of an earlier flow is dropped, and a Clear event that echoes the macro's own display or answer is no dismissal

const COMMAND_TIMEOUT_MS = 15000;
//A Clear event this soon after a step was shown or answered is the echo of it
const CLEAR_ECHO_MS = 500;

//ids: { <step>: FeedbackId } in the order of the steps; what: named in the log; timeoutMs(): how long an abandoned flow lives;
//onStop(): forgets the answers. step is 'idle', a step, or what the macro sets while it finishes (e.g. 'sending')
function createStepFlow({ ids, what, timeoutMs, onStop, log }) {
  const names = Object.keys(ids);
  const flow = { step: 'idle' };
  let flowNumber = 0;
  //Counts the steps, so a timeout can tell that an answer moved the flow on while it was taking things down
  let generation = 0;
  let timer;
  //FeedbackId -> when it was shown or answered (ms)
  const touched = new Map();
  const idOf = (which) => `${ids[which]}_${flowNumber}`;
  const stepOf = (feedbackId) => names.find((which) => idOf(which) === feedbackId);
  const mark = (id) => touched.set(id, Date.now());

  //Takes down the prompt or input that is on the screen
  function takeDown() {
    if (!names.includes(flow.step)) {
      return Promise.resolve();
    }
    const id = idOf(flow.step);
    mark(id);
    const clear = flow.step === names[0]
      ? () => xapi.Command.UserInterface.Message.Prompt.Clear({ FeedbackId: id })
      : () => xapi.Command.UserInterface.Message.TextInput.Clear({ FeedbackId: id });
    return attempt('takeDown()', `Clearing "${id}"`, () => withTimeout(clear(), COMMAND_TIMEOUT_MS, 'Clear'));
  }

  function stop() {
    clearTimeout(timer);
    timer = undefined;
    flow.step = 'idle';
    onStop();
    //Only the entries that can still tell an echo apart are kept
    const now = Date.now();
    for (const [id, at] of [...touched]) {
      if (now - at >= CLEAR_ECHO_MS) {
        touched.delete(id);
      }
    }
  }

  //Enters a step; an abandoned flow is dropped, and so is what it still shows
  function enter(which) {
    flow.step = which;
    clearTimeout(timer);
    const mine = ++generation;
    timer = setTimeout(async () => {
      timer = undefined;
      log.info(`The ${what} was dropped: no input for a while`);
      await takeDown();
      //An answer that came while the input was taken down has moved the flow on: it is not dropped
      if (generation === mine) {
        stop();
      }
    }, timeoutMs());
  }

  //Leaves the steps for a final state (e.g. 'sending'): the timeout of the last step must not drop it
  function finish(state) {
    flow.step = state;
    generation++;
    clearTimeout(timer);
    timer = undefined;
  }

  //A new flow: the answers of the earlier one are dropped
  function begin() {
    stop();
    flowNumber++;
  }

  async function show(id, display) {
    mark(id);
    const shown = await attempt('show()', `Showing "${id}"`, () => withTimeout(display(), COMMAND_TIMEOUT_MS, 'Display').then(() => true));
    mark(id);
    //A late failure of an earlier step or flow must not stop the current one
    if (!shown && id === idOf(flow.step)) {
      stop();
    }
  }

  //A prompt or input was dismissed. A Clear event of the macro's own display or answer is not a dismissal
  function onCleared(event) {
    const which = event && stepOf(event.FeedbackId);
    if (which === undefined || which !== flow.step) {
      return;
    }
    const at = touched.get(event.FeedbackId);
    if (at !== undefined && Date.now() - at < CLEAR_ECHO_MS) {
      return;
    }
    stop();
  }

  return Object.assign(flow, { idOf, stepOf, mark, takeDown, stop, enter, finish, begin, show, onCleared });
}

//The join: provider (prompt, only with several providers), meeting number and PIN (text inputs), then the dial and the DTMF.
//Dismissing any step cancels the flow. An answer to a step that is not on the screen any more is dropped (as in the form of Join_Zoom)

function createFlow({ join, i18n, log }) {
  const t = i18n.t;
  let provider;
  let number;
  //The id of the favourite that is being dialled (the log names it instead of the number)
  let favouriteId;
  //step: 'idle', 'provider', 'number', 'pin' or 'dialing'
  const flow = createStepFlow({
    ids: FB, what: 'join', timeoutMs: () => FLOW_TIMEOUT_MS, log,
    onStop: () => { provider = undefined; number = undefined; favouriteId = undefined; }
  });
  const { idOf, stepOf, mark, takeDown, show } = flow;

  const alert = (text, seconds = ALERT_SECONDS) => showAlert(t('alertTitle'), text, seconds, 'alert()');

  function askProvider() {
    flow.enter('provider');
    return show(idOf('provider'), () => {
      const args = { Title: t('providerTitle'), Text: t('providerText'), FeedbackId: idOf('provider'), Duration: 0 };
      config.providers.forEach((entry, i) => { args[`Option.${i + 1}`] = entry.name; });
      args[`Option.${config.providers.length + 1}`] = t('optionCancel');
      return xapi.Command.UserInterface.Message.Prompt.Display(args);
    });
  }

  function askNumber(error = false) {
    flow.enter('number');
    const vars = { provider: provider.name, ...provider.numberDigits };
    return show(idOf('number'), () => xapi.Command.UserInterface.Message.TextInput.Display({
      Title: t('numberTitle', vars),
      Text: t(error ? 'numberError' : 'numberText', vars),
      Placeholder: t('numberPlaceholder'),
      SubmitText: t(provider.pin.ask === 'never' ? 'connect' : 'next'),
      FeedbackId: idOf('number'),
      InputType: 'Numeric',
      KeyboardState: 'Open',
      Duration: 0
    }));
  }

  function askPin(error = false) {
    flow.enter('pin');
    const vars = { provider: provider.name, ...provider.pin.digits };
    return show(idOf('pin'), () => xapi.Command.UserInterface.Message.TextInput.Display({
      Title: t('pinTitle', vars),
      Text: t(error ? 'pinError' : (provider.pin.ask === 'optional' ? 'pinTextOptional' : 'pinTextRequired'), vars),
      Placeholder: t('pinPlaceholder'),
      SubmitText: t('connect'),
      FeedbackId: idOf('pin'),
      InputType: 'PIN',
      KeyboardState: 'Open',
      Duration: 0
    }));
  }

  //The call-history entry of a call holds the dial string. 'auto': for a provider whose dial string holds the PIN and for every favourite
  //call (the number of a favourite is the sensitive case); false never
  const clearsHistory = (chosen, favourite) => config.clearCallHistory === true
    || (config.clearCallHistory === 'auto' && (favourite !== undefined || dialTemplateUsesPin(chosen.dialTemplate)));

  //Dials and follows the call. Neither the dial string, the meeting number, the PIN nor the DTMF is logged
  //(via: the id of the favourite)
  async function dial(chosen, meetingNumber, pin, via) {
    const dialString = buildDialString(chosen, meetingNumber, pin);
    const dtmf = pin === '' ? undefined : buildDtmf(chosen, pin);
    if (dialString === undefined || (pin !== '' && chosen.pin.dtmfTemplate !== '' && dtmf === undefined)) {
      log.warn({ 'Message': 'An entry is not valid, nothing is dialled', 'Associated_Function': 'dial()' });
      await alert(t('dialFailed'));
      return;
    }
    const what = via === undefined ? 'a typed meeting' : `favourite ${via}`;
    log.info({ 'Message': `Dialling ${chosen.id} ${what}${dtmf === undefined ? '' : ' (with a PIN)'}`, 'Associated_Function': 'dial()' });
    //The newest entry of the history before this call: only a newer entry is deleted afterwards
    const historyBefore = clearsHistory(chosen, via) ? await newestHistoryId(HISTORY_READ_TIMEOUT_MS) : undefined;
    //The call is over (or never was): a DTMF that was not sent is no failure then
    let ended = false;
    let result;
    //Once per dial, however it ends: the entry has the host of the provider
    let historyCleared = false;
    const clearHistory = () => {
      if (historyCleared || !clearsHistory(chosen, via)) {
        return;
      }
      historyCleared = true;
      const host = hostOf(chosen.dialTemplate);
      clearLatest({ match: (entry) => hostOf(entry.CallbackNumber) === host, before: historyBefore, log });
    };
    try {
      result = await join.dial({
        number: dialString,
        onConnected: (callId, { certain } = { certain: true }) => {
          if (dtmf === undefined) {
            return;
          }
          //A call that cannot be told apart from another one (no CallId, other number) gets no PIN: it could be somebody else's call
          if (!certain) {
            log.warn({ 'Message': 'The connected call is not surely the dialled one, the PIN is not sent', 'Associated_Function': 'dial()' });
            alert(t('pinFailed'));
            return;
          }
          join.afterConnect(callId, dtmf, chosen.pin.delaySeconds * 1000, { feedback: 'Silent' }).then((sent) => {
            if (!sent && !ended) {
              log.warn({ 'Message': 'The PIN could not be sent', 'Associated_Function': 'dial()' });
              return alert(t('pinFailed'));
            }
            return undefined;
          }).catch((e) => log.error({ 'Error': redactError(e, [dtmf, pin, dialString, dialString.split('@')[0]]), 'Message': 'Sending the PIN failed', 'Associated_Function': 'dial()' }));
        },
        onFailed: (reason, cause) => {
          ended = true;
          clearHistory();
          if (reason === 'refused') {
            return;
          }
          //ASSUMPTION, to verify on a device: a call the user ended before it connected reports CauseType 'LocalDisconnect'
          const byUser = reason === 'disconnected' && cause && cause.CauseType === 'LocalDisconnect';
          log[byUser ? 'info' : 'warn']({ ...failureFields(reason, cause), 'Message': 'The call could not be set up', 'Associated_Function': 'dial()' });
          if (byUser) {
            return;
          }
          alert(t('dialFailed'));
        },
        onDisconnected: () => {
          ended = true;
          clearHistory();
        }
      });
    } catch (e) {
      if (e && e.code === 'DIAL_BUSY') {
        log.info('A dial was ignored: another call is still being connected');
        await alert(t('dialBusy'));
        return;
      }
      log.error({ 'Error': redactError(e, [dialString, dialString.split('@')[0]]), 'Message': 'The dial failed', 'Associated_Function': 'dial()' });
      clearHistory();
      await alert(t('dialFailed'));
      return;
    }
    if (!result.ok) {
      await alert(t('dialFailed'));
      return;
    }
    //A call that ended before the answer of Dial came has told the user already
    if (!result.ended && !ended) {
      await alert(t('connecting'), CONNECTING_SECONDS);
    }
  }

  async function submit(pin) {
    const chosen = provider;
    const meetingNumber = number;
    const via = favouriteId;
    //From here on the flow holds no entry any more
    flow.finish('dialing');
    provider = undefined;
    number = undefined;
    favouriteId = undefined;
    try {
      await dial(chosen, meetingNumber, pin, via);
    } finally {
      if (flow.step === 'dialing') {
        flow.step = 'idle';
      }
    }
  }

  //The button was tapped
  async function start() {
    if (flow.step === 'dialing' || config.providers.length === 0) {
      return;
    }
    await takeDown();
    //A dial that began while the input was taken down is not interrupted
    if (flow.step === 'dialing') {
      return;
    }
    flow.begin();
    if (config.providers.length === 1) {
      provider = config.providers[0];
      await askNumber();
    } else {
      await askProvider();
    }
  }

  //A favourite was tapped: the provider and the number are known, the PIN is asked as for a typed number
  async function startFavourite(favourite) {
    const chosen = config.providers.find((entry) => entry.id === favourite.provider);
    if (flow.step === 'dialing' || chosen === undefined) {
      return;
    }
    await takeDown();
    if (flow.step === 'dialing') {
      return;
    }
    flow.begin();
    provider = chosen;
    number = favourite.number;
    favouriteId = favourite.id;
    if (chosen.pin.ask === 'never') {
      await submit('');
    } else {
      await askPin();
    }
  }

  //The flow is dropped: at standby and when the last call ends
  async function reset() {
    if (flow.step === 'idle' || flow.step === 'dialing') {
      return;
    }
    await takeDown();
    //A dial that began while the input was taken down is not interrupted
    if (flow.step === 'dialing') {
      return;
    }
    flow.stop();
  }

  //The answer of the provider prompt: the number of the option; the last option is Cancel
  function onPrompt(event) {
    if (!event || event.FeedbackId !== idOf('provider')) {
      return undefined;
    }
    mark(event.FeedbackId);
    if (flow.step !== 'provider') {
      return undefined;
    }
    const chosen = config.providers[Number(event.OptionId) - 1];
    if (!chosen) {
      flow.stop();
      return undefined;
    }
    provider = chosen;
    return askNumber();
  }

  //The answer of the meeting number or the PIN
  function onInput(event) {
    const which = event && stepOf(event.FeedbackId);
    if (which !== 'number' && which !== 'pin') {
      return undefined;
    }
    mark(event.FeedbackId);
    if (flow.step !== which) {
      return undefined;
    }
    const text = event.Text === undefined || event.Text === null ? '' : String(event.Text).trim();
    if (which === 'number') {
      if (!digitsOk(text, provider.numberDigits)) {
        return askNumber(true);
      }
      number = text;
      return provider.pin.ask === 'never' ? submit('') : askPin();
    }
    if (text === '' && provider.pin.ask === 'optional') {
      return submit('');
    }
    return digitsOk(text, provider.pin.digits) ? submit(text) : askPin(true);
  }

  return { start, startFavourite, reset, onPrompt, onInput, onCleared: flow.onCleared };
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

//The home screen button and the events of the flow. The panel exists only when at least one provider is valid

function createButton({ flow, widgets, kit, storage, i18n, log }) {
  //Without favourites the panel is an action button; with them it opens a page: one button for each favourite and one for any other number.
  //The XML holds the names of the favourites, never their numbers
  function pages() {
    if (config.favourites.length === 0) {
      return [];
    }
    const t = i18n.t;
    const lang = i18n.lang();
    //Every button has the whole width of a row (size 4), so each favourite has a row of its own; only the first row has a name
    //ASSUMPTION, to verify on a device: a row holds at most 4 columns, so a row with one size-4 button is valid
    const rows = config.favourites.map((favourite, index) => kit.row({
      name: index === 0 ? t('rowFavourites') : undefined,
      widgets: [kit.button({ id: `${FAVOURITE_PREFIX}${favourite.id}`, text: favourite.name[lang], size: 4 })]
    }));
    rows.push(kit.row({ name: t('rowOther'), widgets: [kit.button({ id: OTHER_WIDGET, text: t('otherNumber'), size: 4 })] }));
    return [kit.page({ id: PAGE_ID, name: t('panelName'), rows })];
  }

  function save() {
    return installPanel({
      id: PANEL_ID,
      xml: kit.panel({ id: PANEL_ID, name: i18n.t('panelName'), location: config.location, icon: config.icon, pages: pages() }),
      storage,
      log
    });
  }

  async function start() {
    if (config.providers.length === 0) {
      //A button of an earlier configuration goes away
      if ((await listPanelIds()).includes(PANEL_ID)) {
        await removePanel(PANEL_ID);
      }
      return;
    }
    if (config.favourites.length === 0) {
      widgets.onPanel(PANEL_ID, () => flow.start());
    } else {
      //ASSUMPTION, to verify on a device: the buttons of a panel page send Widget Action { WidgetId, Type: 'clicked' } and the page stays open under the prompt
      for (const favourite of config.favourites) {
        widgets.on(`${FAVOURITE_PREFIX}${favourite.id}`, (event) => (event.Type === 'clicked' ? flow.startFavourite(favourite) : undefined));
      }
      widgets.on(OTHER_WIDGET, (event) => (event.Type === 'clicked' ? flow.start() : undefined));
    }
    //ASSUMPTION, to verify on a device: Event UserInterface Message Prompt Response has { FeedbackId, OptionId } (the number of the option),
    //TextInput Response has { FeedbackId, Text }, and Prompt Cleared / TextInput Clear have { FeedbackId } and come when the user dismisses it
    listen(xapi.Event, ['UserInterface', 'Message', 'Prompt', 'Response'], guarded(log, 'Handling the provider', flow.onPrompt), log);
    listen(xapi.Event, ['UserInterface', 'Message', 'TextInput', 'Response'], guarded(log, 'Handling an input', flow.onInput), log);
    listen(xapi.Event, ['UserInterface', 'Message', 'Prompt', 'Cleared'], guarded(log, 'Handling a dismissed prompt', flow.onCleared), log);
    listen(xapi.Event, ['UserInterface', 'Message', 'TextInput', 'Clear'], guarded(log, 'Handling a dismissed input', flow.onCleared), log);
    //The flow is dropped at standby or halfwake and when the last call ends
    listen(xapi.Status, ['Standby', 'State'], guarded(log, 'Dropping the join at standby', (value) => {
      return value === 'Standby' || value === 'Halfwake' || value === 'EnteringStandby' ? flow.reset() : undefined;
    }), log);
    let calls = 0;
    listen(xapi.Status, ['SystemUnit', 'State', 'NumberOfActiveCalls'], guarded(log, 'Dropping the join after a call', (value) => {
      const next = Number(value) || 0;
      const ended = calls > 0 && next === 0;
      calls = next;
      return ended ? flow.reset() : undefined;
    }), log);
    i18n.onChange(() => save());
    await save();
  }

  return { start };
}

//Entry point: SIP_Join, a button on the home screen that joins a SIP video conference (DFNconf, Pexip, ...) by meeting number and PIN

const log = createLogger(macroName);

//One part that fails to start must not stop the others
async function step(what, task) {
  try {
    await task();
  } catch (e) {
    log.error({ 'Error': e, 'Message': `${what} failed to start, the rest keeps working`, 'Associated_Function': 'step()' });
  }
}

//DFNconf and other bridges do not work over UDP. A setting that cannot be read is no problem (debug only)
async function checkTransport() {
  let transport;
  try {
    transport = await withTimeout(xapi.Config.SIP.DefaultTransport.get(), COMMAND_TIMEOUT_MS$2, 'Config SIP DefaultTransport');
  } catch (e) {
    log.debug({ 'Error': e, 'Message': 'Config SIP DefaultTransport cannot be read', 'Associated_Function': 'checkTransport()' });
    return;
  }
  if (transport === 'UDP') {
    log.warn({ 'Message': "Config SIP DefaultTransport is 'UDP': DFNconf and most bridges need 'TCP', 'TLS' or 'Auto'", 'Associated_Function': 'checkTransport()' });
  }
}

async function init() {
  checkConfig(log);
  const storage = createStorage({ storageMacro: STORAGE_MACRO, template: STORAGE_TEMPLATE, localScript: macroName, logValues: false });
  try {
    await storage.memoryInit();
  } catch (e) {
    log.error({ 'Error': e, 'Message': `${STORAGE_MACRO} is not available, the button is saved on every start`, 'Associated_Function': 'init()' });
  }
  const i18n = createI18n({ texts, overrides: config.texts, language: config.language });
  //Without the device language the texts are English
  await step('The language', () => i18n.init());
  const widgets = createWidgets({ log });
  widgets.start();
  const flow = createFlow({ join: createJoin({ log }), i18n, log });

  await step('The button', () => createButton({ flow, widgets, kit: createPanelKit(PREFIX), storage, i18n, log }).start());
  if (config.providers.length > 0) {
    await step('The transport check', () => checkTransport());
  }
}

init().catch((e) => log.error({ 'Error': e, 'Message': 'SIP_Join stopped working (fail-safe), nothing is dialled', 'Associated_Function': 'init()' }));
