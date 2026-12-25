/********************************************************
Room_Reset 1-2-0

Puts a Cisco RoomOS room back to its defaults after use: stops a presentation, switches selfview off, unmutes the
microphones and the main video, sets the volume, activates a camera preset, ends Do Not Disturb, clears web views and
optionally the call history. Triggered by the end of the last call, standby or halfwake, the end of a booking, an empty
room for some minutes, or a button with a confirmation. Never resets during a call, and leaves the room alone while
USB mode or privacy mode is active. English and German texts.

Changelog
1-2-0  The file holds no comments any more outside this header and the settings (smaller); A reset that was skipped
       more than 10 minutes ago only runs in an empty room; The log says how to repair a damaged storage macro; A
       device that does not answer the language read no longer stops the start; the storage is also created when the
       list of macros failed at the start; a panel is saved again when its hash could not be stored; The end of a call
       or booking leaves a presentation while somebody is in the room; waking up through halfwake resets nothing; USB
       mode and privacy are asked again right before a reset; The button says how the reset ended, and its question
       offers "Cancel" first; a fixed place among the buttons; A stronger trigger right after a call end that kept the
       slides still stops them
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

  // Overrides of single texts (keys: see the README of the macro), e.g.
  // texts: { en: { panelName: 'Tidy up' }, de: { panelName: 'Aufräumen' } }
  texts: { en: {}, de: {} }
};
//[Room_Reset Configuration End]************************/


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
const LOCATIONS = ['HomeScreen', 'HomeScreenAndCallControls', 'CallControls', 'ControlPanel', 'Hidden'];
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


const COMMAND_TIMEOUT_MS$2 = 15000;
const MAX_TEXT_LENGTH = 255;
const MAX_RECEIVED_LENGTH = 4096;
const QUERY_ANSWER_INTERVAL_MS = 1000;
const ENVELOPE_VERSION = 1;
const QUERY_TOPIC = '$query';

const TOPICS = {
  USB_MODE: 'usb-mode/state',
  PRIVACY: 'privacy/state',
  ROOM_RESET: 'room-reset/done',
  ROOM_RESET_REQUEST: 'room-reset/request',
  SCHEDULER_REBOOT: 'scheduler/reboot',
  ROOM_OCCUPIED: 'room/occupied',
  TRACKING_SET: 'camera/tracking-set'
};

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

