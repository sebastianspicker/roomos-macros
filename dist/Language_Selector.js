/********************************************************
Language_Selector 1-0-3

Adds a button to the home screen that lists the languages of the device in their own language and switches the
UI language (Config UserInterface Language) with one tap. Optional: a confirmation, closing the panel after the
selection, and a revert to a default language on standby, halfwake, at the end of a call or some minutes after
the last selection. English and German texts.

Changelog
1-0-3  A due afterMinutes revert is tried again when the language cannot be read
1-0-2  The panel is saved again when its stored hash cannot be read
1-0-1  A stored revert deadline is cleared while afterMinutes is 0, so switching it on later does not revert at once;
       a configuration block that lacks a setting no longer stops the macro (the default is used)
1-0-0  First version

Requires RoomOS 11.28+

Based on the 'Language Selector' sample from CiscoDevNet/roomdevices-macros-samples,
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
   Language_Selector_Storage
   - Language_Selector_Storage is created automatically when this script loads
   - It holds the default language and the hash of the saved panel
********************************************************/
import xapi from 'xapi';

//Configuration that is edited on the device
//[Language_Selector Configuration Start]************************/
const config = {
  // The languages offered, in this order. Values are the RoomOS enum values of "UserInterface Language"
  // (English, EnglishUK, German, French, FrenchCanadian, Spanish, SpanishLatin, Italian, Dutch, Norwegian, Swedish, Danish, Finnish, Polish,
  // Portuguese, PortugueseBrazilian, Russian, Turkish, Czech, Hungarian, Japanese, Korean, ChineseSimplified, ChineseTraditional, Arabic, Hebrew, Catalan).
  // Entries the device does not support are logged and skipped
  languages: ['German', 'English'],

  // Where the language button is shown: 'HomeScreen', 'HomeScreenAndCallControls', 'CallControls', 'ControlPanel' or 'Hidden'
  location: 'HomeScreen',

  // The RoomOS icon of the language button (for example 'Language', 'Info', 'Help')
  icon: 'Language',

  // The language that a revert goes back to. 'auto' is the language that was active when this macro first started on this device
  // (kept in Language_Selector_Storage); a RoomOS enum value such as 'German' is used as it is
  defaultLanguage: 'auto',

  // When the language goes back to defaultLanguage (only if it differs). A revert never closes a panel.
  // onStandby: the device goes into standby; onHalfwake: the device goes into halfwake; onCallEnd: the last call ended;
  // afterMinutes: 0 = off, N = N minutes after the last selection made with this button (waits until a call is over).
  // The deadline of afterMinutes is stored, so a restart of the macro runtime does not forget it
  revert: { onStandby: true, onHalfwake: false, onCallEnd: false, afterMinutes: 0 },

  // true closes the panel after a language was selected
  closeAfterSelect: true,

  // true asks "Change the language to ...?" (OK / Cancel) before a language is set
  confirm: false,

  // Language of the texts of this macro: 'auto' follows the device UI language (German -> 'de', anything else -> 'en'); 'en' or 'de' forces one
  language: 'auto',

  // Overrides of single texts (keys: panelName, confirmTitle, confirmText, ok, cancel, alertTitle, failedText), e.g.
  // texts: { en: { panelName: 'Languages' }, de: { panelName: 'Sprachen' } }
  texts: { en: {}, de: {} }
};
//[Language_Selector Configuration End]************************/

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

//Runs tasks one at a time. A task that hangs (e.g. an xAPI call that never answers) is given up after timeoutMs
//so the queue moves on; a failure is logged with logDetails added
function createTransitionQueue({ timeoutMs, logDetails = {} }) {
  let transitionQueue = Promise.resolve();

  function queueTransition(name, task) {
    transitionQueue = transitionQueue.then(() => withTimeout(Promise.resolve().then(task), timeoutMs, name)).catch((e) => {
      console.error({ 'Error': e, 'Message': `${name} failed`, ...logDetails });
    });
    return transitionQueue;
  }

  function currentTransition() {
    return transitionQueue;
  }

  return { queueTransition, currentTransition };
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
const COMMAND_TIMEOUT_MS$2 = 15000;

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
    await withTimeout(xapi.Command.UserInterface.Extensions.List(), COMMAND_TIMEOUT_MS$2, 'UserInterface Extensions List')));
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
    const list = await withTimeout(xapi.Command.UserInterface.Extensions.List(), COMMAND_TIMEOUT_MS$2, 'UserInterface Extensions List');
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
    await withTimeout(xapi.Command.UserInterface.Extensions.Panel.Save({ PanelId: id }, xml), COMMAND_TIMEOUT_MS$2, `Panel Save ${id}`);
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
    await withTimeout(xapi.Command.UserInterface.Extensions.Panel.Remove({ PanelId: id }), COMMAND_TIMEOUT_MS$2, `Panel Remove ${id}`);
    return true;
  }).then(Boolean);
}

