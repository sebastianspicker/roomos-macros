/********************************************************
SIP_Join 1-2-0

Join SIP video conferences from the touch panel of a Cisco RoomOS device: DFNconf, Pexip or any bridge that is reached by a
SIP address. A tap on the button asks for the provider (when there are several), the meeting number and an optional PIN, dials
the address that the provider's template builds from the number, and sends the PIN as DTMF after the call connected. English
and German texts. Favourites are buttons that dial a saved meeting number.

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

Changelog:
   1-2-0  The file holds no comments any more outside this header and the settings (smaller); The history entry of a
          call shown under another host is removed, also when it is written late; The log says how to repair a damaged
          storage macro; A device that does not answer the language read no longer stops the start; the storage is
          also created when the list of macros failed at the start; a panel is saved again when its hash could not be
          stored; A call that runs already is not taken for the dialled one; The history entry of a call that runs
          while the macros restart is removed too; The button is called "Other meeting (SIP)" and has a fixed place
          among the buttons; clearer texts; A call that was still ringing during a restart is cleared from the history
          too; Clearing the history never takes an older call; a call that was only guessed after a dial without an
          answer gets no PIN and is not hung up
   1-1-5  A late failure to show an earlier prompt no longer ends the current join; a call without a number is taken as the dialled
          call only when it is the only new call; the entry with the PIN leaves the call history also when another call ended just after
   1-1-3  A call that could not be set up is logged with its Cause_Type and Cause_Value (no number, PIN or CauseString)
   1-1-3  The join engine passes the call id to the call watchers (no change for SIP_Join)
   1-1-2  The meeting number is no longer logged, not even partly; the call history is cleared only for the entry of the call itself; a Dial that
          times out is followed; a reset does not interrupt a dial; the history is read for 3 seconds at most before a dial and, if it cannot be read,
          the newest entry with the host of the provider is removed after the call; errors in the join engine and of the PIN are logged redacted;
          a configuration block that lacks a setting no longer stops the macro (the default is used)
   1-1-1  Errors of Dial and Call DTMFSend are logged without the dial string, address or digits
   1-1-0  Favourites: one button per saved meeting number (the PIN is still asked on the touch panel)
   1-0-0  First version

Script Dependencies:
   SIP_Join_Storage
   - SIP_Join_Storage is created automatically when this script loads
   - It holds only the hash of the saved button; meeting numbers and PINs are never stored (a favourite's number is only in the configuration)
********************************************************/
import xapi from 'xapi';

//[SIP_Join Configuration Start]************************/
const config = {
  // The conference providers (1 to 4 are used). Each one:
  //   id:           a short unique name (letters, digits, _ and -)
  //   name:         what the touch panel shows (1 to 40 characters)
  //   verified:     true when the dial format and the PIN handling were checked against the provider. false is only noted once in the log
  //   dialTemplate: the SIP address that is dialled. {number} (once, required) is the meeting number, {pin} (once, optional, only with
  //                 pin.ask 'required') is the PIN for bridges that take it in the address. Everything else is literal text from
  //                 A-Z a-z 0-9 . @ _ + * # -. The result must be user@host with one @, both placeholders in front of it and a valid host name
  //   numberDigits: how many digits a meeting number has (1 to 20, min not above max)
  //   pin:          ask: 'never', 'optional' (an empty entry is allowed) or 'required'; digits: how many digits the PIN has (1 to 20);
  //                 dtmfTemplate: what is sent as DTMF after the call connected, only {pin} and 0-9 * # ('' sends nothing, for a
  //                 {pin} in the dialTemplate); delaySeconds: how long after connecting it is sent (0 to 60)
  // Example of a generic Pexip bridge:
  //   { id: 'pexip', name: 'Pexip', verified: false, dialTemplate: '{number}@pexip.example.com', numberDigits: { min: 4, max: 12 },
  //     pin: { ask: 'optional', digits: { min: 4, max: 10 }, dtmfTemplate: '{pin}#', delaySeconds: 4 } }
  providers: [
    {
      id: 'dfnconf', name: 'DFNconf',
      // The address form KONFERENZ-ID@conf.dfn.de is documented by DFN (example 97912345@conf.dfn.de, test call 9791@conf.dfn.de):
      // https://www.conf.dfn.de/dfnconf/anleitungen-und-dokumentation/pexip/zugangswege/sip-und-h-323/
      verified: true,
      dialTemplate: '{number}@conf.dfn.de',
      numberDigits: { min: 4, max: 12 },
      // UNVERIFIED: DFN only says that the host PIN (Veranstalter-PIN) is entered in the waiting room. PIN entry via DTMF '{pin}#' is
      // the usual behaviour of Pexip, not stated by DFN: check it on the first real call. Guests join without a PIN, so it is optional
      pin: { ask: 'optional', digits: { min: 4, max: 10 }, dtmfTemplate: '{pin}#', delaySeconds: 4 }
    }
  ],

  // Favourites (0 to 6): a button on the panel for a meeting that is dialled often. Each one:
  //   id:       a short unique name (1 to 20 characters: letters, digits, _ and -; not case sensitive), the only thing that is logged about it
  //   name:     the text of the button, 1 to 40 characters; a text or { en: '...', de: '...' }
  //   Neither the id nor the name may contain the number or any run of 4 or more digits. No other key is allowed
  //   provider: the id of a provider above
  //   number:   the meeting number as digits in a text, valid for numberDigits of that provider
  // A favourite never holds a PIN: it is asked on the touch panel as for a typed number. The number is readable by everyone who can open the macro
  // Example: { id: 'lecture', name: { en: 'Lecture room', de: 'Hörsaal' }, provider: 'dfnconf', number: '97912345' }
  favourites: [],

  // Where the button is shown: 'HomeScreen', 'HomeScreenAndCallControls', 'CallControls' or 'ControlPanel'
  location: 'HomeScreen',

  // Icon of the button. The name must be an icon that RoomOS has built in (for example 'Briefing', 'Handset', 'Webex')
  icon: 'Briefing',

  // Deletes the call-history entry of a SIP_Join call after it ended (also after a dial that failed), when its number has the host of the provider.
  // 'auto': for providers with {pin} in the dialTemplate (the PIN is part of the entry) and for every call of a favourite (its number is sensitive);
  // true: for every SIP_Join call; false: never, also not for favourites
  clearCallHistory: 'auto',

  // 'auto' follows the device UI language (German -> 'de', anything else -> 'en'); 'en' or 'de' forces one
  language: 'auto',

  // Overrides of single texts (the keys are in texts.js), e.g.
  // texts: { en: { panelName: 'Conference' }, de: { panelName: 'Konferenz' } }
  texts: { en: {}, de: {} }
};
//[SIP_Join Configuration End]************************/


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

function isMissing(e, pattern = /no match|not found|unknown/i) {
  return pattern.test(String(e && e.message !== undefined ? e.message : e));
}

const isNoEntry = (e) => isMissing(e, /no match/i);

function liveCalls(answer) {
  const list = Array.isArray(answer) ? answer : (isPlainObject(answer) ? [answer] : []);
  return list.filter((call) => call && call.id !== undefined && call.ghost !== 'True');
}


