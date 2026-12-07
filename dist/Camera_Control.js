/********************************************************
Camera_Control 1-0-3

A camera panel for the touch panel: camera presets, pan/tilt (D-pad) and zoom with a speed slider, a camera
selector for devices with two cameras, an optional composite of both cameras, and pausing of automatic tracking
(SpeakerTrack) while the camera is moved by hand. English and German texts.

Changelog
1-0-3  A move while SpeakerTrack is being switched on again pauses it again
1-0-2  A failed SpeakerTrack resume is tried again (3 times, 30 s apart); a failed first panel save is tried again after a minute;
       the panel is saved again when its stored hash cannot be read
1-0-1  Cameras that could not be read at the start are read again when a page of the panel opens;
       a configuration block that lacks a setting no longer stops the macro (the default is used)
1-0-0  First version

Requires RoomOS 11.28+

Based on the 'Camera control with wide angle view' sample from CiscoDevNet/roomdevices-macros-samples,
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
   Camera_Control_Storage
   - Camera_Control_Storage is created automatically when this script loads
   - It holds the hash of the saved panel, the speed and a tracking pause that is still open
********************************************************/
import xapi from 'xapi';

//Configuration that is edited on the device
//[Camera_Control Configuration Start]************************/
const config = {
  // Where the panel button is shown: 'HomeScreen', 'HomeScreenAndCallControls' (also during calls), 'CallControls' or 'ControlPanel'
  location: 'HomeScreenAndCallControls',

  // Icon of the panel button. The name must be an icon that RoomOS has built in (for example 'Camera', 'Home', 'Info')
  icon: 'Camera',

  // Names of camera presets per PresetId and language. A preset without an entry (or without that language) shows the Name
  // it has on the device. Example: { '1': { en: 'Whole room', de: 'Ganzer Raum' } }
  presetLabels: {},

  // How many presets the page "Presets" shows at most (1 to 50). Further presets are left out and a warning is logged
  maxPresets: 20,

  // Speed of pan, tilt and zoom at the first start, 1 (slow) to 15 (fast). The slider on the panel changes it and the new
  // value is kept in Camera_Control_Storage
  speed: 7,

  // The longest time a movement runs: the macro stops it after this many seconds without a new press of the same button,
  // also when the device never reports that the button was released (1 to 60)
  rampSafetyStopSeconds: 30,

  // true: the first manual movement (D-pad, zoom, center) while SpeakerTrack is active switches SpeakerTrack off,
  // (activating a preset counts as a manual movement), and it is switched on again after resumeTrackingSeconds without movement
  // or at the end of a call
  pauseTracking: true,

  // Seconds without a manual movement until SpeakerTrack is switched on again; 0 means never by time
  resumeTrackingSeconds: 120,

  // Both cameras in one picture (only with at least two cameras). UNVERIFIED: the Layout values of
  // Video Input SetMainVideoSource depend on the RoomOS version and the device ('Equal', 'PIP', ...); see the README
  composite: { enabled: false, layout: 'Equal' },

  // 'auto' follows the device UI language (German -> 'de', anything else -> 'en'); 'en' or 'de' forces one
  language: 'auto',

  // Overrides of single texts (keys: see the README), e.g.
  // texts: { en: { panelName: 'Cameras' }, de: { panelName: 'Kameras' } }
  texts: { en: {}, de: {} }
};
//[Camera_Control Configuration End]************************/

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
  if (isNaN(number)) {
    return 0;
  }
  return Math.round((clamp(number, min, max) - min) / (max - min) * 255);
}