//Widget events and values of UI extensions: dispatch by exact id, cached SetValue and a guard against slider feedback

const COMMAND_TIMEOUT_MS$1 = 5000;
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
      await withTimeout(xapi.Command.UserInterface.Extensions.Widget.SetValue({ WidgetId: id, Value: text }), COMMAND_TIMEOUT_MS$1, `Widget SetValue ${id}`);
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
      await withTimeout(xapi.Command.UserInterface.Extensions.Widget.UnsetValue({ WidgetId: id }), COMMAND_TIMEOUT_MS$1, `Widget UnsetValue ${id}`);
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

//Default texts; single texts can be overridden in config.texts
const texts = {
  en: {
    panelName: 'Language',
    confirmTitle: 'Change language',
    confirmText: 'Change the language to {language}?',
    ok: 'OK',
    cancel: 'Cancel',
    alertTitle: 'Language',
    failedText: 'The language could not be changed to {language}. This device may not support it.'
  },
  de: {
    panelName: 'Sprache',
    confirmTitle: 'Sprache ändern',
    confirmText: 'Sprache auf {language} umstellen?',
    ok: 'OK',
    cancel: 'Abbrechen',
    alertTitle: 'Sprache',
    failedText: 'Die Sprache konnte nicht auf {language} umgestellt werden. Möglicherweise unterstützt dieses Gerät sie nicht.'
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

//Constants shared by the Language_Selector modules

//The name is the key in Language_Selector_Storage, so detectMacroName only accepts plain names (else the shipped name is used)
const macroName = detectMacroName('Language_Selector');

const STORAGE_MACRO = 'Language_Selector_Storage';
const STORAGE_TEMPLATE = `var memory = {
	"./_$Info": "Storage of the Language_Selector macro, do not edit"
}`;

const PREFIX = 'prjLANG_';
const PANEL_ID = 'prjLANG_panel';
const PAGE_ID = 'prjLANG_page';
const WIDGET_LIST = 'prjLANG_list';
//The FeedbackId of a confirmation is CONFIRM_FEEDBACK + '_' + the language, so an answer belongs to exactly one question
const CONFIRM_FEEDBACK = 'prjLANG_confirm';

const DEFAULT_KEY = 'defaultLanguage';
//The deadline (epoch ms) of the afterMinutes revert, kept so a restart of the macro does not forget it
const DEADLINE_KEY = 'revertAt';
const COMMAND_TIMEOUT_MS = 15000;
//A selection, a revert or a panel install may take a few commands one after the other
const TRANSITION_TIMEOUT_MS = 60000;
const CONFIRM_SECONDS = 30;
//The prompt disappears after CONFIRM_SECONDS; an answer later than this is not accepted
const CONFIRM_GRACE_SECONDS = 5;
const INSTALL_RETRY_MS = 60000;
const REVERT_RETRY_MS = 60000;
const REVERT_MAX_ATTEMPTS = 3;
//The highlight is set again this long after it was skipped (the user is pressing the button), at most RESYNC_MAX times
const RESYNC_MS = 2000;
const RESYNC_MAX = 8;
//setTimeout cannot take much more than 24 days
const MAX_REVERT_MINUTES = 10080;
const LOCATIONS = ['HomeScreen', 'HomeScreenAndCallControls', 'CallControls', 'ControlPanel', 'Hidden'];
const ICON_REGEX = /^[A-Za-z0-9_.#-]+$/;

//The languages: native names, the list offered (checked against the device) and reading and setting the UI language

const LANGUAGE_PATH = 'UserInterface Language';

//Native display names of the RoomOS enum values of UserInterface Language; an unknown value is shown as it is
const NATIVE_NAMES = {
  Arabic: 'العربية',
  Catalan: 'Català',
  ChineseSimplified: '中文（简体）',
  ChineseTraditional: '中文（繁體）',
  Czech: 'Čeština',
  Danish: 'Dansk',
  Dutch: 'Nederlands',
  English: 'English',
  EnglishUK: 'English (UK)',
  Finnish: 'Suomi',
  French: 'Français',
  FrenchCanadian: 'Français (Canada)',
  German: 'Deutsch',
  Hebrew: 'עברית',
  Hungarian: 'Magyar',
  Italian: 'Italiano',
  Japanese: '日本語',
  Korean: '한국어',
  Norwegian: 'Norsk',
  Polish: 'Polski',
  Portuguese: 'Português',
  PortugueseBrazilian: 'Português (Brasil)',
  Russian: 'Русский',
  Spanish: 'Español',
  SpanishLatin: 'Español (Latinoamérica)',
  Swedish: 'Svenska',
  Turkish: 'Türkçe'
};

const nativeName = (value) => (hasOwn(NATIVE_NAMES, value) ? NATIVE_NAMES[value] : String(value));

//1 column for up to 4 languages, 2 for more
const columnsFor = (count) => (count > 4 ? 2 : 1);

//space: the Literal value space of the device, or undefined when it cannot be asked.
//Returns the configured entries that are strings, once each and (with a value space) supported, in the configured order
function resolveLanguages(configured, space, log) {
  const list = [];
  for (const entry of Array.isArray(configured) ? configured : []) {
    if (typeof entry !== 'string' || entry === '') {
      log.warn({ 'Message': `languages: ${JSON.stringify(entry)} is not a language name and is skipped`, 'Associated_Function': 'resolveLanguages()' });
    } else if (list.includes(entry)) {
      log.warn({ 'Message': `languages: "${entry}" is listed twice, the second entry is skipped`, 'Associated_Function': 'resolveLanguages()' });
    } else if (space && !space.values.includes(entry)) {
      log.warn({ 'Message': `languages: "${entry}" is not supported by this device and is skipped`, 'Associated_Function': 'resolveLanguages()' });
    } else {
      list.push(entry);
    }
  }
  return list;
}

//A Literal value space, else undefined
const literalSpace = (space) => (space && space.type === 'Literal' ? space : undefined);

//Resolves the language, undefined when it cannot be read
function readLanguage() {
  return attempt('readLanguage()', `Reading "${LANGUAGE_PATH}"`, () => withTimeout(configNode(LANGUAGE_PATH).get(), COMMAND_TIMEOUT_MS, LANGUAGE_PATH));
}

//Resolves true when the device accepted the language
function setLanguage(value) {
  return attempt('setLanguage()', `Setting "${LANGUAGE_PATH}" to "${value}"`, async () => {
    await withTimeout(configNode(LANGUAGE_PATH).set(value), COMMAND_TIMEOUT_MS, `Config ${LANGUAGE_PATH}`);
    return true;
  }).then(Boolean);
}

//The language panel: the list, the highlight of the current language, the selection (with an optional confirmation)

//The FeedbackId of the question for one language
const confirmFeedback = (language) => `${CONFIRM_FEEDBACK}_${language}`;

//languages: the list offered; queue: the transition queue shared with the revert (a selection, a revert and a re-install of the
//panel never overlap); onSelected(language) runs after a language was set through the panel;
//onLanguage(value) runs for every UserInterface Language event
function createSelector({ widgets, kit, storage, i18n, languages, queue, onSelected, onLanguage, log }) {
  //The language of the device. It comes only from the events and from the first read, so an older result can never overwrite a newer event
  let current;
  //true only after the panel was saved, or found on the device with the same XML
  let installed = false;
  //true while the page of this macro is the open one
  let ownPageOpen = false;
  //The panel is saved again as soon as its page is not open; saving it while it is open can close it on the device
  let panelDirty = false;
  let installTimer;
  //The language that waits for the answer of the confirmation, and the timer that forgets it
  let pending;
  let pendingTimer;
  //Every tap takes a number; a selection that is not the newest one when its turn comes is dropped
  let selectionTicket = 0;
  //What the highlight shows, and the retries of a highlight that was skipped
  let shown;
  let resyncTimer;
  let resyncTries = 0;
  //Syncs and installs run one at a time, in the order they were asked for
  let queueTail = Promise.resolve();

  function enqueue(task) {
    queueTail = queueTail.then(task).catch((e) => log.error({ 'Error': e, 'Message': 'Updating the language panel failed', 'Associated_Function': 'enqueue()' }));
    return queueTail;
  }

  function xml() {
    const name = i18n.t('panelName');
    const list = kit.groupButton({
      id: WIDGET_LIST,
      options: languages.map((key) => ({ key, name: nativeName(key) })),
      columns: columnsFor(languages.length)
    });
    return kit.panel({
      id: PANEL_ID,
      name,
      location: config.location,
      icon: config.icon,
      pages: [kit.page({ id: PAGE_ID, name, rows: [kit.row({ widgets: [list] })] })]
    });
  }

  //The current language is highlighted; a language that is not in the list leaves the list without a highlight.
  //widgets.set skips the value while the user is pressing the button, so it is tried again a little later
  async function showCurrent() {
    let done = true;
    if (current !== undefined && languages.includes(current)) {
      const wanted = current;
      if (await widgets.set(WIDGET_LIST, wanted)) {
        shown = wanted;
      } else {
        done = shown === wanted;
      }
    } else {
      shown = undefined;
      await widgets.unset(WIDGET_LIST);
    }
    clearTimeout(resyncTimer);
    resyncTimer = undefined;
    if (done) {
      resyncTries = 0;
    } else if (resyncTries < RESYNC_MAX) {
      resyncTries++;
      resyncTimer = setTimeout(() => { resyncTimer = undefined; sync(); }, RESYNC_MS);
    }
  }

  //A panel that is not installed gets no widget values
  function sync() {
    return enqueue(async () => {
      if (installed) {
        await showCurrent();
      }
    });
  }

  //Saves the panel when needed (it drops the widget values, so they are sent again); a failure is tried again later
  async function installNow() {
    const panelXml = xml();
    const { saved, ok } = await installPanel({ id: PANEL_ID, xml: panelXml, storage, log });
    if (saved) {
      widgets.reset();
      shown = undefined;
    }
    if (!ok) {
      log.warn({ 'Message': `The panel could not be installed, trying again in ${INSTALL_RETRY_MS / 1000} s`, 'Associated_Function': 'install()' });
      clearTimeout(installTimer);
      installTimer = setTimeout(() => { installTimer = undefined; install(); }, INSTALL_RETRY_MS);
      return;
    }
    clearTimeout(installTimer);
    installTimer = undefined;
    installed = true;
    await showCurrent();
  }

  //While the page of this macro is open the panel is never saved: the request waits until the page is closed or another page opens
  function install() {
    if (ownPageOpen) {
      panelDirty = true;
      return Promise.resolve();
    }
    panelDirty = false;
    return queue.queueTransition('Installing the language panel', () => enqueue(installNow));
  }

  function flushDirty() {
    if (panelDirty && !ownPageOpen) {
      install();
    }
  }

  function clearPending() {
    clearTimeout(pendingTimer);
    pendingTimer = undefined;
    pending = undefined;
  }

  function showAlert(text) {
    return attempt('showAlert()', 'Showing the alert', () => withTimeout(xapi.Command.UserInterface.Message.Alert.Display({
      Title: i18n.t('alertTitle'), Text: text, Duration: 10
    }), COMMAND_TIMEOUT_MS, 'Alert Display'));
  }

  //Closes the panel only while the page of this macro is the open one (Panel Close itself closes whatever panel is open)
  async function closeOwnPanel() {
    if (!ownPageOpen) {
      return;
    }
    ownPageOpen = false;
    await attempt('closeOwnPanel()', 'Closing the language panel', () => withTimeout(xapi.Command.UserInterface.Extensions.Panel.Close(), COMMAND_TIMEOUT_MS, 'Panel Close'));
    flushDirty();
  }

  //Runs in the transition queue; ticket is the number of the tap, a newer tap makes this one obsolete
  async function choose(language, ticket) {
    if (ticket !== selectionTicket) {
      return;
    }
    clearPending();
    if (!await setLanguage(language)) {
      await showAlert(i18n.t('failedText', { language: nativeName(language) }));
      return;
    }
    onSelected(language);
    await sync();
    if (config.closeAfterSelect) {
      await closeOwnPanel();
    }
  }

  async function ask(language) {
    clearPending();
    pending = language;
    pendingTimer = setTimeout(clearPending, (CONFIRM_SECONDS + CONFIRM_GRACE_SECONDS) * 1000);
    const shownPrompt = await attempt('ask()', 'Showing the confirmation', () => withTimeout(xapi.Command.UserInterface.Message.Prompt.Display({
      Title: i18n.t('confirmTitle'),
      Text: i18n.t('confirmText', { language: nativeName(language) }),
      FeedbackId: confirmFeedback(language),
      'Option.1': i18n.t('ok'),
      'Option.2': i18n.t('cancel'),
      Duration: CONFIRM_SECONDS
    }), COMMAND_TIMEOUT_MS, 'Prompt Display').then(() => true));
    if (!shownPrompt && pending === language) {
      clearPending();
    }
  }

  //A GroupButton sends 'pressed' and 'released' with the key as Value; only 'released' counts, so the highlight that follows is not held back
  //by the drag guard of the widgets module while the button is down
  async function onList(event) {
    if (event.Type !== 'released') {
      return;
    }
    try {
      if (!languages.includes(event.Value)) {
        log.warn({ 'Message': `The widget "${WIDGET_LIST}" sent "${event.Value}", which is not in the list. Nothing was changed`, 'Associated_Function': 'onList()' });
      } else {
        const language = event.Value;
        const ticket = ++selectionTicket;
        if (config.confirm) {
          await ask(language);
        } else {
          await queue.queueTransition('Selecting the language', () => choose(language, ticket));
        }
      }
    } finally {
      //The button shows what was tapped; the highlight goes back to the current language
      await sync();
    }
  }

  //Only the answer to the question that is open now counts; an older question, or one that timed out or was cancelled by a revert, does nothing
  function onPrompt(event) {
    if (!event || pending === undefined || event.FeedbackId !== confirmFeedback(pending)) {
      return;
    }
    const language = pending;
    clearPending();
    if (String(event.OptionId) === '1') {
      const ticket = ++selectionTicket;
      queue.queueTransition('Selecting the language', () => choose(language, ticket));
    }
  }

  //Registers a listener; an unknown path must never stop the start
  function listen(root, path, handler) {
    try {
      path.reduce((node, part) => node[part], root).on(handler);
    } catch (e) {
      log.warn({ 'Error': e, 'Message': `Cannot watch ${path.join(' ')}`, 'Associated_Function': 'listen()' });
    }
  }

  //Listeners first, then the language is read; the panel is installed by install()
  async function start() {
    widgets.on(WIDGET_LIST, onList);
    let languageSeen = false;
    listen(xapi.Config, ['UserInterface', 'Language'], (value) => {
      languageSeen = true;
      current = value;
      sync();
      if (onLanguage) {
        onLanguage(value);
      }
    });
    listen(xapi.Event, ['UserInterface', 'Extensions', 'Event', 'PageOpened'], (event) => {
      ownPageOpen = Boolean(event) && event.PageId === PAGE_ID;
      flushDirty();
    });
    listen(xapi.Event, ['UserInterface', 'Extensions', 'Event', 'PageClosed'], (event) => {
      if (event && event.PageId === PAGE_ID) {
        ownPageOpen = false;
        flushDirty();
      }
    });
    if (config.confirm) {
      listen(xapi.Event, ['UserInterface', 'Message', 'Prompt', 'Response'], onPrompt);
    }
    const initial = await readLanguage();
    if (!languageSeen) {
      current = initial;
    }
    i18n.onChange(() => install());
  }

  return { start, install, getCurrent: () => current, cancelPending: clearPending };
}

//The default language and the revert to it (standby, halfwake, end of a call, minutes after the last selection)

//The language in a stored default: the old format is the plain name, the new one is { language, capturedAt }
function storedLanguage(stored) {
  if (typeof stored === 'string' && stored !== '') {
    return stored;
  }
  return isPlainObject(stored) && typeof stored.language === 'string' && stored.language !== '' ? stored.language : undefined;
}

//Stores the language as the default, with the time it was captured; a failure is logged and never thrown
function storeDefault({ language, storage, log }) {
  return storage.write(DEFAULT_KEY, { language, capturedAt: Date.now() }).then(
    () => log.info({ 'Message': `The default language "${language}" is stored` }),
    (e) => log.error({ 'Error': e, 'Message': 'The default language could not be stored, it is used for this run', 'Associated_Function': 'storeDefault()' })
  );
}

//The language a revert goes back to: { language, capture }. language undefined switches reverting off.
//capture says that the language is not known yet and is taken from the first UserInterface Language event:
//'store' also stores it as the default, 'run' only uses it for this run (the storage could not be read, so a stored default must not be overwritten).
//An explicit config.defaultLanguage must be supported by the device (space: the Literal value space, undefined when unknown).
//'auto' is the language that was active when the macro first started on this device: it is stored once and kept after that.
//A stored default that the device does not support is replaced by the current language
async function resolveDefault({ current, space, storage, log }) {
  const supported = (language) => !space || space.values.includes(language);
  const using = (language, how) => {
    if (language !== undefined) {
      log.info({ 'Message': `The default language is "${language}" (${how})` });
    }
  };
  const wanted = config.defaultLanguage;
  if (wanted !== 'auto') {
    if (typeof wanted !== 'string' || wanted === '' || !supported(wanted)) {
      log.warn({ 'Message': `defaultLanguage "${wanted}" is not supported by this device, reverting is switched off`, 'Associated_Function': 'resolveDefault()' });
      return { language: undefined };
    }
    using(wanted, 'configured');
    return { language: wanted };
  }
  try {
    const stored = storedLanguage(await storage.read(DEFAULT_KEY));
    if (stored !== undefined && supported(stored)) {
      using(stored, 'stored');
      return { language: stored };
    }
    if (stored !== undefined) {
      log.warn({ 'Message': `The stored default language "${stored}" is not supported by this device, the current language replaces it`, 'Associated_Function': 'resolveDefault()' });
    }
  } catch (e) {
    if (!e || e.code !== 'NOT_FOUND') {
      log.error({ 'Error': e, 'Message': 'The default language cannot be read from the storage, the current language is used for this run', 'Associated_Function': 'resolveDefault()' });
      using(current, 'current language, not stored');
      return { language: current, capture: current === undefined ? 'run' : undefined };
    }
  }
  if (current === undefined) {
    log.warn({ 'Message': 'The current language is unknown, the default language is taken from the first language event', 'Associated_Function': 'resolveDefault()' });
    return { language: undefined, capture: 'store' };
  }
  await storeDefault({ language: current, storage, log });
  using(current, 'current language');
  return { language: current };
}

//getCurrent() -> Promise of the language now, setLanguage(value) -> Promise<boolean>; queue: the transition queue.
//noteSelection() starts the afterMinutes timer; its deadline is stored (key revertAt), so a restart of the macro keeps it.
//onTrigger() runs when a revert is asked for, before the language is looked at
function createRevert({ defaultLanguage, getCurrent, setLanguage, queue, storage, onTrigger, log }) {
  const state = { calls: 0, standby: undefined };
  let target = defaultLanguage;
  let timer;
  let retryTimer;
  let postponed = false;
  let deadlineStored = false;

  function clearTimer() {
    clearTimeout(timer);
    timer = undefined;
    postponed = false;
  }

  function storeDeadline(at) {
    deadlineStored = true;
    storage.write(DEADLINE_KEY, at).catch((e) => log.warn({ 'Error': e, 'Message': 'The revert deadline could not be stored', 'Associated_Function': 'storeDeadline()' }));
  }

  function forgetDeadline() {
    if (!deadlineStored) {
      return;
    }
    deadlineStored = false;
    storage.write(DEADLINE_KEY, null).catch((e) => log.warn({ 'Error': e, 'Message': 'The revert deadline could not be cleared', 'Associated_Function': 'forgetDeadline()' }));
  }

  //Runs in the transition queue. The timers are cleared only when there is something to revert.
  //byDeadline: the afterMinutes time is over, so its stored deadline is done in any case
  async function attemptRevert(reason, tryNumber, byDeadline) {
    const language = target;
    const current = language === undefined ? undefined : await getCurrent();
    //An unknown language (a failed read) is tried again like a failed set, so a due deadline is not lost
    if (language === undefined || current === language || (current === undefined && !byDeadline)) {
      if (byDeadline) {
        postponed = false;
        forgetDeadline();
      }
      return;
    }
    clearTimer();
    log.info({ 'Message': `${reason}: the language goes back to "${language}"` });
    if (current !== undefined && await setLanguage(language)) {
      forgetDeadline();
    } else if (tryNumber >= REVERT_MAX_ATTEMPTS) {
      log.error({ 'Message': `The language could not be set to "${language}" ${tryNumber} times, giving up until the next trigger`, 'Associated_Function': 'revert()' });
      forgetDeadline();
    } else {
      log.warn({ 'Message': `The language could not be set to "${language}", trying again in ${REVERT_RETRY_MS / 1000} s (${tryNumber} of ${REVERT_MAX_ATTEMPTS})`, 'Associated_Function': 'revert()' });
      retryTimer = setTimeout(() => { retryTimer = undefined; run(reason, tryNumber + 1, byDeadline); }, REVERT_RETRY_MS);
    }
  }

  //Never rejects: it is called from events and timers
  function run(reason, tryNumber, byDeadline) {
    return queue.queueTransition('Reverting the language', () => attemptRevert(reason, tryNumber, byDeadline))
      .catch((e) => log.error({ 'Error': e, 'Message': 'The revert failed', 'Associated_Function': 'revert()' }));
  }

  //A new trigger starts over: an earlier retry is dropped
  function trigger(reason, byDeadline = false) {
    clearTimeout(retryTimer);
    retryTimer = undefined;
    try {
      if (onTrigger) {
        onTrigger();
      }
    } catch (e) {
      log.error({ 'Error': e, 'Message': 'onTrigger failed', 'Associated_Function': 'revert()' });
    }
    return run(reason, 1, byDeadline);
  }

  function onStandby(value) {
    const previous = state.standby;
    state.standby = value;
    if (value === previous) {
      return;
    }
    if ((value === 'Standby' && config.revert.onStandby) || (value === 'Halfwake' && config.revert.onHalfwake)) {
      trigger(`Standby state ${value}`);
    }
  }

  function onCalls(value) {
    const calls = Number(value) || 0;
    const ended = state.calls > 0 && calls === 0;
    state.calls = calls;
    if (!ended) {
      return;
    }
    if (config.revert.onCallEnd) {
      trigger('The call ended', postponed);
    } else if (postponed) {
      trigger('The call ended, the time since the last selection is over', true);
    }
  }

  function arm(at) {
    timer = setTimeout(() => {
      timer = undefined;
      if (state.calls > 0) {
        postponed = true;
      } else {
        trigger(`${config.revert.afterMinutes} minutes since the last selection`, true);
      }
    }, Math.max(0, at - Date.now()));
  }

  function noteSelection() {
    clearTimer();
    //A revert that waits for its retry is not wanted any more, the user chose a language
    clearTimeout(retryTimer);
    retryTimer = undefined;
    const minutes = config.revert.afterMinutes;
    if (!(minutes > 0)) {
      return;
    }
    const at = Date.now() + minutes * 60000;
    arm(at);
    storeDeadline(at);
  }

  //afterMinutes is 0: a deadline stored while it was on must not revert at some later start when it is switched on again
  async function dropStoredDeadline() {
    try {
      if (typeof await storage.read(DEADLINE_KEY) === 'number') {
        await storage.write(DEADLINE_KEY, null);
      }
    } catch (e) {
      if (!e || e.code !== 'NOT_FOUND') {
        log.warn({ 'Error': e, 'Message': 'The revert deadline could not be cleared', 'Associated_Function': 'dropStoredDeadline()' });
      }
    }
  }

  //A deadline of an earlier run: in the past it reverts now (after the call when one is active), else the timer is armed again
  async function restoreDeadline() {
    let at;
    try {
      at = await storage.read(DEADLINE_KEY);
    } catch (e) {
      if (!e || e.code !== 'NOT_FOUND') {
        log.warn({ 'Error': e, 'Message': 'The revert deadline cannot be read from the storage', 'Associated_Function': 'restoreDeadline()' });
      }
      return;
    }
    if (typeof at !== 'number' || !isFinite(at) || at <= 0) {
      return;
    }
    deadlineStored = true;
    //The time may have been shortened in the configuration since
    at = Math.min(at, Date.now() + config.revert.afterMinutes * 60000);
    if (at > Date.now()) {
      arm(at);
    } else if (state.calls > 0) {
      postponed = true;
    } else {
      trigger('The time since the last selection ended while the macro was not running', true);
    }
  }

  //Registers a listener; an unknown path must never stop the start
  function listen(path, handler) {
    try {
      path.reduce((node, part) => node[part], xapi.Status).on(handler);
    } catch (e) {
      log.warn({ 'Error': e, 'Message': `Cannot watch Status ${path.join(' ')}`, 'Associated_Function': 'listen()' });
    }
  }

  //Each listener comes before its first read; an event that arrives while the value is read is newer and wins
  async function start() {
    if (config.revert.onStandby || config.revert.onHalfwake) {
      let seen = false;
      listen(['Standby', 'State'], (value) => {
        seen = true;
        onStandby(value);
      });
      const standby = await attempt('start()', 'Reading Status Standby State', () => withTimeout(xapi.Status.Standby.State.get(), COMMAND_TIMEOUT_MS, 'Status Standby State'));
      if (!seen) {
        state.standby = standby;
      }
    }
    if (config.revert.onCallEnd || config.revert.afterMinutes > 0) {
      let seen = false;
      listen(['SystemUnit', 'State', 'NumberOfActiveCalls'], (value) => {
        seen = true;
        onCalls(value);
      });
      const calls = await attempt('start()', 'Reading the number of calls', () => withTimeout(xapi.Status.SystemUnit.State.NumberOfActiveCalls.get(), COMMAND_TIMEOUT_MS, 'Status NumberOfActiveCalls'));
      if (!seen && calls !== undefined) {
        state.calls = Number(calls) || 0;
      }
    }
    if (config.revert.afterMinutes > 0) {
      await restoreDeadline();
    } else {
      await dropStoredDeadline();
    }
  }

  return { start, noteSelection, setDefault: (language) => { target = language; } };
}

//Entry point: a panel with the languages of the device, and the revert to the default language

const log = createLogger(macroName);

//A wrong value in the configuration falls back to the default instead of breaking the panel
function checkConfig() {
  if (!LOCATIONS.includes(config.location)) {
    log.warn({ 'Message': `location "${config.location}" is not valid, 'HomeScreen' is used`, 'Associated_Function': 'checkConfig()' });
    config.location = 'HomeScreen';
  }
  if (typeof config.icon !== 'string' || !ICON_REGEX.test(config.icon)) {
    log.warn({ 'Message': `icon "${config.icon}" is not valid, 'Language' is used`, 'Associated_Function': 'checkConfig()' });
    config.icon = 'Language';
  }
  config.closeAfterSelect = config.closeAfterSelect === true;
  config.confirm = config.confirm === true;
  const revert = isPlainObject(config.revert) ? config.revert : {};
  if (!isPlainObject(config.revert)) {
    log.warn({ 'Message': 'revert must be an object, reverting is switched off', 'Associated_Function': 'checkConfig()' });
  }
  config.revert = {
    onStandby: revert.onStandby === true,
    onHalfwake: revert.onHalfwake === true,
    onCallEnd: revert.onCallEnd === true,
    afterMinutes: Number(revert.afterMinutes) > 0 ? Number(revert.afterMinutes) : 0
  };
  if (config.revert.afterMinutes > MAX_REVERT_MINUTES) {
    log.warn({ 'Message': `revert.afterMinutes is limited to ${MAX_REVERT_MINUTES}`, 'Associated_Function': 'checkConfig()' });
    config.revert.afterMinutes = MAX_REVERT_MINUTES;
  }
}

async function init() {
  checkConfig();
  const storage = createStorage({ storageMacro: STORAGE_MACRO, template: STORAGE_TEMPLATE, localScript: macroName, logValues: false });
  try {
    await storage.memoryInit();
  } catch (e) {
    log.error({ 'Error': e, 'Message': `${STORAGE_MACRO} is not available, the panel is saved on every start and no default language is kept`, 'Associated_Function': 'init()' });
  }
  const i18n = createI18n({ texts, overrides: config.texts, language: config.language });
  await i18n.init();
  const widgets = createWidgets({ log });
  widgets.start();
  const kit = createPanelKit(PREFIX);

  const space = literalSpace(await createCapabilities().valueSpace('UserInterface Language'));
  const languages = resolveLanguages(config.languages, space, log);
  if (languages.length === 0) {
    log.error({ 'Message': 'No language is left in "languages", so no panel is installed', 'Associated_Function': 'init()' });
    //A panel saved by an earlier start would offer languages the configuration no longer allows
    if ((await listPanelIds()).includes(PANEL_ID)) {
      await removePanel(PANEL_ID);
    }
    return;
  }

  //A selection, a revert and the re-install of the panel run one at a time
  const queue = createTransitionQueue({ timeoutMs: TRANSITION_TIMEOUT_MS, logDetails: { 'Macro': macroName, 'Associated_Function': 'queueTransition()' } });
  //let: a listener may read it before it is assigned (a const would throw)
  let revert = undefined;
  //Set while the default language waits for the first language event ('store': keep it, 'run': use it for this run only)
  let capture;

  function adopt(language) {
    if (!capture || !revert || typeof language !== 'string' || language === '') {
      return;
    }
    const how = capture;
    capture = undefined;
    revert.setDefault(language);
    log.info({ 'Message': `The default language is "${language}" (first language event)` });
    if (how === 'store') {
      storeDefault({ language, storage, log });
    }
  }

  const selector = createSelector({
    widgets, kit, storage, i18n, languages, queue, log,
    onSelected: (language) => revert && revert.noteSelection(language),
    onLanguage: adopt
  });
  await selector.start();
  const resolved = await resolveDefault({ current: selector.getCurrent(), space, storage, log });
  //The language of the device now (a revert must not rely on an event that may still be on its way)
  const getCurrent = async () => (await readLanguage()) ?? selector.getCurrent();
  revert = createRevert({ defaultLanguage: resolved.language, getCurrent, setLanguage, queue, storage, onTrigger: selector.cancelPending, log });
  capture = resolved.capture;
  adopt(selector.getCurrent());
  await revert.start();
  await selector.install();
}

init().catch((e) => log.error({ 'Error': e, 'Message': 'Language_Selector stopped working (fail-safe), the language of the device is unchanged', 'Associated_Function': 'init()' }));
