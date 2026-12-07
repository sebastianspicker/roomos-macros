/********************************************************
Settings_Pro 1-0-3

The PIN-protected admin panel of the room: ultrasound, hide all UI, halfwake, SpeakerTrack diagnostics, USB-C input level,
audio sharing, immersive share (foreground position, size and opacity), a web view with history, web data handling and
remote debugging (switches itself off). Every change asks for the PIN first. English and German texts.

Changelog
1-0-3  The panel is saved again when its stored hash cannot be read; shared helpers for commands and listeners
1-0-2  A panel of an earlier start is removed when the panel cannot be set up; a failed switch-off of Hide all UI
       for a call is tried again;
       a configuration block that lacks a setting no longer stops the macro (the default is used)
1-0-1  Shorter texts for the touch panel; the Hide all UI alert says the setting will be switched on
1-0-0  First version

Requires RoomOS 11.28+

Based on the 'Settings Pro' sample from CiscoDevNet/roomdevices-macros-samples,
MIT License, Copyright (c) 2018 Cisco Systems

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

Rewrite: Sebastian J. Spicker

Script Dependencies:
   Settings_Pro_Storage
   - Settings_Pro_Storage is created automatically when this script loads
   - It holds the hash of the saved panel, the PIN lockout state, the remembered ultrasound level, the immersive share values,
     the web history and the end of remote debugging
********************************************************/
import xapi from 'xapi';

//Configuration that is edited on the device
//[Settings_Pro Configuration Start]************************/
const config = {
  // REQUIRED: the PIN that every change in the panel asks for, 4 to 8 digits as text (for example '4711'). Without a valid PIN
  // the panel is not installed (there is no "no PIN" mode)
  pin: '',

  // How long a correct PIN keeps the panel unlocked, in minutes (1 to 60). The panel also locks when its page is closed and on standby
  unlockMinutes: 5,

  // Remote debugging (WebEngine) switches itself off after this many minutes (5 to 240), also after a restart of the macros
  remoteDebuggingMinutes: 30,

  // Where the panel button is shown: 'ControlPanel' (the settings area), 'HomeScreen', 'HomeScreenAndCallControls' or 'CallControls'
  location: 'ControlPanel',

  // Icon of the panel button. The name must be an icon that RoomOS has built in (for example 'Sliders', 'Info', 'Home')
  icon: 'Sliders',

  // Text that is not a web address is searched with this address; {q} is replaced by the text. Must start with https:// or http://, have a host,
  // and {q} must come after the host (after the first '/', '?' or '#'); no user:password@ in it
  searchUrl: 'https://duckduckgo.com/?q={q}',

  // Empty: any http(s) address can be opened. Otherwise only these hosts: 'example.com' (exactly that host) or '.example.com'
  // (every host below it, not example.com itself). Text that is searched needs the host of searchUrl in the list as well
  webAllowedHosts: [],

  // true: when a call starts and "Hide all UI" is on, it is switched off for the call and switched on again when the call ends
  showUiDuringCalls: false,

  // 'auto' follows the device UI language (German -> 'de', anything else -> 'en'); 'en' or 'de' forces one
  language: 'auto',

  // Overrides of single texts (keys: see the README), e.g.
  // texts: { en: { panelName: 'Admin' }, de: { panelName: 'Admin' } }
  texts: { en: {}, de: {} }
};
//[Settings_Pro Configuration End]************************/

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

//The first call runs at once, calls within ms afterwards run once, with the latest arguments, when ms have passed.
//fn must handle its own errors
function throttle(fn, ms) {
  let last = -Infinity;
  let timer;
  let latest;

  function fire(args) {
    last = Date.now();
    fn(...args);
  }

  return (...args) => {
    const wait = last + ms - Date.now();
    if (wait <= 0) {
      clearTimeout(timer);
      timer = undefined;
      latest = undefined;
      fire(args);
      return;
    }
    latest = args;
    if (timer === undefined) {
      timer = setTimeout(() => {
        timer = undefined;
        const pending = latest;
        latest = undefined;
        if (pending) {
          fire(pending);
        }
      }, wait);
    }
  };
}

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

//A value between min and max -> 0..255 of the slider widget
function toSlider(value, min, max) {
  const number = Number(value);
  if (!(max > min) || isNaN(number)) {
    return 0;
  }
  return Math.round((clamp(number, min, max) - min) / (max - min) * 255);
}

//0..255 of the slider widget -> a value between min and max
function fromSlider(value, min, max) {
  const number = Number(value);
  if (!(max > min) || isNaN(number)) {
    return min;
  }
  return clamp(Math.round(min + clamp(number, 0, 255) / 255 * (max - min)), min, max);
}

function onOff(bool) {
  return bool ? 'on' : 'off';
}

