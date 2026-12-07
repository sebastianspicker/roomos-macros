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
 * Version: 2-6-2
 * Released: 03/24/21
 * Last Update: 11/08/2026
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

//Configuration and texts that are edited on the device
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
    welcomeTitle: 'USB Passthrough Mode',
    welcomeText: 'You can use all of the room cameras and microphones normally. In your conferencing software, choose the USB camera and USB microphone, and the room display (HDMI) as speaker. DO NOT ADJUST SELFVIEW.',
    welcomeDismiss: 'Dismiss',
    missingSourceTitle: 'No HDMI Input Detected',
    missingSourceText: 'The HDMI signal from the laptop was lost, so USB mode was ended. Check the HDMI cable and wake the laptop, then enable USB mode again.',
    pinTitle: 'Enter Pin to Unlock',
    pinText: 'USB mode has been pin protected by a system administrator.<p>Please enter the 4-8 digit numeric pin to unlock',
    pinPlaceholder: '4-8 Digit Pin',
    pinSubmit: 'Enter',
    pinUnlockedTitle: 'USB Mode Unlocked',
    pinUnlockedText: 'Enjoy your meeting',
    pinFailTitle: 'Invalid Pin, Try Again',
    setupTitle: '⚠ Setting up USB mode ⚠',
    setupText: 'Set-up detected, running initial USB mode check<p>Please wait until this prompt clears, about 10 seconds',
    monitorsAutoTitle: 'USB Mode Disabled',
    monitorsAutoText: 'The configuration "Video Monitors Auto" is not allowed because USB Passthrough will not work correctly. Follow the step-by-step instructions for configuring your codec web interface with manual monitor values, then restart the macros.',
    storageErrorTitle: 'USB Mode Unavailable',
    storageErrorText: 'USB mode is currently unavailable. Please ask your administrator to check the USB_Mode_Storage macro and the log of the USB mode macro.',
    restoreIncompleteTitle: 'Settings Not Fully Restored',
    restoreIncompleteText: 'USB mode was ended, but some room settings could not be restored. If audio or video does not work as usual, please contact your administrator.',
    usbFailedTitle: 'USB Mode Could Not Start',
    usbFailedText: 'Some settings for USB mode could not be applied, so the room was set back. Please ask your administrator to check the log of the USB mode macro.',
    privacyActiveTitle: 'Privacy Mode Is On',
    privacyActiveText: 'Please switch off privacy mode first, then enable USB mode.',
    pinLockedTitle: 'Too Many Wrong PIN Entries',
    pinLockedText: 'USB mode is temporarily locked after too many wrong PIN entries. Please try again later.',
    pinConfigInvalidTitle: 'PIN Not Set Up Correctly',
    pinConfigInvalidText: 'The PIN for USB mode is not set up correctly, so USB mode cannot be enabled. Please contact your administrator.',
    panelEnable: 'Enable USB Mode',
    panelDisable: 'Disable USB Mode'
  },
  de: {
    welcomeTitle: 'USB-Passthrough-Modus',
    welcomeText: 'Kameras und Mikrofone des Raums stehen Ihrem Laptop jetzt zur Verfügung. Wählen Sie in Ihrer Konferenzsoftware die USB-Kamera, das USB-Mikrofon und als Lautsprecher das Raumdisplay (HDMI). Bitte verändern Sie die Selbstansicht NICHT.',
    welcomeDismiss: 'Schließen',
    missingSourceTitle: 'Kein HDMI-Signal erkannt',
    missingSourceText: 'Das HDMI-Signal des Laptops ist ausgefallen, daher wurde der USB-Modus beendet. Prüfen Sie das HDMI-Kabel, wecken Sie den Laptop auf und aktivieren Sie den USB-Modus anschließend erneut.',
    pinTitle: 'PIN eingeben',
    pinText: 'Der USB-Modus ist durch eine PIN geschützt.<p>Bitte geben Sie die 4- bis 8-stellige PIN ein.',
    pinPlaceholder: '4- bis 8-stellige PIN',
    pinSubmit: 'OK',
    pinUnlockedTitle: 'USB-Modus entsperrt',
    pinUnlockedText: 'Viel Erfolg bei Ihrem Meeting',
    pinFailTitle: 'Falsche PIN, bitte erneut versuchen',
    setupTitle: '⚠ USB-Modus wird eingerichtet ⚠',
    setupText: 'Ersteinrichtung erkannt, der USB-Modus wird geprüft.<p>Bitte warten Sie, bis diese Meldung verschwindet (ca. 10 Sekunden).',
    monitorsAutoTitle: 'USB-Modus deaktiviert',
    monitorsAutoText: '„Video Monitors: Auto“ ist nicht zulässig, USB-Passthrough funktioniert damit nicht korrekt. Stellen Sie die Monitorwerte laut Installationsanleitung in der Weboberfläche manuell ein und starten Sie danach die Makros neu.',
    storageErrorTitle: 'USB-Modus nicht verfügbar',
    storageErrorText: 'Der USB-Modus ist derzeit nicht verfügbar. Bitte wenden Sie sich an Ihre Administration, damit das Makro „USB_Mode_Storage“ und das Protokoll des USB-Mode-Makros geprüft werden.',
    restoreIncompleteTitle: 'Einstellungen nicht vollständig wiederhergestellt',
    restoreIncompleteText: 'Der USB-Modus wurde beendet, einige Raumeinstellungen konnten aber nicht wiederhergestellt werden. Falls Bild oder Ton nicht wie gewohnt funktionieren, wenden Sie sich bitte an Ihre Administration.',
    usbFailedTitle: 'USB-Modus konnte nicht starten',
    usbFailedText: 'Einige Einstellungen für den USB-Modus ließen sich nicht setzen, der Raum wurde zurückgesetzt. Bitte wenden Sie sich an Ihre Administration.',
    privacyActiveTitle: 'Privatsphäre-Modus ist an',
    privacyActiveText: 'Bitte schalten Sie zuerst den Privatsphäre-Modus aus und aktivieren Sie dann den USB-Modus.',
    pinLockedTitle: 'Zu viele falsche PIN-Eingaben',
    pinLockedText: 'Der USB-Modus ist nach zu vielen falschen PIN-Eingaben vorübergehend gesperrt. Bitte versuchen Sie es später erneut.',
    pinConfigInvalidTitle: 'PIN nicht korrekt eingerichtet',
    pinConfigInvalidText: 'Die PIN für den USB-Modus ist nicht korrekt eingerichtet, daher kann der USB-Modus nicht aktiviert werden. Bitte wenden Sie sich an Ihre Administration.',
    panelEnable: 'USB-Modus aktivieren',
    panelDisable: 'USB-Modus beenden'
  }
};
//[USB Mode Configuration End]************************/

