/********************************************************
Image_Tuning 1-0-4

A panel for the image settings of the cameras: spinners for saturation, exposure, brightness, white balance and gamma
with Auto toggles where the camera has an automatic mode, backlight compensation, black and white, looks of the
administrator and of the users, a reset to the values of the first start and an optional reset on standby.
Every setting is found on the device (xapi.doc); one or more cameras. English and German texts.

Changelog
1-0-4  A value whose write and read-back both failed shows as unknown and can be set again
1-0-3  A failed first panel save is tried again after a minute; after a baseline read error Reset reads it again (or says it failed)
1-0-2  When xapi.doc does not answer, the panel of an earlier start is kept and the cameras are looked up again
1-0-1  Internal: tuning engine moved into shared modules (no change in behaviour)
1-0-0  First version

Requires RoomOS 11.28+

Based on the 'Instacam' sample from CiscoDevNet/roomdevices-macros-samples,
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
   Image_Tuning_Storage
   - Image_Tuning_Storage is created automatically when this script loads
   - It holds the hash of the saved panel, the baseline (the values of the first start), the saturation before
     black and white and the looks the users saved
********************************************************/
import xapi from 'xapi';

//Configuration that is edited on the device
//[Image_Tuning Configuration Start]************************/
const config = {
  // Where the panel button is shown: 'HomeScreen', 'HomeScreenAndCallControls', 'CallControls', 'ControlPanel' or 'Hidden'
  location: 'ControlPanel',

  // Icon of the panel button. The name must be an icon that RoomOS has built in (for example 'Lightbulb', 'Camera', 'Sliders')
  icon: 'Lightbulb',

  // The settings on the panel, in this order (any of 'ColorSaturation', 'ExposureCompensation', 'Brightness', 'Whitebalance',
  // 'Gamma', 'Backlight'). A setting the camera does not have is left out
  settings: ['ColorSaturation', 'ExposureCompensation', 'Brightness', 'Whitebalance', 'Gamma', 'Backlight'],

  // The camera ids to tune, for example ['1', '2']. [] means every connected camera
  cameras: [],

  // Configuration paths that replace the ones the macro finds, per setting; {n} is the camera id, e.g.
  // paths: { ColorSaturation: 'Cameras Camera {n} ColorSaturation Level' }. The device must document the path (value space)
  paths: {},

  // Looks of the administrator, at most 6, each with a button on the page "Looks", e.g.
  // looks: [{ name: { en: 'Bright', de: 'Hell' }, values: { Brightness: 24, Gamma: 'Auto', Backlight: 'On' } }]
  // A level is a number or a value of the device, 'Auto' switches the automatic mode on; Backlight is 'On' or 'Off'
  looks: [],

  // How many looks the users can save on the panel (0 to 6), kept in Image_Tuning_Storage
  userLooks: 3,

  // true: when the device goes into standby, every camera goes back to the values it had at the first start of this macro
  resetOnStandby: true,

  // 'auto' follows the device UI language (German -> 'de', anything else -> 'en'); 'en' or 'de' forces one
  language: 'auto',

  // Overrides of single texts (keys: see the README), e.g.
  // texts: { en: { panelName: 'Picture' }, de: { panelName: 'Bild' } }
  texts: { en: {}, de: {} }
};
//[Image_Tuning Configuration End]************************/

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

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

