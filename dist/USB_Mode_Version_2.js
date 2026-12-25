/********************************************************
Copyright (c) 2022 Cisco and/or its affiliates.
This software is licensed to you under the terms of the Cisco Sample
Code License, Version 1.1 (the "License"). You may obtain a copy of the
License at
               https://developer.cisco.com/docs/licenses
All use of the material herein must be in accordance with the terms of
the License. All rights not expressly granted by the License are
reserved. Unless required by applicable law or agreed to separately in
writing, software distributed under the License is distributed on an "AS
IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express
or implied.
*********************************************************
 * Project Lead:      	Enrico Conedera
 *                    	Senior Technical Marketing Engineer
 *                    	econeder@cisco.com
 *                    	Cisco Systems
 *
 * Consulting Engineer: John Yost
 *                    	Technical Marketing Engineer
 *                    	johyost@cisco.com
 *                    	Cisco Systems
 *
 * Macro Author:      	Robert(Bobby) McGonigle Jr
 *                    	Technical Marketing Engineer
 *                    	bomcgoni@cisco.com
 *                    	Cisco Systems
 *
 * RoomOS 11.28+ Fix:  	Sebastian J. Spicker
 *                    	Ported to ES modules for the QuickJS macro runtime (RoomOS 11.28+),
 *                    	so USB Mode keeps working after the CommonJS/transpile deprecation
 *
 * Version: 2-7-0
 * Released: 03/24/21
 * Last Update: 12/25/2026
 *    2-2-12: QuickJS / ES module fix for RoomOS 11.28+ (no more CommonJS globals) - Sebastian J. Spicker
 *    2-3-0:  Refactor, English/German texts, storage compatible with other macros - Sebastian J. Spicker
 *    2-4-0:  Grace period for HDMI dropouts, recovery after a reboot in USB mode, HideAll restored,
 *            no macro runtime restart after setup - Sebastian J. Spicker
 *    2-5-0:  Fail-safe start-up and restore, safer storage, HDMI grace retries, PIN lockout, Room 55 HDMI 2 audio off,
 *            own USB_Mode_Storage with migration, idle while native HDMI passthrough is on - Sebastian J. Spicker
 *    2-5-1:  PIN lockout survives a macro restart (and a clock stepped back cannot stretch it), start-up reads time out,
 *            values of USB_Mode_Storage are not logged - Sebastian J. Spicker
 *    2-6-0:  A setting the device lacks (e.g. Audio Output HDMI 2 Mode) no longer fails the first time setup and every restore;
 *            Enable ends with an alert when the picture or microphone settings cannot be set (tried twice); the camera picture
 *            is set again when the presentation is back after a dropout; a stop without HDMI signal gets the grace period
 *            whatever its Cause; a Room 55 whose original Video Monitors is unknown gets Single; the USB state is answered
 *            to every macro that asks after a restart of the macros - Sebastian J. Spicker
 *    2-6-1:  A late failure of an earlier Enable no longer switches the Disable button off, and an Enable that timed out stops
 *            where it is; the settings an incomplete restore could not set are tried once more after 30 s - Sebastian J. Spicker
 *    2-6-2:  Enable is refused with an alert while the privacy mode of Soft_Mute is on (USB mode would otherwise keep its
 *            muted microphones and Do Not Disturb as the room defaults) - Sebastian J. Spicker
 *    2-7-0:  The file holds no comments any more outside this header and the settings (smaller); The log says how to
 *            repair a damaged storage macro; USB mode does not start during a call; it ends with an alert when the
 *            laptop gets no camera picture; Outside USB mode the role and offset of output 2 are only set for the
 *            touch panel avatar on a single screen; A restart in USB mode survives a platform read that fails; Video
 *            Monitors set to Auto, or native passthrough switched on meanwhile, no longer leave the room in USB mode;
 *            The capture resolution is restored also when its option was removed; changes made after an incomplete
 *            restore are kept; The welcome prompt goes away with USB mode; the example PIN 0000 gives a warning; The
 *            buttons are called "Meeting on my laptop" and "End laptop mode" and come first on the home screen; a new
 *            name, icon, colour or place reaches rooms that have the buttons already; shorter texts that name AV/IT
 *            support; Settings that USB mode left behind (HideAll, capture resolution, safe values) never become the
 *            defaults; a start that ends or is refused before it began changes nothing; privacy is checked again
 *            right before the start - Sebastian J. Spicker
 *
 *    This USB Mode macro requires additional hardware for full operation
 *       Please review the setup documentation before you proceed
 *
 *    As a macro, the features and functions of USB mode are not supported by Cisco TAC
 *
 *    Hardware and Software support are provided by their respective manufacturers
 *      and the service agreements they offer
 *
 *    Should you need assistance with USB Mode, please reference the documentation
 *      and connect to our Project USB space on Webex. There are over 1500 Partners,
 *      Integrators and Customers alike sharing their experience and ideas.
 *        To start chatting with your peers, open this link in a browser and
 *          join the community
 *          https://eurl.io/#L6Rcn39Rn
 *
 * Script Dependencies:
 *    USB_Mode_Storage
 *    - USB_Mode_Storage will automatically generate when this script loads; data of an earlier Memory_Storage is copied once
 *    - This script is your endpoint's original configuration, used to restore the endpoint when USB mode is disabled
 *
 * Special thanks to Zacharie Gignac from Université Laval in Canada
 *   - His contributions to the memory storage functionality are invaluable
 *   - To use memory functions in your Macros go to
 *      - https://github.com/Bobby-McGonigle/Cisco-RoomDevice-Macro-Projects-Examples/tree/master/Macro%20Memory%20Storage
 ********************************************************/
import xapi from 'xapi';

//[USB Mode Configuration Start]************************/
const config = {
  // 'auto' follows the device UI language (German -> 'de', anything else -> 'en'); 'en' or 'de' forces one
  language: 'auto',

  // Prompt shown when USB mode starts; duration in seconds
  welcomePrompt: { enabled: true, duration: 15 },

  // Alert shown when the HDMI source disappears while USB mode is on; duration in seconds
  missingSourcePrompt: { duration: 20 },

  // Seconds USB mode waits for a lost HDMI signal to come back (e.g. the laptop switching mirror/extend or waking up)
  // before it ends; the presentation restarts as soon as the signal is back. 0 ends USB mode at once
  sourceLossGracePeriod: 10,

  // Ask for a 4-8 digit PIN before USB mode can be enabled; promptDuration in seconds.
  // Write the PIN as a string in quotes ('0123'), a number loses its leading zeros.
  // After 5 wrong entries Enable is locked for 60 seconds, doubling with every further lockout up to 15 minutes
  pinProtection: { enabled: false, pin: '0000', promptDuration: 30 },

  // PanelIds of other UI extensions to hide, e.g. ['panel_1', 'panel_2']; leave empty to hide nothing.
  // inUsbMode 'all' hides every other visible custom panel (e.g. the Join Zoom button) while USB mode is on
  hideCustomPanels: {
    inUsbMode: 'all',   // hidden while USB mode is on
    inDefaultMode: []   // hidden while USB mode is off
  },

  // 'standard' shares the Video Presentation DefaultSource; 'auto' shares the input that is already live, if any
  screenShareMode: 'standard',

  // true keeps the presentation running after USB mode is disabled
  continuousShare: false,

  // SX80 / MX700 / MX800 only: the output role that carries the camera image to the USB capture device ('Second' or 'Third')
  sx80_Mx700_800_selfviewOutput: 'Third',

  // Moves the touch panel avatar to the right screen on single screen setups
  touchAvatarCorrection: true,

  // Resolution of the output that carries the picture to the USB capture device while USB mode is on. '' leaves the output
  // untouched; set e.g. '1920_1080_60' (or 'Auto') when the capture device flickers or locks to 4K
  captureOutputResolution: ''
};