const DEFAULT_TIMEOUTS = { command: 15000, connect: 120000, grace: 5000 };
const GRACE_STEP_MS = 1000;
const FIRST_READ_MS = 3000;
const TIMEOUT_REGEX = /timed out after/;

const text = (value) => (value === undefined || value === null ? '' : String(value));
const commandId = (id) => (/^\d+$/.test(id) ? Number(id) : id);

function redactError(e, secrets = []) {
  let message = e && e.message !== undefined ? String(e.message) : String(e);
  const parts = secrets.map(text).filter((secret) => secret !== '').sort((a, b) => b.length - a.length);
  for (const secret of parts) {
    message = message.split(secret).join('•••');
  }
  return { code: e && e.code !== undefined ? e.code : undefined, message: message.replace(/\S+@\S+/g, '<uri>').replace(/\d+/g, '•••') };
}

function failureFields(reason, cause) {
  const fields = { 'Reason': reason };
  if (cause && cause.CauseType !== undefined) {
    fields['Cause_Type'] = text(cause.CauseType);
  }
  if (cause && cause.CauseValue !== undefined) {
    fields['Cause_Value'] = text(cause.CauseValue);
  }
  return fields;
}

const userPart = (number) => text(number).split('@')[0].toLowerCase();

function normalizeCalls(answer) {
  return liveCalls(answer)
    .map((call) => ({ id: text(call.id), status: text(call.Status), remoteNumber: text(call.RemoteNumber), callType: text(call.CallType) }));
}

