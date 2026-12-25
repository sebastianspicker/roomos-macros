/********************************************************
Soft_Mute 1-2-0

Mutes and unmutes the microphones of a Cisco device outside calls with a button on the home screen
(Audio Microphones ToggleMute). The button shows the live state in its name and colour. Optional: keep the
microphones muted after a call, mute on wake from standby, and a privacy mode (microphones, video and
Do Not Disturb). English and German texts.

Changelog
1-2-0  The file holds no comments any more outside this header and the settings (smaller); Privacy stays on when the
       device unmutes at the end of a call, and stays off when the microphones cannot be muted; The log says how to
       repair a damaged storage macro; A device that does not answer the language read no longer stops the start; the
       storage is also created when the list of macros failed at the start; a panel is saved again when its hash could
       not be stored; New option privacy.endOnStandby; Do Not Disturb of the privacy mode starts anew after a restart;
       The buttons say "Mic is on" and "Mic is off"; the hint of Mute_Guard offers "Stay muted" first; privacy has an
       icon of its own; a fixed place among the buttons; After a restart in privacy the microphones are muted in every
       case, with three tries; endOnStandby waits for Standby and is on by
       default; The privacy button shows off as soon as the microphones are live
1-1-5  Privacy mode renews Do Not Disturb every 23 hours, so it does not run out while privacy is on;
       Mute_Guard reads the microphone connectors again after 60 s when the read failed
1-1-4  Privacy mode mutes the video and sets Do Not Disturb when their status cannot be read, and muteVideo and doNotDisturb default to true when missing;
       the flags keepMutedAfterCall, muteOnWake, muteOnCallStart and removeUpstreamPanel must be true or false;
       Mute_Guard saves its started meters once per loop and tries again after 60 s when no meter could be started on a connector found;
       the panel is saved again when its stored hash cannot be read
1-1-3  A query for a retained state (USB mode, privacy mode) that comes within a second of the last answer is answered once that second is over
       instead of being dropped, so a macro that starts after another one still learns the state;
       muteOnWake does not mute while USB mode is active (the room microphones belong to the laptop then)
1-1-2  Meters left over from an earlier run are also stopped when Mute_Guard is switched off; a privacy mode that
       could not be ended completely stays on for the failed part, so the next tap tries again;
       a configuration block that lacks a setting no longer stops the macro (the default is used)
1-1-1  Shorter German text for a failed mute
1-1-0  Mute_Guard: a hint "Your microphone is muted" (with an Unmute option) when somebody speaks while the microphones
       are muted; muteOnCallStart: mute when a call connects. Both are off by default.
1-0-0  First version

Requires RoomOS 11.28+

Based on the 'Soft Mute' sample from CiscoDevNet/roomdevices-macros-samples by Tore Bjolseth,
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
   Soft_Mute_Storage
   - Soft_Mute_Storage is created automatically when this script loads
   - It holds the privacy mode state and the hashes of the saved buttons
********************************************************/
import xapi from 'xapi';

//[Soft_Mute Configuration Start]************************/
const config = {
  // Where the mute button is shown: 'HomeScreen', or 'HomeScreenAndCallControls' to also show it during calls
  location: 'HomeScreen',

  // Button colours as '#RRGGBB'
  colors: { muted: '#d43b52', unmuted: '#148579' },

  // true mutes the microphones again after a call ended while they were muted
  // (RoomOS unmutes at the end of a call unless "Conference MicUnmuteOnDisconnect Mode" is Off)
  keepMutedAfterCall: false,

  // true mutes the microphones when the device wakes up from standby or halfwake
  muteOnWake: false,

  // Privacy mode adds a second button: it mutes the microphones, optionally mutes the video (Video Input MainVideo Mute)
  // and optionally activates Do Not Disturb. Ending it undoes only what it changed itself.
  // endOnStandby: true ends it when the device goes into standby, so the next person does not start with muted microphones;
  // false keeps it on until somebody ends it
  privacy: { enabled: false, muteVideo: true, doNotDisturb: true, endOnStandby: true },

  // true mutes the microphones when a call becomes connected (not when they are muted already, e.g. by the privacy mode)
  muteOnCallStart: false,

  // Mute_Guard: while the microphones are muted (and, with onlyInCall, a call is active) the microphone level is watched; when it stays
  // above levelThreshold for holdSeconds, a message "Your microphone is muted" is shown (with an Unmute option when offerUnmute),
  // at most once per cooldownSeconds. levelThreshold is on the 0 to 70 scale of the VuMeter: room noise is mostly below 20, speech
  // at a table microphone mostly above 30. connectors: 'auto' (the microphone connectors of the device) or a list such as [1, 2].
  // The privacy mode never gets an Unmute option. USB mode pauses the guard (USB mode owns the VuMeter then)
  muteGuard: { enabled: false, onlyInCall: true, levelThreshold: 30, holdSeconds: 2, cooldownSeconds: 30, connectors: 'auto', offerUnmute: true },

  // true removes the button 'soft-mute' of the upstream CiscoDevNet "Soft Mute" sample when the macro starts.
  // Disable (or delete) the upstream macro as well, it saves its button again when it starts
  removeUpstreamPanel: true,

  // 'auto' follows the device UI language (German -> 'de', anything else -> 'en'); 'en' or 'de' forces one
  language: 'auto',

  // Overrides of single texts (keys: muted, unmuted, privacyOn, privacyOff, alertTitle, muteFailedText, inCallOnlyText, privacyFailedText, privacyNoMicText, guardText, guardStay, guardUnmute), e.g.
  // texts: { en: { muted: 'Mic off' }, de: { muted: 'Stumm' } }
  texts: { en: {}, de: {} }
};
//[Soft_Mute Configuration End]************************/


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
const COMMAND_TIMEOUT_MS$3 = 15000;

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

const validId = (value) => typeof value === 'string' && ID_REGEX.test(value);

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
    await withTimeout(xapi.Command.UserInterface.Extensions.List(), COMMAND_TIMEOUT_MS$3, 'UserInterface Extensions List')));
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
    const list = await withTimeout(xapi.Command.UserInterface.Extensions.List(), COMMAND_TIMEOUT_MS$3, 'UserInterface Extensions List');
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