function onOff(bool) {
  return bool ? 'on' : 'off';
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

//Whether xapi.doc answers at all (asked with a path every device has); a doc error other than "no such path" or a timeout means no
async function docUsable() {
  if (typeof xapi.doc !== 'function') {
    return false;
  }
  try {
    await doc('Configuration Audio DefaultVolume');
    return true;
  } catch (e) {
    return isMissing(e);
  }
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

//Registering listeners so that an unknown path or a failing handler never stops the macro

//root: xapi.Status or xapi.Event, path: ['Standby', 'State']
function listen(root, path, handler, log) {
  try {
    path.reduce((node, part) => node[part], root).on(handler);
  } catch (e) {
    log.warn({ 'Error': e, 'Message': `Cannot watch ${path.join(' ')}`, 'Associated_Function': 'listen()' });
  }
}

//Values of a value space of xapi.doc (Integer min/max or Literal values): keeping, reading and stepping them

//A value as the macro keeps it: a number for an Integer space, else a text; undefined when there is none
function normalize(space, value) {
  if (value === undefined || value === null || String(value).trim() === '') {
    return undefined;
  }
  if (space && space.type === 'Integer') {
    const number = Number(value);
    return isFinite(number) ? number : undefined;
  }
  return String(value);
}

//Config <path>, or read() for a setting read elsewhere (a status)
function readPath(path, timeoutMs, read) {
  return withTimeout(Promise.resolve().then(() => (read ? read() : configNode(path).get())), timeoutMs, read ? path : `Config ${path}`);
}

//The value one step up (direction 1) or down (-1), at most the limit; undefined when the current value is unknown.
//Integer: a step of 1 for a span up to 40, else a twentieth of the span; Literal: the next value of the list
function stepValue(space, value, direction) {
  if (space.type === 'Integer') {
    if (typeof value !== 'number') {
      return undefined;
    }
    const span = space.max - space.min;
    const step = span <= 40 ? 1 : Math.ceil(span / 20);
    return clamp(value + direction * step, space.min, space.max);
  }
  const at = space.values.indexOf(value);
  return at < 0 ? undefined : space.values[clamp(at + direction, 0, space.values.length - 1)];
}

//The middle of an Integer space
const middleOf = (space) => Math.round((space.min + space.max) / 2);

//One write at a time; a path that still waits gets the newer value in place (it keeps its position), so the last value wins

//onFailure(path) runs after a write failed (the value is not secret, so the path and the value are logged)
function createWriter({ log, onFailure, timeoutMs }) {
  //[{ path, value, write }] in write order
  const pending = [];
  let current;
  let running = false;

  async function run() {
    running = true;
    while (pending.length > 0) {
      const { path, value, write } = pending.shift();
      current = path;
      let ok = true;
      try {
        await withTimeout(Promise.resolve().then(() => (write ? write(value) : configNode(path).set(value))), timeoutMs, write ? path : `Config ${path}`);
      } catch (e) {
        ok = false;
        log.warn({ 'Error': e, 'Message': `Setting "${path}" to ${JSON.stringify(value)} failed, the value is read again`, 'Associated_Function': 'write()' });
      }
      current = undefined;
      if (!ok) {
        try {
          onFailure(path);
        } catch (e) {
          log.error({ 'Error': e, 'Message': 'Handling a failed write failed', 'Associated_Function': 'write()' });
        }
      }
    }
    running = false;
  }

  //ahead: a waiting path this write must come before (a Mode before its Level); write(value) replaces Config <path> set
  //(then path is any name, e.g. 'command:NoiseRemoval')
  function enqueue(path, value, ahead, write) {
    const waiting = pending.find((entry) => entry.path === path);
    if (waiting) {
      waiting.value = value;
      waiting.write = write;
    } else {
      const at = ahead === undefined ? -1 : pending.findIndex((entry) => entry.path === ahead);
      pending.splice(at < 0 ? pending.length : at, 0, { path, value, write });
    }
    if (!running) {
      run().catch((e) => log.error({ 'Error': e, 'Message': 'The write queue failed', 'Associated_Function': 'enqueue()' }));
    }
  }

  //true while a write of the path waits or runs: a value read now may be older than the one being written
  const busy = (path) => current === path || pending.some((entry) => entry.path === path);

  return { enqueue, busy };
}

//The engine of a tuning panel: values of groups of settings (a camera), writes, baseline, reset, standby, looks

//groups: [{ id, settings }], a setting { key, kind: 'level' | 'toggle' | 'choice', path, space, read?, write? } (they replace Config
//get and set). storage: undefined keeps the baseline for this run only. onChange(id) after a value changed; messages: { standby(id,
//count), readFailed }. hooks (optional; ops [{ path, value, ahead? }]): pathsOf(setting) [{ path, space, read?, write? }] in read
//order, levelOps / entryOps(setting, value, valueOf), captureValue(setting, valueOf), resetOps(setting, baselineOf(path)),
//remembered(id, path) (a baseline value instead of the current one), beforeBaseline(), onHandChange(id, setting), onReset(id, count)
function createTuningState({ groups, storage, log, timeoutMs, baselineKey, onChange, onWriteFailed, messages, hooks = {} }) {
  const pathsOf = hooks.pathsOf || ((setting) => [setting]);
  const levelOps = hooks.levelOps || ((setting, value) => [{ path: setting.path, value }]);
  const entryOps = hooks.entryOps || levelOps;
  const captureValue = hooks.captureValue || ((setting, valueOf) => valueOf(setting.path));
  const resetOps = hooks.resetOps || ((setting, baselineOf) => {
    const value = baselineOf(setting.path);
    return value === undefined ? [] : [{ path: setting.path, value }];
  });
  const call = (name, ...args) => (hooks[name] ? hooks[name](...args) : undefined);

  //path -> the value; a change is shown at once, the write follows
  const values = new Map();
  //path -> { space, owner, read, write }
  const entries = new Map();
  //group id -> { path: value } of the first start
  let baseline = {};
  //true after a baseline read failed (not NOT_FOUND): the baseline of this run holds current values, a reset reads it again first
  let baselineUnsure = false;

  for (const group of groups) {
    for (const setting of group.settings) {
      for (const { path, space, read, write } of pathsOf(setting)) {
        entries.set(path, { space, owner: group.id, read, write });
      }
    }
  }

  const valueOf = (path) => values.get(path);
  const groupOf = (id) => groups.find((group) => group.id === id);
  const settingOf = (id, key) => {
    const group = groupOf(id);
    return group ? group.settings.find((setting) => setting.key === key) : undefined;
  };
  const groupPaths = (group) => group.settings.reduce((list, setting) => list.concat(pathsOf(setting).map((entry) => entry.path)), []);

  function changed(id) {
    try {
      onChange(id);
    } catch (e) {
      log.error({ 'Error': e, 'Message': 'Showing a value failed', 'Associated_Function': 'changed()' });
    }
  }

  async function readOne(path) {
    try {
      const entry = entries.get(path);
      const value = normalize(entry.space, await readPath(path, timeoutMs, entry.read));
      if (value === undefined) {
        throw new Error('no value');
      }
      return value;
    } catch (e) {
      log.warn({ 'Error': e, 'Message': `"${path}" cannot be read`, 'Associated_Function': 'readOne()' });
      return undefined;
    }
  }

  //Reads one path again, unless a write of it waits (that value is newer). Resolves true when the value changed
  async function refreshPath(path) {
    const value = await readOne(path);
    if (value === undefined || writer.busy(path) || values.get(path) === value) {
      return false;
    }
    values.set(path, value);
    return true;
  }

  //Reads every value of the group again (one after the other)
  async function readGroup(id) {
    const group = groupOf(id);
    if (!group) {
      return;
    }
    let any = false;
    for (const path of groupPaths(group)) {
      any = await refreshPath(path) || any;
    }
    if (any) {
      changed(id);
    }
  }

  //A failed write: the device value is read again and shown
  function onFailure(path) {
    const id = entries.get(path).owner;
    try {
      onWriteFailed();
    } catch (e) {
      log.error({ 'Error': e, 'Message': 'Showing a failed write failed', 'Associated_Function': 'onFailure()' });
    }
    if (writer.busy(path)) {
      return;
    }
    //The value was never written: unknown until the read below gives it
    values.delete(path);
    refreshPath(path).then(() => changed(id), (e) => log.error({ 'Error': e, 'Message': `Reading "${path}" again failed`, 'Associated_Function': 'onFailure()' }));
  }

  const writer = createWriter({ log, onFailure, timeoutMs });

  //ops: [{ path, value, ahead }] in the order of the writes; a value the device has already is left out.
  //The value is changed here at once, so the next press starts from it (no read between press and write)
  function apply(id, ops) {
    let count = 0;
    for (const { path, value, ahead } of ops) {
      if (values.get(path) === value) {
        continue;
      }
      values.set(path, value);
      writer.enqueue(path, value, ahead, entries.has(path) ? entries.get(path).write : undefined);
      count++;
    }
    if (count > 0) {
      changed(id);
    }
    return count;
  }

  //*****[Changes]************************/
  //A press of a spinner (a level or a choice); a press beyond the limit changes nothing
  function step(id, key, direction) {
    const setting = settingOf(id, key);
    if (!setting || setting.kind === 'toggle') {
      return;
    }
    const current = values.get(setting.path);
    const next = stepValue(setting.space, current, direction);
    if (next === undefined) {
      log.info({ 'Message': `The value of "${setting.path}" is not known, it is read again` });
      readGroup(id).catch((e) => log.error({ 'Error': e, 'Message': messages.readFailed, 'Associated_Function': 'step()' }));
      return;
    }
    if (next === current) {
      return;
    }
    call('onHandChange', id, setting);
    apply(id, levelOps(setting, next, valueOf));
  }

  //A value of a toggle or a choice as it is
  function set(id, key, value) {
    const setting = settingOf(id, key);
    if (setting) {
      apply(id, [{ path: setting.path, value }]);
    }
  }

  //entries: [{ key, value }] that are valid for the group (checked by the macro). The values are read first, so only what differs is written
  async function applyEntries(id, list) {
    await readGroup(id);
    const ops = [];
    for (const { key, value } of list) {
      const setting = settingOf(id, key);
      if (setting) {
        call('onHandChange', id, setting);
        ops.push(...entryOps(setting, value, valueOf));
      }
    }
    return apply(id, ops);
  }

  //The values of the group for a look: { key: value }
  function capture(id) {
    const group = groupOf(id);
    const result = {};
    for (const setting of group ? group.settings : []) {
      const value = captureValue(setting, valueOf);
      if (value !== undefined) {
        result[setting.key] = value;
      }
    }
    return result;
  }

  //*****[Baseline and reset]*************/
  const baselineOf = (id, path) => (isPlainObject(baseline[id]) && hasOwn(baseline[id], path) ? normalize(entries.get(path).space, baseline[id][path]) : undefined);

  //The value of every path without one in the baseline is kept, also in the storage; a value that is kept already is never replaced,
  //and a path that cannot be read is taken at the next start
  async function captureBaseline() {
    let stored = {};
    let canStore = Boolean(storage);
    if (storage) {
      try {
        const value = await storage.read(baselineKey);
        if (isPlainObject(value)) {
          stored = value;
        }
      } catch (e) {
        if (!e || e.code !== 'NOT_FOUND') {
          canStore = false;
          baselineUnsure = true;
          log.error({ 'Error': e, 'Message': 'The baseline cannot be read from the storage, the current values are used for this run', 'Associated_Function': 'captureBaseline()' });
        }
      }
    }
    await mergeBaseline(stored, canStore);
  }

  async function mergeBaseline(stored, canStore) {
    let added = 0;
    const next = { ...stored };
    for (const group of groups) {
      //The baseline of this run seeds it (after a failed read: the startup values); stored values win
      const kept = isPlainObject(stored[group.id]) ? stored[group.id] : {};
      const own = { ...baseline[group.id], ...kept };
      for (const path of groupPaths(group)) {
        const remembered = call('remembered', group.id, path);
        if (!hasOwn(own, path) && (remembered !== undefined || values.has(path))) {
          own[path] = remembered !== undefined ? remembered : values.get(path);
        }
        if (hasOwn(own, path) && !hasOwn(kept, path)) {
          added++;
        }
      }
      next[group.id] = own;
    }
    baseline = next;
    if (added > 0 && canStore) {
      try {
        await storage.write(baselineKey, next);
        log.info({ 'Message': `${added} values were added to the baseline` });
      } catch (e) {
        log.error({ 'Error': e, 'Message': 'The baseline could not be stored, it is used for this run', 'Associated_Function': 'captureBaseline()' });
      }
    }
  }

  //After a failed read at the start: reads the stored baseline again. Resolves false when that fails again
  async function settleBaseline() {
    if (!baselineUnsure) {
      return true;
    }
    let stored = {};
    try {
      const value = await storage.read(baselineKey);
      if (isPlainObject(value)) {
        stored = value;
      }
    } catch (e) {
      if (!e || e.code !== 'NOT_FOUND') {
        log.error({ 'Error': e, 'Message': 'The baseline cannot be read from the storage again', 'Associated_Function': 'settleBaseline()' });
        return false;
      }
    }
    baselineUnsure = false;
    await mergeBaseline(stored, true);
    return true;
  }

  //Back to the baseline of the group; only values that differ are written. Resolves the number of writes, undefined when
  //the baseline is unsure and cannot be read (nothing is written)
  async function reset(id) {
    const group = groupOf(id);
    if (!group) {
      return 0;
    }
    if (!await settleBaseline()) {
      return undefined;
    }
    await readGroup(id);
    const ops = [];
    for (const setting of group.settings) {
      ops.push(...resetOps(setting, (path) => baselineOf(id, path)));
    }
    const count = apply(id, ops);
    call('onReset', id, count);
    return count;
  }

  //*****[Standby]************************/
  let standby;
  let standbyRun = Promise.resolve();

  //Going into standby resets every group that differs from its baseline, one after the other
  function onStandby(value) {
    const previous = standby;
    standby = value;
    if (value !== 'Standby' || previous === 'Standby') {
      return;
    }
    standbyRun = standbyRun.then(async () => {
      for (const group of groups) {
        const count = await reset(group.id);
        if (count === undefined) {
          log.warn({ 'Message': 'The reset on standby is skipped: the baseline cannot be read', 'Associated_Function': 'onStandby()' });
        } else if (count > 0) {
          log.info({ 'Message': messages.standby(group.id, count) });
        }
      }
    }).catch((e) => log.error({ 'Error': e, 'Message': 'The reset on standby failed', 'Associated_Function': 'onStandby()' }));
  }

  //*****[Start]**************************/
  //Reads every value and keeps the baseline
  async function start() {
    for (const group of groups) {
      await readGroup(group.id);
    }
    await call('beforeBaseline');
    await captureBaseline();
  }

  return { start, readGroup, apply, step, set, applyEntries, capture, reset, onStandby, settingOf, baselineOf, value: valueOf };
}

//*****[User looks]*********************/
//count slots under <key>.u<slot>, none without storage. get(slot): the values or undefined; save(slot, values) resolves true when stored
function createUserLooks({ storage, count, log, key }) {
  const slots = storage ? count : 0;
  const saved = {};

  async function load() {
    for (let slot = 1; slot <= slots; slot++) {
      try {
        const value = await storage.read(`${key}.u${slot}`);
        if (isPlainObject(value)) {
          saved[slot] = value;
        }
      } catch (e) {
        if (!e || e.code !== 'NOT_FOUND') {
          log.warn({ 'Error': e, 'Message': `Look ${slot} cannot be read from the storage`, 'Associated_Function': 'load()' });
        }
      }
    }
  }

  async function save(slot, values) {
    try {
      await storage.write(`${key}.u${slot}`, values);
      saved[slot] = values;
      return true;
    } catch (e) {
      log.error({ 'Error': e, 'Message': `Look ${slot} could not be stored`, 'Associated_Function': 'save()' });
      return false;
    }
  }

  return { slots, load, save, get: (slot) => (hasOwn(saved, slot) ? saved[slot] : undefined) };
}

//Waits for xapi.doc to answer (every retryMs, at most retryMax times); without it a missing setting cannot be told from a failed lookup.
//what: 'camera' or 'audio'
async function waitForDoc({ log, name, what, retryMs, retryMax }) {
  for (let attempt = 0; ; attempt++) {
    if (await docUsable()) {
      return true;
    }
    if (typeof xapi.doc !== 'function') {
      log.warn({ 'Message': `xapi.doc is not available, so the ${what} settings cannot be looked up; ${name} stops until the next start, the panel of an earlier start is kept`, 'Associated_Function': 'waitForDoc()' });
      return false;
    }
    if (attempt >= retryMax) {
      log.warn({ 'Message': `xapi.doc still does not answer after ${retryMax} tries, ${name} stops until the next start`, 'Associated_Function': 'waitForDoc()' });
      return false;
    }
    log.warn({ 'Message': `xapi.doc does not answer, so the ${what} settings cannot be looked up; the panel of an earlier start is kept, they are looked up again in ${retryMs / 60000} minutes`, 'Associated_Function': 'waitForDoc()' });
    await sleep(retryMs);
  }
}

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

//Default texts; single texts can be overridden in config.texts
const texts = {
  en: {
    panelName: 'Image',
    pageImage: 'Image',
    pageLooks: 'Looks',
    rowCamera: 'Camera',
    rowColorSaturation: 'Colour',
    rowExposureCompensation: 'Exposure',
    rowBrightness: 'Brightness',
    rowWhitebalance: 'White balance',
    rowGamma: 'Gamma',
    rowBacklight: 'Backlight compensation',
    rowBw: 'Black and white',
    rowReset: 'Original values',
    camera: 'Camera {id}',
    auto: 'Auto',
    look: 'Look {n}',
    apply: 'Apply',
    save: 'Save',
    reset: 'Reset',
    statusSaved: 'Look {n} saved',
    statusApplied: '{name} applied',
    statusEmpty: 'Look {n} is empty',
    statusReset: 'Reset done',
    statusResetFailed: 'Reset failed, the saved values cannot be read',
    statusSaveFailed: 'Look {n} could not be saved',
    statusSetFailed: 'A value could not be set',
    statusUnavailable: 'Not available for this camera'
  },
  de: {
    panelName: 'Bild',
    pageImage: 'Bild',
    pageLooks: 'Bildstile',
    rowCamera: 'Kamera',
    rowColorSaturation: 'Farbe',
    rowExposureCompensation: 'Belichtung',
    rowBrightness: 'Helligkeit',
    rowWhitebalance: 'Weißabgleich',
    rowGamma: 'Gamma',
    rowBacklight: 'Gegenlichtausgleich',
    rowBw: 'Schwarzweiß',
    rowReset: 'Ursprüngliche Werte',
    camera: 'Kamera {id}',
    auto: 'Auto',
    look: 'Stil {n}',
    apply: 'Anwenden',
    save: 'Speichern',
    reset: 'Zurücksetzen',
    statusSaved: 'Stil {n} gespeichert',
    statusApplied: '{name} angewendet',
    statusEmpty: 'Stil {n} ist leer',
    statusReset: 'Zurückgesetzt',
    statusResetFailed: 'Zurücksetzen fehlgeschlagen, die gespeicherten Werte sind nicht lesbar',
    statusSaveFailed: 'Stil {n} konnte nicht gespeichert werden',
    statusSetFailed: 'Ein Wert konnte nicht gesetzt werden',
    statusUnavailable: 'Für diese Kamera nicht verfügbar'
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

//Constants shared by the Image_Tuning modules

//The name is the key in Image_Tuning_Storage, so detectMacroName only accepts plain names (else the shipped name is used)
const macroName = detectMacroName('Image_Tuning');

const STORAGE_MACRO = 'Image_Tuning_Storage';
const STORAGE_TEMPLATE = `var memory = {
	"./_$Info": "Storage of the Image_Tuning macro, do not edit"
}`;

const PREFIX = 'prjIMG_';
const PANEL_ID = 'prjIMG_panel';
const PAGE_IMAGE = 'prjIMG_page_image';
const PAGE_LOOKS = 'prjIMG_page_looks';
const W = {
  camera: 'prjIMG_camera',
  backlight: 'prjIMG_backlight',
  bw: 'prjIMG_bw',
  reset: 'prjIMG_reset',
  status: 'prjIMG_status'
};
//The spinner of a level setting, its Auto toggle and the text next to that toggle
const spinnerId = (key) => `${PREFIX}${key.toLowerCase()}`;
const autoId = (key) => `${spinnerId(key)}_auto`;
const autoTextId = (key) => `${spinnerId(key)}_autotext`;
const adminLookId = (i) => `${PREFIX}look_a${i}`;
const userApplyId = (i) => `${PREFIX}look_u${i}_apply`;
const userSaveId = (i) => `${PREFIX}look_u${i}_save`;

//The settings in the order of the panel; all but Backlight are levels (a spinner), Backlight is a toggle
const SATURATION = 'ColorSaturation';
const BACKLIGHT = 'Backlight';
const SETTINGS = [SATURATION, 'ExposureCompensation', 'Brightness', 'Whitebalance', 'Gamma', BACKLIGHT];

//Storage keys: the values of the first start per camera and path, the saturation before black and white (+ '.' + camera id),
//the user looks (+ '.u' + slot)
const BASELINE_KEY = 'baseline';
const BW_KEY = 'bw';
const LOOKS_KEY = 'looks';

const COMMAND_TIMEOUT_MS = 15000;
//Without a connected camera the cameras are looked for again this often, at most RETRY_MAX times
const RETRY_MS = 5 * 60000;
const RETRY_MAX = 12;
//The panel is saved again this often after a failed save
const INSTALL_RETRY_MS = 60000;
const MAX_LOOKS = 6;
const MAX_USER_LOOKS = 6;
const LOCATIONS = ['HomeScreen', 'HomeScreenAndCallControls', 'CallControls', 'ControlPanel', 'Hidden'];

//The cameras and the configuration path of every setting per camera (found through xapi.doc)

//Status Cameras Camera answers an array of { id, Connected, ... } on a device and an object keyed by the camera id in other
//shapes; both are accepted. Returns the ids (texts) of the connected cameras, lowest first
function parseCameras(answer) {
  const found = [];
  if (Array.isArray(answer)) {
    for (const item of answer) {
      if (isPlainObject(item) && item.id !== undefined && String(item.Connected) === 'True') {
        found.push(String(item.id));
      }
    }
  } else if (isPlainObject(answer)) {
    for (const id of Object.keys(answer)) {
      if (/^\d+$/.test(id) && isPlainObject(answer[id]) && String(answer[id].Connected) === 'True') {
        found.push(id);
      }
    }
  }
  return found.sort((a, b) => Number(a) - Number(b));
}

//Resolves the ids of the connected cameras, undefined when they cannot be read
async function discoverCameras(log) {
  try {
    const answer = await withTimeout(Promise.resolve().then(() => xapi.Status.Cameras.Camera.get()), COMMAND_TIMEOUT_MS, 'Status Cameras Camera');
    return parseCameras(answer);
  } catch (e) {
    log.warn({ 'Error': e, 'Message': 'The cameras cannot be read, the device is treated as one with camera 1', 'Associated_Function': 'discoverCameras()' });
    return undefined;
  }
}

//A level needs a number range or at least two values to step through; Backlight needs On and Off
const isLevelSpace = (space) => Boolean(space) && (space.type === 'Integer' || (space.type === 'Literal' && space.values.length >= 2));
const hasValues = (space, values) => Boolean(space) && space.type === 'Literal' && values.every((value) => space.values.includes(value));
const isOnOff = (space) => hasValues(space, ['On', 'Off']);

//The paths tried for a setting of camera id, in this order. single: exactly one camera is in use.
//ASSUMPTION, to verify on a device: where a setting is documented without the camera index (for example Cameras Camera ExposureCompensation Level on a Desk Pro), that path is also the one to get and set
//ASSUMPTION, to verify on a device: a level is named <setting> DefaultLevel (Room series: Brightness), <setting> Level or <setting>; Backlight DefaultMode is a Literal with On and Off (Backlight Mode or Backlight elsewhere)
function candidates(key, id, single) {
  const tails = key === BACKLIGHT ? ['Backlight DefaultMode', 'Backlight Mode', 'Backlight'] : [`${key} DefaultLevel`, `${key} Level`, key];
  const paths = tails.map((tail) => `Cameras Camera ${id} ${tail}`);
  return single ? paths.concat(tails.map((tail) => `Cameras Camera ${tail}`)) : paths;
}

async function firstUsable(paths, caps, usable) {
  for (const path of paths) {
    const space = await caps.valueSpace(path);
    if (usable(space)) {
      return { path, space };
    }
  }
  return undefined;
}

//The path of config.paths for the camera, undefined when the candidates decide. A path without {n} while several cameras are in use belongs
//to the camera of its index (the first camera when it has none); warned: the keys that were warned about already
function overrideFor(key, id, ids, warned, log) {
  if (!hasOwn(config.paths, key)) {
    return undefined;
  }
  const path = config.paths[key];
  if (path.includes('{n}') || ids.length === 1) {
    return path.replace(/\{n\}/g, id);
  }
  const index = /^Cameras Camera (\d+) /.exec(path);
  const owner = index ? index[1] : ids[0];
  if (!warned.includes(key)) {
    warned.push(key);
    log.warn({ 'Message': `paths.${key} has no {n}, so it is used for camera ${owner} only; the other cameras use the paths found on the device`, 'Associated_Function': 'overrideFor()' });
  }
  return id === owner ? path : undefined;
}

//{ key, kind: 'level' | 'toggle', path, space, modePath?, modeSpace? } or undefined when the camera does not have the setting.
//override (config.paths) wins over the candidates; it still needs a value space
async function resolveSetting(key, id, single, caps, log, override) {
  const usable = key === BACKLIGHT ? isOnOff : isLevelSpace;
  let found;
  if (override !== undefined) {
    found = await firstUsable([override], caps, usable);
    if (!found) {
      log.warn({ 'Message': `paths.${key}: "${override}" has no usable value space on this device (xapi.doc), the setting is skipped for camera ${id}`, 'Associated_Function': 'resolveSetting()' });
      return undefined;
    }
  } else {
    found = await firstUsable(candidates(key, id, single), caps, usable);
    if (!found) {
      return undefined;
    }
  }
  const setting = { key, kind: key === BACKLIGHT ? 'toggle' : 'level', path: found.path, space: found.space };
  if (setting.kind === 'level') {
    //ASSUMPTION, to verify on a device: a Mode with Auto and Manual next to the Level (or DefaultLevel) decides whether the Level has an effect (Manual) or the camera chooses (Auto)
    const modePath = `${found.path.replace(/ (Default)?Level$/, '')} Mode`;
    const modeSpace = await caps.valueSpace(modePath);
    if (hasValues(modeSpace, ['Auto', 'Manual'])) {
      setting.modePath = modePath;
      setting.modeSpace = modeSpace;
    }
  }
  return setting;
}

//Resolves { cameras: [{ id, settings }], connected } of the cameras to tune: config.cameras, or every connected camera. A camera without
//any setting is left out; connected is false when no camera to tune is connected (the start waits for one)
async function resolveCameras({ caps, log }) {
  const connected = await discoverCameras(log);
  let ids;
  if (connected === undefined) {
    ids = config.cameras.length > 0 ? config.cameras : ['1'];
  } else if (config.cameras.length > 0) {
    ids = config.cameras.filter((id) => {
      if (!connected.includes(id)) {
        log.warn({ 'Message': `cameras: camera ${id} is not connected, it is skipped`, 'Associated_Function': 'resolveCameras()' });
      }
      return connected.includes(id);
    });
  } else {
    ids = connected;
  }
  const cameras = [];
  const warned = [];
  for (const id of ids) {
    const settings = [];
    for (const key of config.settings) {
      const setting = await resolveSetting(key, id, ids.length === 1, caps, log, overrideFor(key, id, ids, warned, log));
      if (setting) {
        settings.push(setting);
      }
    }
    if (settings.length > 0) {
      cameras.push({ id, settings });
    } else {
      log.info({ 'Message': `Camera ${id} has no image setting that this macro can change, it is left out` });
    }
  }
  return { cameras, connected: ids.length > 0 };
}

//The camera part of the tuning engine (shared/tuningState.js): the Mode next to a Level, black and white, Auto and Backlight

//cameras: [{ id, settings }] of settings.js, the rest as in createTuningState (without storage black and white is kept for this run only)
function createTuning({ cameras, storage, log, onChange, onWriteFailed }) {
  //camera id -> the saturation before black and white was switched on
  const bw = new Map();

  //A level that the camera must use: a Mode that is not Manual is switched to Manual first
  function levelOps(setting, value, valueOf) {
    const ops = [];
    if (setting.modePath && valueOf(setting.modePath) !== 'Manual') {
      ops.push({ path: setting.modePath, value: 'Manual', ahead: setting.path });
    }
    ops.push({ path: setting.path, value });
    return ops;
  }

  const hooks = {
    pathsOf: (setting) => (setting.modePath ? [{ path: setting.modePath, space: setting.modeSpace }, setting] : [setting]),
    levelOps,
    //A look: a toggle as it is, 'Auto' switches the Mode on, any other level is a Manual level
    entryOps(setting, value, valueOf) {
      if (setting.kind === 'toggle') {
        return [{ path: setting.path, value }];
      }
      if (value === 'Auto' && setting.modePath) {
        return [{ path: setting.modePath, value: 'Auto' }];
      }
      return levelOps(setting, value, valueOf);
    },
    //'Auto' when the Mode is Auto
    captureValue: (setting, valueOf) => (setting.modePath && valueOf(setting.modePath) === 'Auto' ? 'Auto' : valueOf(setting.path)),
    //A Manual baseline as Mode Manual, then the Level; an Auto baseline as the Level, then Mode Auto
    resetOps(setting, baselineOf) {
      const level = baselineOf(setting.path);
      const mode = setting.modePath ? baselineOf(setting.modePath) : undefined;
      const levelOp = level === undefined ? [] : [{ path: setting.path, value: level }];
      if (mode === 'Manual') {
        return [{ path: setting.modePath, value: mode, ahead: setting.path }, ...levelOp];
      }
      return mode === undefined ? levelOp : [...levelOp, { path: setting.modePath, value: mode }];
    },
    //While black and white is on (remembered), that saturation is the baseline, not the minimum
    remembered(id, path) {
      const saturation = bwSetting(id);
      return saturation && path === saturation.path && bw.has(id) ? bw.get(id) : undefined;
    },
    //The baseline may need the memory of black and white
    beforeBaseline: () => loadBw(),
    //The saturation changed by hand ends black and white
    onHandChange(id, setting) {
      if (setting.key === SATURATION) {
        forgetBw(id);
      }
    },
    onReset(id, count) {
      if (count > 0) {
        forgetBw(id);
      }
    }
  };

  const state = createTuningState({
    groups: cameras, storage, log, timeoutMs: COMMAND_TIMEOUT_MS, baselineKey: BASELINE_KEY, onChange, onWriteFailed, hooks,
    messages: { standby: (id, count) => `Standby: camera ${id} went back to its baseline (${count} values)`, readFailed: 'Reading the camera failed' }
  });
  const { settingOf, value } = state;

  //*****[Black and white]****************/
  //The saturation setting of a camera when it is an Integer (black and white is its minimum)
  function bwSetting(id) {
    const setting = settingOf(id, SATURATION);
    return setting && setting.space.type === 'Integer' ? setting : undefined;
  }

  const isBw = (id) => {
    const setting = bwSetting(id);
    return Boolean(setting) && value(setting.path) === setting.space.min;
  };

  function storeBw(id, saturation) {
    if (storage) {
      storage.write(`${BW_KEY}.${id}`, saturation).catch((e) => log.warn({ 'Error': e, 'Message': 'The saturation before black and white could not be stored', 'Associated_Function': 'storeBw()' }));
    }
  }

  function forgetBw(id) {
    if (bw.has(id)) {
      bw.delete(id);
      storeBw(id, null);
    }
  }

  function setBw(id, on) {
    const setting = bwSetting(id);
    if (!setting) {
      return;
    }
    const { min } = setting.space;
    const current = value(setting.path);
    if (on) {
      if (current === min) {
        return;
      }
      if (typeof current === 'number') {
        bw.set(id, current);
        storeBw(id, current);
      }
      state.apply(id, levelOps(setting, min, value));
      return;
    }
    if (current !== min) {
      return;
    }
    //The saturation before black and white, else the baseline, else the middle (a minimum would stay black and white)
    const stored = state.baselineOf(id, setting.path);
    let target = bw.has(id) ? bw.get(id) : stored;
    if (typeof target !== 'number' || target === min) {
      target = middleOf(setting.space);
    }
    forgetBw(id);
    state.apply(id, levelOps(setting, target, value));
  }

  async function loadBw() {
    for (const camera of cameras) {
      const setting = bwSetting(camera.id);
      if (!setting || !storage) {
        continue;
      }
      try {
        const saturation = await storage.read(`${BW_KEY}.${camera.id}`);
        if (Number.isInteger(saturation) && saturation > setting.space.min && saturation <= setting.space.max) {
          bw.set(camera.id, saturation);
        }
      } catch (e) {
        if (!e || e.code !== 'NOT_FOUND') {
          log.warn({ 'Error': e, 'Message': 'The saturation before black and white cannot be read', 'Associated_Function': 'loadBw()' });
        }
      }
    }
  }

  //*****[Changes from the panel]*********/
  function setAuto(id, key, on) {
    const setting = settingOf(id, key);
    if (setting && setting.modePath) {
      state.apply(id, [{ path: setting.modePath, value: on ? 'Auto' : 'Manual' }]);
    }
  }

  //Back to the baseline of the camera. clearBw: the memory of black and white is dropped even when nothing differs.
  //Resolves the number of writes, undefined when the baseline cannot be read
  async function reset(id, { clearBw }) {
    const count = await state.reset(id);
    if (clearBw && count !== undefined) {
      forgetBw(id);
    }
    return count;
  }

  return {
    ...state, setAuto, setBacklight: (id, on) => state.set(id, BACKLIGHT, on ? 'On' : 'Off'), setBw, isBw,
    hasBw: (id) => Boolean(bwSetting(id)), reset
  };
}

//The pure helpers of the looks of Image_Tuning and Audio_Tuning

//Why the value cannot be used for the setting (a text), undefined when it can.
//A level is a number of the range or a value of the list, or 'Auto' when the setting has a Mode; a toggle is 'On' or 'Off'
function valueProblem(setting, value) {
  const { space } = setting;
  if (setting.kind === 'toggle') {
    return (value === 'On' || value === 'Off') && space.values.includes(value) ? undefined : "must be 'On' or 'Off'";
  }
  if (value === 'Auto' && setting.modePath) {
    return undefined;
  }
  if (space.type === 'Integer') {
    return Number.isInteger(value) && value >= space.min && value <= space.max ? undefined
      : `must be a whole number from ${space.min} to ${space.max}${setting.modePath ? " or 'Auto'" : ''}`;
  }
  return typeof value === 'string' && space.values.includes(value) ? undefined
    : `must be one of ${space.values.map((entry) => `'${entry}'`).join(', ')}${setting.modePath ? " or 'Auto'" : ''}`;
}

const textOf = (value) => (typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined);

//A name as a text or { en, de } -> { en, de }, undefined when there is none
function nameOf(name) {
  if (textOf(name)) {
    return { en: textOf(name), de: textOf(name) };
  }
  if (isPlainObject(name) && (textOf(name.en) || textOf(name.de))) {
    return { en: textOf(name.en) || textOf(name.de), de: textOf(name.de) || textOf(name.en) };
  }
  return undefined;
}

//The looks of the administrator: [{ name: { en, de }, ...extend(look, warn, i) }]; a look without a name or values is skipped with a warning
function prepareLooks$1(list, log, extend) {
  const looks = [];
  list.forEach((look, i) => {
    const warn = (message) => log.warn({ 'Message': `looks[${i}]: ${message}`, 'Associated_Function': 'prepareLooks()' });
    const name = isPlainObject(look) ? nameOf(look.name) : undefined;
    if (!name || !isPlainObject(look.values)) {
      warn('a look needs a name (a text or { en, de }) and values (an object), it is skipped');
      return;
    }
    looks.push({ name, ...extend(look, warn, i) });
  });
  return looks;
}

//Looks: the ones of the administrator (config.looks, checked against the settings of every camera at the start) and the ones
//the users save on the panel (Image_Tuning_Storage, key looks.u<slot>; the slots are createUserLooks of macros/shared/tuningState.js)

//The entries of values that camera can use: [{ key, value }]; problem(text) is told about every other key
function entriesFor(camera, values, problem) {
  const entries = [];
  for (const key of Object.keys(values)) {
    if (!SETTINGS.includes(key)) {
      continue;
    }
    const setting = camera.settings.find((entry) => entry.key === key);
    const why = setting ? valueProblem(setting, values[key]) : `camera ${camera.id} does not have this setting`;
    if (why) {
      problem(`${key} ${why}`);
    } else {
      entries.push({ key, value: values[key] });
    }
  }
  return entries;
}

//The looks of the administrator: [{ name: { en, de }, entries: { [cameraId]: [{ key, value }] } }]. A look without a name or values
//is skipped, a key that is unknown or whose value does not fit a camera is skipped for that camera; both with a warning, nothing is clamped
const prepareLooks = (list, cameras, log) => prepareLooks$1(list, log, (look, warn) => {
  for (const key of Object.keys(look.values)) {
    if (!SETTINGS.includes(key)) {
      warn(`${key} is not a setting of Image_Tuning, it is ignored`);
    }
  }
  const entries = {};
  for (const camera of cameras) {
    entries[camera.id] = entriesFor(camera, look.values, (message) => warn(`${message}, it is skipped`));
  }
  return { entries };
});

//The entries of a saved user look that the camera has (the others are left out without a warning: the look may come from another camera)
const userEntries = (camera, values) => entriesFor(camera, values, () => {});

//The panel: XML, the handlers of the widgets and the sync of every widget with the values of the selected camera

//cameras: [{ id, settings }]; tuning: tuning.js; looks: the prepared looks of the administrator; userLooks: the slots of the users
function createUi({ kit, widgets, storage, i18n, log, cameras, tuning, looks, userLooks }) {
  const t = i18n.t;
  let selected = cameras[0].id;
  //Widgets are only written after the panel exists on the device
  let ready = false;
  //true while a page of this panel is the open one; the panel is not saved then (saving can close the page on the device)
  let ownPageOpen = false;
  let panelDirty = false;
  let installing = Promise.resolve();
  let installTimer;
  let reading = Promise.resolve();
  let readQueued = false;

  //The rows are the same for every camera: a setting that one of the cameras has, in the order of config.settings
  const has = (camera, key) => camera.settings.some((setting) => setting.key === key);
  const keys = config.settings.filter((key) => cameras.some((camera) => has(camera, key)));
  const levels = keys.filter((key) => key !== BACKLIGHT);
  const withMode = (key) => cameras.some((camera) => camera.settings.some((setting) => setting.key === key && setting.modePath));
  const withBw = cameras.some((camera) => tuning.hasBw(camera.id));
  const rowName = (key) => t(`row${key}`);
  const lookName = (look) => look.name[i18n.lang()] || look.name.en;

  //*****[XML]****************************/
  function buildXml() {
    const imageRows = [];
    if (cameras.length > 1) {
      const options = cameras.map((camera) => ({ key: camera.id, name: t('camera', { id: camera.id }) }));
      imageRows.push(kit.row({ name: t('rowCamera'), widgets: [kit.groupButton({ id: W.camera, options })] }));
    }
    for (const key of keys) {
      if (key === BACKLIGHT) {
        imageRows.push(kit.row({ name: rowName(key), widgets: [kit.toggle({ id: W.backlight })] }));
      } else {
        const widgetsOfRow = [kit.spinner({ id: spinnerId(key) })];
        if (withMode(key)) {
          widgetsOfRow.push(kit.text({ id: autoTextId(key), text: t('auto'), size: 1, align: 'right' }), kit.toggle({ id: autoId(key) }));
        }
        imageRows.push(kit.row({ name: rowName(key), widgets: widgetsOfRow }));
      }
    }
    if (withBw) {
      imageRows.push(kit.row({ name: t('rowBw'), widgets: [kit.toggle({ id: W.bw })] }));
    }
    const lookRows = looks.map((look, i) => kit.row({ name: lookName(look), widgets: [kit.button({ id: adminLookId(i + 1), text: t('apply') })] }));
    for (let slot = 1; slot <= userLooks.slots; slot++) {
      lookRows.push(kit.row({
        name: t('look', { n: slot }),
        widgets: [kit.button({ id: userApplyId(slot), text: t('apply') }), kit.button({ id: userSaveId(slot), text: t('save') })]
      }));
    }
    lookRows.push(kit.row({ name: t('rowReset'), widgets: [kit.button({ id: W.reset, text: t('reset') })] }));
    lookRows.push(kit.row({ widgets: [kit.text({ id: W.status, size: 4, align: 'center' })] }));
    return kit.panel({
      id: PANEL_ID,
      name: t('panelName'),
      location: config.location,
      icon: config.icon,
      pages: [kit.page({ id: PAGE_IMAGE, name: t('pageImage'), rows: imageRows }), kit.page({ id: PAGE_LOOKS, name: t('pageLooks'), rows: lookRows })]
    });
  }

  //*****[Sync]***************************/
  const show = (id, value) => (ready ? widgets.set(id, String(value)) : Promise.resolve(false));
  const clear = (id) => (ready ? widgets.unset(id) : Promise.resolve(false));

  //Every widget shows the value of the selected camera; a setting it does not have shows nothing (a toggle off)
  function sync() {
    if (!ready) {
      return;
    }
    if (cameras.length > 1) {
      show(W.camera, selected);
    }
    for (const key of levels) {
      const setting = tuning.settingOf(selected, key);
      const value = setting ? tuning.value(setting.path) : undefined;
      if (value === undefined) {
        clear(spinnerId(key));
      } else {
        show(spinnerId(key), value);
      }
      if (withMode(key)) {
        show(autoId(key), onOff(Boolean(setting && setting.modePath) && tuning.value(setting.modePath) === 'Auto'));
      }
    }
    if (keys.includes(BACKLIGHT)) {
      const setting = tuning.settingOf(selected, BACKLIGHT);
      show(W.backlight, onOff(Boolean(setting) && tuning.value(setting.path) === 'On'));
    }
    if (withBw) {
      show(W.bw, onOff(tuning.isBw(selected)));
    }
  }

  const status = (text) => show(W.status, text);

  //*****[Install]************************/
  //Saves the panel when it changed (or is missing); a saved panel has lost its widget values, so everything is written again
  async function install() {
    clearTimeout(installTimer);
    installTimer = undefined;
    const result = await installPanel({ id: PANEL_ID, xml: buildXml(), storage, log });
    if (result.saved) {
      widgets.reset();
    }
    if (!result.ok) {
      log.warn({ 'Message': `The panel could not be installed, trying again in ${INSTALL_RETRY_MS / 1000} s`, 'Associated_Function': 'install()' });
      clearTimeout(installTimer);
      installTimer = setTimeout(() => { installTimer = undefined; rebuild(); }, INSTALL_RETRY_MS);
      return;
    }
    ready = ready || result.ok;
    sync();
  }

  //One install at a time; while a page of this panel is open the panel is never saved: the request waits until the page is
  //closed or another page opens
  function rebuild() {
    if (ownPageOpen) {
      panelDirty = true;
      return Promise.resolve();
    }
    panelDirty = false;
    installing = installing.then(install).catch((e) => {
      log.error({ 'Error': e, 'Message': 'Saving the panel failed', 'Associated_Function': 'rebuild()' });
    });
    return installing;
  }

  function flushDirty() {
    if (panelDirty && !ownPageOpen) {
      rebuild();
    }
  }

  //Reads the values of the selected camera again (the panel was opened: someone may have changed them elsewhere); one read at a time
  function refresh() {
    //A refresh asked for while one waits to start is the same read (a click on the panel button is followed by PageOpened)
    if (readQueued) {
      return reading;
    }
    readQueued = true;
    reading = reading.then(() => { readQueued = false; return tuning.readGroup(selected); }).then(sync).catch((e) => {
      log.error({ 'Error': e, 'Message': 'Reading the values again failed', 'Associated_Function': 'refresh()' });
    });
    return reading;
  }

  //*****[Handlers]***********************/
  //A toggle sends 'changed' with 'on' or 'off'; the widget shows the real state afterwards (also when nothing could be changed)
  const onToggle = (fn) => (event) => {
    if (event.Type === 'changed' && (event.Value === 'on' || event.Value === 'off')) {
      fn(event.Value === 'on');
      sync();
    }
  };
  //A button of a page counts with Type 'clicked' (as in SIP_Join)
  const onButton = (fn) => (event) => (event.Type === 'clicked' ? fn() : undefined);

  async function select(id) {
    selected = id;
    sync();
    await refresh();
  }

  //The actions below keep the camera that was selected at the tap (a selection during a read must not change their camera)
  //entries: what the look has for that camera; a look without any of its settings is not applied
  async function applyLook(id, entries, name) {
    if (entries.length === 0) {
      status(t('statusUnavailable'));
      return;
    }
    await tuning.applyEntries(id, entries);
    status(t('statusApplied', { name }));
  }

  const applyAdmin = (look) => {
    const id = selected;
    return applyLook(id, look.entries[id] || [], lookName(look));
  };

  function applyUser(slot) {
    const id = selected;
    const values = userLooks.get(slot);
    if (!values) {
      status(t('statusEmpty', { n: slot }));
      return undefined;
    }
    return applyLook(id, userEntries(cameras.find((camera) => camera.id === id), values), t('look', { n: slot }));
  }

  async function saveUser(slot) {
    const id = selected;
    await tuning.readGroup(id);
    const ok = await userLooks.save(slot, tuning.capture(id));
    status(t(ok ? 'statusSaved' : 'statusSaveFailed', { n: slot }));
  }

  async function reset() {
    const id = selected;
    const count = await tuning.reset(id, { clearBw: true });
    status(t(count === undefined ? 'statusResetFailed' : 'statusReset'));
  }

  //Every handler belongs to exactly one WidgetId
  function registerHandlers() {
    widgets.on(W.camera, (event) => {
      if (event.Type === 'released' && cameras.some((camera) => camera.id === event.Value)) {
        return select(event.Value);
      }
      return undefined;
    });
    for (const key of levels) {
      widgets.on(spinnerId(key), (event) => {
        //ASSUMPTION, to verify on a device: a press of a Spinner sends Widget Action Type 'clicked' with Value 'increment' or 'decrement' (and 'pressed' / 'released' before it)
        if (event.Type === 'clicked' && (event.Value === 'increment' || event.Value === 'decrement')) {
          tuning.step(selected, key, event.Value === 'increment' ? 1 : -1);
          sync();
        }
      });
      if (withMode(key)) {
        widgets.on(autoId(key), onToggle((on) => tuning.setAuto(selected, key, on)));
      }
    }
    if (keys.includes(BACKLIGHT)) {
      widgets.on(W.backlight, onToggle((on) => tuning.setBacklight(selected, on)));
    }
    if (withBw) {
      widgets.on(W.bw, onToggle((on) => tuning.setBw(selected, on)));
    }
    looks.forEach((look, i) => widgets.on(adminLookId(i + 1), onButton(() => applyAdmin(look))));
    for (let slot = 1; slot <= userLooks.slots; slot++) {
      widgets.on(userApplyId(slot), onButton(() => applyUser(slot)));
      widgets.on(userSaveId(slot), onButton(() => saveUser(slot)));
    }
    widgets.on(W.reset, onButton(reset));
    widgets.onPanel(PANEL_ID, () => refresh());
  }

  //The page listeners (PageOpened reads the values again, as Camera_Control reads its presets), then the panel
  async function start() {
    listen(xapi.Event, ['UserInterface', 'Extensions', 'Event', 'PageOpened'], (event) => {
      const page = event && event.PageId;
      ownPageOpen = page === PAGE_IMAGE || page === PAGE_LOOKS;
      if (ownPageOpen) {
        refresh();
      } else {
        flushDirty();
      }
    }, log);
    listen(xapi.Event, ['UserInterface', 'Extensions', 'Event', 'PageClosed'], (event) => {
      const page = event && event.PageId;
      if (page === PAGE_IMAGE || page === PAGE_LOOKS) {
        ownPageOpen = false;
        flushDirty();
      }
    }, log);
    await rebuild();
  }

  return { registerHandlers, start, rebuild, sync: (id) => (id === undefined || id === selected ? sync() : undefined), writeFailed: () => status(t('statusSetFailed')) };
}

//Entry point: Image_Tuning, a panel with the image settings of the cameras (spinners, Auto toggles, Backlight, black and white),
//looks, a reset to the values of the first start and an optional reset on standby

const log = createLogger(macroName);

const KEYS = ['location', 'icon', 'settings', 'cameras', 'paths', 'looks', 'userLooks', 'resetOnStandby', 'language', 'texts'];
//A configuration path: words and numbers separated by single spaces, {n} for the camera id
const PATH_REGEX = /^[A-Za-z][A-Za-z0-9]*( ([A-Za-z0-9]+|\{n\}))+$/;

//The settings to offer, in the order given; unknown ones are dropped, an empty list means all
function checkSettings(warn) {
  if (!Array.isArray(config.settings)) {
    warn('settings must be a list, all settings are used');
    return SETTINGS.slice();
  }
  const list = [];
  for (const key of config.settings) {
    if (!SETTINGS.includes(key)) {
      warn(`settings: ${JSON.stringify(key)} is not a setting of Image_Tuning, it is ignored`);
    } else if (!list.includes(key)) {
      list.push(key);
    }
  }
  if (list.length === 0) {
    warn('settings is empty, all settings are used');
    return SETTINGS.slice();
  }
  return list;
}

function checkCameras(warn) {
  if (!Array.isArray(config.cameras)) {
    warn('cameras must be a list of camera ids, every connected camera is used');
    return [];
  }
  const ids = [];
  for (const id of config.cameras) {
    if (!/^[1-9]\d?$/.test(String(id)) || (typeof id !== 'string' && typeof id !== 'number')) {
      warn(`cameras: ${JSON.stringify(id)} is not a camera id, it is ignored`);
    } else if (!ids.includes(String(id))) {
      ids.push(String(id));
    }
  }
  return ids;
}

function checkPaths(warn) {
  if (!isPlainObject(config.paths)) {
    warn('paths must be an object, the paths are found on the device');
    return {};
  }
  const paths = {};
  for (const key of Object.keys(config.paths)) {
    if (!SETTINGS.includes(key)) {
      warn(`paths.${key} is not a setting of Image_Tuning, it is ignored`);
    } else if (typeof config.paths[key] !== 'string' || !PATH_REGEX.test(config.paths[key])) {
      warn(`paths.${key} must be a configuration path such as 'Cameras Camera {n} ${key} Level', the path is found on the device`);
    } else {
      paths[key] = config.paths[key];
    }
  }
  return paths;
}

//A wrong value in the configuration falls back to the default instead of breaking the panel
function checkConfig() {
  const warn = configWarn(log);
  warnUnknownKeys(config, KEYS, warn, 'Image_Tuning');
  checkOneOf(config, 'location', LOCATIONS, 'ControlPanel', warn);
  checkIcon(config, 'Lightbulb', warn);
  config.settings = checkSettings(warn);
  config.cameras = checkCameras(warn);
  config.paths = checkPaths(warn);
  if (!Array.isArray(config.looks)) {
    warn('looks must be a list, no looks of the administrator are offered');
    config.looks = [];
  }
  if (config.looks.length > MAX_LOOKS) {
    warn(`looks has ${config.looks.length} entries, only the first ${MAX_LOOKS} are used`);
    config.looks = config.looks.slice(0, MAX_LOOKS);
  }
  checkNumbers(config, [['userLooks', 3, 0, MAX_USER_LOOKS]], warn);
  checkFlags(config, [['resetOnStandby', true]], warn);
  checkLanguageAndTexts(config, warn);
}

//The cameras with their settings; without a connected camera they are looked for again every RETRY_MS (at most RETRY_MAX times),
//a panel of an earlier start stays. Resolves [] when no connected camera has a setting, undefined when no camera was connected
async function findCameras(caps) {
  for (let attempt = 0; ; attempt++) {
    const { cameras, connected } = await resolveCameras({ caps, log });
    if (connected) {
      return cameras;
    }
    if (attempt >= RETRY_MAX) {
      log.warn({ 'Message': `Still no camera is connected after ${RETRY_MAX} tries, Image_Tuning stops until the next start`, 'Associated_Function': 'findCameras()' });
      return undefined;
    }
    log.warn({ 'Message': `No camera is connected, the cameras are looked for again in ${RETRY_MS / 60000} minutes`, 'Associated_Function': 'findCameras()' });
    await sleep(RETRY_MS);
  }
}

async function init() {
  checkConfig();
  //Widget events are listened to from the start; the handlers are registered before the panel exists
  const widgets = createWidgets({ log });
  widgets.start();
  let storage = createStorage({ storageMacro: STORAGE_MACRO, template: STORAGE_TEMPLATE, localScript: macroName, logValues: false });
  try {
    await storage.memoryInit();
  } catch (e) {
    storage = undefined;
    log.error({ 'Error': e, 'Message': `${STORAGE_MACRO} is not available: the baseline is kept for this run only, black and white is not kept and there are no user looks`, 'Associated_Function': 'init()' });
  }
  const i18n = createI18n({ texts, overrides: config.texts, language: config.language });
  await i18n.init();

  if (!(await waitForDoc({ log, name: 'Image_Tuning', what: 'camera', retryMs: RETRY_MS, retryMax: RETRY_MAX }))) {
    return;
  }
  const cameras = await findCameras(createCapabilities());
  if (cameras === undefined) {
    return;
  }
  if (cameras.length === 0) {
    //A failed lookup looks like a camera without settings
    if (!(await docUsable())) {
      log.warn({ 'Message': 'xapi.doc does not answer, so the camera settings cannot be looked up; Image_Tuning stops until the next start, the panel of an earlier start is kept', 'Associated_Function': 'init()' });
      return;
    }
    log.info({ 'Message': 'No camera has an image setting that this macro can change, so no panel is installed' });
    //A panel saved by an earlier start would offer settings the device does not have
    if ((await listPanelIds()).includes(PANEL_ID)) {
      await removePanel(PANEL_ID);
    }
    return;
  }

  //let: a value may change before the panel exists (a const would throw)
  let ui = undefined;
  const tuning = createTuning({ cameras, storage, log, onChange: (id) => ui && ui.sync(id), onWriteFailed: () => ui && ui.writeFailed() });
  await tuning.start();
  const looks = prepareLooks(config.looks, cameras, log);
  const userLooks = createUserLooks({ storage, count: config.userLooks, log, key: LOOKS_KEY });
  await userLooks.load();
  ui = createUi({ kit: createPanelKit(PREFIX), widgets, storage, i18n, log, cameras, tuning, looks, userLooks });
  ui.registerHandlers();
  i18n.onChange(() => ui.rebuild());
  if (config.resetOnStandby) {
    listen(xapi.Status, ['Standby', 'State'], (value) => tuning.onStandby(value), log);
  }
  await ui.start();
}

init().catch((e) => log.error({ 'Error': e, 'Message': 'Image_Tuning stopped working (fail-safe), the camera settings are unchanged', 'Associated_Function': 'init()' }));