/* Text Localization - edit the texts below to match your wording; <p> starts a new line */
const texts = {
  en: {
    welcomeTitle: 'Your laptop is connected',
    welcomeText: 'On your laptop choose the USB camera and USB microphone of the room, and the HDMI screen as speaker. Please leave selfview as it is.',
    welcomeDismiss: 'OK',
    missingSourceTitle: 'No HDMI signal',
    missingSourceText: 'HDMI signal lost, laptop mode ended. Check the cable, wake the laptop, then tap "Meeting on my laptop".',
    pinTitle: 'Enter PIN',
    pinText: 'Laptop mode is protected by a PIN.<p>Please enter the 4-8 digit PIN.',
    pinPlaceholder: '4-8 digit PIN',
    pinSubmit: 'OK',
    pinUnlockedTitle: 'Laptop mode unlocked',
    pinUnlockedText: 'Laptop mode starts now.',
    pinFailTitle: 'Wrong PIN, try again',
    setupTitle: 'Setting up laptop mode',
    setupText: 'First start: the settings of the room are checked.<p>Please wait until this message goes away, about 10 seconds.',
    monitorsAutoTitle: 'Laptop mode is switched off',
    monitorsAutoText: '"Video Monitors: Auto" does not work with laptop mode. Set the monitors by hand in the web interface, then restart the macros.',
    storageErrorTitle: 'Laptop mode not available',
    storageErrorText: 'Laptop mode does not work right now. Please call AV/IT support.',
    restoreIncompleteTitle: 'Settings not fully restored',
    restoreIncompleteText: 'Laptop mode ended, but some room settings could not be restored. If picture or sound is not as usual, call AV/IT support.',
    usbFailedTitle: 'Laptop mode could not start',
    usbFailedText: 'The device refused a setting, so the room was set back. Please call AV/IT support.',
    callActiveTitle: 'A call is running',
    callActiveText: 'End the call first, then tap "Meeting on my laptop" again.',
    privacyActiveTitle: 'Privacy is on',
    privacyActiveText: 'Switch privacy off first, then tap "Meeting on my laptop" again.',
    pinLockedTitle: 'Too many wrong PIN entries',
    pinLockedText: 'Laptop mode is locked after too many wrong PIN entries. Please try again later.',
    pinConfigInvalidTitle: 'PIN not set up correctly',
    pinConfigInvalidText: 'The PIN is not set up correctly, so laptop mode is not available. Please call AV/IT support.',
    panelEnable: 'Meeting on my laptop',
    panelDisable: 'End laptop mode'
  },
  de: {
    welcomeTitle: 'Ihr Laptop ist verbunden',
    welcomeText: 'Wählen Sie am Laptop USB-Kamera und USB-Mikrofon des Raums, als Lautsprecher den HDMI-Bildschirm. Selbstansicht bitte nicht ändern.',
    welcomeDismiss: 'OK',
    missingSourceTitle: 'Kein HDMI-Signal',
    missingSourceText: 'HDMI-Signal verloren, Laptop-Modus beendet. Kabel prüfen, Laptop aufwecken, dann "Meeting am Laptop" tippen.',
    pinTitle: 'PIN eingeben',
    pinText: 'Der Laptop-Modus ist durch eine PIN geschützt.<p>Bitte geben Sie die 4- bis 8-stellige PIN ein.',
    pinPlaceholder: '4- bis 8-stellige PIN',
    pinSubmit: 'OK',
    pinUnlockedTitle: 'Laptop-Modus entsperrt',
    pinUnlockedText: 'Der Laptop-Modus startet jetzt.',
    pinFailTitle: 'Falsche PIN, bitte erneut versuchen',
    setupTitle: 'Laptop-Modus wird eingerichtet',
    setupText: 'Erster Start: Die Einstellungen des Raums werden geprüft.<p>Bitte warten Sie, bis diese Meldung verschwindet, etwa 10 Sekunden.',
    monitorsAutoTitle: 'Laptop-Modus ist abgeschaltet',
    monitorsAutoText: '"Video Monitors: Auto" geht nicht mit dem Laptop-Modus. Monitore in der Weboberfläche von Hand einstellen, dann die Makros neu starten.',
    storageErrorTitle: 'Laptop-Modus nicht verfügbar',
    storageErrorText: 'Der Laptop-Modus geht gerade nicht. Bitte rufen Sie die Medientechnik an.',
    restoreIncompleteTitle: 'Einstellungen unvollständig',
    restoreIncompleteText: 'Laptop-Modus beendet, aber nicht alle Raumeinstellungen sind wiederhergestellt. Fehlt Bild oder Ton, rufen Sie die Medientechnik an.',
    usbFailedTitle: 'Laptop-Modus konnte nicht starten',
    usbFailedText: 'Das Gerät hat eine Einstellung abgelehnt, der Raum wurde zurückgesetzt. Bitte rufen Sie die Medientechnik an.',
    callActiveTitle: 'Es läuft ein Anruf',
    callActiveText: 'Beenden Sie zuerst den Anruf und tippen Sie dann erneut auf "Meeting am Laptop".',
    privacyActiveTitle: 'Privatsphäre ist an',
    privacyActiveText: 'Schalten Sie zuerst die Privatsphäre aus und tippen Sie dann erneut auf "Meeting am Laptop".',
    pinLockedTitle: 'Zu viele falsche PIN-Eingaben',
    pinLockedText: 'Der Laptop-Modus ist nach zu vielen falschen PIN-Eingaben gesperrt. Bitte versuchen Sie es später erneut.',
    pinConfigInvalidTitle: 'PIN nicht korrekt eingerichtet',
    pinConfigInvalidText: 'Die PIN ist nicht korrekt eingerichtet, daher ist der Laptop-Modus nicht verfügbar. Bitte rufen Sie die Medientechnik an.',
    panelEnable: 'Meeting am Laptop',
    panelDisable: 'Laptop-Modus beenden'
  }
};
//[USB Mode Configuration End]************************/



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

function getKey(obj, key) {
  return key.split('.').reduce((node, part) => (node === undefined || node === null ? undefined : node[part]), obj);
}

