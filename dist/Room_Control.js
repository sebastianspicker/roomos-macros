/********************************************************
Room_Control 1-1-3

A room control panel for the touch panel: volume slider, selfview (off, small, fullscreen), standby (awake,
halfwake, standby), SpeakerTrack, and scenes (several settings applied with one tap, optionally behind a PIN).
Every widget shows the live state of the device. English and German texts.

Changelog
1-1-3  A volumeRange outside the device range falls back to the device range; a failed first panel save is tried again after
       a minute; the panel is saved again when its stored hash cannot be read
1-1-2  A query for a retained state (USB mode, privacy mode) that comes within a second of the last answer is answered once that second is over
       instead of being dropped, so a macro that starts after another one still learns the state
1-1-1  scenesPin fails closed (a number is read as text, an invalid PIN keeps the scenes locked); the End button
       reports a failed step and can be pressed again; the panel is not saved while one of its pages is open;
       a configuration block that lacks a setting no longer stops the macro (the default is used)
1-1-0  Lecture scenes: a scene can start a presentation (presentation), remind to share after some minutes
       (shareReminderMinutes) and show an End button (endButton) that asks Room_Reset for a reset.
1-0-0  First version

Requires RoomOS 11.28+

Based on the 'Custom Config Panel' sample from CiscoDevNet/roomdevices-macros-samples,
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
   Room_Control_Storage
   - Room_Control_Storage is created automatically when this script loads
   - It holds the hash of the saved panel and the PIN lockout state
********************************************************/
import xapi from 'xapi';

//Configuration that is edited on the device
//[Room_Control Configuration Start]************************/
const config = {
  // Where the panel button is shown: 'HomeScreen', or 'HomeScreenAndCallControls' to also show it during calls
  location: 'HomeScreen',

  // Icon of the panel button. The name must be an icon that RoomOS has built in (for example 'Sliders', 'Home', 'Lightbulb',
  // 'Camera', 'Info'); an unknown name shows no icon
  icon: 'Sliders',

  // Which rows the page "Controls" shows. false leaves the row out. SpeakerTrack is also left out
  // when the device has no SpeakerTrack, whatever is set here
  rows: { volume: true, selfview: true, standby: true, speakerTrack: true },

  // Range of the volume slider (0 to 100 is the range of Audio Volume). It is narrowed to the range the device allows
  volumeRange: { min: 0, max: 100 },

  // Scenes: several settings applied with one tap. Every scene needs an id (1-32 characters: A-Z, a-z, 0-9, _ and -) and
  // a name per language; the other keys are optional and only the ones you give are applied:
  //   volume: 0..100      selfview: 'off' | 'pip' | 'fullscreen'      standby: 'awake' | 'halfwake' | 'standby'
  //   speakerTrack: true | false      doNotDisturb: true | false
  //   cameraPreset: a whole number from 1 (the PresetId), a text of digits only such as '1' (also a PresetId) or any other text
  //   (the Name of a camera preset)
  //   presentation: { connector: 1..8, sendToRemote: true | false }  starts the presentation of that input (the connector number of
  //   the laptop / INOGENI input of this room); sendToRemote false shows it in the room only (default true)
  //   shareReminderMinutes: 0..30  after this many minutes, if a call runs and nobody shares, one alert asks to share (0 = off)
  //   endButton: true  the page "Scenes" gets an End button. It ends the last applied scene with endButton (after a restart of the
  //   macro: the highlighted scene, if it has endButton): it stops the presentation, ends Do Not Disturb of the scene and asks
  //   Room_Reset for a reset (message room-reset/request). No PIN is asked; while a scene is being applied or waits for its PIN
  //   the button only asks to wait
  // [] means no page "Scenes". The scene that matches the live state is highlighted (cameraPreset is not compared)
  scenes: [
    {
      id: 'lecture',
      name: { en: 'Lecture', de: 'Vorlesung' },
      volume: 60,
      selfview: 'off',
      cameraPreset: 1,
      doNotDisturb: true,
      presentation: { connector: 2, sendToRemote: true },
      shareReminderMinutes: 2,
      endButton: true
    },
    {
      id: 'discussion',
      name: { en: 'Discussion', de: 'Diskussion' },
      volume: 50,
      selfview: 'pip',
      speakerTrack: true
    }
  ],

  // How long Do Not Disturb of a scene (doNotDisturb: true) lasts, in minutes (1 to 1440). It ends by itself after that time,
  // so the scene is no longer highlighted then (the state no longer matches)
  doNotDisturbMinutes: 1440,

  // PIN for applying a scene, 4 to 8 digits as text (for example '1234'); '' means no PIN
  scenesPin: '',

  // 'auto' follows the device UI language (German -> 'de', anything else -> 'en'); 'en' or 'de' forces one
  language: 'auto',

  // Overrides of single texts (keys: see the README), e.g.
  // texts: { en: { panelName: 'Controls' }, de: { panelName: 'Steuerung' } }
  texts: { en: {}, de: {} }
};
//[Room_Control Configuration End]************************/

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
function showAlert$1(title, text, seconds, context, description = 'Showing the alert') {
  return runCommand(description, () => xapi.Command.UserInterface.Message.Alert.Display({
    Title: title, Text: text, Duration: seconds
  }), { context, label: 'Alert Display' });
}

//Whether an error says that a path does not exist (pattern: how broad)
function isMissing(e, pattern = /no match|not found|unknown/i) {
  return pattern.test(String(e && e.message !== undefined ? e.message : e));
}

