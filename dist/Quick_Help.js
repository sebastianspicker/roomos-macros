/********************************************************
Quick_Help 1-2-0

Adds an "Instructions" button ("Anleitung") to the touch panel (home screen by default). Each topic is a page with short lines of text, in English
and German, and an optional button that opens a guide web page. Topics for the macros of this collection that are active and show a button
(USB mode, Join Zoom, SIP join, report a problem, after the meeting) come built in, plus "Laptop / HDMI" and "Who to call";
the administrator can replace, hide or add topics. A topic with a guide page also shows its address as text, so it can be typed on a phone.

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

Changelog:
   1-2-0  The file holds no comments any more outside this header and the settings (smaller); The log says how to
          repair a damaged storage macro; A device that does not answer the language read no longer stops the start;
          the storage is also created when the list of macros failed at the start; a panel is saved again when its
          hash could not be stored; Own topics that replace a built-in one are never cut; The button is called
          "Instructions" with the icon Info; the guide names the buttons as they are; a fixed place among the buttons
   1-1-1  A panel is not saved again when its stored hash cannot be read;
          a configuration block that lacks a setting no longer stops the macro (the default is used)
   1-1-0  showUrl: the guide address as the last line of a page; webViewTarget per topic
   1-0-0  First version

Script Dependencies:
   Quick_Help_Storage
   - Quick_Help_Storage is created automatically when this script loads
   - It holds the hash of the saved panel
********************************************************/
import xapi from 'xapi';

//[Quick_Help Configuration Start]************************/
const config = {
  // Where the help button is shown: 'HomeScreen', 'HomeScreenAndCallControls' or 'ControlPanel'
  location: 'HomeScreen',

  // true adds topics for the macros of this collection that are installed (USB_Mode_Version_2, Join_Zoom, SIP_Join, Help_Button,
  // Room_Reset), plus "Laptop / HDMI" and "Who to call" (the latter only when contact below is filled in)
  builtInTopics: true,

  // Ids of built-in topics to leave out: 'usbmode', 'zoom', 'sip', 'report', 'reset', 'laptop', 'contact'
  hideTopics: [],

  // Your own topics, at most 8 (together with the built-in ones the panel has at most 8 pages). A topic with the id of a built-in one replaces it.
  // { id: 'printer', title: { en: 'Printer', de: 'Drucker' }, lines: { en: ['Line 1', 'Line 2'], de: ['Zeile 1', 'Zeile 2'] }, url: 'https://example.com/guide', webViewTarget: 'OSD' }
  // id: 1 to 20 characters of a-z, 0-9 and _; at most 8 lines per topic, each is cut after 200 characters; url (optional): https, at most 500 characters; webViewTarget (optional): overrides the one below for this topic
  topics: [],

  // The topic "Who to call". Empty fields are left out; if all are empty the topic is not shown
  contact: { name: '', phone: '', email: '', hours: { en: '', de: '' } },

  // true shows the address of the guide of a topic as the last line of its page (without 'https://', cut to 60 characters with …), so it can be
  // typed on a phone. The "Open guide" button stays as it is. There is no QR code: RoomOS 11 panels have no image widget
  showUrl: true,

  // Where the guide web page of a topic is shown: '' (device default), 'Controller' or 'OSD'. A topic can set its own webViewTarget with the same values
  webViewTarget: '',

  // Language of the texts of this macro: 'auto' follows the device UI language (German -> 'de', anything else -> 'en'); 'en' or 'de' forces one
  language: 'auto',

  // Overrides of single texts (keys: panelName, openGuide, closeGuide), e.g.
  // texts: { en: { panelName: 'Help' }, de: { panelName: 'Hilfe' } }
  texts: { en: {}, de: {} }
};
//[Quick_Help Configuration End]************************/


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
const ID_REGEX$1 = /^[A-Za-z0-9_-]+$/;
const OPTION_REGEX = /^[A-Za-z0-9_.#-]+$/;
const stripInvalidXml = (value) => Array.from(String(value)).filter((ch) => {
  const code = ch.charCodeAt(0);
  return code >= 0x20 || code === 0x09 || code === 0x0A || code === 0x0D;
}).join('');
const COMMAND_TIMEOUT_MS$2 = 15000;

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
    if (typeof value !== 'string' || !ID_REGEX$1.test(value)) {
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
  if (!ID_REGEX$1.test(prefix)) {
    throw new Error(`Invalid prefix "${prefix}"`);
  }
  return makeBuilders((value) => {
    if (!value.startsWith(prefix)) {
      throw new Error(`Id "${value}" does not start with "${prefix}"`);
    }
  });
}

const validId = (value) => ID_REGEX$1.test(value);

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
    await withTimeout(xapi.Command.UserInterface.Extensions.List(), COMMAND_TIMEOUT_MS$2, 'UserInterface Extensions List')));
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
    const list = await withTimeout(xapi.Command.UserInterface.Extensions.List(), COMMAND_TIMEOUT_MS$2, 'UserInterface Extensions List');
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


