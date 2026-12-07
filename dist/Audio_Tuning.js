/********************************************************
Audio_Tuning 1-0-3

A panel for the audio settings of the device: default and ring volume, the levels of the microphones, inputs and outputs per
connector, noise reduction, dereverberation, noise removal, music mode (in a call), the equalizer of a connector and an optional
equalizer editor (bass, presence, treble), looks of the administrator and of the users, a reset to the values of the first start
and an optional reset on standby. Every setting is found on the device (xapi.doc). Risky settings (microphones on or off, echo
control, phantom power, ultrasound, ...) are offered only with a PIN, and every change of them asks for it. English and German texts.

Changelog
1-0-3  A value whose write and read-back both failed shows as unknown and can be set again
1-0-2  A failed first panel save is tried again after a minute; after a baseline read error Reset reads it again (or says it failed)
1-0-1  When xapi.doc does not answer, the panel of an earlier start is kept and the settings are looked up again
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
   Audio_Tuning_Storage
   - Audio_Tuning_Storage is created automatically when this script loads
   - It holds the hash of the saved panel, the baseline (the values of the first start), the values of the equalizer
     bands, the PIN lockout and the looks the users saved
********************************************************/
import xapi from 'xapi';

//Configuration that is edited on the device
//[Audio_Tuning Configuration Start]************************/
const config = {
  // Where the panel button is shown: 'HomeScreen', 'HomeScreenAndCallControls', 'CallControls', 'ControlPanel' or 'Hidden'
  location: 'ControlPanel',

  // Icon of the panel button. The name must be an icon that RoomOS has built in (for example 'Volume', 'Microphone', 'Sliders')
  icon: 'Volume',

  // The settings on the panel, in this order. A setting the device does not have is left out. Everyday settings:
  // 'DefaultVolume', 'RingVolume', 'LineLevel', 'OutputHdmiLevel', 'MicLevel', 'MicNoiseReduction', 'MicDereverberation',
  // 'UsbMicLevel', 'MicrophoneMode', 'NoiseRemoval', 'MusicMode', 'HdmiLevel', 'MicEqualizerMode', 'MicEqualizerId',
  // 'LineEqualizerMode', 'LineEqualizerId'.
  // Risky settings, offered only with a pin below (every change asks for it): 'UltrasoundMaxVolume', 'InternalSpeakerMode',
  // 'LineMode', 'MicMode', 'MicEchoControl', 'UsbMicEchoControl', 'PhantomPower', 'AGC', 'NoiseRemovalMode', 'HdmiMode', 'UsbcLevel'
  settings: ['DefaultVolume', 'RingVolume', 'LineLevel', 'OutputHdmiLevel', 'MicLevel', 'MicNoiseReduction', 'MicDereverberation',
    'UsbMicLevel', 'MicrophoneMode', 'NoiseRemoval', 'MusicMode', 'HdmiLevel', 'MicEqualizerMode', 'MicEqualizerId',
    'LineEqualizerMode', 'LineEqualizerId'],

  // PIN for the risky settings: 4 to 8 digits as text, e.g. '4711'. '' = no risky settings
  pin: '',

  // After a right PIN, further changes of risky settings need no PIN for this many minutes (0 to 60; 0 = ask every time)
  unlockMinutes: 5,

  // Connector settings are looked for on the connectors 1 to maxConnectors (1 to 16)
  maxConnectors: 8,

  // The connectors to offer per type, e.g. { Microphone: [2, 3] }; [] means all that were found. HDMI is the HDMI input, Line the line
  // out, OutputHDMI the HDMI output, USBC the USB-C input
  connectors: { Microphone: [], USBMicrophone: [], HDMI: [], Line: [], OutputHDMI: [], USBC: [] },

  // Names of single connectors, e.g. { 'Microphone.2': { en: 'Lectern', de: 'Pult' } } (a text is used for both languages)
  connectorNames: {},

  // Equalizer editor (Codec Pro, Codec EQ, Room 70 G2, Panorama): Bass, Presence and Treble of equalizer equalizerId (1 to 8),
  // written to the sections given. 0 = off. Use an equalizer that the Audio Console does not use
  eqEditor: { equalizerId: 0, sections: [1, 2, 3] },

  // Looks of the administrator, at most 6, each with a button on the page "Profiles", e.g.
  // looks: [{ name: { en: 'Lecture', de: 'Vortrag' }, values: { DefaultVolume: 60, 'MicLevel.2': 18, NoiseRemoval: 'On' } }]
  looks: [],

  // How many looks the users can save on the panel (0 to 6), kept in Audio_Tuning_Storage
  userLooks: 3,

  // true: when the device goes into standby, the settings go back to the values they had at the first start of this macro
  resetOnStandby: true,

  // 'auto' follows the device UI language (German -> 'de', anything else -> 'en'); 'en' or 'de' forces one
  language: 'auto',

  // Overrides of single texts (keys: see the README), e.g.
  // texts: { en: { panelName: 'Sound' }, de: { panelName: 'Ton' } }
  texts: { en: {}, de: {} }
};
//[Audio_Tuning Configuration End]************************/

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

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

function onOff(bool) {
  return bool ? 'on' : 'off';
}

//Helpers that many macros repeat (not in xapi.js, which USB Mode bundles whole)

