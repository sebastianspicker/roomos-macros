/********************************************************
Help_Button 1-0-4

A "Help" button on the home screen of a Cisco RoomOS device. A tap asks for a category, optionally a description of the
problem and a contact, and sends the request as JSON to a webhook (or Webex, or Microsoft Teams) together with the device
name, software, active calls, diagnostics warnings and the state of USB mode. A request that cannot be delivered is kept
and sent again later. A pause between requests and a limit per hour keep the button from being flooded. English and
German texts.

Changelog
1-0-4  A late failure to show an earlier prompt no longer ends the request that is on the screen
1-0-3  The panel is saved again when its stored hash cannot be read; shared helpers for the alert, the checks and the steps
1-0-2  A query for a retained state (USB mode, privacy mode) that comes within a second of the last answer is answered once that second is over
       instead of being dropped, so a macro that starts after another one still learns the state
       Switching HttpClient Mode to On sends the waiting webhook messages at once instead of after the retry timer
1-0-1  An answer that arrives while a new request is started is no longer lost;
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
   Help_Button_Storage
   - Help_Button_Storage is created automatically when this script loads
   - It holds the hash of the saved button, the times of the last requests (rate limit) and requests that wait for delivery
********************************************************/
import xapi from 'xapi';

//Configuration that is edited on the device
//[Help_Button Configuration Start]************************/
const config = {
  // Where a request goes. A list; the button is shown only when at least one target is usable. Types:
  //   { type: 'webhook', url: 'https://example.com/hook', headers: { 'Authorization': 'Bearer ...' } }  a generic JSON webhook
  //   { type: 'webex', token: '...', roomId: '...' }   (or toPersonEmail: 'name@example.com' instead of roomId)  a Webex bot message
  //   { type: 'teams', url: 'https://...' }            a Microsoft Teams Workflows (Power Automate) webhook
  // The url and the token are readable by everyone who can open this macro. A target may have an "id" (text or number): then it can
  // be moved in the list without the requests that wait for delivery being dropped. The placeholder below (an empty url) is no target
  targets: [
    { type: 'webhook', url: '', headers: {} }
  ],

  // false: only https URLs are used. true also allows http:// URLs (unencrypted, on a trusted network only; the device
  // setting HttpClient AllowHTTP must be True as well)
  allowHttp: false,

  // 1 to 4 categories to choose from. Text, or { en: 'Audio/video', de: 'Audio/Video' } (1 to 40 characters). The English text
  // is what is sent
  categories: [
    { en: 'Audio/video', de: 'Audio/Video' },
    { en: 'Display/laptop', de: 'Bildschirm/Laptop' },
    { en: 'Call/meeting', de: 'Anruf/Meeting' },
    { en: 'Other', de: 'Sonstiges' }
  ],

  // true: ask for a description of the problem (the answer may be empty)
  askDescription: true,

  // true: ask for the name, phone number or e-mail of the person (the answer may be empty). Personal data: see the README
  askContact: false,

  // The pause between two requests in seconds (0 to 3600)
  cooldownSeconds: 120,

  // At most this many requests within one hour (1 to 100)
  maxPerHour: 6,

  // An abandoned request is dropped after this many seconds (30 to 3600)
  flowTimeoutSeconds: 300,

  // 'auto' follows the device UI language (German -> 'de', anything else -> 'en'); 'en' or 'de' forces one
  language: 'auto',

  // Overrides of single texts (keys: see the README), e.g.
  // texts: { en: { panelName: 'Support' }, de: { panelName: 'Support' } }
  texts: { en: {}, de: {} }
};
//[Help_Button Configuration End]************************/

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
const LOCATIONS = ['HomeScreen', 'HomeScreenAndCallControls', 'CallControls', 'ControlPanel', 'Hidden'];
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
      if (!LOCATIONS.includes(location)) {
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

//Messages between macros on the same device: a small JSON envelope sent with Message Send and received as a Message Send event

const COMMAND_TIMEOUT_MS$2 = 15000;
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
  USB_MODE: 'usb-mode/state'};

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
      await withTimeout(xapi.Command.Message.Send({ Text: text }), COMMAND_TIMEOUT_MS$2, 'Message Send');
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