//DO NOT EDIT below this LINE. You do so at your own risk :)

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

//Resolves the paths that could not be set; skipped undefined values are not failures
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

//Runs tasks one at a time. A task that hangs (e.g. an xAPI call that never answers) is given up after timeoutMs
//so the queue moves on; a failure is logged with logDetails added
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

//Constants shared by the USB mode modules

//*****[General]************************/
const version = '2-6-2';

//The name is the key in USB_Mode_Storage, so detectMacroName only accepts plain names (else the shipped name is used)
const DEFAULT_MACRO_NAME = 'USB_Mode_Version_2';

const macroName = detectMacroName(DEFAULT_MACRO_NAME);

//The panel IDs are kept from earlier versions so existing buttons are reused
const PANEL_ENABLE = 'prjUSB_widget_disabled';  // shown while USB mode is off
const PANEL_DISABLE = 'prjUSB_widget_enabled';  // shown while USB mode is on
const PIN_FEEDBACK_ID = 'prjUSB_feedback_pin';
const PIN_REGEX = /^\d{4,8}$/;
const PIN_MAX_ATTEMPTS = 5;
const PIN_LOCKOUT_MS = 60000;          // doubles with every further lockout
const PIN_LOCKOUT_MAX_MS = 15 * 60000;

const connect = {
  'Space': 'PROJECT: USB Mode (External)',
  'SpaceURL': 'https://eurl.io/#L6Rcn39Rn',
  'Info': 'Join us in the project USB space to connect with other integrators, devs, partners and customers using USB mode'
};

const OWN_STOP_WINDOW_MS = 5000;
const TRANSITION_TIMEOUT_MS = 120000;
//One more restore this long after an incomplete one
const RESTORE_RETRY_MS = 30000;

//The runtime state of the macro

const state = {
  platform: undefined,
  profile: undefined,
  language: 'en',
  languagePending: false,  // the UI language changed before the macro was ready
  ready: false,            // true once a supported platform was detected and the UI recovered
  nativePassthrough: false, // Cisco's native HDMI passthrough ("Call from laptop") is on: the macro stays idle
  usbActive: false,
  usbSession: 0,           // counts USB mode starts, so a late source-loss check cannot act on a newer session
  firstTimeSetup: false,
  activeSource: 0,
  ownStopUntil: 0,         // the PresentationPreviewStopped of the macro's own Presentation Stop is expected until then
  savedDefaults: undefined, // copy of the defaults saved or read for the current USB session
  pinFailures: 0,
  pinLockouts: 0,
  pinLockedUntil: 0
};

//Platform profiles and the settings USB mode saves, applies and restores

//SystemUnit ProductPlatform -> USB mode profile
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

//Settings saved when USB mode starts and restored when it ends: [key in saved_Defaults, xConfiguration path].
//The keys keep the storage layout of earlier versions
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

//Restored when a saved value is missing (e.g. defaults saved by versions before 2-4-0) or invalid:
//the room UI visible and the room microphones off the line output
const SAFE_VALUES = {
  'UserInterface Features HideAll': 'False',
  'Audio Output Line 1 Mode': 'Off'
};

//Per profile, added to SAFE_VALUES: a Room 55 Single with the capture device on output 2 has one screen in normal use
//(Cisco setup guide: Video Monitors Single), so a Dual whose origin is unknown is not kept
const SAFE_PROFILE_VALUES = {
  room55: { 'Video Monitors': 'Single' }
};