const COMMAND_TIMEOUT_MS$1 = 5000;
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
    reset: () => { cache.clear(); },
    start
  };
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

const configWarn = (log, context = 'checkConfig()') => (message) => log.warn({ 'Message': message, 'Associated_Function': context });

function checkFlags(config, rows, warn) {
  for (const [key, fallback] of rows) {
    if (typeof config[key] !== 'boolean') {
      warn(`${key} must be true or false, ${fallback} is used`);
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

const texts = {
  en: {
    panelName: 'Instructions',
    openGuide: 'Open web page',
    closeGuide: 'Close web page'
  },
  de: {
    panelName: 'Anleitung',
    openGuide: 'Webseite öffnen',
    closeGuide: 'Webseite schließen'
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


const macroName = detectMacroName('Quick_Help');

const STORAGE_MACRO = 'Quick_Help_Storage';
const STORAGE_TEMPLATE = `var memory = {
	"./_$Info": "Storage of the Quick_Help macro, do not edit"
}`;

const PREFIX = 'prjQH_';
const PANEL_ID = 'prjQH_panel';
const PAGE_PREFIX = 'prjQH_page_';
const GUIDE_PREFIX = 'prjQH_guide_';
const CLOSE_PREFIX = 'prjQH_close_';
const TEXT_PREFIX = 'prjQH_text_';
const URL_TEXT_SUFFIX = '_url';

const LOCATIONS = ['HomeScreen', 'HomeScreenAndCallControls', 'ControlPanel'];
const TARGETS = ['', 'Controller', 'OSD'];
const ID_REGEX = /^[a-z0-9_]{1,20}$/;
const MAX_TOPICS = 8;
const MAX_LINES = 8;
const MAX_LINE_LENGTH = 200;
const MAX_URL_LENGTH = 500;
const MAX_SHOWN_URL_LENGTH = 60;
const COMMAND_TIMEOUT_MS = 15000;
const INSTALL_RETRY_MS = 60000;
const FIRST_SCAN_MS = 60000;
const SCAN_INTERVAL_MS = 600000;



const BUILT_IN = [
  {
    id: 'usbmode', needs: 'USB_Mode_Version_2', panels: ['prjUSB_widget_disabled', 'prjUSB_widget_enabled'],
    title: { en: 'Meeting on my laptop', de: 'Meeting am Laptop' },
    lines: {
      en: [
        'Connect your laptop to the HDMI and USB cable of the room, then tap \'Meeting on my laptop\' on the home screen.',
        'In the app on your laptop (Zoom, Teams, ...) choose the USB camera and the USB microphone of the room. The sound plays on the room display.',
        'When you are done, tap \'End laptop mode\'.'
      ],
      de: [
        'Verbinden Sie Ihren Laptop mit dem HDMI- und dem USB-Kabel des Raums und tippen Sie auf dem Startbildschirm auf \'Meeting am Laptop\'.',
        'Wählen Sie in der App auf Ihrem Laptop (Zoom, Teams, ...) die USB-Kamera und das USB-Mikrofon des Raums. Der Ton kommt über das Raumdisplay.',
        'Zum Beenden tippen Sie auf \'Laptop-Modus beenden\'.'
      ]
    }
  },
  {
    id: 'zoom', needs: 'Join_Zoom', panels: ['prjZOOM_join'],
    title: { en: 'Join a Zoom meeting', de: 'Zoom-Meeting beitreten' },
    lines: {
      en: [
        'Tap \'Join Zoom\' on the home screen.',
        'Enter the meeting ID and, if asked, the passcode.',
        'Follow the steps on the screen to connect.'
      ],
      de: [
        'Tippen Sie auf dem Startbildschirm auf \'Zoom beitreten\'.',
        'Geben Sie die Meeting-ID und, falls verlangt, den Kenncode ein.',
        'Folgen Sie den Schritten auf dem Bildschirm, um die Verbindung herzustellen.'
      ]
    }
  },
  {
    id: 'sip', needs: 'SIP_Join', panels: ['prjSIP_join'],
    title: { en: 'Join a SIP meeting', de: 'SIP-Meeting beitreten' },
    lines: {
      en: [
        "Tap 'Other meeting (SIP)' on the home screen and choose the service if you are asked (e.g. DFNconf).",
        'Enter the meeting number from your invitation.',
        'Enter the PIN if you have one, or leave it empty. It is sent by itself once the call is connected.'
      ],
      de: [
        "Tippen Sie auf dem Startbildschirm auf 'Anderes Meeting (SIP)' und wählen Sie den Dienst, falls gefragt (z. B. DFNconf).",
        'Geben Sie die Meeting-Nummer aus Ihrer Einladung ein.',
        'Geben Sie die PIN ein, falls Sie eine haben, oder lassen Sie das Feld leer. Sie wird nach dem Verbindungsaufbau automatisch gesendet.'
      ]
    }
  },
  {
    id: 'report', needs: 'Help_Button', panels: ['prjHELP_panel'],
    title: { en: 'Report a problem', de: 'Problem melden' },
    lines: {
      en: [
        'If something does not work, tap \'Request help\' on the home screen.',
        'Choose what is wrong and send the request.'
      ],
      de: [
        'Wenn etwas nicht funktioniert, tippen Sie auf dem Startbildschirm auf \'Hilfe anfordern\'.',
        'Wählen Sie aus, was nicht funktioniert, und senden Sie die Meldung ab.'
      ]
    }
  },
  {
    id: 'reset', needs: 'Room_Reset',
    title: { en: 'After the meeting', de: 'Nach dem Meeting' },
    lines: {
      en: [
        'End the call and unplug your laptop.',
        'The room resets itself after the meeting.'
      ],
      de: [
        'Beenden Sie den Anruf und trennen Sie Ihren Laptop.',
        'Der Raum setzt sich nach dem Meeting selbst zurück.'
      ]
    },
    extra: {
      panel: 'prjRR_panel',
      lines: {
        en: ['The button \'Reset room\' on the home screen does this by hand.'],
        de: ['Die Taste \'Raum zurücksetzen\' auf dem Startbildschirm macht das von Hand.']
      }
    }
  },
  {
    id: 'laptop',
    title: { en: 'Laptop / HDMI', de: 'Laptop / HDMI' },
    lines: {
      en: [
        'Connect your laptop with the HDMI cable of the room.',
        'Wait a few seconds for the picture. Share it with \'Share\' on the touch panel if it does not appear by itself.',
        'No picture? Check the cable and the display settings of your laptop.'
      ],
      de: [
        'Verbinden Sie Ihren Laptop mit dem HDMI-Kabel des Raums.',
        'Warten Sie einige Sekunden auf das Bild. Teilen Sie es mit \'Teilen\' auf dem Touch-Panel, falls es nicht von selbst erscheint.',
        'Kein Bild? Prüfen Sie das Kabel und die Anzeigeeinstellungen Ihres Laptops.'
      ]
    }
  }
];

const isText = (value) => typeof value === 'string' && value.trim() !== '';

function pickText(map, lang) {
  const other = lang === 'de' ? 'en' : 'de';
  return isText(map[lang]) ? map[lang] : (isText(map[other]) ? map[other] : '');
}

function pickLines(topic, lang) {
  const other = lang === 'de' ? 'en' : 'de';
  return topic.lines[lang].length > 0 ? topic.lines[lang] : topic.lines[other];
}

function validUrl(url) {
  if (typeof url !== 'string' || url.length > MAX_URL_LENGTH || /\s/.test(url)) {
    return false;
  }
  const match = /^https:\/\/([^/?#]*)/i.exec(url);
  if (!match || match[1].includes('@')) {
    return false;
  }
  const [host, port, ...more] = match[1].split(':');
  return host !== '' && more.length === 0 && (port === undefined || /^\d{1,5}$/.test(port));
}

function shortUrl(url) {
  const chars = Array.from(String(url).replace(/^https:\/\//i, ''));
  return chars.length > MAX_SHOWN_URL_LENGTH ? `${chars.slice(0, MAX_SHOWN_URL_LENGTH - 1).join('')}…` : chars.join('');
}

function cleanLines(raw, state) {
  const lines = [];
  for (const entry of Array.isArray(raw) ? raw : []) {
    if (!isText(entry)) {
      state.dropped = true;
      continue;
    }
    const text = entry.trim();
    if (lines.length >= MAX_LINES) {
      state.cut = true;
      continue;
    }
    if (text.length > MAX_LINE_LENGTH) {
      state.cut = true;
    }
    lines.push(text.slice(0, MAX_LINE_LENGTH));
  }
  return lines;
}

function checkTopic(raw, index, log) {
  const where = `topics[${index}]`;
  if (!isPlainObject(raw)) {
    log.warn({ 'Message': `${where} must be an object, it is skipped`, 'Associated_Function': 'checkTopic()' });
    return undefined;
  }
  if (typeof raw.id !== 'string' || !ID_REGEX.test(raw.id)) {
    log.warn({ 'Message': `${where}: the id "${raw.id}" is not valid (1 to 20 characters of a-z, 0-9 and _), the topic is skipped`, 'Associated_Function': 'checkTopic()' });
    return undefined;
  }
  const titles = isPlainObject(raw.title) ? raw.title : {};
  if (!isText(titles.en) && !isText(titles.de)) {
    log.warn({ 'Message': `${where} ("${raw.id}") has no title in title.en or title.de, it is skipped`, 'Associated_Function': 'checkTopic()' });
    return undefined;
  }
  const state = { cut: false, dropped: false };
  const given = isPlainObject(raw.lines) ? raw.lines : {};
  const lines = { en: cleanLines(given.en, state), de: cleanLines(given.de, state) };
  if (lines.en.length === 0 && lines.de.length === 0) {
    log.warn({ 'Message': `${where} ("${raw.id}") has no lines in lines.en or lines.de, it is skipped`, 'Associated_Function': 'checkTopic()' });
    return undefined;
  }
  if (state.cut || state.dropped) {
    log.warn({
      'Message': `Topic "${raw.id}": at most ${MAX_LINES} lines of ${MAX_LINE_LENGTH} characters are shown, longer text is cut and entries that are not text are left out`,
      'Associated_Function': 'checkTopic()'
    });
  }
  const topic = { id: raw.id, title: { en: isText(titles.en) ? titles.en.trim() : '', de: isText(titles.de) ? titles.de.trim() : '' }, lines };
  if (raw.url !== undefined && raw.url !== '') {
    if (validUrl(raw.url)) {
      topic.url = raw.url;
    } else {
      log.warn({
        'Message': `Topic "${raw.id}": url is not valid (https only, at most ${MAX_URL_LENGTH} characters, no spaces), the guide button is left out`,
        'Associated_Function': 'checkTopic()'
      });
    }
  }
  if (raw.webViewTarget !== undefined) {
    if (TARGETS.includes(raw.webViewTarget)) {
      topic.webViewTarget = raw.webViewTarget;
    } else {
      log.warn({
        'Message': `Topic "${raw.id}": webViewTarget is not valid ('', 'Controller' or 'OSD'), the global one is used`,
        'Associated_Function': 'checkTopic()'
      });
    }
  }
  return topic;
}

function contactTopic(contact, log) {
  if (!isPlainObject(contact)) {
    log.warn({ 'Message': 'contact must be an object, the topic "Who to call" is left out', 'Associated_Function': 'contactTopic()' });
    return undefined;
  }
  const hours = isPlainObject(contact.hours) ? contact.hours : {};
  const field = (name, value) => {
    if (value !== undefined && typeof value !== 'string') {
      log.warn({ 'Message': `contact.${name} must be text, it is left out`, 'Associated_Function': 'contactTopic()' });
    }
    return isText(value) ? value.trim() : '';
  };
  const name = field('name', contact.name);
  const phone = field('phone', contact.phone);
  const email = field('email', contact.email);
  const hoursEn = field('hours.en', hours.en);
  const hoursDe = field('hours.de', hours.de);
  if (!name && !phone && !email && !hoursEn && !hoursDe) {
    return undefined;
  }
  const labels = {
    en: { name: 'Contact', phone: 'Phone', email: 'E-mail', hours: 'Hours' },
    de: { name: 'Ansprechpartner', phone: 'Telefon', email: 'E-Mail', hours: 'Erreichbar' }
  };
  const build = (lang, hours) => [['name', name], ['phone', phone], ['email', email], ['hours', hours]]
    .filter(([, value]) => value !== '').map(([key, value]) => `${labels[lang][key]}: ${value}`);
  const state = { cut: false, dropped: false };
  const lines = { en: cleanLines(build('en', hoursEn || hoursDe), state), de: cleanLines(build('de', hoursDe || hoursEn), state) };
  if (state.cut) {
    log.warn({ 'Message': `Topic "contact": lines are cut after ${MAX_LINE_LENGTH} characters`, 'Associated_Function': 'contactTopic()' });
  }
  return { id: 'contact', title: { en: 'Who to call', de: 'Wen anrufen' }, lines };
}

function prepareTopics(config, log) {
  const admin = [];
  const seen = [];
  (Array.isArray(config.topics) ? config.topics : []).forEach((raw, index) => {
    if (index >= MAX_TOPICS) {
      if (index === MAX_TOPICS) {
        log.warn({ 'Message': `topics holds more than ${MAX_TOPICS} entries, the rest is skipped`, 'Associated_Function': 'prepareTopics()' });
      }
      return;
    }
    const topic = checkTopic(raw, index, log);
    if (!topic) {
      return;
    }
    if (seen.includes(topic.id)) {
      log.warn({ 'Message': `topics[${index}]: the id "${topic.id}" is used twice, the topic is skipped`, 'Associated_Function': 'prepareTopics()' });
      return;
    }
    seen.push(topic.id);
    admin.push(topic);
  });
  return { admin, contact: config.builtInTopics ? contactTopic(config.contact, log) : undefined };
}

function buildTopics({ config, prepared, installed, log, quiet = false }) {
  const hidden = config.hideTopics;
  const admin = prepared.admin;

  let builtIn = [];
  if (config.builtInTopics) {
    builtIn = BUILT_IN
      .filter((topic) => !topic.needs || (installed.macros.includes(topic.needs) && (!topic.panels || topic.panels.some((id) => installed.panels.includes(id)))))
      .map((topic) => {
        const more = topic.extra && installed.panels.includes(topic.extra.panel) ? topic.extra.lines : { en: [], de: [] };
        return { id: topic.id, title: topic.title, lines: { en: topic.lines.en.concat(more.en), de: topic.lines.de.concat(more.de) } };
      });
    if (prepared.contact) {
      builtIn.push(prepared.contact);
    }
    builtIn = builtIn.filter((topic) => !hidden.includes(topic.id));
  }
  const replaced = builtIn.map((topic) => admin.find((own) => own.id === topic.id) || topic);
  const added = admin.filter((own) => !builtIn.some((topic) => topic.id === own.id));
  const room = MAX_TOPICS - admin.length;
  if (replaced.length + added.length > MAX_TOPICS && !quiet) {
    log.warn({ 'Message': `At most ${MAX_TOPICS} topics fit, only the first ${room} built-in topics are shown`, 'Associated_Function': 'buildTopics()' });
  }
  let free = room;
  return replaced.filter((topic) => admin.includes(topic) || free-- > 0).concat(added);
}


async function readActiveMacros() {
  const answer = await attempt('readActiveMacros()', 'Listing the macros', () => withTimeout(xapi.Command.Macros.Macro.Get(), COMMAND_TIMEOUT_MS, 'Macros Macro Get'));
  if (!answer) {
    return undefined;
  }
  return [].concat(answer.Macro || [])
    .filter((macro) => isPlainObject(macro) && typeof macro.Name === 'string' && String(macro.Active).toLowerCase() !== 'false')
    .map((macro) => macro.Name);
}

async function readPanelIds() {
  const answer = await attempt('readPanelIds()', 'Listing the panels', () => withTimeout(xapi.Command.UserInterface.Extensions.List(), COMMAND_TIMEOUT_MS, 'UserInterface Extensions List'));
  return answer === undefined ? undefined : collectPanelIds(answer);
}

const PANEL_ORDER = {
  GUIDE: 8};


function createHelpPanel({ web, widgets, kit, storage, i18n, log }) {
  let topics = [];
  const registered = new Set();
  let installTimer;
  let ownPageOpen = false;
  let panelDirty = false;
  let tail = Promise.resolve();

  function xml() {
    const pages = topics.map((topic) => {
      const rows = pickLines(topic, i18n.lang()).map((line, index) => kit.row({
        widgets: [kit.text({ id: `${TEXT_PREFIX}${topic.id}_${index + 1}`, text: line })]
      }));
      if (topic.url && config.showUrl) {
        rows.push(kit.row({ widgets: [kit.text({ id: `${TEXT_PREFIX}${topic.id}${URL_TEXT_SUFFIX}`, text: shortUrl(topic.url) })] }));
      }
      if (topic.url && web.display) {
        const buttons = [kit.button({ id: GUIDE_PREFIX + topic.id, text: i18n.t('openGuide') })];
        if (web.clear) {
          buttons.push(kit.button({ id: CLOSE_PREFIX + topic.id, text: i18n.t('closeGuide') }));
        }
        rows.push(kit.row({ widgets: buttons }));
      }
      return kit.page({ id: PAGE_PREFIX + topic.id, name: pickText(topic.title, i18n.lang()), rows });
    });
    return kit.panel({ id: PANEL_ID, name: i18n.t('panelName'), location: config.location, icon: 'Info', order: PANEL_ORDER.GUIDE, pages });
  }

  const target = (topic) => {
    const wanted = topic && topic.webViewTarget !== undefined ? topic.webViewTarget : config.webViewTarget;
    return wanted ? { Target: wanted } : {};
  };

  async function installNow() {
    if (topics.length === 0) {
      log.warn({ 'Message': 'No topic is left, so no panel is installed', 'Associated_Function': 'install()' });
      if ((await listPanelIds()).includes(PANEL_ID)) {
        await removePanel(PANEL_ID);
      }
      return;
    }
    const { ok } = await installPanel({ id: PANEL_ID, xml: xml(), storage, log });
    clearTimeout(installTimer);
    installTimer = undefined;
    if (!ok) {
      log.warn({ 'Message': `The panel could not be installed, trying again in ${INSTALL_RETRY_MS / 1000} s`, 'Associated_Function': 'install()' });
      installTimer = setTimeout(() => { installTimer = undefined; install(); }, INSTALL_RETRY_MS);
    }
  }

  function install() {
    if (ownPageOpen) {
      panelDirty = true;
      return Promise.resolve();
    }
    panelDirty = false;
    tail = tail.then(installNow).catch((e) => log.error({ 'Error': e, 'Message': 'Installing the help panel failed', 'Associated_Function': 'install()' }));
    return tail;
  }

  const display = (entry) => attempt('openGuide()', 'Opening the guide', () => withTimeout(
    xapi.Command.UserInterface.WebView.Display({ Url: entry.url, ...target(entry) }), COMMAND_TIMEOUT_MS, 'WebView Display'));

  const clear = (entry) => attempt('closeGuide()', 'Closing the guide', () => withTimeout(
    xapi.Command.UserInterface.WebView.Clear(target(entry)), COMMAND_TIMEOUT_MS, 'WebView Clear'));

  function register(list) {
    for (const topic of list) {
      if (!topic.url || !web.display || registered.has(topic.id)) {
        continue;
      }
      registered.add(topic.id);
      const current = () => topics.find((entry) => entry.id === topic.id) || {};
      widgets.on(GUIDE_PREFIX + topic.id, (event) => (event.Type === 'clicked' && current().url ? display(current()) : undefined));
      if (web.clear) {
        widgets.on(CLOSE_PREFIX + topic.id, (event) => (event.Type === 'clicked' ? clear(current()) : undefined));
      }
    }
  }

  function setTopics(list) {
    topics = list;
    register(list);
    return install();
  }

  function flushDirty() {
    if (panelDirty && !ownPageOpen) {
      install();
    }
  }

  function start(list) {
    listen(xapi.Event, ['UserInterface', 'Extensions', 'Event', 'PageOpened'], (event) => {
      ownPageOpen = Boolean(event) && String(event.PageId).startsWith(PAGE_PREFIX);
      flushDirty();
    }, log);
    listen(xapi.Event, ['UserInterface', 'Extensions', 'Event', 'PageClosed'], (event) => {
      if (event && String(event.PageId).startsWith(PAGE_PREFIX)) {
        ownPageOpen = false;
        flushDirty();
      }
    }, log);
    i18n.onChange(() => install());
    return setTopics(list);
  }

  return { start, setTopics };
}


const log = createLogger(macroName);

function checkConfig() {
  const warn = configWarn(log);
  checkOneOf(config, 'location', LOCATIONS, 'HomeScreen', warn);
  checkFlags(config, [['builtInTopics', true]], warn);
  if (!Array.isArray(config.hideTopics) || config.hideTopics.some((id) => typeof id !== 'string')) {
    log.warn({ 'Message': 'hideTopics must be a list of ids, no topic is hidden', 'Associated_Function': 'checkConfig()' });
    config.hideTopics = [];
  }
  if (!Array.isArray(config.topics)) {
    log.warn({ 'Message': 'topics must be a list, no own topics are used', 'Associated_Function': 'checkConfig()' });
    config.topics = [];
  }
  checkFlags(config, [['showUrl', true]], warn);
  if (!TARGETS.includes(config.webViewTarget)) {
    log.warn({ 'Message': `webViewTarget "${config.webViewTarget}" is not valid, the device default is used`, 'Associated_Function': 'checkConfig()' });
    config.webViewTarget = '';
  }
  checkLanguageAndTexts(config, warn);
}

async function webViewSupport(capabilities) {
  const display = await capabilities.probeCommand('UserInterface WebView Display', { fallback: false });
  if (!display.value || !display.definitive) {
    return { display: false, clear: false };
  }
  if (await getConfig('WebEngine Mode', 'webViewSupport()') === 'Off') {
    log.info({ 'Message': 'WebEngine Mode is Off, the guide buttons are left out' });
    return { display: false, clear: false };
  }
  return { display: true, clear: await capabilities.hasCommand('UserInterface WebView Clear', { fallback: false }) };
}

async function init() {
  checkConfig();
  const storage = createStorage({ storageMacro: STORAGE_MACRO, template: STORAGE_TEMPLATE, localScript: macroName, logValues: false });
  try {
    await storage.memoryInit();
  } catch (e) {
    log.error({ 'Error': e, 'Message': `${STORAGE_MACRO} is not available, the panel is saved on every start`, 'Associated_Function': 'init()' });
  }
  const i18n = createI18n({ texts, overrides: config.texts, language: config.language });
  await i18n.init();
  const widgets = createWidgets({ log });
  widgets.start();

  const prepared = prepareTopics(config, log);
  const look = async (quiet) => {
    const macros = config.builtInTopics ? await readActiveMacros() : [];
    const panels = config.builtInTopics ? await readPanelIds() : [];
    if (!quiet || (macros && panels)) {
      return buildTopics({ config, prepared, installed: { macros: macros || [], panels: panels || [] }, log, quiet });
    }
    return undefined;
  };
  const topics = await look(false);
  const web = topics.some((topic) => topic.url) ? await webViewSupport(createCapabilities()) : { display: false, clear: false };
  const help = createHelpPanel({ web, widgets, kit: createPanelKit(PREFIX), storage, i18n, log });
  await help.start(topics);

  let known = JSON.stringify(topics);
  const recheck = guarded(log, 'Looking for the macros again', async () => {
    const next = await look(true);
    if (next && JSON.stringify(next) !== known) {
      known = JSON.stringify(next);
      await help.setTopics(next);
    }
  });
  setTimeout(() => {
    recheck();
    setInterval(recheck, SCAN_INTERVAL_MS);
  }, FIRST_SCAN_MS);
}

init().catch((e) => log.error({ 'Error': e, 'Message': 'Quick_Help stopped working (fail-safe)', 'Associated_Function': 'init()' }));