//Default texts; single texts can be overridden in config.texts
const texts = {
  en: {
    panelName: 'Help',
    categoryTitle: 'Request help',
    categoryText: 'What is the problem about?',
    optionCancel: 'Cancel',
    descriptionTitle: 'Describe the problem',
    descriptionText: 'Briefly describe what is wrong. You can leave this empty.',
    descriptionPlaceholder: 'Description',
    contactTitle: 'Your contact',
    contactText: 'Name, phone number or e-mail, so that we can get back to you. You can leave this empty.',
    contactPlaceholder: 'Name, phone or e-mail',
    next: 'Next',
    send: 'Send',
    alertTitle: 'Help',
    alertSent: 'Thanks, the request was sent.',
    alertQueued: 'Thanks, the request is saved. It will be sent as soon as the connection works.',
    alertFailed: 'The request could not be sent. Please contact the support directly.',
    alertCooldown: 'A request was just sent, please wait {seconds} seconds.',
    alertHourly: 'There were too many requests in the last hour, please try again in {minutes} minutes.',
    messageTitle: 'Help request: {category}'
  },
  de: {
    panelName: 'Hilfe',
    categoryTitle: 'Hilfe anfordern',
    categoryText: 'Worum geht es?',
    optionCancel: 'Abbrechen',
    descriptionTitle: 'Problem beschreiben',
    descriptionText: 'Beschreiben Sie kurz, was nicht funktioniert. Das Feld darf leer bleiben.',
    descriptionPlaceholder: 'Beschreibung',
    contactTitle: 'Ihr Kontakt',
    contactText: 'Name, Telefonnummer oder E-Mail, damit wir Sie erreichen können. Das Feld darf leer bleiben.',
    contactPlaceholder: 'Name, Telefon oder E-Mail',
    next: 'Weiter',
    send: 'Senden',
    alertTitle: 'Hilfe',
    alertSent: 'Danke, die Anfrage wurde gesendet.',
    alertQueued: 'Danke, die Anfrage ist gespeichert. Sie wird gesendet, sobald die Verbindung funktioniert.',
    alertFailed: 'Die Anfrage konnte nicht gesendet werden. Bitte wenden Sie sich direkt an den Support.',
    alertCooldown: 'Eine Anfrage wurde gerade gesendet, bitte warten Sie {seconds} Sekunden.',
    alertHourly: 'In der letzten Stunde gab es zu viele Anfragen, bitte versuchen Sie es in {minutes} Minuten erneut.',
    messageTitle: 'Hilfeanfrage: {category}'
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

//Constants shared by the Help_Button modules

//The name is the key in Help_Button_Storage, so detectMacroName only accepts plain names (else the shipped name is used)
const macroName = detectMacroName('Help_Button');

const STORAGE_MACRO = 'Help_Button_Storage';
const STORAGE_TEMPLATE = `var memory = {
	"./_$Info": "Storage of the Help_Button macro, do not edit"
}`;

const PREFIX = 'prjHELP_';
const PANEL_ID = 'prjHELP_panel';
//The FeedbackIds of a request get the number of the request as a suffix (prjHELP_fb_category_3), so a late answer of an earlier request is not taken
const FB = {
  category: 'prjHELP_fb_category',
  description: 'prjHELP_fb_description',
  contact: 'prjHELP_fb_contact'
};

const COMMAND_TIMEOUT_MS$1 = 15000;
//Delivering takes longer than this: the request is told 'queued' and the delivery goes on in the background
const FLUSH_WAIT_MS = 12000;
//A waiting request is dropped after this long
const OUTBOX_TTL_MS = 24 * 3600000;
const ALERT_SECONDS = 8;
const RATE_KEY = 'rate';
const HOUR_MS$1 = 3600000;
const BUS_QUERY_MS = 2000;
//Levels of Status Diagnostics Message that count as a problem
const PROBLEM_LEVELS = ['warning', 'error', 'critical'];
const MAX_DIAGNOSTICS_SHOWN = 3;
const MAX_DESCRIPTION_LENGTH = 1000;
const MAX_CONTACT_LENGTH = 200;

const DEFAULT_CATEGORIES = [
  { en: 'Audio/video', de: 'Audio/Video' },
  { en: 'Display/laptop', de: 'Bildschirm/Laptop' },
  { en: 'Call/meeting', de: 'Anruf/Meeting' },
  { en: 'Other', de: 'Sonstiges' }
];
const MAX_CATEGORIES = 4;
const MAX_CATEGORY_LENGTH = 40;
const MAX_COOLDOWN_SECONDS = 3600;
const MAX_PER_HOUR = 100;
const MIN_FLOW_SECONDS = 30;
const MAX_FLOW_SECONDS = 3600;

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
  'targets', 'allowHttp', 'categories', 'askDescription', 'askContact', 'cooldownSeconds', 'maxPerHour', 'flowTimeoutSeconds', 'language', 'texts'
];

const validLabel = (value) => typeof value === 'string' && value.trim() !== '' && value.length <= MAX_CATEGORY_LENGTH;

//A category from the configuration -> { en, de }, or undefined when it is not valid
function toCategory(entry) {
  if (validLabel(entry)) {
    return { en: entry.trim(), de: entry.trim() };
  }
  if (isPlainObject(entry) && validLabel(entry.en) && (entry.de === undefined || validLabel(entry.de))) {
    return { en: entry.en.trim(), de: (entry.de === undefined ? entry.en : entry.de).trim() };
  }
  return undefined;
}

function checkConfig(log) {
  const warn = configWarn(log);

  warnUnknownKeys(config, KEYS, warn, 'Help_Button');
  checkTargets(config, log);

  const categories = Array.isArray(config.categories) ? config.categories.map(toCategory) : [];
  if (categories.length === 0 || categories.includes(undefined)) {
    warn(`categories must be a list of 1 to ${MAX_CATEGORIES} texts (1 to ${MAX_CATEGORY_LENGTH} characters) or { en, de }, ${categories.length === 0 ? 'the defaults are' : 'the invalid ones are left out and the rest is'} used`);
  }
  config.categories = categories.filter(Boolean);
  if (config.categories.length === 0) {
    config.categories = DEFAULT_CATEGORIES.map((category) => ({ ...category }));
  }
  if (config.categories.length > MAX_CATEGORIES) {
    warn(`categories may have at most ${MAX_CATEGORIES} entries, the first ${MAX_CATEGORIES} are used`);
    config.categories = config.categories.slice(0, MAX_CATEGORIES);
  }

  checkFlags(config, [['askDescription', true], ['askContact', false]], warn);
  checkNumbers(config, [
    ['cooldownSeconds', 120, 0, MAX_COOLDOWN_SECONDS],
    ['maxPerHour', 6, 1, MAX_PER_HOUR],
    ['flowTimeoutSeconds', 300, MIN_FLOW_SECONDS, MAX_FLOW_SECONDS]
  ], warn);
  checkLanguageAndTexts(config, warn);
}

//The pause between requests and the limit per hour. The times of the requests are kept in the storage, so a restart does not reset them

function createLimit({ storage, log }) {
  //The times (ms since 1970) of the requests of the last hour
  let sent = [];

  //A time in the future (the clock was set back) counts as now
  const recent = (now) => sent.map((time) => Math.min(time, now)).filter((time) => now - time < HOUR_MS$1);

  async function load() {
    try {
      const stored = await storage.read(RATE_KEY);
      if (isPlainObject(stored) && Array.isArray(stored.sent)) {
        sent = stored.sent.filter((time) => Number.isFinite(time));
      }
    } catch (e) {
      if (!e || e.code !== 'NOT_FOUND') {
        log.warn({ 'Error': e, 'Message': 'The times of the last requests could not be read, the limit starts empty', 'Associated_Function': 'load()' });
      }
    }
  }

  //undefined when a request may be made now, else { reason: 'cooldown', seconds } or { reason: 'hour', minutes } (the time to wait)
  function check(now = Date.now()) {
    //A time in the future is fixed to now, so the pause runs from the moment the clock change was noticed
    sent = recent(now);
    const times = sent;
    const last = times.length > 0 ? Math.max(...times) : -Infinity;
    const wait = config.cooldownSeconds * 1000 - (now - last);
    if (wait > 0) {
      return { reason: 'cooldown', seconds: Math.ceil(wait / 1000) };
    }
    if (times.length >= config.maxPerHour) {
      const freed = Math.min(...times) + HOUR_MS$1 - now;
      return { reason: 'hour', minutes: Math.max(1, Math.ceil(freed / 60000)) };
    }
    return undefined;
  }

  //A request was submitted, whatever came of it
  async function record(now = Date.now()) {
    sent = recent(now).concat(now).slice(-config.maxPerHour);
    try {
      await storage.write(RATE_KEY, { sent });
    } catch (e) {
      log.warn({ 'Error': e, 'Message': 'The time of the request could not be stored, the limit is kept in memory only', 'Associated_Function': 'record()' });
    }
  }

  return { load, check, record };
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

//What is attached to a request: the state of the device when the button was tapped, and the message that is sent

//ASSUMPTION, to verify on a device: Status Diagnostics Message is a list of { Description, Level, Type } with Level 'Info', 'Warning',
//'Error' or 'Critical'; a removed entry can show up as { ghost: true }
function problemsOf(value) {
  return [].concat(value === undefined || value === null ? [] : value)
    .filter((entry) => isPlainObject(entry) && entry.ghost !== true && PROBLEM_LEVELS.includes(String(entry.Level).toLowerCase()))
    .map((entry) => String(entry.Description === undefined ? entry.Type : entry.Description));
}

function usbState(data) {
  if (isPlainObject(data) && typeof data.active === 'boolean') {
    return data.active ? 'active' : 'inactive';
  }
  return 'unknown';
}

//Reads everything at once; nothing here throws. A part that cannot be read is undefined (usb: 'unknown')
async function captureContext({ bus }) {
  const [device, calls, diagnostics, usb] = await Promise.all([
    collectDeviceInfo(),
    attempt('captureContext()', 'Reading the active calls', () => withTimeout(xapi.Status.SystemUnit.State.NumberOfActiveCalls.get(), COMMAND_TIMEOUT_MS$1, 'Reading the calls')),
    attempt('captureContext()', 'Reading the diagnostics', () => withTimeout(xapi.Status.Diagnostics.Message.get(), COMMAND_TIMEOUT_MS$1, 'Reading the diagnostics')),
    bus.query(TOPICS.USB_MODE, BUS_QUERY_MS).catch(() => undefined)
  ]);
  const number = Number(calls);
  return {
    device,
    calls: calls === undefined || calls === '' || isNaN(number) ? undefined : number,
    problems: diagnostics === undefined ? undefined : problemsOf(diagnostics),
    usb: usbState(usb)
  };
}

//The message for the notifier. The field names stay English (a webhook reads them), the title follows the language
function buildMessage({ category, description, contact, context, t }) {
  const room = context.device.name || context.device.productId;
  const fields = { 'Category': category };
  if (contact) {
    fields['Contact'] = contact;
  }
  if (context.calls !== undefined) {
    fields['Active calls'] = context.calls;
  }
  if (context.problems !== undefined) {
    fields['Diagnostics warnings and errors'] = context.problems.length;
    if (context.problems.length > 0) {
      fields['Diagnostics'] = context.problems.slice(0, MAX_DIAGNOSTICS_SHOWN).join('; ');
    }
  }
  fields['USB mode'] = context.usb;
  return {
    title: `${t('messageTitle', { category })}${room ? ` – ${room}` : ''}`,
    text: description,
    severity: 'warning',
    fields
  };
}

//The request: category (prompt), description and contact (text inputs, both optional to answer), then sending. Dismissing any step
//cancels the request. An answer to a step that is not on the screen any more is dropped (as in the form of Join_Zoom)


function createFlow({ delivery, limit, bus, i18n, log }) {
  const t = i18n.t;
  let answers = {};
  //Read when the button was tapped (a promise that never rejects)
  let context;
  //step: 'idle', 'category', 'description', 'contact' or 'sending'
  const flow = createStepFlow({
    ids: FB, what: 'request', timeoutMs: () => config.flowTimeoutSeconds * 1000, log,
    onStop: () => { answers = {}; context = undefined; }
  });
  const { idOf, stepOf, mark, takeDown, show } = flow;

  const label = (category) => category[i18n.lang()] || category.en;

  const alert = (text) => showAlert(t('alertTitle'), text, ALERT_SECONDS, 'alert()');

  function askCategory() {
    flow.enter('category');
    return show(idOf('category'), () => {
      const args = { Title: t('categoryTitle'), Text: t('categoryText'), FeedbackId: idOf('category'), Duration: 0 };
      config.categories.forEach((category, i) => { args[`Option.${i + 1}`] = label(category); });
      args[`Option.${config.categories.length + 1}`] = t('optionCancel');
      return xapi.Command.UserInterface.Message.Prompt.Display(args);
    });
  }

  function askText(which) {
    flow.enter(which);
    const last = which === 'contact' || !config.askContact;
    return show(idOf(which), () => xapi.Command.UserInterface.Message.TextInput.Display({
      Title: t(`${which}Title`),
      Text: t(`${which}Text`),
      Placeholder: t(`${which}Placeholder`),
      SubmitText: t(last ? 'send' : 'next'),
      FeedbackId: idOf(which),
      InputType: 'SingleLine',
      KeyboardState: 'Open',
      Duration: 0
    }));
  }

  //The step after the one that was answered
  function advance(after) {
    if (after === 'category' && config.askDescription) {
      return askText('description');
    }
    if (after !== 'contact' && config.askContact) {
      return askText('contact');
    }
    return submit();
  }

  async function submit() {
    flow.finish('sending');
    const category = answers.category;
    let result = 'failed';
    try {
      const snapshot = await context;
      const message = buildMessage({ category: category.en, description: answers.description || '', contact: answers.contact || '', context: snapshot, t });
      //Every submitted request counts for the pause and the limit, whatever comes of it
      await limit.record();
      result = await delivery.send(message, snapshot.device, { maxWaitMs: FLUSH_WAIT_MS });
    } catch (e) {
      log.error({ 'Error': e, 'Message': 'The request failed', 'Associated_Function': 'submit()' });
    }
    //Only the category and the result are logged, never what the person typed
    log.info({ 'Message': `Help request "${category.en}": ${result}`, 'Associated_Function': 'submit()' });
    flow.stop();
    await alert(t(result === 'sent' ? 'alertSent' : (result === 'queued' ? 'alertQueued' : 'alertFailed')));
  }

  //The button was tapped
  async function start() {
    if (flow.step === 'sending') {
      return;
    }
    const limited = limit.check();
    if (limited) {
      log.info(`Help request refused: ${limited.reason}`);
      await alert(limited.reason === 'cooldown' ? t('alertCooldown', { seconds: limited.seconds }) : t('alertHourly', { minutes: limited.minutes }));
      return;
    }
    await takeDown();
    //An answer that came while the input was taken down has sent the request: it is not interrupted
    if (flow.step === 'sending') {
      return;
    }
    flow.begin();
    context = captureContext({ bus });
    await askCategory();
  }

  //The answer of the category prompt: the number of the option; the last option is Cancel
  function onPrompt(event) {
    if (!event || event.FeedbackId !== idOf('category')) {
      return undefined;
    }
    mark(event.FeedbackId);
    if (flow.step !== 'category') {
      return undefined;
    }
    const category = config.categories[Number(event.OptionId) - 1];
    if (!category) {
      flow.stop();
      return undefined;
    }
    answers.category = category;
    return advance('category');
  }

  //The answer of the description or the contact
  function onInput(event) {
    const which = event && stepOf(event.FeedbackId);
    if (which !== 'description' && which !== 'contact') {
      return undefined;
    }
    mark(event.FeedbackId);
    if (flow.step !== which) {
      return undefined;
    }
    const max = which === 'description' ? MAX_DESCRIPTION_LENGTH : MAX_CONTACT_LENGTH;
    answers[which] = event.Text === undefined || event.Text === null ? '' : String(event.Text).trim().slice(0, max);
    return advance(which);
  }

  return { start, onPrompt, onInput, onCleared: flow.onCleared };
}

//The home screen button "Help" and the events of the request. The panel exists only when a notification target is configured

function createButton({ delivery, flow, widgets, kit, storage, i18n, log }) {
  function save() {
    return installPanel({
      id: PANEL_ID,
      xml: kit.panel({ id: PANEL_ID, name: i18n.t('panelName'), location: 'HomeScreen', icon: 'Help' }),
      storage,
      log
    });
  }

  async function start() {
    if (!delivery.configured) {
      log.warn({ 'Message': 'No notification target is configured, the Help button is not shown', 'Associated_Function': 'start()' });
      //A button of an earlier configuration goes away
      if ((await listPanelIds()).includes(PANEL_ID)) {
        await removePanel(PANEL_ID);
      }
      return;
    }
    widgets.onPanel(PANEL_ID, () => flow.start());
    //ASSUMPTION, to verify on a device: Event UserInterface Message Prompt Response has { FeedbackId, OptionId } (the number of the option),
    //TextInput Response has { FeedbackId, Text }, and Prompt Cleared / TextInput Clear have { FeedbackId } and come when the user dismisses it
    listen(xapi.Event, ['UserInterface', 'Message', 'Prompt', 'Response'], guarded(log, 'Handling the category', flow.onPrompt), log);
    listen(xapi.Event, ['UserInterface', 'Message', 'TextInput', 'Response'], guarded(log, 'Handling an input', flow.onInput), log);
    listen(xapi.Event, ['UserInterface', 'Message', 'Prompt', 'Cleared'], guarded(log, 'Handling a dismissed prompt', flow.onCleared), log);
    listen(xapi.Event, ['UserInterface', 'Message', 'TextInput', 'Clear'], guarded(log, 'Handling a dismissed input', flow.onCleared), log);
    i18n.onChange(() => save());
    await save();
  }

  return { start };
}

//Entry point: a Help button on the home screen that sends a request (category, description, contact) to a webhook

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
  //logValues: false keeps what the storage holds (the descriptions of waiting requests) out of the log
  const storage = createStorage({ storageMacro: STORAGE_MACRO, template: STORAGE_TEMPLATE, localScript: macroName, logValues: false });
  try {
    await storage.memoryInit();
  } catch (e) {
    log.error({ 'Error': e, 'Message': `${STORAGE_MACRO} is not available, nothing is kept across a restart`, 'Associated_Function': 'init()' });
  }
  const i18n = createI18n({ texts, overrides: config.texts, language: config.language });
  //Without the device language the texts are English
  await step('The language', () => i18n.init());
  const widgets = createWidgets({ log });
  widgets.start();
  const bus = createBus({ from: macroName, log });
  bus.start();
  const delivery = createDelivery({ config, storage, log, ttlMs: OUTBOX_TTL_MS });
  const limit = createLimit({ storage, log });
  await step('The limit', () => limit.load());
  const flow = createFlow({ delivery, limit, bus, i18n, log });

  await step('The button', () => createButton({ delivery, flow, widgets, kit: createPanelKit(PREFIX), storage, i18n, log }).start());
  await step('The delivery', () => delivery.start());
}

init().catch((e) => log.error({ 'Error': e, 'Message': 'Help_Button stopped working (fail-safe), no request is sent', 'Associated_Function': 'init()' }));