function safeValues(profile) {
  return { ...SAFE_VALUES, ...SAFE_PROFILE_VALUES[profile] };
}

//Restored when a saved value is missing, per profile, and only for paths in the profile's saved settings and only
//where the device has the setting. Room 55: defaults saved by 2-4-0 have no 'audioOutHdmi_2.mode', and On is the device default
const MISSING_FALLBACKS = {
  room55: { 'Audio Output HDMI 2 Mode': 'On' }
};

//Without these USB mode cannot work: the picture on the capture output and the room microphones on the line output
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

//'Auto' or e.g. '1920_1080_60'
function validResolution(value) {
  return typeof value === 'string' && (value === 'Auto' || /^\d{3,4}_\d{3,4}_\d{2,3}$/.test(value));
}

//A stored value is only applied when it is plausible for its path; returns the value or undefined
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

//Settings applied while USB mode is on, as [xConfiguration path, value]
const USB_SETTINGS = {
  room55: () => [
    ['Video Monitors', 'Dual'],
    ['Audio Output Line 1 Mode', 'On'],
    ['Audio Output Line 1 OutputType', 'Microphone'],
    //The Inogeni mixes HDMI audio into its USB microphone, so the room playback on HDMI 2 would echo the laptop's call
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

//current: xConfiguration path -> live value. A value that could not be read (undefined) is not held against USB mode,
//but at least one USB setting must be confirmed, so a room that hides its UI on purpose never looks like USB mode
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

//The output that carries the self-view to the capture device: 2, or 3 on a Codec Pro with the third output for it
function captureConnector(profile, platform, override) {
  return selfviewMonitorRole(profile, platform, override) === 'Second' ? 2 : 3;
}

//With a single screen the touch panel avatar sits on output 2 in default mode; USB mode needs output 2 for the capture device
function avatarSettings(profile, monitors, defaultMode, correct) {
  const output2 = (role, offset) => [['Video Output Connector 2 MonitorRole', role], ['Video Output Connector 2 Location HorizontalOffset', offset]];
  const output3 = (role, offset) => [['Video Output Connector 3 MonitorRole', role], ['Video Output Connector 3 Location HorizontalOffset', offset]];
  switch (profile) {
    case 'room55':
    case 'plus':
      return correct && monitors === 'Single' && defaultMode ? output2('First', '0') : output2('Second', '1');
    case 'pro':
      if (correct && monitors === 'Single' && defaultMode) {
        return [...output2('First', '-1'), ...output3('First', '-1')];
      }
      if (correct && (monitors === 'Dual' || monitors === 'DualPresentationOnly')) {
        return defaultMode ? output3('First', '0') : output3('Third', '1');
      }
      return [...output2('Second', '0'), ...output3('Third', '1')];
    default:
      return [];
  }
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

//Messages between macros on the same device: a small JSON envelope sent with Message Send and received as a Message Send event

const COMMAND_TIMEOUT_MS = 15000;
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

//USB mode publishes its state on the bus of the collection (topic usb-mode/state), so other macros (Room_Reset) leave the room alone

const bus = createBus({ from: macroName, log: createLogger(macroName) });
let started = false;
//Soft_Mute's privacy mode (topic privacy/state): USB mode does not start while it is on
let privacyActive = false;
const privacyOn = () => privacyActive;

//Answers queries and publishes the state once. Called when the state is recovered, so the first answer is correct.
//Returns true when this call started the bus (and so published the state)
function startBus() {
  if (started) {
    return false;
  }
  started = true;
  try {
    bus.retain(TOPICS.USB_MODE, () => ({ active: state.usbActive }));
    bus.subscribe(TOPICS.PRIVACY, (data) => { privacyActive = Boolean(data && data.active); });
    bus.start();
    //No hurry: a Soft_Mute that starts later publishes its state itself
    bus.query(TOPICS.PRIVACY, 5000).catch(() => { });
  } catch (e) {
    console.debug({ 'Error': e, 'Message': 'The bus cannot be started', 'Associated_Function': 'startBus()' });
  }
  return true;
}

//Fire and forget: never throws, never rejects. Before startBus() nothing is sent, the start publishes the state itself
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

//Small helpers around the xAPI: the generic ones come from macros/shared/xapi.js, plus the transition queue of USB mode

//Enable/disable sequences run one at a time so a standby or presentation stop never interleaves with a mode switch.
//A task that hangs (e.g. an xAPI call that never answers) is given up after TRANSITION_TIMEOUT_MS so the queue moves on
const { queueTransition, currentTransition } = createTransitionQueue({ timeoutMs: TRANSITION_TIMEOUT_MS, logDetails: { 'Connect': connect } });

//Text lookup and language detection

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

//Storage in the macro USB_Mode_Storage, and the one-time migration from the legacy Memory_Storage
//(the engine is macros/shared/storage.js)

//--__--__--__--__--__--__
//Memory Related Macros

const STORAGE_MACRO = 'USB_Mode_Storage';
//Shared with other macros (e.g. Join Zoom); only ever read, for the migration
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

//Code 'NOT_FOUND' (storageError): the key is not stored; 'STORAGE_ERROR': USB_Mode_Storage could not be read, parsed or written
const mem = {
  'localScript': storage.localScript,
  'read': storage.read,
  'write': storage.write
};

//Creates USB_Mode_Storage when missing (existing data is never overwritten), then copies the entry of an earlier
//version from Memory_Storage once
const { memoryInit } = storage;

//Panels, alerts and prompts shown on the device

//*****[UI]**********************************************************/
function panelXml(name, color) {
  return `<Extensions>
          <Panel>
            <Origin>local</Origin>
            <Type>Home</Type>
            <Icon>Input</Icon>
            <Color>${color}</Color>
            <Name>${escapeXml(name)}</Name>
            <ActivityType>Custom</ActivityType>
          </Panel>
        </Extensions>`;
}

//Every 'Panel' entry of UserInterface Extensions List; undefined when the list could not be read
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

//The other custom panels that are visible now, hidden while USB mode is on when hideCustomPanels.inUsbMode is 'all'
async function listOtherPanels() {
  const panels = await listPanels() || [];
  return panels
    .filter(panel => panel.PanelId !== PANEL_ENABLE && panel.PanelId !== PANEL_DISABLE && panel.Visibility !== 'Hidden')
    .map(panel => String(panel.PanelId));
}

//Checked on every start, so the button names follow the configured language; unchanged panels are not saved again
async function savePanels() {
  const panels = await listPanels();
  for (const [panelId, key, color] of [[PANEL_ENABLE, 'panelEnable', '#335A9A'], [PANEL_DISABLE, 'panelDisable', '#FFA300']]) {
    const existing = panels && panels.find(panel => panel.PanelId === panelId);
    if (existing && existing.Name === t(key)) {
      continue;
    }
    await attempt('savePanels()', 'Saving panel', () => xapi.Command.UserInterface.Extensions.Panel.Save({ PanelId: panelId }, panelXml(t(key), color)));
  }
}

function setPanelVisibility(panelId, visibility) {
  return attempt('setPanelVisibility()', `Panel "${panelId}" visibility`,
    () => xapi.Command.UserInterface.Extensions.Panel.Update({ PanelId: panelId, Visibility: visibility }));
}

function setHideAll(on) {
  return attempt('setHideAll()', 'UserInterface Features HideAll', () => xapi.Config.UserInterface.Features.HideAll.set(on ? 'True' : 'False'));
}

//With hideCustomPanels.inUsbMode 'all' the panels hidden for this session are in the saved defaults,
//and runDefaults() shows them again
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

//The panels hidden for this session (hideCustomPanels.inUsbMode 'all') are shown again
async function showSavedHiddenPanels() {
  const saved = state.savedDefaults;
  if (saved && Array.isArray(saved.hiddenPanels)) {
    for (const panelId of saved.hiddenPanels) {
      await setPanelVisibility(panelId, 'Auto');
    }
  }
}

//HideAll is only set to True here; runDefaults() restores the value it had before USB mode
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

function showWelcomePrompt() {
  if (state.firstTimeSetup || !config.welcomePrompt.enabled) {
    return;
  }
  attempt('showWelcomePrompt()', 'Prompt', () => xapi.Command.UserInterface.Message.Prompt.Display({
    Title: t('welcomeTitle'),
    Text: t('welcomeText'),
    Duration: config.welcomePrompt.duration,
    'Option.1': t('welcomeDismiss')
  }));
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

//Enabling and disabling USB mode, the saved defaults and the screen share

//*****[USB Mode]***********************************/
async function currentPresentationSource() {
  const instances = await attempt('currentPresentationSource()', 'Reading Conference Presentation LocalInstance',
    () => xapi.Status.Conference.Presentation.LocalInstance.get());
  if (Array.isArray(instances) && instances.length > 0) {
    return instances[0].Source;
  }
  console.debug('No active local presentation found. Defaulting active source to 0');
  return 0;
}

//*****[PIN]***********************************/
function pinConfigValid() {
  return PIN_REGEX.test(String(config.pinProtection.pin));
}

//The wrong entries and the lockout are kept in the storage, so a restart of the macro does not clear them
const PIN_KEY = 'usbMode_Pin';

function storePinState() {
  mem.write(PIN_KEY, { failures: state.pinFailures, lockouts: state.pinLockouts, lockedUntil: state.pinLockedUntil })
    .catch((e) => console.warn({ 'Error': e, 'Message': 'The PIN lockout cannot be stored', 'Associated_Function': 'storePinState()' }));
}

//Reads the stored lockout at the start. A lockout is cut to the longest one, so a wrong clock cannot lock Enable for good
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
  //A clock that was stepped back must not stretch the lockout beyond its maximum
  state.pinLockedUntil = Math.min(state.pinLockedUntil, Date.now() + PIN_LOCKOUT_MAX_MS);
  return Date.now() < state.pinLockedUntil;
}

function showPinLocked() {
  showAlert('pinLockedTitle', 'pinLockedText', 10);
}

//Resolves like startUsbMode() when USB mode is started, otherwise undefined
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

//After PIN_MAX_ATTEMPTS wrong entries Enable is locked, 60 s doubling with every further lockout up to 15 min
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

//Resolves false when the presentation could not be started, so the caller can wait for the HDMI signal
function startUsbMode() {
  if (state.usbActive) {
    return currentTransition();
  }
  //Privacy owns the microphones and Do Not Disturb: USB mode would store them as the room defaults and put them back afterwards
  if (privacyOn()) {
    showAlert('privacyActiveTitle', 'privacyActiveText', 10);
    return undefined;
  }
  state.usbActive = true;
  publishUsbState();
  state.usbSession++;
  const session = state.usbSession;
  return queueTransition('Enabling USB mode', async () => {
    let saved;
    try {
      saved = await saveDefaults();
      await markUsbModeOn();
    } catch (e) {
      //Only this session: a Disable and a new Enable pressed meanwhile own the state now
      if (state.usbSession === session) {
        //Nothing was changed yet, so the "Enable USB Mode" button can simply be pressed again
        state.usbActive = false;
        publishUsbState();
        showAlert('storageErrorTitle', 'storageErrorText', 30);
      }
      throw e;
    }
    //The queue gave up on this transition (timeout) and later ones may be running: do not apply USB mode in parallel
    if (state.usbSession !== session || !state.usbActive) {
      return undefined;
    }
    await setUsbUi(true);
    const { shared, failed } = await runUsbMode(saved);
    if (!await criticalSettingsApplied(saved, failed)) {
      //Only this session: a Disable (and a new Enable) pressed meanwhile has its own transition
      if (state.usbActive && state.usbSession === session) {
        //Not awaited: the restore is queued after this transition
        stopUsbMode({ stopPresentation: !config.continuousShare });
        showAlert('usbFailedTitle', 'usbFailedText', 30);
      }
      return undefined;
    }
    return shared;
  });
}

//A setting USB mode cannot work without that failed is tried once more; false when it still fails. After a retry that
//worked the camera image is set again, as it must come last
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

//stopPresentation is queued with the restore, so a Disable pressed while USB mode is still starting
//stops the presentation that start-up shares, not one that is not running yet
function stopUsbMode({ stopPresentation = false } = {}) {
  if (!state.usbActive) {
    return currentTransition();
  }
  state.usbActive = false;
  publishUsbState();
  const session = state.usbSession;
  return queueTransition('Disabling USB mode', async () => {
    const failedSettings = [];
    try {
      await setUsbUi(false);
      await runDefaults(undefined, failedSettings);
    } catch (e) {
      //USB mode stays off: the room UI is shown again so the room stays usable
      console.error({ 'Error': e, 'Message': 'Restoring the default configuration failed', 'Associated_Function': 'stopUsbMode()' });
      //HideAll is only reset when the original was not True
      if (!state.savedDefaults || state.savedDefaults.userInterface_HideAll !== 'True') {
        await setHideAll(false);
      }
      await setPanels(false);
    }
    if (stopPresentation) {
      //Enable is visible again by now; the stop event must not end a USB mode that was enabled in the meantime.
      //Only a running presentation sends that event, otherwise a later, real stop would be ignored
      if (Number(state.activeSource) !== 0) {
        state.ownStopUntil = Date.now() + OWN_STOP_WINDOW_MS;
      }
      await attempt('stopUsbMode()', 'Presentation Stop', () => xapi.Command.Presentation.Stop());
    }
    if (failedSettings.length > 0) {
      //Not awaited: one more try of the failed settings later, unless USB mode was enabled again (a new stop schedules its own)
      sleep(RESTORE_RETRY_MS).then(() => queueTransition('Retrying the restore', async () => {
        if (!state.usbActive && state.usbSession === session) {
          if ((await applyConfig(failedSettings, 'stopUsbMode()')).length === 0) {
            await mem.write('usbMode_Status', { state: false, fts: false });
          }
        }
      }));
    }
  });
}

//Resolution of the capture output, only when config.captureOutputResolution is set and valid
function captureResolutionPath() {
  if (!config.captureOutputResolution || !validResolution(config.captureOutputResolution)) {
    return undefined;
  }
  return `Video Output Connector ${captureConnector(state.profile, state.platform, config.sx80_Mx700_800_selfviewOutput)} Resolution`;
}

//[key in saved_Defaults, xConfiguration path] of the capture output resolution; empty when it is left untouched
function captureSavedSettings() {
  const path = captureResolutionPath();
  return path ? [['outputResolution_capture', path]] : [];
}

//[key in saved_Defaults, xConfiguration path] of every setting USB mode saves for the current profile
function savedSettings() {
  return [...SAVED_SETTINGS[state.profile], ...SAVED_SETTINGS.all, ...captureSavedSettings()];
}

//xConfiguration path -> live value of every saved setting; undefined when it could not be read
async function readLiveConfig() {
  const current = {};
  for (const [, path] of savedSettings()) {
    current[path] = await getConfig(path, 'readLiveConfig()');
  }
  return current;
}

//Resolves undefined only when no defaults are stored (not found). A storage error or an entry that is not an
//object is thrown, so it never looks like "no stored defaults"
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

//Only a status that is not stored counts as complete; a storage error is thrown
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
  //The room is still (or again) configured for USB mode: the live values are not the originals
  if (looksLikeUsbMode(state.profile, current) || await restoreWasIncomplete()) {
    const stored = await readSavedDefaults();
    if (stored) {
      console.warn({ 'Message': 'The room still looks like USB mode, the stored defaults are kept', 'Associated_Function': 'saveDefaults()' });
      state.savedDefaults = stored;
      return stored;
    }
    console.warn({ 'Message': 'The room still looks like USB mode and no defaults are stored, saving safe values', 'Associated_Function': 'saveDefaults()' });
    const safe = safeValues(state.profile);
    for (const [key, path] of savedSettings()) {
      if (safe[path] !== undefined) {
        setKey(saved, key, safe[path]);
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

//saved: the defaults saveDefaults() just stored; share: false runs without starting a presentation (first time setup).
//Resolves { shared, failed }: shared is false when the presentation could not be started, failed lists the
//settings that could not be set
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
  await startUsbSession();
  return { shared, failed };
}

//Stored before USB mode changes anything (the UI included), so a restart in the middle of enabling
//finds USB mode on and restores the saved defaults instead of leaving a half-enabled room
function markUsbModeOn() {
  return mem.write('usbMode_Status', { state: true, fts: false });
}

//The parts of USB mode that do not survive a reboot
async function startUsbSession() {
  await attempt('startUsbSession()', 'Conference DoNotDisturb Activate', () => xapi.Command.Conference.DoNotDisturb.Activate({ Timeout: 1440 }));
  await attempt('startUsbSession()', 'Audio VuMeter Start', () => xapi.Command.Audio.VuMeter.Start({ ConnectorId: 2, ConnectorType: 'Microphone' }));
  //Users mute in Zoom/Teams; HideAll hides the room mute button, so a muted room would stay muted
  await attempt('startUsbSession()', 'Audio Microphones Unmute', () => xapi.Command.Audio.Microphones.Unmute());
  await applyAvatarCorrection(false);
  await sleep(500);
  //Changing self-view should always run last, it is the camera image sent to the USB capture device
  await setUsbSelfview();
}

//The camera image on the capture output; set after the share, also again when the presentation is back after a dropout
function setUsbSelfview() {
  return attempt('setUsbSelfview()', 'Video Selfview Set', () => xapi.Command.Video.Selfview.Set({
    Mode: 'On',
    FullscreenMode: 'On',
    OnMonitorRole: selfviewMonitorRole(state.profile, state.platform, config.sx80_Mx700_800_selfviewOutput)
  }));
}

//Takes the room out of USB mode when the original values are unknown: room UI visible, microphones off the
//line output, camera image off output 2
async function applySafeRestore() {
  console.warn({ 'Message': 'Applying the safe default configuration', 'Associated_Function': 'applySafeRestore()' });
  const safe = safeValues(state.profile);
  const failed = await applyConfig(Object.keys(safe).map(path => [path, safe[path]]), 'applySafeRestore()');
  await attempt('applySafeRestore()', 'Video Selfview Set', () => xapi.Command.Video.Selfview.Set({ Mode: 'Off', FullscreenMode: 'Off' }));
  await attempt('applySafeRestore()', 'Conference DoNotDisturb Deactivate', () => xapi.Command.Conference.DoNotDisturb.Deactivate());
  await attempt('applySafeRestore()', 'Audio VuMeter Stop', () => xapi.Command.Audio.VuMeter.Stop({ ConnectorId: 2, ConnectorType: 'Microphone' }));
  //The original is unknown; On is the device default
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

//Resolves true when everything was restored.
//saved: the defaults to restore; without it the stored defaults are used, else the copy kept in state.savedDefaults.
//Missing defaults, or storage that cannot be read, never throw, the safe configuration is applied instead.
//failedSettings (optional array) receives the [path, value] pairs that still failed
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
  //A fallback for a value that was not saved is only used where the device has the setting: a path it lacks (undefined
  //here) is left out, otherwise every restore would fail on it
  const missing = {};
  for (const [path, fallback] of Object.entries(MISSING_FALLBACKS[state.profile] || {})) {
    missing[path] = await getConfig(path, 'runDefaults()') === undefined ? undefined : fallback;
  }
  const safe = safeValues(state.profile);
  //hzOffset_1 is saved for USB mode but never changed by it, so it is left as it is.
  //Invalid or missing values fall back to the safe values, without one the setting is skipped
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
  const profileSettings = restore([...SAVED_SETTINGS[state.profile], ...captureSavedSettings()], missing);
  const allSettings = restore(SAVED_SETTINGS.all);
  //Each value may be plausible on its own while together they describe USB mode (saved while the room was in it):
  //the UI and the microphones on the line output then get the safe values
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
  //Changing self-view should always run last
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

//Resolves true when Presentation Start succeeded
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

//Start-up: platform detection, UI recovery after a restart, the first time setup and the fail-safe

const STATUS_READ_ATTEMPTS = 3;
//A read at the start that does not answer would keep init() pending for good
const START_READ_TIMEOUT_MS = 15000;
const NATIVE_PASSTHROUGH_PATH = 'Video Output HDMI Passthrough Allowed';

//*****[Init]***********************************/
async function init() {
  try {
    await begin();
  } finally {
    //The state is recovered (or the start gave up), so the first answer to a query is correct
    startBus();
  }
}

async function begin() {
  state.language = await detectLanguage();
  await memoryInit();
  await loadPinState();
  if (await getConfig('Video Monitors', 'init()') === 'Auto') {
    await failSafe('monitors-auto');
    return;
  }
  const platform = await withTimeout(xapi.Status.SystemUnit.ProductPlatform.get(), START_READ_TIMEOUT_MS, 'Status SystemUnit ProductPlatform');
  const profile = PROFILES[platform];
  console.log(`System Detected: "${platform}". Assigning the "${profile}" profile for USB Mode`);
  if (!SUPPORTED_PROFILES.includes(profile)) {
    reportUnsupported(platform, profile);
    await failSafe('unsupported-platform');
    return;
  }
  state.platform = platform;
  state.profile = profile;
  checkPinConfig();
  checkCaptureResolution();
  if (await nativePassthroughAllowed()) {
    await idleForNativePassthrough();
    return;
  }
  state.activeSource = await currentPresentationSource();
  await recoverUi();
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
  }
}

function checkCaptureResolution() {
  if (config.captureOutputResolution && !validResolution(config.captureOutputResolution)) {
    console.warn({ 'Message': `captureOutputResolution "${config.captureOutputResolution}" is ignored, use 'Auto' or e.g. '1920_1080_60'` });
  }
}

//*****[Native HDMI passthrough]***********************************/
//Cisco's "Call from laptop" uses the same converter and outputs, so the macro stays idle while it is on.
//A configuration that cannot be read counts as not available
async function nativePassthroughAllowed() {
  try {
    return await withTimeout(configNode(NATIVE_PASSTHROUGH_PATH).get(), START_READ_TIMEOUT_MS, NATIVE_PASSTHROUGH_PATH) === 'True';
  } catch (e) {
    console.debug({ 'Message': `${NATIVE_PASSTHROUGH_PATH} cannot be read, USB mode starts as usual`, 'Error': e });
    return false;
  }
}

//The room microphones are still on the line output
function micOnLineOut(current) {
  return current['Audio Output Line 1 OutputType'] === 'Microphone' && current['Audio Output Line 1 Mode'] === 'On';
}

//The stored defaults, or undefined when they are not stored or cannot be read (logged)
async function readSavedDefaultsOrLog(context) {
  try {
    return await readSavedDefaults();
  } catch (e) {
    console.error({ 'Error': e, 'Message': 'The saved defaults cannot be read', 'Associated_Function': context });
    return undefined;
  }
}

//A USB configuration that is still on (e.g. USB mode was on before the native mode was enabled) is restored first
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

//Configuration change at runtime. True: an active USB mode ends with a restore and the panels are hidden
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

//The macro gives up but leaves the room usable: a USB configuration that no running USB session explains is undone,
//both USB panels are hidden and the admin is told. state.ready stays false, the macro is never deactivated or restarted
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
    //The macro stops handling USB mode, so a session that is still on counts as gone
    state.usbActive = false;
    publishUsbState();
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

//Restores the UI of the last known state, or runs the first time setup when there is none
async function recoverUi() {
  await savePanels();
  console.log(`Checking USB Mode's last known state...`);
  let status;
  //A save of the storage may be in progress just now, so a failed read is retried before the macro gives up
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
      await sleep(2000);
    }
  }
  if (!status || status.fts) {
    //Without a stored state the live configuration would be saved as the defaults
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
    //The first answer to a query is right from here on, before the restore work below; the start publishes the state itself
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
  //The native passthrough was turned on while the UI was recovered: the panels the recovery showed are hidden again
  if (state.nativePassthrough) {
    state.ready = false;
    await hideUsbPanels();
    return;
  }
  state.ready = true;
  if (state.languagePending) {
    state.languagePending = false;
    await updateLanguage();
  }
}

//The last restore did not finish. When the room is still configured for USB mode or the microphones are still on
//the line output, the restore is tried again (its alert and status handling are the ones of runDefaults())
async function retryIncompleteRestore() {
  try {
    const current = await readLiveConfig();
    if (!looksLikeUsbMode(state.profile, current) && !micOnLineOut(current)) {
      return;
    }
    console.warn({ 'Message': 'The last restore was incomplete and the room is still configured for USB mode, restoring again', 'Associated_Function': 'recoverUi()' });
    await runDefaults(await readSavedDefaultsOrLog('recoverUi()') || state.savedDefaults);
  } catch (e) {
    console.error({ 'Error': e, 'Message': 'Restoring again after an incomplete restore failed', 'Associated_Function': 'recoverUi()' });
  }
}

//After a macro restart the presentation is still running and USB mode carries on. After a reboot it is not,
//and the session settings (self-view, Do Not Disturb) are gone, so USB mode ends instead of leaving the UI hidden.
//The live configuration is checked before the UI is touched, so the HideAll value is the one USB mode left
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
  await startUsbSession();
}

//Runs USB mode once without a presentation and restores the defaults, so the saved defaults and the storage are
//tried before first use. A setting that cannot be set is logged, it does not stop the setup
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
    //Reads the defaults back from USB_Mode_Storage, which checks the storage as well
    await runDefaults();
    await setUsbUi(false);
    await sleep(3000);
    //Only finish when the result was stored, otherwise the next start would run the setup again
    const status = await mem.read('usbMode_Status');
    if (status.fts) {
      throw new Error('First Time Setup could not store its result in USB_Mode_Storage');
    }
    //An incomplete restore leaves the room configured for USB mode: the catch restores the in-memory defaults
    if (status.restoreIncomplete) {
      throw new Error('First Time Setup could not restore the default configuration');
    }
  } catch (e) {
    //The room is (partly) in USB mode: restore what was saved at the start of the setup
    await runDefaults(saved).catch((restoreError) => {
      console.error({ 'Error': restoreError, 'Message': 'Restoring after the failed First Time Setup failed', 'Associated_Function': 'firstTimeSetup()' });
    });
    await setUsbUi(false);
    throw e;
  }
  await attempt('firstTimeSetup()', 'Clearing alert', () => xapi.Command.UserInterface.Message.Alert.Clear());
  state.firstTimeSetup = false;
  //Presentation events are ignored during the setup, so the active source is read again
  state.activeSource = await currentPresentationSource();
  console.warn({ 'Message': 'First Time Setup Complete! USB Mode is Ready!' });
}

//Grace period for a lost HDMI signal and what happens when it does not come back

//*****[Source loss]***********************************/
//A short HDMI dropout (the laptop switching between mirror and extend, a loose adapter) should not end USB mode mid-meeting.
//The grace period is a chain of one second ticks; each tick restarts the presentation as soon as the signal is back
const TICK_MS = 1000;
const START_RETRY_TICKS = 3;  // a Presentation Start is sent at most once in this many ticks

const CALL_TIMEOUT_MS = 10000;  // an xAPI call of a tick that does not answer counts as no presentation / no signal
const ENABLE_CHECK_TICK_MS = 1500;  // a presentation that was started is checked after two of these (3 s)
const ENABLE_CHECK_TICKS = 2;

let lossWindow;  // { session, source, ticks, tick, lastStart, timer }

//True when a grace period was running
function cancelSourceLossCheck() {
  if (lossWindow === undefined) {
    return false;
  }
  clearTimeout(lossWindow.timer);
  lossWindow = undefined;
  return true;
}

//The presentation is back after a dropout: the camera image is set again after it. Queued, so a Disable in between wins
function restoreSelfviewAfterDropout(session = state.usbSession) {
  queueTransition('Setting the camera image again', async () => {
    if (state.usbActive && state.usbSession === session) {
      await setUsbSelfview();
    }
  });
}

function handleSourceLoss(source) {
  const session = state.usbSession;
  //A further noSignal stop in the same session keeps the running deadline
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

//A call that fails or does not answer in time resolves undefined, so a hung call can never keep the window open
function bounded(description, task) {
  return attempt('sourceLossTick()', description, () => withTimeout(task(), CALL_TIMEOUT_MS, description));
}

//0 when no local presentation is running or it cannot be read in time
async function presentationSource() {
  const source = await bounded('Reading the presentation source', currentPresentationSource);
  return Number(source) || 0;
}

//Each xAPI call can take a moment, so every step first checks that USB mode was not disabled (or disabled and
//enabled again) and that the window was not cancelled by a started presentation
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
  //Last tick: a presentation started just now counts as back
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

//A presentation stopped on purpose (e.g. from the web interface or another macro) ends USB mode without the
//missing source alert, unless a presentation is running again a second later. A stop whose source has no signal
//(the device may name another Cause than noSignal for it) gets the grace period of a dropout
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
    //Not awaited: it is queued after this check
    stopUsbMode();
  });
}

//USB mode was enabled and Presentation Start resolved. A device that never reports PresentationPreviewStopped
//(the share failed quietly) would otherwise stay in USB mode with nothing on the screen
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

//Entry point: registers the event handlers and starts the macro

//enabling: the promise of startUsbMode(), or undefined when USB mode was not started.
//When the presentation could not be started, USB mode waits for the HDMI signal like after a dropout.
//When it was started, a moment later it is checked that it is running, so a device that never reports
//PresentationPreviewStopped still gets the grace period and the alert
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

//*****[Events]***********************************/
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
  //Back after a dropout: the camera image is set again after the share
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
  //Only a stop while USB mode is on matters; pressing "Disable USB Mode" turns it off before stopping the presentation
  if (!state.ready || !state.usbActive) {
    return;
  }
  if (event.Cause === 'noSignal') {
    handleSourceLoss(source);
  } else {
    checkStoppedPresentation(source);
  }
});

//An unknown path must never stop init()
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
    //Applied by recoverUi() once the macro is ready
    state.languagePending = true;
    return;
  }
  updateLanguage();
});

init().catch((e) => failSafe('init', e));