const COMMAND_TIMEOUT_MS$2 = 5000;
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
    reset: () => { cache.clear(); },
    start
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

const texts = {
  en: {
    muted: 'Mic is off',
    unmuted: 'Mic is on',
    privacyOn: 'Privacy is on',
    privacyOff: 'Privacy is off',
    alertTitle: 'Microphone',
    muteFailedText: 'The microphone did not switch. Use the mic button of the device or call AV/IT support.',
    inCallOnlyText: 'Muting outside calls is disabled on this device.',
    privacyFailedText: 'Privacy mode is incomplete. Check camera and microphone, or call AV/IT support.',
    privacyNoMicText: 'The microphones cannot be muted right now, so privacy stays off.',
    guardText: 'Your microphone is muted',
    guardStay: 'Stay muted',
    guardUnmute: 'Unmute'
  },
  de: {
    muted: 'Mikrofon ist aus',
    unmuted: 'Mikrofon ist an',
    privacyOn: 'Privatsphäre ist an',
    privacyOff: 'Privatsphäre ist aus',
    alertTitle: 'Mikrofon',
    muteFailedText: 'Mikrofon nicht umgeschaltet. Nutzen Sie die Mikrofontaste des Geräts oder rufen Sie die Medientechnik.',
    inCallOnlyText: 'Die Stummschaltung außerhalb von Anrufen ist auf diesem Gerät deaktiviert.',
    privacyFailedText: 'Privatsphäre unvollständig. Prüfen Sie Kamera und Mikrofon oder rufen Sie die Medientechnik.',
    privacyNoMicText: 'Die Mikrofone lassen sich gerade nicht stummschalten. Die Privatsphäre bleibt aus.',
    guardText: 'Ihr Mikrofon ist stummgeschaltet',
    guardStay: 'Stumm bleiben',
    guardUnmute: 'Stummschaltung aufheben'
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


const macroName = detectMacroName('Soft_Mute');

const STORAGE_MACRO = 'Soft_Mute_Storage';
const STORAGE_TEMPLATE = `var memory = {
	"./_$Info": "Storage of the Soft_Mute macro, do not edit"
}`;

const PREFIX = 'prjMUTE_';
const PANEL_MUTE = 'prjMUTE_button';
const PANEL_PRIVACY = 'prjMUTE_privacy';
const UPSTREAM_PANEL_ID = 'soft-mute';

const PRIVACY_KEY = 'privacy';
const REMUTE_WATCH_MS = 5000;
const UNMUTE_LOOKBACK_MS = 3000;
const COMMAND_TIMEOUT_MS$1 = 15000;
const GUARD_FEEDBACK_ID = 'prjMUTE_guard';
const GUARD_PROMPT_SECONDS = 15;
const GUARD_ALERT_SECONDS = 10;
const GUARD_GAP_MS = 3000;
const GUARD_STORE_KEY = 'guardMeters';
const USB_CONNECTOR_ID = 2;
const USB_MACRO_NAME = 'USB_Mode_Version_2';
const USB_QUERY_TRIES = 3;
const USB_QUERY_RETRY_MS = 1100;
const USB_REQUERY_MS = 60000;
const USB_RESUME_DELAY_MS = 15000;
const WATCHDOG_MS = 10000;
const GUARD_DEFAULTS = { enabled: false, onlyInCall: true, levelThreshold: 30, holdSeconds: 2, cooldownSeconds: 30, connectors: 'auto', offerUnmute: true };
const LOCATIONS = ['HomeScreen', 'HomeScreenAndCallControls'];
const COLOR_REGEX = /^#[0-9A-Fa-f]{6}$/;
const REMUTE_PAUSES_MS = [2000, 5000];
const UNDO_PAUSES_MS = [10000, 60000, 300000];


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

const PANEL_ORDER = {
  MUTE: 4,
  PRIVACY: 5};


function createButton({ kit, id, icon, order, describe, storage, log }) {
  let dirty = false;
  let installed = false;
  let running;
  let retry;
  let warned = false;

  function xml() {
    const { name, color } = describe();
    return kit.panel({ id, name, color, location: config.location, icon, order });
  }

  function save() {
    return installPanel({ id, xml: xml(), storage, log });
  }

  async function install() {
    try {
      return await save();
    } finally {
      installed = true;
      if (dirty && !running) {
        running = drain();
      }
    }
  }

  async function update() {
    const { name, color } = describe();
    try {
      await withTimeout(xapi.Command.UserInterface.Extensions.Panel.Update({ PanelId: id, Name: name, Color: color }),
        COMMAND_TIMEOUT_MS$1, `Panel Update ${id}`);
      return;
    } catch (e) {
      if (!warned) {
        warned = true;
        log.warn({ 'Error': e, 'Message': `Panel Update of "${id}" failed, the panel is saved again instead`, 'Associated_Function': 'update()' });
      }
    }
    await save();
  }

  async function drain() {
    try {
      while (dirty) {
        dirty = false;
        await update();
      }
    } catch (e) {
      log.error({ 'Error': e, 'Message': `Updating the button "${id}" failed`, 'Associated_Function': 'drain()' });
    } finally {
      running = undefined;
      if (dirty && retry === undefined) {
        retry = setTimeout(() => {
          retry = undefined;
          if (dirty && !running) {
            running = drain();
          }
        }, 1000);
      }
    }
  }

  function refresh() {
    dirty = true;
    if (!installed) {
      return Promise.resolve();
    }
    if (!running) {
      running = drain();
    }
    return running;
  }

  return { install, refresh };
}

function createMute({ widgets, kit, storage, i18n, log }) {
  const state = { muted: false, calls: 0, standby: undefined };
  let inCallOnly = false;
  let remuteTimer;
  let unmutedInCallAt;
  let callEndedAt = -Infinity;
  let toggledAt = -Infinity;
  const muteListeners = [];
  const callListeners = [];
  let wakeMuteBlocked = () => false;

  const button = createButton({
    kit,
    id: PANEL_MUTE,
    icon: 'Microphone',
    order: PANEL_ORDER.MUTE,
    storage,
    log,
    describe: () => (state.muted
      ? { name: i18n.t('muted'), color: config.colors.muted }
      : { name: i18n.t('unmuted'), color: config.colors.unmuted })
  });

  function showAlert$1(text) {
    return showAlert(i18n.t('alertTitle'), text, 10, 'showAlert()');
  }

  function mute() {
    return runCommand('Muting the microphones', () => xapi.Command.Audio.Microphones.Mute(), { context: 'mute()', label: 'Audio Microphones Mute' });
  }

  function unmute() {
    return runCommand('Unmuting the microphones', () => xapi.Command.Audio.Microphones.Unmute(), { context: 'unmute()', label: 'Audio Microphones Unmute' });
  }

  async function toggle() {
    if (inCallOnly && state.calls === 0) {
      await showAlert$1(i18n.t('inCallOnlyText'));
      return;
    }
    toggledAt = Date.now();
    try {
      await withTimeout(xapi.Command.Audio.Microphones.ToggleMute(), COMMAND_TIMEOUT_MS$1, 'Audio Microphones ToggleMute');
    } catch (e) {
      log.warn({ 'Error': e, 'Message': 'Audio Microphones ToggleMute failed', 'Associated_Function': 'toggle()' });
      await showAlert$1(i18n.t('muteFailedText'));
    }
  }

  function stopRemuteWatch() {
    clearTimeout(remuteTimer);
    remuteTimer = undefined;
  }

  function onMute(value) {
    const muted = value === 'On';
    const unmuted = state.muted && !muted;
    state.muted = muted;
    if (unmuted && state.calls > 0) {
      unmutedInCallAt = Date.now();
    }
    if (remuteTimer !== undefined && !muted && unmuted) {
      stopRemuteWatch();
      log.info('The device unmuted after the call, the microphones are muted again');
      mute();
    }
    button.refresh();
    emitAll(muteListeners, [muted, unmuted], log, 'A mute listener failed', 'onMute()');
  }

  function onCalls(value) {
    const calls = Number(value) || 0;
    const ended = state.calls > 0 && calls === 0;
    const previous = state.calls;
    state.calls = calls;
    if (ended) {
      callEndedAt = Date.now();
    }
    emitAll(callListeners, [calls, previous], log, 'A call listener failed', 'onCalls()');
    if (!config.keepMutedAfterCall) {
      return;
    }
    if (calls > 0) {
      stopRemuteWatch();
      return;
    }
    if (!ended) {
      return;
    }
    const endedMuted = state.muted || (unmutedInCallAt !== undefined && Date.now() - unmutedInCallAt <= UNMUTE_LOOKBACK_MS);
    unmutedInCallAt = undefined;
    stopRemuteWatch();
    if (!endedMuted) {
      return;
    }
    if (state.muted) {
      remuteTimer = setTimeout(stopRemuteWatch, REMUTE_WATCH_MS);
    } else {
      log.info('The call ended muted and the device had unmuted already, the microphones are muted again');
      mute();
    }
  }

  function onStandby(value) {
    const previous = state.standby;
    state.standby = value;
    if (config.muteOnWake && value === 'Off' && (previous === 'Standby' || previous === 'Halfwake')) {
      if (wakeMuteBlocked()) {
        log.info('The device woke up during USB mode, the microphones are not muted');
        return;
      }
      mute();
    }
  }

  async function unmutedByCallEnd() {
    if (Date.now() - toggledAt <= UNMUTE_LOOKBACK_MS) {
      return false;
    }
    if (state.calls > 0) {
      await sleep(UNMUTE_LOOKBACK_MS);
    }
    return state.calls === 0 && Date.now() - callEndedAt <= REMUTE_WATCH_MS + UNMUTE_LOOKBACK_MS;
  }

  async function checkAvailability() {
    try {
      const value = await withTimeout(configNode('Audio Microphones Mute Enabled').get(), COMMAND_TIMEOUT_MS$1, 'Audio Microphones Mute Enabled');
      if (value === 'InCallOnly') {
        inCallOnly = true;
        log.warn({
          'Message': 'Muting outside calls is disabled on this device (Audio Microphones Mute Enabled: InCallOnly), so the button does nothing outside calls. '
            + 'xConfiguration Audio Microphones Mute Enabled: True enables it'
        });
      }
    } catch (e) {
      log.debug({ 'Error': e, 'Message': 'Audio Microphones Mute Enabled cannot be read', 'Associated_Function': 'checkAvailability()' });
    }
  }

  async function start() {
    let eventSeen = false;
    listen(xapi.Status, ['Audio', 'Microphones', 'Mute'], (value) => {
      eventSeen = true;
      onMute(value);
    }, log);
    const initial = await attempt('start()', 'Reading Status Audio Microphones Mute', () => withTimeout(xapi.Status.Audio.Microphones.Mute.get(), COMMAND_TIMEOUT_MS$1, 'Status Audio Microphones Mute'));
    if (!eventSeen && initial !== undefined) {
      state.muted = initial === 'On';
    }
    let callsSeen = false;
    listen(xapi.Status, ['SystemUnit', 'State', 'NumberOfActiveCalls'], (value) => {
      callsSeen = true;
      onCalls(value);
    }, log);
    const calls = await attempt('start()', 'Reading the number of calls', () => xapi.Status.SystemUnit.State.NumberOfActiveCalls.get());
    if (!callsSeen && calls !== undefined) {
      state.calls = Number(calls) || 0;
    }
    if (config.muteOnWake) {
      let standbySeen = false;
      listen(xapi.Status, ['Standby', 'State'], (value) => {
        standbySeen = true;
        onStandby(value);
      }, log);
      const standby = await attempt('start()', 'Reading Status Standby State', () => xapi.Status.Standby.State.get());
      if (!standbySeen) {
        state.standby = standby;
      }
    }
    await checkAvailability();

    widgets.onPanel(PANEL_MUTE, () => toggle());
    i18n.onChange(() => button.refresh());
    await button.install();
    button.refresh();
  }

  const onMuteChange = (handler) => { muteListeners.push(handler); };

  const onCallsChange = (handler) => { callListeners.push(handler); };

  const blockWakeMuteWhen = (fn) => { wakeMuteBlocked = fn; };
  return { start, mute, unmute, showAlert: showAlert$1, unmutedByCallEnd, onMuteChange, onCallsChange, blockWakeMuteWhen, getCalls: () => state.calls, isMuted: () => state.muted, isInCallOnly: () => inCallOnly };
}


const COMMAND_TIMEOUT_MS = 15000;
const MAX_TEXT_LENGTH = 255;
const MAX_RECEIVED_LENGTH = 4096;
const QUERY_ANSWER_INTERVAL_MS = 1000;
const ENVELOPE_VERSION = 1;
const QUERY_TOPIC = '$query';

const TOPICS = {
  USB_MODE: 'usb-mode/state',
  PRIVACY: 'privacy/state'};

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
      await withTimeout(xapi.Command.Message.Send({ Text: text }), COMMAND_TIMEOUT_MS, 'Message Send');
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


const NONE = { active: false, mic: false, video: false, dnd: false };
const DND_TIMEOUT_MINUTES = 1440;
const DND_RENEW_MS = 23 * 3600000;

function createPrivacy({ widgets, kit, storage, i18n, mute, log }) {
  let state = { ...NONE };
  let undoTimer;
  const queue = createTransitionQueue({ timeoutMs: 60000, logDetails: { 'Macro': macroName } });
  const bus = createBus({ from: macroName, log });
  const changeListeners = [];

  const button = createButton({
    kit,
    id: PANEL_PRIVACY,
    icon: 'Disc',
    order: PANEL_ORDER.PRIVACY,
    storage,
    log,
    describe: () => (state.active
      ? { name: i18n.t('privacyOn'), color: config.colors.muted }
      : { name: i18n.t('privacyOff'), color: config.colors.unmuted })
  });

  const run = (description, task) => attempt('privacy', description, async () => {
    await withTimeout(task(), COMMAND_TIMEOUT_MS$1, description);
    return true;
  });

  async function load() {
    try {
      const stored = await storage.read(PRIVACY_KEY);
      if (isPlainObject(stored)) {
        state = { active: stored.active === true, mic: stored.mic === true, video: stored.video === true, dnd: stored.dnd === true };
      }
    } catch (e) {
      if (!e || e.code !== 'NOT_FOUND') {
        log.error({ 'Error': e, 'Message': 'The privacy state cannot be read, privacy is assumed off', 'Associated_Function': 'load()' });
      }
    }
  }

  async function save() {
    try {
      await storage.write(PRIVACY_KEY, { ...state });
    } catch (e) {
      log.error({ 'Error': e, 'Message': 'The privacy state cannot be stored', 'Associated_Function': 'save()' });
    }
  }

  async function changed(retiring = false) {
    await save();
    if (!retiring) {
      emitAll(changeListeners, [state.active], log, 'A privacy listener failed', 'changed()');
      button.refresh();
      bus.publish(TOPICS.PRIVACY, { active: state.active });
    }
  }

  async function turnOn() {
    if (state.active) {
      return true;
    }
    const left = { ...NONE, video: state.video, dnd: state.dnd };
    const video = left.video || config.privacy.muteVideo === true
      && await attempt('turnOn()', 'Reading Status Video Input MainVideoMute', () => xapi.Status.Video.Input.MainVideoMute.get()) !== 'On';
    const dnd = left.dnd || config.privacy.doNotDisturb === true
      && await attempt('turnOn()', 'Reading Status Conference DoNotDisturb', () => xapi.Status.Conference.DoNotDisturb.get()) !== 'Active';
    state = { active: true, mic: !mute.isMuted(), video, dnd };
    await save();
    let ok = true;
    if (state.mic && !await mute.mute()) {
      state = left;
      await changed();
      return 'mic';
    }
    if (state.video && !await run('Video Input MainVideo Mute', () => xapi.Command.Video.Input.MainVideo.Mute())) {
      state.video = false;
      ok = false;
    }
    if (state.dnd && !await run('Conference DoNotDisturb Activate', () => xapi.Command.Conference.DoNotDisturb.Activate({ Timeout: DND_TIMEOUT_MINUTES }))) {
      state.dnd = false;
      ok = false;
    }
    await changed();
    return ok;
  }

  const owns = () => state.active || state.video || state.dnd;

  function planUndo(pauses = UNDO_PAUSES_MS) {
    clearTimeout(undoTimer);
    if (pauses.length === 0) {
      return;
    }
    undoTimer = setTimeout(() => queue.queueTransition('privacy undo', async () => {
      if (!state.active && !await turnOff()) {
        planUndo(pauses.slice(1));
      }
    }), pauses[0]);
  }

  async function turnOff(retiring = false) {
    clearTimeout(undoTimer);
    if (!owns()) {
      return true;
    }
    let ok = true;
    const failed = { mic: false, video: false, dnd: false };
    if (state.mic && !await mute.unmute()) {
      failed.mic = true;
    }
    if (state.video && !await run('Video Input MainVideo Unmute', () => xapi.Command.Video.Input.MainVideo.Unmute())) {
      failed.video = true;
    }
    if (state.dnd && !await run('Conference DoNotDisturb Deactivate', () => xapi.Command.Conference.DoNotDisturb.Deactivate())) {
      failed.dnd = true;
    }
    ok = !failed.mic && !failed.video && !failed.dnd;
    if (retiring && !ok) {
      return false;
    }
    if (!ok) {
      state = { active: failed.mic, ...failed };
      await changed();
      if (!state.active) {
        planUndo();
      }
      return false;
    }
    state = { ...NONE };
    await changed(retiring);
    return ok;
  }

  async function muteAgain() {
    for (const pause of REMUTE_PAUSES_MS) {
      await sleep(pause);
      if (mute.isMuted() || await mute.mute()) {
        return true;
      }
    }
    return false;
  }

  async function reassert() {
    if (!state.active) {
      if (owns()) {
        await turnOff();
      }
      return;
    }
    if (!mute.isMuted() && !await mute.mute() && !await muteAgain()) {
      state.mic = false;
      const ended = await turnOff();
      await mute.showAlert(i18n.t(ended ? 'privacyNoMicText' : 'privacyFailedText'));
      return;
    }
    if (state.video && await attempt('reassert()', 'Reading Status Video Input MainVideoMute', () => xapi.Status.Video.Input.MainVideoMute.get()) !== 'On') {
      await run('Video Input MainVideo Mute', () => xapi.Command.Video.Input.MainVideo.Mute());
    }
    if (state.dnd) {
      await run('Conference DoNotDisturb Activate', () => xapi.Command.Conference.DoNotDisturb.Activate({ Timeout: DND_TIMEOUT_MINUTES }));
    }
  }

  async function endByUnmute() {
    if (!state.active || mute.isMuted()) {
      return;
    }
    if (await mute.unmutedByCallEnd()) {
      if (state.active && !mute.isMuted()) {
        log.info('The device unmuted the microphones at the end of a call, privacy mode mutes them again');
        if (await mute.mute()) {
          return;
        }
      } else {
        return;
      }
    }
    log.info('The microphones were unmuted, privacy mode ends');
    state.mic = false;
    if (!await turnOff()) {
      await mute.showAlert(i18n.t('privacyFailedText'));
    }
  }

  async function forget(flag) {
    if (state[flag]) {
      state[flag] = false;
      await save();
    }
  }

  function watch() {
    mute.onMuteChange((_muted, unmuted) => {
      if (unmuted) {
        queue.queueTransition('privacy microphones unmuted', endByUnmute);
      }
    });
    listen(xapi.Status, ['Video', 'Input', 'MainVideoMute'], (value) => {
      if (value === 'Off') {
        queue.queueTransition('privacy video unmuted', () => forget('video'));
      }
    }, log);
    listen(xapi.Status, ['Conference', 'DoNotDisturb'], (value) => {
      if (value === 'Inactive') {
        queue.queueTransition('privacy do not disturb ended', () => forget('dnd'));
      }
    }, log);
  }

  async function endByStandby(value) {
    if (!state.active || value !== 'Standby') {
      return;
    }
    log.info('The device goes into standby, privacy mode ends');
    if (!await turnOff()) {
      log.warn({ 'Message': 'Privacy mode could not be ended completely in standby, the button shows it', 'Associated_Function': 'endByStandby()' });
    }
  }

  async function toggle() {
    let ok = false;
    await queue.queueTransition('privacy toggle', async () => {
      ok = state.active ? await turnOff() : await turnOn();
    });
    if (ok !== true) {
      await mute.showAlert(i18n.t(ok === 'mic' ? 'privacyNoMicText' : 'privacyFailedText'));
    }
  }

  async function start() {
    await load();
    bus.retain(TOPICS.PRIVACY, () => ({ active: state.active }));
    bus.start();
    widgets.onPanel(PANEL_PRIVACY, () => toggle());
    i18n.onChange(() => button.refresh());
    await button.install();
    button.refresh();
    await queue.queueTransition('privacy restart', reassert);
    watch();
    if (config.privacy.endOnStandby === true) {
      const check = (value) => queue.queueTransition('privacy standby', () => endByStandby(value));
      listen(xapi.Status, ['Standby', 'State'], check, log);
      check(await attempt('start()', 'Reading Status Standby State', () => withTimeout(xapi.Status.Standby.State.get(), COMMAND_TIMEOUT_MS$1, 'Status Standby State')));
    }
    setInterval(() => queue.queueTransition('privacy do not disturb renewed', async () => {
      if (state.active && state.dnd) {
        await run('Conference DoNotDisturb Activate', () => xapi.Command.Conference.DoNotDisturb.Activate({ Timeout: DND_TIMEOUT_MINUTES }));
      }
    }), DND_RENEW_MS);
  }

  async function retire() {
    await load();
    if (owns()) {
      log.info('Privacy mode is switched off in the configuration but was still active, it is ended');
      let ok = false;
      await queue.queueTransition('privacy retire', async () => {
        ok = await turnOff(true);
      });
      if (ok) {
        bus.publish(TOPICS.PRIVACY, { active: false });
      } else {
        log.error({ 'Message': 'Privacy mode could not be ended completely, its state is kept and the next start tries again', 'Associated_Function': 'retire()' });
        await mute.showAlert(i18n.t('privacyFailedText'));
      }
    }
    if ((await listPanelIds()).includes(PANEL_PRIVACY)) {
      await removePanel(PANEL_PRIVACY);
    }
  }

  const onChange = (handler) => { changeListeners.push(handler); };

  return { start, retire, onChange, isActive: () => state.active };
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


function createGuard({ mute, privacy, storage, i18n, log }) {
  const queue = createTransitionQueue({ timeoutMs: 60000, logDetails: { 'Macro': macroName } });
  const settings = () => config.muteGuard;
  let usbActive = false;
  let usbKnown = false;
  let resumeAt = 0;
  let standby;
  const started = new Set();
  let leftover = false;
  let stale = false;
  const aboveSince = new Map();
  const lastEvent = new Map();
  const watch = new Map();
  const warned = new Set();
  let lastShownAt;
  let promptShown = false;
  let ready = false;
  let sinceQuery = 0;
  let tick;
  let resumeTimer;
  let retryTimer;
  let dirty = false;
  let firstLevelLogged = false;
  let badLevelWarned = false;
  let bus;

  const meterArgs = (id) => ({ ConnectorType: 'Microphone', ConnectorId: id });

  function wanted() {
    const guard = settings();
    if (!ready || !guard.enabled || !mute.isMuted() || privacy.isActive()) {
      return false;
    }
    if (guard.onlyInCall && mute.getCalls() === 0) {
      return false;
    }
    return standby === undefined || standby === 'Off';
  }

  async function persist() {
    try {
      await storage.write(GUARD_STORE_KEY, { ids: [...started] });
    } catch (e) {
      log.warn({ 'Error': e, 'Message': 'The started meters cannot be stored', 'Associated_Function': 'persist()' });
    }
  }

  async function flush() {
    if (dirty) {
      dirty = false;
      await persist();
    }
  }

  async function loadStored() {
    try {
      const stored = await storage.read(GUARD_STORE_KEY);
      if (isPlainObject(stored) && Array.isArray(stored.ids)) {
        for (const id of stored.ids) {
          if (Number.isInteger(id) && id > 0) {
            started.add(id);
          }
        }
      }
    } catch (e) {
      if (!e || e.code !== 'NOT_FOUND') {
        log.warn({ 'Error': e, 'Message': 'The started meters cannot be read', 'Associated_Function': 'loadStored()' });
      }
    }
    leftover = started.size > 0;
  }

  async function connectorIds() {
    const guard = settings();
    let ids;
    if (Array.isArray(guard.connectors)) {
      ids = guard.connectors;
    } else {
      const value = await attempt('connectorIds()', 'Reading Status Audio Input Connectors Microphone',
        () => withTimeout(xapi.Status.Audio.Input.Connectors.Microphone.get(), COMMAND_TIMEOUT_MS$1, 'Status Audio Input Connectors Microphone')
          .catch((e) => { if (isNoEntry(e)) return []; throw e; }));
      if (value === undefined) {
        return undefined;
      }
      ids = [];
      if (Array.isArray(value)) {
        ids = value.map((entry) => (isPlainObject(entry) ? entry.id : undefined));
      } else if (isPlainObject(value)) {
        ids = Object.keys(value);
      }
      ids = ids.map((id) => Number(id)).filter((id) => Number.isInteger(id) && id > 0);
      if (ids.length === 0) {
        log.warn({ 'Message': 'No microphone connector found, set muteGuard.connectors to a list of connector numbers', 'Associated_Function': 'connectorIds()' });
      }
    }
    return usbKnown ? ids : ids.filter((id) => id !== USB_CONNECTOR_ID);
  }

  async function startMeter(id) {
    if (usbActive) {
      stale = true;
      return;
    }
    const ok = await attempt('startMeter()', `Audio VuMeter Start ${id}`, async () => {
      await withTimeout(xapi.Command.Audio.VuMeter.Start(meterArgs(id)), COMMAND_TIMEOUT_MS$1, 'Audio VuMeter Start');
      return true;
    });
    if (ok) {
      started.add(id);
      watch.set(id, { lastSeen: Date.now(), restarted: false });
      dirty = true;
    }
  }

  async function stopMeter(id) {
    if (usbActive || (!usbKnown && id === USB_CONNECTOR_ID)) {
      return;
    }
    const ok = await attempt('stopMeter()', `Audio VuMeter Stop ${id}`, async () => {
      await withTimeout(xapi.Command.Audio.VuMeter.Stop(meterArgs(id)), COMMAND_TIMEOUT_MS$1, 'Audio VuMeter Stop');
      return true;
    });
    if (ok) {
      started.delete(id);
      watch.delete(id);
      dirty = true;
    }
  }

  function resetDetection() {
    aboveSince.clear();
    lastEvent.clear();
  }

  function clearPrompt() {
    if (!promptShown) {
      return Promise.resolve();
    }
    promptShown = false;
    return attempt('clearPrompt()', 'Clearing the prompt', () => withTimeout(xapi.Command.UserInterface.Message.Prompt.Clear({ FeedbackId: GUARD_FEEDBACK_ID }), COMMAND_TIMEOUT_MS$1, 'Prompt Clear'));
  }

  async function reconcile() {
    clearTimeout(retryTimer);
    const want = wanted();
    if (!want) {
      resetDetection();
      await clearPrompt();
    }
    if (usbActive) {
      stale = started.size > 0 || stale;
      return;
    }
    if (leftover) {
      leftover = false;
      for (const id of [...started]) {
        await stopMeter(id);
      }
      await flush();
      stale = started.size > 0 && stale;
    }
    if (!want) {
      for (const id of [...started]) {
        await stopMeter(id);
      }
      await flush();
      stale = started.size > 0 && stale;
      return;
    }
    const wait = resumeAt - Date.now();
    if (wait > 0) {
      clearTimeout(resumeTimer);
      resumeTimer = setTimeout(() => { refresh('resume'); }, wait + 50);
      return;
    }
    const ids = await connectorIds();
    if (ids === undefined) {
      retryTimer = setTimeout(() => { refresh('retry'); }, USB_REQUERY_MS);
    } else if (ids.length > 0) {
      const restart = stale;
      stale = false;
      for (const id of ids) {
        if (restart || !started.has(id)) {
          await startMeter(id);
        }
      }
      await flush();
      if (started.size === 0) {
        retryTimer = setTimeout(() => { refresh('retry'); }, USB_REQUERY_MS);
      }
    }
  }

  async function reconcileAndSchedule() {
    try {
      await reconcile();
    } finally {
      schedule();
    }
  }

  const refresh = (why) => (settings().enabled ? queue.queueTransition(`mute guard ${why}`, reconcileAndSchedule) : Promise.resolve());

  function schedule() {
    if (tick !== undefined || started.size === 0) {
      return;
    }
    tick = setTimeout(() => {
      tick = undefined;
      runTick().catch((e) => log.error({ 'Error': e, 'Message': 'The Mute_Guard timer failed', 'Associated_Function': 'schedule()' }));
    }, 2000);
  }

  async function runTick() {
    sinceQuery += 2000;
    if (started.size === 0) {
      sinceQuery = 0;
      return;
    }
    if (sinceQuery >= USB_REQUERY_MS) {
      sinceQuery = 0;
      bus.query(TOPICS.USB_MODE).catch(() => undefined);
      refresh('timer');
    }
    if (!usbActive && resumeAt <= Date.now()) {
      const now = Date.now();
      for (const [id, entry] of [...watch]) {
        if (!started.has(id) || now - entry.lastSeen < WATCHDOG_MS) {
          continue;
        }
        entry.lastSeen = now;
        if (!entry.restarted) {
          entry.restarted = true;
          log.info(`No level from microphone connector ${id} for ${WATCHDOG_MS / 1000} s, the meter is started again`);
          await attempt('runTick()', `Audio VuMeter Start ${id}`, () => withTimeout(xapi.Command.Audio.VuMeter.Start(meterArgs(id)), COMMAND_TIMEOUT_MS$1, 'Audio VuMeter Start'));
        } else if (!warned.has(id)) {
          warned.add(id);
          log.warn({ 'Message': `No level events from microphone connector ${id} although its meter was started twice. The event path may differ on this device, see the device test in the README of Soft_Mute`, 'Associated_Function': 'runTick()' });
        }
      }
    }
    schedule();
  }

  function prompt() {
    promptShown = true;
    return attempt('prompt()', 'Showing the prompt', () => withTimeout(xapi.Command.UserInterface.Message.Prompt.Display({
      Title: i18n.t('alertTitle'),
      Text: i18n.t('guardText'),
      FeedbackId: GUARD_FEEDBACK_ID,
      'Option.1': i18n.t('guardStay'),
      'Option.2': i18n.t('guardUnmute'),
      Duration: GUARD_PROMPT_SECONDS
    }), COMMAND_TIMEOUT_MS$1, 'Prompt Display'));
  }

  function alert() {
    return showAlert(i18n.t('alertTitle'), i18n.t('guardText'), GUARD_ALERT_SECONDS, 'alert()');
  }

  function notify() {
    const guard = settings();
    const now = Date.now();
    if (privacy.isActive() || (lastShownAt !== undefined && now - lastShownAt < guard.cooldownSeconds * 1000)) {
      return;
    }
    lastShownAt = now;
    resetDetection();
    if (guard.offerUnmute) {
      prompt();
    } else {
      alert();
    }
  }

  function onLevel(event) {
    if (!isPlainObject(event)) {
      return;
    }
    if (!firstLevelLogged) {
      firstLevelLogged = true;
      log.info({ 'Message': 'First microphone level event (fields as received)', 'Event': JSON.stringify(event) });
    }
    if (usbActive || started.size === 0) {
      return;
    }
    const id = Number(event.id);
    if (!started.has(id)) {
      return;
    }
    const entry = watch.get(id);
    if (entry) {
      entry.lastSeen = Date.now();
      entry.restarted = false;
    }
    const level = Number([event.VuMeter, event.LevelA, event.LevelMicrophone].find((value) => value !== undefined));
    if (!isFinite(level)) {
      if (!badLevelWarned) {
        badLevelWarned = true;
        log.warn({ 'Message': `A microphone level event has no usable level: ${JSON.stringify(event)}`, 'Associated_Function': 'onLevel()' });
      }
      return;
    }
    const guard = settings();
    const now = Date.now();
    const previous = lastEvent.get(id);
    lastEvent.set(id, now);
    if (level < guard.levelThreshold || (previous !== undefined && now - previous > GUARD_GAP_MS)) {
      aboveSince.delete(id);
    }
    if (level < guard.levelThreshold) {
      return;
    }
    if (!aboveSince.has(id)) {
      aboveSince.set(id, now);
    }
    if (now - aboveSince.get(id) >= guard.holdSeconds * 1000 && wanted()) {
      notify();
    }
  }

  async function onPromptResponse(event) {
    if (!event || event.FeedbackId !== GUARD_FEEDBACK_ID || String(event.OptionId) !== '2') {
      return;
    }
    promptShown = false;
    if (privacy.isActive() || !mute.isMuted()) {
      return;
    }
    await mute.unmute();
  }

  function onUsb(data) {
    if (!isPlainObject(data) || typeof data.active !== 'boolean') {
      return;
    }
    const changed = !usbKnown || data.active !== usbActive;
    if (usbActive && !data.active) {
      resumeAt = Date.now() + USB_RESUME_DELAY_MS;
    }
    usbKnown = true;
    usbActive = data.active;
    if (changed) {
      log.info(usbActive ? 'USB mode is active, Mute_Guard pauses' : 'USB mode is not active, Mute_Guard continues');
      refresh('usb mode');
      if (leftoverWaiting && !usbActive && started.size > 0) {
        queue.queueTransition('mute guard leftover meters', stopStored)
          .catch((e) => log.error({ 'Error': e, 'Message': 'Stopping the leftover meters failed', 'Associated_Function': 'onUsb()' }));
      }
    }
  }

  function watchCallStart() {
    mute.onCallsChange((calls, previous) => {
      if (config.muteOnCallStart && previous === 0 && calls > 0 && !usbActive && !mute.isMuted()) {
        log.info('A call connected, the microphones are muted');
        mute.mute();
      }
    });
  }

  async function usbMacroMissing() {
    const answer = await attempt('usbMacroMissing()', 'Reading the macro list', () => withTimeout(xapi.Command.Macros.Macro.Get(), COMMAND_TIMEOUT_MS$1, 'Macros Macro Get'));
    if (!isPlainObject(answer) || !Array.isArray(answer.Macro)) {
      return false;
    }
    return !answer.Macro.some((entry) => isPlainObject(entry) && entry.Name === USB_MACRO_NAME);
  }

  async function learnUsbState() {
    bus = createBus({ from: macroName, log });
    bus.subscribe(TOPICS.USB_MODE, onUsb);
    bus.start();
    for (let i = 0; i < USB_QUERY_TRIES && !usbKnown; i++) {
      if (i > 0) {
        await sleep(USB_QUERY_RETRY_MS);
      }
      await bus.query(TOPICS.USB_MODE);
    }
    if (!usbKnown && await usbMacroMissing()) {
      usbKnown = true;
      log.info(`No macro named ${USB_MACRO_NAME} exists, USB mode counts as not active`);
    }
    if (!usbKnown) {
      log.warn({ 'Message': 'USB mode did not answer on the bus: Mute_Guard leaves microphone connector 2 alone until it does', 'Associated_Function': 'learnUsbState()' });
    }
  }

  async function startGuard() {
    const caps = createCapabilities();
    if (!await caps.hasCommand('Audio VuMeter Start')) {
      log.warn({ 'Message': 'Audio VuMeter Start is not available on this device, Mute_Guard is switched off', 'Associated_Function': 'startGuard()' });
      return;
    }
    await loadStored();
    mute.onMuteChange(() => { refresh('mute'); });
    mute.onCallsChange(() => { refresh('calls'); });
    privacy.onChange(() => {
      if (privacy.isActive()) {
        clearPrompt();
      }
      refresh('privacy');
    });
    let standbySeen = false;
    listen(xapi.Status, ['Standby', 'State'], (value) => {
      standbySeen = true;
      standby = value;
      refresh('standby');
    }, log);
    const initial = await attempt('startGuard()', 'Reading Status Standby State', () => withTimeout(xapi.Status.Standby.State.get(), COMMAND_TIMEOUT_MS$1, 'Status Standby State'));
    if (!standbySeen) {
      standby = initial;
    }
    listen(xapi.Event, ['Audio', 'Input', 'Connectors', 'Microphone'], guarded(log, 'Handling a microphone level', onLevel), log);
    listen(xapi.Event, ['UserInterface', 'Message', 'Prompt', 'Response'], guarded(log, 'Handling the Unmute option', onPromptResponse), log);
    ready = true;
    await refresh('start');
  }

  let leftoverWaiting = false;

  async function stopStored() {
    const caps = createCapabilities();
    if (!await caps.hasCommand('Audio VuMeter Start')) {
      return;
    }
    log.info('Mute_Guard is switched off, the meters left over from an earlier run are stopped');
    for (const id of [...started]) {
      await stopMeter(id);
    }
    await flush();
  }

  async function start() {
    watchCallStart();
    mute.blockWakeMuteWhen(() => usbActive);
    const guardOn = settings().enabled;
    if (!guardOn) {
      await loadStored();
    }
    const leftoverOff = !guardOn && started.size > 0;
    if (!guardOn && !config.muteOnCallStart && !config.muteOnWake && !leftoverOff) {
      return;
    }
    await learnUsbState();
    if (guardOn) {
      await startGuard();
    } else if (leftoverOff) {
      await stopStored();
      leftoverWaiting = true;
    }
  }

  return { start };
}


const log = createLogger(macroName);

function checkGuard(value) {
  const guard = { ...GUARD_DEFAULTS };
  if (!isPlainObject(value)) {
    log.warn({ 'Message': 'muteGuard must be an object, Mute_Guard is switched off', 'Associated_Function': 'checkGuard()' });
    return guard;
  }
  guard.enabled = value.enabled === true;
  guard.onlyInCall = value.onlyInCall !== false;
  guard.offerUnmute = value.offerUnmute !== false;
  const ranges = { levelThreshold: [1, 69], holdSeconds: [0.1, 3600], cooldownSeconds: [0, 86400] };
  for (const key of Object.keys(ranges)) {
    const number = typeof value[key] === 'number' ? value[key] : Number.NaN;
    if (isFinite(number) && number >= ranges[key][0] && number <= ranges[key][1]) {
      guard[key] = number;
    } else if (value[key] !== undefined) {
      log.warn({ 'Message': `muteGuard.${key} is not valid, ${GUARD_DEFAULTS[key]} is used`, 'Associated_Function': 'checkGuard()' });
    }
  }
  if (Array.isArray(value.connectors) && value.connectors.length > 0 && value.connectors.every((id) => Number.isInteger(id) && id > 0)) {
    guard.connectors = [...value.connectors];
  } else if (value.connectors !== undefined && value.connectors !== 'auto') {
    log.warn({ 'Message': "muteGuard.connectors must be 'auto' or a list of connector numbers, 'auto' is used", 'Associated_Function': 'checkGuard()' });
  }
  return guard;
}

function checkConfig() {
  checkOneOf(config, 'location', LOCATIONS, 'HomeScreen', configWarn(log));
  if (isPlainObject(config.privacy)) {
    config.privacy.enabled = config.privacy.enabled === true;
    config.privacy.muteVideo = config.privacy.muteVideo !== false;
    config.privacy.doNotDisturb = config.privacy.doNotDisturb !== false;
    config.privacy.endOnStandby = config.privacy.endOnStandby !== false;
  } else {
    log.warn({ 'Message': 'privacy must be an object, privacy mode is switched off', 'Associated_Function': 'checkConfig()' });
    config.privacy = { enabled: false, muteVideo: true, doNotDisturb: true, endOnStandby: true };
  }
  checkFlags(config, [['keepMutedAfterCall', false], ['muteOnWake', false], ['muteOnCallStart', false], ['removeUpstreamPanel', true]], configWarn(log));
  config.muteGuard = checkGuard(config.muteGuard);
  const defaults = { muted: '#d43b52', unmuted: '#148579' };
  config.colors = config.colors || {};
  for (const key of Object.keys(defaults)) {
    if (typeof config.colors[key] !== 'string' || !COLOR_REGEX.test(config.colors[key])) {
      log.warn({ 'Message': `colors.${key} must be '#RRGGBB', "${defaults[key]}" is used`, 'Associated_Function': 'checkConfig()' });
      config.colors[key] = defaults[key];
    }
  }
}

async function removeUpstream() {
  if ((await listPanelIds()).includes(UPSTREAM_PANEL_ID)) {
    if (await removePanel(UPSTREAM_PANEL_ID)) {
      log.info(`The button "${UPSTREAM_PANEL_ID}" of the upstream Soft Mute sample was removed. Disable that macro as well`);
    }
  }
}

async function init() {
  checkConfig();
  const storage = createStorage({ storageMacro: STORAGE_MACRO, template: STORAGE_TEMPLATE, localScript: macroName, logValues: false });
  try {
    await storage.memoryInit();
  } catch (e) {
    log.error({ 'Error': e, 'Message': `${STORAGE_MACRO} is not available, the buttons are saved on every start`, 'Associated_Function': 'init()' });
  }
  const i18n = createI18n({ texts, overrides: config.texts, language: config.language });
  await i18n.init();
  const widgets = createWidgets({ log });
  const kit = createPanelKit(PREFIX);

  if (config.removeUpstreamPanel) {
    await removeUpstream();
  }
  const mute = createMute({ widgets, kit, storage, i18n, log });
  await mute.start();
  widgets.start();
  const privacy = createPrivacy({ widgets, kit, storage, i18n, mute, log });
  try {
    if (config.privacy.enabled) {
      await privacy.start();
    } else {
      await privacy.retire();
    }
  } catch (e) {
    log.error({ 'Error': e, 'Message': 'Privacy mode failed to start, the mute button keeps working', 'Associated_Function': 'init()' });
  }
  try {
    await createGuard({ mute, privacy, storage, i18n, log }).start();
  } catch (e) {
    log.error({ 'Error': e, 'Message': 'Mute_Guard failed to start, the mute button keeps working', 'Associated_Function': 'init()' });
  }
}

init().catch((e) => log.error({ 'Error': e, 'Message': 'Soft_Mute stopped working (fail-safe), the microphones keep their state', 'Associated_Function': 'init()' }));