//Resolves true when the command worked, false after a logged failure; label is what a timeout says
function runCommand(description, task, { context = 'runCommand()', timeoutMs = 15000, label = description } = {}) {
  return attempt(context, description, async () => {
    await withTimeout(task(), timeoutMs, label);
    return true;
  }).then(Boolean);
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

//PIN protection of an action: a TextInput prompt, wrong-entry counting and a lockout that doubles up to a maximum

const PIN_REGEX = /^\d{4,8}$/;
const COMMAND_TIMEOUT_MS$1 = 15000;
const ALERT_SECONDS = 10;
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
      Duration: ALERT_SECONDS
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

//Default texts; single texts can be overridden in config.texts. The PIN texts are merged in from shared/pin.js.
//A connector row is named '<connector>: <row>', e.g. 'Microphone 2: Level' (at most 30 characters together, see test/audio-tuning)

const texts = {
  en: {
    ...PIN_TEXTS.en,
    panelName: 'Audio',
    pageOutput: 'Output',
    pageMics: 'Microphones',
    pageInputs: 'Inputs',
    pageEq: 'Equalizer',
    pageLooks: 'Profiles',
    rowDefaultVolume: 'Default volume',
    rowRingVolume: 'Ring volume',
    rowLineLevel: 'Level',
    rowOutputHdmiLevel: 'Level',
    rowMicLevel: 'Level',
    rowMicNoiseReduction: 'Noise reduction',
    rowMicDereverberation: 'Dereverberation',
    rowUsbMicLevel: 'Level',
    rowMicrophoneMode: 'Microphone mode',
    rowNoiseRemoval: 'Noise removal',
    rowMusicMode: 'Music mode',
    rowHdmiLevel: 'Level',
    rowMicEqualizerMode: 'Equalizer',
    rowMicEqualizerId: 'EQ number',
    rowLineEqualizerMode: 'Equalizer',
    rowLineEqualizerId: 'EQ number',
    rowUltrasoundMaxVolume: 'Ultrasound maximum',
    rowInternalSpeakerMode: 'Internal speaker',
    rowLineMode: 'Active',
    rowMicMode: 'Active',
    rowMicEchoControl: 'Echo control',
    rowUsbMicEchoControl: 'Echo control',
    rowPhantomPower: 'Phantom power',
    rowAGC: 'Automatic gain',
    rowNoiseRemovalMode: 'Noise removal mode',
    rowHdmiMode: 'Active',
    rowUsbcLevel: 'Level',
    rowEqBass: 'Bass',
    rowEqPresence: 'Presence',
    rowEqTreble: 'Treble',
    rowReset: 'Original values',
    connMicrophone: 'Microphone {connector}',
    connUSBMicrophone: 'USB microphone {connector}',
    connHDMI: 'HDMI in {connector}',
    connLine: 'Line out {connector}',
    connOutputHDMI: 'HDMI out {connector}',
    connUSBC: 'USB-C {connector}',
    pinHint: '(PIN)',
    look: 'Profile {n}',
    apply: 'Apply',
    save: 'Save',
    reset: 'Reset',
    statusSaved: 'Profile {n} saved',
    statusApplied: '{name} applied',
    statusEmpty: 'Profile {n} is empty',
    statusReset: 'Reset done',
    statusResetFailed: 'Reset failed, the saved values cannot be read',
    statusSaveFailed: 'Profile {n} could not be saved',
    statusSetFailed: 'A value could not be set',
    statusUnavailable: 'Not available on this device',
    statusCallOnly: 'Only during a call'
  },
  de: {
    ...PIN_TEXTS.de,
    panelName: 'Audio',
    pageOutput: 'Ausgabe',
    pageMics: 'Mikrofone',
    pageInputs: 'Eingänge',
    pageEq: 'Equalizer',
    pageLooks: 'Profile',
    rowDefaultVolume: 'Standardlautstärke',
    rowRingVolume: 'Klingeltonlautstärke',
    rowLineLevel: 'Pegel',
    rowOutputHdmiLevel: 'Pegel',
    rowMicLevel: 'Pegel',
    rowMicNoiseReduction: 'Rauschfilter',
    rowMicDereverberation: 'Enthallung',
    rowUsbMicLevel: 'Pegel',
    rowMicrophoneMode: 'Mikrofonmodus',
    rowNoiseRemoval: 'Geräuschentfernung',
    rowMusicMode: 'Musikmodus',
    rowHdmiLevel: 'Pegel',
    rowMicEqualizerMode: 'Equalizer',
    rowMicEqualizerId: 'EQ-Nummer',
    rowLineEqualizerMode: 'Equalizer',
    rowLineEqualizerId: 'EQ-Nummer',
    rowUltrasoundMaxVolume: 'Ultraschall maximal',
    rowInternalSpeakerMode: 'Interner Lautsprecher',
    rowLineMode: 'Aktiv',
    rowMicMode: 'Aktiv',
    rowMicEchoControl: 'Echofilter',
    rowUsbMicEchoControl: 'Echofilter',
    rowPhantomPower: 'Phantomspeisung',
    rowAGC: 'Automatische Verstärkung',
    rowNoiseRemovalMode: 'Geräuschentfernung Modus',
    rowHdmiMode: 'Aktiv',
    rowUsbcLevel: 'Pegel',
    rowEqBass: 'Bass',
    rowEqPresence: 'Präsenz',
    rowEqTreble: 'Höhen',
    rowReset: 'Ursprüngliche Werte',
    connMicrophone: 'Mikrofon {connector}',
    connUSBMicrophone: 'USB-Mikrofon {connector}',
    connHDMI: 'HDMI-Eingang {connector}',
    connLine: 'Line-Out {connector}',
    connOutputHDMI: 'HDMI-Ausgang {connector}',
    connUSBC: 'USB-C {connector}',
    pinHint: '(PIN)',
    look: 'Profil {n}',
    apply: 'Anwenden',
    save: 'Speichern',
    reset: 'Zurücksetzen',
    statusSaved: 'Profil {n} gespeichert',
    statusApplied: '{name} angewendet',
    statusEmpty: 'Profil {n} ist leer',
    statusReset: 'Zurückgesetzt',
    statusResetFailed: 'Zurücksetzen fehlgeschlagen, die gespeicherten Werte sind nicht lesbar',
    statusSaveFailed: 'Profil {n} konnte nicht gespeichert werden',
    statusSetFailed: 'Ein Wert konnte nicht gesetzt werden',
    statusUnavailable: 'Auf diesem Gerät nicht verfügbar',
    statusCallOnly: 'Nur während eines Anrufs'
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

//Constants shared by the Audio_Tuning modules

//The name is the key in Audio_Tuning_Storage, so detectMacroName only accepts plain names (else the shipped name is used)
const macroName = detectMacroName('Audio_Tuning');

const STORAGE_MACRO = 'Audio_Tuning_Storage';
const STORAGE_TEMPLATE = `var memory = {
	"./_$Info": "Storage of the Audio_Tuning macro, do not edit"
}`;

const PREFIX = 'prjAUD_';
const PANEL_ID = 'prjAUD_panel';
const PIN_FEEDBACK_ID = 'prjAUD_pin';
//The pages in the order of the panel (a page without rows is left out)
const PAGES = ['output', 'mics', 'inputs', 'eq'];
const pageId = (page) => `${PREFIX}page_${page}`;
const PAGE_LOOKS = pageId('looks');
const W = {
  musicMode: 'prjAUD_musicmode',
  reset: 'prjAUD_reset',
  status: 'prjAUD_status'
};
//The widget of a setting: 'MicLevel.2' -> prjAUD_miclevel_2
const widgetId = (key) => `${PREFIX}${key.toLowerCase().replace('.', '_')}`;
const adminLookId = (i) => `${PREFIX}look_a${i}`;
const userApplyId = (i) => `${PREFIX}look_u${i}_apply`;
const userSaveId = (i) => `${PREFIX}look_u${i}_save`;

//The group of the tuning engine (one: the device)
const GROUP = 'device';
const MUSIC_MODE = 'MusicMode';

//Storage keys: the values of the first start, the user looks (+ '.u' + slot), an equalizer band (+ '.' + band)
const BASELINE_KEY = 'baseline';
const LOOKS_KEY = 'looks';
const EQ_KEY = 'eq';

const COMMAND_TIMEOUT_MS = 15000;
//When xapi.doc does not answer, the settings are looked up again this often, at most RETRY_MAX times
const RETRY_MS = 5 * 60000;
const RETRY_MAX = 12;
//The panel is saved again this often after a failed save
const INSTALL_RETRY_MS = 60000;
const MAX_ROWS = 20;
//Switching between the pages of the panel closes one page and opens the next: the PIN gate locks only when no page of it opens within this time
const TAB_SWITCH_MS = 1000;
//Discovery stops looking for further settings after this long (a device whose xapi.doc hangs)
const DISCOVERY_MS = 60000;
const MAX_LOOKS = 6;
const MAX_USER_LOOKS = 6;
const LOCATIONS = ['HomeScreen', 'HomeScreenAndCallControls', 'CallControls', 'ControlPanel', 'Hidden'];

//The settings Audio_Tuning knows: key -> { path, page, risky, unit, connector }. {n} in a path is the connector number;
//connector is the type in config.connectors (and the label of the row). Paths as in the RoomOS 11.5 API reference
const level = (path, page, extra) => ({ path, page, unit: 'dB', ...extra });
const risky = (path, page, extra) => ({ path, page, risky: true, ...extra });
const MIC = 'Audio Input Microphone {n}';
const USB_MIC = 'Audio Input USBMicrophone {n}';
const LINE = 'Audio Output Line {n}';

const CATALOGUE = {
  //Everyday
  DefaultVolume: { path: 'Audio DefaultVolume', page: 'output' },
  RingVolume: { path: 'Audio SoundsAndAlerts RingVolume', page: 'output' },
  LineLevel: level(`${LINE} Level`, 'output', { connector: 'Line' }),
  OutputHdmiLevel: level('Audio Output HDMI {n} Level', 'output', { connector: 'OutputHDMI' }),
  MicLevel: level(`${MIC} Level`, 'mics', { connector: 'Microphone' }),
  MicNoiseReduction: { path: `${MIC} EchoControl NoiseReduction`, page: 'mics', connector: 'Microphone' },
  MicDereverberation: { path: `${MIC} EchoControl Dereverberation`, page: 'mics', connector: 'Microphone' },
  UsbMicLevel: level(`${USB_MIC} Level`, 'mics', { connector: 'USBMicrophone' }),
  MicrophoneMode: { path: 'Audio Input MicrophoneMode', page: 'mics' },
  //Runtime: Status Audio Microphones NoiseRemoval, written with the commands Activate / Deactivate (discovery.js)
  NoiseRemoval: { path: 'command:NoiseRemoval', page: 'mics' },
  //Runtime, outside the engine (no baseline, looks or reset): only in a call
  MusicMode: { page: 'mics' },
  HdmiLevel: level('Audio Input HDMI {n} Level', 'inputs', { connector: 'HDMI' }),
  MicEqualizerMode: { path: `${MIC} Equalizer Mode`, page: 'eq', connector: 'Microphone' },
  MicEqualizerId: { path: `${MIC} Equalizer ID`, page: 'eq', connector: 'Microphone' },
  LineEqualizerMode: { path: `${LINE} Equalizer Mode`, page: 'eq', connector: 'Line' },
  LineEqualizerId: { path: `${LINE} Equalizer ID`, page: 'eq', connector: 'Line' },
  //Risky: only with a PIN, and each change asks for it
  UltrasoundMaxVolume: risky('Audio Ultrasound MaxVolume', 'output'),
  InternalSpeakerMode: risky('Audio Output InternalSpeaker Mode', 'output'),
  LineMode: risky(`${LINE} Mode`, 'output', { connector: 'Line' }),
  MicMode: risky(`${MIC} Mode`, 'mics', { connector: 'Microphone' }),
  MicEchoControl: risky(`${MIC} EchoControl Mode`, 'mics', { connector: 'Microphone' }),
  UsbMicEchoControl: risky(`${USB_MIC} EchoControl Mode`, 'mics', { connector: 'USBMicrophone' }),
  PhantomPower: risky('Audio Microphones PhantomPower', 'mics'),
  AGC: risky('Audio Microphones AGC', 'mics'),
  NoiseRemovalMode: risky('Audio Microphones NoiseRemoval Mode', 'mics'),
  HdmiMode: risky('Audio Input HDMI {n} Mode', 'inputs', { connector: 'HDMI' }),
  UsbcLevel: risky('Audio Input USBC {n} Level', 'inputs', { connector: 'USBC', unit: 'dB' })
};

const KEYS = Object.keys(CATALOGUE);
const EVERYDAY = KEYS.filter((key) => !CATALOGUE[key].risky);
//The connector types an admin can filter (config.connectors) and name (config.connectorNames); HDMI is the input, Line the line out
const CONNECTORS = ['Microphone', 'USBMicrophone', 'HDMI', 'Line', 'OutputHDMI', 'USBC'];

//The bands of the equalizer editor: pseudo-path eq:<band>, one section each of config.eqEditor.sections
const BANDS = [
  { band: 'bass', key: 'EqBass', FilterType: 'lowshelf', Frequency: '120', Q: '0.7' },
  { band: 'presence', key: 'EqPresence', FilterType: 'peaking', Frequency: '2500', Q: '1.0' },
  { band: 'treble', key: 'EqTreble', FilterType: 'highshelf', Frequency: '8000', Q: '0.7' }
];
const BAND_SPACE = { type: 'Integer', min: -12, max: 12 };

//The settings of the device: every setting of config.settings that xapi.doc documents, per connector where the path has {n},
//noise removal and music mode (runtime states), and the bands of the equalizer editor

const ON_OFF = { type: 'Literal', values: ['On', 'Off'] };
const NOISE_REMOVAL = 'Audio Microphones NoiseRemoval';
const NOISE_REMOVAL_MODE = 'Audio Microphones NoiseRemoval Mode';

const run = (label, task) => withTimeout(Promise.resolve().then(task), COMMAND_TIMEOUT_MS, label);

//An Integer is a level, a Literal of exactly On and Off a toggle, any other Literal with two values or more a choice
function kindOf(space) {
  if (!space) {
    return undefined;
  }
  if (space.type === 'Integer') {
    return 'level';
  }
  if (space.type !== 'Literal' || space.values.length < 2) {
    return undefined;
  }
  return space.values.length === 2 && space.values.includes('On') && space.values.includes('Off') ? 'toggle' : 'choice';
}

//config.connectors: [] (or a type it does not list) means every connector that was found
const allowed = (type, n) => !hasOwn(config.connectors, type) || config.connectors[type].length === 0 || config.connectors[type].includes(String(n));

function make(key, base, space, extra) {
  const entry = CATALOGUE[base] || {};
  return { key, base, kind: kindOf(space), space, page: entry.page, risky: Boolean(entry.risky), unit: entry.unit, ...extra };
}

//ASSUMPTION, to verify on a device: a connector setting exists for exactly the n whose path xapi.doc documents, and every setting has its own
//range of n (Room 55: Microphone 2..3 Level but Microphone 1..3 Mode), so each one is asked for n = 1..maxConnectors
//A connector left out by config.connectors costs no doc call; the connectors of one setting are asked at the same time
async function resolveConnector(base, caps) {
  const entry = CATALOGUE[base];
  const ns = [];
  for (let n = 1; n <= config.maxConnectors; n++) {
    if (allowed(entry.connector, n)) {
      ns.push(n);
    }
  }
  const found = await Promise.all(ns.map(async (n) => {
    const path = entry.path.replace('{n}', n);
    const space = await caps.valueSpace(path);
    return kindOf(space) ? make(`${base}.${n}`, base, space, { path, n, connector: entry.connector }) : undefined;
  }));
  return found.filter(Boolean);
}

//ASSUMPTION, to verify on a device: Status Audio Microphones NoiseRemoval is On or Off, and the commands Audio Microphones NoiseRemoval Activate and
//Deactivate switch it (they only take effect while Configuration Audio Microphones NoiseRemoval Mode is not Disabled)
async function resolveNoiseRemoval(caps) {
  if (!await caps.hasStatus(NOISE_REMOVAL) || !await caps.hasCommand(`${NOISE_REMOVAL} Activate`)) {
    return [];
  }
  return [make('NoiseRemoval', 'NoiseRemoval', ON_OFF, {
    path: CATALOGUE.NoiseRemoval.path,
    read: () => xapi.status.get(NOISE_REMOVAL),
    write: (value) => xapi.command(`${NOISE_REMOVAL} ${value === 'On' ? 'Activate' : 'Deactivate'}`)
  })];
}

//The bands of the equalizer editor. The value of a band is the one this macro wrote last (storage key eq.<band>), else 0.
//ASSUMPTION, to verify on a device: the answer of Audio Equalizer List is not documented, so it is not read; a change made in the Audio Console is not seen
//ASSUMPTION, to verify on a device: Audio Equalizer Update takes Frequency, Gain and Q as texts and Enabled as 'True' / 'False'
async function resolveBands(caps, storage, log) {
  const { equalizerId, sections } = config.eqEditor;
  if (equalizerId === 0 || !await caps.hasCommand('Audio Equalizer Update', { fallback: false })) {
    return [];
  }
  const memory = {};
  return BANDS.map(({ band, key, FilterType, Frequency, Q }, i) => make(key, key, BAND_SPACE, {
    path: `eq:${band}`,
    page: 'eq',
    unit: 'dB',
    async read() {
      if (!storage) {
        return hasOwn(memory, band) ? memory[band] : 0;
      }
      try {
        return await storage.read(`${EQ_KEY}.${band}`);
      } catch (e) {
        if (e && e.code === 'NOT_FOUND') {
          return 0;
        }
        throw e;
      }
    },
    //Only the command counts for the write (and its timeout); the value is stored afterwards without waiting for it
    write: (gain) => xapi.command('Audio Equalizer Update', {
      EqualizerId: equalizerId, Section: sections[i], FilterType, Frequency, Gain: String(gain), Q, Enabled: gain !== 0 ? 'True' : 'False'
    }).then(() => {
      memory[band] = gain;
      if (storage) {
        storage.write(`${EQ_KEY}.${band}`, gain).catch((e) => log.warn({ 'Error': e, 'Message': `The ${band} band could not be stored, it is read as 0 after a restart`, 'Associated_Function': 'write()' }));
      }
    })
  }));
}

//Resolves { settings, music, noiseRemovalDisabled }: the settings of the engine in the order of config.settings (connectors in order),
//whether music mode is offered and whether the noise removal mode is Disabled (the row is hidden then)
async function resolveSettings({ caps, storage, log }) {
  const settings = [];
  let music = false;
  const deadline = Date.now() + DISCOVERY_MS;
  const late = () => {
    if (Date.now() < deadline) {
      return false;
    }
    log.warn({ 'Message': `Looking for the audio settings took more than ${DISCOVERY_MS / 1000} seconds (xapi.doc too slow?), the panel shows what was found so far`, 'Associated_Function': 'resolveSettings()' });
    return true;
  };
  let stopped = false;
  for (const base of config.settings) {
    if (late()) {
      stopped = true;
      break;
    }
    const entry = CATALOGUE[base];
    if (base === MUSIC_MODE) {
      music = await caps.hasStatus('Audio Microphones MusicMode');
    } else if (base === 'NoiseRemoval') {
      settings.push(...await resolveNoiseRemoval(caps));
    } else if (entry.connector) {
      settings.push(...await resolveConnector(base, caps));
    } else {
      const space = await caps.valueSpace(entry.path);
      if (kindOf(space)) {
        settings.push(make(base, base, space, { path: entry.path }));
      }
    }
  }
  if (!stopped && !late()) {
    settings.push(...await resolveBands(caps, storage, log));
  }
  let noiseRemovalDisabled = false;
  if (settings.some((setting) => setting.key === 'NoiseRemoval')) {
    try {
      noiseRemovalDisabled = await run(`Config ${NOISE_REMOVAL_MODE}`, () => xapi.config.get(NOISE_REMOVAL_MODE)) === 'Disabled';
    } catch {
      log.info({ 'Message': `${NOISE_REMOVAL_MODE} cannot be read, noise removal is offered` });
    }
  }
  return { settings, music, noiseRemovalDisabled };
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

//Looks: the ones of the administrator (config.looks, checked against the settings of the device when they are applied) and the
//entries of a saved user look. A key is a setting key of the panel: 'DefaultVolume', 'MicLevel.2', 'NoiseRemoval', ...

//The looks of the administrator: [{ name: { en, de }, values, i }]; a look without a name or values is skipped with a warning
const prepareLooks = (list, log) => prepareLooks$1(list, log, (look, warn, i) => ({ values: look.values, i }));

//The entries [{ key, value }] of values that the settings can use; problem(text) is told about every other key
function entriesOf(settings, values, problem = () => {}) {
  const entries = [];
  for (const key of Object.keys(values)) {
    const setting = settings.find((entry) => entry.key === key);
    const why = setting ? valueProblem(setting, values[key]) : 'is not a setting of this device';
    if (why) {
      problem(`${key} ${why}`);
    } else {
      entries.push({ key, value: values[key] });
    }
  }
  return entries;
}

//The panel: XML, the handlers of the widgets (risky rows ask for the PIN), music mode and the sync of every widget with the values

const MUSIC = 'Audio Microphones MusicMode';
const MUSIC_ROW = { key: MUSIC_MODE, base: MUSIC_MODE, kind: 'toggle', page: 'mics' };
const OWN_PAGES = PAGES.map(pageId).concat(PAGE_LOOKS);
const readStatus = (path) => withTimeout(Promise.resolve().then(() => xapi.status.get(path)), COMMAND_TIMEOUT_MS, `Status ${path}`);

//settings: of discovery.js; tuning: the engine (shared/tuningState.js); music: music mode is offered; gate: the PIN gate (undefined
//without risky settings); looks: the prepared looks of the administrator; userLooks: the slots; hidden(setting): the row is left out
function createUi({ kit, widgets, storage, i18n, log, settings, tuning, music, gate, looks, userLooks, hidden }) {
  const t = i18n.t;
  //Widgets are only written after the panel exists on the device
  let ready = false;
  //The pages of this panel that are open; the panel is not saved meanwhile (saving can close the page on the device). lockTimer: a page
  //was closed and the PIN gate locks unless another page of the panel opens (switching pages closes one and opens the next, in either order)
  const openPages = new Set();
  let lockTimer;
  let panelDirty = false;
  let installing = Promise.resolve();
  let installTimer;
  let reading = Promise.resolve();
  let readQueued = false;
  let musicState;
  //The rows of the saved panel, and the pages whose cut rows were warned about
  let shown = [];
  const warned = [];

  const settingOf = (key) => settings.find((setting) => setting.key === key);
  const nameIn = (name) => name[i18n.lang()] || name.en;
  const status = (text) => (ready ? widgets.set(W.status, text) : Promise.resolve(false));

  //'Microphone 2: Level', or the name of config.connectorNames
  function rowName(setting) {
    const text = t(`row${setting.base}`);
    if (!setting.connector) {
      return text;
    }
    const own = hasOwn(config.connectorNames, `${setting.connector}.${setting.n}`) ? nameOf(config.connectorNames[`${setting.connector}.${setting.n}`]) : undefined;
    return `${own ? nameIn(own) : t(`conn${setting.connector}`, { connector: setting.n })}: ${text}`;
  }

  //The rows of a page: the bands of the equalizer editor first, then the order of config.settings; at most MAX_ROWS
  function rowsOf(page) {
    const rows = settings.filter((setting) => setting.page === page && !config.settings.includes(setting.base));
    for (const base of config.settings) {
      if (base === MUSIC_MODE) {
        rows.push(...(music && page === 'mics' ? [MUSIC_ROW] : []));
      } else {
        rows.push(...settings.filter((setting) => setting.base === base && setting.page === page && !hidden(setting)));
      }
    }
    if (rows.length > MAX_ROWS && !warned.includes(page)) {
      warned.push(page);
      log.warn({ 'Message': `The page ${page} has ${rows.length} rows, only the first ${MAX_ROWS} are shown (fewer settings or connectors in the configuration)`, 'Associated_Function': 'rowsOf()' });
    }
    return rows.slice(0, MAX_ROWS);
  }

  //*****[XML]****************************/
  function buildXml() {
    shown = [];
    const pages = [];
    for (const page of PAGES) {
      const rows = rowsOf(page);
      shown.push(...rows);
      if (rows.length > 0) {
        //A risky row has a text '(PIN)' in front of its widget
        const xmlRows = rows.map((row) => kit.row({
          name: rowName(row),
          widgets: [
            row.risky ? kit.text({ id: `${widgetId(row.key)}_pin`, text: t('pinHint'), size: 1, align: 'right' }) : '',
            row.kind === 'toggle' ? kit.toggle({ id: row.key === MUSIC_MODE ? W.musicMode : widgetId(row.key) }) : kit.spinner({ id: widgetId(row.key) })
          ]
        }));
        pages.push(kit.page({ id: pageId(page), name: t(`page${page[0].toUpperCase()}${page.slice(1)}`), rows: xmlRows }));
      }
    }
    const lookRows = looks.map((look, i) => kit.row({ name: nameIn(look.name), widgets: [kit.button({ id: adminLookId(i + 1), text: t('apply') })] }));
    for (let slot = 1; slot <= userLooks.slots; slot++) {
      lookRows.push(kit.row({
        name: t('look', { n: slot }),
        widgets: [kit.button({ id: userApplyId(slot), text: t('apply') }), kit.button({ id: userSaveId(slot), text: t('save') })]
      }));
    }
    lookRows.push(kit.row({ name: t('rowReset'), widgets: [kit.button({ id: W.reset, text: t('reset') })] }));
    lookRows.push(kit.row({ widgets: [kit.text({ id: W.status, size: 4, align: 'center' })] }));
    pages.push(kit.page({ id: PAGE_LOOKS, name: t('pageLooks'), rows: lookRows }));
    return kit.panel({ id: PANEL_ID, name: t('panelName'), location: config.location, icon: config.icon, pages });
  }

  //*****[Sync]***************************/
  //Every widget of the saved panel shows its value: a level with its unit ('14 dB'), a choice as the device names it, a toggle on or off
  function sync() {
    if (!ready) {
      return;
    }
    for (const row of shown) {
      if (row.key === MUSIC_MODE) {
        widgets.set(W.musicMode, onOff(musicState === 'On'));
        continue;
      }
      const value = tuning.value(row.path);
      const id = widgetId(row.key);
      if (row.kind === 'toggle') {
        widgets.set(id, onOff(value === 'On'));
      } else if (value === undefined) {
        widgets.unset(id);
      } else {
        widgets.set(id, row.unit ? `${value} dB` : String(value));
      }
    }
  }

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
    if (ownPageOpen()) {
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
    if (panelDirty && !ownPageOpen()) {
      rebuild();
    }
  }

  async function readMusic() {
    if (music) {
      try {
        musicState = String(await readStatus(MUSIC));
      } catch (e) {
        log.warn({ 'Error': e, 'Message': `${MUSIC} cannot be read`, 'Associated_Function': 'readMusic()' });
      }
    }
  }

  //Reads the values again (the panel was opened: someone may have changed them elsewhere); one read at a time
  function refresh() {
    //A refresh asked for while one waits to start is the same read (a click on the panel button is followed by PageOpened)
    if (readQueued) {
      return reading;
    }
    readQueued = true;
    reading = reading.then(() => { readQueued = false; return tuning.readGroup(GROUP); }).then(readMusic).then(sync).catch((e) => {
      log.error({ 'Error': e, 'Message': 'Reading the values again failed', 'Associated_Function': 'refresh()' });
    });
    return reading;
  }

  //*****[Changes]************************/
  //A change of a risky setting needs the PIN (or the unlock window); without it the widget shows the real value again
  async function change(setting, fn) {
    if (!setting.risky || await gate.request()) {
      fn();
    }
    sync();
  }

  //ASSUMPTION, to verify on a device: music mode only works in a call (Audio Microphones MusicMode Start outside a call does nothing or fails), so
  //outside a call (SystemUnit State NumberOfActiveCalls 0) switching it on writes nothing; switching it off always sends Stop
  async function setMusic(on) {
    let calls;
    if (on) {
      try {
        calls = Number(await readStatus('SystemUnit State NumberOfActiveCalls'));
      } catch (e) {
        log.warn({ 'Error': e, 'Message': 'The number of calls cannot be read', 'Associated_Function': 'setMusic()' });
      }
    }
    if (calls === 0) {
      status(t('statusCallOnly'));
    } else if (!await runCommand(`${MUSIC} ${on ? 'Start' : 'Stop'}`, () => xapi.command(`${MUSIC} ${on ? 'Start' : 'Stop'}`), { context: 'setMusic()' })) {
      status(t('statusSetFailed'));
    }
    await readMusic();
    sync();
  }

  //entries: what the look has for this device. A look that would change a risky setting asks for the PIN once and is applied whole or
  //not at all; without such a change the risky entries are left out, so a risky value that changes after the check is never written without the PIN
  async function applyLook(entries, name) {
    if (entries.length === 0) {
      status(t('statusUnavailable'));
      return;
    }
    await tuning.readGroup(GROUP);
    const isRisky = ({ key }) => settingOf(key).risky;
    const needed = entries.some((entry) => isRisky(entry) && tuning.value(settingOf(entry.key).path) !== entry.value);
    if (needed && !await gate.request()) {
      sync();
      return;
    }
    await tuning.applyEntries(GROUP, needed ? entries : entries.filter((entry) => !isRisky(entry)));
    status(t('statusApplied', { name }));
  }

  const applyAdmin = (look) => applyLook(entriesOf(settings, look.values, (problem) => log.warn({ 'Message': `looks[${look.i}]: ${problem}, it is skipped`, 'Associated_Function': 'applyAdmin()' })), nameIn(look.name));

  function applyUser(slot) {
    const values = userLooks.get(slot);
    if (!values) {
      status(t('statusEmpty', { n: slot }));
      return undefined;
    }
    return applyLook(entriesOf(settings, values), t('look', { n: slot }));
  }

  async function saveUser(slot) {
    await tuning.readGroup(GROUP);
    const ok = await userLooks.save(slot, tuning.capture(GROUP));
    status(t(ok ? 'statusSaved' : 'statusSaveFailed', { n: slot }));
  }

  //Back to the values of the first start (no PIN: it only restores what the device had)
  async function reset() {
    const count = await tuning.reset(GROUP);
    status(t(count === undefined ? 'statusResetFailed' : 'statusReset'));
  }

  //*****[Handlers]***********************/
  //A toggle sends 'changed' with 'on' or 'off'; a button of a page counts with Type 'clicked'
  const onToggle = (fn) => (event) => (event.Type === 'changed' && (event.Value === 'on' || event.Value === 'off') ? fn(event.Value === 'on') : undefined);
  const onButton = (fn) => (event) => (event.Type === 'clicked' ? fn() : undefined);

  //Every handler belongs to exactly one WidgetId. The handlers of every setting are registered, also of a row that is hidden now
  function registerHandlers() {
    for (const setting of settings) {
      if (setting.kind === 'toggle') {
        widgets.on(widgetId(setting.key), onToggle((on) => change(setting, () => tuning.set(GROUP, setting.key, on ? 'On' : 'Off'))));
      } else {
        widgets.on(widgetId(setting.key), (event) => {
          //A press of a Spinner sends Type 'clicked' with Value 'increment' or 'decrement' (as in Image_Tuning)
          if (event.Type === 'clicked' && (event.Value === 'increment' || event.Value === 'decrement')) {
            return change(setting, () => tuning.step(GROUP, setting.key, event.Value === 'increment' ? 1 : -1));
          }
          return undefined;
        });
      }
    }
    if (music) {
      widgets.on(W.musicMode, onToggle(setMusic));
    }
    looks.forEach((look, i) => widgets.on(adminLookId(i + 1), onButton(() => applyAdmin(look))));
    for (let slot = 1; slot <= userLooks.slots; slot++) {
      widgets.on(userApplyId(slot), onButton(() => applyUser(slot)));
      widgets.on(userSaveId(slot), onButton(() => saveUser(slot)));
    }
    widgets.on(W.reset, onButton(reset));
    widgets.onPanel(PANEL_ID, () => refresh());
  }

  //*****[Lock]***************************/
  //The PIN gate locks when the panel is left or the device goes to standby: the unlock window ends and an open PIN prompt is cancelled
  //(its press is not applied, a late PIN is ignored)
  function lock() {
    if (gate) {
      gate.lock();
    }
  }

  //A page of the panel was closed. With no other page of it open the gate locks after TAB_SWITCH_MS, unless a page of it opens first
  function pagesClosed() {
    if (openPages.size > 0) {
      return;
    }
    clearTimeout(lockTimer);
    lockTimer = setTimeout(() => {
      lockTimer = undefined;
      if (openPages.size === 0) {
        lock();
        flushDirty();
      }
    }, TAB_SWITCH_MS);
  }

  //A page of the panel is open, or was closed a moment ago (the user may be switching pages)
  const ownPageOpen = () => openPages.size > 0 || lockTimer !== undefined;

  //The page listeners (PageOpened reads the values again), the lock on standby, music mode, then the panel
  async function start() {
    listen(xapi.Event, ['UserInterface', 'Extensions', 'Event', 'PageOpened'], (event) => {
      if (OWN_PAGES.includes(event && event.PageId)) {
        openPages.add(event.PageId);
        clearTimeout(lockTimer);
        lockTimer = undefined;
        refresh();
      } else if (openPages.size > 0) {
        //A page of another macro opened, so ours is gone even if its PageClosed got lost
        openPages.clear();
        pagesClosed();
      } else {
        flushDirty();
      }
    }, log);
    listen(xapi.Event, ['UserInterface', 'Extensions', 'Event', 'PageClosed'], (event) => {
      if (OWN_PAGES.includes(event && event.PageId)) {
        openPages.delete(event.PageId);
        pagesClosed();
      }
    }, log);
    listen(xapi.Status, ['Standby', 'State'], (value) => {
      if (value !== 'Off') {
        lock();
      }
    }, log);
    if (music) {
      //Music mode ends with the call
      listen(xapi.Status, ['Audio', 'Microphones', 'MusicMode'], (value) => {
        musicState = String(value);
        sync();
      }, log);
      await readMusic();
    }
    await rebuild();
  }

  return { registerHandlers, start, rebuild, sync, writeFailed: () => status(t('statusSetFailed')) };
}

//Entry point: Audio_Tuning, a panel with the audio settings of the device (volumes, levels per connector, noise reduction and
//removal, music mode, equalizer), looks, a reset to the values of the first start and an optional reset on standby.
//Risky settings are offered only with a PIN and every change asks for it

const log = createLogger(macroName);

const OPTIONS = ['location', 'icon', 'settings', 'pin', 'unlockMinutes', 'maxConnectors', 'connectors', 'connectorNames', 'eqEditor', 'looks', 'userLooks',
  'resetOnStandby', 'language', 'texts'];

//The settings to offer, in the order given; unknown ones are dropped, an empty list means the everyday ones. A risky setting needs
//a valid pin (the value of the pin is never logged)
function checkSettings(warn) {
  if (!Array.isArray(config.settings)) {
    warn('settings must be a list, the everyday settings are used');
    return EVERYDAY.slice();
  }
  const pinOk = typeof config.pin === 'string' && PIN_REGEX.test(config.pin);
  const list = [];
  for (const key of config.settings) {
    if (!KEYS.includes(key)) {
      warn(`settings: ${JSON.stringify(key)} is not a setting of Audio_Tuning, it is ignored`);
    } else if (CATALOGUE[key].risky && !pinOk) {
      warn(`settings: ${key} is a risky setting and needs pin (4 to 8 digits as text), it is left out`);
    } else if (!list.includes(key)) {
      list.push(key);
    }
  }
  if (list.length === 0) {
    warn('settings has no usable entry, the everyday settings are used');
    return EVERYDAY.slice();
  }
  return list;
}

//{ Microphone: ['2', '3'], ... }: the connector numbers per type, as texts
function checkConnectors(warn) {
  const result = {};
  if (!isPlainObject(config.connectors)) {
    warn('connectors must be an object, every connector that is found is used');
    return result;
  }
  for (const type of Object.keys(config.connectors)) {
    const list = config.connectors[type];
    if (!CONNECTORS.includes(type)) {
      warn(`connectors.${type} is not a connector type of Audio_Tuning, it is ignored`);
    } else if (!Array.isArray(list) || !list.every((n) => (typeof n === 'number' || typeof n === 'string') && /^[1-9]\d?$/.test(String(n)) && Number(n) <= 16)) {
      warn(`connectors.${type} must be a list of connector numbers (1 to 16), every connector that is found is used`);
    } else {
      result[type] = list.map(String);
    }
  }
  return result;
}

function checkConnectorNames(warn) {
  const result = {};
  if (!isPlainObject(config.connectorNames)) {
    warn('connectorNames must be an object, the default names are used');
    return result;
  }
  for (const key of Object.keys(config.connectorNames)) {
    const [type, n] = key.split('.');
    if (!CONNECTORS.includes(type) || !/^[1-9]\d?$/.test(String(n)) || !nameOf(config.connectorNames[key])) {
      warn(`connectorNames.${key} must be named like 'Microphone.2' and be a text or { en, de }, it is ignored`);
    } else {
      result[key] = config.connectorNames[key];
    }
  }
  return result;
}

function checkEqEditor(warn) {
  const eq = config.eqEditor;
  if (!isPlainObject(eq) || !isWhole(eq.equalizerId, 0, 8) || !Array.isArray(eq.sections) || eq.sections.length !== 3
    || !eq.sections.every((section, i) => isWhole(section, 1, 6) && eq.sections.indexOf(section) === i)) {
    if (eq !== undefined) {
      warn('eqEditor must be { equalizerId: 0 to 8, sections: three different numbers from 1 to 6 }, the equalizer editor is off');
    }
    return { equalizerId: 0, sections: [1, 2, 3] };
  }
  return { equalizerId: eq.equalizerId, sections: eq.sections.slice() };
}

//A wrong value in the configuration falls back to the default instead of breaking the panel
function checkConfig() {
  const warn = configWarn(log);
  warnUnknownKeys(config, OPTIONS, warn, 'Audio_Tuning');
  checkOneOf(config, 'location', LOCATIONS, 'ControlPanel', warn);
  checkIcon(config, 'Volume', warn);
  if (config.pin !== undefined && config.pin !== '' && (typeof config.pin !== 'string' || !PIN_REGEX.test(config.pin))) {
    warn('pin must be 4 to 8 digits as text, the risky settings are left out');
  }
  config.settings = checkSettings(warn);
  checkNumbers(config, [['unlockMinutes', 5, 0, 60], ['maxConnectors', 8, 1, 16], ['userLooks', 3, 0, MAX_USER_LOOKS]], warn);
  config.connectors = checkConnectors(warn);
  config.connectorNames = checkConnectorNames(warn);
  config.eqEditor = checkEqEditor(warn);
  if (!Array.isArray(config.looks)) {
    warn('looks must be a list, no looks of the administrator are offered');
    config.looks = [];
  }
  if (config.looks.length > MAX_LOOKS) {
    warn(`looks has ${config.looks.length} entries, only the first ${MAX_LOOKS} are used`);
    config.looks = config.looks.slice(0, MAX_LOOKS);
  }
  checkFlags(config, [['resetOnStandby', true]], warn);
  checkLanguageAndTexts(config, warn);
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
    log.error({ 'Error': e, 'Message': `${STORAGE_MACRO} is not available: the baseline is kept for this run only, the equalizer bands are not kept and there are no user looks`, 'Associated_Function': 'init()' });
  }
  const i18n = createI18n({ texts, overrides: config.texts, language: config.language });
  await i18n.init();

  if (!(await waitForDoc({ log, name: 'Audio_Tuning', what: 'audio', retryMs: RETRY_MS, retryMax: RETRY_MAX }))) {
    return;
  }
  const { settings, music, noiseRemovalDisabled } = await resolveSettings({ caps: createCapabilities(), storage, log });
  if (settings.length === 0 && !music) {
    //A failed lookup looks like a device without audio settings
    if (!(await docUsable())) {
      log.warn({ 'Message': 'xapi.doc does not answer, so the audio settings cannot be looked up; Audio_Tuning stops until the next start, the panel of an earlier start is kept', 'Associated_Function': 'init()' });
      return;
    }
    log.info({ 'Message': 'The device has no audio setting of the configuration, so no panel is installed' });
    //A panel saved by an earlier start would offer settings the device does not have
    if ((await listPanelIds()).includes(PANEL_ID)) {
      await removePanel(PANEL_ID);
    }
    return;
  }

  let disabled = noiseRemovalDisabled;
  //let: a value may change before the panel exists (a const would throw)
  let ui = undefined;
  //A reset (also on standby) never touches a risky setting (those change only with the PIN), nor noise removal while its mode is
  //Disabled (Activate would fail)
  const resetOps = (setting, baselineOf) => {
    const value = setting.risky || (setting.key === 'NoiseRemoval' && disabled) ? undefined : baselineOf(setting.path);
    return value === undefined ? [] : [{ path: setting.path, value }];
  };
  const tuning = createTuningState({
    groups: [{ id: GROUP, settings }], storage, log, timeoutMs: COMMAND_TIMEOUT_MS, baselineKey: BASELINE_KEY, hooks: { resetOps },
    onChange: () => ui && ui.sync(), onWriteFailed: () => ui && ui.writeFailed(),
    messages: { standby: (id, count) => `Standby: the audio settings went back to their baseline (${count} values)`, readFailed: 'Reading the audio settings failed' }
  });
  await tuning.start();
  const gate = settings.some((setting) => setting.risky)
    ? createPinGate({ feedbackId: PIN_FEEDBACK_ID, pin: config.pin, t: i18n.t, log, storage, unlockWindowMs: config.unlockMinutes * 60000 })
    : undefined;
  const userLooks = createUserLooks({ storage, count: config.userLooks, log, key: LOOKS_KEY });
  await userLooks.load();
  ui = createUi({
    kit: createPanelKit(PREFIX), widgets, storage, i18n, log, settings, tuning, music, gate, looks: prepareLooks(config.looks, log), userLooks,
    hidden: (setting) => setting.key === 'NoiseRemoval' && disabled
  });
  ui.registerHandlers();
  i18n.onChange(() => ui.rebuild());
  if (settings.some((setting) => setting.key === 'NoiseRemoval')) {
    //Noise removal is hidden while its mode is Disabled
    listen(xapi.Config, NOISE_REMOVAL_MODE.split(' '), (value) => {
      if ((value === 'Disabled') !== disabled) {
        disabled = value === 'Disabled';
        ui.rebuild();
      }
    }, log);
  }
  if (config.resetOnStandby) {
    listen(xapi.Status, ['Standby', 'State'], (value) => tuning.onStandby(value), log);
  }
  await ui.start();
}

init().catch((e) => log.error({ 'Error': e, 'Message': 'Audio_Tuning stopped working (fail-safe), the audio settings are unchanged', 'Associated_Function': 'init()' }));