function createJoin({ log = createLogger('join'), timeouts } = {}) {
  const limits = { ...DEFAULT_TIMEOUTS, ...timeouts };
  const calls = new Map();     // call id -> { id, remoteNumber, callType, connected, watchers: Set }
  const dials = new Map();     // call id -> the record of the dial that started the call
  const watchers = [];         // { match, onConnected, onDisconnected }
  const gone = new Set();      // ids that a CallDisconnect event ended; a stale read that still lists them is ignored
  const afters = new Set();    // { id, delayMs, sequence, options, resolve, timer, started }
  let busy;                    // the record of the dial that is not connected, failed or timed out yet
  let listening = false;
  let refreshing = Promise.resolve();
  let refreshQueued = false;
  let dtmfQueue = Promise.resolve();

  const run = (fn, what, ...args) => {
    try {
      const result = fn(...args);
      if (result && typeof result.catch === 'function') {
        result.catch((e) => log.error({ 'Error': redactError(e, []), 'Message': `${what} failed`, 'Associated_Function': 'createJoin()' }));
      }
    } catch (e) {
      log.error({ 'Error': redactError(e, []), 'Message': `${what} failed`, 'Associated_Function': 'createJoin()' });
    }
  };

  const snapshot = (entry) => ({ callId: entry.id, remoteNumber: entry.remoteNumber, callType: entry.callType });

  function matches(watcher, entry) {
    try {
      return Boolean(watcher.match(entry.remoteNumber, entry.id));
    } catch (e) {
      log.error({ 'Error': redactError(e, [entry.remoteNumber]), 'Message': 'The match function of a call watcher failed', 'Associated_Function': 'createJoin()' });
      return false;
    }
  }

  function deliver(entry) {
    if (!entry.connected) {
      return;
    }
    for (const watcher of watchers) {
      if (!entry.watchers.has(watcher) && matches(watcher, entry)) {
        entry.watchers.add(watcher);
        run(watcher.onConnected, 'A call watcher (connected)', snapshot(entry));
      }
    }
  }

  function linkConnected(record, id) {
    record.connected = true;
    clearTimeout(record.timer);
    if (busy === record) {
      busy = undefined;
    }
    if (record.certain === false) {
      run(record.onConnected, 'onConnected', id, { certain: false });
    } else {
      run(record.onConnected, 'onConnected', id);
    }
  }

  function connected(entry) {
    entry.connected = true;
    const record = dials.get(entry.id);
    if (record && !record.abandoned && !record.connected) {
      linkConnected(record, entry.id);
    }
    deliver(entry);
    for (const job of afters) {
      if (job.id === entry.id && !job.started) {
        start(job);
      }
    }
  }

  function finish(id, cause) {
    const entry = calls.get(id);
    const record = dials.get(id);
    calls.delete(id);
    dials.delete(id);
    for (const job of [...afters]) {
      if (job.id === id) {
        clearTimeout(job.timer);
        afters.delete(job);
        job.resolve(false);
      }
    }
    if (!entry && !record && busy && busy.callId === undefined) {
      busy.early = busy.early || new Map();
      busy.early.set(id, cause);
    }
    if (entry && entry.connected) {
      for (const watcher of entry.watchers) {
        if (watchers.includes(watcher)) {
          run(watcher.onDisconnected, 'A call watcher (disconnected)', snapshot(entry));
        }
      }
    }
    if (record) {
      clearTimeout(record.timer);
      if (busy === record) {
        busy = undefined;
      }
      if (!record.abandoned) {
        if (record.connected) {
          run(record.onDisconnected, 'onDisconnected', id, cause);
        } else {
          run(record.onFailed, 'onFailed', 'disconnected', cause);
        }
      }
      record.abandoned = true;
    }
  }

  function adoptable(list) {
    if (!busy || !busy.dialled || busy.callId !== undefined) {
      return undefined;
    }
    const fresh = list.filter((call) => !calls.has(call.id) && !busy.known.has(call.id) && !gone.has(call.id));
    const named = fresh.find((call) => busy.user !== '' && call.remoteNumber.toLowerCase().includes(busy.user));
    if (named) {
      return { id: named.id, certain: true };
    }
    const blank = fresh.find((call) => call.remoteNumber === '');
    if (blank) {
      return { id: blank.id, certain: fresh.length === 1 };
    }
    return fresh.length === 1 ? { id: fresh[0].id, certain: false } : undefined;
  }

  function apply(list) {
    const adopt = adoptable(list);
    const seen = new Set(list.map((call) => call.id));
    for (const id of [...gone]) {
      if (!seen.has(id)) {
        gone.delete(id);
      }
    }
    for (const call of list) {
      if (gone.has(call.id)) {
        continue;
      }
      let entry = calls.get(call.id);
      if (!entry) {
        if (busy && busy.callId === undefined && adopt && call.id === adopt.id) {
          busy.callId = call.id;
          busy.certain = adopt.certain;
          dials.set(call.id, busy);
        }
        entry = { id: call.id, remoteNumber: '', callType: '', connected: false, watchers: new Set() };
        calls.set(call.id, entry);
      }
      entry.remoteNumber = call.remoteNumber || entry.remoteNumber;
      entry.callType = call.callType || entry.callType;
      if (call.status === 'Connected' && !entry.connected) {
        connected(entry);
      } else {
        deliver(entry);
      }
    }
    for (const id of [...calls.keys()]) {
      if (!seen.has(id)) {
        finish(id, undefined);
      }
    }
  }

  async function readCalls() {
    try {
      return normalizeCalls(await withTimeout(xapi.Status.Call.get(), limits.command, 'Status Call'));
    } catch (e) {
      if (isNoEntry(e)) {
        return [];
      }
      log.debug({ 'Error': redactError(e, []), 'Message': 'Status Call cannot be read, the calls stay as they are', 'Associated_Function': 'refresh()' });
      return undefined;
    }
  }

  function refresh() {
    if (refreshQueued) {
      return refreshing;
    }
    refreshQueued = true;
    refreshing = refreshing.then(async () => {
      refreshQueued = false;
      const list = await readCalls();
      if (list) {
        apply(list);
      }
    }).catch((e) => {
      log.error({ 'Error': redactError(e, []), 'Message': 'Following the calls failed', 'Associated_Function': 'refresh()' });
    });
    return refreshing;
  }

  function startListening() {
    if (listening) {
      return;
    }
    listening = true;
    try {
      xapi.Status.Call.on(() => { refresh(); });
    } catch (e) {
      log.warn({ 'Error': redactError(e, []), 'Message': 'Cannot watch Status Call', 'Associated_Function': 'startListening()' });
    }
    try {
      xapi.Event.CallDisconnect.on((event) => {
        const id = text(event && event.CallId);
        if (id !== '') {
          finish(id, event);
          gone.add(id);
        }
        refresh();
      });
    } catch (e) {
      log.warn({ 'Error': redactError(e, []), 'Message': 'Cannot watch the event CallDisconnect', 'Associated_Function': 'startListening()' });
    }
  }

  async function adoptLate(record) {
    for (let waited = 0; ; waited += GRACE_STEP_MS) {
      await refresh();
      if (record.callId !== undefined) {
        return true;
      }
      if (waited >= limits.grace) {
        return false;
      }
      await sleep(GRACE_STEP_MS);
    }
  }

  async function dial({ number, callType, onConnected, onFailed, onDisconnected }) {
    if (busy) {
      throw Object.assign(new Error('Another call is being dialled, wait until it is connected'), { code: 'DIAL_BUSY' });
    }
    const record = {
      callId: undefined, certain: undefined, user: userPart(number), connected: false, abandoned: false, timer: undefined, dialled: false, known: undefined, early: undefined,
      onConnected: onConnected || (() => { }), onFailed: onFailed || (() => { }), onDisconnected: onDisconnected || (() => { })
    };
    busy = record;
    if (!listening) {
      startListening();
      await withTimeout(refresh(), FIRST_READ_MS, 'Status Call').catch(() => { });
    }
    record.known = new Set(calls.keys());
    record.dialled = true;
    let answer;
    let named = true;
    try {
      const args = callType ? { Number: number, CallType: callType } : { Number: number };
      answer = await withTimeout(xapi.Command.Dial(args), limits.command, 'Dial');
    } catch (e) {
      const timedOut = TIMEOUT_REGEX.test(String(e && e.message));
      if (timedOut && await adoptLate(record)) {
        answer = { CallId: record.callId };
        named = false;
      } else {
        busy = undefined;
        record.abandoned = true;
        log.warn({ 'Error': redactError(e, [number, text(number).split('@')[0]]), 'Message': timedOut ? 'The dial timed out and no call appeared' : 'The dial was refused by the device', 'Associated_Function': 'dial()' });
        run(record.onFailed, 'onFailed', 'refused', e);
        return { ok: false, callId: undefined };
      }
    }
    const callId = answer && answer.CallId !== undefined ? text(answer.CallId) : undefined;
    if (record.abandoned) {
      return { ok: true, callId, ended: true };
    }
    if (callId !== undefined) {
      if (record.callId !== undefined && record.callId !== callId) {
        dials.delete(record.callId);
        if (record.connected) {
          record.connected = false;
          busy = busy || record;
        }
      }
      dials.set(callId, record);
      if (named) {
        record.certain = true;
      }
    }
    record.callId = callId;
    record.timer = setTimeout(() => {
      if (busy === record) {
        busy = undefined;
      }
      if (!record.connected && !record.abandoned) {
        record.abandoned = true;
        if (record.callId !== undefined && record.certain !== false) {
          withTimeout(xapi.Command.Call.Disconnect({ CallId: commandId(record.callId) }), limits.command, 'Call Disconnect').catch((e) => log.warn({
            'Error': redactError(e, []), 'Message': 'The call that did not connect in time cannot be hung up', 'Associated_Function': 'dial()'
          }));
        }
        run(record.onFailed, 'onFailed', 'timeout');
      }
    }, limits.connect);
    const entry = callId !== undefined ? calls.get(callId) : undefined;
    if (entry && entry.connected && !record.connected) {
      linkConnected(record, callId);
    }
    if (callId !== undefined && record.early && record.early.has(callId)) {
      finish(callId, record.early.get(callId));
      return { ok: true, callId, ended: true };
    } else {
      await refresh();
    }
    return { ok: true, callId };
  }

  async function sendNow(callId, sequence, { feedback, before, after } = {}) {
    let context;
    try {
      if (before) {
        context = await before();
      }
    } catch (e) {
      log.warn({ 'Error': redactError(e, [sequence]), 'Message': 'Preparing the DTMF failed', 'Associated_Function': 'sendDtmf()' });
    }
    try {
      const args = { CallId: commandId(text(callId)), DTMFString: sequence };
      if (feedback === 'Silent') {
        args.Feedback = 'Silent';
      }
      try {
        await withTimeout(xapi.Command.Call.DTMFSend(args), limits.command, 'Call DTMFSend');
      } catch (e) {
        if (feedback !== 'Silent' || TIMEOUT_REGEX.test(String(e && e.message))) {
          throw e;
        }
        log.debug({ 'Error': redactError(e, [sequence]), 'Message': 'Call DTMFSend with Feedback Silent was refused, it is sent again without Feedback', 'Associated_Function': 'sendDtmf()' });
        delete args.Feedback;
        await withTimeout(xapi.Command.Call.DTMFSend(args), limits.command, 'Call DTMFSend');
      }
      return true;
    } catch (e) {
      log.warn({ 'Error': redactError(e, [sequence]), 'Message': 'Call DTMFSend failed', 'Associated_Function': 'sendDtmf()' });
      return false;
    } finally {
      if (after) {
        try {
          await after(context);
        } catch (e) {
          log.warn({ 'Error': redactError(e, [sequence]), 'Message': 'Cleaning up after the DTMF failed', 'Associated_Function': 'sendDtmf()' });
        }
      }
    }
  }

  function sendDtmf(callId, sequence, options = {}) {
    const result = dtmfQueue.then(() => sendNow(callId, sequence, options));
    dtmfQueue = result.catch(() => { });
    return result;
  }

  function start(job) {
    job.started = true;
    job.timer = setTimeout(async () => {
      afters.delete(job);
      if (!calls.has(job.id)) {
        job.resolve(false);
        return;
      }
      job.resolve(await sendDtmf(job.id, job.sequence, job.options));
    }, job.delayMs);
  }

  function afterConnect(callId, sequence, delayMs, options = {}) {
    startListening();
    return new Promise((resolve) => {
      const job = { id: text(callId), sequence, delayMs, options, resolve, timer: undefined, started: false };
      afters.add(job);
      const entry = calls.get(job.id);
      if (entry && entry.connected) {
        start(job);
      } else {
        refresh().then(() => {
          if (afters.has(job) && !job.started && !calls.has(job.id) && !dials.has(job.id)) {
            afters.delete(job);
            resolve(false);
          }
        });
      }
    });
  }

  function watchCalls({ match, onConnected, onDisconnected }) {
    const watcher = { match, onConnected: onConnected || (() => { }), onDisconnected: onDisconnected || (() => { }) };
    watchers.push(watcher);
    startListening();
    refresh().then(() => {
      for (const entry of calls.values()) {
        deliver(entry);
      }
    }).catch((e) => {
      log.error({ 'Error': redactError(e, []), 'Message': 'Delivering the calls to a watcher failed', 'Associated_Function': 'watchCalls()' });
    });
    return () => {
      const at = watchers.indexOf(watcher);
      if (at >= 0) {
        watchers.splice(at, 1);
      }
    };
  }

  const callIds = () => [...calls.keys()];

  return { dial, sendDtmf, afterConnect, watchCalls, refresh, callIds };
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

const texts = {
  en: {
    panelName: 'Other meeting (SIP)',
    rowFavourites: 'Favourites',
    rowOther: 'Other meeting',
    otherNumber: 'Enter a number',
    providerTitle: 'Join a meeting',
    providerText: 'Which service?',
    optionCancel: 'Cancel',
    numberTitle: '{provider}: meeting number',
    numberText: 'Enter the meeting number ({min}-{max} digits).',
    numberError: 'The meeting number is not valid. Enter {min}-{max} digits, nothing else.',
    numberPlaceholder: 'Meeting number',
    pinTitle: '{provider}: PIN',
    pinTextOptional: 'Enter the PIN ({min}-{max} digits) or leave it empty.',
    pinTextRequired: 'Enter the PIN ({min}-{max} digits).',
    pinError: 'The PIN is not valid. Enter {min}-{max} digits, nothing else.',
    pinPlaceholder: 'PIN',
    next: 'Next',
    connect: 'Connect',
    alertTitle: 'Other meeting (SIP)',
    connecting: 'Connecting …',
    dialFailed: 'The call could not be set up. Check the meeting number and try again.',
    dialBusy: 'A call is already being set up, please wait.',
    pinFailed: 'The PIN could not be sent, enter it with the keypad.'
  },
  de: {
    panelName: 'Anderes Meeting (SIP)',
    rowFavourites: 'Favoriten',
    rowOther: 'Anderes Meeting',
    otherNumber: 'Nummer eingeben',
    providerTitle: 'Meeting beitreten',
    providerText: 'Welcher Dienst?',
    optionCancel: 'Abbrechen',
    numberTitle: '{provider}: Meeting-Nummer',
    numberText: 'Geben Sie die Meeting-Nummer ein ({min}-{max} Ziffern).',
    numberError: 'Die Meeting-Nummer ist nicht gültig. Geben Sie {min}-{max} Ziffern ein, sonst nichts.',
    numberPlaceholder: 'Meeting-Nummer',
    pinTitle: '{provider}: PIN',
    pinTextOptional: 'Geben Sie die PIN ein ({min}-{max} Ziffern) oder lassen Sie das Feld leer.',
    pinTextRequired: 'Geben Sie die PIN ein ({min}-{max} Ziffern).',
    pinError: 'Die PIN ist nicht gültig. Geben Sie {min}-{max} Ziffern ein, sonst nichts.',
    pinPlaceholder: 'PIN',
    next: 'Weiter',
    connect: 'Verbinden',
    alertTitle: 'Anderes Meeting (SIP)',
    connecting: 'Verbindung wird aufgebaut …',
    dialFailed: 'Der Anruf kam nicht zustande. Prüfen Sie die Meeting-Nummer und versuchen Sie es erneut.',
    dialBusy: 'Es wird bereits ein Anruf aufgebaut, bitte warten Sie.',
    pinFailed: 'Die PIN konnte nicht gesendet werden, geben Sie sie über die Tastatur ein.'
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


const macroName = detectMacroName('SIP_Join');

const STORAGE_MACRO = 'SIP_Join_Storage';
const STORAGE_TEMPLATE = `var memory = {
	"./_$Info": "Storage of the SIP_Join macro, do not edit"
}`;

const PREFIX = 'prjSIP_';
const PANEL_ID = 'prjSIP_join';
const PAGE_ID = 'prjSIP_page';
const FAVOURITE_PREFIX = 'prjSIP_fav_';
const OTHER_WIDGET = 'prjSIP_other';
const FB = {
  provider: 'prjSIP_fb_provider',
  number: 'prjSIP_fb_number',
  pin: 'prjSIP_fb_pin'
};

const LOCATIONS = ['HomeScreen', 'HomeScreenAndCallControls', 'CallControls', 'ControlPanel'];
const COMMAND_TIMEOUT_MS$2 = 15000;
const FLOW_TIMEOUT_MS = 300000;
const ALERT_SECONDS = 10;
const CONNECTING_SECONDS = 5;

const MAX_PROVIDERS = 4;
const MAX_FAVOURITES = 6;
const MAX_NAME_LENGTH = 40;
const MAX_DIGITS = 20;
const MAX_DELAY_SECONDS = 60;
const MAX_TEMPLATE_LENGTH = 100;
const MAX_DTMF_LENGTH = 64;
const PIN_ASK = ['never', 'optional', 'required'];
const CLEAR_HISTORY = ['auto', true, false];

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

const HOSTNAME_REGEX = /^(?=.{1,253}$)[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*$/;

const isHostname = (value) => typeof value === 'string' && HOSTNAME_REGEX.test(value);

function hostOf(address) {
  const text = String(address === undefined || address === null ? '' : address);
  const afterAt = text.slice(text.lastIndexOf('@') + 1).replace(/^[A-Za-z]+:(?=\/\/)/, '');
  return afterAt.split(/[;:?\s>]/)[0].toLowerCase().replace(/\.$/, '');
}


const LITERAL_REGEX = /^[A-Za-z0-9.@_+*#-]*$/;
const DTMF_LITERAL_REGEX = /^[0-9*#]*$/;
const PLACEHOLDER_SPLIT = /\{number\}|\{pin\}/;
const DIAL_REGEX = /^([A-Za-z0-9._+*#-]+)@([A-Za-z0-9.-]+)$/;
const DTMF_REGEX = /^[0-9*#]+$/;

const count = (text, needle) => text.split(needle).length - 1;

const digitsOk = (value, range) => typeof value === 'string' && /^[0-9]+$/.test(value) && value.length >= range.min && value.length <= range.max;

const fill = (template, values) => template.replace(/\{(number|pin)\}/g, (match, name) => values[name]);

function isDialString(value) {
  const match = typeof value === 'string' ? DIAL_REGEX.exec(value) : null;
  return match !== null && isHostname(match[2]);
}

function dialTemplateProblem(template) {
  if (typeof template !== 'string' || template.length === 0 || template.length > MAX_TEMPLATE_LENGTH) {
    return `dialTemplate must be a text of 1 to ${MAX_TEMPLATE_LENGTH} characters`;
  }
  if (count(template, '{number}') !== 1) {
    return 'dialTemplate must contain {number} exactly once';
  }
  if (count(template, '{pin}') > 1) {
    return 'dialTemplate may contain {pin} only once';
  }
  if (!template.split(PLACEHOLDER_SPLIT).every((part) => LITERAL_REGEX.test(part))) {
    return 'dialTemplate may only hold {number}, {pin} and the characters A-Z a-z 0-9 . @ _ + * # -';
  }
  const at = template.indexOf('@');
  if (at <= 0 || template.indexOf('@', at + 1) >= 0) {
    return 'dialTemplate must have exactly one @ with a user part in front of it';
  }
  if (Math.max(template.indexOf('{number}'), template.indexOf('{pin}')) > at) {
    return 'the placeholders of dialTemplate must be in front of the @';
  }
  if (!isHostname(template.slice(at + 1))) {
    return 'the part of dialTemplate after the @ must be a valid host name';
  }
  return undefined;
}

const dialTemplateUsesPin = (template) => template.includes('{pin}');

function dtmfTemplateProblem(template) {
  if (typeof template !== 'string') {
    return 'dtmfTemplate must be a text';
  }
  if (template === '') {
    return undefined;
  }
  if (count(template, '{pin}') < 1) {
    return 'dtmfTemplate must contain {pin}';
  }
  if (!template.split('{pin}').every((part) => DTMF_LITERAL_REGEX.test(part))) {
    return 'dtmfTemplate may only hold {pin} and the characters 0-9 * #';
  }
  return undefined;
}

function buildDialString(provider, number, pin) {
  if (!digitsOk(number, provider.numberDigits)) {
    return undefined;
  }
  if (dialTemplateUsesPin(provider.dialTemplate) && !digitsOk(pin, provider.pin.digits)) {
    return undefined;
  }
  const result = fill(provider.dialTemplate, { number, pin });
  const host = provider.dialTemplate.slice(provider.dialTemplate.indexOf('@') + 1);
  return isDialString(result) && result.endsWith(`@${host}`) ? result : undefined;
}

function buildDtmf(provider, pin) {
  if (!digitsOk(pin, provider.pin.digits) || provider.pin.dtmfTemplate === '') {
    return undefined;
  }
  const result = provider.pin.dtmfTemplate.replace(/\{pin\}/g, () => pin);
  return DTMF_REGEX.test(result) && result.length <= MAX_DTMF_LENGTH ? result : undefined;
}


const KEYS = ['providers', 'favourites', 'location', 'icon', 'clearCallHistory', 'language', 'texts'];
const rangeOk = (range) => isPlainObject(range) && isWhole(range.min, 1, MAX_DIGITS) && isWhole(range.max, 1, MAX_DIGITS) && range.min <= range.max;

function toProvider(entry) {
  if (!isPlainObject(entry)) {
    return { problem: 'it must be an object' };
  }
  if (typeof entry.id !== 'string' || !/^[A-Za-z0-9_-]{1,32}$/.test(entry.id)) {
    return { problem: 'id must be a text of 1 to 32 characters: letters, digits, _ and -' };
  }
  if (typeof entry.name !== 'string' || entry.name.trim() === '' || entry.name.length > MAX_NAME_LENGTH) {
    return { problem: `name must be a text of 1 to ${MAX_NAME_LENGTH} characters` };
  }
  if (typeof entry.verified !== 'boolean') {
    return { problem: 'verified must be true or false' };
  }
  const templateProblem = dialTemplateProblem(entry.dialTemplate);
  if (templateProblem) {
    return { problem: templateProblem };
  }
  if (!rangeOk(entry.numberDigits)) {
    return { problem: `numberDigits must be { min, max } of whole numbers from 1 to ${MAX_DIGITS} with min not above max` };
  }
  const source = entry.pin === undefined ? { ask: 'never' } : entry.pin;
  if (!isPlainObject(source) || !PIN_ASK.includes(source.ask)) {
    return { problem: "pin.ask must be 'never', 'optional' or 'required'" };
  }
  const usesPin = dialTemplateUsesPin(entry.dialTemplate);
  let pin = { ask: 'never', digits: { min: 1, max: 1 }, dtmfTemplate: '', delaySeconds: 0 };
  if (source.ask !== 'never') {
    if (!rangeOk(source.digits)) {
      return { problem: `pin.digits must be { min, max } of whole numbers from 1 to ${MAX_DIGITS} with min not above max` };
    }
    const dtmfProblem = dtmfTemplateProblem(source.dtmfTemplate);
    if (dtmfProblem) {
      return { problem: `pin.${dtmfProblem}` };
    }
    if (!isWhole(source.delaySeconds, 0, MAX_DELAY_SECONDS)) {
      return { problem: `pin.delaySeconds must be a whole number from 0 to ${MAX_DELAY_SECONDS}` };
    }
    if (source.dtmfTemplate === '' && !usesPin) {
      return { problem: 'the PIN would be asked for but used nowhere: set pin.dtmfTemplate or put {pin} into dialTemplate' };
    }
    pin = {
      ask: source.ask,
      digits: { min: source.digits.min, max: source.digits.max },
      dtmfTemplate: source.dtmfTemplate,
      delaySeconds: source.delaySeconds
    };
  }
  if (usesPin && pin.ask !== 'required') {
    return { problem: "dialTemplate has {pin}, so pin.ask must be 'required'" };
  }
  const provider = {
    id: entry.id,
    name: entry.name.trim(),
    verified: entry.verified,
    dialTemplate: entry.dialTemplate,
    numberDigits: { min: entry.numberDigits.min, max: entry.numberDigits.max },
    pin
  };
  const longest = { number: '1'.repeat(provider.numberDigits.max), pin: '1'.repeat(pin.digits.max) };
  if (buildDialString(provider, longest.number, longest.pin) === undefined) {
    return { problem: 'dialTemplate does not give a valid user@host address' };
  }
  if (pin.ask !== 'never' && pin.dtmfTemplate !== '' && buildDtmf(provider, longest.pin) === undefined) {
    return { problem: `pin.dtmfTemplate gives more than ${MAX_DTMF_LENGTH} characters` };
  }
  return { provider };
}

const FAVOURITE_KEYS = ['id', 'name', 'provider', 'number'];
const nameOk = (value) => typeof value === 'string' && value.trim() !== '' && value.length <= MAX_NAME_LENGTH;

function toFavourite(entry, providers) {
  if (!isPlainObject(entry)) {
    return { problem: 'it must be an object' };
  }
  const extra = Object.keys(entry).find((key) => !FAVOURITE_KEYS.includes(key));
  if (extra !== undefined) {
    return { problem: /pin|passcode|password|dtmf/i.test(extra)
      ? 'a favourite must not hold a PIN: PINs are entered only on the touch panel'
      : `"${extra.replace(/\d{4,}/g, '•••').slice(0, 30)}" is not an option of a favourite (id, name, provider, number)` };
  }
  if (typeof entry.id !== 'string' || !/^[A-Za-z0-9_-]{1,20}$/.test(entry.id)) {
    return { problem: 'id must be a text of 1 to 20 characters: letters, digits, _ and -' };
  }
  const named = isPlainObject(entry.name) ? entry.name : { en: entry.name, de: entry.name };
  if (!nameOk(named.en) || !nameOk(named.de)) {
    return { problem: `name must be a text or { en, de } of texts of 1 to ${MAX_NAME_LENGTH} characters` };
  }
  const shown = [entry.id, named.en, named.de];
  if (shown.some((text) => /\d{4,}/.test(text) || (typeof entry.number === 'string' && entry.number !== '' && text.includes(entry.number)))) {
    return { problem: 'id and name must not contain the number or a run of 4 or more digits' };
  }
  const provider = typeof entry.provider === 'string' ? providers.find((other) => other.id === entry.provider) : undefined;
  if (provider === undefined) {
    return { problem: 'provider must be the id of a valid provider' };
  }
  if (!digitsOk(entry.number, provider.numberDigits)) {
    return { problem: `number must be a text of ${provider.numberDigits.min} to ${provider.numberDigits.max} digits (numberDigits of the provider)` };
  }
  return { favourite: { id: entry.id, name: { en: named.en.trim(), de: named.de.trim() }, provider: provider.id, number: entry.number } };
}

function checkConfig(log) {
  const warn = configWarn(log);

  warnUnknownKeys(config, KEYS, warn, 'SIP_Join');
  const valid = [];
  if (Array.isArray(config.providers)) {
    config.providers.forEach((entry, index) => {
      const { provider, problem } = toProvider(entry);
      if (problem) {
        warn(`providers[${index}] is skipped: ${problem}`);
      } else if (valid.some((other) => other.id === provider.id)) {
        warn(`providers[${index}] is skipped: the id "${provider.id}" is used already`);
      } else {
        valid.push(provider);
      }
    });
  } else {
    warn('providers must be a list');
  }
  if (valid.length > MAX_PROVIDERS) {
    warn(`At most ${MAX_PROVIDERS} providers are used, the others are left out`);
  }
  config.providers = valid.slice(0, MAX_PROVIDERS);
  if (config.providers.length === 0) {
    warn('No valid provider is configured, the SIP_Join button is not shown');
  }
  const favourites = [];
  if (Array.isArray(config.favourites)) {
    config.favourites.forEach((entry, index) => {
      const { favourite, problem } = toFavourite(entry, config.providers);
      if (problem) {
        warn(`favourites[${index}] is skipped: ${problem}`);
      } else if (favourites.some((other) => other.id.toLowerCase() === favourite.id.toLowerCase())) {
        warn(`favourites[${index}] is skipped: the id "${favourite.id}" is used already`);
      } else {
        favourites.push(favourite);
      }
    });
  } else {
    warn('favourites must be a list, none is used');
  }
  if (favourites.length > MAX_FAVOURITES) {
    warn(`At most ${MAX_FAVOURITES} favourites are used, the others are left out`);
  }
  config.favourites = favourites.slice(0, MAX_FAVOURITES);
  for (const provider of config.providers.filter((entry) => dialTemplateUsesPin(entry.dialTemplate))) {
    warn(`Provider "${provider.id}" has {pin} in its dialTemplate: the PIN is part of the dialled address and shows in the call UI and in Recents. Prefer pin.dtmfTemplate (see clearCallHistory)`);
  }
  for (const provider of config.providers.filter((entry) => !entry.verified)) {
    log.info({ 'Message': `Provider "${provider.id}" (unverified): confirm the dial format with the provider before use`, 'Associated_Function': 'checkConfig()' });
  }

  checkOneOf(config, 'location', LOCATIONS, 'HomeScreen', warn);
  checkIcon(config, 'Briefing', warn);
  checkOneOf(config, 'clearCallHistory', CLEAR_HISTORY, 'auto', warn);
  checkLanguageAndTexts(config, warn);
}


const DELAYS_MS = [500, 1500, 3000];
const COMMAND_TIMEOUT_MS$1 = 15000;
const LOOK_BACK = 20;
const HISTORY_READ_TIMEOUT_MS = 3000;

async function newestEntries(what, timeoutMs, limit) {
  const answer = await attempt(what, 'Reading the call history', () => withTimeout(
    xapi.Command.CallHistory.Get({ Limit: limit }), timeoutMs, 'CallHistory Get'));
  return answer ? [].concat(answer.Entry || []) : undefined;
}

const userOf = (address) => String(address || '').trim().replace(/^sips?:/i, '').split(/[@;]/)[0];

async function historyIds(timeoutMs = COMMAND_TIMEOUT_MS$1) {
  try {
    const list = await newestEntries('historyIds()', timeoutMs, LOOK_BACK);
    return list && list.filter((entry) => entry && entry.CallHistoryId !== undefined).map((entry) => String(entry.CallHistoryId));
  } catch {
    return undefined;
  }
}

async function clearLatest({ match, before, log = createLogger('callHistory') }) {
  try {
    if (before === undefined) {
      log.info({ 'Message': 'The call history was not readable before the call, the newest entry is removed when it matches the call', 'Associated_Function': 'clearLatest()' });
    }
    for (const delay of DELAYS_MS) {
      await sleep(delay);
      const list = await newestEntries('clearLatest()', COMMAND_TIMEOUT_MS$1, before === undefined ? 1 : LOOK_BACK) || [];
      const newer = [];
      for (const item of list) {
        if (!item || item.CallHistoryId === undefined || (before && before.includes(String(item.CallHistoryId)))) {
          break;
        }
        newer.push(item);
      }
      if (newer.length === 0) {
        continue;
      }
      const entry = newer.find(match);
      if (!entry) {
        continue;
      }
      const removed = await attempt('clearLatest()', 'Removing the call history entry', () => withTimeout(
        xapi.Command.CallHistory.DeleteEntry({ CallHistoryId: entry.CallHistoryId, DeleteConsecutiveDuplicates: 'True' }),
        COMMAND_TIMEOUT_MS$1, 'CallHistory DeleteEntry').then(() => true));
      return Boolean(removed);
    }
  } catch (e) {
    log.error({ 'Error': e, 'Message': 'Clearing the call history failed', 'Associated_Function': 'clearLatest()' });
  }
  return false;
}


const COMMAND_TIMEOUT_MS = 15000;
const CLEAR_ECHO_MS = 500;

function createStepFlow({ ids, what, timeoutMs, onStop, log }) {
  const names = Object.keys(ids);
  const flow = { step: 'idle' };
  let flowNumber = 0;
  let generation = 0;
  let timer;
  const touched = new Map();
  const idOf = (which) => `${ids[which]}_${flowNumber}`;
  const stepOf = (feedbackId) => names.find((which) => idOf(which) === feedbackId);
  const mark = (id) => touched.set(id, Date.now());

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
    const now = Date.now();
    for (const [id, at] of [...touched]) {
      if (now - at >= CLEAR_ECHO_MS) {
        touched.delete(id);
      }
    }
  }

  function enter(which) {
    flow.step = which;
    clearTimeout(timer);
    const mine = ++generation;
    timer = setTimeout(async () => {
      timer = undefined;
      log.info(`The ${what} was dropped: no input for a while`);
      await takeDown();
      if (generation === mine) {
        stop();
      }
    }, timeoutMs());
  }

  function finish(state) {
    flow.step = state;
    generation++;
    clearTimeout(timer);
    timer = undefined;
  }

  function begin() {
    stop();
    flowNumber++;
  }

  async function show(id, display) {
    mark(id);
    const shown = await attempt('show()', `Showing "${id}"`, () => withTimeout(display(), COMMAND_TIMEOUT_MS, 'Display').then(() => true));
    mark(id);
    if (!shown && id === idOf(flow.step)) {
      stop();
    }
  }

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


function createFlow({ join, i18n, log }) {
  const t = i18n.t;
  let provider;
  let number;
  let favouriteId;
  const flow = createStepFlow({
    ids: FB, what: 'join', timeoutMs: () => FLOW_TIMEOUT_MS, log,
    onStop: () => { provider = undefined; number = undefined; favouriteId = undefined; }
  });
  const { idOf, stepOf, mark, takeDown, show } = flow;

  const alert = (text, seconds = ALERT_SECONDS) => showAlert(t('alertTitle'), text, seconds, 'alert()');

  function askProvider() {
    flow.enter('provider');
    return show(idOf('provider'), () => {
      const args = { Title: t('providerTitle'), Text: t('providerText'), FeedbackId: idOf('provider'), Duration: 0 };
      config.providers.forEach((entry, i) => { args[`Option.${i + 1}`] = entry.name; });
      args[`Option.${config.providers.length + 1}`] = t('optionCancel');
      return xapi.Command.UserInterface.Message.Prompt.Display(args);
    });
  }

  function askNumber(error = false) {
    flow.enter('number');
    const vars = { provider: provider.name, ...provider.numberDigits };
    return show(idOf('number'), () => xapi.Command.UserInterface.Message.TextInput.Display({
      Title: t('numberTitle', vars),
      Text: t(error ? 'numberError' : 'numberText', vars),
      Placeholder: t('numberPlaceholder'),
      SubmitText: t(provider.pin.ask === 'never' ? 'connect' : 'next'),
      FeedbackId: idOf('number'),
      InputType: 'Numeric',
      KeyboardState: 'Open',
      Duration: 0
    }));
  }

  function askPin(error = false) {
    flow.enter('pin');
    const vars = { provider: provider.name, ...provider.pin.digits };
    return show(idOf('pin'), () => xapi.Command.UserInterface.Message.TextInput.Display({
      Title: t('pinTitle', vars),
      Text: t(error ? 'pinError' : (provider.pin.ask === 'optional' ? 'pinTextOptional' : 'pinTextRequired'), vars),
      Placeholder: t('pinPlaceholder'),
      SubmitText: t('connect'),
      FeedbackId: idOf('pin'),
      InputType: 'PIN',
      KeyboardState: 'Open',
      Duration: 0
    }));
  }

  const clearsHistory = (chosen, favourite) => config.clearCallHistory === true
    || (config.clearCallHistory === 'auto' && (favourite !== undefined || dialTemplateUsesPin(chosen.dialTemplate)));

  async function dial(chosen, meetingNumber, pin, via) {
    const dialString = buildDialString(chosen, meetingNumber, pin);
    const dtmf = pin === '' ? undefined : buildDtmf(chosen, pin);
    if (dialString === undefined || (pin !== '' && chosen.pin.dtmfTemplate !== '' && dtmf === undefined)) {
      log.warn({ 'Message': 'An entry is not valid, nothing is dialled', 'Associated_Function': 'dial()' });
      await alert(t('dialFailed'));
      return;
    }
    const what = via === undefined ? 'a typed meeting' : `favourite ${via}`;
    log.info({ 'Message': `Dialling ${chosen.id} ${what}${dtmf === undefined ? '' : ' (with a PIN)'}`, 'Associated_Function': 'dial()' });
    const historyBefore = clearsHistory(chosen, via) ? await historyIds(HISTORY_READ_TIMEOUT_MS) : undefined;
    let ended = false;
    let result;
    let historyCleared = false;
    const clearHistory = () => {
      if (historyCleared || !clearsHistory(chosen, via)) {
        return;
      }
      historyCleared = true;
      const host = hostOf(chosen.dialTemplate);
      const user = userOf(dialString);
      clearLatest({ match: (entry) => hostOf(entry.CallbackNumber) === host || (user !== '' && userOf(entry.CallbackNumber) === user), before: historyBefore, log });
    };
    try {
      result = await join.dial({
        number: dialString,
        onConnected: (callId, { certain } = { certain: true }) => {
          if (dtmf === undefined) {
            return;
          }
          if (!certain) {
            log.warn({ 'Message': 'The connected call is not surely the dialled one, the PIN is not sent', 'Associated_Function': 'dial()' });
            alert(t('pinFailed'));
            return;
          }
          join.afterConnect(callId, dtmf, chosen.pin.delaySeconds * 1000, { feedback: 'Silent' }).then((sent) => {
            if (!sent && !ended) {
              log.warn({ 'Message': 'The PIN could not be sent', 'Associated_Function': 'dial()' });
              return alert(t('pinFailed'));
            }
            return undefined;
          }).catch((e) => log.error({ 'Error': redactError(e, [dtmf, pin, dialString, dialString.split('@')[0]]), 'Message': 'Sending the PIN failed', 'Associated_Function': 'dial()' }));
        },
        onFailed: (reason, cause) => {
          ended = true;
          clearHistory();
          if (reason === 'refused') {
            return;
          }
          const byUser = reason === 'disconnected' && cause && cause.CauseType === 'LocalDisconnect';
          log[byUser ? 'info' : 'warn']({ ...failureFields(reason, cause), 'Message': 'The call could not be set up', 'Associated_Function': 'dial()' });
          if (byUser) {
            return;
          }
          alert(t('dialFailed'));
        },
        onDisconnected: () => {
          ended = true;
          clearHistory();
        }
      });
    } catch (e) {
      if (e && e.code === 'DIAL_BUSY') {
        log.info('A dial was ignored: another call is still being connected');
        await alert(t('dialBusy'));
        return;
      }
      log.error({ 'Error': redactError(e, [dialString, dialString.split('@')[0]]), 'Message': 'The dial failed', 'Associated_Function': 'dial()' });
      clearHistory();
      await alert(t('dialFailed'));
      return;
    }
    if (!result.ok) {
      await alert(t('dialFailed'));
      return;
    }
    if (!result.ended && !ended) {
      await alert(t('connecting'), CONNECTING_SECONDS);
    }
  }

  const isOwnAddress = (address) => config.providers.some((entry) => hostOf(entry.dialTemplate) === hostOf(address) && (clearsHistory(entry)
    || config.favourites.some((favourite) => favourite.provider === entry.id && clearsHistory(entry, favourite.id)
      && userOf(buildDialString(entry, favourite.number, '')) === userOf(address))));

  async function watchRunningCalls() {
    if (config.clearCallHistory === false) {
      return;
    }
    let found = undefined;
    const running = new Map();   // call id -> { address, before }
    join.watchCalls({
      match: (address, id) => (found === undefined || found.includes(id)) && isOwnAddress(address),
      onConnected: (call) => { running.set(call.callId, { address: call.remoteNumber, before: historyIds() }); },
      onDisconnected: async (call) => {
        const { address, before } = running.get(call.callId) || {};
        running.delete(call.callId);
        if (address !== undefined) {
          clearLatest({ match: (entry) => hostOf(entry.CallbackNumber) === hostOf(address) || userOf(entry.CallbackNumber) === userOf(address), before: await before, log });
        }
      }
    });
    await join.refresh();
    found = join.callIds();
  }

  async function submit(pin) {
    const chosen = provider;
    const meetingNumber = number;
    const via = favouriteId;
    flow.finish('dialing');
    provider = undefined;
    number = undefined;
    favouriteId = undefined;
    try {
      await dial(chosen, meetingNumber, pin, via);
    } finally {
      if (flow.step === 'dialing') {
        flow.step = 'idle';
      }
    }
  }

  async function start() {
    if (flow.step === 'dialing' || config.providers.length === 0) {
      return;
    }
    await takeDown();
    if (flow.step === 'dialing') {
      return;
    }
    flow.begin();
    if (config.providers.length === 1) {
      provider = config.providers[0];
      await askNumber();
    } else {
      await askProvider();
    }
  }

  async function startFavourite(favourite) {
    const chosen = config.providers.find((entry) => entry.id === favourite.provider);
    if (flow.step === 'dialing' || chosen === undefined) {
      return;
    }
    await takeDown();
    if (flow.step === 'dialing') {
      return;
    }
    flow.begin();
    provider = chosen;
    number = favourite.number;
    favouriteId = favourite.id;
    if (chosen.pin.ask === 'never') {
      await submit('');
    } else {
      await askPin();
    }
  }

  async function reset() {
    if (flow.step === 'idle' || flow.step === 'dialing') {
      return;
    }
    await takeDown();
    if (flow.step === 'dialing') {
      return;
    }
    flow.stop();
  }

  function onPrompt(event) {
    if (!event || event.FeedbackId !== idOf('provider')) {
      return undefined;
    }
    mark(event.FeedbackId);
    if (flow.step !== 'provider') {
      return undefined;
    }
    const chosen = config.providers[Number(event.OptionId) - 1];
    if (!chosen) {
      flow.stop();
      return undefined;
    }
    provider = chosen;
    return askNumber();
  }

  function onInput(event) {
    const which = event && stepOf(event.FeedbackId);
    if (which !== 'number' && which !== 'pin') {
      return undefined;
    }
    mark(event.FeedbackId);
    if (flow.step !== which) {
      return undefined;
    }
    const text = event.Text === undefined || event.Text === null ? '' : String(event.Text).trim();
    if (which === 'number') {
      if (!digitsOk(text, provider.numberDigits)) {
        return askNumber(true);
      }
      number = text;
      return provider.pin.ask === 'never' ? submit('') : askPin();
    }
    if (text === '' && provider.pin.ask === 'optional') {
      return submit('');
    }
    return digitsOk(text, provider.pin.digits) ? submit(text) : askPin(true);
  }

  return { start, startFavourite, watchRunningCalls, reset, onPrompt, onInput, onCleared: flow.onCleared };
}

const PANEL_ORDER = {
  SIP_JOIN: 3};


function createButton({ flow, widgets, kit, storage, i18n, log }) {
  function pages() {
    if (config.favourites.length === 0) {
      return [];
    }
    const t = i18n.t;
    const lang = i18n.lang();
    const rows = config.favourites.map((favourite, index) => kit.row({
      name: index === 0 ? t('rowFavourites') : undefined,
      widgets: [kit.button({ id: `${FAVOURITE_PREFIX}${favourite.id}`, text: favourite.name[lang], size: 4 })]
    }));
    rows.push(kit.row({ name: t('rowOther'), widgets: [kit.button({ id: OTHER_WIDGET, text: t('otherNumber'), size: 4 })] }));
    return [kit.page({ id: PAGE_ID, name: t('panelName'), rows })];
  }

  function save() {
    return installPanel({
      id: PANEL_ID,
      xml: kit.panel({ id: PANEL_ID, name: i18n.t('panelName'), location: config.location, icon: config.icon, order: PANEL_ORDER.SIP_JOIN, pages: pages() }),
      storage,
      log
    });
  }

  async function start() {
    if (config.providers.length === 0) {
      if ((await listPanelIds()).includes(PANEL_ID)) {
        await removePanel(PANEL_ID);
      }
      return;
    }
    if (config.favourites.length === 0) {
      widgets.onPanel(PANEL_ID, () => flow.start());
    } else {
      for (const favourite of config.favourites) {
        widgets.on(`${FAVOURITE_PREFIX}${favourite.id}`, (event) => (event.Type === 'clicked' ? flow.startFavourite(favourite) : undefined));
      }
      widgets.on(OTHER_WIDGET, (event) => (event.Type === 'clicked' ? flow.start() : undefined));
    }
    listen(xapi.Event, ['UserInterface', 'Message', 'Prompt', 'Response'], guarded(log, 'Handling the provider', flow.onPrompt), log);
    listen(xapi.Event, ['UserInterface', 'Message', 'TextInput', 'Response'], guarded(log, 'Handling an input', flow.onInput), log);
    listen(xapi.Event, ['UserInterface', 'Message', 'Prompt', 'Cleared'], guarded(log, 'Handling a dismissed prompt', flow.onCleared), log);
    listen(xapi.Event, ['UserInterface', 'Message', 'TextInput', 'Clear'], guarded(log, 'Handling a dismissed input', flow.onCleared), log);
    listen(xapi.Status, ['Standby', 'State'], guarded(log, 'Dropping the join at standby', (value) => {
      return value === 'Standby' || value === 'Halfwake' || value === 'EnteringStandby' ? flow.reset() : undefined;
    }), log);
    let calls = 0;
    listen(xapi.Status, ['SystemUnit', 'State', 'NumberOfActiveCalls'], guarded(log, 'Dropping the join after a call', (value) => {
      const next = Number(value) || 0;
      const ended = calls > 0 && next === 0;
      calls = next;
      return ended ? flow.reset() : undefined;
    }), log);
    i18n.onChange(() => save());
    await save();
  }

  return { start };
}


const log = createLogger(macroName);

const step = createStep(log);

async function checkTransport() {
  let transport;
  try {
    transport = await withTimeout(xapi.Config.SIP.DefaultTransport.get(), COMMAND_TIMEOUT_MS$2, 'Config SIP DefaultTransport');
  } catch (e) {
    log.debug({ 'Error': e, 'Message': 'Config SIP DefaultTransport cannot be read', 'Associated_Function': 'checkTransport()' });
    return;
  }
  if (transport === 'UDP') {
    log.warn({ 'Message': "Config SIP DefaultTransport is 'UDP': DFNconf and most bridges need 'TCP', 'TLS' or 'Auto'", 'Associated_Function': 'checkTransport()' });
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
  const i18n = createI18n({ texts, overrides: config.texts, language: config.language });
  await step('The language', () => i18n.init());
  const widgets = createWidgets({ log });
  widgets.start();
  const flow = createFlow({ join: createJoin({ log }), i18n, log });

  await step('The button', () => createButton({ flow, widgets, kit: createPanelKit(PREFIX), storage, i18n, log }).start());
  if (config.providers.length > 0) {
    await step('The calls that run already', () => flow.watchRunningCalls());
    await step('The transport check', () => checkTransport());
  }
}

init().catch((e) => log.error({ 'Error': e, 'Message': 'SIP_Join stopped working (fail-safe), nothing is dialled', 'Associated_Function': 'init()' }));
