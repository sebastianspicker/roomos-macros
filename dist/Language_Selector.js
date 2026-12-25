/********************************************************
Language_Selector 1-1-0

Adds a button to the home screen that lists the languages of the device in their own language and switches the
UI language (Config UserInterface Language) with one tap. Optional: a confirmation, closing the panel after the
selection, and a revert to a default language on standby, halfwake, at the end of a call or some minutes after
the last selection. English and German texts.

Changelog
1-1-0  The file holds no comments any more outside this header and the settings (smaller); The log says how to repair
       a damaged storage macro; A device that does not answer the language read no longer stops the start; the storage
       is also created when the list of macros failed at the start; a panel is saved again when its hash could not be
       stored; The button is named in both languages; a fixed place among the buttons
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

const texts = {
  en: {
    panelName: 'Language / Sprache',
    confirmTitle: 'Change language',
    confirmText: 'Change the language to {language}?',
    ok: 'OK',
    cancel: 'Cancel',
    alertTitle: 'Language',
    failedText: 'The language could not be changed to {language}. This device may not support it.'
  },
  de: {
    panelName: 'Sprache / Language',
    confirmTitle: 'Sprache ändern',
    confirmText: 'Sprache auf {language} umstellen?',
    ok: 'OK',
    cancel: 'Abbrechen',
    alertTitle: 'Sprache',
    failedText: 'Die Sprache konnte nicht auf {language} umgestellt werden. Möglicherweise unterstützt dieses Gerät sie nicht.'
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


const macroName = detectMacroName('Language_Selector');

const STORAGE_MACRO = 'Language_Selector_Storage';
const STORAGE_TEMPLATE = `var memory = {
	"./_$Info": "Storage of the Language_Selector macro, do not edit"
}`;

const PREFIX = 'prjLANG_';
const PANEL_ID = 'prjLANG_panel';
const PAGE_ID = 'prjLANG_page';
const WIDGET_LIST = 'prjLANG_list';
const CONFIRM_FEEDBACK = 'prjLANG_confirm';

const DEFAULT_KEY = 'defaultLanguage';
const DEADLINE_KEY = 'revertAt';
const COMMAND_TIMEOUT_MS = 15000;
const TRANSITION_TIMEOUT_MS = 60000;
const CONFIRM_SECONDS = 30;
const CONFIRM_GRACE_SECONDS = 5;
const INSTALL_RETRY_MS = 60000;
const REVERT_RETRY_MS = 60000;
const REVERT_MAX_ATTEMPTS = 3;
const RESYNC_MS = 2000;
const RESYNC_MAX = 8;
const MAX_REVERT_MINUTES = 10080;
const LOCATIONS = ['HomeScreen', 'HomeScreenAndCallControls', 'CallControls', 'ControlPanel', 'Hidden'];
const ICON_REGEX = /^[A-Za-z0-9_.#-]+$/;


const LANGUAGE_PATH = 'UserInterface Language';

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

const columnsFor = (count) => (count > 4 ? 2 : 1);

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

const literalSpace = (space) => (space && space.type === 'Literal' ? space : undefined);

function readLanguage() {
  return attempt('readLanguage()', `Reading "${LANGUAGE_PATH}"`, () => withTimeout(configNode(LANGUAGE_PATH).get(), COMMAND_TIMEOUT_MS, LANGUAGE_PATH));
}

function setLanguage(value) {
  return attempt('setLanguage()', `Setting "${LANGUAGE_PATH}" to "${value}"`, async () => {
    await withTimeout(configNode(LANGUAGE_PATH).set(value), COMMAND_TIMEOUT_MS, `Config ${LANGUAGE_PATH}`);
    return true;
  }).then(Boolean);
}

const PANEL_ORDER = {
  LANGUAGE: 11};


const confirmFeedback = (language) => `${CONFIRM_FEEDBACK}_${language}`;

function createSelector({ widgets, kit, storage, i18n, languages, queue, onSelected, onLanguage, log }) {
  let current;
  let installed = false;
  let ownPageOpen = false;
  let panelDirty = false;
  let installTimer;
  let pending;
  let pendingTimer;
  let selectionTicket = 0;
  let shown;
  let resyncTimer;
  let resyncTries = 0;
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
      order: PANEL_ORDER.LANGUAGE,
      pages: [kit.page({ id: PAGE_ID, name, rows: [kit.row({ widgets: [list] })] })]
    });
  }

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

  function sync() {
    return enqueue(async () => {
      if (installed) {
        await showCurrent();
      }
    });
  }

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

  async function closeOwnPanel() {
    if (!ownPageOpen) {
      return;
    }
    ownPageOpen = false;
    await attempt('closeOwnPanel()', 'Closing the language panel', () => withTimeout(xapi.Command.UserInterface.Extensions.Panel.Close(), COMMAND_TIMEOUT_MS, 'Panel Close'));
    flushDirty();
  }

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
      await sync();
    }
  }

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

  function listen(root, path, handler) {
    try {
      path.reduce((node, part) => node[part], root).on(handler);
    } catch (e) {
      log.warn({ 'Error': e, 'Message': `Cannot watch ${path.join(' ')}`, 'Associated_Function': 'listen()' });
    }
  }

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


function storedLanguage(stored) {
  if (typeof stored === 'string' && stored !== '') {
    return stored;
  }
  return isPlainObject(stored) && typeof stored.language === 'string' && stored.language !== '' ? stored.language : undefined;
}

function storeDefault({ language, storage, log }) {
  return storage.write(DEFAULT_KEY, { language, capturedAt: Date.now() }).then(
    () => log.info({ 'Message': `The default language "${language}" is stored` }),
    (e) => log.error({ 'Error': e, 'Message': 'The default language could not be stored, it is used for this run', 'Associated_Function': 'storeDefault()' })
  );
}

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

  async function attemptRevert(reason, tryNumber, byDeadline) {
    const language = target;
    const current = language === undefined ? undefined : await getCurrent();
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

  function run(reason, tryNumber, byDeadline) {
    return queue.queueTransition('Reverting the language', () => attemptRevert(reason, tryNumber, byDeadline))
      .catch((e) => log.error({ 'Error': e, 'Message': 'The revert failed', 'Associated_Function': 'revert()' }));
  }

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
    at = Math.min(at, Date.now() + config.revert.afterMinutes * 60000);
    if (at > Date.now()) {
      arm(at);
    } else if (state.calls > 0) {
      postponed = true;
    } else {
      trigger('The time since the last selection ended while the macro was not running', true);
    }
  }

  function listen(path, handler) {
    try {
      path.reduce((node, part) => node[part], xapi.Status).on(handler);
    } catch (e) {
      log.warn({ 'Error': e, 'Message': `Cannot watch Status ${path.join(' ')}`, 'Associated_Function': 'listen()' });
    }
  }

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


const log = createLogger(macroName);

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
    if ((await listPanelIds()).includes(PANEL_ID)) {
      await removePanel(PANEL_ID);
    }
    return;
  }

  const queue = createTransitionQueue({ timeoutMs: TRANSITION_TIMEOUT_MS, logDetails: { 'Macro': macroName, 'Associated_Function': 'queueTransition()' } });
  let revert = undefined;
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
  const getCurrent = async () => (await readLanguage()) ?? selector.getCurrent();
  revert = createRevert({ defaultLanguage: resolved.language, getCurrent, setLanguage, queue, storage, onTrigger: selector.cancelPending, log });
  capture = resolved.capture;
  adopt(selector.getCurrent());
  await revert.start();
  await selector.install();
}

init().catch((e) => log.error({ 'Error': e, 'Message': 'Language_Selector stopped working (fail-safe), the language of the device is unchanged', 'Associated_Function': 'init()' }));