function isOn(value) {
  return value === true || String(value).toLowerCase() === 'on';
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

//Checks the PIN of a panel macro and resolves true when it is usable. Without a usable PIN the panel is not installed.
//The value of the PIN is never logged
function checkPanelPin(pin, log) {
  if (typeof pin === 'string' && PIN_REGEX.test(pin)) {
    return true;
  }
  if (pin === '' || pin === undefined) {
    log.warn({ 'Message': 'No PIN is set, so the panel is not installed. Set pin in the configuration block at the top of the macro to 4 to 8 digits as text, for example pin: \'4711\'', 'Associated_Function': 'checkConfig()' });
  } else {
    log.error({ 'Message': 'The PIN is not valid, so the panel is not installed. Set pin in the configuration block at the top of the macro to 4 to 8 digits as text, for example pin: \'4711\'', 'Associated_Function': 'checkConfig()' });
  }
  return false;
}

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
    panelName: 'Settings Pro',
    pageGeneral: 'General',
    pageAudio: 'Audio',
    pageImmersive: 'Immersive Share',
    pageWeb: 'Web',
    rowUltrasound: 'Ultrasound (proximity pairing)',
    rowHideAll: 'Hide all UI',
    rowHalfwake: 'Disable halfwake',
    rowSpeakerTrack: 'SpeakerTrack diagnostics',
    rowUsbc: 'USB-C input level',
    rowShareAudio: 'Share audio always',
    rowPreset: 'Position',
    rowScale: 'Scale',
    rowX: 'Horizontal position',
    rowY: 'Vertical position',
    rowOpacity: 'Opacity',
    rowWeb: 'Web page',
    rowKeepWebData: 'Keep web data',
    rowClearWebData: 'Web data',
    rowDebugging: 'Remote debugging',
    buttonStart: 'Start',
    buttonStop: 'Stop',
    buttonOpen: 'Open...',
    buttonRecent: 'Recent',
    buttonClear: 'Clear web data',
    presetCenter: 'Center',
    presetBottomLeft: 'Bottom left',
    presetBottomRight: 'Bottom right',
    alertTitle: 'Settings Pro',
    commandFailedText: 'The command failed: {what}',
    urlTitle: 'Open a web page',
    urlText: 'Enter a web address or a search term.',
    urlPlaceholder: 'example.com or search term',
    urlSubmit: 'Open',
    webViewTitle: 'Web',
    invalidTitle: 'Cannot open this',
    invalidText: 'Only http and https web addresses can be opened.',
    openFailedText: 'The web page could not be opened.',
    hostRefusedText: 'This web address is not on the list of allowed hosts.',
    inputExpiredText: 'The input expired.',
    recentTitle: 'Recent web pages',
    recentText: 'Choose a page to open it again.',
    recentEmptyText: 'There are no recent web pages yet.',
    clearedText: 'The web data was deleted.',
    clearFailedText: 'The web data could not be deleted.',
    debuggingTitle: 'Remote debugging is on',
    debuggingText: 'Remote debugging gives access to everything in the web engine. It switches itself off after {minutes} minutes.',
    debuggingFailedText: 'Remote debugging could not be switched on.',
    hideAllTitle: 'The user interface will be hidden',
    hideAllText: 'Hide all UI will be switched on. To undo: web interface (UserInterface > Features > HideAll) or xConfiguration UserInterface Features HideAll: False'
  },
  de: {
    ...PIN_TEXTS.de,
    panelName: 'Einstellungen Pro',
    pageGeneral: 'Allgemein',
    pageAudio: 'Audio',
    pageImmersive: 'Immersive Share',
    pageWeb: 'Web',
    rowUltrasound: 'Ultraschall (Nähe-Pairing)',
    rowHideAll: 'Gesamte Oberfläche ausblenden',
    rowHalfwake: 'Halfwake deaktivieren',
    rowSpeakerTrack: 'SpeakerTrack-Diagnose',
    rowUsbc: 'USB-C-Eingangspegel',
    rowShareAudio: 'Audio immer teilen',
    rowPreset: 'Position',
    rowScale: 'Größe',
    rowX: 'Horizontale Position',
    rowY: 'Vertikale Position',
    rowOpacity: 'Deckkraft',
    rowWeb: 'Webseite',
    rowKeepWebData: 'Webdaten behalten',
    rowClearWebData: 'Webdaten',
    rowDebugging: 'Remote-Debugging',
    buttonStart: 'Start',
    buttonStop: 'Stopp',
    buttonOpen: 'Öffnen...',
    buttonRecent: 'Zuletzt',
    buttonClear: 'Webdaten löschen',
    presetCenter: 'Mitte',
    presetBottomLeft: 'Unten links',
    presetBottomRight: 'Unten rechts',
    alertTitle: 'Einstellungen Pro',
    commandFailedText: 'Der Befehl ist fehlgeschlagen: {what}',
    urlTitle: 'Webseite öffnen',
    urlText: 'Webadresse oder Suchbegriff eingeben.',
    urlPlaceholder: 'beispiel.de oder Suchbegriff',
    urlSubmit: 'Öffnen',
    webViewTitle: 'Web',
    invalidTitle: 'Das kann nicht geöffnet werden',
    invalidText: 'Es können nur http- und https-Webadressen geöffnet werden.',
    openFailedText: 'Die Webseite konnte nicht geöffnet werden.',
    hostRefusedText: 'Diese Webadresse steht nicht auf der Liste der erlaubten Hosts.',
    inputExpiredText: 'Die Eingabe ist abgelaufen.',
    recentTitle: 'Zuletzt geöffnete Webseiten',
    recentText: 'Wählen Sie eine Seite, um sie erneut zu öffnen.',
    recentEmptyText: 'Es gibt noch keine zuletzt geöffneten Webseiten.',
    clearedText: 'Die Webdaten wurden gelöscht.',
    clearFailedText: 'Die Webdaten konnten nicht gelöscht werden.',
    debuggingTitle: 'Remote-Debugging ist an',
    debuggingText: 'Remote-Debugging gibt Zugriff auf alles in der Web-Engine. Es schaltet sich nach {minutes} Minuten selbst aus.',
    debuggingFailedText: 'Remote-Debugging konnte nicht eingeschaltet werden.',
    hideAllTitle: 'Die Oberfläche wird ausgeblendet',
    hideAllText: 'Die Oberfläche wird ausgeblendet. Rückgängig: Weboberfläche (UserInterface > Features > HideAll) oder xConfiguration UserInterface Features HideAll: False'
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

//Constants shared by the Settings_Pro modules

//The name is the key in Settings_Pro_Storage, so detectMacroName only accepts plain names (else the shipped name is used)
const macroName = detectMacroName('Settings_Pro');

const STORAGE_MACRO = 'Settings_Pro_Storage';
const STORAGE_TEMPLATE = `var memory = {
	"./_$Info": "Storage of the Settings_Pro macro, do not edit"
}`;

const PREFIX = 'prjSP_';
const PANEL_ID = 'prjSP_panel';
const PAGES = {
  general: 'prjSP_page_general',
  audio: 'prjSP_page_audio',
  immersive: 'prjSP_page_immersive',
  web: 'prjSP_page_web'
};
const W = {
  ultrasound: 'prjSP_ultrasound',
  hideAll: 'prjSP_hideall',
  halfwake: 'prjSP_halfwake',
  stStart: 'prjSP_st_start',
  stStop: 'prjSP_st_stop',
  usbc: 'prjSP_usbc',
  usbcText: 'prjSP_usbc_text',
  shareAudio: 'prjSP_shareaudio',
  fgPreset: 'prjSP_fg_preset',
  fgScale: 'prjSP_fg_scale',
  fgX: 'prjSP_fg_x',
  fgY: 'prjSP_fg_y',
  fgOpacity: 'prjSP_fg_opacity',
  webOpen: 'prjSP_web_open',
  webRecent: 'prjSP_web_recent',
  keepWebData: 'prjSP_keepwebdata',
  webClear: 'prjSP_web_clear',
  debugging: 'prjSP_debugging'
};
const PIN_FEEDBACK_ID = 'prjSP_pin';
const URL_FEEDBACK_ID = 'prjSP_url';
const RECENT_FEEDBACK_ID = 'prjSP_recent';

//Keys in Settings_Pro_Storage
const KEY_ULTRASOUND = 'ultrasoundOn';
const KEY_FOREGROUND = 'foreground';
const KEY_HISTORY = 'webHistory';
const KEY_HIDEALL = 'hideAllDuringCall';
const KEY_DEBUGGING_UNTIL = 'remoteDebuggingUntil';
//What the device supported when a probe last gave a definitive answer (kept when a later probe is inconclusive)
const KEY_SUPPORT = 'support';

const LOCATIONS = ['HomeScreen', 'HomeScreenAndCallControls', 'CallControls', 'ControlPanel'];
const ICON_REGEX = /^[A-Za-z0-9_-]+$/;
const DEFAULT_SEARCH_URL = 'https://duckduckgo.com/?q={q}';

const COMMAND_TIMEOUT_MS = 15000;
const ALERT_SECONDS = 10;
//Sliders send at most this often while they are dragged
const SLIDER_THROTTLE_MS = 200;
//After the last slider event the widget may not be written to (widgets.js guard, 1.5 s); the resync waits a little longer
const SLIDER_RESYNC_MS = 1700;
//A slider drag whose release was lost does not keep its PIN verdict longer than this
const DRAG_VERDICT_MS = 1500;
//An open question (web address, recent list) is forgotten after this long
const PROMPT_SECONDS = 120;
const HISTORY_MAX = 5;
const MAX_URL_LENGTH = 2000;
const REMOTE_DEBUGGING_RETRY_MS = 60000;
//A panel that could not be saved is tried again after this long
const INSTALL_RETRY_MS = 60000;
//Switching between the pages of the panel closes one page and opens the next: the panel locks only when no page of it opens within this time
const TAB_SWITCH_MS = 1000;
//Used only when the value space of Audio Ultrasound MaxVolume cannot be read and no level was remembered
const ULTRASOUND_FALLBACK = 70;

//Immersive share (Cameras Background ForegroundParameters Set): ASSUMED values 0..100 for X, Y, Scale and Opacity, unless
//xapi.doc() of the command says otherwise. The Scale minimum is 1 when it is unknown
const FG_MIN = 0;
const FG_MAX = 100;
const FG_SCALE_MIN = 1;
const FG_DEFAULT = { scale: 40, x: 50, y: 50, opacity: 100 };
const FG_PRESETS = {
  center: { scale: 40, x: 50, y: 50 },
  bottomLeft: { scale: 25, x: 20, y: 80 },
  bottomRight: { scale: 25, x: 80, y: 80 }
};

//HTTP requests of a macro through xapi.Command.HttpClient: one request at a time, retries with backoff, log output without secrets,
//a check of the HttpClient configuration and an outbox that keeps requests across restarts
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

//The settings of the device that the panel shows and changes: config paths, change listeners (registered before the first read),
//a cache of the last values, and what the device supports

const DOC_TIMEOUT_MS = 5000;

//key -> Configuration path. The values are the raw strings of the device ('On', 'Off', '70', ...)
const PATHS = {
  ultrasound: 'Audio Ultrasound MaxVolume',
  hideAll: 'UserInterface Features HideAll',
  halfwake: 'Standby Halfwake Mode',
  usbc: 'Audio Input USBC 1 Level',
  shareAudio: 'Audio Input HDMI 1 VideoAssociation MuteOnInactiveVideo',
  keepWebData: 'RoomCleanup AutoRun ContentType WebData',
  debugging: 'WebEngine RemoteDebugging'
};

const COMMANDS = {
  stStart: 'Cameras SpeakerTrack Diagnostics Start',
  stStop: 'Cameras SpeakerTrack Diagnostics Stop',
  foreground: 'Cameras Background ForegroundParameters Set',
  clearWebData: 'WebEngine DeleteStorage'
};

function createSettings({ log }) {
  const values = {};
  const seen = {};
  const listeners = [];

  function notify(key) {
    for (const fn of listeners) {
      try {
        fn(key);
      } catch (e) {
        log.error({ 'Error': e, 'Message': 'A settings listener failed', 'Associated_Function': 'notify()' });
      }
    }
  }

  //Registers the change listeners of the keys; an unknown path never stops the start. quiet: a path that may not exist is
  //only logged at debug level
  function watch(keys, { quiet = false } = {}) {
    for (const key of keys) {
      try {
        configNode(PATHS[key]).on((value) => {
          seen[key] = true;
          values[key] = value === undefined || value === null ? undefined : String(value);
          notify(key);
        });
      } catch (e) {
        log[quiet ? 'debug' : 'warn']({ 'Error': e, 'Message': `Cannot watch Configuration ${PATHS[key]}`, 'Associated_Function': 'watch()' });
      }
    }
  }

  //Resolves the value as text, undefined when it cannot be read
  async function read(key) {
    const value = await attempt('read()', `Reading "${PATHS[key]}"`, () => withTimeout(configNode(PATHS[key]).get(), COMMAND_TIMEOUT_MS, `Config ${PATHS[key]}`));
    return value === undefined || value === null ? undefined : String(value);
  }

  //Reads a value that may not exist on this device without a warning. Resolves { value } (as text), or { missing: true } when
  //the device says the path does not exist, or {} when it cannot be read. An event that came meanwhile is newer and wins
  async function probe(key) {
    let value;
    try {
      const raw = await withTimeout(configNode(PATHS[key]).get(), COMMAND_TIMEOUT_MS, `Config ${PATHS[key]}`);
      value = raw === undefined || raw === null ? undefined : String(raw);
    } catch (e) {
      log.debug({ 'Error': e, 'Message': `Reading "${PATHS[key]}" failed`, 'Associated_Function': 'probe()' });
      return isMissing(e) ? { missing: true } : {};
    }
    if (value !== undefined && !seen[key]) {
      values[key] = value;
    }
    return { value: seen[key] ? values[key] : value };
  }

  //The first read; an event that came meanwhile is newer and wins
  async function load(keys) {
    await Promise.all(keys.map(async (key) => {
      const value = await read(key);
      if (!seen[key] && value !== undefined) {
        values[key] = value;
      }
    }));
  }

  //Reads one value again (after a command failed or was refused); resolves the value, undefined when it cannot be read
  async function refresh(key) {
    const value = await read(key);
    if (value !== undefined) {
      values[key] = value;
    }
    return values[key];
  }

  //Resolves true when the device took the value
  function write(key, value) {
    return attempt('write()', `Setting "${PATHS[key]}" to "${value}"`, async () => {
      await withTimeout(configNode(PATHS[key]).set(value), COMMAND_TIMEOUT_MS, `Config set ${PATHS[key]}`);
      return true;
    }).then(Boolean);
  }

  return { values, watch, load, probe, read, refresh, write, onChange: (fn) => { listeners.push(fn); } };
}

const speakerTrackDiagnostics = (start) => runCommand(
  start ? 'Cameras SpeakerTrack Diagnostics Start' : 'Cameras SpeakerTrack Diagnostics Stop',
  () => (start ? xapi.Command.Cameras.SpeakerTrack.Diagnostics.Start() : xapi.Command.Cameras.SpeakerTrack.Diagnostics.Stop())
);

//ASSUMED arguments of Cameras Background ForegroundParameters Set: X, Y, Scale and Opacity, whole numbers
const setForeground = (fg) => runCommand('Cameras Background ForegroundParameters Set', () => xapi.Command.Cameras.Background.ForegroundParameters.Set({
  X: fg.x, Y: fg.y, Scale: fg.scale, Opacity: fg.opacity
}));

//type: the value of the Type argument that xapi.doc() offered, undefined: no arguments
const clearWebData = (type) => runCommand('WebEngine DeleteStorage', () => (
  type === undefined ? xapi.Command.WebEngine.DeleteStorage() : xapi.Command.WebEngine.DeleteStorage({ Type: type })));

//The URL must not end up in the log, and an error message may contain it: only redactText(message) is logged
async function displayWebView(url, title, log) {
  try {
    await withTimeout(xapi.Command.UserInterface.WebView.Display({ Url: url, Title: title }), COMMAND_TIMEOUT_MS, 'UserInterface WebView Display');
    return true;
  } catch (e) {
    log.warn({ 'Message': `UserInterface WebView Display failed: ${redactText(String(e && e.message !== undefined ? e.message : e))}`, 'Associated_Function': 'displayWebView()' });
    return false;
  }
}

//ASSUMED shape of xapi.doc() of a command: { Parameters: { Name: { ValueSpace } } } (or the parameters at the top level), the
//ValueSpace like the one of a configuration: { type: 'Integer', Min, Max } or { type: 'Literal', Value: [...] }
async function commandDoc(path) {
  if (typeof xapi.doc !== 'function') {
    return undefined;
  }
  try {
    return await withTimeout(Promise.resolve().then(() => xapi.doc(`Command ${path}`)), DOC_TIMEOUT_MS, `doc Command ${path}`);
  } catch {
    return undefined;
  }
}

function parameterSpace(doc, name) {
  const params = doc && (doc.Parameters || doc.Params || doc);
  const node = params && params[name];
  return node && node.ValueSpace;
}

//Per field of Cameras Background ForegroundParameters Set: the range of the documentation, else 0..100 (Scale: 1..100)
async function foregroundRanges() {
  const doc = await commandDoc(COMMANDS.foreground);
  const ranges = {};
  for (const [field, name] of [['scale', 'Scale'], ['x', 'X'], ['y', 'Y'], ['opacity', 'Opacity']]) {
    const space = parameterSpace(doc, name);
    const min = space && space.type === 'Integer' ? Number(space.Min) : NaN;
    const max = space && space.type === 'Integer' ? Number(space.Max) : NaN;
    ranges[field] = max > min ? { min, max } : { min: field === 'scale' ? FG_SCALE_MIN : FG_MIN, max: FG_MAX };
  }
  return ranges;
}

//The Type of WebEngine DeleteStorage: the value that contains 'All', else the first; undefined when there is no Type with values
async function deleteStorageType() {
  const space = parameterSpace(await commandDoc(COMMANDS.clearWebData), 'Type');
  if (!space || space.type !== 'Literal') {
    return undefined;
  }
  const values = [].concat(space.Value).map(String);
  return values.find((value) => value.includes('All')) || values[0];
}

//What the device supports. A row exists only when its xAPI exists; ranges come from the value space.
//known: the record of an earlier start. An inconclusive probe keeps the earlier answer, so a row does not come and go (and the
//panel is not saved again). Resolves { support, record }: record is what to keep for the next start
async function detectSupport(caps, known = {}) {
  const record = { ...known };
  const present = async (key, ask) => {
    const { value, definitive } = await ask();
    if (definitive) {
      record[key] = value;
      return value;
    }
    return known[key] === true;
  };
  const [ultrasound, hideAll, halfwake, usbc, shareAudio, keepWebData, debugging, stStart, stStop, foreground, clearWebData] = await Promise.all([
    present('ultrasound', () => caps.probeConfig(PATHS.ultrasound)),
    present('hideAll', () => caps.probeConfig(PATHS.hideAll)),
    present('halfwake', () => caps.probeConfig(PATHS.halfwake)),
    present('usbc', () => caps.probeConfig(PATHS.usbc)),
    present('shareAudio', () => caps.probeConfig(PATHS.shareAudio)),
    present('keepWebData', () => caps.probeConfig(PATHS.keepWebData)),
    present('debugging', () => caps.probeConfig(PATHS.debugging)),
    present('stStart', () => caps.probeCommand(COMMANDS.stStart, { fallback: false })),
    present('stStop', () => caps.probeCommand(COMMANDS.stStop, { fallback: false })),
    present('foreground', () => caps.probeCommand(COMMANDS.foreground, { fallback: false })),
    present('clearWebData', () => caps.probeCommand(COMMANDS.clearWebData, { fallback: false }))
  ]);
  const integer = async (path) => {
    const space = await caps.valueSpace(path);
    return space && space.type === 'Integer' ? { min: space.min, max: space.max } : undefined;
  };
  const literal = async (path) => {
    const space = await caps.valueSpace(path);
    return space && space.type === 'Literal' ? space.values : undefined;
  };
  //The setting exists and its value space has every value that the panel sets; a value space that is not known does not change
  //the earlier answer (true at the first start)
  const checked = async (key, exists, path, required) => {
    if (!exists) {
      return false;
    }
    const values = await literal(path);
    const valuesKey = `${key}Values`;
    if (!values) {
      return known[valuesKey] === undefined || Boolean(known[valuesKey]);
    }
    const ok = required.every((value) => values.includes(value));
    record[valuesKey] = ok;
    return ok;
  };
  const ultrasoundRange = ultrasound ? await integer(PATHS.ultrasound) : undefined;
  let usbcRange = usbc ? await integer(PATHS.usbc) : undefined;
  if (usbcRange) {
    record.usbcRange = usbcRange;
  } else if (usbc && known.usbcRange) {
    usbcRange = known.usbcRange;
  }
  const halfwakeOk = await checked('halfwake', halfwake, PATHS.halfwake, ['Auto', 'Manual']);
  const shareAudioOk = await checked('shareAudio', shareAudio, PATHS.shareAudio, ['On', 'Off']);
  const keepWebDataOk = await checked('keepWebData', keepWebData, PATHS.keepWebData, ['Off', 'Daily']);
  const debuggingOk = await checked('debugging', debugging, PATHS.debugging, ['On', 'Off']);
  const hasForeground = Boolean(foreground);
  return {
    support: {
      ultrasound: ultrasound ? { range: ultrasoundRange } : undefined,
      hideAll,
      halfwake: halfwakeOk,
      //A slider needs a range
      usbc: usbc && usbcRange ? usbcRange : undefined,
      shareAudio: shareAudioOk,
      keepWebData: keepWebDataOk,
      debugging: debuggingOk,
      speakerTrack: stStart && stStop,
      foreground,
      fgRanges: hasForeground ? await foregroundRanges() : undefined,
      clearWebData,
      clearWebDataType: clearWebData ? await deleteStorageType() : undefined
    },
    record
  };
}

//Remote debugging of the web engine: always switched off again after config.remoteDebuggingMinutes. The end is kept in the
//storage, so a restart of the macros still switches it off on time

const MINUTE_MS = 60000;

function createDebugging({ settings, storage, log }) {
  //The end of the debugging in ms since 1970; 0 when there is none
  let until = 0;
  let timer;
  let readTimer;
  let started = false;
  //The state is known (read or reported); a retry of the first read is then not needed
  let decided = false;
  let retried = false;

  async function storeUntil(value) {
    try {
      await storage.write(KEY_DEBUGGING_UNTIL, value);
      return true;
    } catch (e) {
      log.error({ 'Error': e, 'Message': 'The end of remote debugging cannot be stored', 'Associated_Function': 'storeUntil()' });
      return false;
    }
  }

  function clearTimer() {
    clearTimeout(timer);
    timer = undefined;
  }

  function schedule() {
    clearTimer();
    timer = setTimeout(() => {
      timer = undefined;
      disable().catch((e) => log.error({ 'Error': e, 'Message': 'Switching remote debugging off failed', 'Associated_Function': 'schedule()' }));
    }, Math.max(0, until - Date.now()));
  }

  //Switches it off. A device that refuses is asked again every minute while it is still on
  async function disable() {
    if (!await settings.write('debugging', 'Off')) {
      log.error({ 'Message': `Remote debugging could not be switched off, trying again in ${REMOTE_DEBUGGING_RETRY_MS / 1000} s`, 'Associated_Function': 'disable()' });
      clearTimer();
      timer = setTimeout(() => {
        timer = undefined;
        disable().catch((e) => log.error({ 'Error': e, 'Message': 'Switching remote debugging off failed', 'Associated_Function': 'disable()' }));
      }, REMOTE_DEBUGGING_RETRY_MS);
      return false;
    }
    settings.values.debugging = 'Off';
    log.warn({ 'Message': 'Remote debugging was switched off', 'Associated_Function': 'disable()' });
    await ended();
    return true;
  }

  //It is off: no end, no timer
  async function ended() {
    clearTimer();
    if (until !== 0) {
      until = 0;
      await storeUntil(0);
    }
  }

  //It is on without us having set it (web interface, or left on across a restart): it gets an end as well.
  //An end that is already stored is kept, never extended
  async function adopt() {
    if (until === 0) {
      until = Date.now() + config.remoteDebuggingMinutes * MINUTE_MS;
      await storeUntil(until);
      log.warn({ 'Message': `Remote debugging is on (set elsewhere), it is switched off at ${new Date(until).toISOString()}`, 'Associated_Function': 'adopt()' });
    }
    if (until <= Date.now()) {
      await disable();
    } else if (timer === undefined) {
      schedule();
    }
  }

  function onChange(key) {
    if (key !== 'debugging' || !started) {
      return;
    }
    decided = true;
    //A value that is neither On nor Off says nothing about the device
    const value = settings.values.debugging;
    const task = value === 'On' ? adopt() : value === 'Off' ? ended() : undefined;
    if (task) {
      task.catch((e) => log.error({ 'Error': e, 'Message': 'Following remote debugging failed', 'Associated_Function': 'onChange()' }));
    }
  }

  //Reads the state and acts on it. Not readable: with a stored end it is switched off blind (and asked again every minute until
  //that works); without one the read is repeated once after a minute, and then it is switched off blind as well
  async function check() {
    const { value, missing } = await settings.probe('debugging');
    if (decided && value === undefined) {
      return;
    }
    decided = true;
    if (value === 'On') {
      await adopt();
    } else if (value === 'Off') {
      await ended();
    } else if (missing) {
      //This device has no such setting, so nothing can be on
      log.debug({ 'Message': 'The device has no WebEngine RemoteDebugging setting', 'Associated_Function': 'check()' });
    } else if (until > 0) {
      log.warn({ 'Message': 'The state of remote debugging cannot be read, it is switched off', 'Associated_Function': 'check()' });
      await disable();
    } else if (!retried) {
      retried = true;
      decided = false;
      log.warn({ 'Message': `The state of remote debugging cannot be read, trying again in ${REMOTE_DEBUGGING_RETRY_MS / 1000} s`, 'Associated_Function': 'check()' });
      clearTimeout(readTimer);
      readTimer = setTimeout(() => {
        readTimer = undefined;
        check().catch((e) => log.error({ 'Error': e, 'Message': 'Reading remote debugging failed', 'Associated_Function': 'check()' }));
      }, REMOTE_DEBUGGING_RETRY_MS);
    } else {
      //Off is the safe side: an admin who wants it switches it on again (and gets the time limit)
      log.warn({ 'Message': 'The state of remote debugging still cannot be read, it is switched off', 'Associated_Function': 'check()' });
      await disable();
    }
  }

  //After the listeners are registered. It does not depend on the panel, the PIN or the capability probe: whatever is on is
  //switched off after config.remoteDebuggingMinutes
  async function start() {
    settings.onChange(onChange);
    try {
      const stored = Number(await storage.read(KEY_DEBUGGING_UNTIL));
      //A stored end further away than the configured time (the clock was off) is shortened, one that is near is kept
      until = stored > 0 ? Math.min(stored, Date.now() + config.remoteDebuggingMinutes * MINUTE_MS) : 0;
    } catch (e) {
      if (!e || e.code !== 'NOT_FOUND') {
        log.error({ 'Error': e, 'Message': 'The end of remote debugging cannot be read', 'Associated_Function': 'start()' });
      }
    }
    started = true;
    await check();
  }

  //Switches it on (the caller has the PIN) and resolves true when it is on. The end is stored before it is switched on
  async function enable() {
    const end = Date.now() + config.remoteDebuggingMinutes * MINUTE_MS;
    if (!await storeUntil(end)) {
      return false;
    }
    until = end;
    schedule();
    if (!await settings.write('debugging', 'On')) {
      //Only a device that is known to be off has no end any more; else the end stays and switches it off
      if ((await settings.probe('debugging')).value === 'Off') {
        await ended();
      }
      return false;
    }
    settings.values.debugging = 'On';
    log.warn({ 'Message': `Remote debugging was switched on, it is switched off at ${new Date(until).toISOString()}`, 'Associated_Function': 'enable()' });
    return true;
  }

  return { start, enable, disable };
}

//"Hide all UI" during calls (config.showUiDuringCalls): switched off when a call starts and switched on again when the calls
//end, but only when this macro switched it off. The flag is kept in the storage, so a restart in the middle of a call still restores it

function createHideAll({ settings, storage, log }) {
  //The number of active calls; undefined until it is known
  let calls;
  //true while HideAll is off because of a call (this macro switched it off and has to switch it on again)
  let pending = false;
  //Someone else changed HideAll during this call, or it was handled: nothing more happens until the calls have ended
  let settled = false;
  let queue = Promise.resolve();

  function enqueue(task) {
    queue = queue.then(task).catch((e) => log.error({ 'Error': e, 'Message': 'Handling HideAll during a call failed', 'Associated_Function': 'enqueue()' }));
    return queue;
  }

  async function storeFlag(value) {
    try {
      await storage.write(KEY_HIDEALL, value);
    } catch (e) {
      log.error({ 'Error': e, 'Message': 'The HideAll flag cannot be stored', 'Associated_Function': 'storeFlag()' });
    }
  }

  async function run() {
    if (calls === undefined) {
      return;
    }
    if (calls > 0) {
      if (settled) {
        return;
      }
      //Already switched off by an earlier run of this macro (restart in the middle of a call)
      if (pending) {
        settled = true;
        return;
      }
      if (!config.showUiDuringCalls) {
        return;
      }
      if (await settings.refresh('hideAll') !== 'True') {
        return;
      }
      //The flag first, so a restart after the switch-off still restores it
      pending = true;
      await storeFlag(true);
      if (await settings.write('hideAll', 'False')) {
        settings.values.hideAll = 'False';
        //Only a switch-off that worked is settled: a failed one is tried again at the next change of the calls
        settled = true;
        log.info({ 'Message': 'HideAll is switched off for the call', 'Associated_Function': 'run()' });
      } else {
        pending = false;
        await storeFlag(false);
      }
      return;
    }
    //No calls
    settled = false;
    if (!pending) {
      return;
    }
    //Only when HideAll is still off: if someone switched it on in the meantime nothing is left to restore
    if (await settings.refresh('hideAll') === 'False') {
      if (await settings.write('hideAll', 'True')) {
        settings.values.hideAll = 'True';
        log.info({ 'Message': 'HideAll is switched on again after the call', 'Associated_Function': 'run()' });
      } else {
        //Stays pending: the next change of the calls tries again
        return;
      }
    }
    pending = false;
    await storeFlag(false);
  }

  //Someone (the panel, the web interface) changed HideAll while this macro had it switched off for the call
  function userChanged() {
    if (pending || calls > 0) {
      settled = true;
    }
    if (pending) {
      pending = false;
      return enqueue(() => storeFlag(false));
    }
    return Promise.resolve();
  }

  function onSetting(key) {
    //An echo of our own switch-off is 'False'; anything that makes it 'True' during the call is someone else
    if (key === 'hideAll' && settings.values.hideAll === 'True' && pending && calls > 0) {
      userChanged();
    }
  }

  //The listeners come before the first read; an event that comes meanwhile is newer
  async function start() {
    let seen = false;
    settings.onChange(onSetting);
    try {
      xapi.Status.SystemUnit.State.NumberOfActiveCalls.on((value) => {
        seen = true;
        calls = Number(value) || 0;
        enqueue(run);
      });
    } catch (e) {
      log.warn({ 'Error': e, 'Message': 'Cannot watch the number of calls', 'Associated_Function': 'start()' });
    }
    try {
      pending = (await storage.read(KEY_HIDEALL)) === true;
    } catch (e) {
      if (!e || e.code !== 'NOT_FOUND') {
        log.error({ 'Error': e, 'Message': 'The HideAll flag cannot be read', 'Associated_Function': 'start()' });
      }
    }
    try {
      const value = await withTimeout(xapi.Status.SystemUnit.State.NumberOfActiveCalls.get(), COMMAND_TIMEOUT_MS, 'Status NumberOfActiveCalls');
      if (!seen) {
        calls = Number(value) || 0;
      }
    } catch (e) {
      log.warn({ 'Error': e, 'Message': 'The number of calls cannot be read', 'Associated_Function': 'start()' });
    }
    await enqueue(run);
  }

  return { start, userChanged };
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

//Web addresses: what the user typed -> a URL to open or a search, and the history of opened pages (scheme, host and path only)

const HTTP_URL_REGEX = /^https?:\/\/[^\s/?#]+[^\s]*$/i;
//'name:' at the start of the text, but not 'host:8080'
const SCHEME_REGEX = /^[a-z][a-z0-9+.-]*:/i;
const HOST_PORT_REGEX = /^[^\s/:]+:\d+(?:[/?#]|$)/;
const PARTS_REGEX = /^(https?):\/\/([^\s/?#]*)([^\s?#]*)/i;
const hasControl = (value) => Array.from(value).some((ch) => ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127);

//An address with user:password@ is refused: the secret would be shown, opened and kept. A backslash or a % in the host part is
//refused as well (a web view may read 'good.com\.evil.com' as good.com)
const isHttpUrl = (value) => typeof value === 'string' && value.length <= MAX_URL_LENGTH && !hasControl(value) && HTTP_URL_REGEX.test(value)
  && !/[@\\%]/.test(PARTS_REGEX.exec(value)[2]);

//{ scheme, authority, host, path } of an http(s) URL; host is lowercase without the port; undefined when it is not one
function parseUrl(url) {
  if (!isHttpUrl(url)) {
    return undefined;
  }
  const [, scheme, authority, path] = PARTS_REGEX.exec(url);
  const host = (authority.startsWith('[') ? authority.slice(0, authority.indexOf(']') + 1) : authority.replace(/:\d*$/, '')).toLowerCase();
  return { scheme, authority, host, path };
}

//What the history keeps and the log shows: no userinfo, query or fragment. undefined when it is not an http(s) URL
function storableUrl(url) {
  const parts = parseUrl(url);
  return parts ? `${parts.scheme}://${parts.authority}${parts.path}` : undefined;
}

//Only scheme and host, for the log (not even the first path segment)
function logUrl(url) {
  const parts = parseUrl(url);
  return parts ? `${parts.scheme.toLowerCase()}://${parts.authority.toLowerCase()}` : '***';
}

//hosts: config.webAllowedHosts. Empty: every host. 'example.com' is that host, '.example.com' every host below it
function hostAllowed(url, hosts) {
  if (!Array.isArray(hosts) || hosts.length === 0) {
    return true;
  }
  const parts = parseUrl(url);
  //Only plain ASCII hosts are compared (no look-alike characters)
  if (!parts || !/^[a-z0-9.:[\]-]+$/i.test(parts.authority)) {
    return false;
  }
  return hosts.some((entry) => {
    const allowed = String(entry).toLowerCase();
    return allowed.startsWith('.') ? parts.host.endsWith(allowed) && parts.host.length > allowed.length : parts.host === allowed;
  });
}

//The searchUrl of the configuration: http(s), a host without user:password@, and {q} after the host
function validSearchUrl(value) {
  if (typeof value !== 'string' || !value.includes('{q}') || /[\s{}]/.test(value.replace('{q}', ''))) {
    return false;
  }
  const match = /^https?:\/\/([^\s/?#]+)([/?#]\S*)$/i.exec(value);
  //The host part ends at the first '/', '?' or '#', so a {q} in it is no match: the rest must contain it
  return Boolean(match) && !match[1].includes('@') && !/[{}]/.test(match[1]) && match[2].includes('{q}') && isHttpUrl(value.replace('{q}', 'x'));
}

//{ url } for an address, { url, search: true } for a search, { error: 'empty' | 'scheme' | 'invalid' } when nothing may be opened.
//An address contains a '.' (or is host:port) and no spaces; 'https://' is added when it has no scheme; only http and https are opened.
//Everything else is a search: searchUrl with {q} replaced by the encoded text
function resolveWebInput(input, searchUrl) {
  const text = String(input === undefined || input === null ? '' : input).trim();
  if (text === '' || hasControl(text)) {
    return { error: text === '' ? 'empty' : 'invalid' };
  }
  const hasScheme = SCHEME_REGEX.test(text) && !HOST_PORT_REGEX.test(text);
  if (hasScheme) {
    if (!/^https?:/i.test(text)) {
      return { error: 'scheme' };
    }
    return isHttpUrl(text) ? { url: text } : { error: 'invalid' };
  }
  if ((text.includes('.') || HOST_PORT_REGEX.test(text)) && !/\s/.test(text)) {
    const url = `https://${text}`;
    return isHttpUrl(url) ? { url } : { error: 'invalid' };
  }
  //A replacer function, so '$' in the text is never read as a pattern
  const url = searchUrl.replace('{q}', () => encodeURIComponent(text));
  return isHttpUrl(url) ? { url, search: true } : { error: 'invalid' };
}

//The text of a menu entry: long addresses are shortened
function shorten(url, max = 60) {
  return url.length <= max ? url : `${url.slice(0, max - 3)}...`;
}

//Newest first, no duplicates, at most HISTORY_MAX
function addToHistory(list, url) {
  return [url, ...list.filter((entry) => entry !== url)].slice(0, HISTORY_MAX);
}

//The stored history; only valid http(s) addresses count (the storage is a macro that can be edited), without query and fragment
async function readHistory(storage, log) {
  try {
    const stored = await storage.read(KEY_HISTORY);
    return Array.isArray(stored) ? stored.map(storableUrl).filter(Boolean).slice(0, HISTORY_MAX) : [];
  } catch (e) {
    if (!e || e.code !== 'NOT_FOUND') {
      log.error({ 'Error': e, 'Message': 'The web history cannot be read', 'Associated_Function': 'readHistory()' });
    }
    return [];
  }
}

//Resolves the new history; the old one when it could not be stored. Only scheme, host and path are kept
async function rememberUrl(storage, log, url) {
  const list = await readHistory(storage, log);
  const stored = storableUrl(url);
  if (!stored) {
    return list;
  }
  const next = addToHistory(list, stored);
  try {
    await storage.write(KEY_HISTORY, next);
    return next;
  } catch (e) {
    log.error({ 'Error': e, 'Message': 'The web history cannot be stored', 'Associated_Function': 'rememberUrl()' });
    return list;
  }
}

//Empties the history; resolves true when it is empty afterwards
async function clearHistory(storage, log) {
  try {
    await storage.write(KEY_HISTORY, []);
    return true;
  } catch (e) {
    log.error({ 'Error': e, 'Message': 'The web history cannot be cleared', 'Associated_Function': 'clearHistory()' });
    return false;
  }
}

//The panel: XML, the sync of every widget with the device, and the handlers. EVERY handler asks the PIN gate first; a refused
//request applies nothing and shows the value of the device again

const PRESET_KEYS = Object.keys(FG_PRESETS);
const FG_FIELDS = [['scale', W.fgScale], ['x', W.fgX], ['y', W.fgY], ['opacity', W.fgOpacity]];

function createUi({ kit, widgets, gate, storage, i18n, log, settings, support, debugging, hideAll }) {
  const t = i18n.t;
  //Widgets are only written after the panel exists on the device
  let ready = false;
  //The pages of this macro that are open; the panel is not saved meanwhile (saving can close it). lockTimer: a page was closed
  //and the panel locks unless another page of it opens (switching pages closes one and opens the next, in either order)
  const openPages = new Set();
  let lockTimer;
  let panelDirty = false;
  let installing = Promise.resolve();
  let installRetry;
  //Immersive share has no status: what was last sent (fg) and what the device accepted last (fgApplied). The ranges are those of
  //the documentation of the command, else 0..100 (Scale: 1..100)
  const fgRanges = support.fgRanges || { scale: { min: FG_SCALE_MIN, max: FG_MAX }, x: { min: FG_MIN, max: FG_MAX }, y: { min: FG_MIN, max: FG_MAX }, opacity: { min: FG_MIN, max: FG_MAX } };
  const clampFg = (values) => {
    const next = { ...values };
    for (const [field] of FG_FIELDS) {
      next[field] = Math.min(fgRanges[field].max, Math.max(fgRanges[field].min, Number(next[field])));
    }
    return next;
  };
  let fg = clampFg(FG_DEFAULT);
  let fgApplied = { ...fg };
  let presetShown;
  //Sends that run / slider changes that wait for the PIN / a stored drag that waits for the last send
  let fgInFlight = 0;
  let fgWaiting = 0;
  let fgStoreWanted = false;
  //The question for a web address is open / the list of the recent pages that the open question shows.
  //*Stale: the question was open and ran out (or the panel locked), so a late answer gets an alert
  let urlOpen = false;
  let urlStale = false;
  let urlTimer;
  let recentList;
  let recentStale = false;
  let recentTimer;
  //Per slider: the answer of the PIN gate for the drag that is going on
  const verdicts = new Map();
  const resyncTimers = new Map();

  const alertText = (text) => showAlert(t('alertTitle'), text, ALERT_SECONDS);

  //*****[XML]****************************/
  function buildXml() {
    const toggleRow = (name, id) => kit.row({ name: t(name), widgets: [kit.toggle({ id })] });
    const pages = [];
    const general = [
      support.ultrasound && toggleRow('rowUltrasound', W.ultrasound),
      support.hideAll && toggleRow('rowHideAll', W.hideAll),
      support.halfwake && toggleRow('rowHalfwake', W.halfwake),
      support.speakerTrack && kit.row({
        name: t('rowSpeakerTrack'),
        widgets: [kit.button({ id: W.stStart, text: t('buttonStart'), size: 2 }), kit.button({ id: W.stStop, text: t('buttonStop'), size: 2 })]
      })
    ].filter(Boolean);
    const audio = [
      support.usbc && kit.row({ name: t('rowUsbc'), widgets: [kit.slider({ id: W.usbc, size: 3 }), kit.text({ id: W.usbcText, text: '--', size: 1, align: 'center' })] }),
      support.shareAudio && toggleRow('rowShareAudio', W.shareAudio)
    ].filter(Boolean);
    const immersive = support.foreground ? [
      kit.row({
        name: t('rowPreset'),
        widgets: [kit.groupButton({
          id: W.fgPreset,
          options: [{ key: 'center', name: t('presetCenter') }, { key: 'bottomLeft', name: t('presetBottomLeft') }, { key: 'bottomRight', name: t('presetBottomRight') }]
        })]
      }),
      kit.row({ name: t('rowScale'), widgets: [kit.slider({ id: W.fgScale })] }),
      kit.row({ name: t('rowX'), widgets: [kit.slider({ id: W.fgX })] }),
      kit.row({ name: t('rowY'), widgets: [kit.slider({ id: W.fgY })] }),
      kit.row({ name: t('rowOpacity'), widgets: [kit.slider({ id: W.fgOpacity })] })
    ] : [];
    const web = [
      kit.row({ name: t('rowWeb'), widgets: [kit.button({ id: W.webOpen, text: t('buttonOpen'), size: 2 }), kit.button({ id: W.webRecent, text: t('buttonRecent'), size: 2 })] }),
      support.keepWebData && toggleRow('rowKeepWebData', W.keepWebData),
      support.clearWebData && kit.row({ name: t('rowClearWebData'), widgets: [kit.button({ id: W.webClear, text: t('buttonClear'), size: 3 })] }),
      support.debugging && toggleRow('rowDebugging', W.debugging)
    ].filter(Boolean);
    for (const [id, name, rows] of [[PAGES.general, 'pageGeneral', general], [PAGES.audio, 'pageAudio', audio], [PAGES.immersive, 'pageImmersive', immersive], [PAGES.web, 'pageWeb', web]]) {
      if (rows.length > 0) {
        pages.push(kit.page({ id, name: t(name), rows }));
      }
    }
    return kit.panel({ id: PANEL_ID, name: t('panelName'), location: config.location, icon: config.icon, pages });
  }

  //*****[Sync]***************************/
  const show = (id, value) => (ready ? widgets.set(id, value) : Promise.resolve(false));

  const dB = (level) => `${Math.round(level)} dB`;

  function syncKey(key) {
    const value = settings.values[key];
    if (!ready || value === undefined) {
      return;
    }
    if (key === 'ultrasound') {
      show(W.ultrasound, onOff(Number(value) > 0));
    } else if (key === 'hideAll') {
      show(W.hideAll, onOff(value === 'True'));
    } else if (key === 'halfwake') {
      show(W.halfwake, onOff(value === 'Manual'));
    } else if (key === 'shareAudio') {
      //Off = the audio is always shared
      show(W.shareAudio, onOff(value === 'Off'));
    } else if (key === 'keepWebData') {
      show(W.keepWebData, onOff(value === 'Off'));
    } else if (key === 'debugging') {
      show(W.debugging, onOff(value === 'On'));
    } else if (key === 'usbc' && support.usbc && isFinite(Number(value))) {
      show(W.usbc, toSlider(Number(value), support.usbc.min, support.usbc.max));
      show(W.usbcText, dB(Number(value)));
    }
  }

  function syncFg() {
    if (!support.foreground) {
      return;
    }
    for (const [field, id] of FG_FIELDS) {
      show(id, toSlider(fg[field], fgRanges[field].min, fgRanges[field].max));
    }
    if (presetShown) {
      show(W.fgPreset, presetShown);
    } else if (ready) {
      widgets.unset(W.fgPreset);
    }
  }

  function syncAll() {
    for (const key of Object.keys(settings.values)) {
      syncKey(key);
    }
    syncFg();
  }

  //The device is read again and the widget shows the result
  async function resyncKey(key) {
    await settings.refresh(key);
    syncKey(key);
  }

  //A slider cannot be written to while it is dragged and for a moment after, so the resync comes later
  function resyncLater(name, task) {
    clearTimeout(resyncTimers.get(name));
    resyncTimers.set(name, setTimeout(() => {
      resyncTimers.delete(name);
      Promise.resolve(task()).catch((e) => log.error({ 'Error': e, 'Message': `Showing "${name}" again failed`, 'Associated_Function': 'resyncLater()' }));
    }, SLIDER_RESYNC_MS));
  }

  //*****[Gate]***************************/
  //The PIN decision of a slider is asked once per drag; the others are asked for the following events as well
  async function sliderAllowed(id) {
    const now = Date.now();
    let entry = verdicts.get(id);
    if (!entry || now - entry.last > DRAG_VERDICT_MS) {
      entry = { last: now, ok: undefined, promise: undefined };
      verdicts.set(id, entry);
    }
    entry.last = now;
    if (entry.ok !== undefined) {
      return entry.ok;
    }
    if (!entry.promise) {
      const own = entry;
      own.promise = gate.request().then((ok) => {
        own.ok = ok;
        return ok;
      });
    }
    return entry.promise;
  }

  //The drag is over: resolves true when the PIN was accepted for it, also when the finger left the slider while the PIN prompt
  //was still open and the PIN was entered afterwards
  async function endDrag(id) {
    const entry = verdicts.get(id);
    verdicts.delete(id);
    if (!entry) {
      return false;
    }
    return entry.ok === undefined && entry.promise ? Boolean(await entry.promise) : entry.ok === true;
  }

  //*****[Toggles and buttons]************/
  //pin(on): 'fresh' asks for the PIN even inside the unlock window, 'none' needs no PIN (only for a change that is fail-safe),
  //anything else uses the unlock window
  function onToggle(id, key, apply, pin = () => 'window') {
    widgets.on(id, async (event) => {
      if (event.Type !== 'changed') {
        return;
      }
      const on = isOn(event.Value);
      const mode = pin(on);
      if (mode !== 'none' && !await gate.request(mode === 'fresh' ? { fresh: true } : undefined)) {
        await resyncKey(key);
        return;
      }
      if (!await apply(on)) {
        await resyncKey(key);
      }
    });
  }

  function onButton(id, action, { fresh = false } = {}) {
    widgets.on(id, async (event) => {
      if (event.Type !== 'clicked') {
        return;
      }
      if (await gate.request(fresh ? { fresh: true } : undefined)) {
        await action();
      }
    });
  }

  async function writeSetting(key, value) {
    if (!await settings.write(key, value)) {
      return false;
    }
    settings.values[key] = String(value);
    return true;
  }

  //Off remembers the level (unless it is 0), On brings it back: the remembered level, else the maximum
  async function setUltrasound(on) {
    const current = Number(await settings.refresh('ultrasound'));
    if (!on) {
      if (current > 0) {
        try {
          await storage.write(KEY_ULTRASOUND, current);
        } catch (e) {
          log.error({ 'Error': e, 'Message': 'The ultrasound level cannot be remembered, it is left on', 'Associated_Function': 'setUltrasound()' });
          return false;
        }
      }
      return writeSetting('ultrasound', 0);
    }
    if (current > 0) {
      return true;
    }
    const range = support.ultrasound.range;
    const min = range ? Math.max(range.min, 1) : 1;
    const max = range ? range.max : ULTRASOUND_FALLBACK;
    let target = max;
    try {
      const stored = Number(await storage.read(KEY_ULTRASOUND));
      if (Number.isInteger(stored) && stored >= min && stored <= max) {
        target = stored;
      }
    } catch (e) {
      if (!e || e.code !== 'NOT_FOUND') {
        log.error({ 'Error': e, 'Message': 'The remembered ultrasound level cannot be read, the maximum is used', 'Associated_Function': 'setUltrasound()' });
      }
    }
    return writeSetting('ultrasound', target);
  }

  async function setHideAll(on) {
    //The warning comes first: once the UI is hidden it may not be seen any more
    if (on) {
      await showAlert(t('hideAllTitle'), t('hideAllText'), ALERT_SECONDS);
    }
    if (!await writeSetting('hideAll', on ? 'True' : 'False')) {
      //Nothing changed, so a call that ends later still restores what it switched off
      return false;
    }
    if (hideAll) {
      //The user decided now, so a call that ends later does not switch it again
      await hideAll.userChanged();
    }
    if (on) {
      log.warn({ 'Message': 'Hide all UI was switched on', 'Associated_Function': 'setHideAll()' });
    }
    return true;
  }

  async function setDebugging(on) {
    if (!on) {
      return debugging.disable();
    }
    if (!await debugging.enable()) {
      await alertText(t('debuggingFailedText'));
      return false;
    }
    await showAlert(t('debuggingTitle'), t('debuggingText', { minutes: config.remoteDebuggingMinutes }), ALERT_SECONDS);
    return true;
  }

  async function diagnostics(start) {
    if (!await speakerTrackDiagnostics(start)) {
      await alertText(t('commandFailedText', { what: t('rowSpeakerTrack') }));
    }
  }

  async function onClearWebData() {
    //The history goes with the web data
    await clearHistory(storage, log);
    //The alert comes after the result
    const ok = await clearWebData(support.clearWebDataType);
    if (!ok) {
      log.error({ 'Message': 'Deleting the web data failed', 'Associated_Function': 'onClearWebData()' });
    }
    await alertText(t(ok ? 'clearedText' : 'clearFailedText'));
  }

  //*****[Sliders]************************/
  const sendUsbc = throttle((level) => {
    settings.write('usbc', level).then((ok) => {
      if (ok) {
        settings.values.usbc = String(level);
      } else {
        resyncLater('usbc', () => resyncKey('usbc'));
      }
    });
  }, SLIDER_THROTTLE_MS);

  function onUsbc() {
    widgets.on(W.usbc, async (event) => {
      if (event.Type === 'released') {
        await endDrag(W.usbc);
        resyncLater('usbc', () => resyncKey('usbc'));
        return;
      }
      if (event.Type !== 'changed' || !/^\d+$/.test(String(event.Value))) {
        return;
      }
      if (!await sliderAllowed(W.usbc)) {
        resyncLater('usbc', () => resyncKey('usbc'));
        return;
      }
      const level = fromSlider(event.Value, support.usbc.min, support.usbc.max);
      show(W.usbcText, dB(level));
      sendUsbc(level);
    });
  }

  //Stores what the device accepted, not values that wait for the throttle
  async function storeForeground() {
    try {
      await storage.write(KEY_FOREGROUND, { ...fgApplied });
    } catch (e) {
      log.error({ 'Error': e, 'Message': 'The immersive share values cannot be stored', 'Associated_Function': 'storeForeground()' });
    }
  }

  const sameFg = (a, b) => FG_FIELDS.every(([field]) => a[field] === b[field]);

  //A drag was accepted and ended: stored once nothing waits for the PIN, nothing is on its way and the sliders are not ahead of
  //what was sent
  function storeForegroundWhenSent() {
    if (fgStoreWanted && fgWaiting === 0 && fgInFlight === 0 && sameFg(fg, fgApplied)) {
      fgStoreWanted = false;
      storeForeground();
    }
  }

  const sendForeground = throttle(() => {
    const sent = { ...fg };
    fgInFlight++;
    setForeground(sent).then((ok) => {
      fgInFlight--;
      if (ok) {
        fgApplied = sent;
      } else {
        //There is no status to ask: the sliders go back to what the device accepted last
        fg = { ...fgApplied };
        resyncLater('fg', syncFg);
      }
      storeForegroundWhenSent();
    });
  }, SLIDER_THROTTLE_MS);

  function onForegroundSlider(id, field) {
    widgets.on(id, async (event) => {
      if (event.Type === 'released') {
        if (await endDrag(id)) {
          fgStoreWanted = true;
          storeForegroundWhenSent();
        }
        resyncLater('fg', syncFg);
        return;
      }
      if (event.Type !== 'changed' || !/^\d+$/.test(String(event.Value))) {
        return;
      }
      fgWaiting++;
      let allowed;
      try {
        allowed = await sliderAllowed(id);
      } finally {
        fgWaiting--;
      }
      if (!allowed) {
        resyncLater('fg', syncFg);
        storeForegroundWhenSent();
        return;
      }
      const value = fromSlider(event.Value, fgRanges[field].min, fgRanges[field].max);
      //Only an actual change is sent: the device values are not known, so the others are not sent for a touch
      if (value !== fg[field]) {
        fg[field] = value;
        if (presetShown) {
          presetShown = undefined;
          widgets.unset(W.fgPreset);
        }
        sendForeground();
      }
      storeForegroundWhenSent();
    });
  }

  function onForegroundPreset() {
    widgets.on(W.fgPreset, async (event) => {
      if (event.Type !== 'released' || !PRESET_KEYS.includes(event.Value)) {
        return;
      }
      if (!await gate.request()) {
        syncFg();
        return;
      }
      const next = clampFg({ ...fg, ...FG_PRESETS[event.Value] });
      if (await setForeground(next)) {
        fg = next;
        fgApplied = { ...next };
        presetShown = event.Value;
        await storeForeground();
      } else {
        fg = { ...fgApplied };
      }
      syncFg();
    });
  }

  //*****[Web]****************************/
  async function openUrl(url) {
    //Only scheme and host are logged
    log.info({ 'Message': `Opening ${logUrl(url)}`, 'Associated_Function': 'openUrl()' });
    return displayWebView(url, t('webViewTitle'), log);
  }

  //Opens the page; only an address that was typed (not a search) is remembered, and only its scheme, host and path
  async function showPage(url, remember) {
    if (await openUrl(url)) {
      if (remember) {
        await rememberUrl(storage, log, url);
      }
    } else {
      await alertText(t('openFailedText'));
    }
  }

  async function refuseHost(url) {
    log.warn({ 'Message': `A web address was refused (host not allowed): ${logUrl(url)}`, 'Associated_Function': 'refuseHost()' });
    await showAlert(t('invalidTitle'), t('hostRefusedText'), ALERT_SECONDS);
  }

  async function onWebInput(text) {
    const result = resolveWebInput(text, config.searchUrl);
    if (result.error === 'empty') {
      return;
    }
    if (result.error) {
      log.warn({ 'Message': `A web address was refused (${result.error})`, 'Associated_Function': 'onWebInput()' });
      await showAlert(t('invalidTitle'), t('invalidText'), ALERT_SECONDS);
      return;
    }
    if (!hostAllowed(result.url, config.webAllowedHosts)) {
      await refuseHost(result.url);
      return;
    }
    await showPage(result.url, result.search !== true);
  }

  function closeQuestions() {
    urlStale = urlStale || urlOpen;
    urlOpen = false;
    clearTimeout(urlTimer);
    recentStale = recentStale || recentList !== undefined;
    recentList = undefined;
    clearTimeout(recentTimer);
  }

  //ASSUMED: TextInput Display takes Duration (seconds) like Alert Display and Prompt Display, so the dialog goes away when the
  //macro stops listening for the answer. Without it the dialog stays and a late answer gets the alert "The input expired"
  async function askUrl() {
    const shown = await runCommand('TextInput Display', () => xapi.Command.UserInterface.Message.TextInput.Display({
      Title: t('urlTitle'),
      Text: t('urlText'),
      Placeholder: t('urlPlaceholder'),
      SubmitText: t('urlSubmit'),
      FeedbackId: URL_FEEDBACK_ID,
      InputType: 'SingleLine',
      KeyboardState: 'Open',
      Duration: PROMPT_SECONDS
    }));
    if (shown) {
      urlOpen = true;
      urlStale = false;
      clearTimeout(urlTimer);
      urlTimer = setTimeout(() => {
        urlOpen = false;
        urlStale = true;
      }, PROMPT_SECONDS * 1000);
    }
  }

  async function askRecent() {
    const list = await readHistory(storage, log);
    if (list.length === 0) {
      await alertText(t('recentEmptyText'));
      return;
    }
    const args = {
      Title: t('recentTitle'),
      Text: t('recentText'),
      FeedbackId: RECENT_FEEDBACK_ID,
      Duration: PROMPT_SECONDS
    };
    list.forEach((url, i) => { args[`Option.${i + 1}`] = shorten(url); });
    if (await runCommand('Prompt Display', () => xapi.Command.UserInterface.Message.Prompt.Display(args))) {
      recentList = list;
      recentStale = false;
      clearTimeout(recentTimer);
      recentTimer = setTimeout(() => {
        recentList = undefined;
        recentStale = true;
      }, (PROMPT_SECONDS + 10) * 1000);
    }
  }

  //Only the answer to a question that this macro asked counts, and the gate is asked again before the page opens: free inside the
  //unlock window, a PIN prompt after it
  async function onTextInputResponse(event) {
    if (!event || event.FeedbackId !== URL_FEEDBACK_ID) {
      return;
    }
    if (!urlOpen) {
      if (urlStale) {
        urlStale = false;
        await alertText(t('inputExpiredText'));
      }
      return;
    }
    urlOpen = false;
    clearTimeout(urlTimer);
    if (await gate.request()) {
      await onWebInput(event.Text);
    }
  }

  function onTextInputClear(event) {
    if (event && event.FeedbackId === URL_FEEDBACK_ID) {
      urlOpen = false;
      urlStale = false;
    }
  }

  async function onPromptResponse(event) {
    if (!event || event.FeedbackId !== RECENT_FEEDBACK_ID) {
      return;
    }
    if (!recentList) {
      if (recentStale) {
        recentStale = false;
        await alertText(t('inputExpiredText'));
      }
      return;
    }
    const url = recentList[Number(event.OptionId) - 1];
    recentList = undefined;
    clearTimeout(recentTimer);
    if (!isHttpUrl(url) || !await gate.request()) {
      return;
    }
    if (!hostAllowed(url, config.webAllowedHosts)) {
      await refuseHost(url);
      return;
    }
    await showPage(url, true);
  }

  //*****[Lock and events]****************/
  function lock(reason) {
    gate.lock();
    closeQuestions();
    log.debug({ 'Message': `The panel is locked (${reason})`, 'Associated_Function': 'lock()' });
  }

  const OWN_PAGES = Object.keys(PAGES).map((key) => PAGES[key]);

  //A page of the panel was closed. With no other page of it open the panel locks after TAB_SWITCH_MS, unless a page of it opens
  //first (the events of a switch come in either order: closed then opened, or opened then closed)
  function pagesClosed() {
    if (openPages.size > 0) {
      return;
    }
    clearTimeout(lockTimer);
    lockTimer = setTimeout(() => {
      lockTimer = undefined;
      if (openPages.size === 0) {
        lock('page closed');
        flushDirty();
      }
    }, TAB_SWITCH_MS);
  }

  //A page of the panel is open, or was closed a moment ago (the user may be switching pages)
  const ownPageOpen = () => openPages.size > 0 || lockTimer !== undefined;

  //The listeners and the widget handlers; all before the first read of the device
  function registerHandlers() {
    if (support.ultrasound) {
      onToggle(W.ultrasound, 'ultrasound', setUltrasound);
    }
    if (support.hideAll) {
      //Hiding everything can lock the user out of the panel: the PIN is asked again even inside the unlock window
      onToggle(W.hideAll, 'hideAll', setHideAll, (on) => (on ? 'fresh' : 'window'));
    }
    if (support.halfwake) {
      onToggle(W.halfwake, 'halfwake', (on) => writeSetting('halfwake', on ? 'Manual' : 'Auto'));
    }
    if (support.speakerTrack) {
      onButton(W.stStart, () => diagnostics(true));
      onButton(W.stStop, () => diagnostics(false));
    }
    if (support.usbc) {
      onUsbc();
    }
    if (support.shareAudio) {
      //Off = the audio is always shared
      onToggle(W.shareAudio, 'shareAudio', (on) => writeSetting('shareAudio', on ? 'Off' : 'On'));
    }
    if (support.foreground) {
      onForegroundPreset();
      for (const [field, id] of FG_FIELDS) {
        onForegroundSlider(id, field);
      }
    }
    onButton(W.webOpen, askUrl);
    onButton(W.webRecent, askRecent);
    if (support.keepWebData) {
      onToggle(W.keepWebData, 'keepWebData', (on) => writeSetting('keepWebData', on ? 'Off' : 'Daily'));
    }
    if (support.clearWebData) {
      onButton(W.webClear, onClearWebData, { fresh: true });
    }
    if (support.debugging) {
      //Switching it on needs a fresh PIN; switching it off is fail-safe and needs none
      onToggle(W.debugging, 'debugging', setDebugging, (on) => (on ? 'fresh' : 'none'));
    }
    settings.onChange(syncKey);
    listen(xapi.Event, ['UserInterface', 'Message', 'TextInput', 'Response'], guarded(log, 'TextInput Response', onTextInputResponse), log);
    listen(xapi.Event, ['UserInterface', 'Message', 'TextInput', 'Clear'], guarded(log, 'TextInput Clear', onTextInputClear), log);
    listen(xapi.Event, ['UserInterface', 'Message', 'Prompt', 'Response'], guarded(log, 'Prompt Response', onPromptResponse), log);
    listen(xapi.Event, ['UserInterface', 'Extensions', 'Event', 'PageOpened'], guarded(log, 'PageOpened', (event) => {
      if (event && OWN_PAGES.includes(event.PageId)) {
        //Another page of the panel opened: the user is switching pages, the panel stays unlocked
        openPages.add(event.PageId);
        clearTimeout(lockTimer);
        lockTimer = undefined;
      } else if (openPages.size > 0) {
        //A page of another macro opened, so ours is gone even if its PageClosed got lost
        openPages.clear();
        pagesClosed();
      }
    }), log);
    listen(xapi.Event, ['UserInterface', 'Extensions', 'Event', 'PageClosed'], guarded(log, 'PageClosed', (event) => {
      if (event && OWN_PAGES.includes(event.PageId)) {
        openPages.delete(event.PageId);
        pagesClosed();
      }
    }), log);
    listen(xapi.Status, ['Standby', 'State'], guarded(log, 'Standby State', (value) => {
      if (value !== 'Off') {
        lock('standby');
      }
    }), log);
  }

  //The values of immersive share are not on the device: the last ones are in the storage
  async function loadForeground() {
    try {
      const stored = await storage.read(KEY_FOREGROUND);
      const next = clampFg(FG_DEFAULT);
      for (const [field] of FG_FIELDS) {
        const value = stored && Number(stored[field]);
        if (Number.isInteger(value) && value >= fgRanges[field].min && value <= fgRanges[field].max) {
          next[field] = value;
        }
      }
      fg = next;
      fgApplied = { ...next };
    } catch (e) {
      if (!e || e.code !== 'NOT_FOUND') {
        log.error({ 'Error': e, 'Message': 'The immersive share values cannot be read, the defaults are used', 'Associated_Function': 'loadForeground()' });
      }
    }
  }

  //*****[Install]************************/
  //Saves the panel when it changed (or is missing); a saved panel has lost its widget values, so everything is written again.
  //A panel that could not be saved is not shown as ready: nothing is written to its widgets and it is tried again later
  async function installNow() {
    const result = await installPanel({ id: PANEL_ID, xml: buildXml(), storage, log });
    if (!result.ok) {
      log.warn({ 'Message': `The panel could not be saved, trying again in ${INSTALL_RETRY_MS / 1000} s`, 'Associated_Function': 'installNow()' });
      clearTimeout(installRetry);
      installRetry = setTimeout(() => {
        installRetry = undefined;
        install();
      }, INSTALL_RETRY_MS);
      return;
    }
    if (result.saved) {
      widgets.reset();
    }
    ready = true;
    syncAll();
  }

  function install() {
    clearTimeout(installRetry);
    installRetry = undefined;
    if (ownPageOpen()) {
      panelDirty = true;
      return Promise.resolve();
    }
    panelDirty = false;
    installing = installing.then(installNow).catch((e) => {
      log.error({ 'Error': e, 'Message': 'Saving the panel failed', 'Associated_Function': 'install()' });
    });
    return installing;
  }

  function flushDirty() {
    if (panelDirty && !ownPageOpen()) {
      install();
    }
  }

  return { registerHandlers, loadForeground, install, lock };
}

//Entry point: the PIN-protected Settings Pro panel (ultrasound, hide all UI, halfwake, SpeakerTrack diagnostics, USB-C level,
//audio sharing, immersive share, web view and web data, remote debugging)

const log = createLogger(macroName);

//webAllowedHosts: host names, or '.suffix'. A list that is not usable blocks every address (fail-closed), never allows all
function checkAllowedHosts() {
  if (config.webAllowedHosts === undefined || (Array.isArray(config.webAllowedHosts) && config.webAllowedHosts.length === 0)) {
    config.webAllowedHosts = [];
    return;
  }
  const valid = Array.isArray(config.webAllowedHosts)
    ? config.webAllowedHosts.filter((entry) => typeof entry === 'string' && /^\.?[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/i.test(entry)).map((entry) => entry.toLowerCase())
    : [];
  if (!Array.isArray(config.webAllowedHosts) || valid.length !== config.webAllowedHosts.length) {
    log.warn({ 'Message': 'webAllowedHosts must be a list of host names like \'example.com\' or \'.example.com\'; entries that are not are ignored, and a list without a usable entry allows no address', 'Associated_Function': 'checkConfig()' });
  }
  //'.invalid' can never be a real host: with it nothing matches
  config.webAllowedHosts = valid.length > 0 ? valid : ['.invalid'];
  const searchUrl = parseUrl(config.searchUrl.replace('{q}', 'x'));
  if (searchUrl && !hostAllowed(config.searchUrl.replace('{q}', 'x'), config.webAllowedHosts)) {
    log.warn({ 'Message': `The host of searchUrl (${searchUrl.host}) is not in webAllowedHosts, so searching is refused`, 'Associated_Function': 'checkConfig()' });
  }
}

//A wrong value in the configuration falls back to the default instead of breaking the panel. Resolves false when the PIN is not usable
function checkConfig() {
  if (!LOCATIONS.includes(config.location)) {
    log.warn({ 'Message': `location "${config.location}" is not valid, 'ControlPanel' is used`, 'Associated_Function': 'checkConfig()' });
    config.location = 'ControlPanel';
  }
  if (typeof config.icon !== 'string' || !ICON_REGEX.test(config.icon)) {
    log.warn({ 'Message': `icon "${config.icon}" is not valid, 'Sliders' is used`, 'Associated_Function': 'checkConfig()' });
    config.icon = 'Sliders';
  }
  if (!Number.isInteger(config.unlockMinutes) || config.unlockMinutes < 1 || config.unlockMinutes > 60) {
    log.warn({ 'Message': 'unlockMinutes must be a whole number from 1 to 60, 5 is used', 'Associated_Function': 'checkConfig()' });
    config.unlockMinutes = 5;
  }
  if (!Number.isInteger(config.remoteDebuggingMinutes) || config.remoteDebuggingMinutes < 5 || config.remoteDebuggingMinutes > 240) {
    log.warn({ 'Message': 'remoteDebuggingMinutes must be a whole number from 5 to 240, 30 is used', 'Associated_Function': 'checkConfig()' });
    config.remoteDebuggingMinutes = 30;
  }
  if (!validSearchUrl(config.searchUrl)) {
    log.warn({ 'Message': `searchUrl must start with https:// or http://, have a host without user:password@ and contain {q} after the host, ${DEFAULT_SEARCH_URL} is used`, 'Associated_Function': 'checkConfig()' });
    config.searchUrl = DEFAULT_SEARCH_URL;
  }
  checkAllowedHosts();
  config.showUiDuringCalls = config.showUiDuringCalls === true;
  return checkPanelPin(config.pin, log);
}

//The macro parts that need a valid PIN: widgets, texts, the gate and the panel. Registers the handlers; resolves what main needs next
async function setUpPanel(storage, settings, debugging) {
  //Widget events are listened to from the start; the handlers are registered before the panel exists
  const widgets = createWidgets({ log });
  widgets.start();
  const i18n = createI18n({ texts, overrides: config.texts, language: config.language });
  await i18n.init();
  const kit = createPanelKit(PREFIX);
  //What the device supported at the last start decides when a probe is inconclusive (a row must not come and go)
  let known = {};
  try {
    known = (await storage.read(KEY_SUPPORT)) || {};
  } catch (e) {
    if (!e || e.code !== 'NOT_FOUND') {
      log.error({ 'Error': e, 'Message': 'The remembered capabilities cannot be read', 'Associated_Function': 'setUpPanel()' });
    }
  }
  const { support, record } = await detectSupport(createCapabilities(), known);
  if (JSON.stringify(record) !== JSON.stringify(known)) {
    try {
      await storage.write(KEY_SUPPORT, record);
    } catch (e) {
      log.error({ 'Error': e, 'Message': 'The capabilities cannot be remembered', 'Associated_Function': 'setUpPanel()' });
    }
  }
  if (support.clearWebData) {
    log.info({ 'Message': support.clearWebDataType === undefined ? 'WebEngine DeleteStorage is sent without arguments' : `WebEngine DeleteStorage is sent with Type "${support.clearWebDataType}"`, 'Associated_Function': 'setUpPanel()' });
  }
  const gate = createPinGate({
    feedbackId: PIN_FEEDBACK_ID, pin: config.pin, t: i18n.t, log, storage, unlockWindowMs: config.unlockMinutes * 60000
  });
  const hideAll = support.hideAll ? createHideAll({ settings, storage, log }) : undefined;
  const ui = createUi({ kit, widgets, gate, storage, i18n, log, settings, support, debugging, hideAll });
  //The listeners come before the first reads
  ui.registerHandlers();
  //Remote debugging is read by the debugging module itself
  return { i18n, ui, hideAll, support, keys: Object.keys(PATHS).filter((key) => key !== 'debugging' && Boolean(support[key])) };
}

async function init() {
  const pinOk = checkConfig();
  const storage = createStorage({ storageMacro: STORAGE_MACRO, template: STORAGE_TEMPLATE, localScript: macroName, logValues: false });
  try {
    await storage.memoryInit();
  } catch (e) {
    log.error({ 'Error': e, 'Message': `${STORAGE_MACRO} is not available, the PIN gate stays closed and the panel is saved on every start`, 'Associated_Function': 'init()' });
  }
  const settings = createSettings({ log });
  const debugging = createDebugging({ settings, storage, log });
  let panel;
  if (pinOk) {
    try {
      panel = await setUpPanel(storage, settings, debugging);
    } catch (e) {
      log.error({ 'Error': e, 'Message': 'The panel could not be set up', 'Associated_Function': 'init()' });
    }
  }
  //Remote debugging is always limited in time, with or without a PIN or a panel, and whatever failed before
  try {
    settings.watch(panel ? panel.keys : []);
    settings.watch(['debugging'], { quiet: !(panel && panel.support.debugging) });
    await settings.load(panel ? panel.keys : []);
  } catch (e) {
    log.error({ 'Error': e, 'Message': 'The settings could not be read', 'Associated_Function': 'init()' });
  }
  try {
    await debugging.start();
  } catch (e) {
    log.error({ 'Error': e, 'Message': 'Remote debugging could not be checked', 'Associated_Function': 'init()' });
  }
  if (!pinOk || !panel) {
    //A panel saved by an earlier start would stay without a macro behind it
    try {
      if ((await listPanelIds()).includes(PANEL_ID)) {
        await removePanel(PANEL_ID);
      }
    } catch (e) {
      log.error({ 'Error': e, 'Message': 'The panel could not be removed', 'Associated_Function': 'init()' });
    }
    return;
  }
  await panel.ui.loadForeground();
  if (panel.hideAll) {
    await panel.hideAll.start();
  }
  panel.i18n.onChange(() => panel.ui.install());
  await panel.ui.install();
}

init().catch((e) => log.error({ 'Error': e, 'Message': 'Settings_Pro stopped working (fail-safe), the settings of the device are unchanged', 'Associated_Function': 'init()' }));
