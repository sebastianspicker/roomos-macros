/********************************************************
Macro_Manager 1-2-0

The PIN-protected admin panel for the macros of a Cisco RoomOS device: the state of the macro runtime, every macro with its size,
the storage used by all macros (with a warning), and macros on or off (staged, applied with one restart of the macro runtime).
English and German texts.

Changelog
1-2-0  The file holds no comments any more outside this header and the settings (smaller); The log says how to repair
       a damaged storage macro; A device that does not answer the language read no longer stops the start; the storage
       is also created when the list of macros failed at the start; a panel is saved again when its hash could not be
       stored; A PIN prompt that is gone is shown again with the next tap; Settings_Pro is protected by default;
       protectedMacros as a text protects; a failed change is named; a toggle after a cancelled PIN works; the macro
       protects itself under any name; The question before the changes offers "Cancel" first; the button is called
       "Macros (AV/IT)" with the icon Disc; a fixed place among the buttons; A panel that was locked stays empty when
       the restart of the macros fails
1-1-3  The panel is saved again when its stored hash cannot be read; shared helpers for commands and listeners
1-1-2  The switchable macros are the first rows (storage and protected macros last, so maxRows leaves them out first);
       USB_Mode_Version_2 is protected by default
1-1-1  A reading that started before the panel locked is not joined by the next opening (the panel showed "–");
       a configuration block that lacks a setting no longer stops the macro (the default is used)
1-1-0  Every row of the Macros page shows the version of the macro (read from its banner) in front of its size.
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
   Macro_Manager_Storage
   - Macro_Manager_Storage is created automatically when this script loads (only with a valid PIN)
   - It holds the hash of the saved panel, the PIN lockout state and the names of the rows of the panel
********************************************************/
import xapi from 'xapi';

//[Macro_Manager Configuration Start]************************/
const config = {
  // REQUIRED: the PIN, 4 to 8 digits as text (for example '4711'). Opening the panel, Refresh and every toggle ask for it (free inside
  // the unlock window). "Apply changes" always asks for a fresh entry, even inside the window; the answer "Apply" to the question
  // uses the unlock window again. Without a valid PIN the panel is not installed (there is no "no PIN" mode). The PIN is stored here,
  // so anyone who can edit macros on the device can read it
  pin: '',

  // How long a correct PIN keeps the panel unlocked, in minutes (1 to 60). The panel also locks when its page is closed and on standby
  unlockMinutes: 5,

  // Where the panel button is shown: 'ControlPanel' (the settings area), 'HomeScreen', 'HomeScreenAndCallControls' or 'CallControls'
  location: 'ControlPanel',

  // Icon of the panel button. The name must be an icon that RoomOS has built in (for example 'Sliders', 'Info', 'Home')
  icon: 'Disc',

  // ASSUMPTION: all macros together (the storage macros included) may use about 2 MB on the device. Adjust this if your device
  // documents another limit. It only decides the percentage and the warning, the macro does not enforce anything. In kilobytes
  storageLimitKb: 2048,

  // A warning is shown (panel) and logged (start check) when the macros use this many percent of storageLimitKb or more (1 to 100)
  warnPercent: 80,

  // Names of macros that are listed but can never be switched on or off here. Macro_Manager itself, every macro whose name ends
  // in _Storage and Memory_Storage are never switchable, listed or not. Example: ['USB_Mode_Version_2', 'Scheduler']
  // USB_Mode_Version_2 is protected: switching USB mode off during a USB session leaves the room configured for USB mode
  // Settings_Pro is protected: it switches remote debugging off after a while, and without it remote debugging stays on
  protectedMacros: ['USB_Mode_Version_2', 'Settings_Pro'],

  // true: 60 seconds after the start the sizes of the macros are read once and the usage is written to the log
  // (a warning at warnPercent). It never asks for the PIN and does not touch the panel
  startupCheck: true,

  // At most this many macros are rows of the panel (1 to 100); the others are named in the log. Their size still counts in the total
  maxRows: 30,

  // 'auto' follows the device UI language (German -> 'de', anything else -> 'en'); 'en' or 'de' forces one
  language: 'auto',

  // Overrides of single texts (keys: see the README), e.g.
  // texts: { en: { panelName: 'Macros' }, de: { panelName: 'Makros' } }
  texts: { en: {}, de: {} }
};
//[Macro_Manager Configuration End]************************/


Object.assign(config, {});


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


