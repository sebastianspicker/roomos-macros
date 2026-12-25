/********************************************************
Join_Zoom 1-1-0

Join Zoom meetings from the touch panel with one macro: a form (meeting ID, passcode, role, host key) or step-by-step prompts,
the Zoom dial string with the advanced options, an optional personal room (with an optional PIN), the in-call panel "Zoom Tools"
(DTMF controls of Zoom) and clearing of the call history. English and German texts. It replaces the legacy suite Join Zoom 4-1-1
(JoinZoom_Main_4-1-1, JoinZoom_Config_4-1-1, JoinZoom_JoinText_4-1-1, Memory_Functions), which is kept in macros/join-zoom/legacy.

Requires RoomOS 11.28+

Based on the Join Zoom macro suite (version 4-1-1) of the Cisco Room Device Macro Projects by Robert McGonigle Jr,
Harvard University Information Technology, MIT License, Copyright (c) 2018 Cisco Systems
The QuickJS fix of the legacy suite is by Sebastian J. Spicker.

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

Changelog:
   1-1-0  The file holds no comments any more outside this header and the settings (smaller); Ending the meeting for
          everybody asks first; the history entry of a call shown under another domain is removed; a wrong
          clearCallHistory counts as true; The log says how to repair a damaged storage macro; A device that does not
          answer the language read no longer stops the start; the storage is also created when the list of macros
          failed at the start; a panel is saved again when its hash could not be stored; A PIN prompt that is gone is
          shown again with the next tap; Host buttons only with a host key; with two Zoom calls the tools follow the
          one that is left; the meeting ID of the personal room is no longer in the saved panel; the idle timer leaves
          an open input of the personal room alone; Clearer texts; "Delete stored data" asks before it deletes the
          personal room; the panel "Zoom controls" in a call; a fixed place among the buttons; The question before the
          personal room is deleted ends after two minutes and with every reset of the form; Clearing the history never
          takes an older call; a call that was only guessed after a dial without an answer gets no PIN and is not hung
          up
   1-0-5  Hangs up only a call that is surely the dialled one; Recents cleanup also after a newer entry
   1-0-3  A call that could not be set up is logged with its Cause_Type and Cause_Value (no meeting ID, passcode or CauseString)
   1-0-3  The call the macro dialled itself gets the Zoom Tools and the history clearing whatever domain the device shows (Zoom X by Telekom)
   1-0-2  The meeting ID and the host key are no longer logged, not even partly; the call history is cleared only for the entry of the call itself; a Dial that
          times out is followed; the Connecting prompt is taken down;
          a configuration block that lacks a setting no longer stops the macro (the default is used); the history is read for 3 seconds at most before
          a dial and, if it cannot be read, the newest matching entry is removed after the call; errors in the join engine are logged redacted
   1-0-1  Shorter texts for the touch panel; errors of Dial and Call DTMFSend are logged without the dial string, address or digits
   1-0-0  First version of the rewrite: one macro on the shared platform; fixes the dual stream option for 'Off', the dial string
          with a host key and no options, domains that ignored sipPattern, the DTMF promise that never settled and fire-and-forget
          commands; adds the one-time copy of the personal room from the legacy storage

Script Dependencies:
   Join_Zoom_Storage
   - Join_Zoom_Storage is created automatically when this script loads
   - It holds the hash of the saved panels and, with the personal room, the meeting ID, passcode and host key of that room
   Memory_Storage (optional, only read)
   - The personal room of the legacy suite is copied from it once
********************************************************/
import xapi from 'xapi';

//[Join_Zoom Configuration Start]************************/
const config = {
  // The Zoom SIP domain of your organisation (the part after the @ of the dial string, a host name)
  sipDomain: 'zoomcrc.com',

  // More domains that also count as Zoom: for the Zoom controls and for clearing the call history. Example: ['lej.zmeu.us']
  extraDomains: [],

  // 'panel': the button opens a form (meeting ID, passcode, role, host key, "Connect to Zoom")
  // 'prompts': the button asks step by step (meeting ID, role, passcode, host key) and ends with a confirmation
  style: 'panel',

  // Where the button is shown: 'HomeScreen', 'HomeScreenAndCallControls', 'CallControls' or 'ControlPanel'
  location: 'HomeScreen',

  // Icon of the button. The name must be an icon that RoomOS has built in (for example 'Handset', 'Briefing', 'Webex')
  icon: 'Handset',

  // How many digits a meeting ID has (1 to 40 each, min not above max)
  meetingIdDigits: { min: 5, max: 40 },

  // 'digits' or 'alphanumeric': the characters a passcode may have (at most 32). The host key is empty or 6 to 10 digits
  passcodeRule: 'digits',

  // A text under the question for the meeting ID (at most 70 characters)
  additionalFlavorText: '',

  // true plays the sound 'Binding' when an entry is not valid and is asked for again
  errorSound: true,

  // The form (meeting ID, passcode, host key) is cleared after this many seconds without input, at standby or halfwake,
  // after dialling and when a call ends (10 to 86400)
  formTimeoutSeconds: 300,

  // 'Auto': the Zoom option 308 (dual stream) is on when the video outputs 1 and 2 are both connected; 'On'; 'Off'
  dualScreen: 'Auto',

  // The advanced options of Zoom (codes in the dial string). true switches an option on. The option 308 (enableDualStream) follows
  // dualScreen and is not listed here
  advancedOptions: {
    cap720p: false,                           // 100003 Force sending default video size to the device, max 720p
    favorVideoChannelBandwidth: false,        // 100004 3/4 of the bandwidth for video, 1/4 for content
    equalBandwidthForVideoAndContent: false,  // 100005 Equal shared bandwidth for video and content
    favorContentChannelBandwidth: false,      // 100006 3/4 of the bandwidth for content, 1/4 for video
    aes256Encryption: false,                  // 100009 AES-256 encryption
    forceOutOfBandDtmf: false,                // 200001 Force out-of-band DTMF
    suppressMeetingAudioPrompts: false,       // 200006 Suppress audio prompts when joining a meeting
    videoSharingForDevice: false,             // 200009 Video sharing mode for device sharing
    setVolumeLevel1: false,                   // 300001 Audio volume level 1 when joining
    setVolumeLevel2: false,                   // 300002 Audio volume level 2 when joining
    setVolumeLevel3: false,                   // 300003 Audio volume level 3 when joining
    enableMusicMode: false,                   // 306 Music sharing mode for device sharing
    enable1080pSupport: false,                // 309 1080p video (Group HD and a 3 Mb call rate are needed)
    suppressZoomDtmfMenu: true,               // 504 Suppress the visual DTMF menu (7 on a DTMF remote shows it again)
    forceSingleStreamVideo: false,            // 505 Video and content as a single stream
    moveClosedCaptioning: false,              // 506 Closed captioning at the bottom of the screen
    suppressReactions: false                  // 508 Suppress in-meeting reactions of other participants
  },

  // true: the in-call panel "Zoom controls" (DTMF controls of Zoom) is shown during a Zoom call
  dtmfTools: true,

  // How the Zoom controls send DTMF: 'Off' (silent), 'On' (the tones are heard), 'Tone' (a key tone, otherwise silent) or
  // 'Soften' (the tones are heard at the volume softenVolume, the volume is restored afterwards)
  dtmfFeedback: 'Off',

  // The volume (0 to 100) that 'Soften' lowers the volume to; a volume that is lower already is not changed
  softenVolume: 25,

  // true: after a Zoom call, and after a dial that failed, the entry of the call history is removed. The entry holds the dial string
  // with the passcode and the host key, so it would stay in Recents otherwise
  clearCallHistory: true,

  // Personal room: enabled adds a page where a meeting ID, passcode and host key are stored (in Join_Zoom_Storage, readable by
  // everyone who can read macros) and the room is started as host with one tap. pin (4 to 8 digits as text, '' = none) protects
  // storing, clearing and starting the personal room
  personal: { enabled: false, pin: '' },

  // The button "Join Webex" of the home screen: 'keep' leaves the setting alone, 'Auto' shows it, 'Hidden' hides it
  joinWebexButton: 'keep',

  // true removes the panels of the legacy suite Join Zoom 4-1-1 when the macro starts (a warning is logged either way). Deactivate
  // the legacy macros as well, they save their panels again when they start
  removeLegacyPanels: false,

  // The name of the main macro of the legacy suite, when it is not the shipped 'JoinZoom_Main_4-1-1' ('' = shipped name). It is
  // the key of its entry in Memory_Storage that the personal room is copied from once
  legacyScriptName: '',

  // 'auto' follows the device UI language (German -> 'de', anything else -> 'en'); 'en' or 'de' forces one
  language: 'auto',

  // Overrides of single texts (keys: see the README), e.g.
  // texts: { en: { panelName: 'Zoom' }, de: { panelName: 'Zoom' } }
  texts: { en: {}, de: {} }
};
//[Join_Zoom Configuration End]************************/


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


