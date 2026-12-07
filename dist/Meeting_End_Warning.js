/********************************************************
Meeting_End_Warning 1-0-2

Warns the people in a Cisco RoomOS room before the current booking ends: an alert on the screen ("This meeting ends in 5
minutes (at 14:00).") at the configured times, optionally with a sound and a note that the room is booked again right after.
Optionally asks at the end time whether a call should be ended when the next booking starts within 15 minutes. Only warns
when the room is in use (a call, a presentation or people present), as configured. Never ends a call without a tap.
English and German texts.

Changelog
1-0-2  The configuration check and the alert use the shared helpers (no change in behaviour)
1-0-1  A failing async handler of the bookings is logged;
       a configuration block that lacks a setting no longer stops the macro (the default is used)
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
********************************************************/
import xapi from 'xapi';

//Configuration that is edited on the device
//[Meeting_End_Warning Configuration Start]************************/
const config = {
  // Minutes before the end of the current booking at which the alert is shown: 1 to 60, no duplicates, at most 4 values
  warnings: [10, 5],

  // When the alert is shown: 'call' (only in a call), 'callOrPresence' (in a call, while presenting or when people are in the room),
  // 'always' (whenever there is a booking)
  when: 'callOrPresence',

  // How long the alert stays on the screen (5 to 60 seconds)
  alertSeconds: 20,

  // true: play a short sound with the alert
  sound: true,

  // true: add "The room is booked again from HH:MM" when the next booking starts within 15 minutes of the end
  mentionNextBooking: true,

  // true: at the end time, while still in a call and when the next booking starts within 15 minutes, a prompt "End call" / "Continue".
  // A call is only ended by a tap on "End call"
  endPrompt: false,

  // 'auto' follows the device UI language (German -> 'de', anything else -> 'en'); 'en' or 'de' forces one
  language: 'auto',

  // Overrides of single texts (keys: alertTitle, alertText, alertTextOne, alertNext, promptTitle, promptText, optionEnd, optionContinue), e.g.
  // texts: { en: { alertTitle: 'Time is nearly up' }, de: { alertTitle: 'Gleich ist Schluss' } }
  // {minutes} and {time} in the texts are replaced
  texts: { en: {}, de: {} }
};
//[Meeting_End_Warning Configuration End]************************/

//DO NOT EDIT below this LINE. You do so at your own risk :)

//Tree-shaking would inline unchanged values of the object above, so a value edited on the device would have no effect.
//Rollup must see config passed to a call that may change it. The object stays extensible (not sealed), so the macro can add
//a default for a key that an older block lacks
Object.assign(config, {});

//Generic helpers around the xAPI, shared by the bundled macros: sleep, key paths, safe config access and the transition queue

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

//The bookings of the device (Bookings List): the booking that contains now and the one after it, looked at again on the events of
//the bookings, at least every 15 minutes, and at the next start or end (a timer sleeps at most one hour and looks again).
//Titles and organizers are never logged; the log lines carry times only, at debug level