const texts = {
  en: {
    panelName: 'Reset room',
    confirmTitle: 'Reset room',
    confirmText: 'Reset the room to its defaults?',
    optionReset: 'Reset',
    optionCancel: 'Cancel',
    alertTitle: 'Reset room',
    alertDone: 'The room has been reset.',
    alertPartly: 'Some settings could not be reset. Please call AV/IT support.',
    alertCall: 'Not reset: a call is running.',
    alertUsb: 'Not reset: laptop mode is on.',
    alertPrivacy: 'Not reset: privacy is on.',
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
    alertDone: 'Der Raum wurde zurückgesetzt.',
    alertPartly: 'Einige Einstellungen ließen sich nicht zurücksetzen. Bitte rufen Sie die Medientechnik an.',
    alertCall: 'Nicht zurückgesetzt: Ein Anruf läuft.',
    alertUsb: 'Nicht zurückgesetzt: Der Laptop-Modus ist an.',
    alertPrivacy: 'Nicht zurückgesetzt: Die Privatsphäre ist an.',
    alertRunning: 'Ein Zurücksetzen läuft bereits.',
    alertUnknown: 'Nicht zurückgesetzt: Der Zustand des Raums kann nicht gelesen werden.',
    alertStopped: 'Das Zurücksetzen wurde abgebrochen, weil der Raum benutzt wird.'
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


const macroName = detectMacroName('Room_Reset');

const STORAGE_MACRO = 'Room_Reset_Storage';
const STORAGE_TEMPLATE = `var memory = {
	"./_$Info": "Storage of the Room_Reset macro, do not edit"
}`;

const PREFIX = 'prjRR_';
const PANEL_ID = 'prjRR_panel';
const FB_CONFIRM = 'prjRR_fb_confirm';
const OPTION_RESET = '2';

const LAST_RESET_KEY = 'lastReset';
const COMMAND_TIMEOUT_MS$1 = 15000;
const PROMPT_SECONDS = 30;
const ALERT_SECONDS = 5;
const ALERT_TEXTS = {
  call: 'alertCall', usb: 'alertUsb', privacy: 'alertPrivacy', running: 'alertRunning', unknown: 'alertUnknown', stopped: 'alertStopped',
  done: 'alertDone', partly: 'alertPartly'
};
const BOOKING_MAX_SLEEP_MS = 3600000;
const BOOKING_DAYS = 1;
const BOOKING_LATE_MS = 600000;

const STANDBY_MODES = ['Halfwake', 'Standby', 'Off'];
const MAX_DEBOUNCE_SECONDS = 300;
const MAX_IDLE_MINUTES = 1440;
const MAX_PRESET = 35;
const REQUEST_INTERVAL_MS = 60000;
const REASON_REGEX = /^[a-z0-9_-]{1,32}$/;
const DEFERRED_FRESH_MS = 600000;

const configWarn = (log, context = 'checkConfig()') => (message) => log.warn({ 'Message': message, 'Associated_Function': context });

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


function createPeers({ bus, log, watchUsb, watchPrivacy }) {
  const active = {};
  const owned = new Set();
  const clearListeners = [];
  const reasons = {
    [TOPICS.USB_MODE]: { code: 'usb', text: 'USB mode is active' },
    [TOPICS.PRIVACY]: { code: 'privacy', text: 'privacy mode is active' }
  };

  function accept(topic, data) {
    if (isPlainObject(data) && typeof data.active === 'boolean') {
      owned.add(topic);
      const was = active[topic] === true;
      active[topic] = data.active;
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

  async function start() {
    const topics = watched();
    for (const topic of topics) {
      active[topic] = false;
      bus.subscribe(topic, (data) => accept(topic, data));
    }
    await Promise.all(topics.map((topic) => bus.query(topic)));
  }

  async function refresh() {
    await Promise.all(watched().filter((topic) => owned.has(topic)).map((topic) => bus.query(topic)));
  }

  function blocked() {
    const topic = watched().find((name) => active[name] === true);
    return topic === undefined ? undefined : reasons[topic];
  }

  const onClear = (fn) => { clearListeners.push(fn); };

  const usbModeActive = () => active[TOPICS.USB_MODE] === true;

  return { start, refresh, blocked, onClear, usbModeActive };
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

function emitAll(listeners, args, log, what, context = 'notify()') {
  for (const fn of listeners) {
    try {
      fn(...args);
    } catch (e) {
      log.error({ 'Error': e, 'Message': what, 'Associated_Function': context });
    }
  }
}

function createStep(log) {
  return async (what, task, fallback) => {
    try {
      return await task();
    } catch (e) {
      log.error({ 'Error': e, 'Message': `${what} failed to start, the rest keeps working`, 'Associated_Function': 'step()' });
      return fallback;
    }
  };
}


function isMissing(e, pattern = /no match|not found|unknown/i) {
  return pattern.test(String(e && e.message !== undefined ? e.message : e));
}

function isSharing(value) {
  return Array.isArray(value) ? value.length > 0 : isPlainObject(value);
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



async function someoneIsHere() {
  try {
    return await withTimeout(xapi.Status.RoomAnalytics.PeoplePresence.get(), COMMAND_TIMEOUT_MS$1, 'Status RoomAnalytics PeoplePresence') === 'Yes';
  } catch {
    return false;
  }
}

const STEPS = [
  {
    key: 'stopPresentation', name: 'presentation', command: 'Presentation Stop',
    status: 'Conference Presentation LocalInstance', needed: isSharing,
    call: () => xapi.Command.Presentation.Stop(),
    keepFor: (trigger) => (trigger === 'callEnded' || trigger === 'bookingEnded') && someoneIsHere()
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
    call: () => xapi.Command.UserInterface.WebView.Clear()
  },
  {
    key: 'deleteCallHistory', name: 'history', command: 'CallHistory DeleteAll', fallback: false,
    call: () => xapi.Command.CallHistory.DeleteAll()
  }
];

const isOn = (step) => (step.enabled !== undefined ? step.enabled() : config.actions[step.key] === true);

function createActions({ log }) {
  const caps = createCapabilities();

  const usable = (probe) => probe.then((result) => result.value || !result.definitive, () => true);

  async function perform(step, trigger) {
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
    if (step.keepFor && await step.keepFor(trigger)) {
      log.info(`The step "${step.name}" is left out: somebody is in the room (${trigger})`);
      return 'kept';
    }
    const ok = await attempt('perform()', step.command, async () => {
      await withTimeout(Promise.resolve().then(step.call), COMMAND_TIMEOUT_MS$1, step.command);
      return true;
    });
    return ok ? 'done' : 'failed';
  }

  async function run({ trigger, proceed = () => Promise.resolve(true) } = {}) {
    const result = { done: [], skipped: [], failed: [], kept: false };
    for (const step of STEPS) {
      if (!isOn(step)) {
        continue;
      }
      if (!await proceed()) {
        break;
      }
      try {
        const outcome = await perform(step, trigger);
        result.kept = result.kept || outcome === 'kept';
        result[outcome === 'kept' ? 'skipped' : outcome].push(step.name);
      } catch (e) {
        log.error({ 'Error': e, 'Message': `The step "${step.name}" failed`, 'Associated_Function': 'run()' });
        result.failed.push(step.name);
      }
    }
    return result;
  }

  return { run };
}


const KEEPS_PRESENTATION = ['callEnded', 'bookingEnded'];
const ACTIVE_CALLS = 'SystemUnit State NumberOfActiveCalls';
const IN_PROGRESS_CALLS = 'SystemUnit State NumberOfInProgressCalls';
const MISSING_REGEX = /no match|not found/i;

function createReset({ run, blocked, refreshPeers = () => Promise.resolve(), publish, storage, log }) {
  const caps = createCapabilities();
  let running = false;
  let deferred;
  let pending;
  let lastDoneAt = -Infinity;
  let lastKept = false;
  const listeners = [];
  const refusedListeners = [];

  async function readNumber(path) {
    const value = await attempt('readNumber()', `Reading Status ${path}`, () => withTimeout(xapi.status.get(path), COMMAND_TIMEOUT_MS$1, `Status ${path}`));
    const number = Number(value);
    return value === undefined || !isFinite(number) ? undefined : number;
  }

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

  async function roomLooksEmpty() {
    const read = (path) => attempt('roomLooksEmpty()', `Reading Status ${path}`, () => withTimeout(xapi.status.get(path), COMMAND_TIMEOUT_MS$1, `Status ${path}`));
    if (await read('RoomAnalytics PeoplePresence') !== 'No') {
      return false;
    }
    const shared = await read('Conference Presentation LocalInstance');
    return Array.isArray(shared) && shared.length === 0;
  }

  function refused(trigger, code) {
    if (trigger !== 'button') {
      return;
    }
    emitAll(refusedListeners, [code], log, 'A refusal listener failed', 'refused()');
  }

  async function remember(trigger) {
    try {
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
      await refreshPeers();
      const why = await verdict();
      if (why !== undefined) {
        log.info(`Room reset (${trigger}) skipped: ${why.text}`);
        if (why.peer && trigger !== 'button') {
          deferred = { trigger, at: Date.now() };
        }
        refused(trigger, why.code);
        return;
      }
      let stopped;
      const result = await run({
        trigger,
        proceed: async () => {
          stopped = await verdict();
          return stopped === undefined;
        }
      });
      if (stopped !== undefined) {
        const steps = result.done.length + result.skipped.length + result.failed.length;
        log.info(`Room reset (${trigger}) stopped after ${steps} steps: ${stopped.text}`);
        if (stopped.peer && trigger !== 'button') {
          deferred = { trigger, at: Date.now() };
        }
        refused(trigger, 'stopped');
        return;
      }
      log.info(summary(trigger, result));
      lastDoneAt = Date.now();
      lastKept = result.kept;
      deferred = undefined;
      remember(trigger);
      emitAll(listeners, [trigger, result], log, 'A reset listener failed', 'execute()');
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
    const since = now - lastDoneAt;
    const more = lastKept && !KEEPS_PRESENTATION.includes(trigger);
    if (since >= 0 && since < config.debounceSeconds * 1000 && !more) {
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
    if (KEEPS_PRESENTATION.includes(pending.trigger)) {
      pending.trigger = trigger;
    }
    return true;
  }

  const onReset = (fn) => { listeners.push(fn); };

  const onRefused = (fn) => { refusedListeners.push(fn); };

  async function resume() {
    const job = deferred;
    if (job === undefined) {
      return;
    }
    const age = Date.now() - job.at;
    if ((age < 0 || age > DEFERRED_FRESH_MS) && !await roomLooksEmpty()) {
      if (deferred === job) {
        deferred = undefined;
        log.info(`The reset (${job.trigger}) that was skipped ${Math.round(Math.abs(age) / 60000)} minutes ago is dropped: the room may be in use`);
      }
      return;
    }
    request(job.trigger, { delayMs: config.debounceSeconds * 1000 });
  }

  return { request, onReset, onRefused, resume };
}


const PRESENCE_PATH = 'RoomAnalytics PeoplePresence';

function createTriggers({ reset, log }) {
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

  async function watchStandby() {
    const mode = config.triggers.standby;
    if (mode === 'Off') {
      return;
    }
    let state;
    listen(xapi.Status, ['Standby', 'State'], guarded(log, 'Handling standby', (value) => {
      const wakingUp = state === 'Standby';
      state = value;
      if (value === 'Standby' || (mode === 'Halfwake' && value === 'Halfwake' && !wakingUp)) {
        reset.request('standby');
      }
    }), log);
    const initial = await attempt('watchStandby()', 'Reading Status Standby State', () => withTimeout(xapi.Status.Standby.State.get(), COMMAND_TIMEOUT_MS$1, 'Status Standby State'));
    if (state === undefined) {
      state = initial;
    }
  }

  async function watchIdle() {
    const minutes = config.triggers.idleMinutes;
    if (minutes <= 0) {
      return;
    }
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
    await watchStandby();
    await watchIdle();
  }

  return { start };
}


const HOUR_MS = 3600000;
const POLL_MS = 900000;
const COMMAND_TIMEOUT_MS = 15000;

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

function currentBooking(bookings, now) {
  let found;
  for (const booking of bookings) {
    if (booking.start <= now && now < booking.end && (found === undefined || booking.end < found.end)) {
      found = booking;
    }
  }
  return found;
}

function followingBooking(bookings, current) {
  return nextBooking(bookings.filter((booking) => booking !== current && booking.end > current.end), current.start);
}

function nextBooking(bookings, from) {
  let found;
  for (const booking of bookings) {
    if (booking.start >= from && (found === undefined || booking.start < found.start)) {
      found = booking;
    }
  }
  return found;
}

function createBookings$1({
  log, onChange, days = 1, maxSleepMs = HOUR_MS, pollMs = POLL_MS, timeoutMs = COMMAND_TIMEOUT_MS,
  noCalendarMessage = 'Bookings List does not work on this device (no calendar?), the bookings are not available'
}) {
  let generation = 0;
  let wakeTimer;
  let pollTimer;
  let noted = false;

  async function list() {
    return parseBookings(await withTimeout(xapi.Command.Bookings.List({ Days: days }), timeoutMs, 'Bookings List'));
  }

  function sleep(mine, ms) {
    return setTimeout(() => {
      if (mine === generation) {
        refresh().catch((e) => log.error({ 'Error': e, 'Message': 'Looking at the bookings failed', 'Associated_Function': 'sleep()' }));
      }
    }, Math.min(maxSleepMs, Math.max(0, ms)));
  }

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
    const next = current !== undefined ? followingBooking(bookings, current) : nextBooking(bookings, now);
    const wake = current !== undefined ? current.end : (next !== undefined ? next.start : undefined);
    wakeTimer = sleep(mine, wake === undefined ? maxSleepMs : wake - now);
    pollTimer = sleep(mine, pollMs);
    log.debug({
      'Message': `Bookings: ${bookings.length} found, the current one ends ${current ? new Date(current.end).toISOString() : '-'}, the next one starts ${next ? new Date(next.start).toISOString() : '-'}`,
      'Associated_Function': 'refresh()'
    });
    await Promise.resolve().then(() => onChange({ bookings, current, next, now })).catch((e) => {
      log.error({ 'Error': e, 'Message': 'Handling the bookings failed', 'Associated_Function': 'refresh()' });
    });
  }

  async function start() {
    for (const name of ['Updated', 'Start', 'End']) {
      listen(xapi.Event, ['Bookings', name], guarded(log, `Handling Event Bookings ${name}`, () => refresh()), log);
    }
    await refresh();
  }

  return { start, refresh };
}


function createBookings({ reset, log }) {
  let armedEnd;

  function onChange({ current, now }) {
    if (armedEnd !== undefined && now >= armedEnd) {
      if (current !== undefined && current.start < armedEnd) {
        log.debug({ 'Message': 'A booking ended while an overlapping one runs, no reset yet', 'Associated_Function': 'onChange()' });
      } else if (now - armedEnd <= BOOKING_LATE_MS) {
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

const PANEL_ORDER = {
  RESET: 10};


function createButton({ reset, widgets, kit, storage, i18n, log }) {
  function save() {
    return installPanel({
      id: PANEL_ID,
      xml: kit.panel({ id: PANEL_ID, name: i18n.t('panelName'), location: 'HomeScreen', icon: 'Home', order: PANEL_ORDER.RESET }),
      storage,
      log
    });
  }

  function confirm() {
    return attempt('confirm()', 'Showing the confirmation', () => withTimeout(xapi.Command.UserInterface.Message.Prompt.Display({
      Title: i18n.t('confirmTitle'),
      Text: i18n.t('confirmText'),
      FeedbackId: FB_CONFIRM,
      'Option.1': i18n.t('optionCancel'),
      'Option.2': i18n.t('optionReset'),
      Duration: PROMPT_SECONDS
    }), COMMAND_TIMEOUT_MS$1, 'Prompt Display'));
  }

  function explain(code) {
    return attempt('explain()', 'Showing the alert', () => withTimeout(xapi.Command.UserInterface.Message.Alert.Display({
      Title: i18n.t('alertTitle'),
      Text: i18n.t(ALERT_TEXTS[code] || 'alertStopped'),
      Duration: ALERT_SECONDS
    }), COMMAND_TIMEOUT_MS$1, 'Alert Display'));
  }

  async function start() {
    if (!config.triggers.button) {
      if ((await listPanelIds()).includes(PANEL_ID)) {
        await removePanel(PANEL_ID);
      }
      return;
    }
    widgets.onPanel(PANEL_ID, () => confirm());
    listen(xapi.Event, ['UserInterface', 'Message', 'Prompt', 'Response'], guarded(log, 'Handling the confirmation', (event) => {
      if (event && event.FeedbackId === FB_CONFIRM && String(event.OptionId) === OPTION_RESET) {
        reset.request('button', { immediate: true });
      }
    }), log);
    reset.onRefused((code) => { explain(code); });
    reset.onReset((trigger, result) => {
      if (trigger === 'button') {
        explain(result.failed.length > 0 ? 'partly' : 'done');
      }
    });
    i18n.onChange(() => save());
    await save();
  }

  return { start };
}


function createRequests({ bus, reset, log }) {
  let lastAcceptedAt;

  function accept(data) {
    if (!isPlainObject(data)) {
      log.debug({ 'Message': `Data of "${TOPICS.ROOM_RESET_REQUEST}" ignored: it is not an object`, 'Associated_Function': 'accept()' });
      return;
    }
    const reason = typeof data.reason === 'string' && REASON_REGEX.test(data.reason) ? data.reason : 'request';
    const now = Date.now();
    if (lastAcceptedAt !== undefined && now >= lastAcceptedAt && now - lastAcceptedAt < REQUEST_INTERVAL_MS) {
      log.debug({ 'Message': `Request "${reason}" ignored: one request was accepted less than ${REQUEST_INTERVAL_MS / 1000} seconds ago`, 'Associated_Function': 'accept()' });
      return;
    }
    if (reset.request(reason === 'request' ? 'request' : `request:${reason}`)) {
      lastAcceptedAt = now;
    }
  }

  function start() {
    bus.subscribe(TOPICS.ROOM_RESET_REQUEST, accept);
  }

  return { start };
}


const log = createLogger(macroName);

const step = createStep(log);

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
  const reset = createReset({ run: createActions({ log }).run, blocked: peers.blocked, refreshPeers: peers.refresh, publish: bus.publish, storage, log });

  if (config.triggers.button) {
    const i18n = createI18n({ texts, overrides: config.texts, language: config.language });
    await step('The language', () => i18n.init());
    const widgets = createWidgets({ log });
    widgets.start();
    await step('The button', () => createButton({ reset, widgets, kit: createPanelKit(PREFIX), storage, i18n, log }).start());
  } else {
    await step('The button', () => createButton({ reset, kit: createPanelKit(PREFIX), storage, log }).start());
  }
  peers.onClear(() => reset.resume());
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