//0..255 of the slider widget -> a value between min and max
function fromSlider(value, min, max) {
  const number = Number(value);
  if (isNaN(number)) {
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
function showAlert$1(title, text, seconds, context, description = 'Showing the alert') {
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

//Shared checks of the configuration block, one export each (a bundle holds only the ones it uses); keep the comments short, they are bundled
const ICON_REGEX = /^[A-Za-z0-9_-]+$/;

const configWarn = (log, context = 'checkConfig()') => (message) => log.warn({ 'Message': message, 'Associated_Function': context });

const isWhole = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;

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

//Default texts; single texts can be overridden in config.texts
const texts = {
  en: {
    panelName: 'Camera',
    pagePresets: 'Presets',
    pageControl: 'Control',
    rowPresets: 'Camera presets',
    rowCamera: 'Camera',
    rowMove: 'Move',
    rowZoom: 'Zoom',
    rowSpeed: 'Speed',
    rowTracking: 'Automatic tracking',
    noPtz: 'No connected camera can be moved.',
    camera: 'Camera {id}',
    composite: 'Both',
    preset: 'Preset {id}',
    alertTitle: 'Camera',
    switchFailed: 'The camera could not be switched.',
    presetFailed: 'The preset "{name}" could not be activated.'
  },
  de: {
    panelName: 'Kamera',
    pagePresets: 'Presets',
    pageControl: 'Steuern',
    rowPresets: 'Kamera-Presets',
    rowCamera: 'Kamera',
    rowMove: 'Bewegen',
    rowZoom: 'Zoom',
    rowSpeed: 'Geschwindigkeit',
    rowTracking: 'Automatische Verfolgung',
    noPtz: 'Keine angeschlossene Kamera lässt sich bewegen.',
    camera: 'Kamera {id}',
    composite: 'Beide',
    preset: 'Preset {id}',
    alertTitle: 'Kamera',
    switchFailed: 'Die Kamera konnte nicht umgeschaltet werden.',
    presetFailed: 'Das Preset "{name}" konnte nicht aktiviert werden.'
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

//Constants shared by the Camera_Control modules

//The name is the key in Camera_Control_Storage, so detectMacroName only accepts plain names (else the shipped name is used)
const macroName = detectMacroName('Camera_Control');

const STORAGE_MACRO = 'Camera_Control_Storage';
const STORAGE_TEMPLATE = `var memory = {
	"./_$Info": "Storage of the Camera_Control macro, do not edit"
}`;

const PREFIX = 'prjCAM_';
const PANEL_ID = 'prjCAM_panel';
const PAGE_PRESETS = 'prjCAM_page_presets';
const PAGE_CONTROL = 'prjCAM_page_control';
const W = {
  presets: 'prjCAM_presets',
  camera: 'prjCAM_camera',
  dpad: 'prjCAM_dpad',
  zoomIn: 'prjCAM_zoom_in',
  zoomOut: 'prjCAM_zoom_out',
  speed: 'prjCAM_speed',
  tracking: 'prjCAM_tracking',
  info: 'prjCAM_info'
};
//The key of the camera selector for both cameras in one picture
const COMPOSITE = 'composite';

const SPEED_KEY = 'speed';
const PAUSE_KEY = 'trackingPause';

//A Stop of a ramp that failed is sent once more after this long
const STOP_RETRY_MS = 500;
//The deadline of a tracking pause is kept in the storage at most this often while the camera is moved
const PAUSE_STORE_MS = 2000;
//A resume of SpeakerTrack that failed is tried again after this long, at most RESUME_RETRIES times
const RESUME_RETRY_MS = 30000;
const RESUME_RETRIES = 3;
//A panel that could not be saved is saved again after this long
const INSTALL_RETRY_MS = 60000;
const COMMAND_TIMEOUT_MS = 15000;
const ALERT_SECONDS = 10;
//The speed of the slider is kept in the storage at most this often while it is dragged
const SPEED_STORE_MS = 1500;
//Connectors 1..N are asked for their CameraControl CameraId
const CONNECTOR_PROBE = 8;
const LOCATIONS = ['HomeScreen', 'HomeScreenAndCallControls', 'CallControls', 'ControlPanel'];
const MAX_PRESETS_LIMIT = 50;

//The live state of the device that the panel follows: status listeners (registered before the first read), events and a snapshot

//key -> path of the status; the values are the raw strings of the device
const SOURCES = [
  ['mainSource', ['Video', 'Input', 'MainVideoSource']],
  ['speakerTrack', ['Cameras', 'SpeakerTrack', 'Status']],
  ['speakerTrackAvailability', ['Cameras', 'SpeakerTrack', 'Availability']],
  ['calls', ['SystemUnit', 'State', 'NumberOfActiveCalls']]
];

//The source ids in a value of Status Video Input MainVideoSource: a number, a text such as '1' or '1,2', an array of them,
//or an object with the id in SourceId / id / value
function sourceIdsOf(value, depth = 0) {
  if (value === undefined || value === null || depth > 3) {
    return [];
  }
  if (Array.isArray(value)) {
    return value.flatMap((item) => sourceIdsOf(item, depth + 1));
  }
  if (isPlainObject(value)) {
    const key = ['SourceId', 'id', 'Id', 'value', 'Value'].find((name) => hasOwn(value, name));
    return key === undefined ? [] : sourceIdsOf(value[key], depth + 1);
  }
  return String(value).split(/[\s,;]+/).filter(Boolean);
}

//Status Video Input Source answers an array of { id, ConnectorId, ... } on a device and an object keyed by the source id in other
//shapes; both are accepted. Resolves a Map of source id -> connector id (texts)
function parseSources(answer) {
  const map = new Map();
  const add = (id, item) => {
    if (id !== undefined && isPlainObject(item) && item.ConnectorId !== undefined && item.ConnectorId !== null && String(item.ConnectorId) !== '') {
      map.set(String(id), String(item.ConnectorId));
    }
  };
  if (Array.isArray(answer)) {
    for (const item of answer) {
      add(isPlainObject(item) ? item.id : undefined, item);
    }
  } else if (isPlainObject(answer)) {
    for (const id of Object.keys(answer)) {
      if (/^\d+$/.test(id)) {
        add(id, answer[id]);
      }
    }
  }
  return map;
}

//Does the answer of a status event mention the Connected status of a camera? (Position events of a moving camera do not)
function mentionsConnected(node, depth = 0) {
  if (!isPlainObject(node) || depth > 3) {
    return false;
  }
  return Object.keys(node).some((key) => key === 'Connected' || mentionsConnected(node[key], depth + 1));
}

function createLive({ log }) {
  const raw = {};
  const listeners = [];
  //source id -> connector id from Status Video Input Source; undefined while that cannot be read (the source id is then the connector id)
  let sources;
  let sourcesBusy = false;
  let sourcesAgain = false;
  let fallbackLogged = false;

  //The raw value of a status as the snapshot keeps it: a text, the source ids of MainVideoSource joined by commas
  function normalize(key, value) {
    if (key === 'mainSource') {
      const ids = sourceIdsOf(value);
      return ids.length === 0 ? undefined : ids.join(',');
    }
    return value === undefined || value === null ? undefined : String(value);
  }

  //The decoded state; a value the device did not report is undefined
  function snapshot() {
    const calls = raw.calls === undefined || raw.calls === '' ? NaN : Number(raw.calls);
    const ids = raw.mainSource === undefined || raw.mainSource === '' ? undefined : raw.mainSource.split(',');
    return {
      //The source ids of Status Video Input MainVideoSource as text, for example '1' or '1,2' (a composite may report several)
      mainSource: ids === undefined ? undefined : ids.join(','),
      //The connector ids of those sources through Status Video Input Source[n] ConnectorId (undefined for a source without one)
      mainConnectors: ids === undefined ? undefined : ids.map((id) => (sources === undefined ? id : sources.get(id))),
      speakerTrack: raw.speakerTrack === 'Active' ? true : raw.speakerTrack === 'Inactive' ? false : undefined,
      //true / false when the device reports the availability of SpeakerTrack, undefined when it cannot be read
      speakerTrackAvailable: raw.speakerTrackAvailability === undefined || raw.speakerTrackAvailability === '' ? undefined : raw.speakerTrackAvailability === 'Available',
      calls: isNaN(calls) ? undefined : calls
    };
  }

  //fn(key, payload) runs on every status or event after it was registered. Keys: the SOURCES, 'cameras' (a camera
  //connected or disconnected), 'pageOpened' and 'pageClosed' (payload: the PageId), 'presetListUpdated'
  const onChange = (fn) => { listeners.push(fn); };

  function notify(key, payload) {
    for (const fn of listeners) {
      try {
        fn(key, payload);
      } catch (e) {
        log.error({ 'Error': e, 'Message': 'A state listener failed', 'Associated_Function': 'notify()' });
      }
    }
  }

  function listen(root, path, handler) {
    try {
      path.reduce((node, part) => node[part], root).on(handler);
    } catch (e) {
      log.warn({ 'Error': e, 'Message': `Cannot watch ${path.join(' ')}`, 'Associated_Function': 'listen()' });
    }
  }

  //Reads Status Video Input Source; a source without a connector, or a status that cannot be read, leaves the source id as it is
  async function loadSources() {
    try {
      const answer = await withTimeout(Promise.resolve().then(() => xapi.Status.Video.Input.Source.get()), COMMAND_TIMEOUT_MS, 'Status Video Input Source');
      const map = parseSources(answer);
      if (map.size === 0) {
        throw new Error('no Source with a ConnectorId');
      }
      sources = map;
      fallbackLogged = false;
    } catch (e) {
      sources = undefined;
      if (!fallbackLogged) {
        fallbackLogged = true;
        log.debug({ 'Error': e, 'Message': 'Status Video Input Source cannot be read, the source id of the main video source is used as connector id', 'Associated_Function': 'loadSources()' });
      }
    }
  }

  //One read at a time; a change that arrives while one runs makes it run again, so an older answer never wins
  async function refreshSources() {
    if (sourcesBusy) {
      sourcesAgain = true;
      return;
    }
    sourcesBusy = true;
    try {
      do {
        sourcesAgain = false;
        await loadSources();
      } while (sourcesAgain);
    } finally {
      sourcesBusy = false;
    }
  }

  //The listeners come first; an event that arrives while the initial value is read is newer and wins
  async function start() {
    const seen = {};
    for (const [key, path] of SOURCES) {
      listen(xapi.Status, path, (value) => {
        seen[key] = true;
        raw[key] = normalize(key, value);
        notify(key);
      });
    }
    listen(xapi.Status, ['Video', 'Input', 'Source'], () => {
      refreshSources().then(() => notify('mainSource'));
    });
    listen(xapi.Status, ['Cameras', 'Camera'], (payload) => {
      if (mentionsConnected(payload)) {
        notify('cameras');
      }
    });
    listen(xapi.Event, ['UserInterface', 'Extensions', 'Event', 'PageOpened'], (event) => notify('pageOpened', event && event.PageId));
    listen(xapi.Event, ['UserInterface', 'Extensions', 'Event', 'PageClosed'], (event) => notify('pageClosed', event && event.PageId));
    //ASSUMPTION, to verify on a device: Event Camera PresetListUpdated exists; where it does not, the list is read when a page opens
    listen(xapi.Event, ['Camera', 'PresetListUpdated'], () => notify('presetListUpdated'));
    await Promise.all([refreshSources(), ...SOURCES.map(async ([key, path]) => {
      //An unknown status (SpeakerTrack on a device without it) stays undefined
      let value;
      try {
        value = await withTimeout(path.reduce((node, part) => node[part], xapi.Status).get(), COMMAND_TIMEOUT_MS, `Status ${path.join(' ')}`);
      } catch (e) {
        log.debug({ 'Error': e, 'Message': `Status ${path.join(' ')} cannot be read`, 'Associated_Function': 'start()' });
      }
      if (!seen[key] && value !== undefined && value !== null) {
        raw[key] = normalize(key, value);
      }
    })]);
  }

  //Reads one status again (a command may have failed or an event may have been missed); resolves true when the value was read
  async function refresh(key) {
    const source = SOURCES.find(([name]) => name === key);
    if (!source) {
      return false;
    }
    const path = source[1];
    try {
      const value = await withTimeout(path.reduce((node, part) => node[part], xapi.Status).get(), COMMAND_TIMEOUT_MS, `Status ${path.join(' ')}`);
      if (value === undefined || value === null) {
        return false;
      }
      raw[key] = normalize(key, value);
      return true;
    } catch (e) {
      log.debug({ 'Error': e, 'Message': `Status ${path.join(' ')} cannot be read`, 'Associated_Function': 'refresh()' });
      return false;
    }
  }

  return { start, snapshot, onChange, refresh };
}

//The connected cameras and the video input connector of each

//Status Cameras Camera answers an array of { id, Connected, ... } on a device and an object keyed by the camera id in other
//shapes; both are accepted. Resolves [{ id, connected }]
function parseCameras(answer) {
  const found = [];
  if (Array.isArray(answer)) {
    for (const item of answer) {
      if (isPlainObject(item) && item.id !== undefined) {
        found.push({ id: String(item.id), connected: String(item.Connected) === 'True' });
      }
    }
  } else if (isPlainObject(answer)) {
    for (const id of Object.keys(answer)) {
      if (/^\d+$/.test(id) && isPlainObject(answer[id])) {
        found.push({ id, connected: String(answer[id].Connected) === 'True' });
      }
    }
  }
  return found;
}

const read = (node, label) => withTimeout(Promise.resolve().then(() => node.get()), COMMAND_TIMEOUT_MS, label);

//What a camera can do: Status Cameras Camera <n> Capabilities Options holds 'p' / 't' for pan / tilt and 'z' for zoom.
//Where Options cannot be read, a camera that reports a position (Position Pan) counts as one that can pan, tilt and zoom
async function capabilitiesOf(id, log) {
  try {
    const value = await read(xapi.Status.Cameras.Camera[Number(id)].Capabilities.Options, `Status Cameras Camera ${id} Capabilities Options`);
    if (value === undefined || value === null) {
      throw new Error('no value');
    }
    const options = [].concat(value).join('').toLowerCase();
    return { canMove: options.includes('p') || options.includes('t'), canZoom: options.includes('z') };
  } catch (e) {
    log.debug({ 'Error': e, 'Message': `Status Cameras Camera ${id} Capabilities Options cannot be read, Position Pan decides`, 'Associated_Function': 'capabilitiesOf()' });
  }
  try {
    await read(xapi.Status.Cameras.Camera[Number(id)].Position.Pan, `Status Cameras Camera ${id} Position Pan`);
    return { canMove: true, canZoom: true };
  } catch {
    return { canMove: false, canZoom: false };
  }
}

//{ lowest, claimed } of the connectors 1..CONNECTOR_PROBE: lowest: camera id -> the lowest connector whose CameraControl CameraId is
//that camera; claimed: connector -> the camera id it names (any camera, also a connector that is not the lowest)
async function connectorMap(log) {
  const named = [];
  const ids = [];
  for (let n = 1; n <= CONNECTOR_PROBE; n++) {
    ids.push(n);
  }
  await Promise.all(ids.map(async (n) => {
    try {
      const value = await read(xapi.Config.Video.Input.Connector[n].CameraControl.CameraId, `Config Video Input Connector ${n} CameraControl CameraId`);
      const camera = String(value);
      if (/^\d+$/.test(camera)) {
        named.push({ connector: n, camera });
      }
    } catch (e) {
      log.debug({ 'Error': e, 'Message': `Video Input Connector ${n} CameraControl CameraId cannot be read`, 'Associated_Function': 'connectorMap()' });
    }
  }));
  named.sort((a, b) => a.connector - b.connector);
  const lowest = new Map();
  const claimed = new Map();
  for (const { connector, camera } of named) {
    claimed.set(connector, camera);
    if (lowest.has(camera)) {
      log.warn({ 'Message': `CameraId ${camera} is set on the connectors ${lowest.get(camera)} and ${connector} (CameraControl CameraId), the lowest (${lowest.get(camera)}) is used`, 'Associated_Function': 'connectorMap()' });
    } else {
      lowest.set(camera, connector);
    }
  }
  return { lowest, claimed };
}

//Resolves [{ id, connector, canMove, canZoom }] of the connected cameras by id, undefined when the cameras cannot be read.
//connector (text): the connector whose CameraControl CameraId is the camera, else the connector with the number of the camera, unless
//another camera has that connector (then undefined: the camera cannot be selected). canMove: pan or tilt, canZoom: zoom
async function readCameras(log) {
  let answer;
  try {
    answer = await read(xapi.Status.Cameras.Camera, 'Status Cameras Camera');
  } catch (e) {
    log.warn({ 'Error': e, 'Message': 'The cameras cannot be read', 'Associated_Function': 'readCameras()' });
    return undefined;
  }
  const connected = parseCameras(answer).filter((camera) => camera.connected).sort((a, b) => Number(a.id) - Number(b.id));
  const { lowest, claimed } = await connectorMap(log);
  const cameras = [];
  for (const { id } of connected) {
    let connector = lowest.get(id);
    if (connector === undefined) {
      const owner = claimed.get(Number(id));
      if (owner !== undefined && owner !== id) {
        log.warn({ 'Message': `Camera ${id} has no connector: connector ${id} belongs to camera ${owner} (CameraControl CameraId), so camera ${id} is not offered in the selector`, 'Associated_Function': 'readCameras()' });
      } else {
        connector = Number(id);
        log.debug({ 'Message': `No connector has CameraControl CameraId ${id}, connector ${id} is used for camera ${id}`, 'Associated_Function': 'readCameras()' });
      }
    }
    cameras.push({ id, connector: connector === undefined ? undefined : String(connector), ...await capabilitiesOf(id, log) });
  }
  return cameras;
}

const signature = (cameras) => JSON.stringify(cameras.map((camera) => [camera.id, camera.connector, camera.canMove, camera.canZoom]));

//What Camera_Control and Room_Control share: the SpeakerTrack check and the camera commands

//SpeakerTrack is usable when the device says it is available; only when that cannot be read, when the command exists
function createSupported(caps, snapshot) {
  const supported = { speakerTrack: false };
  let commandExists = false;
  //Resolves true when speakerTrack changed
  function update() {
    const available = snapshot().speakerTrackAvailable;
    const next = available === undefined ? commandExists : available;
    const changed = next !== supported.speakerTrack;
    supported.speakerTrack = next;
    return changed;
  }
  async function init() {
    if (snapshot().speakerTrackAvailable === undefined) {
      commandExists = await caps.hasCommand('Cameras SpeakerTrack Activate', { fallback: false });
    }
    update();
  }
  return { supported, init, update };
}

//Commands that resolve true when they worked; a failure is logged under context and resolves false
function createCameraCommands(context, timeoutMs) {
  const run = (description, task) => runCommand(description, task, { context, timeoutMs });
  return {
    run,
    //The presets of the panel carry the id as text, so it is made a number
    activatePreset: (presetId) => run('Camera Preset Activate', () => xapi.Command.Camera.Preset.Activate({ PresetId: Number(presetId) })),
    //The camera presets as [{ PresetId, Name }]; undefined when the list cannot be read
    listPresets: () => attempt(context, 'Camera Preset List', async () => {
      const answer = await withTimeout(xapi.Command.Camera.Preset.List(), timeoutMs, 'Camera Preset List');
      return [].concat((answer && answer.Preset) || []);
    }),
    setSpeakerTrack: (on) => (on
      ? run('Cameras SpeakerTrack Activate', () => xapi.Command.Cameras.SpeakerTrack.Activate())
      : run('Cameras SpeakerTrack Deactivate', () => xapi.Command.Cameras.SpeakerTrack.Deactivate())),
    showAlert: (title, text, seconds) => showAlert$1(title, text, seconds, context, 'Alert Display')
  };
}

//The xAPI commands of Camera_Control. Each resolves true when the command worked; a failure is logged and resolves false

const shared = createCameraCommands('Camera_Control', COMMAND_TIMEOUT_MS);
const { run } = shared;
const { activatePreset, listPresets, setSpeakerTrack, showAlert } = shared;

//params: { Pan: 'Left', PanSpeed: 7 } | { Tilt: 'Up', TiltSpeed: 7 } | { Zoom: 'In', ZoomSpeed: 7 } | { Pan: 'Stop' } ...
const ramp = (cameraId, params) => run('Camera Ramp', () => xapi.Command.Camera.Ramp({ CameraId: Number(cameraId), ...params }));

const resetPosition = (cameraId) => run('Camera PositionReset', () => xapi.Command.Camera.PositionReset({ CameraId: Number(cameraId) }));

//connectors: one connector id, or several for the composite (with a layout, unless it is undefined)
const setMainVideoSource = (connectors, layout) => run('Video Input SetMainVideoSource', () => xapi.Command.Video.Input.SetMainVideoSource(
  connectors.length === 1 ? { ConnectorId: Number(connectors[0]) } : { ConnectorId: connectors.map(Number), ...(layout === undefined ? {} : { Layout: layout }) }));

//ASSUMPTION, to verify on a device: xapi.doc('Command Video Input SetMainVideoSource') resolves an object with the parameters as keys,
//Layout: { ValueSpace: { type: 'Literal', Value: [...] } }. Resolves true / false when the layout is / is not in the value space,
//undefined when that cannot be read
async function layoutAllowed(layout) {
  if (typeof xapi.doc !== 'function') {
    return undefined;
  }
  try {
    const doc = await withTimeout(Promise.resolve().then(() => xapi.doc('Command Video Input SetMainVideoSource')), COMMAND_TIMEOUT_MS, 'doc SetMainVideoSource');
    const space = doc && doc.Layout && doc.Layout.ValueSpace;
    if (space && space.type === 'Literal') {
      return [].concat(space.Value).map(String).includes(layout);
    }
  } catch {
    //No documentation of the command
  }
  return undefined;
}

//SpeakerTrack: is it available, and pausing it while someone moves the camera by hand

//The first manual movement while SpeakerTrack is active switches it off ("paused"); activating a preset counts as a manual
//movement. It is switched on again after config.resumeTrackingSeconds without movement or at the end of a call.
//Someone else changing SpeakerTrack in the meantime ends the pause without a command. The pause and the deadline of the resume
//(epoch ms) are kept in the storage, so a restart of the macro goes on where it was. Nothing is paused on a device without
//SpeakerTrack (supported.speakerTrack)
function createTracking({ storage, snapshot, refresh, supported, log }) {
  let paused = false;
  let timer;
  let pausing;
  let resuming;
  //When the pause began, and when SpeakerTrack is switched on again (epoch ms; null: never by time)
  let since = 0;
  let deadline = null;
  //The value (true / false) that the status of SpeakerTrack is expected to report as the result of a command of this macro
  let expected;
  let lastCalls;
  let resumeTries = 0;

  function persist(value) {
    storage.write(PAUSE_KEY, value).catch((e) => log.warn({ 'Error': e, 'Message': 'The tracking pause could not be stored', 'Associated_Function': 'persist()' }));
  }

  //A new deadline is stored at most every PAUSE_STORE_MS; a pause that ended meanwhile is not written again
  const persistSoon = throttle(() => {
    if (paused) {
      persist({ since, deadline });
    }
  }, PAUSE_STORE_MS);

  function disarm() {
    clearTimeout(timer);
    timer = undefined;
  }

  //(Re)starts the countdown to the resume (ms: the time left, else the full time)
  function arm(ms = config.resumeTrackingSeconds * 1000) {
    disarm();
    if (ms > 0) {
      deadline = Date.now() + ms;
      timer = setTimeout(() => {
        timer = undefined;
        resume('no manual movement for a while');
      }, ms);
    } else {
      deadline = null;
    }
  }

  //The pause is over without a command (SpeakerTrack was changed by someone else)
  function forget(reason) {
    if (!paused) {
      return;
    }
    paused = false;
    expected = undefined;
    deadline = null;
    disarm();
    persist(null);
    log.info(`The tracking pause ended: ${reason}`);
  }

  async function resume(reason) {
    if (!paused) {
      return;
    }
    paused = false;
    deadline = null;
    disarm();
    persist(null);
    log.info(`SpeakerTrack is switched on again: ${reason}`);
    expected = true;
    resuming = setSpeakerTrack(true);
    const ok = await resuming;
    resuming = undefined;
    if (ok) {
      resumeTries = 0;
      return;
    }
    expected = undefined;
    await refresh('speakerTrack');
    if (snapshot().speakerTrack === true) {
      return;
    }
    //The pause stays owned (timer and storage) so SpeakerTrack is not left off for good
    if (resumeTries++ < RESUME_RETRIES) {
      paused = true;
      arm(RESUME_RETRY_MS);
      persist({ since, deadline });
    } else {
      log.warn({ 'Message': 'SpeakerTrack could not be switched on again, giving up', 'Associated_Function': 'resume()' });
    }
  }

  async function pause() {
    resumeTries = 0;
    expected = false;
    if (!await setSpeakerTrack(false)) {
      expected = undefined;
      await refresh('speakerTrack');
      return;
    }
    paused = true;
    since = Date.now();
    arm();
    persist({ since, deadline });
  }

  //Call before a manual movement (also a preset); resolves when SpeakerTrack is off (or does not have to be switched off)
  function beforeMove() {
    if (!config.pauseTracking || !supported.speakerTrack) {
      return Promise.resolve();
    }
    if (paused) {
      arm();
      persistSoon();
      return Promise.resolve();
    }
    if (pausing) {
      return pausing;
    }
    //A move during a resume waits for it and then pauses again (the device runs the commands in order)
    if (resuming) {
      return resuming.then(beforeMove, beforeMove);
    }
    if (snapshot().speakerTrack !== true && expected !== true) {
      return Promise.resolve();
    }
    pausing = pause().then(() => { pausing = undefined; }, (e) => {
      pausing = undefined;
      log.error({ 'Error': e, 'Message': 'SpeakerTrack could not be paused', 'Associated_Function': 'beforeMove()' });
    });
    return pausing;
  }

  //A movement ended: the countdown starts again
  function touch() {
    if (paused) {
      arm();
      persistSoon();
    }
  }

  //The user switched SpeakerTrack on or off with the toggle of the panel
  function manualChange() {
    forget('SpeakerTrack was switched on the panel');
  }

  //key: a key of live.js
  function onLive(key) {
    if (key === 'speakerTrack') {
      const value = snapshot().speakerTrack;
      if (expected !== undefined && value === expected) {
        expected = undefined;
      } else if (paused) {
        forget('SpeakerTrack was changed by someone else');
      }
    } else if (key === 'calls') {
      const calls = snapshot().calls;
      if (calls === 0 && lastCalls > 0) {
        resume('the call ended');
      }
      lastCalls = calls;
    }
  }

  //Takes over a pause that a macro before a restart left in the storage: a deadline that has passed resumes at once, one in the
  //future goes on with the time that is left
  async function start() {
    lastCalls = snapshot().calls;
    let stored;
    try {
      stored = await storage.read(PAUSE_KEY);
    } catch {
      //Nothing stored
    }
    if (!stored) {
      return;
    }
    if (snapshot().speakerTrack !== false) {
      persist(null);
      return;
    }
    paused = true;
    since = Number.isFinite(stored.since) ? stored.since : Date.now();
    const left = Number.isFinite(stored.deadline) ? stored.deadline - Date.now() : undefined;
    if (config.resumeTrackingSeconds === 0) {
      deadline = null;
    } else if (left === undefined) {
      arm();
    } else if (left <= 0) {
      resume('the deadline of the pause passed while the macro was not running');
      return;
    } else {
      arm(left);
    }
    log.info('A tracking pause from before the restart goes on');
  }

  return {
    start,
    beforeMove,
    touch,
    manualChange,
    onLive
  };
}

//Manual movement: pan, tilt and zoom ramps with a safety stop, and the reset of the position

const MOVES = {
  up: { axis: 'tilt', param: 'Tilt', value: 'Up', speed: 'TiltSpeed' },
  down: { axis: 'tilt', param: 'Tilt', value: 'Down', speed: 'TiltSpeed' },
  left: { axis: 'pan', param: 'Pan', value: 'Left', speed: 'PanSpeed' },
  right: { axis: 'pan', param: 'Pan', value: 'Right', speed: 'PanSpeed' },
  in: { axis: 'zoom', param: 'Zoom', value: 'In', speed: 'ZoomSpeed' },
  out: { axis: 'zoom', param: 'Zoom', value: 'Out', speed: 'ZoomSpeed' }
};
const PARAMS = { pan: 'Pan', tilt: 'Tilt', zoom: 'Zoom' };

//targets(kind): the ids of the cameras to move now, kind 'move' (pan, tilt, centre) or 'zoom'; getSpeed(): 1..15;
//tracking: see tracking.js; onManual(): called for every manual movement
function createMotion({ targets, getSpeed, tracking, onManual, log }) {
  //axis -> { move, cameras, timer, released }: the movements that were started and not stopped yet
  const ramps = new Map();

  //The movement of an axis is stopped when no press of its button arrives for this long (a maximum hold time)
  function armSafety(axis, entry) {
    clearTimeout(entry.timer);
    entry.timer = setTimeout(() => {
      if (ramps.get(axis) !== entry) {
        return;
      }
      log.info(`No release of the ${axis} button within ${config.rampSafetyStopSeconds} seconds, the movement is stopped`);
      stopAxis(axis);
    }, config.rampSafetyStopSeconds * 1000);
  }

  //Stop for one axis of one camera; a failure is tried once more (unless that camera moves on this axis again by then)
  async function stopCamera(axis, id) {
    const params = { [PARAMS[axis]]: 'Stop' };
    if (await ramp(id, params)) {
      return;
    }
    await sleep(STOP_RETRY_MS);
    const current = ramps.get(axis);
    if (current && current.cameras.includes(id)) {
      return;
    }
    if (!await ramp(id, params)) {
      log.error({ 'Message': `Camera Ramp ${PARAMS[axis]} Stop failed twice on camera ${id}, the camera may keep moving`, 'Associated_Function': 'stopCamera()' });
    }
  }

  //Stops the movement of one axis on the cameras it was started on
  function stopAxis(axis) {
    const entry = ramps.get(axis);
    if (!entry) {
      return Promise.resolve();
    }
    ramps.delete(axis);
    clearTimeout(entry.timer);
    entry.released = true;
    tracking.touch();
    return Promise.all(entry.cameras.map((id) => stopCamera(axis, id))).then(() => undefined);
  }

  async function start(move) {
    const spec = MOVES[move];
    if (!spec) {
      return;
    }
    const cameras = targets(spec.axis === 'zoom' ? 'zoom' : 'move');
    const previous = ramps.get(spec.axis);
    let dropped = [];
    if (previous) {
      //The same button again (or a repeated event while it is held) on the same cameras only extends the hold time
      if (previous.move === move && previous.cameras.length === cameras.length && cameras.every((id) => previous.cameras.includes(id))) {
        armSafety(spec.axis, previous);
        return;
      }
      //Cameras that the new movement does not cover are stopped now; the others get the new safety stop below
      clearTimeout(previous.timer);
      previous.released = true;
      dropped = previous.cameras.filter((id) => !cameras.includes(id)).map((id) => stopCamera(spec.axis, id));
    }
    const entry = { move, cameras, timer: undefined, released: false };
    ramps.set(spec.axis, entry);
    //The button may never report its release
    armSafety(spec.axis, entry);
    onManual();
    await tracking.beforeMove();
    if (entry.released) {
      await Promise.all(dropped);
      return;
    }
    const params = { [spec.param]: spec.value, [spec.speed]: getSpeed() };
    const results = await Promise.all(cameras.map((id) => ramp(id, params)));
    if (results.includes(false) && ramps.get(spec.axis) === entry) {
      log.error({ 'Message': `Camera Ramp ${spec.param} ${spec.value} failed on a camera, the ${spec.axis} movement is stopped on all cameras of the movement`, 'Associated_Function': 'start()' });
      await stopAxis(spec.axis);
    }
    await Promise.all(dropped);
  }

  //Another press or change event of a button that is held: the safety stop starts again
  function rearm(move) {
    const spec = MOVES[move];
    const entry = spec && ramps.get(spec.axis);
    if (entry && entry.move === move) {
      armSafety(spec.axis, entry);
    }
  }

  //A release only counts for the movement that is running: the release of an older direction on the same axis is ignored
  function stop(move) {
    if (!hasOwn(MOVES, move)) {
      return Promise.resolve();
    }
    const entry = ramps.get(MOVES[move].axis);
    return entry && entry.move === move ? stopAxis(MOVES[move].axis) : Promise.resolve();
  }

  //Moves every target back to its home position
  async function center() {
    const cameras = targets('move');
    onManual();
    await tracking.beforeMove();
    await Promise.all(cameras.map((id) => resetPosition(id)));
  }

  return { start, rearm, stop, center };
}

//The panel: XML, handlers of the widgets and the sync of every widget with the state of the device

const PAD = ['up', 'down', 'left', 'right'];

function createUi({ kit, widgets, storage, i18n, log, snapshot, refresh, supported, updateSupported, tracking, cameras: initialCameras, speed: initialSpeed }) {
  const t = i18n.t;
  let cameras = initialCameras || [];
  //The last read of the cameras failed: they are read again when a page of the panel opens
  let camerasReadFailed = initialCameras === undefined;
  //[{ id, name }] of the presets the page shows (at most config.maxPresets)
  let presets = [];
  let presetsCut = 0;
  //The preset that was activated last; the device has no status for it, so it stays until the camera is moved by hand
  let activePreset;
  //The camera or COMPOSITE that was selected last; the D-pad uses it while the main video source is not a camera
  let lastTarget;
  //The macro switched to the composite (or the device reports both cameras) and no other source was reported since: a report of
  //only one camera of the pair then still counts as the composite
  let compositeSticky = false;
  //A source switch or a preset activation is running: taps on the selector and the presets are ignored
  let busy = false;
  //true while a page of this panel is the open one; the panel is not saved then (saving can close the page on the device)
  let ownPageOpen = false;
  let panelDirty = false;
  let speed = initialSpeed;
  let storedSpeed = initialSpeed;
  //Widgets are only written after the panel exists on the device
  let ready = false;
  //What each widget shows as far as this macro knows: a value the user just pressed is already on the widget and needs no echo
  const known = new Map();
  let installing = Promise.resolve();
  let installTimer;

  const canMove = () => cameras.some((camera) => camera.canMove);
  const canZoom = () => cameras.some((camera) => camera.canZoom);
  const hasControl = () => canMove() || canZoom();
  //The cameras that have a connector (the others cannot be selected)
  const selectable = () => cameras.filter((camera) => camera.connector !== undefined);
  //The cameras of the composite: the two with the lowest ids and different connectors
  const compositeCameras = () => selectable().filter((camera, i, list) => list.findIndex((other) => other.connector === camera.connector) === i).slice(0, 2);
  const compositeOffered = () => config.composite.enabled && compositeCameras().length >= 2;

  //*****[Selection]**********************/
  //The camera (its id), COMPOSITE or undefined (the main video source is not a camera, or unknown) that the main video source shows.
  //Some devices report only one connector of the composite: after the composite was selected that still counts as the composite
  //until another source is reported
  function selection() {
    const connectors = snapshot().mainConnectors;
    if (connectors === undefined) {
      return undefined;
    }
    const found = connectors.map((connector) => (connector === undefined ? undefined : selectable().find((camera) => camera.connector === connector)));
    if (found.length === 0 || found.some((camera) => camera === undefined)) {
      compositeSticky = false;
      return undefined;
    }
    const shown = found.filter((camera, i) => found.indexOf(camera) === i);
    const pair = compositeCameras();
    if (compositeOffered() && shown.length === 2 && pair.every((camera) => shown.includes(camera))) {
      compositeSticky = true;
      return COMPOSITE;
    }
    if (shown.length === 1) {
      if (compositeSticky && compositeOffered() && pair.includes(shown[0])) {
        return COMPOSITE;
      }
      compositeSticky = false;
      return shown[0].id;
    }
    compositeSticky = false;
    return undefined;
  }

  //The ids of the cameras the D-pad (kind 'move') and the zoom (kind 'zoom') move now (only cameras that can)
  function targets(kind = 'move') {
    const current = selection();
    if (current !== undefined) {
      lastTarget = current;
    }
    const key = current !== undefined ? current : lastTarget;
    let chosen = key === COMPOSITE && compositeOffered() ? compositeCameras() : cameras.filter((camera) => camera.id === key);
    if (chosen.length === 0) {
      chosen = selectable().slice(0, 1);
    }
    if (chosen.length === 0) {
      chosen = cameras.slice(0, 1);
    }
    return chosen.filter((camera) => (kind === 'zoom' ? camera.canZoom : camera.canMove)).map((camera) => camera.id);
  }

  //*****[XML]****************************/
  function presetName(preset) {
    const labels = config.presetLabels;
    const label = hasOwn(labels, preset.id) && labels[preset.id] !== null && typeof labels[preset.id] === 'object' ? labels[preset.id][i18n.lang()] : undefined;
    if (typeof label === 'string' && label !== '') {
      return label;
    }
    return preset.name !== '' ? preset.name : t('preset', { id: preset.id });
  }

  function buildXml() {
    const pages = [];
    if (presets.length > 0) {
      pages.push(kit.page({
        id: PAGE_PRESETS,
        name: t('pagePresets'),
        rows: [kit.row({
          name: t('rowPresets'),
          widgets: [kit.groupButton({ id: W.presets, columns: 1, options: presets.map((preset) => ({ key: preset.id, name: presetName(preset) })) })]
        })]
      }));
    }
    if (!hasControl()) {
      //A device whose cameras cannot move (or without a camera) still gets the panel, with a note
      pages.push(kit.page({ id: PAGE_CONTROL, name: t('pageControl'), rows: [kit.row({ widgets: [kit.text({ id: W.info, text: t('noPtz') })] })] }));
    } else {
      const rows = [];
      if (selectable().length > 1) {
        const options = selectable().map((camera) => ({ key: camera.id, name: t('camera', { id: camera.id }) }));
        if (compositeOffered()) {
          options.push({ key: COMPOSITE, name: t('composite') });
        }
        rows.push(kit.row({ name: t('rowCamera'), widgets: [kit.groupButton({ id: W.camera, options })] }));
      }
      if (canMove()) {
        rows.push(kit.row({ name: t('rowMove'), widgets: [kit.dpad({ id: W.dpad })] }));
      }
      if (canZoom()) {
        rows.push(kit.row({ name: t('rowZoom'), widgets: [kit.iconButton({ id: W.zoomOut, icon: 'Minus' }), kit.iconButton({ id: W.zoomIn, icon: 'Plus' })] }));
      }
      rows.push(kit.row({ name: t('rowSpeed'), widgets: [kit.slider({ id: W.speed })] }));
      if (supported.speakerTrack) {
        rows.push(kit.row({ name: t('rowTracking'), widgets: [kit.toggle({ id: W.tracking })] }));
      }
      pages.push(kit.page({ id: PAGE_CONTROL, name: t('pageControl'), rows }));
    }
    return kit.panel({ id: PANEL_ID, name: t('panelName'), location: config.location, icon: config.icon, pages });
  }

  //*****[Sync]***************************/
  //Writes a value to a widget unless the widget shows it already
  async function show(id, value) {
    const text = String(value);
    if (!ready || known.get(id) === text) {
      return;
    }
    known.set(id, text);
    if (!await widgets.set(id, text)) {
      known.delete(id);
    }
  }

  async function hide(id) {
    if (!ready || known.get(id) === '') {
      return;
    }
    known.set(id, '');
    if (!await widgets.unset(id)) {
      known.delete(id);
    }
  }

  function syncCamera() {
    if (selectable().length < 2 || !hasControl()) {
      return;
    }
    const current = selection();
    if (current === undefined) {
      hide(W.camera);
    } else {
      show(W.camera, current);
    }
  }

  function syncPresets() {
    if (presets.length === 0) {
      return;
    }
    if (activePreset === undefined) {
      hide(W.presets);
    } else {
      show(W.presets, activePreset);
    }
  }

  function syncSpeed() {
    if (hasControl()) {
      show(W.speed, toSlider(speed, 1, 15));
    }
  }

  function syncTracking() {
    const { speakerTrack } = snapshot();
    if (hasControl() && supported.speakerTrack && speakerTrack !== undefined) {
      show(W.tracking, onOff(speakerTrack));
    }
  }

  function syncAll() {
    syncCamera();
    syncPresets();
    syncSpeed();
    syncTracking();
  }

  //*****[Install]************************/
  //Saves the panel when it changed (or is missing); a saved panel has lost its widget values, so everything is written again
  async function install() {
    clearTimeout(installTimer);
    installTimer = undefined;
    const xml = buildXml();
    const result = await installPanel({ id: PANEL_ID, xml, storage, log });
    if (result.saved) {
      widgets.reset();
      known.clear();
    }
    if (!result.ok) {
      log.warn({ 'Message': `The panel could not be installed, trying again in ${INSTALL_RETRY_MS / 1000} s`, 'Associated_Function': 'install()' });
      clearTimeout(installTimer);
      installTimer = setTimeout(() => { installTimer = undefined; rebuild(); }, INSTALL_RETRY_MS);
      return;
    }
    ready = ready || result.ok;
    syncAll();
  }

  //One install at a time (language, camera and preset changes can come quickly).
  //While a page of this panel is open the panel is never saved: the request waits until the page is closed or another page opens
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

  //*****[Cameras and presets]************/
  let camerasBusy = false;
  let camerasAgain = false;

  //A camera connected or disconnected: the selector, the connectors and the panel follow
  async function refreshCameras() {
    if (camerasBusy) {
      camerasAgain = true;
      return;
    }
    camerasBusy = true;
    try {
      do {
        camerasAgain = false;
        const next = await readCameras(log);
        camerasReadFailed = next === undefined;
        if (next !== undefined && signature(next) !== signature(cameras)) {
          cameras = next;
          await rebuild();
        }
      } while (camerasAgain);
    } finally {
      camerasBusy = false;
    }
  }

  //Reads the presets of the device; the panel is saved again when the list changed (unless rebuildOnChange is false)
  async function readPresets({ rebuildOnChange }) {
    const list = await listPresets();
    if (list === undefined) {
      return;
    }
    const all = list.filter((preset) => preset && preset.PresetId !== undefined)
      .map((preset) => ({ id: String(preset.PresetId), name: preset.Name === undefined || preset.Name === null ? '' : String(preset.Name) }));
    const next = all.slice(0, config.maxPresets);
    if (all.length > next.length) {
      if (presetsCut !== all.length) {
        log.warn({ 'Message': `The device has ${all.length} camera presets, only the first ${next.length} are shown (maxPresets)`, 'Associated_Function': 'refreshPresets()' });
      }
      presetsCut = all.length;
    } else {
      presetsCut = 0;
    }
    if (JSON.stringify(next) === JSON.stringify(presets)) {
      return;
    }
    presets = next;
    if (activePreset !== undefined && !presets.some((preset) => preset.id === activePreset)) {
      activePreset = undefined;
      syncPresets();
    }
    if (rebuildOnChange) {
      await rebuild();
    }
  }

  //One read at a time; a request that arrives while one runs makes it run once more afterwards, so an older read never overwrites a newer one
  let presetsRun;
  let presetsAgain = false;

  function refreshPresets({ rebuildOnChange = true } = {}) {
    if (presetsRun) {
      presetsAgain = true;
      return presetsRun;
    }
    presetsRun = (async () => {
      try {
        await readPresets({ rebuildOnChange });
        while (presetsAgain) {
          presetsAgain = false;
          await readPresets({ rebuildOnChange: true });
        }
      } finally {
        presetsRun = undefined;
        presetsAgain = false;
      }
    })();
    return presetsRun;
  }

  function clearPreset() {
    if (activePreset !== undefined) {
      activePreset = undefined;
      syncPresets();
    }
  }

  //*****[Live]***************************/
  //The key of a state of live.js
  function onLive(key, payload) {
    if (key === 'mainSource') {
      syncCamera();
    } else if (key === 'speakerTrack') {
      syncTracking();
    } else if (key === 'speakerTrackAvailability') {
      if (updateSupported()) {
        //The row comes or goes: render the panel again, install it and sync
        rebuild();
      }
    } else if (key === 'cameras') {
      refreshCameras();
    } else if (key === 'pageOpened') {
      ownPageOpen = payload === PAGE_PRESETS || payload === PAGE_CONTROL;
      if (ownPageOpen) {
        if (camerasReadFailed) {
          refreshCameras().catch((e) => log.error({ 'Error': e, 'Message': 'Reading the cameras again failed', 'Associated_Function': 'pageOpened' }));
        }
        refreshPresets();
      } else {
        flushDirty();
      }
    } else if (key === 'pageClosed') {
      if (payload === PAGE_PRESETS || payload === PAGE_CONTROL) {
        ownPageOpen = false;
        flushDirty();
      }
    } else if (key === 'presetListUpdated') {
      refreshPresets();
    }
  }

  //*****[Handlers]***********************/
  const motion = createMotion({ targets, getSpeed: () => speed, tracking, onManual: clearPreset, log });

  function storeSpeed() {
    if (speed === storedSpeed) {
      return;
    }
    storedSpeed = speed;
    storage.write(SPEED_KEY, speed).catch((e) => log.warn({ 'Error': e, 'Message': 'The speed could not be stored', 'Associated_Function': 'storeSpeed()' }));
  }
  const storeSpeedSoon = throttle(storeSpeed, SPEED_STORE_MS);

  const alert = (text) => showAlert(t('alertTitle'), text, ALERT_SECONDS);

  async function selectCamera(key) {
    let connectors;
    let layout;
    if (key === COMPOSITE && compositeOffered()) {
      connectors = compositeCameras().map((camera) => camera.connector);
      layout = config.composite.layout;
      if (await layoutAllowed(layout) === false) {
        log.warn({ 'Message': `The device does not list the layout "${layout}" for Video Input SetMainVideoSource, the composite is sent without a layout`, 'Associated_Function': 'selectCamera()' });
        layout = undefined;
      }
    } else {
      const camera = selectable().find((entry) => entry.id === key);
      if (!camera) {
        return false;
      }
      connectors = [camera.connector];
    }
    return setMainVideoSource(connectors, layout);
  }

  async function onCamera(event) {
    const key = event.Value;
    const valid = selectable().some((camera) => camera.id === key) || (key === COMPOSITE && compositeOffered());
    if (event.Type !== 'released' || !valid) {
      return;
    }
    if (busy) {
      log.info(`Camera "${key}" was tapped while the camera or a preset is being switched, it is ignored`);
      known.delete(W.camera);
      syncCamera();
      return;
    }
    busy = true;
    known.set(W.camera, key);
    //A device that reports only one connector of the composite must not turn the selector back to that camera
    const wasSticky = compositeSticky;
    compositeSticky = key === COMPOSITE;
    let ok = false;
    try {
      ok = await selectCamera(key);
    } finally {
      busy = false;
    }
    if (ok) {
      lastTarget = key;
      return;
    }
    //The widget shows what was pressed: alert and show the real source again
    compositeSticky = wasSticky;
    known.delete(W.camera);
    alert(t('switchFailed'));
    await refresh('mainSource');
    syncCamera();
  }

  async function onPreset(event) {
    const preset = presets.find((entry) => entry.id === event.Value);
    if (event.Type !== 'released' || !preset) {
      return;
    }
    if (busy) {
      log.info(`Preset "${preset.id}" was tapped while the camera or a preset is being switched, it is ignored`);
      known.delete(W.presets);
      syncPresets();
      return;
    }
    busy = true;
    known.set(W.presets, preset.id);
    let ok = false;
    try {
      //A preset is a manual framing: SpeakerTrack is paused like for a manual move, before the preset moves the camera
      await tracking.beforeMove();
      ok = await activatePreset(preset.id);
    } finally {
      busy = false;
    }
    if (ok) {
      //The list may have changed while the command ran: a preset that is gone has no highlight
      activePreset = presets.some((entry) => entry.id === preset.id) ? preset.id : undefined;
      syncPresets();
      return;
    }
    known.delete(W.presets);
    alert(t('presetFailed', { name: presetName(preset) }));
    syncPresets();
    await refreshPresets();
  }

  function registerHandlers() {
    widgets.on(W.presets, onPreset);
    widgets.on(W.camera, onCamera);
    widgets.on(W.dpad, (event) => {
      if (event.Type === 'pressed') {
        if (event.Value === 'center') {
          return motion.center();
        }
        return PAD.includes(event.Value) ? motion.start(event.Value) : undefined;
      }
      if (event.Type === 'changed' && PAD.includes(event.Value)) {
        return motion.rearm(event.Value);
      }
      if (event.Type === 'released' && PAD.includes(event.Value)) {
        return motion.stop(event.Value);
      }
      return undefined;
    });
    for (const [id, move] of [[W.zoomIn, 'in'], [W.zoomOut, 'out']]) {
      widgets.on(id, (event) => {
        if (event.Type === 'pressed') {
          return motion.start(move);
        }
        if (event.Type === 'changed') {
          return motion.rearm(move);
        }
        return event.Type === 'released' ? motion.stop(move) : undefined;
      });
    }
    widgets.on(W.speed, (event) => {
      if (event.Type === 'released') {
        storeSpeed();
        return;
      }
      if (event.Type !== 'changed' || !/^\d+$/.test(String(event.Value))) {
        return;
      }
      known.set(W.speed, String(Number(event.Value)));
      speed = fromSlider(event.Value, 1, 15);
      storeSpeedSoon();
    });
    widgets.on(W.tracking, async (event) => {
      if (event.Type !== 'changed' || !supported.speakerTrack) {
        return;
      }
      tracking.manualChange();
      known.set(W.tracking, onOff(isOn(event.Value)));
      if (!await setSpeakerTrack(isOn(event.Value))) {
        known.delete(W.tracking);
        await refresh('speakerTrack');
        syncTracking();
      }
    });
  }

  async function start() {
    await refreshPresets({ rebuildOnChange: false });
    await rebuild();
  }

  return { registerHandlers, start, rebuild, onLive };
}

//Entry point: the Camera_Control panel with camera presets, pan/tilt/zoom, an optional composite and pausing of tracking

const log = createLogger(macroName);

//A wrong value in the configuration falls back to the default instead of breaking the panel
function checkConfig() {
  const warn = configWarn(log);
  checkOneOf(config, 'location', LOCATIONS, 'HomeScreenAndCallControls', warn);
  checkIcon(config, 'Camera', warn);
  if (!isPlainObject(config.presetLabels)) {
    warn('presetLabels must be an object, the names of the presets are used');
    config.presetLabels = {};
  }
  checkNumbers(config, [
    ['maxPresets', 20, 1, MAX_PRESETS_LIMIT],
    ['speed', 7, 1, 15],
    ['rampSafetyStopSeconds', 30, 1, 60]
  ], warn);
  checkFlags(config, [['pauseTracking', true]], warn);
  checkNumbers(config, [['resumeTrackingSeconds', 120, 0, 86400]], warn);
  if (!isPlainObject(config.composite)) {
    log.warn({ 'Message': 'composite must be an object, the composite is switched off', 'Associated_Function': 'checkConfig()' });
    config.composite = { enabled: false, layout: 'Equal' };
  }
  config.composite.enabled = config.composite.enabled === true;
  if (typeof config.composite.layout !== 'string' || !/^[A-Za-z0-9_-]+$/.test(config.composite.layout)) {
    log.warn({ 'Message': 'composite.layout must be a text such as \'Equal\', \'Equal\' is used', 'Associated_Function': 'checkConfig()' });
    config.composite.layout = 'Equal';
  }
}

//The speed kept in the storage, else the one of the configuration
async function readSpeed(storage) {
  try {
    const stored = await storage.read(SPEED_KEY);
    if (Number.isInteger(stored) && stored >= 1 && stored <= 15) {
      return stored;
    }
  } catch {
    //Nothing stored yet
  }
  return config.speed;
}

async function init() {
  checkConfig();
  //Widget events are listened to from the start; the handlers are registered before the panel exists
  const widgets = createWidgets({ log });
  widgets.start();
  const storage = createStorage({ storageMacro: STORAGE_MACRO, template: STORAGE_TEMPLATE, localScript: macroName, logValues: false });
  try {
    await storage.memoryInit();
  } catch (e) {
    log.error({ 'Error': e, 'Message': `${STORAGE_MACRO} is not available, the panel is saved on every start`, 'Associated_Function': 'init()' });
  }
  const i18n = createI18n({ texts, overrides: config.texts, language: config.language });
  await i18n.init();
  const kit = createPanelKit(PREFIX);
  const caps = createCapabilities();
  const live = createLive({ log });
  //let: a listener may read it before it is assigned (a const would throw)
  let ui = undefined;
  const { supported, init: initSupported, update: updateSupported } = createSupported(caps, live.snapshot);
  const tracking = createTracking({ storage, snapshot: live.snapshot, refresh: live.refresh, supported, log });
  //The listeners of the live state come before its first read
  live.onChange((key) => tracking.onLive(key));
  live.onChange((key, payload) => ui && ui.onLive(key, payload));
  await live.start();
  await initSupported();
  await tracking.start();
  const speed = await readSpeed(storage);
  //undefined: the read failed (the ui reads again when a page opens); [] is a device without a camera
  const cameras = await readCameras(log);
  //No await between reading the cameras and the ui, so no camera event is missed
  ui = createUi({ kit, widgets, storage, i18n, log, snapshot: live.snapshot, refresh: live.refresh, supported, updateSupported, tracking, cameras, speed });
  ui.registerHandlers();
  i18n.onChange(() => ui.rebuild());
  await ui.start();
}

init().catch((e) => log.error({ 'Error': e, 'Message': 'Camera_Control stopped working (fail-safe), the cameras keep their state', 'Associated_Function': 'init()' }));
