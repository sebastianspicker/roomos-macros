/********************************************************
Room_Reset 1-1-3

Puts a Cisco RoomOS room back to its defaults after use: stops a presentation, switches selfview off, unmutes the
microphones and the main video, sets the volume, activates a camera preset, ends Do Not Disturb, clears web views and
optionally the call history. Triggered by the end of the last call, standby or halfwake, the end of a booking, an empty
room for some minutes, or a button with a confirmation. Never resets during a call, and leaves the room alone while
USB mode or privacy mode is active. English and German texts.

Changelog
1-1-3  A slow storage write no longer holds back the next trigger; no debounce after the clock was set back;
       the button's widget listeners and texts are set up only with triggers.button; the panel is saved again when its stored hash cannot be read
1-1-2  A query for a retained state (USB mode, privacy mode) that comes within a second of the last answer is answered once that second is over
       instead of being dropped, so a macro that starts after another one still learns the state
1-1-1  Calls in progress that cannot be read stop the reset; with overlapping bookings the reset waits for the last one;
       a configuration block that lacks a setting no longer stops the macro (the default is used)
1-1-0  triggers.request: another macro (for example the End button of a Room_Control scene) can ask for a reset with the
       message room-reset/request. On by default.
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
   Room_Reset_Storage
   - Room_Reset_Storage is created automatically when this script loads
   - It holds the hash of the saved button and the time of the last reset (diagnostics only)
********************************************************/
import xapi from 'xapi';