//Status Conference Presentation LocalInstance: a filled list or an object
function isSharing(value) {
  return Array.isArray(value) ? value.length > 0 : isPlainObject(value);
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
const COMMAND_TIMEOUT_MS$2 = 15000;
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

//Messages between macros on the same device: a small JSON envelope sent with Message Send and received as a Message Send event

const COMMAND_TIMEOUT_MS$1 = 15000;
//The real limit of Message Send is unverified: 255 is a conservative value until it is checked on a device.
//A longer Text is not sent at all rather than cut or rejected by the device
const MAX_TEXT_LENGTH = 255;
//Received texts above this are ignored before JSON.parse
const MAX_RECEIVED_LENGTH = 4096;
//A retained topic answers a query at most once in this time; a query inside it is answered once when it is over
const QUERY_ANSWER_INTERVAL_MS = 1000;
const ENVELOPE_VERSION = 1;
const QUERY_TOPIC = '$query';

const TOPICS = {
  USB_MODE: 'usb-mode/state',
  PRIVACY: 'privacy/state',
  ROOM_RESET: 'room-reset/done',
  ROOM_RESET_REQUEST: 'room-reset/request',
  SCHEDULER_REBOOT: 'scheduler/reboot',
  ROOM_OCCUPIED: 'room/occupied'
};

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
      if (typeof text !== 'string' || text.length > MAX_TEXT_LENGTH) {
        log.warn({ 'Message': `Message for "${topic}" not sent: ${text && text.length} characters exceed ${MAX_TEXT_LENGTH}`, 'Associated_Function': 'publish()' });
        return false;
      }
      await withTimeout(xapi.Command.Message.Send({ Text: text }), COMMAND_TIMEOUT_MS$1, 'Message Send');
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

//Default texts; single texts can be overridden in config.texts. The PIN texts are merged in from shared/pin.js

const texts = {
  en: {
    ...PIN_TEXTS.en,
    panelName: 'Room Control',
    pageControls: 'Controls',
    pageScenes: 'Scenes',
    rowVolume: 'Volume',
    rowSelfview: 'Selfview',
    rowSystem: 'System',
    rowSpeakerTrack: 'SpeakerTrack',
    rowScenes: 'Scenes',
    selfviewOff: 'Off',
    selfviewPip: 'Small',
    selfviewFullscreen: 'Fullscreen',
    standbyAwake: 'Awake',
    standbyHalfwake: 'Halfwake',
    standbyStandby: 'Standby',
    failTitle: 'Scene not applied completely',
    failText: 'These steps failed: {steps}',
    stepWake: 'Wake up',
    stepCamera: 'Camera preset',
    stepVolume: 'Volume',
    stepSelfview: 'Selfview',
    stepSpeakerTrack: 'SpeakerTrack',
    stepDnd: 'Do Not Disturb',
    stepStandby: 'Standby',
    stepPresentation: 'Presentation',
    presetNotFound: 'Camera preset "{name}" not found',
    reminderTitle: 'Nobody is sharing',
    reminderText: 'Share your screen so the remote side sees it.',
    endButton: 'End {name}',
    endButtonGeneric: 'End scene',
    endNoneTitle: 'Nothing to end',
    endNoneText: 'No scene with an End button is active.',
    endDoneTitle: 'Ended: {name}',
    endDoneText: 'The room is reset if no call is running.',
    endNoResetText: 'The room could not be asked for a reset.',
    endFailTitle: 'Scene not ended',
    endFailText: 'The presentation or Do Not Disturb could not be switched off. Please press the End button again.',
    endBusyTitle: 'Please wait',
    endBusyText: 'A scene is being applied or waits for its PIN.'
  },
  de: {
    ...PIN_TEXTS.de,
    panelName: 'Raumsteuerung',
    pageControls: 'Steuerung',
    pageScenes: 'Szenen',
    rowVolume: 'Lautstärke',
    rowSelfview: 'Selbstansicht',
    rowSystem: 'System',
    rowSpeakerTrack: 'SpeakerTrack',
    rowScenes: 'Szenen',
    selfviewOff: 'Aus',
    selfviewPip: 'Klein',
    selfviewFullscreen: 'Vollbild',
    standbyAwake: 'Aktiv',
    standbyHalfwake: 'Halbwach',
    standbyStandby: 'Standby',
    failTitle: 'Szene nicht vollständig angewendet',
    failText: 'Diese Schritte sind fehlgeschlagen: {steps}',
    stepWake: 'Aufwecken',
    stepCamera: 'Kamera-Preset',
    stepVolume: 'Lautstärke',
    stepSelfview: 'Selbstansicht',
    stepSpeakerTrack: 'SpeakerTrack',
    stepDnd: 'Bitte nicht stören',
    stepStandby: 'Standby',
    stepPresentation: 'Präsentation',
    presetNotFound: 'Kamera-Preset "{name}" nicht gefunden',
    reminderTitle: 'Niemand teilt den Bildschirm',
    reminderText: 'Teilen Sie Ihren Bildschirm, damit die Gegenseite ihn sieht.',
    endButton: '{name} beenden',
    endButtonGeneric: 'Szene beenden',
    endNoneTitle: 'Nichts zu beenden',
    endNoneText: 'Keine Szene mit Beenden-Taste ist aktiv.',
    endDoneTitle: 'Beendet: {name}',
    endDoneText: 'Der Raum wird zurückgesetzt, wenn kein Anruf läuft.',
    endNoResetText: 'Der Raum konnte nicht zum Zurücksetzen aufgefordert werden.',
    endFailTitle: 'Szene nicht beendet',
    endFailText: 'Die Präsentation oder Bitte nicht stören konnte nicht beendet werden. Bitte drücken Sie die Beenden-Taste erneut.',
    endBusyTitle: 'Bitte warten',
    endBusyText: 'Eine Szene wird angewendet oder wartet auf ihre PIN.'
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

//Constants shared by the Room_Control modules

//The name is the key in Room_Control_Storage, so detectMacroName only accepts plain names (else the shipped name is used)
const macroName = detectMacroName('Room_Control');

const STORAGE_MACRO = 'Room_Control_Storage';
const STORAGE_TEMPLATE = `var memory = {
	"./_$Info": "Storage of the Room_Control macro, do not edit"
}`;

const PREFIX = 'prjRC_';
const PANEL_ID = 'prjRC_panel';
const PAGE_CONTROLS = 'prjRC_page_controls';
const PAGE_SCENES = 'prjRC_page_scenes';
const W = {
  volume: 'prjRC_volume',
  volumeText: 'prjRC_volume_text',
  selfview: 'prjRC_selfview',
  standby: 'prjRC_standby',
  speakerTrack: 'prjRC_speakertrack',
  scenes: 'prjRC_scenes',
  sceneEnd: 'prjRC_scene_end'
};
const PIN_FEEDBACK_ID = 'prjRC_pin';

const COMMAND_TIMEOUT_MS = 15000;
//The volume is sent at most this often while the slider is dragged
const VOLUME_THROTTLE_MS = 200;
//After the last slider event the device may still send older volume status; it must not move the slider back in that time
const VOLUME_QUIET_MS = 1500;
//After Standby Deactivate a scene waits this long for Status Standby State to be Off
const WAKE_WAIT_MS = 5000;
//After a scene was applied its highlight is checked against the live state again after this time (late status events)
const SCENE_SETTLE_MS = 2000;
const ALERT_SECONDS = 10;
//A panel that could not be saved is saved again after this long
const INSTALL_RETRY_MS = 60000;
const LOCATIONS = ['HomeScreen', 'HomeScreenAndCallControls', 'CallControls', 'ControlPanel'];
const SCENE_ID_REGEX = /^[A-Za-z0-9_-]{1,32}$/;
//Presentation connector numbers and the longest share reminder (minutes)
const MAX_CONNECTOR = 8;
const MAX_REMINDER_MINUTES = 30;
const SELFVIEW_MODES = ['off', 'pip', 'fullscreen'];
const STANDBY_MODES = ['awake', 'halfwake', 'standby'];

//The live state of the device that the panel shows: status listeners (registered before the first read) and a snapshot

//key -> path of the status; the values are the raw strings of the device
const SOURCES = [
  ['volume', ['Audio', 'Volume']],
  ['selfviewMode', ['Video', 'Selfview', 'Mode']],
  ['selfviewFullscreen', ['Video', 'Selfview', 'FullscreenMode']],
  ['standby', ['Standby', 'State']],
  ['speakerTrack', ['Cameras', 'SpeakerTrack', 'Status']],
  ['speakerTrackAvailability', ['Cameras', 'SpeakerTrack', 'Availability']],
  ['dnd', ['Conference', 'DoNotDisturb']],
  ['calls', ['SystemUnit', 'State', 'NumberOfActiveCalls']],
  ['presentation', ['Conference', 'Presentation', 'LocalInstance']]
];

//ASSUMPTION, to verify on a device (isSharing, shared/common.js): Status Conference Presentation LocalInstance is an empty list when nothing is shared
//and a list (or object) with the instance otherwise, and an event of it is about one instance (so the whole list is read again)

//The value of a status as it is kept in raw; the instances of a presentation are a list, which is only read as shared or not
const decode = (key, value) => (key === 'presentation' ? (isSharing(value) ? 'Yes' : 'No') : String(value));

//ASSUMPTION, to verify on a device: without a local presentation the status may be missing ("No match on address expression");
//for the presentation that counts as nothing shared, any other failure as unknown (the value stays as it was)
const NO_MATCH_REGEX = /no match on address expression/i;
const noPresentation = (key, e) => key === 'presentation' && isMissing(e, NO_MATCH_REGEX);

const STANDBY = { Off: 'awake', Halfwake: 'halfwake', Standby: 'standby', EnteringStandby: 'standby' };

function createLive({ log }) {
  const raw = {};
  const listeners = [];

  //The decoded state; a value the device did not report is undefined
  function snapshot() {
    const volume = raw.volume === undefined || raw.volume === '' ? NaN : Number(raw.volume);
    let selfview;
    if (raw.selfviewMode === 'Off') {
      selfview = 'off';
    } else if (raw.selfviewMode === 'On') {
      selfview = raw.selfviewFullscreen === 'On' ? 'fullscreen' : 'pip';
    }
    return {
      volume: isNaN(volume) ? undefined : volume,
      selfview,
      standby: STANDBY[raw.standby],
      speakerTrack: raw.speakerTrack === 'Active' ? true : raw.speakerTrack === 'Inactive' ? false : undefined,
      //true / false when the device reports the availability of SpeakerTrack, undefined when it cannot be read
      speakerTrackAvailable: raw.speakerTrackAvailability === undefined || raw.speakerTrackAvailability === '' ? undefined : raw.speakerTrackAvailability === 'Available',
      dnd: raw.dnd === 'Active' ? true : raw.dnd === 'Inactive' ? false : undefined,
      //The number of active calls, undefined when it cannot be read
      calls: raw.calls === undefined || raw.calls === '' || isNaN(Number(raw.calls)) ? undefined : Number(raw.calls),
      //Whether a presentation is shared from this device
      presenting: raw.presentation === 'Yes' ? true : raw.presentation === 'No' ? false : undefined
    };
  }

  //fn(key) runs on every status event after the first reads
  const onChange = (fn) => { listeners.push(fn); };

  function notify(key) {
    for (const fn of listeners) {
      try {
        fn(key);
      } catch (e) {
        log.error({ 'Error': e, 'Message': 'A state listener failed', 'Associated_Function': 'notify()' });
      }
    }
  }

  //The listeners come first; an event that arrives while the initial value is read is newer and wins
  async function start() {
    const seen = {};
    for (const [key, path] of SOURCES) {
      try {
        path.reduce((node, part) => node[part], xapi.Status).on((value) => {
          seen[key] = true;
          if (key === 'presentation') {
            //An event of a list status is about one instance (also when it is gone), so the whole list is read again
            refresh(key).then(() => notify(key));
            return;
          }
          raw[key] = value === undefined || value === null ? undefined : String(value);
          notify(key);
        });
      } catch (e) {
        log.warn({ 'Error': e, 'Message': `Cannot watch Status ${path.join(' ')}`, 'Associated_Function': 'start()' });
      }
    }
    await Promise.all(SOURCES.map(async ([key, path]) => {
      //An unknown status (SpeakerTrack on a device without it) stays undefined
      let value;
      let failed = false;
      try {
        value = await withTimeout(path.reduce((node, part) => node[part], xapi.Status).get(), COMMAND_TIMEOUT_MS, `Status ${path.join(' ')}`);
      } catch (e) {
        if (noPresentation(key, e)) {
          value = [];
        } else {
          failed = true;
          log.debug({ 'Error': e, 'Message': `Status ${path.join(' ')} cannot be read`, 'Associated_Function': 'start()' });
        }
      }
      //An empty answer for the presentation means nothing is shared
      const answered = !failed && (key === 'presentation' || (value !== undefined && value !== null));
      if (!seen[key] && answered) {
        raw[key] = decode(key, value);
      }
    }));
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
      if ((value === undefined || value === null) && key !== 'presentation') {
        return false;
      }
      raw[key] = decode(key, value);
      return true;
    } catch (e) {
      if (noPresentation(key, e)) {
        raw[key] = decode(key, []);
        return true;
      }
      log.debug({ 'Error': e, 'Message': `Status ${path.join(' ')} cannot be read`, 'Associated_Function': 'refresh()' });
      return false;
    }
  }

  return { start, snapshot, onChange, refresh };
}

//The xAPI commands of Room_Control. Each resolves true when the command worked; a failure is logged and resolves false

const shared = createCameraCommands('Room_Control', COMMAND_TIMEOUT_MS);
const { run } = shared;
const { activatePreset, listPresets, setSpeakerTrack, showAlert } = shared;

const setVolume = (level) => run('Audio Volume Set', () => xapi.Command.Audio.Volume.Set({ Level: level }));

//mode: 'off' | 'pip' | 'fullscreen'
const setSelfview = (mode) => run('Video Selfview Set', () => xapi.Command.Video.Selfview.Set({
  Mode: mode === 'off' ? 'Off' : 'On',
  FullscreenMode: mode === 'fullscreen' ? 'On' : 'Off'
}));

//mode: 'awake' | 'halfwake' | 'standby'
function setStandby(mode) {
  if (mode === 'awake') {
    return run('Standby Deactivate', () => xapi.Command.Standby.Deactivate());
  }
  if (mode === 'halfwake') {
    return run('Standby Halfwake', () => xapi.Command.Standby.Halfwake());
  }
  return run('Standby Activate', () => xapi.Command.Standby.Activate());
}

//Do Not Disturb ends by itself after config.doNotDisturbMinutes
const setDoNotDisturb = (on) => (on
  ? run('Conference DoNotDisturb Activate', () => xapi.Command.Conference.DoNotDisturb.Activate({ Timeout: config.doNotDisturbMinutes }))
  : run('Conference DoNotDisturb Deactivate', () => xapi.Command.Conference.DoNotDisturb.Deactivate()));

//Starts the presentation of a connector. sendToRemote: also to the far end of a call, else on this screen only
//ASSUMPTION, to verify on a device: Presentation Start takes SendingMode 'LocalRemote' (local and remote) and 'LocalOnly'
const startPresentation = (connector, sendToRemote) => run('Presentation Start', () => xapi.Command.Presentation.Start({
  ConnectorId: connector,
  SendingMode: sendToRemote ? 'LocalRemote' : 'LocalOnly'
}));

const stopPresentation = () => run('Presentation Stop', () => xapi.Command.Presentation.Stop());

//Resolves true when Status Standby State is 'Off' (now or within timeoutMs), else false
function waitUntilAwake(timeoutMs) {
  return new Promise((resolve) => {
    let done = false;
    let off;
    const finish = (awake) => {
      if (done) {
        return;
      }
      done = true;
      clearTimeout(timer);
      if (typeof off === 'function') {
        off();
      }
      resolve(awake);
    };
    const timer = setTimeout(() => finish(false), timeoutMs);
    try {
      off = xapi.Status.Standby.State.on((value) => {
        if (value === 'Off') {
          finish(true);
        }
      });
      if (done && typeof off === 'function') {
        off();
      }
      withTimeout(xapi.Status.Standby.State.get(), COMMAND_TIMEOUT_MS, 'Status Standby State').then((value) => {
        if (value === 'Off') {
          finish(true);
        }
      }, () => { });
    } catch {
      finish(false);
    }
  });
}

//Scenes: validation of the configuration, matching against the live state and applying

const isBool = (value) => value === true || value === false;

//A text of digits only is a PresetId, any other text is the Name of a camera preset
const isPresetId = (text) => /^\d+$/.test(text.trim());

//The checks of the optional keys of a scene: a key that fails is dropped with a warning
const FIELD_CHECKS = {
  volume: (value) => typeof value === 'number' && isFinite(value),
  selfview: (value) => SELFVIEW_MODES.includes(value),
  standby: (value) => STANDBY_MODES.includes(value),
  speakerTrack: isBool,
  doNotDisturb: isBool,
  cameraPreset: (value) => (typeof value === 'number' && Number.isInteger(value) && value >= 1)
    || (typeof value === 'string' && value.trim() !== '' && (!isPresetId(value) || Number(value.trim()) >= 1)),
  presentation: (value) => isPlainObject(value) && Number.isInteger(value.connector) && value.connector >= 1 && value.connector <= MAX_CONNECTOR
    && (value.sendToRemote === undefined || isBool(value.sendToRemote)),
  shareReminderMinutes: (value) => Number.isInteger(value) && value >= 0 && value <= MAX_REMINDER_MINUTES,
  endButton: isBool
};

//Keys that do not change the device when the scene is applied: a scene with only these has no setting
const EXTRA_KEYS = ['shareReminderMinutes', 'endButton'];

//The scenes of the configuration that are usable: [{ id, name, volume?, selfview?, standby?, speakerTrack?, doNotDisturb?, cameraPreset?, presentation?, shareReminderMinutes?, endButton? }].
//A scene with a wrong or duplicate id, or without any valid setting, is logged and skipped
function normalizeScenes(list, log) {
  if (list === undefined || list === null || (Array.isArray(list) && list.length === 0)) {
    return [];
  }
  if (!Array.isArray(list)) {
    log.warn({ 'Message': 'scenes must be a list, there are no scenes', 'Associated_Function': 'normalizeScenes()' });
    return [];
  }
  const scenes = [];
  list.forEach((entry, index) => {
    const where = `scenes[${index}]`;
    if (!isPlainObject(entry) || typeof entry.id !== 'string' || !SCENE_ID_REGEX.test(entry.id)) {
      log.warn({ 'Message': `${where} is skipped: id must be 1-32 characters of A-Z, a-z, 0-9, _ and -`, 'Associated_Function': 'normalizeScenes()' });
      return;
    }
    if (scenes.some((scene) => scene.id === entry.id)) {
      log.warn({ 'Message': `${where} is skipped: the id "${entry.id}" is used already`, 'Associated_Function': 'normalizeScenes()' });
      return;
    }
    const scene = { id: entry.id, name: entry.name };
    for (const key of Object.keys(FIELD_CHECKS)) {
      if (entry[key] === undefined) {
        continue;
      }
      if (FIELD_CHECKS[key](entry[key])) {
        scene[key] = entry[key];
      } else {
        log.warn({ 'Message': `${where} ("${entry.id}"): ${key} is not valid and is ignored`, 'Associated_Function': 'normalizeScenes()' });
      }
    }
    if (Object.keys(FIELD_CHECKS).every((key) => EXTRA_KEYS.includes(key) || scene[key] === undefined)) {
      log.warn({ 'Message': `${where} is skipped: "${entry.id}" has no valid setting`, 'Associated_Function': 'normalizeScenes()' });
      return;
    }
    scenes.push(scene);
  });
  return scenes;
}

//name[lang], else name.en, else a text name, else the id
function sceneName(scene, lang) {
  const name = scene.name;
  if (typeof name === 'string' && name !== '') {
    return name;
  }
  if (isPlainObject(name)) {
    for (const key of [lang, 'en']) {
      if (typeof name[key] === 'string' && name[key] !== '') {
        return name[key];
      }
    }
  }
  return scene.id;
}

const clampVolume = (value, range) => Math.min(range.max, Math.max(range.min, Math.round(value)));

//Whether all settings of the scene that can be compared equal the live state. cameraPreset is not compared (it cannot be read back),
//and neither is a setting whose live value the device did not report (undefined). A scene with nothing to compare never matches
function matches(scene, snap, range) {
  const pairs = [
    [scene.volume === undefined ? undefined : clampVolume(scene.volume, range), snap.volume],
    [scene.selfview, snap.selfview],
    [scene.standby, snap.standby],
    [scene.speakerTrack, snap.speakerTrack],
    [scene.doNotDisturb, snap.dnd]
  ].filter(([wanted, actual]) => wanted !== undefined && actual !== undefined);
  return pairs.length > 0 && pairs.every(([wanted, actual]) => wanted === actual);
}

//The id of the scene that matches the live state, or undefined. The scene applied last wins when several match
function activeSceneId(scenes, snap, range, lastId) {
  const last = scenes.find((scene) => scene.id === lastId);
  if (last && matches(last, snap, range)) {
    return last.id;
  }
  const found = scenes.find((scene) => matches(scene, snap, range));
  return found ? found.id : undefined;
}

function createSceneRunner({ scenes, range, supported, snapshot, i18n, pinGate, log, onApplied }) {
  const t = i18n.t;
  //Scenes do not queue: a scene is ignored while another one is applied or waits for its PIN
  let busy = false;

  //Resolves the PresetId of the camera preset of a scene, or undefined (and says why in failures)
  async function resolvePreset(preset, failures) {
    if (typeof preset === 'number') {
      return preset;
    }
    if (isPresetId(preset)) {
      return Number(preset.trim());
    }
    const presets = await listPresets();
    const wanted = preset.trim().toLowerCase();
    const found = (presets || []).find((entry) => String(entry.Name).trim().toLowerCase() === wanted);
    if (!found) {
      log.warn({ 'Message': presets ? `The camera preset "${preset}" does not exist, the step is skipped` : 'The camera presets cannot be read, the step is skipped', 'Associated_Function': 'resolvePreset()' });
      failures.push(t('presetNotFound', { name: preset }));
      return undefined;
    }
    return Number(found.PresetId);
  }

  //Runs the steps in a fixed order; resolves the names of the steps that failed
  async function applySteps(scene) {
    const failures = [];
    const step = async (label, action) => {
      if (!await action()) {
        failures.push(t(label));
      }
    };
    //Wake first, so the other commands reach a device that is awake
    if (scene.standby === 'awake' && snapshot().standby !== 'awake') {
      await step('stepWake', () => setStandby('awake'));
      //The device needs a moment to wake up; the next commands are only sent when it is awake (or after a time out)
      if (failures.length === 0 && !await waitUntilAwake(WAKE_WAIT_MS)) {
        log.info(`Scene "${scene.id}": the device did not report that it is awake within ${WAKE_WAIT_MS / 1000} seconds, the next steps run anyway`);
      }
    }
    if (scene.cameraPreset !== undefined) {
      const presetId = await resolvePreset(scene.cameraPreset, failures);
      if (presetId !== undefined) {
        await step('stepCamera', () => activatePreset(presetId));
      }
    }
    if (scene.volume !== undefined) {
      await step('stepVolume', () => setVolume(clampVolume(scene.volume, range)));
    }
    if (scene.selfview !== undefined) {
      await step('stepSelfview', () => setSelfview(scene.selfview));
    }
    if (scene.speakerTrack !== undefined) {
      if (supported.speakerTrack) {
        await step('stepSpeakerTrack', () => setSpeakerTrack(scene.speakerTrack));
      } else {
        log.info(`Scene "${scene.id}": this device has no SpeakerTrack or it is not available, the step is skipped`);
      }
    }
    if (scene.doNotDisturb !== undefined) {
      await step('stepDnd', () => setDoNotDisturb(scene.doNotDisturb));
    }
    if (scene.presentation !== undefined) {
      await step('stepPresentation', () => startPresentation(scene.presentation.connector, scene.presentation.sendToRemote !== false));
    }
    //Standby ends the session, so it comes last
    if (scene.standby === 'halfwake' || scene.standby === 'standby') {
      await step('stepStandby', () => setStandby(scene.standby));
    }
    return failures;
  }

  async function run(scene) {
    if (pinGate && !await pinGate.request()) {
      log.info(`Scene "${scene.id}" was not applied: the PIN was not entered`);
      return { applied: false, failures: [] };
    }
    const failures = await applySteps(scene);
    if (failures.length > 0) {
      log.warn({ 'Message': `Scene "${scene.id}" was applied with failed steps: ${failures.join(', ')}`, 'Associated_Function': 'run()' });
      await showAlert(t('failTitle'), t('failText', { steps: failures.join(', ') }), ALERT_SECONDS);
    }
    if (onApplied) {
      try {
        onApplied(scene);
      } catch (e) {
        log.error({ 'Error': e, 'Message': `The follow-up of scene "${scene.id}" failed`, 'Associated_Function': 'run()' });
      }
    }
    return { applied: true, failures };
  }

  //Resolves { applied, failures }; applied is false for an unknown scene, a refused PIN or while another scene runs (busy: true)
  function apply(id) {
    const scene = scenes.find((entry) => entry.id === id);
    if (!scene) {
      log.warn({ 'Message': `Unknown scene "${id}"`, 'Associated_Function': 'apply()' });
      return Promise.resolve({ applied: false, failures: [] });
    }
    if (busy) {
      log.info(`Scene "${id}" was ignored: another scene is being applied or waits for its PIN`);
      return Promise.resolve({ applied: false, failures: [], busy: true });
    }
    busy = true;
    return run(scene).catch((e) => {
      log.error({ 'Error': e, 'Message': `Scene "${id}" failed`, 'Associated_Function': 'apply()' });
      return { applied: false, failures: [] };
    }).then((result) => {
      busy = false;
      return result;
    });
  }

  return { apply, isBusy: () => busy };
}

//What a hybrid lecture needs on top of a scene: the share reminder and the End button

//isBusy(): whether a scene is being applied or waits for its PIN; highlightedId(): the scene the page Scenes highlights.
//Both are asked when the End button is pressed (the runner and the ui are created after the lecture)
function createLecture({ scenes, snapshot, i18n, bus, log, isBusy, highlightedId }) {
  const t = i18n.t;
  const endScenes = scenes.filter((scene) => scene.endButton === true);
  //The scene that the End button ends: the last applied scene, if it has endButton
  let endScene;
  //The scene was ended already: the highlight must not end it a second time
  let ended = false;
  let reminderTimer;
  let ending = false;

  function cancelReminder() {
    clearTimeout(reminderTimer);
    reminderTimer = undefined;
  }

  //One alert per application of a scene, and only while a call runs and nobody shares
  function remind(scene) {
    reminderTimer = undefined;
    const snap = snapshot();
    if (!(snap.calls > 0) || snap.presenting !== false) {
      log.debug({ 'Message': `Scene "${scene.id}": no share reminder (no call, or somebody shares)`, 'Associated_Function': 'remind()' });
      return;
    }
    showAlert(t('reminderTitle'), t('reminderText'), ALERT_SECONDS);
  }

  //A scene was applied: the previous reminder is void, a new one starts when the scene asks for it
  function onApplied(scene) {
    cancelReminder();
    endScene = scene.endButton === true ? scene : undefined;
    ended = false;
    if (scene.shareReminderMinutes > 0) {
      reminderTimer = setTimeout(() => remind(scene), scene.shareReminderMinutes * 60000);
    }
  }

  //The key of a status of live.js: the call ended or somebody shares, so there is nothing to remind of
  function onLive(key) {
    if (reminderTimer === undefined) {
      return;
    }
    const snap = snapshot();
    if ((key === 'calls' && snap.calls === 0) || (key === 'presentation' && snap.presenting === true)) {
      cancelReminder();
    }
  }

  //The scene to end: the last applied one, else (after a restart of the macro) the highlighted one, if it has endButton
  function sceneToEnd() {
    if (endScene !== undefined) {
      return endScene;
    }
    if (ended) {
      return undefined;
    }
    const id = highlightedId();
    return endScenes.find((scene) => scene.id === id);
  }

  //The End button is not behind the PIN: ending must always be possible. While a scene is being applied or waits for its PIN
  //it only asks to wait
  async function end() {
    if (ending) {
      return;
    }
    ending = true;
    try {
      if (isBusy()) {
        log.info('The End button was pressed while a scene is being applied or waits for its PIN, it is ignored');
        await showAlert(t('endBusyTitle'), t('endBusyText'), ALERT_SECONDS);
        return;
      }
      const scene = sceneToEnd();
      if (scene === undefined) {
        log.info('The End button was pressed, but no scene with an End button is active');
        await showAlert(t('endNoneTitle'), t('endNoneText'), ALERT_SECONDS);
        return;
      }
      const snap = snapshot();
      //A presentation whose state is unknown is stopped as well
      let stopped = true;
      if (snap.presenting !== false) {
        stopped = await stopPresentation();
      }
      let dndOff = true;
      if (scene.doNotDisturb === true && snap.dnd !== false) {
        dndOff = await setDoNotDisturb(false);
      }
      if (!stopped || !dndOff) {
        //The scene stays active, so the End button can be pressed again
        log.warn({ 'Message': `Scene "${scene.id}" could not be ended completely, the End button can be pressed again`, 'Associated_Function': 'end()' });
        await showAlert(t('endFailTitle'), t('endFailText'), ALERT_SECONDS);
        return;
      }
      cancelReminder();
      endScene = undefined;
      ended = true;
      const name = sceneName(scene, i18n.lang());
      if (await bus.publish(TOPICS.ROOM_RESET_REQUEST, { reason: 'scene-end' })) {
        log.info(`Scene "${scene.id}" was ended, a reset of the room is requested`);
        await showAlert(t('endDoneTitle', { name }), t('endDoneText'), ALERT_SECONDS);
      } else {
        log.warn({ 'Message': `Scene "${scene.id}" was ended, but the request for a reset of the room could not be sent`, 'Associated_Function': 'end()' });
        await showAlert(t('endDoneTitle', { name }), t('endNoResetText'), ALERT_SECONDS);
      }
    } finally {
      ending = false;
    }
  }

  //The text of the End button: with the name of the scene when only one scene has an End button
  function endLabel() {
    return endScenes.length === 1 ? t('endButton', { name: sceneName(endScenes[0], i18n.lang()) }) : t('endButtonGeneric');
  }

  return { enabled: endScenes.length > 0, onApplied, onLive, end, endLabel };
}

//The panel: XML, handlers of the widgets and the sync of every widget with the live state of the device

function createUi({ kit, widgets, storage, i18n, log, snapshot, refresh, range, supported, updateSupported, scenes, runner, lecture }) {
  const t = i18n.t;
  const rows = config.rows;
  //Widgets are only written after the panel exists on the device
  let ready = false;
  //What each widget shows as far as this macro knows: a value the user just pressed is already on the widget and needs no echo
  const known = new Map();
  let volumeTouchedAt = -Infinity;
  let volumeTimer;
  //A Set of the slider failed: the slider shows what was pressed, so the device is asked once the user has let go
  let volumeFailed = false;
  let lastSceneId;
  //A page of this panel is open: the panel is not saved then (saving closes it), a request waits until the page is closed
  let ownPageOpen = false;
  let panelDirty = false;
  let installing = Promise.resolve();
  let installTimer;
  //While a scene is applied (or waits for its PIN) its status changes must not unhighlight it
  let applyingId;
  //After a scene was applied late status events must not unhighlight it until it is checked again
  let settleTimer;

  //*****[XML]****************************/
  function buildXml() {
    const pages = [];
    const controls = [];
    if (rows.volume) {
      controls.push(kit.row({ name: t('rowVolume'), widgets: [kit.slider({ id: W.volume, size: 3 }), kit.text({ id: W.volumeText, text: '--', size: 1, align: 'center' })] }));
    }
    if (rows.selfview) {
      controls.push(kit.row({
        name: t('rowSelfview'),
        widgets: [kit.groupButton({
          id: W.selfview,
          options: [{ key: 'off', name: t('selfviewOff') }, { key: 'pip', name: t('selfviewPip') }, { key: 'fullscreen', name: t('selfviewFullscreen') }]
        })]
      }));
    }
    if (rows.standby) {
      controls.push(kit.row({
        name: t('rowSystem'),
        widgets: [kit.groupButton({
          id: W.standby,
          options: [{ key: 'awake', name: t('standbyAwake') }, { key: 'halfwake', name: t('standbyHalfwake') }, { key: 'standby', name: t('standbyStandby') }]
        })]
      }));
    }
    if (rows.speakerTrack && supported.speakerTrack) {
      controls.push(kit.row({ name: t('rowSpeakerTrack'), widgets: [kit.toggle({ id: W.speakerTrack })] }));
    }
    if (controls.length > 0) {
      pages.push(kit.page({ id: PAGE_CONTROLS, name: t('pageControls'), rows: controls }));
    }
    if (scenes.length > 0) {
      const lang = i18n.lang();
      const sceneRows = [kit.row({
        name: t('rowScenes'),
        widgets: [kit.groupButton({ id: W.scenes, columns: 1, options: scenes.map((scene) => ({ key: scene.id, name: sceneName(scene, lang) })) })]
      })];
      //A widget cannot be hidden, so the button is there whenever a scene has endButton (without an applied scene it only shows an alert)
      if (lecture.enabled) {
        sceneRows.push(kit.row({ widgets: [kit.button({ id: W.sceneEnd, text: lecture.endLabel(), size: 4 })] }));
      }
      pages.push(kit.page({ id: PAGE_SCENES, name: t('pageScenes'), rows: sceneRows }));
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

  const draggingVolume = () => Date.now() - volumeTouchedAt < VOLUME_QUIET_MS;

  //The user touched the slider: no feedback for a while; when the window ends the slider shows the device again.
  //The margin keeps the write behind the guard of the widgets (which also lasts VOLUME_QUIET_MS after the last event)
  function touchVolume() {
    volumeTouchedAt = Date.now();
    clearTimeout(volumeTimer);
    volumeTimer = setTimeout(endVolumeQuiet, VOLUME_QUIET_MS + 100);
  }

  async function endVolumeQuiet() {
    volumeTimer = undefined;
    if (volumeFailed) {
      volumeFailed = false;
      await refresh('volume');
    }
    //The latest status of the device is in the snapshot, also the ones that were dropped during the window
    syncVolume();
  }

  function syncVolume() {
    const { volume } = snapshot();
    //While the user drags, the feedback of the device is older than the finger
    if (!rows.volume || volume === undefined || draggingVolume()) {
      return;
    }
    show(W.volume, toSlider(volume, range.min, range.max));
    show(W.volumeText, volume);
  }

  function syncSelfview() {
    const { selfview } = snapshot();
    if (rows.selfview && selfview !== undefined) {
      show(W.selfview, selfview);
    }
  }

  function syncStandby() {
    const { standby } = snapshot();
    if (rows.standby && standby !== undefined) {
      show(W.standby, standby);
    }
  }

  function syncSpeakerTrack() {
    const { speakerTrack } = snapshot();
    if (rows.speakerTrack && supported.speakerTrack && speakerTrack !== undefined) {
      show(W.speakerTrack, onOff(speakerTrack));
    }
  }

  //The id of the scene that matches the live state (the one the page Scenes highlights), or undefined
  function currentSceneId() {
    const snap = snapshot();
    //A scene skips its SpeakerTrack step when it is not available, so it is not compared either
    if (!supported.speakerTrack) {
      snap.speakerTrack = undefined;
    }
    return activeSceneId(scenes, snap, range, lastSceneId);
  }

  function syncActive() {
    if (scenes.length === 0) {
      return;
    }
    const id = currentSceneId();
    if (id === undefined) {
      hide(W.scenes);
    } else {
      show(W.scenes, id);
    }
  }

  function syncAll() {
    syncVolume();
    syncSelfview();
    syncStandby();
    syncSpeakerTrack();
    syncActive();
  }

  //The key of a status of live.js
  function onLive(key) {
    if (key === 'volume') {
      syncVolume();
    } else if (key === 'selfviewMode' || key === 'selfviewFullscreen') {
      syncSelfview();
    } else if (key === 'standby') {
      syncStandby();
    } else if (key === 'speakerTrack') {
      syncSpeakerTrack();
    } else if (key === 'speakerTrackAvailability' && updateSupported()) {
      //The row comes or goes: render the panel again, install it and sync
      rebuild();
      return;
    }
    lecture.onLive(key);
    //Every status that a scene compares can change which scene is active
    if (applyingId === undefined && settleTimer === undefined) {
      syncActive();
    }
  }

  //*****[Handlers]***********************/
  const sendVolume = throttle((level) => {
    setVolume(level).then((ok) => {
      if (!ok) {
        volumeFailed = true;
        //Within the quiet window the end of the window does it
        if (volumeTimer === undefined) {
          endVolumeQuiet();
        }
      }
    });
  }, VOLUME_THROTTLE_MS);

  //A command that failed: the widget shows what was pressed, so show the real state again
  function resyncAfter(id, result, sync) {
    return result.then((ok) => {
      if (!ok) {
        known.delete(id);
        sync();
      }
    });
  }

  function registerHandlers() {
    if (rows.volume) {
      widgets.on(W.volume, (event) => {
        if (event.Type === 'released') {
          touchVolume();
          return;
        }
        if (event.Type !== 'changed' || !/^\d+$/.test(String(event.Value))) {
          return;
        }
        touchVolume();
        //The slider shows what the finger sent, whatever the device reported before
        known.set(W.volume, String(Number(event.Value)));
        const level = fromSlider(event.Value, range.min, range.max);
        show(W.volumeText, level);
        sendVolume(level);
      });
    }
    if (rows.selfview) {
      widgets.on(W.selfview, (event) => {
        if (event.Type !== 'released' || !SELFVIEW_MODES.includes(event.Value)) {
          return;
        }
        known.set(W.selfview, event.Value);
        resyncAfter(W.selfview, setSelfview(event.Value), syncSelfview);
      });
    }
    if (rows.standby) {
      widgets.on(W.standby, (event) => {
        if (event.Type !== 'released' || !STANDBY_MODES.includes(event.Value)) {
          return;
        }
        known.set(W.standby, event.Value);
        resyncAfter(W.standby, setStandby(event.Value), syncStandby);
      });
    }
    if (rows.speakerTrack) {
      widgets.on(W.speakerTrack, (event) => {
        if (event.Type !== 'changed' || !supported.speakerTrack) {
          return;
        }
        known.set(W.speakerTrack, onOff(isOn(event.Value)));
        resyncAfter(W.speakerTrack, setSpeakerTrack(isOn(event.Value)), syncSpeakerTrack);
      });
    }
    if (lecture.enabled) {
      widgets.on(W.sceneEnd, (event) => (event.Type === 'clicked' ? lecture.end() : undefined));
    }
    if (scenes.length > 0) {
      widgets.on(W.scenes, async (event) => {
        const id = event.Value;
        if (event.Type !== 'released' || !scenes.some((scene) => scene.id === id)) {
          return;
        }
        //No queue: a tap while a scene is applied or waits for its PIN is ignored and the widget shows the running scene again
        if (applyingId !== undefined || runner.isBusy()) {
          log.info(`Scene "${id}" was tapped while a scene is being applied or waits for its PIN, it is ignored`);
          if (applyingId !== undefined && applyingId !== id) {
            known.delete(W.scenes);
            show(W.scenes, applyingId);
          }
          return;
        }
        known.set(W.scenes, id);
        clearTimeout(settleTimer);
        settleTimer = undefined;
        applyingId = id;
        let applied = false;
        try {
          ({ applied } = await runner.apply(id));
        } finally {
          applyingId = undefined;
        }
        known.delete(W.scenes);
        if (applied) {
          //The applied scene is highlighted at once; the live state is compared again when late status events are in
          lastSceneId = id;
          show(W.scenes, id);
          settleTimer = setTimeout(() => {
            settleTimer = undefined;
            syncActive();
          }, SCENE_SETTLE_MS);
        } else {
          //Refused PIN: the highlight before the tap
          syncActive();
        }
      });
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

  //One install at a time (language changes can come quickly).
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

  const isOwnPage = (id) => id === PAGE_CONTROLS || id === PAGE_SCENES;

  function watchPages() {
    try {
      xapi.Event.UserInterface.Extensions.Event.PageOpened.on((event) => {
        ownPageOpen = Boolean(event) && isOwnPage(event.PageId);
        flushDirty();
      });
      xapi.Event.UserInterface.Extensions.Event.PageClosed.on((event) => {
        if (event && isOwnPage(event.PageId)) {
          ownPageOpen = false;
          flushDirty();
        }
      });
    } catch (e) {
      log.warn({ 'Error': e, 'Message': 'Cannot watch the pages of the panel', 'Associated_Function': 'watchPages()' });
    }
  }

  return { registerHandlers, watchPages, rebuild, onLive, currentSceneId };
}

//Entry point: the Room_Control panel with volume, selfview, standby, SpeakerTrack and scenes

const log = createLogger(macroName);
const ROW_KEYS = ['volume', 'selfview', 'standby', 'speakerTrack'];

//A wrong value in the configuration falls back to the default instead of breaking the panel
function checkConfig() {
  if (!LOCATIONS.includes(config.location)) {
    log.warn({ 'Message': `location "${config.location}" is not valid, 'HomeScreen' is used`, 'Associated_Function': 'checkConfig()' });
    config.location = 'HomeScreen';
  }
  if (typeof config.icon !== 'string' || !/^[A-Za-z0-9_-]+$/.test(config.icon)) {
    log.warn({ 'Message': `icon "${config.icon}" is not valid, 'Sliders' is used`, 'Associated_Function': 'checkConfig()' });
    config.icon = 'Sliders';
  }
  if (!isPlainObject(config.rows)) {
    log.warn({ 'Message': 'rows must be an object, all rows are shown', 'Associated_Function': 'checkConfig()' });
    config.rows = {};
  }
  //Only false leaves a row out
  config.rows = Object.fromEntries(ROW_KEYS.map((key) => [key, config.rows[key] !== false]));
  const range = config.volumeRange;
  const valid = isPlainObject(range) && Number.isInteger(range.min) && Number.isInteger(range.max) && range.min >= 0 && range.max <= 100 && range.min < range.max;
  if (!valid) {
    log.warn({ 'Message': 'volumeRange must be { min, max } with 0 <= min < max <= 100, 0 to 100 is used', 'Associated_Function': 'checkConfig()' });
    config.volumeRange = { min: 0, max: 100 };
  }
  if (!Number.isInteger(config.doNotDisturbMinutes) || config.doNotDisturbMinutes < 1 || config.doNotDisturbMinutes > 1440) {
    log.warn({ 'Message': 'doNotDisturbMinutes must be a whole number from 1 to 1440, 1440 is used', 'Associated_Function': 'checkConfig()' });
    config.doNotDisturbMinutes = 1440;
  }
  //A PIN that is set but not 4 to 8 digits keeps the scenes locked (fail-closed); the value of the PIN is never logged
  if (typeof config.scenesPin === 'number') {
    config.scenesPin = String(config.scenesPin);
  } else if (config.scenesPin === undefined || config.scenesPin === null) {
    config.scenesPin = '';
  } else if (typeof config.scenesPin !== 'string') {
    config.scenesPin = 'invalid';
  }
  if (config.scenesPin !== '' && !PIN_REGEX.test(config.scenesPin)) {
    log.error({ 'Message': 'scenesPin must be 4 to 8 digits as text (for example \'1234\'), so the scenes stay locked', 'Associated_Function': 'checkConfig()' });
  }
}

//The range of the slider: volumeRange, narrowed to what the device allows (the range of Audio DefaultVolume is used for Audio Volume)
async function resolveRange(caps) {
  const range = { min: config.volumeRange.min, max: config.volumeRange.max };
  const space = await caps.valueSpace('Audio DefaultVolume');
  if (space && space.type === 'Integer') {
    const min = Math.max(range.min, space.min);
    const max = Math.min(range.max, space.max);
    if (min < max) {
      return { min, max };
    }
    log.warn({ 'Message': `volumeRange ${range.min} to ${range.max} does not fit the device range ${space.min} to ${space.max}, the device range is used`, 'Associated_Function': 'resolveRange()' });
    return { min: space.min, max: space.max };
  }
  return range;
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
  //The listeners of the live state come before its first read
  await live.start();
  const { supported, init: initSupported, update: updateSupported } = createSupported(caps, live.snapshot);
  await initSupported();
  const range = await resolveRange(caps);
  const scenes = normalizeScenes(config.scenes, log);
  const pinGate = config.scenesPin === '' ? undefined : createPinGate({ feedbackId: PIN_FEEDBACK_ID, pin: config.scenesPin, t: i18n.t, log, storage });
  //The lecture is created before the runner and the ui, which it needs later: it asks them through these functions
  //The bus is only used to send (the End button asks Room_Reset for a reset), so it does not listen
  const lecture = createLecture({
    scenes,
    snapshot: live.snapshot,
    i18n,
    bus: createBus({ from: macroName, log }),
    log,
    isBusy: () => runner.isBusy(),
    highlightedId: () => ui.currentSceneId()
  });
  const runner = createSceneRunner({ scenes, range, supported, snapshot: live.snapshot, i18n, pinGate, log, onApplied: lecture.onApplied });
  const ui = createUi({ kit, widgets, storage, i18n, log, snapshot: live.snapshot, refresh: live.refresh, range, supported, updateSupported, scenes, runner, lecture });
  ui.registerHandlers();
  ui.watchPages();
  live.onChange(ui.onLive);
  i18n.onChange(() => ui.rebuild());
  await ui.rebuild();
}

init().catch((e) => log.error({ 'Error': e, 'Message': 'Room_Control stopped working (fail-safe), the settings of the device are unchanged', 'Associated_Function': 'init()' }));