const pad = (n) => (n < 10 ? '0' : '') + n;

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
    return isNaN(d.getTime()) ? '' : `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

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

function hashText(text) {
  const str = String(text);
  let hash = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}


const XML_VERSION = '1.11';
const LOCATIONS$1 = ['HomeScreen', 'HomeScreenAndCallControls', 'CallControls', 'ControlPanel', 'Hidden'];
const ID_REGEX = /^[A-Za-z0-9_-]+$/;
const OPTION_REGEX = /^[A-Za-z0-9_.#-]+$/;
const stripInvalidXml = (value) => Array.from(String(value)).filter((ch) => {
  const code = ch.charCodeAt(0);
  return code >= 0x20 || code === 0x09 || code === 0x0A || code === 0x0D;
}).join('');
const COMMAND_TIMEOUT_MS$4 = 15000;

const tag = (name, content) => `<${name}>${content}</${name}>`;
const textTag = (name, value) => tag(name, escapeXml(stripInvalidXml(value)));
const defined = (value) => value !== undefined && value !== null;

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

const validId = (value) => ID_REGEX.test(value);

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

async function listPanelIds() {
  const ids = await attempt('listPanelIds()', 'Reading the UI extensions', async () => collectPanelIds(
    await withTimeout(xapi.Command.UserInterface.Extensions.List(), COMMAND_TIMEOUT_MS$4, 'UserInterface Extensions List')));
  return ids || [];
}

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
  let replaces = false;
  if (storage) {
    let stored;
    try {
      stored = await storage.read(key);
    } catch (e) {
      if (!e || e.code !== 'NOT_FOUND') {
        unknownHash = true;
        log.warn({ 'Error': e, 'Message': `The hash of the panel "${id}" cannot be read, the panel is saved again`, 'Associated_Function': 'installPanel()' });
      }
    }
    changed = unknownHash || stored !== hash;
    replaces = Boolean(stored) && stored !== hash;
  }
  if (!missing && !changed) {
    return { saved: false, ok: true };
  }
  if (replaces) {
    await storage.write(key, '').catch((e) => log.warn({ 'Error': e, 'Message': `The old hash of the panel "${id}" cannot be cleared`, 'Associated_Function': 'installPanel()' }));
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


const COMMAND_TIMEOUT_MS$3 = 5000;
const RELEASE_WINDOW_MS = 1500;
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
    return age >= 0 && (state.down ? age < DRAG_STALE_MS : state.slider && age < RELEASE_WINDOW_MS);
  }

  function onAction(event) {
    if (!event || event.WidgetId === undefined) {
      return;
    }
    track(event);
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
    reset: () => { cache.clear(); },
    start
  };
}

function onOff(bool) {
  return bool ? 'on' : 'off';
}

function isOn(value) {
  return value === true || String(value).toLowerCase() === 'on';
}


const PIN_REGEX = /^\d{4,8}$/;
const COMMAND_TIMEOUT_MS$2 = 15000;
const ALERT_SECONDS$1 = 10;
const SHOW_AGAIN_MS = 1000;
const CLEAR_ECHO_MS = 500;
const DEFAULT_PROMPT_TIMEOUT_MS = 120000;
const STATE_KEY = 'pinState';
const NEXT = Symbol('next');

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
    pinConfigInvalidText: 'The PIN is not set up correctly, so this function is not available. Please call AV/IT support.'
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
    pinConfigInvalidText: 'Die PIN ist nicht korrekt eingerichtet, daher ist diese Funktion nicht verfügbar. Bitte rufen Sie die Medientechnik an.'
  }
};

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
  const since = (at) => Math.abs(Date.now() - at);
  let current;   // { resolve, timer } of the prompt on screen
  let pending;   // the promise of request() while a request runs
  let pendingFresh = false;   // the pending request ignores the unlock window
  let pendingInfo;   // { prompted }: the pending request asks (or asked) for the PIN
  let generation = 0;

  async function load() {
    if (loaded) {
      return true;
    }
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
    }), COMMAND_TIMEOUT_MS$2, 'Alert Display'));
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

  function onClear(event) {
    if (current && event && event.FeedbackId === feedbackId && since(answeredAt) > CLEAR_ECHO_MS && since(displayedAt) > CLEAR_ECHO_MS) {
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
    }), COMMAND_TIMEOUT_MS$2, 'TextInput Display').then(() => true));
    displayedAt = Date.now();
    if (!shown) {
      finish(false);
    }
  }

  function clearPrompt(context) {
    return attempt(context, 'TextInput Clear', () => withTimeout(xapi.Command.UserInterface.Message.TextInput.Clear({
      FeedbackId: feedbackId
    }), COMMAND_TIMEOUT_MS$2, 'TextInput Clear'));
  }

  function expire(prompt) {
    if (current !== prompt) {
      return;
    }
    log.warn({ 'Message': `The PIN prompt was not answered within ${promptTimeoutMs / 1000} seconds, it is closed`, 'Associated_Function': 'expire()' });
    finish(false);
    clearPrompt('expire()');
  }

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
    readFailedUntil = Math.min(readFailedUntil, Date.now() + lockoutMs);
    const known = await load();
    if (gen !== generation) {
      return false;
    }
    const age = Date.now() - unlockedAt;
    if (!fresh && known && Date.now() >= readFailedUntil && unlockWindowMs > 0 && unlockedAt !== undefined && age >= 0 && age < unlockWindowMs) {
      return true;
    }
    state.lockedUntil = Math.min(state.lockedUntil, Date.now() + maxLockoutMs);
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

  function request({ fresh = false } = {}) {
    if (pending && current && !handling && since(displayedAt) > SHOW_AGAIN_MS) {
      const prompt = current;
      clearTimeout(prompt.timer);
      prompt.timer = setTimeout(() => expire(prompt), promptTimeoutMs);
      showPrompt('pinTitle');
    }
    if (pending && fresh && !pendingFresh) {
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

const ICON_REGEX = /^[A-Za-z0-9_-]+$/;

const configWarn = (log, context = 'checkConfig()') => (message) => log.warn({ 'Message': message, 'Associated_Function': context });

const isWhole = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;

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


const texts = {
  en: {
    ...PIN_TEXTS.en,
    panelName: 'Macros (AV/IT)',
    pageOverview: 'Overview',
    pageMacros: 'Macros',
    rowRuntime: 'Macro runtime',
    rowCount: 'Macros',
    rowUsage: 'Storage used',
    rowStatus: 'Storage',
    rowPending: 'Changes',
    buttonRefresh: 'Refresh',
    buttonApply: 'Apply changes',
    unknown: '?',
    noRowsText: 'No list yet. Enter the PIN, then close the panel and open it again.',
    rowNotice: 'Note',
    listChangedText: 'The list of macros changed. Close and open the panel again to see it.',
    stateOn: 'on',
    stateOff: 'off',
    countText: '{active} of {total} on',
    countUnknownText: ', {unknown} unknown',
    hiddenText: ' {hidden} more are not listed (see the log).',
    usageText: '{used} KB of {limit} KB ({percent} %)',
    usageAtLeastText: 'at least {used} KB of {limit} KB ({percent} %)',
    usageOkText: 'Enough space left.',
    usageWarnText: 'Warning: {percent} % used, the warning starts at {warn} %.',
    pendingNone: 'No changes pending',
    pendingOne: '1 change pending',
    pendingMany: '{count} changes pending',
    alertTitle: 'Macros (AV/IT)',
    readFailedText: 'The macros could not be read.',
    nothingToApplyText: 'There is nothing to change.',
    nothingChangedText: 'Nothing could be changed, the macros keep running as they are.',
    partlyFailedText: 'Not changed: {names}. The other changes were made and all macros restart now.',
    restartFailedText: 'The changes were made, but the macro runtime could not be restarted.',
    applyTitle: 'Apply changes?',
    applyText: '{count} change(s) will be made: {names}. ALL macros restart, including this one.',
    applyMoreText: ' and {more} more',
    applyOption: 'Apply',
    cancelOption: 'Cancel',
    inputExpiredText: 'The question expired.'
  },
  de: {
    ...PIN_TEXTS.de,
    panelName: 'Makros (Medientechnik)',
    pageOverview: 'Übersicht',
    pageMacros: 'Makros',
    rowRuntime: 'Makro-Laufzeit',
    rowCount: 'Makros',
    rowUsage: 'Speicher belegt',
    rowStatus: 'Speicher',
    rowPending: 'Änderungen',
    buttonRefresh: 'Aktualisieren',
    buttonApply: 'Änderungen anwenden',
    unknown: '?',
    noRowsText: 'Noch keine Liste. PIN eingeben, dann das Panel schließen und erneut öffnen.',
    rowNotice: 'Hinweis',
    listChangedText: 'Die Liste der Makros hat sich geändert. Panel schließen und erneut öffnen, um sie zu sehen.',
    stateOn: 'an',
    stateOff: 'aus',
    countText: '{active} von {total} an',
    countUnknownText: ', {unknown} unbekannt',
    hiddenText: ' {hidden} weitere werden nicht aufgeführt (siehe Log).',
    usageText: '{used} KB von {limit} KB ({percent} %)',
    usageAtLeastText: 'mindestens {used} KB von {limit} KB ({percent} %)',
    usageOkText: 'Noch genug Platz.',
    usageWarnText: 'Warnung: {percent} % belegt, die Warnung beginnt bei {warn} %.',
    pendingNone: 'Keine Änderungen vorgemerkt',
    pendingOne: '1 Änderung vorgemerkt',
    pendingMany: '{count} Änderungen vorgemerkt',
    alertTitle: 'Makros (Medientechnik)',
    readFailedText: 'Die Makros konnten nicht gelesen werden.',
    nothingToApplyText: 'Es gibt nichts zu ändern.',
    nothingChangedText: 'Es konnte nichts geändert werden, die Makros laufen unverändert weiter.',
    partlyFailedText: 'Nicht geändert: {names}. Die übrigen Änderungen gelten, alle Makros starten jetzt neu.',
    restartFailedText: 'Die Änderungen wurden vorgenommen, aber die Makro-Laufzeit konnte nicht neu gestartet werden.',
    applyTitle: 'Änderungen anwenden?',
    applyText: '{count} Änderung(en) werden vorgenommen: {names}. ALLE Makros starten neu, auch dieses.',
    applyMoreText: ' und {more} weitere',
    applyOption: 'Anwenden',
    cancelOption: 'Abbrechen',
    inputExpiredText: 'Die Frage ist abgelaufen.'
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


const macroName = detectMacroName('Macro_Manager');
const deviceName = rawMacroName() || macroName;

const DEFAULT_PROTECTED = ['USB_Mode_Version_2', 'Settings_Pro'];

const STORAGE_MACRO = 'Macro_Manager_Storage';
const STORAGE_TEMPLATE = `var memory = {
	"./_$Info": "Storage of the Macro_Manager macro, do not edit"
}`;

const PREFIX = 'prjMM_';
const PANEL_ID = 'prjMM_panel';
const PAGES = {
  overview: 'prjMM_page_overview',
  macros: 'prjMM_page_macros'
};
const W = {
  runtime: 'prjMM_runtime',
  count: 'prjMM_count',
  usage: 'prjMM_usage',
  warning: 'prjMM_warning',
  pending: 'prjMM_pending',
  notice: 'prjMM_notice',
  hint: 'prjMM_hint',
  refresh: 'prjMM_refresh',
  apply: 'prjMM_apply'
};
const macroWidgetId = (index) => `prjMM_macro_${index}`;
const sizeWidgetId = (index) => `prjMM_size_${index}`;
const PIN_FEEDBACK_ID = 'prjMM_pin';
const APPLY_FEEDBACK_ID = 'prjMM_confirm';

const KEY_ROWS = 'rows';

const LOCATIONS = ['HomeScreen', 'HomeScreenAndCallControls', 'CallControls', 'ControlPanel'];

const COMMAND_TIMEOUT_MS$1 = 15000;
const ALERT_SECONDS = 10;
const PROMPT_SECONDS = 120;
const STARTUP_CHECK_MS = 60000;
const INSTALL_RETRY_MS = 60000;
const TAB_SWITCH_MS = 1000;
const MAX_ROWS_LIMIT = 100;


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

function isStorageName(name) {
  return /_Storage$/.test(name) || name === 'Memory_Storage';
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


const SHIPPED_NAME = 'Macro_Manager';

function switchable(name, { self, protectedMacros = [] } = {}) {
  if (typeof name !== 'string' || name === '' || name === self || name === SHIPPED_NAME) {
    return false;
  }
  if (isStorageName(name)) {
    return false;
  }
  return !(Array.isArray(protectedMacros) && protectedMacros.includes(name));
}

function describeRuntime(answer) {
  let text = '';
  if (typeof answer === 'string') {
    text = answer;
  } else if (isPlainObject(answer)) {
    const field = ['Status', 'State'].find((key) => typeof answer[key] === 'string');
    text = field ? answer[field] : Object.keys(answer)
      .filter((key) => ['string', 'number', 'boolean'].includes(typeof answer[key]))
      .map((key) => `${key}: ${answer[key]}`).join(', ');
  }
  return text.trim().slice(0, 80);
}

async function runtimeStatus() {
  const answer = await attempt('runtimeStatus()', 'Macros Runtime Status', () => withTimeout(xapi.Command.Macros.Runtime.Status(), COMMAND_TIMEOUT_MS$1, 'Macros Runtime Status'));
  return describeRuntime(answer);
}

const setMacroActive = (name, on) => runCommand(
  `Macros Macro ${on ? 'Activate' : 'Deactivate'} ${safeName(name)}`,
  () => (on ? xapi.Command.Macros.Macro.Activate({ Name: name }) : xapi.Command.Macros.Macro.Deactivate({ Name: name }))
);

const restartRuntime = () => runCommand('Macros Runtime Restart', () => xapi.Command.Macros.Runtime.Restart());

const PANEL_ORDER = {
  MACROS: 31
};


const NEUTRAL = '–';

const OWN_PAGES = Object.keys(PAGES).map((key) => PAGES[key]);

function createUi({ kit, widgets, gate, storage, i18n, log }) {
  const t = i18n.t;
  let ready = false;
  let rows = [];
  let wantedRows = [];
  let current;
  const pending = new Map();
  let refreshing;
  const openPages = new Set();
  let lockTimer;
  let panelDirty = false;
  let installing = Promise.resolve();
  let installRetry;
  let applyOpen = false;
  let applyStale = false;
  let applyTimer;
  let applying = false;
  let applySnapshot;
  let installBusy = false;
  let lockGen = 0;

  const alertText = (text) => showAlert(t('alertTitle'), text, ALERT_SECONDS);
  const canSwitch = (name) => name !== deviceName && switchable(name, { self: macroName, protectedMacros: config.protectedMacros });

  function buildXml(target) {
    const textRow = (name, id, size = 3) => kit.row({ name: t(name), widgets: [kit.text({ id, text: NEUTRAL, size })] });
    const overview = [
      textRow('rowRuntime', W.runtime),
      textRow('rowCount', W.count),
      textRow('rowUsage', W.usage),
      textRow('rowStatus', W.warning),
      textRow('rowPending', W.pending),
      textRow('rowNotice', W.notice),
      kit.row({ widgets: [kit.button({ id: W.refresh, text: t('buttonRefresh'), size: 2 }), kit.button({ id: W.apply, text: t('buttonApply'), size: 2 })] })
    ];
    const macroRows = target.length === 0
      ? [kit.row({ widgets: [kit.text({ id: W.hint, text: t('noRowsText'), size: 4 })] })]
      : target.map((row, i) => kit.row({
        name: safeName(row.name),
        widgets: [kit.text({ id: sizeWidgetId(i), text: NEUTRAL, size: row.toggle ? 3 : 4 }), row.toggle && kit.toggle({ id: macroWidgetId(i) })]
      }));
    return kit.panel({
      id: PANEL_ID,
      name: t('panelName'),
      location: config.location,
      icon: config.icon,
      order: PANEL_ORDER.MACROS,
      pages: [kit.page({ id: PAGES.overview, name: t('pageOverview'), rows: overview }), kit.page({ id: PAGES.macros, name: t('pageMacros'), rows: macroRows })]
    });
  }

  const show = (id, value) => (ready ? widgets.set(id, value) : Promise.resolve(false));

  const wanted = (name) => {
    const entry = current && current.byName.get(name);
    return pending.has(name) ? pending.get(name) : entry && entry.active;
  };

  const listChanged = () => JSON.stringify(wantedRows) !== JSON.stringify(rows);

  function syncPending() {
    const count = pending.size;
    show(W.pending, count === 0 ? t('pendingNone') : count === 1 ? t('pendingOne') : t('pendingMany', { count }));
  }

  function syncRow(index) {
    const row = rows[index];
    const entry = current && current.byName.get(row.name);
    if (!entry) {
      show(sizeWidgetId(index), NEUTRAL);
      if (row.toggle) {
        widgets.unset(macroWidgetId(index));
      }
      return;
    }
    const size = (entry.version ? `${entry.version} · ` : '') + (entry.bytes !== undefined ? `${formatKb(entry.bytes, i18n.lang())} KB` : t('unknown'));
    let state = '';
    if (!row.toggle) {
      state = `, ${entry.active === undefined ? t('unknown') : t(entry.active === 'True' ? 'stateOn' : 'stateOff')}`;
    }
    show(sizeWidgetId(index), size + state);
    if (row.toggle) {
      const value = wanted(row.name);
      if (value === undefined) {
        widgets.unset(macroWidgetId(index));
      } else {
        show(macroWidgetId(index), onOff(value === 'True'));
      }
    }
  }

  function syncAll() {
    if (!ready || !current) {
      return;
    }
    const lang = i18n.lang();
    const { summary, macros } = current;
    const params = { used: formatKb(summary.totalBytes, lang), limit: config.storageLimitKb, percent: Math.floor(summary.percent) };
    const active = macros.filter((macro) => macro.active === 'True').length;
    const unknown = macros.filter((macro) => macro.active === undefined).length;
    show(W.runtime, current.runtime || t('unknown'));
    show(W.count, t('countText', { active, total: macros.length }) + (unknown > 0 ? t('countUnknownText', { unknown }) : '') + (current.hidden > 0 ? t('hiddenText', { hidden: current.hidden }) : ''));
    show(W.usage, t(summary.unknown > 0 ? 'usageAtLeastText' : 'usageText', params));
    show(W.warning, summary.warn ? t('usageWarnText', { percent: params.percent, warn: config.warnPercent }) : t('usageOkText'));
    show(W.notice, listChanged() ? t('listChangedText') : NEUTRAL);
    syncPending();
    rows.forEach((row, index) => syncRow(index));
  }

  function prunePending() {
    if (!current) {
      return;
    }
    const toggled = new Set(rows.filter((row) => row.toggle).map((row) => row.name));
    for (const [name, value] of [...pending]) {
      const entry = current.byName.get(name);
      if (!toggled.has(name) || !entry || !canSwitch(name) || entry.active === undefined || entry.active === value) {
        pending.delete(name);
      }
    }
  }

  async function storeRows(next) {
    try {
      await storage.write(KEY_ROWS, next);
    } catch (e) {
      log.error({ 'Error': e, 'Message': 'The rows of the panel cannot be remembered', 'Associated_Function': 'storeRows()' });
    }
  }

  async function readDevice() {
    const gen = lockGen;
    const macros = await readMacros();
    if (!macros) {
      if (gen === lockGen) {
        await alertText(t('readFailedText'));
      }
      return false;
    }
    const runtime = await runtimeStatus();
    if (gen !== lockGen) {
      return false;
    }
    const rank = (name) => (canSwitch(name) ? 0 : config.protectedMacros.includes(name) ? 1 : 2);
    macros.sort((a, b) => (rank(a.name) - rank(b.name)) || byName(a, b));
    const shown = macros.slice(0, config.maxRows);
    const hidden = macros.length - shown.length;
    if (hidden > 0) {
      const names = macros.slice(config.maxRows).map((macro) => safeName(macro.name));
      log.info({ 'Message': `${hidden} macro(s) are not rows of the panel (maxRows is ${config.maxRows}): ${names.slice(0, 10).join(', ')}${names.length > 10 ? ` and ${names.length - 10} more` : ''}`, 'Associated_Function': 'readDevice()' });
    }
    current = {
      macros,
      byName: new Map(macros.map((macro) => [macro.name, macro])),
      hidden,
      runtime,
      summary: summarize(macros, { limitKb: config.storageLimitKb, warnPercent: config.warnPercent })
    };
    const next = shown.map((macro) => ({ name: macro.name, toggle: canSwitch(macro.name) && macro.active !== undefined }));
    if (JSON.stringify(next) !== JSON.stringify(wantedRows)) {
      wantedRows = next;
      await storeRows(next);
      panelDirty = true;
    }
    prunePending();
    syncAll();
    flushDirty();
    return true;
  }

  function refresh() {
    if (!refreshing) {
      const run = readDevice().finally(() => {
        if (refreshing === run) {
          refreshing = undefined;
        }
      });
      refreshing = run;
    }
    return refreshing;
  }

  async function onOpened() {
    if (!await gate.request()) {
      return;
    }
    if (openPages.size === 0 && lockTimer === undefined) {
      return;
    }
    await refresh();
  }

  async function onRefresh() {
    if (!await gate.request()) {
      return;
    }
    if (await refresh()) {
      pending.clear();
      syncAll();
    }
  }

  function onMacroToggle(index) {
    widgets.on(macroWidgetId(index), async (event) => {
      if (event.Type !== 'changed') {
        return;
      }
      const row = rows[index];
      if (installBusy || !row || !row.toggle || !canSwitch(row.name)) {
        return;
      }
      const name = row.name;
      const on = isOn(event.Value);
      const allowed = await gate.request();
      if (allowed && !current) {
        await refresh();
      }
      if (installBusy || !rows[index] || rows[index].name !== name) {
        return;
      }
      const entry = current && current.byName.get(name);
      if (!allowed || !entry || entry.active === undefined) {
        syncRow(index);
        return;
      }
      const desired = on ? 'True' : 'False';
      if (entry.active === desired) {
        pending.delete(name);
      } else {
        pending.set(name, desired);
      }
      syncRow(index);
      syncPending();
    });
  }

  function describeChanges(snapshot) {
    const entries = [...snapshot];
    const names = entries.slice(0, 5).map(([name, value]) => `${safeName(name)}: ${t(value === 'True' ? 'stateOn' : 'stateOff')}`).join(', ');
    return names + (entries.length > 5 ? t('applyMoreText', { more: entries.length - 5 }) : '');
  }

  async function askApply() {
    const snapshot = new Map(pending);
    const shown = await runCommand('Prompt Display', () => xapi.Command.UserInterface.Message.Prompt.Display({
      Title: t('applyTitle'),
      Text: t('applyText', { count: snapshot.size, names: describeChanges(snapshot) }),
      FeedbackId: APPLY_FEEDBACK_ID,
      'Option.1': t('cancelOption'),
      'Option.2': t('applyOption'),
      Duration: PROMPT_SECONDS
    }));
    if (shown) {
      applySnapshot = snapshot;
      applyOpen = true;
      applyStale = false;
      clearTimeout(applyTimer);
      applyTimer = setTimeout(() => {
        applyOpen = false;
        applyStale = true;
        applySnapshot = undefined;
      }, PROMPT_SECONDS * 1000);
    }
  }

  async function applyChanges(snapshot) {
    if (applying) {
      return;
    }
    applying = true;
    const gen = lockGen;
    try {
      const fresh = await listMacros();
      if (!fresh) {
        await alertText(t('readFailedText'));
        return;
      }
      const state = new Map(fresh.map((macro) => [macro.name, macro.active]));
      const todo = [];
      for (const [name, value] of snapshot) {
        if (pending.get(name) !== value) {
          log.info({ 'Message': `"${safeName(name)}" is skipped: the wish changed after the question was shown`, 'Associated_Function': 'applyChanges()' });
        } else if (state.has(name) && canSwitch(name) && state.get(name) !== undefined && state.get(name) !== value) {
          todo.push([name, value]);
        } else {
          log.info({ 'Message': `"${safeName(name)}" is skipped: it is gone, cannot be switched or is in the wished state already`, 'Associated_Function': 'applyChanges()' });
          pending.delete(name);
        }
      }
      if (todo.length === 0) {
        syncPending();
        await alertText(t('nothingToApplyText'));
        return;
      }
      let succeeded = 0;
      const failed = [];
      for (const [name, value] of todo) {
        const ok = await setMacroActive(name, value === 'True');
        log.info({ 'Message': `${value === 'True' ? 'Activate' : 'Deactivate'} "${safeName(name)}": ${ok ? 'done' : 'failed'}`, 'Associated_Function': 'applyChanges()' });
        if (ok) {
          succeeded++;
          pending.delete(name);
        } else {
          failed.push(safeName(name));
        }
      }
      syncPending();
      if (succeeded === 0) {
        await alertText(t('nothingChangedText'));
        return;
      }
      if (failed.length > 0) {
        await alertText(t('partlyFailedText', { names: failed.slice(0, 3).join(', ') + (failed.length > 3 ? t('applyMoreText', { more: failed.length - 3 }) : '') }));
      }
      log.info({ 'Message': `${succeeded} change(s) made, restarting the macro runtime`, 'Associated_Function': 'applyChanges()' });
      if (!await restartRuntime()) {
        await alertText(t('restartFailedText'));
        if (gen === lockGen) {
          await refresh();
        }
      }
    } finally {
      applying = false;
    }
  }

  async function onApply() {
    if (!await gate.request({ fresh: true })) {
      return;
    }
    if (pending.size === 0) {
      await alertText(t('nothingToApplyText'));
      return;
    }
    await askApply();
  }

  async function onPromptResponse(event) {
    if (!event || event.FeedbackId !== APPLY_FEEDBACK_ID) {
      return;
    }
    if (!applyOpen) {
      if (applyStale) {
        applyStale = false;
        await alertText(t('inputExpiredText'));
      }
      return;
    }
    const snapshot = applySnapshot;
    applyOpen = false;
    applySnapshot = undefined;
    clearTimeout(applyTimer);
    if (String(event.OptionId) !== '2' || !snapshot || !await gate.request()) {
      return;
    }
    await applyChanges(snapshot);
  }

  function resetWidgets() {
    for (const id of [W.runtime, W.count, W.usage, W.warning, W.notice, W.pending]) {
      show(id, NEUTRAL);
    }
    rows.forEach((row, index) => {
      show(sizeWidgetId(index), NEUTRAL);
      if (row.toggle && ready) {
        widgets.unset(macroWidgetId(index));
      }
    });
  }

  function lock(reason) {
    gate.lock();
    lockGen++;
    refreshing = undefined;
    current = undefined;
    resetWidgets();
    if (applyOpen) {
      runCommand('Prompt Clear', () => xapi.Command.UserInterface.Message.Prompt.Clear({ FeedbackId: APPLY_FEEDBACK_ID }));
    }
    applyStale = applyStale || applyOpen;
    applyOpen = false;
    applySnapshot = undefined;
    clearTimeout(applyTimer);
    log.debug({ 'Message': `The panel is locked (${reason})`, 'Associated_Function': 'lock()' });
  }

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

  const ownPageOpen = () => openPages.size > 0 || lockTimer !== undefined;

  function registerHandlers() {
    widgets.on(W.refresh, (event) => (event.Type === 'clicked' ? onRefresh() : undefined));
    widgets.on(W.apply, (event) => (event.Type === 'clicked' ? onApply() : undefined));
    for (let index = 0; index < config.maxRows; index++) {
      onMacroToggle(index);
    }
    listen(xapi.Event, ['UserInterface', 'Message', 'Prompt', 'Response'], guarded(log, 'Prompt Response', onPromptResponse), log);
    listen(xapi.Event, ['UserInterface', 'Extensions', 'Event', 'PageOpened'], guarded(log, 'PageOpened', (event) => {
      if (event && OWN_PAGES.includes(event.PageId)) {
        const fresh = openPages.size === 0 && lockTimer === undefined;
        openPages.add(event.PageId);
        clearTimeout(lockTimer);
        lockTimer = undefined;
        if (fresh) {
          return onOpened();
        }
      } else if (openPages.size > 0) {
        openPages.clear();
        pagesClosed();
      }
      return undefined;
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

  async function loadRows() {
    try {
      const stored = await storage.read(KEY_ROWS);
      const names = new Set();
      if (Array.isArray(stored) && stored.length <= config.maxRows && stored.every((row) => {
        const valid = row && typeof row.name === 'string' && row.name !== '' && typeof row.toggle === 'boolean' && !names.has(row.name);
        names.add(row && row.name);
        return valid;
      })) {
        wantedRows = stored.map((row) => ({ name: row.name, toggle: row.toggle }));
      }
    } catch (e) {
      if (!e || e.code !== 'NOT_FOUND') {
        log.error({ 'Error': e, 'Message': 'The remembered rows cannot be read', 'Associated_Function': 'loadRows()' });
      }
    }
  }

  async function installNow() {
    installBusy = true;
    try {
      await installPanelNow();
    } finally {
      installBusy = false;
    }
    syncAll();
  }

  async function installPanelNow() {
    const target = wantedRows;
    const result = await installPanel({ id: PANEL_ID, xml: buildXml(target), storage, log });
    if (!result.ok) {
      log.warn({ 'Message': `The panel could not be saved, trying again in ${INSTALL_RETRY_MS / 1000} s`, 'Associated_Function': 'installNow()' });
      ready = false;
      rows = [];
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
    rows = target;
    ready = true;
    prunePending();
  }

  function queueInstall() {
    installing = installing.then(installNow).catch((e) => {
      log.error({ 'Error': e, 'Message': 'Saving the panel failed', 'Associated_Function': 'install()' });
    });
    return installing;
  }

  function install() {
    clearTimeout(installRetry);
    installRetry = undefined;
    if (ownPageOpen()) {
      panelDirty = true;
      return Promise.resolve();
    }
    panelDirty = false;
    return queueInstall();
  }

  function flushDirty() {
    if (panelDirty && !ownPageOpen()) {
      install();
    }
  }

  return { registerHandlers, loadRows, install, lock };
}


async function checkUsage(log) {
  const macros = await readMacros();
  if (!macros) {
    log.warn({ 'Message': 'The macros could not be read, the storage usage is not checked', 'Associated_Function': 'checkUsage()' });
    return;
  }
  const summary = summarize(macros, { limitKb: config.storageLimitKb, warnPercent: config.warnPercent });
  const text = `${summary.unknown > 0 ? 'at least ' : ''}${formatKb(summary.totalBytes, 'en')} KB of ${config.storageLimitKb} KB (${Math.floor(summary.percent)} %) used by ${macros.length} macro(s)`
    + `${summary.unknown > 0 ? `; the size of ${summary.unknown} macro(s) could not be read` : ''}`;
  if (summary.warn) {
    log.warn({ 'Message': `Macro storage: ${text}. The warning starts at ${config.warnPercent} %`, 'Associated_Function': 'checkUsage()' });
  } else {
    log.info({ 'Message': `Macro storage: ${text}`, 'Associated_Function': 'checkUsage()' });
  }
}

function startCheck(log) {
  setTimeout(() => {
    checkUsage(log).catch((e) => log.error({ 'Error': e, 'Message': 'The storage check failed', 'Associated_Function': 'startCheck()' }));
  }, STARTUP_CHECK_MS);
}


const log = createLogger(macroName);

function checkConfig() {
  const warn = configWarn(log);
  checkOneOf(config, 'location', LOCATIONS, 'ControlPanel', warn);
  checkIcon(config, 'Disc', warn);
  checkNumbers(config, [
    ['unlockMinutes', 5, 1, 60],
    ['storageLimitKb', 2048, 1, 1048576],
    ['warnPercent', 80, 1, 100],
    ['maxRows', 30, 1, MAX_ROWS_LIMIT]
  ], warn);
  checkFlags(config, [['startupCheck', true]], warn);
  const list = [].concat(config.protectedMacros);
  let names = list.filter((name) => typeof name === 'string' && name !== '');
  if (!Array.isArray(config.protectedMacros) || (names.length === 0 && list.length > 0)) {
    names = [...new Set([...DEFAULT_PROTECTED, ...names])];
    log.warn({ 'Message': `protectedMacros must be a list of macro names; ${names.map(safeName).join(', ')} are protected`, 'Associated_Function': 'checkConfig()' });
  } else if (names.length !== list.length) {
    log.warn({ 'Message': 'protectedMacros must be a list of macro names; entries that are not are ignored', 'Associated_Function': 'checkConfig()' });
  }
  config.protectedMacros = names;
  return checkPanelPin(config.pin, log);
}

async function setUpPanel(storage) {
  const widgets = createWidgets({ log });
  widgets.start();
  const i18n = createI18n({ texts, overrides: config.texts, language: config.language });
  await i18n.init();
  const kit = createPanelKit(PREFIX);
  const gate = createPinGate({
    feedbackId: PIN_FEEDBACK_ID, pin: config.pin, t: i18n.t, log, storage, unlockWindowMs: config.unlockMinutes * 60000
  });
  const ui = createUi({ kit, widgets, gate, storage, i18n, log });
  ui.registerHandlers();
  await ui.loadRows();
  i18n.onChange(() => ui.install());
  await ui.install();
}

async function init() {
  const pinOk = checkConfig();
  if (deviceName !== SHIPPED_NAME) {
    log.warn({ 'Message': `This macro runs as "${safeName(deviceName)}", not as "${SHIPPED_NAME}". Both names are protected: neither can be switched here`, 'Associated_Function': 'init()' });
  }
  if (config.startupCheck) {
    startCheck(log);
  }
  if (!pinOk) {
    try {
      if ((await listPanelIds()).includes(PANEL_ID)) {
        await removePanel(PANEL_ID);
      }
    } catch (e) {
      log.error({ 'Error': e, 'Message': 'The panel could not be removed', 'Associated_Function': 'init()' });
    }
    return;
  }
  const storage = createStorage({ storageMacro: STORAGE_MACRO, template: STORAGE_TEMPLATE, localScript: macroName, logValues: false });
  try {
    await storage.memoryInit();
  } catch (e) {
    log.error({ 'Error': e, 'Message': `${STORAGE_MACRO} is not available, the PIN gate stays closed and the panel is saved on every start`, 'Associated_Function': 'init()' });
  }
  try {
    await setUpPanel(storage);
  } catch (e) {
    log.error({ 'Error': e, 'Message': 'The panel could not be set up', 'Associated_Function': 'init()' });
  }
}

init().catch((e) => log.error({ 'Error': e, 'Message': 'Macro_Manager stopped working (fail-safe), the macros of the device are unchanged', 'Associated_Function': 'init()' }));