//Configuration that is edited on the device
//[Room_Reset Configuration Start]************************/
const config = {
  // What starts a reset. A reset never runs during a call
  triggers: {
    // true: the last call ended (NumberOfActiveCalls went to 0), reset after debounceSeconds
    callEnded: true,
    // 'Halfwake' resets when the device enters halfwake or standby, 'Standby' only on standby, 'Off' never
    standby: 'Halfwake',
    // true: the end time of the current booking (Bookings List) passed and nobody is in a call
    bookingEnded: false,
    // 0 = off. Reset once when nobody is in the room (RoomAnalytics PeoplePresence 'No') and there was no call for this many minutes
    // (0 to 1440). This also ends a forgotten presentation. The next reset needs someone to have been in the room since
    idleMinutes: 0,
    // true: a home screen button "Reset room" with a confirmation prompt
    button: false,
    // true: another macro of the collection, for example the End button of a Room_Control scene, may ask for a reset with the message
    // room-reset/request. false ignores such messages. The reset still never runs during a call, USB mode or privacy mode
    request: true
  },

  // Triggers within this many seconds give one reset (0 to 300)
  debounceSeconds: 10,

  // What a reset does, always in this order: presentation, selfview, main video, camera preset, volume, microphones,
  // Do Not Disturb, web views, call history. Only what is needed is done (a volume that is right is not set again)
  actions: {
    // 0 to 100, or null to leave the volume
    volume: 50,
    unmuteMicrophones: true,
    stopPresentation: true,
    doNotDisturbOff: true,
    selfviewOff: true,
    // Video Input MainVideo Unmute
    unmuteMainVideo: true,
    // The number of a camera preset to activate (1 to 35), or null for none
    cameraPreset: null,
    // UserInterface WebView Clear (only where the command exists)
    clearWebViews: true,
    // CallHistory DeleteAll
    deleteCallHistory: false
  },

  // true: no reset while USB mode is on (message usb-mode/state of the USB Mode macro)
  skipDuringUsbMode: true,

  // true: no reset while the privacy mode of Soft_Mute is on (message privacy/state)
  skipDuringPrivacy: true,

  // 'auto' follows the device UI language (German -> 'de', anything else -> 'en'); 'en' or 'de' forces one
  language: 'auto',

  // Overrides of single texts (keys: panelName, confirmTitle, confirmText, optionReset, optionCancel), e.g.
  // texts: { en: { panelName: 'Tidy up' }, de: { panelName: 'Aufräumen' } }
  texts: { en: {}, de: {} }
};
//[Room_Reset Configuration End]************************/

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
    panelName: 'Reset room',
    confirmTitle: 'Reset room',
    confirmText: 'Reset the room to its defaults?',
    optionReset: 'Reset',
    optionCancel: 'Cancel',
    alertTitle: 'Reset room',
    alertCall: 'Not reset: a call is running.',
    alertUsb: 'Not reset: USB mode is on.',
    alertPrivacy: 'Not reset: privacy mode is on.',
    alertRunning: 'A reset is already running.',
    alertUnknown: 'Not reset: the state of the room cannot be read.',
    alertStopped: 'The reset was stopped because the room is in use.'
  },
  de: {
    panelName: 'Raum zurücksetzen',
    confirmTitle: 'Raum zurücksetzen',
    confirmText: 'Den Raum auf die Standardwerte zurücksetzen?',
    optionReset: 'Zurücksetzen',
    optionCancel: 'Abbrechen',
    alertTitle: 'Raum zurücksetzen',
    alertCall: 'Nicht zurückgesetzt: Ein Anruf läuft.',
    alertUsb: 'Nicht zurückgesetzt: Der USB-Modus ist aktiv.',
    alertPrivacy: 'Nicht zurückgesetzt: Der Privatsphäre-Modus ist aktiv.',
    alertRunning: 'Ein Zurücksetzen läuft bereits.',
    alertUnknown: 'Nicht zurückgesetzt: Der Zustand des Raums kann nicht gelesen werden.',
    alertStopped: 'Das Zurücksetzen wurde abgebrochen, weil der Raum benutzt wird.'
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

//Constants shared by the Room_Reset modules

//The name is the key in Room_Reset_Storage, so detectMacroName only accepts plain names (else the shipped name is used)
const macroName = detectMacroName('Room_Reset');

const STORAGE_MACRO = 'Room_Reset_Storage';
const STORAGE_TEMPLATE = `var memory = {
	"./_$Info": "Storage of the Room_Reset macro, do not edit"
}`;

const PREFIX = 'prjRR_';
const PANEL_ID = 'prjRR_panel';
const FB_CONFIRM = 'prjRR_fb_confirm';
//The numbers of the options of the confirmation prompt (Option.1, Option.2)
const OPTION_RESET = '1';

const LAST_RESET_KEY = 'lastReset';
const COMMAND_TIMEOUT_MS$1 = 15000;
const PROMPT_SECONDS = 30;
const ALERT_SECONDS = 5;
//The reason a reset of the button did not happen -> the key of the alert text
const ALERT_TEXTS = {
  call: 'alertCall', usb: 'alertUsb', privacy: 'alertPrivacy', running: 'alertRunning', unknown: 'alertUnknown', stopped: 'alertStopped'
};
//A booking timer sleeps at most this long and then looks again
const BOOKING_MAX_SLEEP_MS = 3600000;
const BOOKING_DAYS = 1;
//A booking end that is noticed later than this (the calendar could not be read) does not reset the room
const BOOKING_LATE_MS = 600000;

const STANDBY_MODES = ['Halfwake', 'Standby', 'Off'];
const MAX_DEBOUNCE_SECONDS = 300;
const MAX_IDLE_MINUTES = 1440;
const MAX_PRESET = 35;
//At most one request of another macro is accepted in this time
const REQUEST_INTERVAL_MS = 60000;
const REASON_REGEX = /^[a-z0-9_-]{1,32}$/;

const configWarn = (log, context = 'checkConfig()') => (message) => log.warn({ 'Message': message, 'Associated_Function': context });

//Checks the values of config[name] against its table { key: { fallback, rule } }; unknown keys are warned about and left alone
function checkGroup(config, name, table, { warn, macro }) {
  if (!isPlainObject(config[name])) {
    warn(`${name} must be an object, the defaults are used`);
    config[name] = {};
  }
  const group = config[name];
  for (const key of Object.keys(group)) {
    if (!hasOwn(table, key)) {
      warn(`${name}.${key} is not an option of ${macro}, it is ignored`);
    }
  }
  for (const key of Object.keys(table)) {
    const { fallback, rule } = table[key];
    if (!rule[0](group[key])) {
      if (group[key] !== undefined) {
        warn(`${name}.${key} must be ${rule[1]}, ${JSON.stringify(fallback)} is used`);
      }
      group[key] = Array.isArray(fallback) ? [...fallback] : isPlainObject(fallback) ? { ...fallback } : fallback;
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

const flag = [(value) => typeof value === 'boolean', 'true or false'];
const whole = (min, max) => (value) => Number.isInteger(value) && value >= min && value <= max;

const TRIGGERS = {
  callEnded: { fallback: true, rule: flag },
  standby: { fallback: 'Halfwake', rule: [(value) => STANDBY_MODES.includes(value), "'Halfwake', 'Standby' or 'Off'"] },
  bookingEnded: { fallback: false, rule: flag },
  idleMinutes: { fallback: 0, rule: [whole(0, MAX_IDLE_MINUTES), `a whole number from 0 to ${MAX_IDLE_MINUTES}`] },
  button: { fallback: false, rule: flag },
  request: { fallback: true, rule: flag }
};

const ACTIONS = {
  volume: { fallback: 50, rule: [(value) => value === null || whole(0, 100)(value), 'a whole number from 0 to 100 or null'] },
  unmuteMicrophones: { fallback: true, rule: flag },
  stopPresentation: { fallback: true, rule: flag },
  doNotDisturbOff: { fallback: true, rule: flag },
  selfviewOff: { fallback: true, rule: flag },
  unmuteMainVideo: { fallback: true, rule: flag },
  cameraPreset: { fallback: null, rule: [(value) => value === null || whole(1, MAX_PRESET)(value), `a preset number from 1 to ${MAX_PRESET} or null`] },
  clearWebViews: { fallback: true, rule: flag },
  deleteCallHistory: { fallback: false, rule: flag }
};

function checkConfig(log) {
  const warn = configWarn(log);

  checkGroup(config, 'triggers', TRIGGERS, { warn, macro: 'Room_Reset' });
  checkGroup(config, 'actions', ACTIONS, { warn, macro: 'Room_Reset' });
  if (!whole(0, MAX_DEBOUNCE_SECONDS)(config.debounceSeconds)) {
    warn(`debounceSeconds must be a whole number from 0 to ${MAX_DEBOUNCE_SECONDS}, 10 is used`);
    config.debounceSeconds = 10;
  }
  for (const key of ['skipDuringUsbMode', 'skipDuringPrivacy']) {
    if (typeof config[key] !== 'boolean') {
      warn(`${key} must be true or false, true is used`);
      config[key] = true;
    }
  }
  checkLanguageAndTexts(config, warn);
}

//What the other macros report on the bus: USB mode (usb-mode/state) and privacy mode (privacy/state).
//No answer to the first query counts as "not active"; later messages update the state.
//watchUsb() and watchPrivacy() say which of the two the calling macro cares about; they are read when used

function createPeers({ bus, log, watchUsb, watchPrivacy }) {
  const active = {};
  const clearListeners = [];
  //code: the key of the alert text of the button
  const reasons = {
    [TOPICS.USB_MODE]: { code: 'usb', text: 'USB mode is active' },
    [TOPICS.PRIVACY]: { code: 'privacy', text: 'privacy mode is active' }
  };

  //Data from the bus is untrusted: only { active: boolean } counts
  function accept(topic, data) {
    if (isPlainObject(data) && typeof data.active === 'boolean') {
      const was = active[topic] === true;
      active[topic] = data.active;
      //The last thing that blocked is over
      if (was && !data.active && blocked() === undefined) {
        for (const fn of clearListeners) {
          fn();
        }
      }
      return;
    }
    log.debug({ 'Message': `Data of "${topic}" ignored: it is not { active: true | false }`, 'Associated_Function': 'accept()' });
  }

  function watched() {
    const topics = [];
    if (watchUsb()) {
      topics.push(TOPICS.USB_MODE);
    }
    if (watchPrivacy()) {
      topics.push(TOPICS.PRIVACY);
    }
    return topics;
  }

  //The answer to a query reaches the subscription as well, so the resolved value of query() is not needed
  async function start() {
    const topics = watched();
    for (const topic of topics) {
      active[topic] = false;
      bus.subscribe(topic, (data) => accept(topic, data));
    }
    await Promise.all(topics.map((topic) => bus.query(topic)));
  }

  //{ code, text }: why the macro must not act now, or undefined
  function blocked() {
    const topic = watched().find((name) => active[name] === true);
    return topic === undefined ? undefined : reasons[topic];
  }

  //fn() runs when a watched topic went from active to not active and nothing else is active
  const onClear = (fn) => { clearListeners.push(fn); };

  const usbModeActive = () => active[TOPICS.USB_MODE] === true;

  return { start, blocked, onClear, usbModeActive };
}

//Helpers that many macros repeat (not in xapi.js, which USB Mode bundles whole)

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

//The steps of a reset. They run in a fixed order, each through attempt() with a timeout, so one failure does not stop the rest.
//A step is skipped when the device has no such command or status (capability probes) or when nothing needs to be done

//ASSUMPTION, to verify on a device (isSharing, shared/common.js): Status Conference Presentation LocalInstance is an empty list when nothing is shared
//and a list (or object) with the instance otherwise

//key: the option in config.actions; name: the short name in the log and in the message room-reset/done;
//command/status: what the device must have; needed(value): whether the status asks for the step;
//fallback: whether a command counts when xapi.doc is missing (a command that clears something needs a positive answer);
//enabled(): an extra condition on top of the option (the options with a value)
const STEPS = [
  {
    key: 'stopPresentation', name: 'presentation', command: 'Presentation Stop',
    status: 'Conference Presentation LocalInstance', needed: isSharing,
    //ASSUMPTION, to verify on a device: Presentation Stop without arguments stops every local presentation
    call: () => xapi.Command.Presentation.Stop()
  },
  {
    key: 'selfviewOff', name: 'selfview', command: 'Video Selfview Set',
    status: 'Video Selfview Mode', needed: (value) => value === 'On',
    call: () => xapi.Command.Video.Selfview.Set({ Mode: 'Off' })
  },
  {
    key: 'unmuteMainVideo', name: 'video', command: 'Video Input MainVideo Unmute',
    status: 'Video Input MainVideoMute', needed: (value) => value === 'On',
    call: () => xapi.Command.Video.Input.MainVideo.Unmute()
  },
  {
    key: 'cameraPreset', name: 'camera', command: 'Camera Preset Activate',
    //There is no cheap way to see whether the camera is at the preset: it is activated every time
    call: () => xapi.Command.Camera.Preset.Activate({ PresetId: config.actions.cameraPreset }),
    enabled: () => config.actions.cameraPreset !== null
  },
  {
    key: 'volume', name: 'volume', command: 'Audio Volume Set',
    status: 'Audio Volume', needed: (value) => Number(value) !== config.actions.volume,
    call: () => xapi.Command.Audio.Volume.Set({ Level: config.actions.volume }),
    enabled: () => config.actions.volume !== null
  },
  {
    key: 'unmuteMicrophones', name: 'mics', command: 'Audio Microphones Unmute',
    status: 'Audio Microphones Mute', needed: (value) => value === 'On',
    call: () => xapi.Command.Audio.Microphones.Unmute()
  },
  {
    key: 'doNotDisturbOff', name: 'dnd', command: 'Conference DoNotDisturb Deactivate',
    status: 'Conference DoNotDisturb', needed: (value) => value === 'Active',
    call: () => xapi.Command.Conference.DoNotDisturb.Deactivate()
  },
  {
    key: 'clearWebViews', name: 'webviews', command: 'UserInterface WebView Clear', fallback: false,
    //ASSUMPTION, to verify on a device: UserInterface WebView Clear exists, needs no argument and clears the web views
    call: () => xapi.Command.UserInterface.WebView.Clear()
  },
  {
    key: 'deleteCallHistory', name: 'history', command: 'CallHistory DeleteAll', fallback: false,
    //ASSUMPTION, to verify on a device: CallHistory DeleteAll needs no argument and deletes the whole history
    call: () => xapi.Command.CallHistory.DeleteAll()
  }
];

//The step is on when its option is true, or when it is an option with a value that is set
const isOn = (step) => (step.enabled !== undefined ? step.enabled() : config.actions[step.key] === true);

function createActions({ log }) {
  const caps = createCapabilities();

  //A probe that is not definitive (a timeout) does not block the step: a failing command is only logged
  const usable = (probe) => probe.then((result) => result.value || !result.definitive, () => true);

  //'done', 'skipped' or 'failed'
  async function perform(step) {
    if (!await usable(caps.probeCommand(step.command, { fallback: step.fallback !== false }))) {
      return 'skipped';
    }
    if (step.status) {
      if (!await usable(caps.probeStatus(step.status))) {
        return 'skipped';
      }
      const value = await attempt('perform()', `Reading Status ${step.status}`, () => withTimeout(xapi.status.get(step.status), COMMAND_TIMEOUT_MS$1, `Status ${step.status}`));
      if (value === undefined || !step.needed(value)) {
        return 'skipped';
      }
    }
    const ok = await attempt('perform()', step.command, async () => {
      await withTimeout(Promise.resolve().then(step.call), COMMAND_TIMEOUT_MS$1, step.command);
      return true;
    });
    return ok ? 'done' : 'failed';
  }

  //Resolves { done, skipped, failed }: the names of the steps by outcome. A step that is switched off is in none of them
  //proceed() is asked before each step; when it resolves false the remaining steps are not run
  async function run({ proceed = () => Promise.resolve(true) } = {}) {
    const result = { done: [], skipped: [], failed: [] };
    for (const step of STEPS) {
      if (!isOn(step)) {
        continue;
      }
      if (!await proceed()) {
        break;
      }
      try {
        result[await perform(step)].push(step.name);
      } catch (e) {
        log.error({ 'Error': e, 'Message': `The step "${step.name}" failed`, 'Associated_Function': 'run()' });
        result.failed.push(step.name);
      }
    }
    return result;
  }

  return { run };
}

//The reset itself: debounce and coalescing of the triggers, the checks right before acting and before every step (never in a call,
//not during USB mode or privacy) and the report afterwards (log, storage, bus)

const ACTIVE_CALLS = 'SystemUnit State NumberOfActiveCalls';
//ASSUMPTION, to verify on a device: Status SystemUnit State NumberOfInProgressCalls counts calls that are dialling or ringing
const IN_PROGRESS_CALLS = 'SystemUnit State NumberOfInProgressCalls';
//The answer of a status that the device does not have
const MISSING_REGEX = /no match|not found/i;

//run: actions.run; blocked: peers.blocked; publish: bus.publish; storage: Room_Reset_Storage
function createReset({ run, blocked, publish, storage, log }) {
  const caps = createCapabilities();
  let running = false;
  //The latest trigger that was skipped (or stopped) because USB mode or privacy was active; it runs when that is over
  let deferred;
  //The reset that waits for its timer: { trigger, due, timer }
  let pending;
  let lastDoneAt = -Infinity;
  const listeners = [];
  const refusedListeners = [];

  async function readNumber(path) {
    const value = await attempt('readNumber()', `Reading Status ${path}`, () => withTimeout(xapi.status.get(path), COMMAND_TIMEOUT_MS$1, `Status ${path}`));
    const number = Number(value);
    return value === undefined || !isFinite(number) ? undefined : number;
  }

  //The calls that are active or in progress, read from the device now; undefined when they cannot be read (counts as a call, see
  //verdict). Only a definitive "missing" means the device has no status of calls in progress; an unsure probe or a failing read is unknown
  async function countCalls() {
    const active = await readNumber(ACTIVE_CALLS);
    if (active === undefined) {
      return undefined;
    }
    const probe = await caps.probeStatus(IN_PROGRESS_CALLS);
    if (!probe.value && probe.definitive) {
      return active;
    }
    if (!probe.value) {
      //The probe is unsure (e.g. no xapi.doc): the status itself decides; "missing" means the device has no such status
      return readInProgressUnsure(active);
    }
    const progressing = await readNumber(IN_PROGRESS_CALLS);
    return progressing === undefined ? undefined : active + progressing;
  }

  async function readInProgressUnsure(active) {
    try {
      const number = Number(await withTimeout(xapi.status.get(IN_PROGRESS_CALLS), COMMAND_TIMEOUT_MS$1, `Status ${IN_PROGRESS_CALLS}`));
      return isFinite(number) ? active + number : undefined;
    } catch (e) {
      return isMissing(e, MISSING_REGEX) ? active : undefined;
    }
  }

  //Why the room must not be reset now: { code, text, peer }, or undefined. USB mode and privacy are checked again after the calls
  //were read, because a message may arrive while they are read
  async function verdict() {
    let peer = blocked();
    if (peer !== undefined) {
      return { ...peer, peer: true };
    }
    const calls = await countCalls();
    if (calls === undefined) {
      return { code: 'unknown', text: 'the number of calls cannot be read', peer: false };
    }
    if (calls > 0) {
      return { code: 'call', text: 'a call is running', peer: false };
    }
    peer = blocked();
    return peer === undefined ? undefined : { ...peer, peer: true };
  }

  //Only the button tells the user why nothing happened
  function refused(trigger, code) {
    if (trigger !== 'button') {
      return;
    }
    for (const listener of refusedListeners) {
      try {
        listener(code);
      } catch (e) {
        log.error({ 'Error': e, 'Message': 'A refusal listener failed', 'Associated_Function': 'refused()' });
      }
    }
  }

  async function remember(trigger) {
    try {
      //For diagnostics only, nothing reads it back
      await storage.write(LAST_RESET_KEY, { at: new Date().toISOString(), trigger });
    } catch (e) {
      log.warn({ 'Error': e, 'Message': 'The time of the reset cannot be stored', 'Associated_Function': 'remember()' });
    }
  }

  function summary(trigger, result) {
    const list = (names) => (names.length > 0 ? names.join(', ') : 'none');
    const failed = result.failed.length > 0 ? `; failed: ${list(result.failed)}` : '';
    return `Room reset (${trigger}). Done: ${list(result.done)}; skipped: ${list(result.skipped)}${failed}`;
  }

  async function execute(trigger) {
    if (running) {
      log.debug(`Trigger "${trigger}" dropped: a reset is running`);
      refused(trigger, 'running');
      return;
    }
    running = true;
    try {
      //Read now, not remembered from an event: a call may have started while the trigger waited
      const why = await verdict();
      if (why !== undefined) {
        log.info(`Room reset (${trigger}) skipped: ${why.text}`);
        if (why.peer && trigger !== 'button') {
          deferred = trigger;
        }
        refused(trigger, why.code);
        return;
      }
      let stopped;
      const result = await run({
        proceed: async () => {
          stopped = await verdict();
          return stopped === undefined;
        }
      });
      if (stopped !== undefined) {
        const steps = result.done.length + result.skipped.length + result.failed.length;
        log.info(`Room reset (${trigger}) stopped after ${steps} steps: ${stopped.text}`);
        if (stopped.peer && trigger !== 'button') {
          deferred = trigger;
        }
        refused(trigger, 'stopped');
        return;
      }
      log.info(summary(trigger, result));
      lastDoneAt = Date.now();
      deferred = undefined;
      //Not awaited: a slow write must not hold the next trigger
      remember(trigger);
      for (const listener of listeners) {
        try {
          listener(trigger);
        } catch (e) {
          log.error({ 'Error': e, 'Message': 'A reset listener failed', 'Associated_Function': 'execute()' });
        }
      }
      await publish(TOPICS.ROOM_RESET, { trigger, actions: result.done });
    } catch (e) {
      log.error({ 'Error': e, 'Message': `The reset (${trigger}) failed`, 'Associated_Function': 'execute()' });
    } finally {
      running = false;
    }
  }

  function arm() {
    clearTimeout(pending.timer);
    pending.timer = setTimeout(() => {
      const { trigger } = pending;
      pending = undefined;
      execute(trigger);
    }, Math.max(0, pending.due - Date.now()));
  }

  //A trigger asks for a reset. delayMs: how long to wait (the debounce of the call end). Triggers that come in while one waits
  //join it: a trigger without delay brings the reset forward, one with a delay restarts the wait. A trigger while a reset runs,
  //or within debounceSeconds after one, is dropped. immediate (the button) runs the reset at once, whatever waits.
  //Returns true when the trigger was taken (started, queued or joined a wait), false when it was dropped
  function request(trigger, { delayMs = 0, immediate = false } = {}) {
    if (running) {
      log.debug(`Trigger "${trigger}" dropped: a reset is running`);
      refused(trigger, 'running');
      return false;
    }
    if (immediate) {
      clearTimeout(pending && pending.timer);
      pending = undefined;
      execute(trigger);
      return true;
    }
    const now = Date.now();
    //since < 0: the clock stepped back
    const since = now - lastDoneAt;
    if (since >= 0 && since < config.debounceSeconds * 1000) {
      log.debug(`Trigger "${trigger}" dropped: the room was reset a moment ago`);
      return false;
    }
    if (pending === undefined) {
      pending = { trigger, due: now + delayMs, timer: undefined };
      arm();
    } else if (pending.due > now) {
      pending.due = now + delayMs;
      arm();
    }
    return true;
  }

  //fn(trigger) runs after every reset that was done
  const onReset = (fn) => { listeners.push(fn); };

  //fn(code) runs when a reset of the button did not happen: 'call', 'usb', 'privacy', 'unknown', 'running' or 'stopped'
  const onRefused = (fn) => { refusedListeners.push(fn); };

  //USB mode or privacy ended: the trigger that was skipped for them runs now, after the debounce (USB mode may still be restoring)
  function resume() {
    if (deferred !== undefined) {
      request(deferred, { delayMs: config.debounceSeconds * 1000 });
    }
  }

  return { request, onReset, onRefused, resume };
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

//The triggers that watch the device: the end of the last call, standby or halfwake, and an empty room.
//They only ask reset.request(); whether a reset runs is decided there

const PRESENCE_PATH = 'RoomAnalytics PeoplePresence';

function createTriggers({ reset, log }) {
  //The calls are known to the call trigger and to the idle trigger
  let calls;
  let previousCalls;
  const callListeners = [];

  function onCalls(value) {
    const next = Number(value) || 0;
    previousCalls = calls;
    calls = next;
    if (config.triggers.callEnded && previousCalls > 0 && next === 0) {
      reset.request('callEnded', { delayMs: config.debounceSeconds * 1000 });
    }
    for (const listener of callListeners) {
      listener();
    }
  }

  async function watchCalls() {
    //The listener comes first; an event that arrives while the initial value is read is newer and wins
    let seen = false;
    listen(xapi.Status, ['SystemUnit', 'State', 'NumberOfActiveCalls'], guarded(log, 'Handling the number of calls', (value) => {
      seen = true;
      onCalls(value);
    }), log);
    const initial = await attempt('watchCalls()', 'Reading the number of calls', () => withTimeout(
      xapi.Status.SystemUnit.State.NumberOfActiveCalls.get(), COMMAND_TIMEOUT_MS$1, 'Status SystemUnit State NumberOfActiveCalls'));
    if (!seen) {
      calls = initial === undefined ? 0 : Number(initial) || 0;
    }
  }

  //'Halfwake' resets on halfwake and on standby, 'Standby' on standby only
  function watchStandby() {
    const mode = config.triggers.standby;
    if (mode === 'Off') {
      return;
    }
    listen(xapi.Status, ['Standby', 'State'], guarded(log, 'Handling standby', (value) => {
      if (value === 'Standby' || (mode === 'Halfwake' && value === 'Halfwake')) {
        reset.request('standby');
      }
    }), log);
  }

  //Nobody in the room and no call for idleMinutes: one reset. The next one needs someone to have been in the room since a reset
  async function watchIdle() {
    const minutes = config.triggers.idleMinutes;
    if (minutes <= 0) {
      return;
    }
    //ASSUMPTION, to verify on a device: Status RoomAnalytics PeoplePresence is 'Yes' or 'No' (and needs RoomAnalytics PeoplePresenceDetector: On)
    const probe = await createCapabilities().probeStatus(PRESENCE_PATH);
    if (!probe.value) {
      log.warn({ 'Message': `Status ${PRESENCE_PATH} is not available on this device, triggers.idleMinutes is switched off`, 'Associated_Function': 'watchIdle()' });
      return;
    }
    let presence;
    let someoneCame = true;
    let timer;

    function evaluate() {
      clearTimeout(timer);
      timer = undefined;
      if (presence === 'No' && !(calls > 0) && someoneCame) {
        timer = setTimeout(() => {
          timer = undefined;
          reset.request('idle');
          //Without a reset (a call, USB mode ...) it is tried again after the same time
          evaluate();
        }, minutes * 60000);
      }
    }

    let seen = false;
    listen(xapi.Status, ['RoomAnalytics', 'PeoplePresence'], guarded(log, 'Handling the presence', (value) => {
      seen = true;
      presence = value;
      if (value === 'Yes') {
        someoneCame = true;
      }
      evaluate();
    }), log);
    callListeners.push(evaluate);
    reset.onReset(() => {
      someoneCame = presence === 'Yes';
      evaluate();
    });
    const initial = await attempt('watchIdle()', `Reading Status ${PRESENCE_PATH}`, () => withTimeout(
      xapi.Status.RoomAnalytics.PeoplePresence.get(), COMMAND_TIMEOUT_MS$1, `Status ${PRESENCE_PATH}`));
    if (!seen) {
      presence = initial;
    }
    evaluate();
  }

  async function start() {
    await watchCalls();
    watchStandby();
    await watchIdle();
  }

  return { start };
}

//The bookings of the device (Bookings List): the booking that contains now and the one after it, looked at again on the events of
//the bookings, at least every 15 minutes, and at the next start or end (a timer sleeps at most one hour and looks again).
//Titles and organizers are never logged; the log lines carry times only, at debug level

const HOUR_MS = 3600000;
const POLL_MS = 900000;
const COMMAND_TIMEOUT_MS = 15000;

//ASSUMPTION, to verify on a device: Bookings List answers { Booking: [ { Id, Title, Time: { StartTime, EndTime } } ] } with ISO 8601 times
//(a single booking may come as an object); Id and Title may be missing (the id then comes from the start time), nothing else is read
function parseBookings(answer) {
  const found = [];
  const list = isPlainObject(answer) ? [].concat(answer.Booking === undefined ? [] : answer.Booking) : [];
  for (const booking of list) {
    const time = isPlainObject(booking) ? booking.Time : undefined;
    if (!isPlainObject(time)) {
      continue;
    }
    const start = Date.parse(time.StartTime);
    const end = Date.parse(time.EndTime);
    if (isFinite(start) && isFinite(end) && end > start) {
      const given = booking.Id === undefined || booking.Id === null ? '' : String(booking.Id);
      const parsed = { id: given !== '' ? given : `start-${start}`, start, end };
      if (typeof booking.Title === 'string') {
        parsed.title = booking.Title;
      }
      found.push(parsed);
    }
  }
  return found;
}

//The booking that contains now; with overlapping bookings the one that ends first
function currentBooking(bookings, now) {
  let found;
  for (const booking of bookings) {
    if (booking.start <= now && now < booking.end && (found === undefined || booking.end < found.end)) {
      found = booking;
    }
  }
  return found;
}

//The booking that starts first at or after from
function nextBooking(bookings, from) {
  let found;
  for (const booking of bookings) {
    if (booking.start >= from && (found === undefined || booking.start < found.start)) {
      found = booking;
    }
  }
  return found;
}

//After a failed look (no calendar, a timeout) the timer for the next start or end is not set: a new current booking is noticed at the next
//regular look (at most pollMs later), what was set before stays. The no-calendar line is logged once per outage: a successful look
//ends the outage, so a later one is logged again.
//onChange({ bookings, current, next, now }) runs after every successful look (the booking that contains now, and the one that
//starts at or after its end, or after now when none is current); an error of onChange is logged.
//days: how many days of bookings to ask for; maxSleepMs: the longest a timer sleeps; pollMs: the look that does not depend on events
function createBookings$1({
  log, onChange, days = 1, maxSleepMs = HOUR_MS, pollMs = POLL_MS, timeoutMs = COMMAND_TIMEOUT_MS,
  noCalendarMessage = 'Bookings List does not work on this device (no calendar?), the bookings are not available'
}) {
  let generation = 0;
  let wakeTimer;
  let pollTimer;
  let noted = false;

  async function list() {
    //ASSUMPTION, to verify on a device: Bookings List accepts Days (the number of days from today)
    return parseBookings(await withTimeout(xapi.Command.Bookings.List({ Days: days }), timeoutMs, 'Bookings List'));
  }

  function sleep(mine, ms) {
    return setTimeout(() => {
      if (mine === generation) {
        refresh().catch((e) => log.error({ 'Error': e, 'Message': 'Looking at the bookings failed', 'Associated_Function': 'sleep()' }));
      }
    }, Math.min(maxSleepMs, Math.max(0, ms)));
  }

  //Looks at the bookings and sets both timers: the next start or end that matters, and the regular look
  async function refresh() {
    const mine = ++generation;
    clearTimeout(wakeTimer);
    clearTimeout(pollTimer);
    wakeTimer = undefined;
    pollTimer = undefined;
    let bookings;
    try {
      bookings = await list();
    } catch (e) {
      if (mine !== generation) {
        return;
      }
      if (!noted) {
        noted = true;
        log.info({ 'Error': e, 'Message': noCalendarMessage, 'Associated_Function': 'refresh()' });
      }
      pollTimer = sleep(mine, pollMs);
      return;
    }
    if (mine !== generation) {
      return;
    }
    noted = false;
    const now = Date.now();
    const current = currentBooking(bookings, now);
    const next = nextBooking(bookings, current !== undefined ? current.end : now);
    const wake = current !== undefined ? current.end : (next !== undefined ? next.start : undefined);
    wakeTimer = sleep(mine, wake === undefined ? maxSleepMs : wake - now);
    pollTimer = sleep(mine, pollMs);
    log.debug({
      'Message': `Bookings: ${bookings.length} found, the current one ends ${current ? new Date(current.end).toISOString() : '-'}, the next one starts ${next ? new Date(next.start).toISOString() : '-'}`,
      'Associated_Function': 'refresh()'
    });
    //onChange may be async: a rejection is logged as well
    await Promise.resolve().then(() => onChange({ bookings, current, next, now })).catch((e) => {
      log.error({ 'Error': e, 'Message': 'Handling the bookings failed', 'Associated_Function': 'refresh()' });
    });
  }

  async function start() {
    //ASSUMPTION, to verify on a device: the events Bookings Start, Bookings End and Bookings Updated exist; without them the regular look
    //and the timers still work, a booking that changes in between is noticed at the next look
    for (const name of ['Updated', 'Start', 'End']) {
      listen(xapi.Event, ['Bookings', name], guarded(log, `Handling Event Bookings ${name}`, () => refresh()), log);
    }
    await refresh();
  }

  return { start, refresh };
}

//The trigger "the booking ended": the end of the booking that contains now, from the shared bookings module
//(timers of at most an hour, a look at every change of the bookings)

function createBookings({ reset, log }) {
  //The end that the last look waited for; when it has passed at the next look, the booking is over
  //(also when a change event came in right at its end)
  let armedEnd;

  function onChange({ current, now }) {
    if (armedEnd !== undefined && now >= armedEnd) {
      if (current !== undefined && current.start < armedEnd) {
        //An overlapping booking is still running (A 9-10, B 9:30-11): the reset waits for its end. A booking that starts at or after
        //the armed end (back to back) does not hold it back
        log.debug({ 'Message': 'A booking ended while an overlapping one runs, no reset yet', 'Associated_Function': 'onChange()' });
      } else if (now - armedEnd <= BOOKING_LATE_MS) {
        //After a failed look the end can be noticed hours late, when the room is in use again
        reset.request('bookingEnded');
      } else {
        log.debug({ 'Message': 'The end of a booking was noticed too late, no reset', 'Associated_Function': 'onChange()' });
      }
      armedEnd = undefined;
    }
    armedEnd = current !== undefined ? current.end : undefined;
  }

  return createBookings$1({
    log, onChange, days: BOOKING_DAYS, maxSleepMs: BOOKING_MAX_SLEEP_MS, timeoutMs: COMMAND_TIMEOUT_MS$1,
    noCalendarMessage: 'Bookings List does not work on this device (no calendar?), triggers.bookingEnded does nothing'
  });
}

//The home screen button "Reset room" with a confirmation prompt. The panel exists only with triggers.button

function createButton({ reset, widgets, kit, storage, i18n, log }) {
  function save() {
    return installPanel({
      id: PANEL_ID,
      xml: kit.panel({ id: PANEL_ID, name: i18n.t('panelName'), location: 'HomeScreen', icon: 'Home' }),
      storage,
      log
    });
  }

  function confirm() {
    return attempt('confirm()', 'Showing the confirmation', () => withTimeout(xapi.Command.UserInterface.Message.Prompt.Display({
      Title: i18n.t('confirmTitle'),
      Text: i18n.t('confirmText'),
      FeedbackId: FB_CONFIRM,
      'Option.1': i18n.t('optionReset'),
      'Option.2': i18n.t('optionCancel'),
      Duration: PROMPT_SECONDS
    }), COMMAND_TIMEOUT_MS$1, 'Prompt Display'));
  }

  //Tells the user why a confirmed reset did not happen
  function explain(code) {
    return attempt('explain()', 'Showing the alert', () => withTimeout(xapi.Command.UserInterface.Message.Alert.Display({
      Title: i18n.t('alertTitle'),
      Text: i18n.t(ALERT_TEXTS[code] || 'alertStopped'),
      Duration: ALERT_SECONDS
    }), COMMAND_TIMEOUT_MS$1, 'Alert Display'));
  }

  async function start() {
    if (!config.triggers.button) {
      //A button of an earlier configuration goes away
      if ((await listPanelIds()).includes(PANEL_ID)) {
        await removePanel(PANEL_ID);
      }
      return;
    }
    widgets.onPanel(PANEL_ID, () => confirm());
    //ASSUMPTION, to verify on a device: Event UserInterface Message Prompt Response has { FeedbackId, OptionId } (the number of the option)
    listen(xapi.Event, ['UserInterface', 'Message', 'Prompt', 'Response'], guarded(log, 'Handling the confirmation', (event) => {
      if (event && event.FeedbackId === FB_CONFIRM && String(event.OptionId) === OPTION_RESET) {
        reset.request('button', { immediate: true });
      }
    }), log);
    reset.onRefused((code) => { explain(code); });
    i18n.onChange(() => save());
    await save();
  }

  return { start };
}

//A request of another macro for a reset (message room-reset/request, data { reason }). It runs through reset.request() like
//every other trigger, so the debounce and the checks for calls, USB mode and privacy apply

function createRequests({ bus, reset, log }) {
  let lastAcceptedAt;

  //Data from the bus is untrusted: only a plain object counts, and only a short plain reason is used
  function accept(data) {
    if (!isPlainObject(data)) {
      log.debug({ 'Message': `Data of "${TOPICS.ROOM_RESET_REQUEST}" ignored: it is not an object`, 'Associated_Function': 'accept()' });
      return;
    }
    const reason = typeof data.reason === 'string' && REASON_REGEX.test(data.reason) ? data.reason : 'request';
    //Date.now() is not monotonic: a clock that went back starts a new interval
    const now = Date.now();
    if (lastAcceptedAt !== undefined && now >= lastAcceptedAt && now - lastAcceptedAt < REQUEST_INTERVAL_MS) {
      log.debug({ 'Message': `Request "${reason}" ignored: one request was accepted less than ${REQUEST_INTERVAL_MS / 1000} seconds ago`, 'Associated_Function': 'accept()' });
      return;
    }
    //The trigger is the name in the log line and in room-reset/done. A request that is dropped (a reset runs, or one was done a
    //moment ago) does not use up the limit
    if (reset.request(reason === 'request' ? 'request' : `request:${reason}`)) {
      lastAcceptedAt = now;
    }
  }

  function start() {
    bus.subscribe(TOPICS.ROOM_RESET_REQUEST, accept);
  }

  return { start };
}

//Entry point: puts the room back to its defaults after a call, at standby, at the end of a booking, when the room is empty or on a button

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
  const storage = createStorage({ storageMacro: STORAGE_MACRO, template: STORAGE_TEMPLATE, localScript: macroName, logValues: false });
  try {
    await storage.memoryInit();
  } catch (e) {
    log.error({ 'Error': e, 'Message': `${STORAGE_MACRO} is not available, the button is saved on every start`, 'Associated_Function': 'init()' });
  }
  const bus = createBus({ from: macroName, log });
  bus.start();
  const peers = createPeers({ bus, log, watchUsb: () => config.skipDuringUsbMode, watchPrivacy: () => config.skipDuringPrivacy });
  const reset = createReset({ run: createActions({ log }).run, blocked: peers.blocked, publish: bus.publish, storage, log });

  if (config.triggers.button) {
    const i18n = createI18n({ texts, overrides: config.texts, language: config.language });
    //Without the device language the texts are English
    await step('The language', () => i18n.init());
    const widgets = createWidgets({ log });
    widgets.start();
    await step('The button', () => createButton({ reset, widgets, kit: createPanelKit(PREFIX), storage, i18n, log }).start());
  } else {
    //Only removes the button of an earlier configuration
    await step('The button', () => createButton({ reset, kit: createPanelKit(PREFIX), storage, log }).start());
  }
  peers.onClear(() => reset.resume());
  //The first query is answered (or not) before the first trigger can ask for a reset
  await step('The state of USB mode and privacy', () => peers.start());
  await step('The triggers', () => createTriggers({ reset, log }).start());
  if (config.triggers.request) {
    await step('The request trigger', () => createRequests({ bus, reset, log }).start());
  }
  if (config.triggers.bookingEnded) {
    await step('The booking trigger', () => createBookings({ reset, log }).start());
  }
}

init().catch((e) => log.error({ 'Error': e, 'Message': 'Room_Reset stopped working (fail-safe), the room is left as it is', 'Associated_Function': 'init()' }));