function setKey(obj, key, value) {
  const parts = key.split('.');
  const last = parts.pop();
  let node = obj;
  for (const part of parts) {
    node = node[part] = node[part] || {};
  }
  node[last] = value;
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

async function applyConfig(settings, context) {
  const failed = [];
  for (const [path, value] of settings) {
    if (value === undefined) {
      console.warn({ 'Message': `No value for "${path}", skipped`, 'Associated_Function': context });
      continue;
    }
    if (!await attempt(context, `Setting "${path}" to "${value}"`, () => configNode(path).set(value).then(() => true))) {
      failed.push(path);
    }
  }
  return failed;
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


const version = '2-7-0';

const DEFAULT_MACRO_NAME = 'USB_Mode_Version_2';

const macroName = detectMacroName(DEFAULT_MACRO_NAME);

const PANEL_ENABLE = 'prjUSB_widget_disabled';  // shown while USB mode is off
const PANEL_DISABLE = 'prjUSB_widget_enabled';  // shown while USB mode is on
const PIN_FEEDBACK_ID = 'prjUSB_feedback_pin';
const WELCOME_FEEDBACK_ID = 'prjUSB_feedback_welcome';
const EXAMPLE_PIN = '0000';
const PIN_REGEX = /^\d{4,8}$/;
const PIN_MAX_ATTEMPTS = 5;
const PIN_LOCKOUT_MS = 60000;          // doubles with every further lockout
const PIN_LOCKOUT_MAX_MS = 15 * 60000;

const connect = {
  'Space': 'PROJECT: USB Mode (External)',
  'SpaceURL': 'https://eurl.io/#L6Rcn39Rn',
  'Info': 'Join us in the project USB space to connect with other integrators, devs, partners and customers using USB mode'
};

const CALLS_TIMEOUT_MS = 5000;
const OWN_STOP_WINDOW_MS = 5000;
const TRANSITION_TIMEOUT_MS = 120000;
const RESTORE_RETRY_MS = 30000;


const state = {
  platform: undefined,
  profile: undefined,
  language: 'en',
  languagePending: false,  // the UI language changed before the macro was ready
  ready: false,            // true once a supported platform was detected and the UI recovered
  nativePassthrough: false, // Cisco's native HDMI passthrough ("Call from laptop") is on: the macro stays idle
  usbActive: false,
  usbSession: 0,           // counts USB mode starts, so a late source-loss check cannot act on a newer session
  touchedSession: 0,       // the last session that changed the room: ending a later one restores nothing
  firstTimeSetup: false,
  activeSource: 0,
  ownStopUntil: 0,         // the PresentationPreviewStopped of the macro's own Presentation Stop is expected until then
  savedDefaults: undefined, // copy of the defaults saved or read for the current USB session
  pinFailures: 0,
  pinLockouts: 0,
  pinLockedUntil: 0
};


const PROFILES = {
  'Room 55': 'room55',
  'Codec Plus': 'plus', 'Room Kit': 'plus', 'Room 55D': 'plus', 'Room 70D': 'plus', 'Room 70S': 'plus',
  'Codec Pro': 'pro', 'Room 70D G2': 'pro', 'Room 70S G2': 'pro', 'Room 70 Panorama': 'pro', 'Room Panorama': 'pro',
  'SX80': 'pro', 'MX700': 'pro', 'MX700ST': 'pro', 'MX800': 'pro', 'MX800ST': 'pro', 'MX800D': 'pro',
  'Desk Pro': 'native', 'Room Kit Mini': 'native', 'Room USB': 'native',
  'SX10': 'not compatible', 'SX20': 'not compatible', 'DX70': 'not compatible', 'DX80': 'not compatible',
  'MX200 G2': 'not compatible', 'MX300 G2': 'not compatible', 'Board 55': 'not compatible', 'Board 55S': 'not compatible',
  'Board 70': 'not compatible', 'Board 70S': 'not compatible', 'Board 85S': 'not compatible'
};
const SUPPORTED_PROFILES = ['room55', 'plus', 'pro'];
const SELFVIEW_OVERRIDE_PLATFORMS = ['SX80', 'MX700', 'MX700ST', 'MX800', 'MX800ST', 'MX800D'];
const NATIVE_USB_DOCS = {
  'Room Kit Mini': 'https://help.webex.com/en-us/n7qyx51/Using-Cisco-Webex-Room-Kit-Mini-as-a-USB-Camera',
  'Desk Pro': 'https://www.cisco.com/c/dam/en/us/td/docs/telepresence/endpoint/ce914/desk-pro-user-guide-ce914.pdf'
};

const SAVED_SETTINGS = {
  room55: [
    ['audioOut_1.mode', 'Audio Output Line 1 Mode'],
    ['audioOut_1.outputType', 'Audio Output Line 1 OutputType'],
    ['audioOutHdmi_2.mode', 'Audio Output HDMI 2 Mode']
  ],
  plus: [
    ['monitor_Role.conx_1', 'Video Output Connector 1 MonitorRole'],
    ['hzOffset_1', 'Video Output Connector 1 Location HorizontalOffset'],
    ['audioMic_AGC', 'Audio Microphones AGC'],
    ['audioOut_1.mode', 'Audio Output Line 1 Mode'],
    ['audioOut_1.outputType', 'Audio Output Line 1 OutputType']
  ],
  pro: [
    ['hzOffset_1', 'Video Output Connector 1 Location HorizontalOffset'],
    ['hzOffset_3', 'Video Output Connector 3 Location HorizontalOffset'],
    ['monitor_Role.conx_1', 'Video Output Connector 1 MonitorRole'],
    ['monitor_Role.conx_3', 'Video Output Connector 3 MonitorRole']
  ],
  all: [
    ['hzOffset_2', 'Video Output Connector 2 Location HorizontalOffset'],
    ['video_Monitors', 'Video Monitors'],
    ['monitor_Role.conx_2', 'Video Output Connector 2 MonitorRole'],
    ['userInterface_HideAll', 'UserInterface Features HideAll']
  ]
};

const SAFE_VALUES = {
  'UserInterface Features HideAll': 'False',
  'Audio Output Line 1 Mode': 'Off'
};

const SAFE_PROFILE_VALUES = {
  room55: { 'Video Monitors': 'Single' }
};

function safeValues(profile) {
  return { ...SAFE_VALUES, ...SAFE_PROFILE_VALUES[profile] };
}

const MISSING_FALLBACKS = {
  room55: { 'Audio Output HDMI 2 Mode': 'On' }
};

const CRITICAL_SETTING = /^(Video Monitors|Video Output Connector \d MonitorRole|Audio Output Line 1 (Mode|OutputType))$/;
const isCriticalSetting = (path) => CRITICAL_SETTING.test(path);

const ON_OFF = ['On', 'Off'];
const ALLOWED_VALUES = {
  'Video Monitors': ['Single', 'Dual', 'DualPresentationOnly', 'Triple', 'TriplePresentationOnly'],
  'Audio Output Line 1 Mode': ON_OFF,
  'Audio Output HDMI 2 Mode': ON_OFF,
  'Audio Microphones AGC': ON_OFF,
  'UserInterface Features HideAll': ['True', 'False']
};
const MONITOR_ROLES = ['Auto', 'First', 'Second', 'Third', 'PresentationOnly', 'Recorder'];

function validResolution(value) {
  return typeof value === 'string' && (value === 'Auto' || /^\d{3,4}_\d{3,4}_\d{2,3}$/.test(value));
}

function validateSetting(path, value) {
  if (typeof value !== 'string' && typeof value !== 'number') {
    return undefined;
  }
  const text = String(value);
  let valid;
  if (Object.prototype.hasOwnProperty.call(ALLOWED_VALUES, path)) {
    valid = ALLOWED_VALUES[path].includes(text);
  } else if (/^Video Output Connector \d+ MonitorRole$/.test(path)) {
    valid = MONITOR_ROLES.includes(text);
  } else if (/^Video Output Connector \d+ Resolution$/.test(path)) {
    valid = validResolution(text);
  } else if (/^Video Output Connector \d+ Location HorizontalOffset$/.test(path)) {
    valid = /^-?\d{1,3}$/.test(text) && Math.abs(Number(text)) <= 100;
  } else if (path === 'Audio Output Line 1 OutputType') {
    valid = /^[A-Za-z]{1,32}$/.test(text);
  } else {
    valid = /^[A-Za-z0-9_-]{1,32}$/.test(text);
  }
  return valid ? value : undefined;
}

const USB_SETTINGS = {
  room55: () => [
    ['Video Monitors', 'Dual'],
    ['Audio Output Line 1 Mode', 'On'],
    ['Audio Output Line 1 OutputType', 'Microphone'],
    ['Audio Output HDMI 2 Mode', 'Off']
  ],
  plus: (saved) => [
    ['Video Monitors', 'Dual'],
    ['Audio Microphones AGC', 'Off'],
    ['Audio Output Line 1 Mode', 'On'],
    ['Audio Output Line 1 OutputType', 'Microphone'],
    ['Video Output Connector 1 MonitorRole', 'First'],
    ['Video Output Connector 1 Location HorizontalOffset', saved.hzOffset_1]
  ],
  pro: (saved) => [
    ['Video Monitors', 'Triple'],
    ['Video Output Connector 3 MonitorRole', 'Third'],
    ['Video Output Connector 3 Location HorizontalOffset', saved.hzOffset_3]
  ],
  all: (saved) => [
    ['Video Output Connector 2 MonitorRole', 'Second'],
    ['Video Output Connector 2 Location HorizontalOffset', saved.hzOffset_2]
  ]
};

function looksLikeUsbMode(profile, current) {
  if (current['UserInterface Features HideAll'] !== 'True') {
    return false;
  }
  const checked = USB_SETTINGS[profile]({}).filter(([path, value]) => value !== undefined && current[path] !== undefined);
  return checked.length > 0 && checked.every(([path, value]) => current[path] === value);
}

function selfviewMonitorRole(profile, platform, override) {
  if (profile !== 'pro') {
    return 'Second';
  }
  return SELFVIEW_OVERRIDE_PLATFORMS.includes(platform) ? override : 'Third';
}

function captureConnector(profile, platform, override) {
  return selfviewMonitorRole(profile, platform, override) === 'Second' ? 2 : 3;
}

function avatarSettings(profile, monitors, defaultMode, correct) {
  if (defaultMode && !correct) {
    return [];
  }
  const output2 = (role, offset) => [['Video Output Connector 2 MonitorRole', role], ['Video Output Connector 2 Location HorizontalOffset', offset]];
  const output3 = (role, offset) => [['Video Output Connector 3 MonitorRole', role], ['Video Output Connector 3 Location HorizontalOffset', offset]];
  switch (profile) {
    case 'room55':
    case 'plus':
      if (defaultMode) {
        return monitors === 'Single' ? output2('First', '0') : [];
      }
      return output2('Second', '1');
    case 'pro':
      if (correct && monitors === 'Single' && defaultMode) {
        return [...output2('First', '-1'), ...output3('First', '-1')];
      }
      if (correct && (monitors === 'Dual' || monitors === 'DualPresentationOnly')) {
        return defaultMode ? output3('First', '0') : output3('Third', '1');
      }
      return defaultMode ? [] : [...output2('Second', '0'), ...output3('Third', '1')];
    default:
      return [];
  }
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


const COMMAND_TIMEOUT_MS = 15000;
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


const bus = createBus({ from: macroName, log: createLogger(macroName) });
let started = false;
let privacyActive = false;
const privacyOn = () => privacyActive;

function startBus() {
  if (started) {
    return false;
  }
  started = true;
  try {
    bus.retain(TOPICS.USB_MODE, () => ({ active: state.usbActive }));
    bus.subscribe(TOPICS.PRIVACY, (data) => { privacyActive = Boolean(data && data.active); });
    bus.start();
    bus.query(TOPICS.PRIVACY, 5000).catch(() => { });
  } catch (e) {
    console.debug({ 'Error': e, 'Message': 'The bus cannot be started', 'Associated_Function': 'startBus()' });
  }
  return true;
}

function publishUsbState() {
  if (!started) {
    return;
  }
  try {
    bus.publish(TOPICS.USB_MODE, { active: state.usbActive }).catch(() => { });
  } catch (e) {
    console.debug({ 'Error': e, 'Message': 'The state cannot be published', 'Associated_Function': 'publishUsbState()' });
  }
}


const { queueTransition, currentTransition } = createTransitionQueue({ timeoutMs: TRANSITION_TIMEOUT_MS, logDetails: { 'Connect': connect } });


function t(key) {
  return (texts[state.language] && texts[state.language][key]) || texts.en[key];
}

async function detectLanguage() {
  if (config.language !== 'auto') {
    return texts[config.language] ? config.language : 'en';
  }
  const uiLanguage = await getConfig('UserInterface Language', 'detectLanguage()');
  return uiLanguage === 'German' ? 'de' : 'en';
}



const STORAGE_MACRO = 'USB_Mode_Storage';
const LEGACY_STORAGE_MACRO = 'Memory_Storage';
const STORAGE_TEMPLATE = `var memory = {
	"./_$Info": "Storage of the USB Mode macro, do not edit"
}`;

const storage = createStorage({
  storageMacro: STORAGE_MACRO,
  template: STORAGE_TEMPLATE,
  localScript: macroName,
  legacyStorageMacro: LEGACY_STORAGE_MACRO,
  logValues: false
});

const mem = {
  'localScript': storage.localScript,
  'read': storage.read,
  'write': storage.write
};

const { memoryInit } = storage;

const PANEL_ORDER = {
  USB_MODE: 1,
  JOIN_ZOOM: 2,
  SIP_JOIN: 3,
  MUTE: 4,
  PRIVACY: 5,
  CAMERA: 6,
  ROOM: 7,
  GUIDE: 8,
  HELP: 9,
  RESET: 10,
  LANGUAGE: 11,
  CALL_GUARD: 12,
  ZOOM_TOOLS: 1,
  IMAGE: 20,
  AUDIO: 21,
  SETTINGS: 30,
  MACROS: 31
};


const panelFields = (name, color) => ({ Order: String(PANEL_ORDER.USB_MODE), Location: 'HomeScreen', Icon: 'Laptop', Color: color, Name: name });

function panelXml(fields) {
  return `<Extensions>
          <Version>1.11</Version>
          <Panel>
            <Order>${fields.Order}</Order>
            <Origin>local</Origin>
            <Location>${fields.Location}</Location>
            <Icon>${fields.Icon}</Icon>
            <Color>${fields.Color}</Color>
            <Name>${escapeXml(fields.Name)}</Name>
            <ActivityType>Custom</ActivityType>
          </Panel>
        </Extensions>`;
}

async function listPanels() {
  const list = await attempt('listPanels()', 'UserInterface Extensions List', () => xapi.Command.UserInterface.Extensions.List());
  if (list === undefined) {
    return undefined;
  }
  const panels = [];
  const collect = (node) => {
    if (node === null || typeof node !== 'object') {
      return;
    }
    for (const key of Object.keys(node)) {
      if (key === 'Panel') {
        panels.push(...[].concat(node[key]).filter(panel => isPlainObject(panel) && panel.PanelId !== undefined));
      } else {
        collect(node[key]);
      }
    }
  };
  collect(list);
  return panels;
}

async function listOtherPanels() {
  const panels = await listPanels() || [];
  return panels
    .filter(panel => panel.PanelId !== PANEL_ENABLE && panel.PanelId !== PANEL_DISABLE && panel.Visibility !== 'Hidden')
    .map(panel => String(panel.PanelId));
}

const sameField = (listed, wanted) => listed === undefined || String(listed).toLowerCase() === wanted.toLowerCase();

async function savePanels() {
  const panels = await listPanels();
  for (const [panelId, key, color] of [[PANEL_ENABLE, 'panelEnable', '#335A9A'], [PANEL_DISABLE, 'panelDisable', '#B45309']]) {
    const fields = panelFields(t(key), color);
    const existing = panels && panels.find(panel => panel.PanelId === panelId);
    if (existing && Object.keys(fields).every(field => sameField(existing[field], fields[field]))) {
      continue;
    }
    await attempt('savePanels()', 'Saving panel', () => xapi.Command.UserInterface.Extensions.Panel.Save({ PanelId: panelId }, panelXml(fields)));
  }
}

function setPanelVisibility(panelId, visibility) {
  return attempt('setPanelVisibility()', `Panel "${panelId}" visibility`,
    () => xapi.Command.UserInterface.Extensions.Panel.Update({ PanelId: panelId, Visibility: visibility }));
}

function setHideAll(on) {
  return attempt('setHideAll()', 'UserInterface Features HideAll', () => xapi.Config.UserInterface.Features.HideAll.set(on ? 'True' : 'False'));
}

async function setPanels(usbMode) {
  const inUsbMode = config.hideCustomPanels.inUsbMode;
  if (inUsbMode === 'all') {
    const saved = state.savedDefaults;
    if (usbMode && saved && Array.isArray(saved.hiddenPanels)) {
      for (const panelId of saved.hiddenPanels) {
        await setPanelVisibility(panelId, 'Hidden');
      }
    }
  } else {
    for (const panelId of [].concat(inUsbMode || [])) {
      await setPanelVisibility(panelId, usbMode ? 'Hidden' : 'Auto');
    }
  }
  for (const panelId of [].concat(config.hideCustomPanels.inDefaultMode || [])) {
    await setPanelVisibility(panelId, usbMode ? 'Auto' : 'Hidden');
  }
  await setPanelVisibility(PANEL_ENABLE, usbMode ? 'Hidden' : 'Auto');
  await setPanelVisibility(PANEL_DISABLE, usbMode ? 'Auto' : 'Hidden');
}

async function showSavedHiddenPanels() {
  const saved = state.savedDefaults;
  if (saved && Array.isArray(saved.hiddenPanels)) {
    for (const panelId of saved.hiddenPanels) {
      await setPanelVisibility(panelId, 'Auto');
    }
  }
}

async function setUsbUi(usbMode) {
  if (usbMode) {
    await setHideAll(true);
  }
  await setPanels(usbMode);
}

async function hideUsbPanels() {
  await setPanelVisibility(PANEL_ENABLE, 'Hidden');
  await setPanelVisibility(PANEL_DISABLE, 'Hidden');
}

function updateLanguage() {
  return queueTransition('Updating UI language', async () => {
    state.language = await detectLanguage();
    await savePanels();
    await setPanels(state.usbActive);
  });
}

function showAlert(titleKey, textKey, duration) {
  return attempt('showAlert()', `Alert "${titleKey}"`, () => xapi.Command.UserInterface.Message.Alert.Display({
    Title: t(titleKey),
    Text: t(textKey),
    Duration: duration
  }));
}

function showSetupAlert() {
  showAlert('setupTitle', 'setupText', 60);
}

function showMonitorsAutoAlert() {
  console.error({ 'Error': texts.en.monitorsAutoTitle, 'Message': texts.en.monitorsAutoText });
  return showAlert('monitorsAutoTitle', 'monitorsAutoText', 30);
}

let welcomeUntil = 0;

function showWelcomePrompt() {
  if (state.firstTimeSetup || !config.welcomePrompt.enabled) {
    return;
  }
  welcomeUntil = Date.now() + config.welcomePrompt.duration * 1000;
  attempt('showWelcomePrompt()', 'Prompt', () => xapi.Command.UserInterface.Message.Prompt.Display({
    Title: t('welcomeTitle'),
    Text: t('welcomeText'),
    Duration: config.welcomePrompt.duration,
    FeedbackId: WELCOME_FEEDBACK_ID,
    'Option.1': t('welcomeDismiss')
  }));
}

function clearWelcomePrompt() {
  if (Date.now() < welcomeUntil) {
    welcomeUntil = 0;
    attempt('clearWelcomePrompt()', 'Prompt Clear', () => xapi.Command.UserInterface.Message.Prompt.Clear({ FeedbackId: WELCOME_FEEDBACK_ID }));
  }
}

function showPinPrompt(title) {
  attempt('showPinPrompt()', 'TextInput', () => xapi.Command.UserInterface.Message.TextInput.Display({
    Title: title,
    Text: t('pinText'),
    Placeholder: t('pinPlaceholder'),
    SubmitText: t('pinSubmit'),
    FeedbackId: PIN_FEEDBACK_ID,
    Duration: config.pinProtection.promptDuration,
    InputType: 'PIN'
  }));
}

function showPinUnlocked() {
  attempt('showPinUnlocked()', 'Prompt', () => xapi.Command.UserInterface.Message.Prompt.Display({
    Title: t('pinUnlockedTitle'),
    Text: t('pinUnlockedText'),
    Duration: 3
  }));
}

function showMissingSourceAlert() {
  showAlert('missingSourceTitle', 'missingSourceText', config.missingSourcePrompt.duration);
}


async function currentPresentationSource() {
  const instances = await attempt('currentPresentationSource()', 'Reading Conference Presentation LocalInstance',
    () => xapi.Status.Conference.Presentation.LocalInstance.get());
  if (Array.isArray(instances) && instances.length > 0) {
    return instances[0].Source;
  }
  console.debug('No active local presentation found. Defaulting active source to 0');
  return 0;
}

function pinConfigValid() {
  return PIN_REGEX.test(String(config.pinProtection.pin));
}

const PIN_KEY = 'usbMode_Pin';

function storePinState() {
  mem.write(PIN_KEY, { failures: state.pinFailures, lockouts: state.pinLockouts, lockedUntil: state.pinLockedUntil })
    .catch((e) => console.warn({ 'Error': e, 'Message': 'The PIN lockout cannot be stored', 'Associated_Function': 'storePinState()' }));
}

async function loadPinState() {
  if (!config.pinProtection.enabled) {
    return;
  }
  let stored;
  try {
    stored = await mem.read(PIN_KEY);
  } catch (e) {
    if (!e || e.code !== 'NOT_FOUND') {
      console.warn({ 'Error': e, 'Message': 'The PIN lockout cannot be read', 'Associated_Function': 'loadPinState()' });
    }
    return;
  }
  if (!isPlainObject(stored)) {
    return;
  }
  const count = (value, max) => (Number.isInteger(value) && value > 0 ? Math.min(value, max) : 0);
  state.pinFailures = count(stored.failures, PIN_MAX_ATTEMPTS - 1);
  state.pinLockouts = count(stored.lockouts, 20);
  if (typeof stored.lockedUntil === 'number' && isFinite(stored.lockedUntil)) {
    state.pinLockedUntil = Math.min(stored.lockedUntil, Date.now() + PIN_LOCKOUT_MAX_MS);
  }
}

function pinLocked() {
  state.pinLockedUntil = Math.min(state.pinLockedUntil, Date.now() + PIN_LOCKOUT_MAX_MS);
  return Date.now() < state.pinLockedUntil;
}

function showPinLocked() {
  showAlert('pinLockedTitle', 'pinLockedText', 10);
}

function requestUsbMode() {
  if (!config.pinProtection.enabled) {
    return startUsbMode();
  }
  if (!pinConfigValid()) {
    showAlert('pinConfigInvalidTitle', 'pinConfigInvalidText', 10);
  } else if (pinLocked()) {
    showPinLocked();
  } else {
    showPinPrompt(t('pinTitle'));
  }
  return undefined;
}

function submitPin(text) {
  if (pinLocked()) {
    showPinLocked();
    return undefined;
  }
  if (pinConfigValid() && PIN_REGEX.test(text) && text === String(config.pinProtection.pin)) {
    const dirty = state.pinFailures > 0 || state.pinLockouts > 0;
    state.pinFailures = 0;
    state.pinLockouts = 0;
    if (dirty) {
      storePinState();
    }
    showPinUnlocked();
    return startUsbMode();
  }
  console.debug({ 'Error': PIN_REGEX.test(text) ? 'Incorrect Pin entered' : 'Pin entered is not between 4 and 8 numeric digits' });
  state.pinFailures++;
  if (state.pinFailures < PIN_MAX_ATTEMPTS) {
    storePinState();
    showPinPrompt(t('pinFailTitle'));
    return undefined;
  }
  const lockout = Math.min(PIN_LOCKOUT_MS * Math.pow(2, state.pinLockouts), PIN_LOCKOUT_MAX_MS);
  state.pinFailures = 0;
  state.pinLockouts++;
  state.pinLockedUntil = Date.now() + lockout;
  storePinState();
  console.warn({ 'Message': `Too many wrong PIN entries, USB mode is locked for ${lockout / 1000} seconds` });
  showPinLocked();
  return undefined;
}

async function callRunning() {
  for (const name of ['NumberOfActiveCalls', 'NumberOfInProgressCalls']) {
    const calls = await withTimeout(xapi.Status.SystemUnit.State[name].get(), CALLS_TIMEOUT_MS, `Status SystemUnit State ${name}`).catch((e) => {
      console.debug({ 'Error': e, 'Message': `SystemUnit State ${name} cannot be read`, 'Associated_Function': 'callRunning()' });
    });
    if (Number(calls) > 0) {
      return true;
    }
  }
  return false;
}

function startUsbMode() {
  if (state.usbActive) {
    return currentTransition();
  }
  if (privacyOn()) {
    showAlert('privacyActiveTitle', 'privacyActiveText', 10);
    return undefined;
  }
  state.usbActive = true;
  state.usbSession++;
  const session = state.usbSession;
  const isCurrent = () => state.usbSession === session && state.usbActive;
  const refuse = (title, text) => {
    state.usbActive = false;
    publishUsbState();
    showAlert(title, text, 10);
  };
  return queueTransition('Enabling USB mode', async () => {
    const inCall = await callRunning();
    if (!isCurrent()) {
      return undefined;
    }
    if (inCall) {
      refuse('callActiveTitle', 'callActiveText');
      return undefined;
    }
    if (privacyOn()) {
      refuse('privacyActiveTitle', 'privacyActiveText');
      return undefined;
    }
    publishUsbState();
    let saved;
    try {
      saved = await saveDefaults();
      if (!isCurrent()) {
        return undefined;
      }
      state.touchedSession = session;
      await markUsbModeOn();
    } catch (e) {
      if (state.usbSession === session) {
        state.usbActive = false;
        publishUsbState();
        showAlert('storageErrorTitle', 'storageErrorText', 30);
      }
      throw e;
    }
    if (!isCurrent()) {
      return undefined;
    }
    await setUsbUi(true);
    const { shared, failed, camera } = await runUsbMode(saved);
    if (!camera || !await criticalSettingsApplied(saved, failed)) {
      if (state.usbActive && state.usbSession === session) {
        stopUsbMode({ stopPresentation: !config.continuousShare });
        showAlert('usbFailedTitle', 'usbFailedText', 30);
      }
      return undefined;
    }
    return shared;
  });
}

async function criticalSettingsApplied(saved, failed) {
  const critical = failed.filter(isCriticalSetting);
  if (critical.length === 0) {
    return true;
  }
  const values = new Map([...USB_SETTINGS[state.profile](saved), ...USB_SETTINGS.all(saved)]);
  await sleep(1000);
  const still = await applyConfig(critical.map(path => [path, values.get(path)]), 'startUsbMode()');
  if (still.length > 0) {
    console.error({ 'Message': 'USB mode cannot work without these settings, it ends', 'Settings': still, 'Associated_Function': 'startUsbMode()' });
    return false;
  }
  await setUsbSelfview();
  return true;
}

function stopUsbMode({ stopPresentation = false } = {}) {
  if (!state.usbActive) {
    return currentTransition();
  }
  state.usbActive = false;
  publishUsbState();
  const session = state.usbSession;
  return queueTransition('Disabling USB mode', async () => {
    if (state.touchedSession !== session) {
      return;
    }
    const failedSettings = [];
    clearWelcomePrompt();
    try {
      await setUsbUi(false);
      await runDefaults(undefined, failedSettings);
    } catch (e) {
      console.error({ 'Error': e, 'Message': 'Restoring the default configuration failed', 'Associated_Function': 'stopUsbMode()' });
      if (!state.savedDefaults || state.savedDefaults.userInterface_HideAll !== 'True') {
        await setHideAll(false);
      }
      await setPanels(false);
    }
    if (stopPresentation) {
      if (Number(state.activeSource) !== 0) {
        state.ownStopUntil = Date.now() + OWN_STOP_WINDOW_MS;
      }
      await attempt('stopUsbMode()', 'Presentation Stop', () => xapi.Command.Presentation.Stop());
    }
    if (failedSettings.length > 0) {
      sleep(RESTORE_RETRY_MS).then(() => queueTransition('Retrying the restore', async () => {
        if (state.touchedSession === session) {
          if ((await applyConfig(failedSettings, 'stopUsbMode()')).length === 0) {
            await mem.write('usbMode_Status', { state: false, fts: false });
          }
        }
      }));
    }
  });
}

function captureResolutionPath() {
  if (!config.captureOutputResolution || !validResolution(config.captureOutputResolution)) {
    return undefined;
  }
  return `Video Output Connector ${captureConnector(state.profile, state.platform, config.sx80_Mx700_800_selfviewOutput)} Resolution`;
}

function captureSavedSettings() {
  const path = captureResolutionPath();
  return path ? [['outputResolution_capture', path]] : [];
}

function storedCaptureSettings(saved) {
  if (saved.outputResolution_capture === undefined) {
    return [];
  }
  const connector = [2, 3].includes(saved.outputResolution_connector) ? saved.outputResolution_connector
    : captureConnector(state.profile, state.platform, config.sx80_Mx700_800_selfviewOutput);
  return [['outputResolution_capture', `Video Output Connector ${connector} Resolution`]];
}

function savedSettings() {
  return [...SAVED_SETTINGS[state.profile], ...SAVED_SETTINGS.all, ...captureSavedSettings()];
}

async function readLiveConfig() {
  const current = {};
  for (const [, path] of savedSettings()) {
    current[path] = await getConfig(path, 'readLiveConfig()');
  }
  return current;
}

async function readSavedDefaults() {
  let stored;
  try {
    stored = await mem.read('usbMode_Defaults');
  } catch (e) {
    if (e && e.code === 'NOT_FOUND') {
      console.warn({ 'Error': e, 'Message': 'No saved defaults found', 'Associated_Function': 'readSavedDefaults()' });
      return undefined;
    }
    throw e;
  }
  if (!isPlainObject(stored)) {
    throw storageError(`The stored defaults of "${mem.localScript}" are not an object`);
  }
  const saved = isPlainObject(stored.defaults) ? stored.defaults.saved_Defaults : undefined;
  if (saved === undefined) {
    console.warn({ 'Message': 'No saved defaults found', 'Associated_Function': 'readSavedDefaults()' });
    return undefined;
  }
  if (!isPlainObject(saved)) {
    throw storageError(`The stored saved_Defaults of "${mem.localScript}" are not an object`);
  }
  return saved;
}

async function restoreWasIncomplete() {
  let status;
  try {
    status = await mem.read('usbMode_Status');
  } catch (e) {
    if (e && e.code === 'NOT_FOUND') {
      return false;
    }
    throw e;
  }
  return Boolean(status && status.restoreIncomplete);
}

async function saveDefaults() {
  const saved = {};
  const current = await readLiveConfig();
  for (const [key, path] of savedSettings()) {
    if (current[path] !== undefined) {
      setKey(saved, key, current[path]);
    }
  }
  if (saved.outputResolution_capture !== undefined) {
    saved.outputResolution_connector = captureConnector(state.profile, state.platform, config.sx80_Mx700_800_selfviewOutput);
  }
  const selfview = await attempt('saveDefaults()', 'Reading Video Selfview', () => xapi.Status.Video.Selfview.get());
  if (selfview) {
    saved.selfView = {
      fullscreenMode: selfview.FullscreenMode,
      onMonitorRole: selfview.OnMonitorRole,
      pipPosition: selfview.PIPPosition,
      mode: selfview.Mode
    };
  }
  const doNotDisturb = await attempt('saveDefaults()', 'Reading Conference DoNotDisturb', () => xapi.Status.Conference.DoNotDisturb.get());
  if (doNotDisturb !== undefined) {
    saved.doNotDisturb = doNotDisturb;
  }
  const micMute = await attempt('saveDefaults()', 'Reading Audio Microphones Mute', () => xapi.Status.Audio.Microphones.Mute.get());
  if (micMute !== undefined) {
    saved.micMute = micMute;
  }
  if (config.hideCustomPanels.inUsbMode === 'all') {
    const hiddenPanels = await listOtherPanels();
    if (hiddenPanels.length > 0) {
      saved.hiddenPanels = hiddenPanels;
    }
  }
  const inUsbMode = looksLikeUsbMode(state.profile, current);
  if (inUsbMode || await restoreWasIncomplete()) {
    const stored = await readSavedDefaults();
    if (stored && !inUsbMode) {
      const usbValues = new Map([...USB_SETTINGS[state.profile](stored), ...USB_SETTINGS.all(stored),
        ...avatarSettings(state.profile, undefined, false, config.touchAvatarCorrection),
        ['UserInterface Features HideAll', 'True'], ...captureSavedSettings().map(([, path]) => [path, config.captureOutputResolution])]);
      const safe = safeValues(state.profile);
      for (const [key, path] of savedSettings()) {
        const original = getKey(stored, key);
        const leftBehind = [usbValues.get(path), safe[path]].some((value) => value !== undefined && value === current[path]);
        if (original !== undefined && leftBehind) {
          setKey(saved, key, original);
        }
      }
    } else if (stored) {
      console.warn({ 'Message': 'The room still looks like USB mode, the stored defaults are kept', 'Associated_Function': 'saveDefaults()' });
      state.savedDefaults = stored;
      return stored;
    } else {
      console.warn({ 'Message': 'The room still looks like USB mode and no defaults are stored, saving safe values', 'Associated_Function': 'saveDefaults()' });
      const safe = safeValues(state.profile);
      for (const [key, path] of savedSettings()) {
        if (safe[path] !== undefined) {
          setKey(saved, key, safe[path]);
        }
      }
    }
  }
  await mem.write('usbMode_Defaults', {
    'info': {
      'platform': state.platform,
      'compatibilityLevel': state.profile
    },
    'defaults': {
      'info': 'defaults collected every time USB mode is enabled. The "saved_Defaults" the most recent defaults found for USB mode.',
      'saved_Defaults': saved
    }
  });
  console.debug({ 'saved_Defaults': saved });
  state.savedDefaults = saved;
  return saved;
}

async function runUsbMode(saved, { share = true } = {}) {
  console.log('Entering USB Mode, loading USB mode configuration');
  showWelcomePrompt();
  const failed = await applyConfig([...USB_SETTINGS[state.profile](saved), ...captureSavedSettings().map(([, path]) => [path, config.captureOutputResolution])], 'runUsbMode()');
  let shared = true;
  if (share) {
    await sleep(100);
    shared = await shareScreen();
  }
  await sleep(100);
  failed.push(...await applyConfig(USB_SETTINGS.all(saved), 'runUsbMode()'));
  const camera = await startUsbSession();
  return { shared, failed, camera };
}

function markUsbModeOn() {
  return mem.write('usbMode_Status', { state: true, fts: false });
}

async function startUsbSession() {
  await attempt('startUsbSession()', 'Conference DoNotDisturb Activate', () => xapi.Command.Conference.DoNotDisturb.Activate({ Timeout: 1440 }));
  await attempt('startUsbSession()', 'Audio VuMeter Start', () => xapi.Command.Audio.VuMeter.Start({ ConnectorId: 2, ConnectorType: 'Microphone' }));
  await attempt('startUsbSession()', 'Audio Microphones Unmute', () => xapi.Command.Audio.Microphones.Unmute());
  await applyAvatarCorrection(false);
  await sleep(500);
  if (await setUsbSelfview()) {
    return true;
  }
  await sleep(1000);
  return setUsbSelfview();
}

function setUsbSelfview() {
  return attempt('setUsbSelfview()', 'Video Selfview Set', () => xapi.Command.Video.Selfview.Set({
    Mode: 'On',
    FullscreenMode: 'On',
    OnMonitorRole: selfviewMonitorRole(state.profile, state.platform, config.sx80_Mx700_800_selfviewOutput)
  }).then(() => true)).then(Boolean);
}

async function applySafeRestore() {
  console.warn({ 'Message': 'Applying the safe default configuration', 'Associated_Function': 'applySafeRestore()' });
  const safe = safeValues(state.profile);
  const failed = await applyConfig(Object.keys(safe).map(path => [path, safe[path]]), 'applySafeRestore()');
  await attempt('applySafeRestore()', 'Video Selfview Set', () => xapi.Command.Video.Selfview.Set({ Mode: 'Off', FullscreenMode: 'Off' }));
  await attempt('applySafeRestore()', 'Conference DoNotDisturb Deactivate', () => xapi.Command.Conference.DoNotDisturb.Deactivate());
  await attempt('applySafeRestore()', 'Audio VuMeter Stop', () => xapi.Command.Audio.VuMeter.Stop({ ConnectorId: 2, ConnectorType: 'Microphone' }));
  if (state.profile === 'room55' && await getConfig('Audio Output HDMI 2 Mode', 'applySafeRestore()') === 'Off') {
    failed.push(...await applyConfig([['Audio Output HDMI 2 Mode', 'On']], 'applySafeRestore()'));
  }
  await showSavedHiddenPanels();
  return failed;
}

async function markRestoreIncomplete() {
  console.error({ 'Message': 'The default configuration could not be fully restored', 'Associated_Function': 'runDefaults()' });
  showAlert('restoreIncompleteTitle', 'restoreIncompleteText', 30);
  await mem.write('usbMode_Status', { state: false, fts: false, restoreIncomplete: true });
}

async function runDefaults(saved, failedSettings = []) {
  console.log('Exiting USB mode, loading system default system configuration');
  if (!saved) {
    try {
      saved = await readSavedDefaults();
    } catch (e) {
      console.error({ 'Error': e, 'Message': 'The saved defaults cannot be read, the copy of this session is used', 'Associated_Function': 'runDefaults()' });
    }
    saved = saved || state.savedDefaults;
  }
  if (!saved) {
    console.error({ 'Message': 'No saved defaults, the original configuration is unknown', 'Associated_Function': 'runDefaults()' });
    await applySafeRestore();
    await markRestoreIncomplete();
    return false;
  }
  const missing = {};
  for (const [path, fallback] of Object.entries(MISSING_FALLBACKS[state.profile] || {})) {
    missing[path] = await getConfig(path, 'runDefaults()') === undefined ? undefined : fallback;
  }
  const safe = safeValues(state.profile);
  const restore = (settings, fallbacks = {}) => settings
    .filter(([key]) => key !== 'hzOffset_1')
    .map(([key, path]) => {
      const stored = getKey(saved, key);
      const value = validateSetting(path, stored);
      if (value === undefined && stored !== undefined) {
        console.warn({ 'Message': `Saved value ${JSON.stringify(stored)} for "${path}" is invalid`, 'Associated_Function': 'runDefaults()' });
      }
      if (value === undefined && stored === undefined && hasOwn(fallbacks, path)) {
        return fallbacks[path] === undefined ? undefined : [path, fallbacks[path]];
      }
      return [path, value === undefined ? safe[path] : value];
    })
    .filter(Boolean);
  const profileSettings = restore([...SAVED_SETTINGS[state.profile], ...storedCaptureSettings(saved)], missing);
  const allSettings = restore(SAVED_SETTINGS.all);
  const restoredValues = {};
  [...profileSettings, ...allSettings].forEach(([path, value]) => { restoredValues[path] = value; });
  if (looksLikeUsbMode(state.profile, restoredValues)) {
    console.warn({ 'Message': 'The saved defaults describe USB mode, the safe values are restored instead', 'Associated_Function': 'runDefaults()' });
    [profileSettings, allSettings].forEach(settings => settings.forEach((setting) => {
      if (safe[setting[0]] !== undefined) {
        setting[1] = safe[setting[0]];
      }
    }));
  }
  let failed = await applyConfig(profileSettings, 'runDefaults()');
  await sleep(100);
  failed.push(...await applyConfig(allSettings, 'runDefaults()'));
  if (failed.length > 0) {
    const settings = [...profileSettings, ...allSettings];
    await sleep(1000);
    failed = await applyConfig(settings.filter(([path]) => failed.includes(path)), 'runDefaults()');
  }
  if (saved.doNotDisturb !== 'Active') {
    await attempt('runDefaults()', 'Conference DoNotDisturb Deactivate', () => xapi.Command.Conference.DoNotDisturb.Deactivate());
  }
  await attempt('runDefaults()', 'Audio VuMeter Stop', () => xapi.Command.Audio.VuMeter.Stop({ ConnectorId: 2, ConnectorType: 'Microphone' }));
  if (saved.micMute === 'On') {
    await attempt('runDefaults()', 'Audio Microphones Mute', () => xapi.Command.Audio.Microphones.Mute());
  }
  if (Array.isArray(saved.hiddenPanels)) {
    for (const panelId of saved.hiddenPanels) {
      await setPanelVisibility(panelId, 'Auto');
    }
  }
  await applyAvatarCorrection(true);
  await sleep(500);
  let selfview = { Mode: 'Off', FullscreenMode: 'Off' };
  if (saved.selfView) {
    selfview = {
      Mode: saved.selfView.mode,
      FullscreenMode: saved.selfView.fullscreenMode,
      OnMonitorRole: saved.selfView.onMonitorRole,
      PIPPosition: saved.selfView.pipPosition
    };
    Object.keys(selfview).forEach(key => selfview[key] === undefined && delete selfview[key]);
  }
  await attempt('runDefaults()', 'Video Selfview Set', () => xapi.Command.Video.Selfview.Set(selfview));
  if (failed.length > 0) {
    failedSettings.push(...[...profileSettings, ...allSettings].filter(([path]) => failed.includes(path)));
    console.error({ 'Message': 'Restoring failed for these settings', 'Settings': failed, 'Associated_Function': 'runDefaults()' });
    await markRestoreIncomplete();
    return false;
  }
  await mem.write('usbMode_Status', { state: false, fts: false });
  return true;
}

async function shareScreen() {
  const defaultSource = await getConfig('Video Presentation DefaultSource', 'shareScreen()');
  let started;
  if (config.screenShareMode === 'auto' && Number(state.activeSource) !== 0) {
    started = await attempt('shareScreen()', 'Presentation Start', () => xapi.Command.Presentation.Start({ ConnectorId: state.activeSource }).then(() => true));
    console.info({ 'Message': `screenShareMode set to "auto". active input found, sharing: ${state.activeSource}` });
  } else {
    started = await attempt('shareScreen()', 'Presentation Start', () => xapi.Command.Presentation.Start().then(() => true));
    console.info({ 'Message': `screenShareMode set to "${config.screenShareMode}", sharing system default source: ${defaultSource}` });
  }
  return Boolean(started);
}

async function applyAvatarCorrection(defaultMode) {
  const monitors = await getConfig('Video Monitors', 'applyAvatarCorrection()');
  await applyConfig(avatarSettings(state.profile, monitors, defaultMode, config.touchAvatarCorrection), 'applyAvatarCorrection()');
}


const STATUS_READ_ATTEMPTS = 3;
const READ_RETRY_MS = 2000;
const START_READ_TIMEOUT_MS = 15000;
const NATIVE_PASSTHROUGH_PATH = 'Video Output HDMI Passthrough Allowed';

async function init() {
  try {
    await begin();
  } finally {
    startBus();
  }
}

async function begin() {
  state.language = await detectLanguage();
  await memoryInit();
  await loadPinState();
  const platform = await readPlatform();
  const profile = PROFILES[platform];
  console.log(`System Detected: "${platform}". Assigning the "${profile}" profile for USB Mode`);
  if (!SUPPORTED_PROFILES.includes(profile)) {
    reportUnsupported(platform, profile);
    await failSafe('unsupported-platform');
    return;
  }
  state.platform = platform;
  state.profile = profile;
  if (await monitorsAuto()) {
    await endUsbModeOfLastRun();
    if (await monitorsAuto()) {
      await failSafe('monitors-auto');
      return;
    }
  }
  checkPinConfig();
  checkCaptureResolution();
  if (await nativePassthroughAllowed()) {
    await idleForNativePassthrough();
    return;
  }
  state.activeSource = await currentPresentationSource();
  await recoverUi();
}

const monitorsAuto = async () => await getConfig('Video Monitors', 'init()') === 'Auto';

async function readPlatform() {
  for (let tries = 1; ; tries++) {
    try {
      return await withTimeout(xapi.Status.SystemUnit.ProductPlatform.get(), START_READ_TIMEOUT_MS, 'Status SystemUnit ProductPlatform');
    } catch (e) {
      if (tries >= STATUS_READ_ATTEMPTS) {
        throw e;
      }
      console.warn({ 'Error': e, 'Message': 'The platform cannot be read, trying again', 'Associated_Function': 'readPlatform()' });
      await sleep(READ_RETRY_MS);
    }
  }
}

async function endUsbModeOfLastRun() {
  try {
    const status = await mem.read('usbMode_Status');
    if (status && (status.state || (status.restoreIncomplete && (await stillUsbConfig() || await getConfig('UserInterface Features HideAll', 'init()') === 'True')))) {
      await runDefaults(await readSavedDefaultsOrLog('init()'));
    }
  } catch (e) {
    if (!e || e.code !== 'NOT_FOUND') {
      console.error({ 'Error': e, 'Message': 'The last state of USB mode cannot be restored', 'Associated_Function': 'init()' });
    }
  }
}

function reportUnsupported(platform, profile) {
  const report = {
    'Error': `This system "${platform}" is not compatible with "${macroName}"`,
    'Message': {
      'NOTE': 'USB mode will be deactivated. The UI will not populate and/or be removed',
      'TIP': `Please contact your Cisco Rep, Vendor Partner, Admin or review the Installation Material for USB mode version ${version}`,
      'Connect': connect
    }
  };
  if (profile === 'native') {
    report.Message.Reason = `The "${platform}" supports USB Passthrough functionality Natively. No need to add 3rd party hardware`;
    report.Message.Documentation = NATIVE_USB_DOCS[platform] || '';
  }
  console.warn(report);
}

function checkPinConfig() {
  if (config.pinProtection.enabled && !PIN_REGEX.test(String(config.pinProtection.pin))) {
    console.error({
      'Error': 'Pin set at the top of this script under configuration has failed the regex check',
      'TIP': 'Make sure the pin set in this file is a string of 4 to 8 numeric digits, e.g. \'0123\'',
      'Connect': connect
    });
  } else if (config.pinProtection.enabled && String(config.pinProtection.pin) === EXAMPLE_PIN) {
    console.warn({ 'Message': `The PIN is still the example "${EXAMPLE_PIN}" that anybody can read, choose your own` });
  }
}

function checkCaptureResolution() {
  if (config.captureOutputResolution && !validResolution(config.captureOutputResolution)) {
    console.warn({ 'Message': `captureOutputResolution "${config.captureOutputResolution}" is ignored, use 'Auto' or e.g. '1920_1080_60'` });
  }
}

async function nativePassthroughAllowed() {
  try {
    return await withTimeout(configNode(NATIVE_PASSTHROUGH_PATH).get(), START_READ_TIMEOUT_MS, NATIVE_PASSTHROUGH_PATH) === 'True';
  } catch (e) {
    console.debug({ 'Message': `${NATIVE_PASSTHROUGH_PATH} cannot be read, USB mode starts as usual`, 'Error': e });
    return false;
  }
}

function micOnLineOut(current) {
  return current['Audio Output Line 1 OutputType'] === 'Microphone' && current['Audio Output Line 1 Mode'] === 'On';
}

async function readSavedDefaultsOrLog(context) {
  try {
    return await readSavedDefaults();
  } catch (e) {
    console.error({ 'Error': e, 'Message': 'The saved defaults cannot be read', 'Associated_Function': context });
    return undefined;
  }
}

async function restoreForNativePassthrough() {
  try {
    if (looksLikeUsbMode(state.profile, await readLiveConfig())) {
      const saved = await readSavedDefaultsOrLog('restoreForNativePassthrough()') || state.savedDefaults;
      if (saved) {
        await runDefaults(saved);
      } else {
        await applySafeRestore();
      }
    }
  } catch (e) {
    console.error({ 'Error': e, 'Message': 'Restoring before the native HDMI passthrough failed', 'Associated_Function': 'restoreForNativePassthrough()' });
  }
}

async function idleForNativePassthrough() {
  state.nativePassthrough = true;
  state.ready = false;
  console.warn({ 'Message': `The native HDMI passthrough ("${NATIVE_PASSTHROUGH_PATH}: True") is in use, USB mode stays idle`, 'Associated_Function': 'init()' });
  await restoreForNativePassthrough();
  await hideUsbPanels();
}

function onNativePassthroughChange(value) {
  if (value !== 'True') {
    if (state.nativePassthrough) {
      console.log({ 'Message': 'The native HDMI passthrough is off again. Restart the macros to use USB mode again' });
    }
    return undefined;
  }
  state.nativePassthrough = true;
  state.ready = false;
  console.warn({ 'Message': `The native HDMI passthrough ("${NATIVE_PASSTHROUGH_PATH}: True") was turned on, USB mode ends and stays idle` });
  const ending = stopUsbMode();
  return ending.then(() => queueTransition('Hiding the USB panels', hideUsbPanels));
}

async function recallProfile() {
  const stored = await mem.read('usbMode_Defaults').catch(() => undefined);
  if (stored && stored.info && SUPPORTED_PROFILES.includes(stored.info.compatibilityLevel)) {
    state.platform = stored.info.platform;
    state.profile = stored.info.compatibilityLevel;
  }
}

async function failSafe(reason, error) {
  try {
    state.ready = false;
    console.error({ 'Error': error, 'Message': `USB mode is unavailable (${reason})`, 'Associated_Function': 'failSafe()', 'Connect': connect });
    if (reason === 'unsupported-platform') {
      await hideUsbPanels();
      return;
    }
    if (reason === 'monitors-auto') {
      await showMonitorsAutoAlert();
      await hideUsbPanels();
      return;
    }
    state.usbActive = false;
    publishUsbState();
    if (!SUPPORTED_PROFILES.includes(state.profile)) {
      await recallProfile();
    }
    if (SUPPORTED_PROFILES.includes(state.profile)) {
      const current = await readLiveConfig();
      if (looksLikeUsbMode(state.profile, current) || micOnLineOut(current)) {
        await applySafeRestore();
      }
    } else {
      await setHideAll(false);
    }
    await showSavedHiddenPanels();
    await hideUsbPanels();
    await showAlert('storageErrorTitle', 'storageErrorText', 30);
  } catch (e) {
    console.error({ 'Error': e, 'Message': 'The fail-safe failed', 'Associated_Function': 'failSafe()' });
  }
}

async function recoverUi() {
  await savePanels();
  console.log(`Checking USB Mode's last known state...`);
  let status;
  for (let tries = 1; ; tries++) {
    try {
      status = await mem.read('usbMode_Status');
      break;
    } catch (e) {
      if (e.code === 'NOT_FOUND') {
        break;
      }
      if (tries >= STATUS_READ_ATTEMPTS) {
        await failSafe('storage', e);
        return;
      }
      await sleep(READ_RETRY_MS);
    }
  }
  if (!status || status.fts) {
    if (looksLikeUsbMode(state.profile, await readLiveConfig())) {
      await failSafe('usb-config-without-state');
      return;
    }
    try {
      await firstTimeSetup();
    } catch (e) {
      state.firstTimeSetup = false;
      await attempt('recoverUi()', 'Clearing alert', () => xapi.Command.UserInterface.Message.Alert.Clear());
      await failSafe('first-time-setup', e);
      return;
    }
  } else {
    state.usbActive = Boolean(status.state);
    if (!startBus()) {
      publishUsbState();
    }
    if (status.restoreIncomplete) {
      await retryIncompleteRestore();
    }
  }
  if (state.usbActive) {
    await resumeUsbMode();
  } else {
    console.log('USB mode is "disabled", recovering Default UI and applying any UI configuration changes.');
    await applyAvatarCorrection(true);
    await setUsbUi(false);
  }
  if (state.nativePassthrough) {
    state.ready = false;
    await stopUsbMode();
    await hideUsbPanels();
    return;
  }
  state.ready = true;
  if (state.languagePending) {
    state.languagePending = false;
    await updateLanguage();
  }
}

async function stillUsbConfig() {
  const current = await readLiveConfig();
  return looksLikeUsbMode(state.profile, current) || micOnLineOut(current);
}

async function retryIncompleteRestore() {
  try {
    if (!await stillUsbConfig()) {
      return;
    }
    console.warn({ 'Message': 'The last restore was incomplete and the room is still configured for USB mode, restoring again', 'Associated_Function': 'recoverUi()' });
    await runDefaults(await readSavedDefaultsOrLog('recoverUi()') || state.savedDefaults);
  } catch (e) {
    console.error({ 'Error': e, 'Message': 'Restoring again after an incomplete restore failed', 'Associated_Function': 'recoverUi()' });
  }
}

async function resumeUsbMode() {
  state.savedDefaults = await readSavedDefaultsOrLog('resumeUsbMode()');
  const usbConfig = looksLikeUsbMode(state.profile, await readLiveConfig());
  if (Number(state.activeSource) === 0 || !usbConfig) {
    console.warn({ 'Message': 'USB mode was on, but no presentation is running (e.g. after a reboot) or the configuration changed. Restoring the default configuration' });
    await stopUsbMode();
    return;
  }
  console.log('USB mode is "enabled", recovering USB UI and applying any UI configuration changes.');
  await setUsbUi(true);
  if (!await startUsbSession()) {
    stopUsbMode();
    await showAlert('usbFailedTitle', 'usbFailedText', 30);
  }
}

async function firstTimeSetup() {
  state.firstTimeSetup = true;
  console.warn({ 'Message': 'First Time Setup Initiated', 'Action': 'Running tests for USB mode..' });
  showSetupAlert();
  await mem.write('usbMode_Status', { state: false, fts: true });
  await setUsbUi(false);
  await applyAvatarCorrection(true);
  await sleep(500);
  const saved = await saveDefaults();
  await markUsbModeOn();
  try {
    await sleep(500);
    const { failed } = await runUsbMode(saved, { share: false });
    if (failed.length > 0) {
      console.error({ 'Message': 'These USB settings could not be set during the test run', 'Settings': failed, 'Associated_Function': 'firstTimeSetup()' });
    }
    await setUsbUi(true);
    await sleep(3000);
    await runDefaults();
    await setUsbUi(false);
    await sleep(3000);
    const status = await mem.read('usbMode_Status');
    if (status.fts) {
      throw new Error('First Time Setup could not store its result in USB_Mode_Storage');
    }
    if (status.restoreIncomplete) {
      throw new Error('First Time Setup could not restore the default configuration');
    }
  } catch (e) {
    await runDefaults(saved).catch((restoreError) => {
      console.error({ 'Error': restoreError, 'Message': 'Restoring after the failed First Time Setup failed', 'Associated_Function': 'firstTimeSetup()' });
    });
    await setUsbUi(false);
    throw e;
  }
  await attempt('firstTimeSetup()', 'Clearing alert', () => xapi.Command.UserInterface.Message.Alert.Clear());
  state.firstTimeSetup = false;
  state.activeSource = await currentPresentationSource();
  console.warn({ 'Message': 'First Time Setup Complete! USB Mode is Ready!' });
}


const TICK_MS = 1000;
const START_RETRY_TICKS = 3;  // a Presentation Start is sent at most once in this many ticks

const CALL_TIMEOUT_MS = 10000;  // an xAPI call of a tick that does not answer counts as no presentation / no signal
const ENABLE_CHECK_TICK_MS = 1500;  // a presentation that was started is checked after two of these (3 s)
const ENABLE_CHECK_TICKS = 2;

let lossWindow;  // { session, source, ticks, tick, lastStart, timer }

function cancelSourceLossCheck() {
  if (lossWindow === undefined) {
    return false;
  }
  clearTimeout(lossWindow.timer);
  lossWindow = undefined;
  return true;
}

function restoreSelfviewAfterDropout(session = state.usbSession) {
  queueTransition('Setting the camera image again', async () => {
    if (state.usbActive && state.usbSession === session) {
      await setUsbSelfview();
    }
  });
}

function handleSourceLoss(source) {
  const session = state.usbSession;
  if (lossWindow !== undefined && lossWindow.session === session) {
    return;
  }
  cancelSourceLossCheck();
  const ticks = Math.floor(Number(config.sourceLossGracePeriod) || 0);
  if (ticks <= 0) {
    endUsbModeForMissingSource();
    return;
  }
  console.warn({ 'Message': `HDMI signal lost, USB mode ends unless it comes back within ${ticks} seconds`, 'Source': source });
  lossWindow = { session, source, ticks, tick: 0, lastStart: -Infinity, timer: undefined };
  scheduleTick(lossWindow);
}

function scheduleTick(loss) {
  loss.timer = setTimeout(() => {
    sourceLossTick(loss).catch((e) => {
      console.error({ 'Error': e, 'Message': 'Checking the HDMI signal failed', 'Associated_Function': 'sourceLossTick()' });
      if (lossWindow === loss) {
        lossWindow = undefined;
        if (state.usbActive && state.usbSession === loss.session) {
          endUsbModeForMissingSource();
        }
      }
    });
  }, TICK_MS);
}

function bounded(description, task) {
  return attempt('sourceLossTick()', description, () => withTimeout(task(), CALL_TIMEOUT_MS, description));
}

async function presentationSource() {
  const source = await bounded('Reading the presentation source', currentPresentationSource);
  return Number(source) || 0;
}

async function sourceLossTick(loss) {
  const current = () => lossWindow === loss && state.usbActive && state.usbSession === loss.session;
  const finish = () => {
    if (lossWindow === loss) {
      lossWindow = undefined;
    }
  };
  if (!current()) {
    finish();
    return;
  }
  loss.tick++;
  if (await presentationSource() !== 0) {
    console.log('HDMI presentation is back, USB mode continues');
    finish();
    restoreSelfviewAfterDropout(loss.session);
    return;
  }
  const connector = Number(loss.source) || Number(await bounded('Reading "Video Presentation DefaultSource"', () => configNode('Video Presentation DefaultSource').get()));
  const signal = connector
    ? await bounded(`Reading Video Input Connector ${connector} SignalState`,
      () => xapi.Status.Video.Input.Connector[connector].SignalState.get())
    : undefined;
  if (!current()) {
    finish();
    return;
  }
  let started = false;
  if (signal === 'OK' && loss.tick - loss.lastStart > START_RETRY_TICKS) {
    loss.lastStart = loss.tick;
    console.log(`HDMI signal is back on connector ${connector}, restarting the presentation`);
    started = await bounded('Presentation Start', () => xapi.Command.Presentation.Start({ ConnectorId: connector }).then(() => true));
    if (!current()) {
      finish();
      return;
    }
  }
  if (loss.tick < loss.ticks) {
    scheduleTick(loss);
    return;
  }
  if (started && await presentationSource() !== 0) {
    console.log('HDMI presentation is back, USB mode continues');
    finish();
    restoreSelfviewAfterDropout(loss.session);
    return;
  }
  if (current()) {
    finish();
    endUsbModeForMissingSource();
  }
}

function endUsbModeForMissingSource() {
  if (!state.usbActive) {
    return;
  }
  stopUsbMode();
  showMissingSourceAlert();
}

function checkStoppedPresentation(source) {
  const session = state.usbSession;
  queueTransition('Checking the stopped presentation', async () => {
    await sleep(1000);
    if (!state.usbActive || state.usbSession !== session) {
      return;
    }
    if (Number(await currentPresentationSource()) !== 0) {
      console.log('A presentation is running again, USB mode continues');
      return;
    }
    const connector = Number(source) || 0;
    const signal = connector
      ? await bounded(`Reading Video Input Connector ${connector} SignalState`, () => xapi.Status.Video.Input.Connector[connector].SignalState.get())
      : undefined;
    if (signal !== undefined && signal !== 'OK' && state.usbActive && state.usbSession === session) {
      handleSourceLoss(connector);
      return;
    }
    stopUsbMode();
  });
}

async function checkPresentationAfterEnable() {
  const session = state.usbSession;
  const current = () => state.usbActive && state.usbSession === session;
  try {
    for (let tick = 0; tick < ENABLE_CHECK_TICKS; tick++) {
      await sleep(ENABLE_CHECK_TICK_MS);
    }
    if (!current() || await presentationSource() !== 0 || !current()) {
      return;
    }
    const connector = Number(await bounded('Reading "Video Presentation DefaultSource"', () => configNode('Video Presentation DefaultSource').get()));
    if (current()) {
      console.warn({ 'Message': 'No presentation is running after USB mode was enabled', 'Source': connector });
      handleSourceLoss(connector || undefined);
    }
  } catch (e) {
    console.error({ 'Error': e, 'Message': 'Checking the started presentation failed', 'Associated_Function': 'checkPresentationAfterEnable()' });
  }
}


function watchEnabling(enabling) {
  if (!enabling) {
    return;
  }
  enabling.then((shared) => {
    if (shared === false && state.usbActive) {
      handleSourceLoss();
    } else if (shared === true) {
      checkPresentationAfterEnable();
    }
  });
}

xapi.Event.UserInterface.Extensions.Panel.Clicked.on(async (event) => {
  if (!state.ready) {
    return;
  }
  switch (event.PanelId) {
    case PANEL_ENABLE:
      if (await getConfig('Video Monitors', 'Panel Clicked') === 'Auto') {
        showMonitorsAutoAlert();
      } else {
        watchEnabling(requestUsbMode());
      }
      break;
    case PANEL_DISABLE:
      stopUsbMode({ stopPresentation: !config.continuousShare });
      break;
    default:
      break;
  }
});

xapi.Event.UserInterface.Message.TextInput.Response.on((event) => {
  if (event.FeedbackId !== PIN_FEEDBACK_ID || !state.ready) {
    return;
  }
  watchEnabling(submitPin(event.Text));
});

xapi.Status.Standby.State.on((value) => {
  if (value === 'Standby' && state.ready) {
    stopUsbMode();
  }
});

xapi.Event.PresentationPreviewStarted.on((event) => {
  state.activeSource = event.LocalSource;
  if (cancelSourceLossCheck() && state.usbActive) {
    restoreSelfviewAfterDropout();
  }
  console.debug({ 'Message': 'Local presentation started', 'Source': event.LocalSource });
});

xapi.Event.PresentationPreviewStopped.on((event) => {
  if (state.firstTimeSetup) {
    return;
  }
  const source = event.LocalSource || state.activeSource;
  state.activeSource = 0;
  console.debug({
    'Message': event.Cause === 'noSignal'
      ? 'Local presentation stopped. USB Mode requires a source to be shared on screen for use.'
      : 'Local presentation stopped',
    'Cause': event.Cause
  });
  if (Date.now() < state.ownStopUntil) {
    state.ownStopUntil = 0;
    return;
  }
  if (!state.ready || !state.usbActive) {
    return;
  }
  if (event.Cause === 'noSignal') {
    handleSourceLoss(source);
  } else {
    checkStoppedPresentation(source);
  }
});

try {
  xapi.Config.Video.Output.HDMI.Passthrough.Allowed.on(onNativePassthroughChange);
} catch (e) {
  console.debug({ 'Message': 'Video Output HDMI Passthrough Allowed cannot be watched', 'Error': e });
}

xapi.Config.UserInterface.Language.on(() => {
  if (config.language !== 'auto') {
    return;
  }
  if (!state.ready) {
    state.languagePending = true;
    return;
  }
  updateLanguage();
});

init().catch((e) => failSafe('init', e));