const PIN_REGEX = /^\d{4,8}$/;
const COMMAND_TIMEOUT_MS$2 = 15000;
const ALERT_SECONDS$1 = 10;
const SHOW_AGAIN_MS = 1000;
const CLEAR_ECHO_MS$1 = 500;
const DEFAULT_PROMPT_TIMEOUT_MS = 120000;
const STATE_KEY = 'pinState';
const NEXT = Symbol('next');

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
    pinConfigInvalidText: 'The PIN is not set up correctly, so this function is not available. Please call AV/IT support.'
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
    pinConfigInvalidText: 'Die PIN ist nicht korrekt eingerichtet, daher ist diese Funktion nicht verfügbar. Bitte rufen Sie die Medientechnik an.'
  }
};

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
  const since = (at) => Math.abs(Date.now() - at);
  let current;   // { resolve, timer } of the prompt on screen
  let pending;   // the promise of request() while a request runs
  let pendingFresh = false;   // the pending request ignores the unlock window
  let pendingInfo;   // { prompted }: the pending request asks (or asked) for the PIN
  let generation = 0;

  async function load() {
    if (loaded) {
      return true;
    }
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

  function onClear(event) {
    if (current && event && event.FeedbackId === feedbackId && since(answeredAt) > CLEAR_ECHO_MS$1 && since(displayedAt) > CLEAR_ECHO_MS$1) {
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

  function expire(prompt) {
    if (current !== prompt) {
      return;
    }
    log.warn({ 'Message': `The PIN prompt was not answered within ${promptTimeoutMs / 1000} seconds, it is closed`, 'Associated_Function': 'expire()' });
    finish(false);
    clearPrompt('expire()');
  }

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
    readFailedUntil = Math.min(readFailedUntil, Date.now() + lockoutMs);
    const known = await load();
    if (gen !== generation) {
      return false;
    }
    const age = Date.now() - unlockedAt;
    if (!fresh && known && Date.now() >= readFailedUntil && unlockWindowMs > 0 && unlockedAt !== undefined && age >= 0 && age < unlockWindowMs) {
      return true;
    }
    state.lockedUntil = Math.min(state.lockedUntil, Date.now() + maxLockoutMs);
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

  function request({ fresh = false } = {}) {
    if (pending && current && !handling && since(displayedAt) > SHOW_AGAIN_MS) {
      const prompt = current;
      clearTimeout(prompt.timer);
      prompt.timer = setTimeout(() => expire(prompt), promptTimeoutMs);
      showPrompt('pinTitle');
    }
    if (pending && fresh && !pendingFresh) {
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


const texts = {
  en: {
    ...PIN_TEXTS.en,
    panelName: 'Join Zoom',
    pageJoin: 'Join',
    pagePersonal: 'Personal',
    rowMeetingId: 'Meeting ID',
    rowPasscode: 'Passcode',
    rowRole: 'Role',
    rowHostKey: 'Host key',
    rowPersonalStart: 'Personal Zoom room',
    rowPersonalStatus: 'Personal meeting',
    rowPersonalUpdate: 'Update meeting information',
    enter: 'Enter',
    connect: 'Connect to Zoom',
    roleParticipant: 'Participant',
    roleHost: 'Host',
    meetingIdValue: 'Meeting ID: {id}',
    meetingIdEmpty: 'Meeting ID ({min}-{max} digits)',
    passcodeValue: 'Passcode: {value}',
    passcodeEmpty: 'Passcode',
    hostKeyValue: 'Host key: {value}',
    hostKeyEmpty: 'Only for hosts: tap Host',
    personalInfo: 'Meeting ID: {id} · Passcode: {passcode} · Host key: {hostKey}',
    personalIdNotSet: 'not set',
    set: 'set',
    notSet: 'not set',
    storeMeetingId: 'Store meeting ID',
    storePasscode: 'Store passcode',
    storeHostKey: 'Store host key',
    personalStart: 'Start personal room',
    personalClear: 'Delete stored data',
    personalClearTitle: 'Delete the personal room?',
    personalClearText: 'Meeting ID, passcode and host key are deleted.',
    optionDelete: 'Delete',
    next: 'Next',
    save: 'Save',
    dismiss: 'Cancel',
    close: 'Close',
    joinTitle: 'Join a Zoom meeting',
    meetingIdText: 'Enter the meeting ID, then tap {submit}.',
    meetingIdPlaceholder: '{min}-{max} digits',
    meetingIdError: 'The meeting ID needs {min}-{max} digits. Check your invitation and enter it again.',
    meetingIdMissingTitle: 'Meeting ID missing',
    meetingIdMissingText: 'Enter the meeting ID, then tap {submit}.',
    roleTitle: 'Your role in this meeting',
    roleText: 'Your role for meeting ID {id}?',
    passcodeTitle: 'Enter the meeting passcode',
    passcodeText: 'Please enter the passcode for meeting ID {id}.',
    passcodePlaceholder: 'Enter passcode or leave blank',
    passcodeError: 'The passcode is not valid. Check your invitation and enter it again.',
    hostKeyTitle: 'Enter your host key',
    hostKeyText: 'Please enter your host key for meeting ID {id}.',
    hostKeyPlaceholder: '6 to 10 digit host key or leave blank',
    hostKeyError: 'The host key has 6 to 10 digits. Enter it again, or leave the field empty.',
    confirmTitle: 'Confirm meeting information',
    confirmText: 'Meeting ID: {id} · Role: {role}<p>Passcode: {passcode}',
    confirmTextHost: 'Meeting ID: {id} · Role: {role}<p>Host key: {hostKey} · Passcode: {passcode}',
    confirmConnect: 'Connect to Zoom',
    confirmChangeId: 'Change meeting ID',
    confirmChangePasscode: 'Change passcode',
    confirmChangeHostKey: 'Change host key',
    missingPasscodeTitle: 'No passcode entered',
    missingPasscodeText: 'We recommend you enter the passcode before joining this Zoom meeting.',
    missingPasscodeEnter: 'Enter passcode',
    missingPasscodeJoin: 'Join without passcode',
    connectingTitle: 'Connecting to Zoom',
    connectingHost: 'Entering meeting: {id}',
    connectingParticipant: 'Entering meeting: {id}<p>Please wait for the host to start the meeting.',
    personalIdTitle: 'Zoom personal meeting: ID',
    personalIdText: 'Set your Zoom personal meeting ID, then tap {submit}.',
    personalPasscodeTitle: 'Zoom personal meeting: passcode',
    personalPasscodeText: 'Set the passcode of your Zoom personal meeting, then tap {submit}.',
    personalHostKeyTitle: 'Zoom personal meeting: host key',
    personalHostKeyText: 'Set your Zoom host key, then tap {submit}.',
    alertTitle: 'Join Zoom',
    dialFailed: 'Zoom could not be called. Check the meeting ID and passcode, then try again.',
    dialBusy: 'A call is still being connected. Please wait a moment.',
    personalNotSet: 'The personal room is not set up. Store the meeting ID first.',
    storeFailed: 'Not saved. Please try again or call AV/IT support.',
    toolsPanelName: 'Zoom controls',
    toolsPageHost: 'Host',
    toolsPageGeneral: 'General',
    toolsPageVideo: 'Video',
    toolRecord: 'Start/stop recording',
    toolLock: 'Lock/unlock meeting',
    toolMuteOnEntry: 'Mute on entry on/off',
    toolMuteAll: 'Mute all',
    toolUnmuteAll: 'Unmute all',
    toolWaitingRoom: 'Waiting room on/off',
    toolEndMeeting: 'End meeting for all',
    endMeetingTitle: 'End the meeting for everyone?',
    endMeetingText: 'All participants are disconnected. This cannot be undone.',
    endMeetingKeep: 'Keep meeting running',
    endMeetingEnd: 'End for everyone',
    toolAdmit: 'Admit from waiting room',
    toolEnterWaitingRoom: 'Enter waiting room',
    toolDualScreen: 'Dual screen mode',
    toolHand: 'Raise/lower hand',
    toolChat: 'Show/hide chat',
    toolCaptions: 'Show/hide captions',
    toolUnmute: 'Unmute me in Zoom',
    toolParticipants: 'Show participants',
    toolMeetingInfo: 'Show meeting information',
    toolLayout: 'Change video layout',
    toolGallery: 'Change gallery page',
    toolNames: 'Show/hide names',
    toolActiveVideo: 'Video over content on/off',
    toolNonVideo: 'Show/hide people without video'
  },
  de: {
    ...PIN_TEXTS.de,
    panelName: 'Zoom beitreten',
    pageJoin: 'Beitreten',
    pagePersonal: 'Persönlich',
    rowMeetingId: 'Meeting-ID',
    rowPasscode: 'Kenncode',
    rowRole: 'Rolle',
    rowHostKey: 'Host-Schlüssel',
    rowPersonalStart: 'Persönlicher Zoom-Raum',
    rowPersonalStatus: 'Persönliches Meeting',
    rowPersonalUpdate: 'Meeting-Daten ändern',
    enter: 'Eingeben',
    connect: 'Mit Zoom verbinden',
    roleParticipant: 'Teilnehmer',
    roleHost: 'Host',
    meetingIdValue: 'Meeting-ID: {id}',
    meetingIdEmpty: 'Meeting-ID ({min}-{max} Ziffern)',
    passcodeValue: 'Kenncode: {value}',
    passcodeEmpty: 'Kenncode',
    hostKeyValue: 'Host-Schlüssel: {value}',
    hostKeyEmpty: 'Nur für Hosts: Host wählen',
    personalInfo: 'Meeting-ID: {id} · Kenncode: {passcode} · Host-Schlüssel: {hostKey}',
    personalIdNotSet: 'nicht gesetzt',
    set: 'gesetzt',
    notSet: 'nicht gesetzt',
    storeMeetingId: 'Meeting-ID speichern',
    storePasscode: 'Kenncode speichern',
    storeHostKey: 'Host-Schlüssel speichern',
    personalStart: 'Persönlichen Raum starten',
    personalClear: 'Gespeichertes löschen',
    personalClearTitle: 'Persönlichen Raum löschen?',
    personalClearText: 'Meeting-ID, Kenncode und Host-Schlüssel werden gelöscht.',
    optionDelete: 'Löschen',
    next: 'Weiter',
    save: 'Speichern',
    dismiss: 'Abbrechen',
    close: 'Schließen',
    joinTitle: 'Zoom-Meeting beitreten',
    meetingIdText: 'Geben Sie die Meeting-ID ein und tippen Sie auf {submit}.',
    meetingIdPlaceholder: '{min}-{max} Ziffern',
    meetingIdError: 'Die Meeting-ID braucht {min}-{max} Ziffern. Prüfen Sie die Einladung und geben Sie sie neu ein.',
    meetingIdMissingTitle: 'Meeting-ID fehlt',
    meetingIdMissingText: 'Geben Sie die Meeting-ID ein und tippen Sie auf {submit}.',
    roleTitle: 'Ihre Rolle in diesem Meeting',
    roleText: 'Ihre Rolle für die Meeting-ID {id}?',
    passcodeTitle: 'Kenncode des Meetings eingeben',
    passcodeText: 'Bitte geben Sie den Kenncode für die Meeting-ID {id} ein.',
    passcodePlaceholder: 'Kenncode eingeben oder leer lassen',
    passcodeError: 'Der Kenncode ist ungültig. Prüfen Sie die Einladung und geben Sie ihn erneut ein.',
    hostKeyTitle: 'Host-Schlüssel eingeben',
    hostKeyText: 'Bitte geben Sie Ihren Host-Schlüssel für die Meeting-ID {id} ein.',
    hostKeyPlaceholder: 'Host-Schlüssel (6-10 Ziffern) oder leer',
    hostKeyError: 'Der Host-Schlüssel hat 6 bis 10 Ziffern. Erneut eingeben oder das Feld leer lassen.',
    confirmTitle: 'Meeting-Daten bestätigen',
    confirmText: 'Meeting-ID: {id} · Rolle: {role}<p>Kenncode: {passcode}',
    confirmTextHost: 'Meeting-ID: {id} · Rolle: {role}<p>Host-Schlüssel: {hostKey} · Kenncode: {passcode}',
    confirmConnect: 'Mit Zoom verbinden',
    confirmChangeId: 'Meeting-ID ändern',
    confirmChangePasscode: 'Kenncode ändern',
    confirmChangeHostKey: 'Host-Schlüssel ändern',
    missingPasscodeTitle: 'Kein Kenncode eingegeben',
    missingPasscodeText: 'Wir empfehlen, den Kenncode einzugeben, bevor Sie diesem Zoom-Meeting beitreten.',
    missingPasscodeEnter: 'Kenncode eingeben',
    missingPasscodeJoin: 'Ohne Kenncode beitreten',
    connectingTitle: 'Verbindung zu Zoom',
    connectingHost: 'Meeting wird betreten: {id}',
    connectingParticipant: 'Meeting wird betreten: {id}<p>Bitte warten Sie, bis der Host das Meeting startet.',
    personalIdTitle: 'Zoom-Meeting persönlich: ID',
    personalIdText: 'Geben Sie die ID Ihres persönlichen Zoom-Meetings ein und tippen Sie auf {submit}.',
    personalPasscodeTitle: 'Zoom-Meeting persönlich: Kenncode',
    personalPasscodeText: 'Geben Sie den Kenncode Ihres persönlichen Zoom-Meetings ein und tippen Sie auf {submit}.',
    personalHostKeyTitle: 'Zoom-Meeting persönlich: Host-Schlüssel',
    personalHostKeyText: 'Geben Sie Ihren Zoom-Host-Schlüssel ein und tippen Sie auf {submit}.',
    alertTitle: 'Zoom beitreten',
    dialFailed: 'Zoom wurde nicht erreicht. Prüfen Sie Meeting-ID und Kenncode und versuchen Sie es erneut.',
    dialBusy: 'Eine Verbindung wird gerade aufgebaut. Bitte einen Moment warten.',
    personalNotSet: 'Der persönliche Raum ist nicht eingerichtet. Speichern Sie zuerst die Meeting-ID.',
    storeFailed: 'Nicht gespeichert. Bitte erneut versuchen oder die Medientechnik rufen.',
    toolsPanelName: 'Zoom-Steuerung',
    toolsPageHost: 'Host',
    toolsPageGeneral: 'Allgemein',
    toolsPageVideo: 'Video',
    toolRecord: 'Aufzeichnung an/aus',
    toolLock: 'Meeting sperren/entsperren',
    toolMuteOnEntry: 'Stumm beim Betreten an/aus',
    toolMuteAll: 'Alle stummschalten',
    toolUnmuteAll: 'Alle Stummschaltungen aus',
    toolWaitingRoom: 'Warteraum an/aus',
    toolEndMeeting: 'Meeting für alle beenden',
    endMeetingTitle: 'Meeting für alle beenden?',
    endMeetingText: 'Alle Teilnehmer werden getrennt. Das lässt sich nicht rückgängig machen.',
    endMeetingKeep: 'Meeting fortsetzen',
    endMeetingEnd: 'Für alle beenden',
    toolAdmit: 'Aus dem Warteraum zulassen',
    toolEnterWaitingRoom: 'In den Warteraum gehen',
    toolDualScreen: 'Zwei-Bildschirm-Modus',
    toolHand: 'Hand heben/senken',
    toolChat: 'Chat an/aus',
    toolCaptions: 'Untertitel an/aus',
    toolUnmute: 'In Zoom Ton einschalten',
    toolParticipants: 'Teilnehmerliste anzeigen',
    toolMeetingInfo: 'Meeting-Informationen anzeigen',
    toolLayout: 'Videolayout ändern',
    toolGallery: 'Galerieseite wechseln',
    toolNames: 'Namen an/aus',
    toolActiveVideo: 'Video im Inhalt an/aus',
    toolNonVideo: 'Ohne Video zeigen/ausblenden'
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


const macroName = detectMacroName('Join_Zoom');

const STORAGE_MACRO = 'Join_Zoom_Storage';
const STORAGE_TEMPLATE = `var memory = {
	"./_$Info": "Storage of the Join_Zoom macro, do not edit"
}`;

const LEGACY_STORAGE_MACRO = 'Memory_Storage';
const LEGACY_SCRIPT_NAME = 'JoinZoom_Main_4-1-1';
const LEGACY_KEYS = { info: 'UE1JSW5mbw==', meetingId: 'TWVldGluZ0lk', passcode: 'UGFzc2NvZGU=', hostKey: 'SG9zdEtleQ==' };
const LEGACY_PANEL_IDS = [
  'joinZoom~4-1-1', 'joinZoom~4-1-1~Style_New', 'joinZoom~4-1-1~Style_New+Personal',
  'jzoomTools~4-1-1~Tools~Visible', 'jzoomTools~4-1-1~Tools~host', 'jzoomTools~4-1-1~Tools~participant'
];

const PREFIX = 'prjZOOM_';
const PANEL_JOIN = 'prjZOOM_join';
const PANEL_TOOLS = 'prjZOOM_tools';
const PAGE_JOIN = 'prjZOOM_page_join';
const PAGE_PERSONAL = 'prjZOOM_page_personal';
const OWN_PAGES = [PAGE_JOIN, PAGE_PERSONAL];

const W = {
  meetingId: 'prjZOOM_meetingid',
  meetingIdEnter: 'prjZOOM_meetingid_enter',
  passcode: 'prjZOOM_passcode',
  passcodeEnter: 'prjZOOM_passcode_enter',
  role: 'prjZOOM_role',
  hostKey: 'prjZOOM_hostkey',
  connect: 'prjZOOM_connect',
  personalInfo: 'prjZOOM_personal_info',
  storeMeetingId: 'prjZOOM_store_meetingid',
  storePasscode: 'prjZOOM_store_passcode',
  storeHostKey: 'prjZOOM_store_hostkey',
  personalStart: 'prjZOOM_personal_start',
  personalClear: 'prjZOOM_personal_clear'
};
const ROLE_PARTICIPANT = 'participant';
const ROLE_HOST = 'host';

const FB = {
  meetingId: 'prjZOOM_fb_meetingid',
  role: 'prjZOOM_fb_role',
  passcode: 'prjZOOM_fb_passcode',
  hostKey: 'prjZOOM_fb_hostkey',
  confirm: 'prjZOOM_fb_confirm',
  missingPasscode: 'prjZOOM_fb_missing_passcode',
  connecting: 'prjZOOM_fb_connecting',
  personalMeetingId: 'prjZOOM_fb_p_meetingid',
  personalPasscode: 'prjZOOM_fb_p_passcode',
  personalHostKey: 'prjZOOM_fb_p_hostkey',
  personalClear: 'prjZOOM_fb_p_clear',
  pin: 'prjZOOM_fb_pin',
  endMeeting: 'prjZOOM_fb_end_meeting'
};

const PERSONAL_KEY = 'personal';
const MIGRATED_KEY = 'migrated';

const ADVANCED = [
  { key: 'cap720p', name: 'Cap 720p', code: '100003', on: false },
  { key: 'favorVideoChannelBandwidth', name: 'Favor Video Channel Bandwidth', code: '100004', on: false },
  { key: 'equalBandwidthForVideoAndContent', name: 'Equal Bandwidth for Video and Content', code: '100005', on: false },
  { key: 'favorContentChannelBandwidth', name: 'Favor Content Channel Bandwidth', code: '100006', on: false },
  { key: 'aes256Encryption', name: 'AES-256 Encryption', code: '100009', on: false },
  { key: 'forceOutOfBandDtmf', name: 'Force out-of-band DTMF', code: '200001', on: false },
  { key: 'suppressMeetingAudioPrompts', name: 'Suppress Meeting Audio Prompts', code: '200006', on: false },
  { key: 'videoSharingForDevice', name: 'Video Sharing for Device', code: '200009', on: false },
  { key: 'setVolumeLevel1', name: 'Set Volume Level 1', code: '300001', on: false },
  { key: 'setVolumeLevel2', name: 'Set Volume Level 2', code: '300002', on: false },
  { key: 'setVolumeLevel3', name: 'Set Volume Level 3', code: '300003', on: false },
  { key: 'enableMusicMode', name: 'Enable Music Mode', code: '306', on: false },
  { key: 'enableDualStream', name: 'Enable Dual Stream', code: '308', on: false, dual: true },
  { key: 'enable1080pSupport', name: 'Enable 1080p Support', code: '309', on: false },
  { key: 'suppressZoomDtmfMenu', name: 'Suppress Zoom DTMF Menu', code: '504', on: true },
  { key: 'forceSingleStreamVideo', name: 'Force Single Stream Video', code: '505', on: false },
  { key: 'moveClosedCaptioning', name: 'Move Closed Captioning', code: '506', on: false },
  { key: 'suppressReactions', name: 'Suppress Reactions', code: '508', on: false }
];

const TOOLS = [
  { name: 'ToggleRecord', text: 'toolRecord', code: '172', page: 'host', only: 'host', size: 4 },
  { name: 'LockUnlockMeeting', text: 'toolLock', code: '171', page: 'host', only: 'host', size: 4 },
  { name: 'MuteOnEntry', text: 'toolMuteOnEntry', code: '174', page: 'host', only: 'host', size: 4 },
  { name: 'MuteAll', text: 'toolMuteAll', code: '176', page: 'host', only: 'host', size: 2, row: 'mute' },
  { name: 'UnMuteAll', text: 'toolUnmuteAll', code: '177', page: 'host', only: 'host', size: 2, row: 'mute' },
  { name: 'EnableDisableWaitingRoom', text: 'toolWaitingRoom', code: '178', page: 'host', only: 'host', size: 4 },
  { name: 'EndMeeting', text: 'toolEndMeeting', code: '175', confirm: true, page: 'host', only: 'host', size: 4 },
  { name: 'raiseLowerHand', text: 'toolHand', code: '13', page: 'general', size: 4 },
  { name: 'ToggleChat', text: 'toolChat', code: '107', page: 'general', size: 2, row: 'chat' },
  { name: 'ToggleCaptions', text: 'toolCaptions', code: '108', page: 'general', size: 2, row: 'chat' },
  { name: 'unMuteMic', text: 'toolUnmute', code: '12', page: 'general', size: 4 },
  { name: 'ShowParticipants', text: 'toolParticipants', code: '16', page: 'general', size: 3, row: 'participants' },
  { name: 'CloseParticipantsList', icon: 'end', code: '*', page: 'general', size: 1, row: 'participants' },
  { name: 'ShowMeetingInfo', text: 'toolMeetingInfo', code: '19', page: 'general', size: 3, row: 'info' },
  { name: 'CloseMeetingInfo', icon: 'end', code: '*', page: 'general', size: 1, row: 'info' },
  { name: 'AdmitWaitingRoomParticipants', text: 'toolAdmit', code: '160', page: 'general', only: 'host', size: 4 },
  { name: 'EnterWaitingRoom', text: 'toolEnterWaitingRoom', code: '161', page: 'general', only: 'participant', size: 4 },
  { name: 'ChangeVideoLayout', text: 'toolLayout', code: '11', page: 'video', size: 4 },
  { name: 'PreviousGallery', icon: 'fast_bw', code: '104', page: 'video', size: 1, row: 'gallery' },
  { name: 'GalleryText', label: 'toolGallery', page: 'video', size: 2, row: 'gallery' },
  { name: 'NextGallery', icon: 'fast_fw', code: '106', page: 'video', size: 1, row: 'gallery' },
  { name: 'ShowHideNames', text: 'toolNames', code: '102', page: 'video', size: 4 },
  { name: 'ShowHIdeActiveVideoOnContent', text: 'toolActiveVideo', code: '109', page: 'video', size: 4 },
  { name: 'ShowHideNonVideoParticipants', text: 'toolNonVideo', code: '105', page: 'video', size: 4 },
  { name: 'DualScreenMode', text: 'toolDualScreen', code: '101', page: 'video', only: 'participant', size: 4 }
];
const TOOL_PAGES = { host: 'prjZOOM_tools_host', general: 'prjZOOM_tools_general', video: 'prjZOOM_tools_video' };
const toolWidgetId = (name) => `prjZOOM_tool_${name}`;

const CONNECT_HOST_SECONDS = 5;
const CONNECT_PARTICIPANT_SECONDS = 20;
const END_MEETING_SECONDS = 30;
const CLEAR_ECHO_MS = 500;
const SOFTEN_GAP_MS = 300;
const COMMAND_TIMEOUT_MS = 15000;
const ALERT_SECONDS = 10;
const LOCATIONS = ['HomeScreen', 'HomeScreenAndCallControls', 'CallControls', 'ControlPanel'];
const MAX_MEETING_ID_DIGITS = 40;
const MAX_PASSCODE_LENGTH = 32;
const MAX_FLAVOR_TEXT = 70;

const HOSTNAME_REGEX = /^(?=.{1,253}$)[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*$/;

const isHostname = (value) => typeof value === 'string' && HOSTNAME_REGEX.test(value);

function hostOf(address) {
  const text = String(address === undefined || address === null ? '' : address);
  const afterAt = text.slice(text.lastIndexOf('@') + 1).replace(/^[A-Za-z]+:(?=\/\/)/, '');
  return afterAt.split(/[;:?\s>]/)[0].toLowerCase().replace(/\.$/, '');
}


function escapeRegex(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const maskSecret = (value) => '•'.repeat(String(value).length);

function createRules({ domains, meetingIdDigits, passcodeRule }) {
  const alternatives = domains.map(escapeRegex).join('|');
  const zoomRegex = new RegExp(`^(?:sips?:)?([0-9A-Za-z._-]+)@(?:${alternatives})$`, 'i');
  const meetingIdRegex = new RegExp(`^[0-9]{${meetingIdDigits.min},${meetingIdDigits.max}}$`);
  const passcodeRegex = passcodeRule === 'alphanumeric'
    ? new RegExp(`^[A-Za-z0-9]{0,${MAX_PASSCODE_LENGTH}}$`)
    : new RegExp(`^[0-9]{0,${MAX_PASSCODE_LENGTH}}$`);
  const hostKeyRegex = /^$|^[0-9]{6,10}$/;

  const domainOf = (address) => (String(address).includes('@') ? hostOf(address) : '');
  const bare = (number) => String(number).replace(/(@[^;:?\s]*).*$/, '$1');

  return {
    domain: domains[0],
    meetingId: (value) => meetingIdRegex.test(String(value)),
    passcode: (value) => passcodeRegex.test(String(value)),
    hostKey: (value) => hostKeyRegex.test(String(value)),
    isZoom: (number) => zoomRegex.test(bare(number)),
    hasHostKeyForm(number) {
      const match = zoomRegex.exec(bare(number));
      if (!match) {
        return false;
      }
      const fields = match[1].split('.');
      return fields.length === 4 && /^[0-9]{6,10}$/.test(fields[3]);
    },
    isZoomDomain: (address) => domains.includes(domainOf(address))
  };
}


function createPrompts({ log }) {
  const open = new Map();     // FeedbackId -> 'input' | 'choice'
  const touched = new Map();  // FeedbackId -> when it was shown or answered (ms)

  function playError() {
    if (config.errorSound !== true) {
      return Promise.resolve();
    }
    return attempt('playError()', 'Playing the error sound', () => withTimeout(xapi.Command.Audio.Sound.Play({ Sound: 'Binding' }), COMMAND_TIMEOUT_MS, 'Audio Sound Play'));
  }

  async function input({ id, title, text, placeholder, submit, type, duration = 0, error = false }) {
    if (error) {
      await playError();
    }
    touched.set(id, Date.now());
    open.set(id, 'input');
    const shown = await attempt('input()', `Showing the input "${id}"`, () => withTimeout(xapi.Command.UserInterface.Message.TextInput.Display({
      Title: title,
      Text: text,
      Placeholder: placeholder,
      SubmitText: submit,
      FeedbackId: id,
      InputType: type,
      KeyboardState: 'Open',
      Duration: duration
    }), COMMAND_TIMEOUT_MS, 'TextInput Display').then(() => true));
    touched.set(id, Date.now());
    if (!shown) {
      open.delete(id);
    }
    return Boolean(shown);
  }

  async function choice({ id, title, text, options, duration = 0 }) {
    touched.set(id, Date.now());
    open.set(id, 'choice');
    const args = { Title: title, Text: text, FeedbackId: id, ...(duration > 0 ? { Duration: duration } : {}) };
    options.forEach((option, i) => { args[`Option.${i + 1}`] = option; });
    const shown = await attempt('choice()', `Showing the prompt "${id}"`, () => withTimeout(
      xapi.Command.UserInterface.Message.Prompt.Display(args), COMMAND_TIMEOUT_MS, 'Prompt Display').then(() => true));
    touched.set(id, Date.now());
    if (!shown) {
      open.delete(id);
    }
    return Boolean(shown);
  }

  function answered(id) {
    touched.set(id, Date.now());
    open.delete(id);
  }

  function dismissed(id) {
    const at = touched.get(id);
    if (at !== undefined && Date.now() - at < CLEAR_ECHO_MS) {
      return false;
    }
    open.delete(id);
    return true;
  }

  async function clearAll() {
    const shown = [...open.entries()];
    open.clear();
    for (const [id, kind] of shown) {
      touched.set(id, Date.now());
      await attempt('clearAll()', `Clearing "${id}"`, () => withTimeout(kind === 'input'
        ? xapi.Command.UserInterface.Message.TextInput.Clear({ FeedbackId: id })
        : xapi.Command.UserInterface.Message.Prompt.Clear({ FeedbackId: id }), COMMAND_TIMEOUT_MS, 'Clear'));
    }
    if (shown.length > 0) {
      log.debug(`${shown.length} input(s) taken down`);
    }
  }

  return { input, choice, answered, dismissed, clearAll };
}


function zoomDialString({ meetingId, passcode = '', options = '', hostKey = '', domain }) {
  const fields = [meetingId, passcode, options, hostKey];
  let last = fields.length - 1;
  while (last > 0 && fields[last] === '') {
    last--;
  }
  return `${fields.slice(0, last + 1).join('.')}@${domain}`;
}

function advancedCodes(selected, dual) {
  const names = [];
  let codes = '';
  for (const option of ADVANCED) {
    if (option.dual ? dual === true : selected && selected[option.key] === true) {
      names.push(option.key);
      codes += option.code;
    }
  }
  return { codes, names };
}

async function dualScreenOn() {
  if (config.dualScreen === 'On') {
    return true;
  }
  if (config.dualScreen === 'Off') {
    return false;
  }
  const connected = async (n) => attempt('dualScreenOn()', `Reading Status Video Output Connector ${n} Connected`, () => withTimeout(
    xapi.Status.Video.Output.Connector[n].Connected.get(), COMMAND_TIMEOUT_MS, `Status Video Output Connector ${n} Connected`));
  const first = await connected(1);
  const second = await connected(2);
  return first === 'True' && second === 'True';
}

function createDialer({ join, rules, i18n, log, history }) {
  const t = i18n.t;
  let hostCallId;
  let dialledCallId;

  const showAlert$1 = (text) => showAlert(t('alertTitle'), text, ALERT_SECONDS, 'showAlert()');

  function showConnecting(meetingId, host) {
    return attempt('showConnecting()', 'Showing the connecting prompt', () => withTimeout(xapi.Command.UserInterface.Message.Prompt.Display({
      Title: t('connectingTitle'),
      Text: t(host ? 'connectingHost' : 'connectingParticipant', { id: meetingId }),
      FeedbackId: FB.connecting,
      Duration: host ? CONNECT_HOST_SECONDS : CONNECT_PARTICIPANT_SECONDS,
      'Option.1': t('close')
    }), COMMAND_TIMEOUT_MS, 'Prompt Display'));
  }

  function clearConnecting() {
    return attempt('clearConnecting()', 'Clearing the connecting prompt', () => withTimeout(xapi.Command.UserInterface.Message.Prompt.Clear({
      FeedbackId: FB.connecting
    }), COMMAND_TIMEOUT_MS, 'Prompt Clear'));
  }

  async function connect({ meetingId, passcode, hostKey, host }) {
    if (!rules.meetingId(meetingId) || !rules.passcode(passcode) || (host && !rules.hostKey(hostKey))) {
      log.warn({ 'Message': 'An entry is not valid, nothing is dialled', 'Associated_Function': 'connect()' });
      return false;
    }
    const dual = await dualScreenOn();
    const { codes, names } = advancedCodes(config.advancedOptions, dual);
    const historyBefore = config.clearCallHistory ? await history.newest() : undefined;
    const number = zoomDialString({ meetingId, passcode, options: codes, hostKey: host ? hostKey : '', domain: rules.domain });
    log.info({ 'Message': `Dialling a Zoom meeting as ${host ? 'host' : 'participant'}`, 'Advanced_Options': names, 'Associated_Function': 'connect()' });
    const asHost = host && hostKey !== '';
    let result;
    let settled = false;
    try {
      result = await join.dial({
        number,
        onConnected: (callId) => {
          dialledCallId = String(callId);
          if (asHost) {
            hostCallId = String(callId);
          }
          settled = true;
          clearConnecting();
        },
        onFailed: (reason, cause) => {
          if (reason === 'refused') {
            return;
          }
          settled = true;
          clearConnecting();
          hostCallId = undefined;
          dialledCallId = undefined;
          if (config.clearCallHistory) {
            history.clear(historyBefore, number);
          }
          const byUser = reason === 'disconnected' && cause && cause.CauseType === 'LocalDisconnect';
          log[byUser ? 'info' : 'warn']({ ...failureFields(reason, cause), 'Message': 'The call could not be set up', 'Associated_Function': 'connect()' });
          if (byUser) {
            return;
          }
          showAlert$1(t('dialFailed'));
        }
      });
    } catch (e) {
      if (e && e.code === 'DIAL_BUSY') {
        log.info('A dial was ignored: another call is still being connected');
        await showAlert$1(t('dialBusy'));
        return false;
      }
      throw e;
    }
    if (!result.ok) {
      await showAlert$1(t('dialFailed'));
      return false;
    }
    if (result.callId !== undefined) {
      dialledCallId = result.callId;
    }
    if (asHost && result.callId !== undefined) {
      hostCallId = result.callId;
    } else if (!asHost) {
      hostCallId = undefined;
    }
    if (!result.ended && !settled) {
      await showConnecting(meetingId, host);
    }
    return true;
  }

  return {
    connect, showAlert: showAlert$1,
    isHostCall: (callId) => hostCallId !== undefined && String(callId) === hostCallId,
    isOwnCall: (callId) => dialledCallId !== undefined && String(callId) === dialledCallId
  };
}


const empty = () => ({ meetingId: '', passcode: '', hostKey: '', role: ROLE_PARTICIPANT });
const FIELD_OF = { [FB.meetingId]: 'meetingId', [FB.passcode]: 'passcode', [FB.hostKey]: 'hostKey' };

function createForm({ prompts, rules, dialer, i18n, log, onChange, onReset = () => {} }) {
  const t = i18n.t;
  let data = empty();
  let step = 'idle';
  let back = false;
  let timer;
  let dialing = false;
  let choices = {};

  const prompting = () => config.style === 'prompts';
  const submitText = () => t(prompting() ? 'next' : 'enter');
  const isActive = () => step !== 'idle' || data.meetingId !== '' || data.passcode !== '' || data.hostKey !== '' || data.role !== ROLE_PARTICIPANT;

  function touch() {
    clearTimeout(timer);
    timer = undefined;
    if (isActive()) {
      timer = setTimeout(() => {
        timer = undefined;
        log.info('The form was cleared: no input for a while');
        reset();
      }, config.formTimeoutSeconds * 1000);
    }
  }

  function changed() {
    touch();
    onChange();
  }

  async function reset() {
    onReset();
    data = empty();
    step = 'idle';
    back = false;
    choices = {};
    touch();
    onChange();
    await prompts.clearAll();
  }

  const digits = () => ({ min: config.meetingIdDigits.min, max: config.meetingIdDigits.max });

  function askMeetingId({ missing = false, error = false } = {}) {
    step = 'meetingId';
    touch();
    const vars = { ...digits(), submit: submitText() };
    const flavor = config.additionalFlavorText !== '' ? `<p>${config.additionalFlavorText}` : '';
    return prompts.input({
      id: FB.meetingId,
      title: t(missing && !error ? 'meetingIdMissingTitle' : 'joinTitle'),
      text: error ? t('meetingIdError', vars) : t(missing ? 'meetingIdMissingText' : 'meetingIdText', vars) + flavor,
      placeholder: t('meetingIdPlaceholder', vars),
      submit: vars.submit,
      type: 'Numeric',
      error
    });
  }

  function askPasscode({ error = false } = {}) {
    step = 'passcode';
    touch();
    return prompts.input({
      id: FB.passcode,
      title: t('passcodeTitle'),
      text: error ? t('passcodeError') : t('passcodeText', { id: data.meetingId === '' ? '-' : data.meetingId }),
      placeholder: t('passcodePlaceholder'),
      submit: submitText(),
      type: config.passcodeRule === 'alphanumeric' ? 'SingleLine' : 'Numeric',
      error
    });
  }

  function askHostKey({ error = false } = {}) {
    step = 'hostKey';
    touch();
    return prompts.input({
      id: FB.hostKey,
      title: t('hostKeyTitle'),
      text: error ? t('hostKeyError') : t('hostKeyText', { id: data.meetingId === '' ? '-' : data.meetingId }),
      placeholder: t('hostKeyPlaceholder'),
      submit: submitText(),
      type: 'PIN',
      error
    });
  }

  function showChoice(id, keys, texts, title, text) {
    step = id === FB.role ? 'role' : (id === FB.confirm ? 'confirm' : 'missingPasscode');
    choices[id] = keys;
    touch();
    return prompts.choice({ id, title, text, options: texts });
  }

  function askRole() {
    return showChoice(FB.role, [ROLE_PARTICIPANT, ROLE_HOST, 'dismiss'],
      [t('roleParticipant'), t('roleHost'), t('dismiss')], t('roleTitle'), t('roleText', { id: data.meetingId }));
  }

  function askConfirm() {
    const host = data.role === ROLE_HOST;
    const keys = ['connect', 'meetingId', 'passcode'];
    const texts = [t('confirmConnect'), t('confirmChangeId'), t('confirmChangePasscode')];
    if (host) {
      keys.push('hostKey');
      texts.push(t('confirmChangeHostKey'));
    }
    keys.push('dismiss');
    texts.push(t('dismiss'));
    const vars = {
      id: data.meetingId,
      role: t(host ? 'roleHost' : 'roleParticipant'),
      passcode: data.passcode === '' ? '-' : maskSecret(data.passcode),
      hostKey: data.hostKey === '' ? '-' : maskSecret(data.hostKey)
    };
    return showChoice(FB.confirm, keys, texts, t('confirmTitle'), t(host ? 'confirmTextHost' : 'confirmText', vars));
  }

  function askMissingPasscode() {
    return showChoice(FB.missingPasscode, ['enter', 'join', 'dismiss'],
      [t('missingPasscodeEnter'), t('missingPasscodeJoin'), t('dismiss')], t('missingPasscodeTitle'), t('missingPasscodeText'));
  }

  async function dial() {
    if (dialing) {
      return;
    }
    dialing = true;
    step = 'idle';
    try {
      if (!rules.meetingId(data.meetingId) || !rules.passcode(data.passcode) || !rules.hostKey(data.hostKey)) {
        log.warn({ 'Message': 'The form holds an entry that is not valid, nothing is dialled', 'Associated_Function': 'dial()' });
        return;
      }
      const ok = await dialer.connect({ meetingId: data.meetingId, passcode: data.passcode, hostKey: data.hostKey, host: data.role === ROLE_HOST });
      if (ok) {
        await reset();
      }
    } finally {
      dialing = false;
    }
  }

  function connect() {
    if (data.meetingId === '') {
      return askMeetingId({ missing: true });
    }
    if (data.passcode === '') {
      return askMissingPasscode();
    }
    return dial();
  }

  function afterEntry(field) {
    if (!prompting()) {
      return undefined;
    }
    if (back) {
      back = false;
      return askConfirm();
    }
    if (field === 'meetingId') {
      return askRole();
    }
    if (field === 'passcode') {
      return data.role === ROLE_HOST ? askHostKey() : askConfirm();
    }
    return askConfirm();
  }

  const validators = {
    meetingId: (value) => rules.meetingId(value),
    passcode: (value) => rules.passcode(value),
    hostKey: (value) => rules.hostKey(value)
  };
  const questions = { meetingId: askMeetingId, passcode: askPasscode, hostKey: askHostKey };

  async function onInput(feedbackId, text) {
    const field = hasOwn(FIELD_OF, feedbackId) ? FIELD_OF[feedbackId] : undefined;
    if (field === undefined) {
      return false;
    }
    prompts.answered(feedbackId);
    if (step !== field) {
      return true;
    }
    const value = text === undefined || text === null ? '' : String(text);
    if (!validators[field](value)) {
      await questions[field]({ error: true });
      return true;
    }
    data[field] = value;
    if (field === 'hostKey') {
      data.role = ROLE_HOST;
    }
    step = 'idle';
    changed();
    await afterEntry(field);
    return true;
  }

  function onClear(feedbackId) {
    const field = hasOwn(FIELD_OF, feedbackId) ? FIELD_OF[feedbackId] : undefined;
    if (field === undefined) {
      return false;
    }
    if (!prompts.dismissed(feedbackId)) {
      return true;
    }
    if (step === field) {
      step = 'idle';
      back = false;
    }
    if (field === 'hostKey') {
      data.role = ROLE_PARTICIPANT;
      data.hostKey = '';
    }
    changed();
    return true;
  }

  async function onChoice(feedbackId, optionId) {
    if (![FB.role, FB.confirm, FB.missingPasscode].includes(feedbackId)) {
      return false;
    }
    prompts.answered(feedbackId);
    const keys = choices[feedbackId];
    delete choices[feedbackId];
    const key = keys && keys[Number(optionId) - 1];
    if (key === undefined || step === 'idle') {
      return true;
    }
    if (feedbackId === FB.role) {
      if (key === 'dismiss') {
        step = 'idle';
        return true;
      }
      data.role = key;
      if (key === ROLE_PARTICIPANT) {
        data.hostKey = '';
      }
      changed();
      await askPasscode();
    } else if (feedbackId === FB.confirm) {
      if (key === 'connect') {
        await dial();
      } else if (key === 'dismiss') {
        step = 'idle';
      } else {
        back = true;
        await questions[key]();
      }
    } else if (key === 'enter') {
      await askPasscode();
    } else if (key === 'join') {
      await dial();
    } else {
      step = 'idle';
    }
    return true;
  }

  async function start() {
    await reset();
    await askMeetingId();
  }

  function setRole(role) {
    if (role === ROLE_HOST) {
      return askHostKey();
    }
    if (role === ROLE_PARTICIPANT) {
      data.role = ROLE_PARTICIPANT;
      data.hostKey = '';
      changed();
    }
    return undefined;
  }

  return {
    get: () => ({ ...data }),
    onInput,
    onClear,
    onChoice,
    start,
    connect,
    setRole,
    askMeetingId: () => askMeetingId(),
    askPasscode: () => askPasscode(),
    touch,
    reset
  };
}


const PERSONAL_INPUT_SECONDS = 120;
const emptyRoom = () => ({ meetingId: '', passcode: '', hostKey: '' });

function createPersonal({ storage, prompts, rules, dialer, gate, i18n, log, onChange, onAsk }) {
  const t = i18n.t;
  let room = emptyRoom();
  let loaded = false;
  const armed = new Set();
  let clearing = false;
  let clearTimer;

  const fields = {
    meetingId: { fb: FB.personalMeetingId, title: 'personalIdTitle', text: 'personalIdText', placeholder: 'meetingIdPlaceholder', error: 'meetingIdError', valid: rules.meetingId, type: () => 'Numeric' },
    passcode: { fb: FB.personalPasscode, title: 'personalPasscodeTitle', text: 'personalPasscodeText', placeholder: 'passcodePlaceholder', error: 'passcodeError', valid: rules.passcode, type: () => (config.passcodeRule === 'alphanumeric' ? 'SingleLine' : 'Numeric') },
    hostKey: { fb: FB.personalHostKey, title: 'personalHostKeyTitle', text: 'personalHostKeyText', placeholder: 'hostKeyPlaceholder', error: 'hostKeyError', valid: rules.hostKey, type: () => 'PIN' }
  };
  const fieldOf = (feedbackId) => Object.keys(fields).find((name) => fields[name].fb === feedbackId);

  function normalize(value) {
    const next = emptyRoom();
    if (isPlainObject(value)) {
      for (const name of Object.keys(next)) {
        if (typeof value[name] === 'string' && fields[name].valid(value[name])) {
          next[name] = value[name];
        }
      }
    }
    return next;
  }

  async function load() {
    try {
      room = normalize(await storage.read(PERSONAL_KEY));
      loaded = true;
    } catch (e) {
      room = emptyRoom();
      loaded = Boolean(e && e.code === 'NOT_FOUND');
      if (!loaded) {
        log.error({ 'Error': e, 'Message': 'The personal room cannot be read from the storage', 'Associated_Function': 'load()' });
      }
    }
    onChange();
  }

  async function save(next) {
    try {
      await storage.write(PERSONAL_KEY, next);
    } catch (e) {
      log.error({ 'Error': e, 'Message': 'The personal room cannot be stored', 'Associated_Function': 'save()' });
      await dialer.showAlert(t('storeFailed'));
      return false;
    }
    room = next === null ? emptyRoom() : next;
    onChange();
    return true;
  }

  const allowed = () => (gate ? gate.request({ fresh: true }) : Promise.resolve(true));

  function ask(name, error = false) {
    onAsk();
    const field = fields[name];
    const vars = { submit: t('save'), ...config.meetingIdDigits };
    return prompts.input({
      id: field.fb,
      title: t(field.title),
      text: error ? t(field.error, vars) : t(field.text, vars),
      placeholder: t(field.placeholder, vars),
      submit: vars.submit,
      type: field.type(),
      duration: PERSONAL_INPUT_SECONDS,
      error
    });
  }

  function disarm() {
    armed.clear();
    clearing = false;
    clearTimeout(clearTimer);
  }

  async function store(name) {
    if (!await allowed()) {
      return;
    }
    armed.add(name);
    await ask(name);
  }

  async function clear() {
    if (!await allowed()) {
      return;
    }
    onAsk();
    clearing = await prompts.choice({
      id: FB.personalClear, title: t('personalClearTitle'), text: t('personalClearText'), options: [t('dismiss'), t('optionDelete')],
      duration: PERSONAL_INPUT_SECONDS
    });
    clearTimeout(clearTimer);
    clearTimer = setTimeout(() => { clearing = false; }, PERSONAL_INPUT_SECONDS * 1000);
  }

  async function onChoice(feedbackId, optionId) {
    if (feedbackId !== FB.personalClear) {
      return false;
    }
    prompts.answered(feedbackId);
    const asked = clearing;
    clearing = false;
    if (asked && String(optionId) === '2') {
      await save(null);
    }
    return true;
  }

  async function startRoom() {
    if (!await allowed()) {
      return;
    }
    if (!loaded) {
      await load();
    }
    if (room.meetingId === '') {
      await dialer.showAlert(t('personalNotSet'));
      return;
    }
    await dialer.connect({ ...room, host: true });
  }

  async function onInput(feedbackId, text) {
    const name = fieldOf(feedbackId);
    if (name === undefined) {
      return false;
    }
    prompts.answered(feedbackId);
    if (!armed.has(name)) {
      return true;
    }
    const value = text === undefined || text === null ? '' : String(text);
    if (!fields[name].valid(value)) {
      await ask(name, true);
      return true;
    }
    if (!loaded) {
      await load();
    }
    if (!loaded) {
      await dialer.showAlert(t('storeFailed'));
      return true;
    }
    armed.delete(name);
    await save({ ...room, [name]: value });
    return true;
  }

  function onClear(feedbackId) {
    const name = fieldOf(feedbackId);
    if (name === undefined) {
      return false;
    }
    if (prompts.dismissed(feedbackId)) {
      armed.delete(name);
    }
    return true;
  }

  function info() {
    return {
      id: room.meetingId === '' ? t('personalIdNotSet') : room.meetingId,
      passcode: t(room.passcode === '' ? 'notSet' : 'set'),
      hostKey: t(room.hostKey === '' ? 'notSet' : 'set')
    };
  }

  const emptyInfo = () => ({ id: t('personalIdNotSet'), passcode: t('notSet'), hostKey: t('notSet') });

  return { load, store, clear, disarm, startRoom, onInput, onClear, onChoice, info, emptyInfo, isSet: () => room.meetingId !== '' };
}

const PANEL_ORDER = {
  JOIN_ZOOM: 2,
  ZOOM_TOOLS: 1};


function createUi({ kit, widgets, storage, i18n, log, form, personal }) {
  const t = i18n.t;
  const prompting = () => config.style === 'prompts';
  const personalOn = () => config.personal.enabled === true;
  let ready = false;
  let installing = Promise.resolve();
  let ownPageOpen = false;
  let dirty = false;

  function buildXml() {
    const pages = [];
    if (!prompting()) {
      const digits = config.meetingIdDigits;
      pages.push(kit.page({
        id: PAGE_JOIN,
        name: t('pageJoin'),
        rows: [
          kit.row({
            name: t('rowMeetingId'),
            widgets: [kit.text({ id: W.meetingId, text: t('meetingIdEmpty', digits), size: 3, align: 'left' }), kit.button({ id: W.meetingIdEnter, text: t('enter'), size: 1 })]
          }),
          kit.row({
            name: t('rowPasscode'),
            widgets: [kit.text({ id: W.passcode, text: t('passcodeEmpty'), size: 3, align: 'left' }), kit.button({ id: W.passcodeEnter, text: t('enter'), size: 1 })]
          }),
          kit.row({
            name: t('rowRole'),
            widgets: [kit.groupButton({ id: W.role, options: [{ key: ROLE_PARTICIPANT, name: t('roleParticipant') }, { key: ROLE_HOST, name: t('roleHost') }] })]
          }),
          kit.row({ name: t('rowHostKey'), widgets: [kit.text({ id: W.hostKey, text: t('hostKeyEmpty'), size: 4, align: 'center' })] }),
          kit.row({ widgets: [kit.button({ id: W.connect, text: t('connect'), size: 4 })] })
        ]
      }));
      if (personalOn()) {
        pages.push(kit.page({
          id: PAGE_PERSONAL,
          name: t('pagePersonal'),
          rows: [
            kit.row({ name: t('rowPersonalStart'), widgets: [kit.button({ id: W.personalStart, text: t('personalStart'), size: 4 })] }),
            kit.row({
              name: t('rowPersonalStatus'),
              widgets: [kit.text({ id: W.personalInfo, text: t('personalInfo', personal.emptyInfo()), size: 4, fontSize: 'small', align: 'center' })]
            }),
            kit.row({
              name: t('rowPersonalUpdate'),
              widgets: [kit.button({ id: W.storeMeetingId, text: t('storeMeetingId'), size: 2 }), kit.button({ id: W.storePasscode, text: t('storePasscode'), size: 2 })]
            }),
            kit.row({
              widgets: [kit.button({ id: W.storeHostKey, text: t('storeHostKey'), size: 2 }), kit.button({ id: W.personalClear, text: t('personalClear'), size: 2 })]
            })
          ]
        }));
      }
    }
    return kit.panel({ id: PANEL_JOIN, name: t('panelName'), location: config.location, icon: config.icon, order: PANEL_ORDER.JOIN_ZOOM, pages });
  }

  async function sync() {
    if (!ready || prompting()) {
      return;
    }
    const data = form.get();
    await Promise.all([
      widgets.set(W.meetingId, data.meetingId === '' ? t('meetingIdEmpty', config.meetingIdDigits) : t('meetingIdValue', { id: data.meetingId })),
      widgets.set(W.passcode, data.passcode === '' ? t('passcodeEmpty') : t('passcodeValue', { value: maskSecret(data.passcode) })),
      widgets.set(W.hostKey, data.hostKey === '' ? t('hostKeyEmpty') : t('hostKeyValue', { value: maskSecret(data.hostKey) })),
      widgets.set(W.role, data.role),
      personalOn() ? widgets.set(W.personalInfo, t('personalInfo', personal.info())) : undefined
    ]);
  }

  const syncSoon = () => {
    sync().catch((e) => log.error({ 'Error': e, 'Message': 'Updating the widgets failed', 'Associated_Function': 'sync()' }));
  };

  async function install() {
    const result = await installPanel({ id: PANEL_JOIN, xml: buildXml(), storage, log });
    if (result.saved) {
      widgets.reset();
    }
    ready = result.ok;
    await sync();
  }

  function rebuild() {
    if (ownPageOpen) {
      dirty = true;
      return Promise.resolve();
    }
    dirty = false;
    installing = installing.then(install).catch((e) => {
      log.error({ 'Error': e, 'Message': 'Saving the panel failed', 'Associated_Function': 'rebuild()' });
    });
    return installing;
  }

  const released = (handler) => (event) => (event.Type === 'released' ? handler(event) : undefined);

  function registerHandlers() {
    widgets.onPanel(PANEL_JOIN, () => (prompting() ? form.start() : syncSoon()));
    widgets.on(W.meetingIdEnter, released(() => form.askMeetingId()));
    widgets.on(W.passcodeEnter, released(() => form.askPasscode()));
    widgets.on(W.role, released((event) => form.setRole(event.Value)));
    widgets.on(W.connect, released(() => form.connect()));
    widgets.on(W.storeMeetingId, released(() => (personalOn() ? personal.store('meetingId') : undefined)));
    widgets.on(W.storePasscode, released(() => (personalOn() ? personal.store('passcode') : undefined)));
    widgets.on(W.storeHostKey, released(() => (personalOn() ? personal.store('hostKey') : undefined)));
    widgets.on(W.personalStart, released(() => (personalOn() ? personal.startRoom() : undefined)));
    widgets.on(W.personalClear, released(() => (personalOn() ? personal.clear() : undefined)));
  }

  const listenEvent = (path, handler) => listen(xapi.Event, path, handler, log);

  async function start() {
    listenEvent(['UserInterface', 'Extensions', 'Event', 'PageOpened'], (event) => {
      ownPageOpen = Boolean(event) && OWN_PAGES.includes(event.PageId);
      if (ownPageOpen) {
        syncSoon();
      } else if (dirty) {
        rebuild();
      }
    });
    listenEvent(['UserInterface', 'Extensions', 'Event', 'PageClosed'], (event) => {
      if (event && OWN_PAGES.includes(event.PageId)) {
        ownPageOpen = false;
        if (dirty) {
          rebuild();
        }
      }
    });
    i18n.onChange(() => rebuild());
    await rebuild();
  }

  return { registerHandlers, start, sync: syncSoon };
}


const PAGE_TEXTS = { host: 'toolsPageHost', general: 'toolsPageGeneral', video: 'toolsPageVideo' };

function createTools({ join, rules, dialer, history, kit, widgets, storage, i18n, log }) {
  const t = i18n.t;
  const zoomCalls = new Map();
  let current;
  let asked;
  let chain = Promise.resolve();

  function toolWidget(tool) {
    const id = toolWidgetId(tool.name);
    if (tool.icon) {
      return kit.iconButton({ id, icon: tool.icon, size: tool.size });
    }
    if (tool.label) {
      return kit.text({ id, text: t(tool.label), size: tool.size, align: 'center' });
    }
    return kit.button({ id, text: t(tool.text), size: tool.size });
  }

  function rowsOf(tools) {
    const groups = [];
    for (const tool of tools) {
      const last = groups[groups.length - 1];
      if (tool.row !== undefined && last && last.row === tool.row) {
        last.tools.push(tool);
      } else {
        groups.push({ row: tool.row, tools: [tool] });
      }
    }
    return groups.map((group) => kit.row({ widgets: group.tools.map(toolWidget) }));
  }

  function buildXml(host) {
    const role = host ? 'host' : 'participant';
    const shown = TOOLS.filter((tool) => tool.only === undefined || tool.only === role);
    const pages = Object.keys(PAGE_TEXTS).map((page) => {
      const tools = shown.filter((tool) => tool.page === page);
      return tools.length === 0 ? '' : kit.page({ id: TOOL_PAGES[page], name: t(PAGE_TEXTS[page]), rows: rowsOf(tools) });
    });
    return kit.panel({ id: PANEL_TOOLS, name: t('toolsPanelName'), location: 'CallControls', icon: 'Sliders', order: PANEL_ORDER.ZOOM_TOOLS, pages });
  }

  function queue(task, what) {
    chain = chain.then(task).catch((e) => {
      log.error({ 'Error': e, 'Message': `${what} failed`, 'Associated_Function': 'createTools()' });
    });
    return chain;
  }

  function show() {
    return queue(async () => {
      const entry = zoomCalls.get(current);
      if (!entry) {
        return;
      }
      const result = await installPanel({ id: PANEL_TOOLS, xml: buildXml(entry.host), storage, log });
      if (result.saved) {
        widgets.reset();
      }
    }, 'Saving the panel of the Zoom controls');
  }

  function hide() {
    return queue(async () => {
      if (zoomCalls.size === 0 && await removePanel(PANEL_TOOLS)) {
        widgets.reset();
      }
    }, 'Removing the panel of the Zoom controls');
  }

  const playKeyTone = () => attempt('playKeyTone()', 'Playing the key tone', () => withTimeout(
    xapi.Command.Audio.Sound.Play({ Sound: 'KeyTone' }), COMMAND_TIMEOUT_MS, 'Audio Sound Play'));

  async function lowerVolume() {
    const volume = Number(await withTimeout(xapi.Status.Audio.Volume.get(), COMMAND_TIMEOUT_MS, 'Status Audio Volume'));
    if (!Number.isFinite(volume) || config.softenVolume >= volume) {
      return undefined;
    }
    await sleep(SOFTEN_GAP_MS);
    await withTimeout(xapi.Command.Audio.Volume.Set({ Level: config.softenVolume }), COMMAND_TIMEOUT_MS, 'Audio Volume Set');
    await sleep(SOFTEN_GAP_MS);
    return { restore: volume };
  }

  async function restoreVolume(context) {
    if (context && context.restore !== undefined) {
      await sleep(SOFTEN_GAP_MS);
      await withTimeout(xapi.Command.Audio.Volume.Set({ Level: context.restore }), COMMAND_TIMEOUT_MS, 'Audio Volume Set');
    }
  }

  function sendCode(code) {
    if (current === undefined) {
      return Promise.resolve(false);
    }
    const sequence = `*${code}`;
    switch (config.dtmfFeedback) {
      case 'On':
        return join.sendDtmf(current, sequence);
      case 'Tone':
        return join.sendDtmf(current, sequence, { feedback: 'Silent', before: playKeyTone });
      case 'Soften':
        return join.sendDtmf(current, sequence, { before: lowerVolume, after: restoreVolume });
      default:
        return join.sendDtmf(current, sequence, { feedback: 'Silent' });
    }
  }

  async function askEnd(code) {
    const call = current;
    if (call === undefined) {
      return;
    }
    const shown = await attempt('askEnd()', 'Asking before the meeting ends', () => withTimeout(xapi.Command.UserInterface.Message.Prompt.Display({
      Title: t('endMeetingTitle'),
      Text: t('endMeetingText'),
      FeedbackId: FB.endMeeting,
      Duration: END_MEETING_SECONDS,
      'Option.1': t('endMeetingKeep'),
      'Option.2': t('endMeetingEnd')
    }), COMMAND_TIMEOUT_MS, 'Prompt Display').then(() => true));
    asked = shown ? { call, code } : undefined;
  }

  function onChoice(feedbackId, optionId) {
    if (feedbackId !== FB.endMeeting) {
      return undefined;
    }
    const question = asked;
    asked = undefined;
    return question && String(optionId) === '2' && question.call === current ? sendCode(question.code) : undefined;
  }

  function onConnected(call) {
    const before = config.clearCallHistory ? history.newest() : undefined;
    zoomCalls.set(call.callId, { host: dialer.isHostCall(call.callId) || rules.hasHostKeyForm(call.remoteNumber), before, address: call.remoteNumber });
    current = call.callId;
    log.info(`A Zoom call connected as ${zoomCalls.get(call.callId).host ? 'host' : 'participant'}`);
    if (config.dtmfTools) {
      show();
    }
  }

  function onDisconnected(call) {
    const ended = zoomCalls.get(call.callId);
    zoomCalls.delete(call.callId);
    if (current === call.callId) {
      current = [...zoomCalls.keys()].pop();
    }
    if (config.dtmfTools) {
      if (zoomCalls.size === 0) {
        hide();
      } else {
        show();
      }
    }
    if (config.clearCallHistory) {
      Promise.resolve(ended && ended.before).then((before) => history.clear(before, ended ? ended.address : call.remoteNumber));
    }
  }

  async function start() {
    for (const tool of TOOLS) {
      if (tool.code !== undefined) {
        widgets.on(toolWidgetId(tool.name), (event) => {
          if (event.Type !== 'released') {
            return undefined;
          }
          return tool.confirm ? askEnd(tool.code) : sendCode(tool.code);
        });
      }
    }
    join.watchCalls({ match: (number, callId) => rules.isZoom(number) || dialer.isOwnCall(callId), onConnected, onDisconnected });
    await join.refresh();
    await chain;
    if (zoomCalls.size === 0 && (await listPanelIds()).includes(PANEL_TOOLS)) {
      await hide();
    }
  }

  return { start, onChoice };
}


const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function decodeBase64(text) {
  if (typeof text !== 'string') {
    return undefined;
  }
  const clean = text.replace(/=+$/, '');
  if (!/^[A-Za-z0-9+/]*$/.test(clean) || clean.length % 4 === 1) {
    return undefined;
  }
  let out = '';
  let bits = 0;
  let acc = 0;
  for (const ch of clean) {
    acc = (acc << 6) | ALPHABET.indexOf(ch);
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out += String.fromCharCode((acc >> bits) & 0xff);
      acc &= (1 << bits) - 1;
    }
  }
  return out;
}

function readLegacyRoom(store, scriptName) {
  if (!isPlainObject(store) || !hasOwn(store, scriptName) || !isPlainObject(store[scriptName])) {
    return undefined;
  }
  const entry = store[scriptName];
  if (!hasOwn(entry, LEGACY_KEYS.info) || !isPlainObject(entry[LEGACY_KEYS.info])) {
    return undefined;
  }
  const info = entry[LEGACY_KEYS.info];
  const field = (key) => {
    const decoded = hasOwn(info, key) ? decodeBase64(info[key]) : undefined;
    return decoded === undefined ? '' : decoded;
  };
  return { meetingId: field(LEGACY_KEYS.meetingId), passcode: field(LEGACY_KEYS.passcode), hostKey: field(LEGACY_KEYS.hostKey) };
}

async function readLegacyStore(log) {
  try {
    const answer = await withTimeout(xapi.Command.Macros.Macro.Get({ Name: LEGACY_STORAGE_MACRO, Content: 'True' }), COMMAND_TIMEOUT_MS, `Macros Macro Get ${LEGACY_STORAGE_MACRO}`);
    const found = [].concat((answer && answer.Macro) || [])[0];
    return { read: true, store: found && typeof found.Content === 'string' ? parseStore(found.Content, LEGACY_STORAGE_MACRO) : undefined };
  } catch (e) {
    log.debug({ 'Error': e, 'Message': `${LEGACY_STORAGE_MACRO} cannot be read, nothing is migrated`, 'Associated_Function': 'readLegacyStore()' });
    return { read: false, store: undefined };
  }
}

async function migrateLegacy({ storage, rules, log }) {
  if (config.personal.enabled !== true) {
    return;
  }
  const stored = async (key) => {
    try {
      return { value: await storage.read(key) };
    } catch (e) {
      if (e && e.code === 'NOT_FOUND') {
        return {};
      }
      throw e;
    }
  };
  try {
    if ((await stored(MIGRATED_KEY)).value !== undefined) {
      return;
    }
    const existing = (await stored(PERSONAL_KEY)).value;
    if (isPlainObject(existing) && typeof existing.meetingId === 'string' && existing.meetingId !== '') {
      await storage.write(MIGRATED_KEY, 'existing');
      return;
    }
    const scriptName = typeof config.legacyScriptName === 'string' && config.legacyScriptName !== '' ? config.legacyScriptName : LEGACY_SCRIPT_NAME;
    const { read, store } = await readLegacyStore(log);
    const legacy = readLegacyRoom(store, scriptName);
    if (!legacy || !rules.meetingId(legacy.meetingId)) {
      if (read) {
        await storage.write(MIGRATED_KEY, 'none');
      }
      return;
    }
    const room = {
      meetingId: legacy.meetingId,
      passcode: rules.passcode(legacy.passcode) ? legacy.passcode : '',
      hostKey: rules.hostKey(legacy.hostKey) ? legacy.hostKey : ''
    };
    await storage.write(PERSONAL_KEY, room);
    await storage.write(MIGRATED_KEY, 'legacy');
    log.info(`The personal room was copied from ${LEGACY_STORAGE_MACRO}, which is left unchanged`);
  } catch (e) {
    log.error({ 'Error': e, 'Message': 'Migrating the personal room from the legacy suite failed', 'Associated_Function': 'migrateLegacy()' });
  }
}

const removeLegacyPanel = (id) => attempt('removeLegacyPanel()', `Removing panel "${id}"`, async () => {
  await withTimeout(xapi.Command.UserInterface.Extensions.Panel.Remove({ PanelId: id }), COMMAND_TIMEOUT_MS, `Panel Remove ${id}`);
  return true;
}).then(Boolean);

async function handleLegacyPanels({ log }) {
  const found = (await listPanelIds()).filter((id) => LEGACY_PANEL_IDS.includes(id));
  if (found.length === 0) {
    return;
  }
  log.warn({
    'Message': `Panels of the legacy suite Join Zoom 4-1-1 are on the device (${found.join(', ')}). Deactivate its macros `
      + `(JoinZoom_Main_4-1-1, JoinZoom_Config_4-1-1, JoinZoom_JoinText_4-1-1), else they save their panels again when they start. `
      + 'removeLegacyPanels: true removes these panels',
    'Associated_Function': 'handleLegacyPanels()'
  });
  if (config.removeLegacyPanels !== true) {
    return;
  }
  for (const id of found) {
    if (await removeLegacyPanel(id)) {
      log.info(`The legacy panel "${id}" was removed`);
    }
  }
}

async function applyJoinWebex({ log }) {
  const wanted = config.joinWebexButton;
  if (wanted !== 'Auto' && wanted !== 'Hidden') {
    return;
  }
  const path = 'UserInterface Features Call JoinWebex';
  const current = await attempt('applyJoinWebex()', `Reading "${path}"`, () => withTimeout(configNode(path).get(), COMMAND_TIMEOUT_MS, `Config ${path}`));
  if (current === wanted) {
    return;
  }
  if (await attempt('applyJoinWebex()', `Setting "${path}" to "${wanted}"`, () => withTimeout(configNode(path).set(wanted).then(() => true), COMMAND_TIMEOUT_MS, `Config ${path}`))) {
    log.info(`"${path}" was set to ${wanted}`);
  }
}


const log = createLogger(macroName);

function checkConfig() {
  const whole = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;
  const warn = (message) => log.warn({ 'Message': message, 'Associated_Function': 'checkConfig()' });
  const oneOf = (key, allowed, fallback) => {
    if (!allowed.includes(config[key])) {
      warn(`${key} "${config[key]}" is not valid, '${fallback}' is used`);
      config[key] = fallback;
    }
  };
  const flag = (owner, key, fallback, name) => {
    if (typeof owner[key] !== 'boolean') {
      warn(`${name} must be true or false, ${fallback} is used`);
      owner[key] = fallback;
    }
  };

  if (!isHostname(config.sipDomain)) {
    warn(`sipDomain "${config.sipDomain}" is not a host name, 'zoomcrc.com' is used`);
    config.sipDomain = 'zoomcrc.com';
  }
  config.sipDomain = config.sipDomain.toLowerCase();
  if (Array.isArray(config.extraDomains)) {
    const valid = config.extraDomains.filter(isHostname).map((domain) => domain.toLowerCase());
    if (valid.length !== config.extraDomains.length) {
      warn('extraDomains may only hold host names, the others are left out');
    }
    config.extraDomains = valid;
  } else {
    warn('extraDomains must be a list of host names, none are used');
    config.extraDomains = [];
  }
  oneOf('style', ['panel', 'prompts'], 'panel');
  oneOf('location', LOCATIONS, 'HomeScreen');
  if (typeof config.icon !== 'string' || !/^[A-Za-z0-9_-]+$/.test(config.icon)) {
    warn(`icon "${config.icon}" is not valid, 'Handset' is used`);
    config.icon = 'Handset';
  }
  const digits = config.meetingIdDigits;
  if (!isPlainObject(digits) || !whole(digits.min, 1, MAX_MEETING_ID_DIGITS) || !whole(digits.max, 1, MAX_MEETING_ID_DIGITS) || digits.min > digits.max) {
    warn(`meetingIdDigits must be { min, max } of whole numbers from 1 to ${MAX_MEETING_ID_DIGITS} with min not above max, { min: 5, max: 40 } is used`);
    config.meetingIdDigits = { min: 5, max: 40 };
  }
  oneOf('passcodeRule', ['digits', 'alphanumeric'], 'digits');
  if (typeof config.additionalFlavorText !== 'string') {
    warn('additionalFlavorText must be a text, none is used');
    config.additionalFlavorText = '';
  } else if (config.additionalFlavorText.length > MAX_FLAVOR_TEXT) {
    warn(`additionalFlavorText has more than ${MAX_FLAVOR_TEXT} characters, it is cut`);
    config.additionalFlavorText = config.additionalFlavorText.slice(0, MAX_FLAVOR_TEXT);
  }
  flag(config, 'errorSound', true, 'errorSound');
  if (!whole(config.formTimeoutSeconds, 10, 86400)) {
    warn('formTimeoutSeconds must be a whole number from 10 to 86400, 300 is used');
    config.formTimeoutSeconds = 300;
  }
  const dual = String(config.dualScreen).toLowerCase();
  const dualName = { on: 'On', off: 'Off', auto: 'Auto' }[dual];
  if (dualName === undefined) {
    warn(`dualScreen "${config.dualScreen}" is not valid, 'Auto' is used`);
  }
  config.dualScreen = dualName || 'Auto';
  if (!isPlainObject(config.advancedOptions)) {
    warn('advancedOptions must be an object, the defaults are used');
    config.advancedOptions = {};
  }
  for (const option of ADVANCED.filter((entry) => !entry.dual)) {
    if (typeof config.advancedOptions[option.key] !== 'boolean') {
      if (config.advancedOptions[option.key] !== undefined) {
        warn(`advancedOptions.${option.key} must be true or false, ${option.on} is used`);
      }
      config.advancedOptions[option.key] = option.on;
    }
  }
  for (const key of Object.keys(config.advancedOptions)) {
    if (!ADVANCED.some((entry) => entry.key === key && !entry.dual)) {
      warn(key === 'enableDualStream'
        ? 'advancedOptions.enableDualStream is ignored: the option 308 follows dualScreen'
        : `advancedOptions.${key} is not an advanced option of Zoom, it is ignored`);
    }
  }
  flag(config, 'dtmfTools', true, 'dtmfTools');
  oneOf('dtmfFeedback', ['Off', 'On', 'Tone', 'Soften'], 'Off');
  if (!whole(config.softenVolume, 0, 100)) {
    warn('softenVolume must be a whole number from 0 to 100, 25 is used');
    config.softenVolume = 25;
  }
  flag(config, 'clearCallHistory', true, 'clearCallHistory');
  if (!isPlainObject(config.personal)) {
    warn('personal must be an object, the personal room is switched off');
    config.personal = { enabled: false, pin: '' };
  }
  flag(config.personal, 'enabled', false, 'personal.enabled');
  if (typeof config.personal.pin !== 'string') {
    if (config.personal.enabled) {
      log.error({ 'Message': "personal.pin must be a text like '1234'; the personal room is switched off", 'Associated_Function': 'checkConfig()' });
      config.personal.enabled = false;
    } else {
      warn('personal.pin must be a text, no PIN is used');
    }
    config.personal.pin = '';
  }
  if (config.personal.enabled && config.style === 'prompts') {
    warn("The personal room page exists only with style 'panel'");
  }
  oneOf('language', ['auto', 'en', 'de'], 'auto');
  oneOf('joinWebexButton', ['keep', 'Auto', 'Hidden'], 'keep');
  flag(config, 'removeLegacyPanels', false, 'removeLegacyPanels');
  if (typeof config.legacyScriptName !== 'string' || !/^[A-Za-z0-9_.-]{0,64}$/.test(config.legacyScriptName)) {
    warn('legacyScriptName must be a plain macro name, the shipped name is used');
    config.legacyScriptName = '';
  }
}

const watch = (root, path, handler) => listen(root, path, handler, log);
const guard = (what, handler) => guarded(log, what, (event) => handler(event || {}));

async function init() {
  checkConfig();
  const widgets = createWidgets({ log });
  widgets.start();
  const storage = createStorage({ storageMacro: STORAGE_MACRO, template: STORAGE_TEMPLATE, localScript: macroName, logValues: false });
  try {
    await storage.memoryInit();
  } catch (e) {
    log.error({ 'Error': e, 'Message': `${STORAGE_MACRO} is not available, the panels are saved on every start`, 'Associated_Function': 'init()' });
  }
  const i18n = createI18n({ texts, overrides: config.texts, language: config.language });
  await i18n.init();
  const kit = createPanelKit(PREFIX);
  const rules = createRules({
    domains: [config.sipDomain, ...config.extraDomains.filter((domain) => domain !== config.sipDomain)],
    meetingIdDigits: config.meetingIdDigits,
    passcodeRule: config.passcodeRule
  });
  const join = createJoin({ log });
  const prompts = createPrompts({ log });
  const history = {
    newest: () => historyIds(HISTORY_READ_TIMEOUT_MS),
    clear: (before, address) => {
      const meeting = userOf(address).split('.')[0];
      const match = (entry) => rules.isZoomDomain(entry.CallbackNumber) || (meeting !== '' && userOf(entry.CallbackNumber).split('.')[0] === meeting);
      return clearLatest({ match, before, log });
    }
  };
  const dialer = createDialer({ join, rules, i18n, log, history });
  const onChange = () => ui.sync();
  const gate = config.personal.enabled && config.personal.pin !== ''
    ? createPinGate({ feedbackId: FB.pin, pin: config.personal.pin, t: i18n.t, log, storage })
    : undefined;
  const form = createForm({ prompts, rules, dialer, i18n, log, onChange, onReset: () => personal.disarm() });
  const personal = createPersonal({ storage, prompts, rules, dialer, gate, i18n, log, onChange, onAsk: form.touch });
  const ui = createUi({ kit, widgets, storage, i18n, log, form, personal });
  ui.registerHandlers();

  watch(xapi.Event, ['UserInterface', 'Message', 'TextInput', 'Response'], guard('Handling a text input', async (event) => {
    await form.onInput(event.FeedbackId, event.Text) || await personal.onInput(event.FeedbackId, event.Text);
  }));
  watch(xapi.Event, ['UserInterface', 'Message', 'TextInput', 'Clear'], guard('Handling a dismissed text input', (event) => {
    form.onClear(event.FeedbackId) || personal.onClear(event.FeedbackId);
  }));
  const tools = createTools({ join, rules, dialer, history, kit, widgets, storage, i18n, log });
  watch(xapi.Event, ['UserInterface', 'Message', 'Prompt', 'Response'], guard('Handling a prompt answer', async (event) => {
    await form.onChoice(event.FeedbackId, event.OptionId) || await personal.onChoice(event.FeedbackId, event.OptionId);
    await tools.onChoice(event.FeedbackId, event.OptionId);
  }));

  watch(xapi.Status, ['Standby', 'State'], guard('Clearing the form at standby', (value) => {
    return value === 'Standby' || value === 'Halfwake' || value === 'EnteringStandby' ? form.reset() : undefined;
  }));
  let calls = 0;
  watch(xapi.Status, ['SystemUnit', 'State', 'NumberOfActiveCalls'], guard('Clearing the form after a call', (value) => {
    const next = Number(value) || 0;
    const ended = calls > 0 && next === 0;
    calls = next;
    return ended ? form.reset() : undefined;
  }));

  await handleLegacyPanels({ log });
  if (config.personal.enabled) {
    await migrateLegacy({ storage, rules, log });
    await personal.load();
  }
  await applyJoinWebex({ log });
  await ui.start();
  await tools.start();
}

init().catch((e) => log.error({ 'Error': e, 'Message': 'Join_Zoom stopped working (fail-safe), running calls are not touched', 'Associated_Function': 'init()' }));