const HOUR_MS = 3600000;
const POLL_MS = 900000;
const COMMAND_TIMEOUT_MS$1 = 15000;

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
function createBookings({
  log, onChange, days = 1, maxSleepMs = HOUR_MS, pollMs = POLL_MS, timeoutMs = COMMAND_TIMEOUT_MS$1,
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

//Default texts; single texts can be overridden in config.texts
const texts = {
  en: {
    alertTitle: 'Meeting ends soon',
    alertText: 'This meeting ends in {minutes} minutes (at {time}).',
    alertTextOne: 'This meeting ends in 1 minute (at {time}).',
    alertNext: 'The room is booked again from {time}.',
    promptTitle: 'Meeting ends',
    promptText: 'The booking has ended and the room is booked again from {time}. End the call?',
    optionEnd: 'End call',
    optionContinue: 'Continue'
  },
  de: {
    alertTitle: 'Besprechung endet bald',
    alertText: 'Diese Besprechung endet in {minutes} Minuten (um {time} Uhr).',
    alertTextOne: 'Diese Besprechung endet in 1 Minute (um {time} Uhr).',
    alertNext: 'Der Raum ist ab {time} Uhr wieder gebucht.',
    promptTitle: 'Besprechung endet',
    promptText: 'Die Buchung ist zu Ende und der Raum ist ab {time} Uhr wieder gebucht. Anruf beenden?',
    optionEnd: 'Anruf beenden',
    optionContinue: 'Weiter'
  }
};

//A macro's data in its own storage macro ("var memory = {...}", one entry per macro), and a one-time legacy migration
//Object property names that would reach the prototype of the storage object; never used as a macro name
const RESERVED_NAMES = ['__proto__', 'constructor', 'prototype'];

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

//Constants shared by the Meeting_End_Warning modules

//Only the name in the log lines; the macro has no storage
const macroName = detectMacroName('Meeting_End_Warning');
const FB_END = 'prjMEW_fb_end';
//The numbers of the options of the prompt (Option.1, Option.2)
const OPTION_END = '1';

const COMMAND_TIMEOUT_MS = 15000;
const MINUTE_MS = 60000;
//The prompt at the end stays this long
const PROMPT_SECONDS = 30;
//The next booking counts as "right after" when it starts within this long after the end
const NEXT_BOOKING_MS = 15 * MINUTE_MS;
//A timer sleeps at most this long and then checks the time again
const MAX_SLEEP_MS = 3600000;
//A timer that is due within this long after a look at the bookings still fires
const GRACE_MS = 2000;
//A timer that fires later than this after its time (the device was busy or the clock was set) is skipped
const LATE_MS = 2 * MINUTE_MS;
//ASSUMPTION, to verify on a device: the name of a sound for Audio Sound Play
const SOUND = 'Alert';

const WHEN_MODES = ['call', 'callOrPresence', 'always'];
const MAX_WARNINGS = 4;
const MAX_WARNING_MINUTES = 60;
const MIN_ALERT_SECONDS = 5;
const MAX_ALERT_SECONDS = 60;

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

const isMinutes = (value) => isWhole(value, 1, MAX_WARNING_MINUTES);

function checkConfig(log) {
  const warn = configWarn(log);

  const list = config.warnings;
  if (!Array.isArray(list) || list.length > MAX_WARNINGS || !list.every(isMinutes) || new Set(list).size !== list.length) {
    warn(`warnings must be a list of at most ${MAX_WARNINGS} different whole numbers from 1 to ${MAX_WARNING_MINUTES}, [10, 5] is used`);
    config.warnings = [10, 5];
  } else {
    //The longest time first
    config.warnings = [...list].sort((a, b) => b - a);
  }
  if (!WHEN_MODES.includes(config.when)) {
    warn(`when must be 'call', 'callOrPresence' or 'always', 'callOrPresence' is used`);
    config.when = 'callOrPresence';
  }
  if (!Number.isInteger(config.alertSeconds) || config.alertSeconds < MIN_ALERT_SECONDS || config.alertSeconds > MAX_ALERT_SECONDS) {
    warn(`alertSeconds must be a whole number from ${MIN_ALERT_SECONDS} to ${MAX_ALERT_SECONDS}, 20 is used`);
    config.alertSeconds = 20;
  }
  checkFlags(config, [['sound', true], ['mentionNextBooking', true], ['endPrompt', false]], warn);
  checkLanguageAndTexts(config, warn);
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
function showAlert(title, text, seconds, context, description = 'Showing the alert') {
  return runCommand(description, () => xapi.Command.UserInterface.Message.Alert.Display({
    Title: title, Text: text, Duration: seconds
  }), { context, label: 'Alert Display' });
}

//Status Conference Presentation LocalInstance: a filled list or an object
function isSharing(value) {
  return Array.isArray(value) ? value.length > 0 : isPlainObject(value);
}

//Status RoomAnalytics PeoplePresence
function parsePresence(value) {
  return value === 'Yes' ? true : (value === 'No' ? false : undefined);
}

//Whether the room is in use, read from the device when a warning is due

function createConditions({ log }) {
  let notedPresence = false;

  const read = (what, task) => attempt('createConditions()', `Reading ${what}`, () => withTimeout(task(), COMMAND_TIMEOUT_MS, what));

  async function inCall() {
    return Number(await read('NumberOfActiveCalls', () => xapi.Status.SystemUnit.State.NumberOfActiveCalls.get())) > 0;
  }

  //ASSUMPTION, to verify on a device: Status Conference Presentation LocalInstance is an empty list when nothing is shared
  //and a list (or object) with the instance otherwise
  async function presenting() {
    return isSharing(await read('Conference Presentation LocalInstance', () => xapi.Status.Conference.Presentation.LocalInstance.get()));
  }

  //ASSUMPTION, to verify on a device: Status RoomAnalytics PeoplePresence is 'Yes' or 'No' and is only filled when presence detection
  //is on; true or false, undefined when the status is not available
  async function presence() {
    try {
      const value = await withTimeout(xapi.Status.RoomAnalytics.PeoplePresence.get(), COMMAND_TIMEOUT_MS, 'PeoplePresence');
      return parsePresence(value);
    } catch {
      return undefined;
    }
  }

  //mode: the option "when". The status is read now, not remembered from earlier
  async function inUse(mode) {
    if (mode === 'always') {
      return true;
    }
    if (await inCall()) {
      return true;
    }
    if (mode === 'call') {
      return false;
    }
    if (await presenting()) {
      return true;
    }
    const people = await presence();
    if (people === undefined && !notedPresence) {
      notedPresence = true;
      log.info({ 'Message': 'RoomAnalytics PeoplePresence is not available, only a call or a presentation counts as use of the room', 'Associated_Function': 'inUse()' });
    }
    return people === true;
  }

  return { inCall, inUse };
}

//What the people in the room see and hear: the alert, the sound and the prompt at the end of the booking

//A tap that comes this long after the prompt should have gone is not an answer to it
const ANSWER_GRACE_MS = 5000;

function createDisplay({ i18n, log }) {
  let promptUntil = 0;

  function sound() {
    //ASSUMPTION, to verify on a device: Audio Sound Play takes Sound with the name of a sound ('Alert')
    return attempt('sound()', 'Playing the sound', () => withTimeout(xapi.Command.Audio.Sound.Play({ Sound: SOUND }), COMMAND_TIMEOUT_MS, 'Sound Play'));
  }

  async function alert(text) {
    await showAlert(i18n.t('alertTitle'), text, config.alertSeconds, 'alert()');
    if (config.sound) {
      await sound();
    }
  }

  async function prompt(text) {
    promptUntil = Date.now() + PROMPT_SECONDS * 1000 + ANSWER_GRACE_MS;
    await attempt('prompt()', 'Showing the prompt', () => withTimeout(xapi.Command.UserInterface.Message.Prompt.Display({
      Title: i18n.t('promptTitle'),
      Text: text,
      FeedbackId: FB_END,
      'Option.1': i18n.t('optionEnd'),
      'Option.2': i18n.t('optionContinue'),
      Duration: PROMPT_SECONDS
    }), COMMAND_TIMEOUT_MS, 'Prompt Display'));
  }

  //Every call; only run after a tap on "End call"
  function endCalls() {
    return attempt('endCalls()', 'Ending the calls', () => withTimeout(xapi.Command.Call.Disconnect(), COMMAND_TIMEOUT_MS, 'Call Disconnect'));
  }

  function start() {
    //ASSUMPTION, to verify on a device: Event UserInterface Message Prompt Response has { FeedbackId, OptionId } (the number of the option,
    //1 = End call). Only that option of this prompt ends the calls; Continue, a dismissed or timed out prompt do nothing
    listen(xapi.Event, ['UserInterface', 'Message', 'Prompt', 'Response'], guarded(log, 'Handling the prompt', (event) => {
      if (event && event.FeedbackId === FB_END && String(event.OptionId) === OPTION_END && Date.now() <= promptUntil) {
        promptUntil = 0;
        log.info({ 'Message': 'The calls are ended after a tap on the prompt', 'Associated_Function': 'start()' });
        return endCalls();
      }
      return undefined;
    }), log);
  }

  return { alert, prompt, start };
}

//One timer per warning of the current booking, set again whenever the bookings change

function createWarnings({ conditions, display, i18n, log }) {
  //key (booking id, end time, kind) -> { key, kind, at, end, minutes, nextStart, timer }: the timers that wait
  const armed = new Map();
  //key -> end time: what was shown or decided already, so a warning comes at most once per booking id and end time
  const fired = new Map();

  const rightAfter = (entry) => entry.nextStart !== undefined && entry.nextStart - entry.end <= NEXT_BOOKING_MS;

  function alertText(entry) {
    const time = i18n.formatTime(entry.end);
    let text = i18n.t(entry.minutes === 1 ? 'alertTextOne' : 'alertText', { minutes: entry.minutes, time });
    if (config.mentionNextBooking && rightAfter(entry)) {
      text += ` ${i18n.t('alertNext', { time: i18n.formatTime(entry.nextStart) })}`;
    }
    return text;
  }

  async function fire(entry) {
    if (fired.has(entry.key)) {
      return;
    }
    fired.set(entry.key, entry.end);
    if (entry.kind === 'end') {
      if (rightAfter(entry) && await conditions.inCall()) {
        log.info({ 'Message': 'The booking has ended during a call and the room is booked again, asking whether to end the call', 'Associated_Function': 'fire()' });
        await display.prompt(i18n.t('promptText', { time: i18n.formatTime(entry.nextStart) }));
      }
      return;
    }
    //A timer that fires after the end (the clock was set) has nothing to warn about
    if (Date.now() >= entry.end) {
      return;
    }
    if (!await conditions.inUse(config.when)) {
      log.debug({ 'Message': `Warning ${entry.minutes} minutes before the end skipped: the room is not in use`, 'Associated_Function': 'fire()' });
      return;
    }
    log.info({ 'Message': `Warning ${entry.minutes} minutes before the end of the booking`, 'Associated_Function': 'fire()' });
    await display.alert(alertText(entry));
  }

  //Sleeps in steps of at most an hour and checks the time each time, so a clock that was set is noticed
  function wait(entry) {
    const left = entry.at - Date.now();
    if (left > 0) {
      entry.timer = setTimeout(() => wait(entry), Math.min(left, MAX_SLEEP_MS));
      return;
    }
    armed.delete(entry.key);
    if (-left > LATE_MS) {
      fired.set(entry.key, entry.end);
      log.debug({ 'Message': `A timer fired ${Math.round(-left / 1000)} seconds late, skipped`, 'Associated_Function': 'wait()' });
      return;
    }
    fire(entry).catch((e) => log.error({ 'Error': e, 'Message': 'Showing the warning failed', 'Associated_Function': 'wait()' }));
  }

  //Sets the timers for the bookings as they are now: kept where nothing changed, new where the end moved, gone where the booking is gone.
  //A time that has passed when the timer would be set is skipped
  function update({ current, next, now }) {
    const wanted = new Map();
    if (current !== undefined) {
      const nextStart = next !== undefined ? next.start : undefined;
      const base = `${current.id}|${current.end}`;
      for (const minutes of config.warnings) {
        wanted.set(`${base}|${minutes}`, { kind: 'warning', at: current.end - minutes * MINUTE_MS, end: current.end, minutes, nextStart });
      }
      if (config.endPrompt) {
        wanted.set(`${base}|end`, { kind: 'end', at: current.end, end: current.end, minutes: 0, nextStart });
      }
    }
    for (const [key, entry] of armed) {
      //A timer that is due now stays: the look at the bookings can come in the same instant as the timer
      if (!wanted.has(key) && !(entry.at <= now && now - entry.at < GRACE_MS)) {
        clearTimeout(entry.timer);
        armed.delete(key);
      }
    }
    for (const [key, spec] of wanted) {
      if (fired.has(key)) {
        continue;
      }
      const existing = armed.get(key);
      if (existing !== undefined) {
        existing.nextStart = spec.nextStart;
      } else if (spec.at > now) {
        const entry = { key, ...spec };
        armed.set(key, entry);
        wait(entry);
      }
    }
    for (const [key, end] of fired) {
      if (now > end + MAX_SLEEP_MS) {
        fired.delete(key);
      }
    }
  }

  return { update };
}

//Entry point: warns the people in the room before the current booking ends

const log = createLogger(macroName);

async function init() {
  checkConfig(log);
  const i18n = createI18n({ texts, overrides: config.texts, language: config.language });
  //Without the device language the texts are English
  try {
    await i18n.init();
  } catch (e) {
    log.error({ 'Error': e, 'Message': 'The language failed to start, the texts are English', 'Associated_Function': 'init()' });
  }
  const display = createDisplay({ i18n, log });
  display.start();
  const warnings = createWarnings({ conditions: createConditions({ log }), display, i18n, log });
  await createBookings({
    log,
    onChange: warnings.update,
    //Two days, so a booking that starts after midnight is known at the end of the one before
    days: 2,
    noCalendarMessage: 'Bookings List does not work on this device (no calendar?), Meeting_End_Warning does nothing'
  }).start();
}

init().catch((e) => log.error({ 'Error': e, 'Message': 'Meeting_End_Warning stopped working', 'Associated_Function': 'init()' }));
