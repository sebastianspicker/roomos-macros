/********************************************************
Meeting_End_Warning 1-1-0

Warns the people in a Cisco RoomOS room before the current booking ends: an alert on the screen ("This meeting ends in 5
minutes (at 14:00).") at the configured times, optionally with a sound and a note that the room is booked again right after.
Optionally asks at the end time whether a call should be ended when the next booking starts within 15 minutes. Only warns
when the room is in use (a call, a presentation or people present), as configured. Never ends a call without a tap.
English and German texts.

Changelog
1-1-0  The file holds no comments any more outside this header and the settings (smaller); A device that does not
       answer the language read no longer stops the start; The warning also mentions a next booking that overlaps; The
       question at the end offers "Keep call" first; A longer booking that runs already is not announced as the next
       one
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


Object.assign(config, {});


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


const HOUR_MS = 3600000;
const POLL_MS = 900000;
const COMMAND_TIMEOUT_MS$1 = 15000;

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

function createBookings({
  log, onChange, days = 1, maxSleepMs = HOUR_MS, pollMs = POLL_MS, timeoutMs = COMMAND_TIMEOUT_MS$1,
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

const texts = {
  en: {
    alertTitle: 'Meeting ends soon',
    alertText: 'This meeting ends in {minutes} minutes (at {time}).',
    alertTextOne: 'This meeting ends in 1 minute (at {time}).',
    alertNext: 'The room is booked again from {time}.',
    promptTitle: 'Meeting ends',
    promptText: 'The booking has ended and the room is booked again from {time}. End the call?',
    optionEnd: 'End call',
    optionContinue: 'Keep call'
  },
  de: {
    alertTitle: 'Meeting endet bald',
    alertText: 'Dieses Meeting endet in {minutes} Minuten (um {time} Uhr).',
    alertTextOne: 'Dieses Meeting endet in 1 Minute (um {time} Uhr).',
    alertNext: 'Der Raum ist ab {time} Uhr wieder gebucht.',
    promptTitle: 'Meeting endet',
    promptText: 'Die Buchung ist zu Ende und der Raum ist ab {time} Uhr wieder gebucht. Anruf beenden?',
    optionEnd: 'Anruf beenden',
    optionContinue: 'Anruf fortsetzen'
  }
};

const RESERVED_NAMES = ['__proto__', 'constructor', 'prototype'];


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


const macroName = detectMacroName('Meeting_End_Warning');
const FB_END = 'prjMEW_fb_end';
const OPTION_END = '2';

const COMMAND_TIMEOUT_MS = 15000;
const MINUTE_MS = 60000;
const PROMPT_SECONDS = 30;
const NEXT_BOOKING_MS = 15 * MINUTE_MS;
const MAX_SLEEP_MS = 3600000;
const GRACE_MS = 2000;
const LATE_MS = 2 * MINUTE_MS;
const SOUND = 'Alert';

const WHEN_MODES = ['call', 'callOrPresence', 'always'];
const MAX_WARNINGS = 4;
const MAX_WARNING_MINUTES = 60;
const MIN_ALERT_SECONDS = 5;
const MAX_ALERT_SECONDS = 60;

const configWarn = (log, context = 'checkConfig()') => (message) => log.warn({ 'Message': message, 'Associated_Function': context });

const isWhole = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;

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


const isMinutes = (value) => isWhole(value, 1, MAX_WARNING_MINUTES);

function checkConfig(log) {
  const warn = configWarn(log);

  const list = config.warnings;
  if (!Array.isArray(list) || list.length > MAX_WARNINGS || !list.every(isMinutes) || new Set(list).size !== list.length) {
    warn(`warnings must be a list of at most ${MAX_WARNINGS} different whole numbers from 1 to ${MAX_WARNING_MINUTES}, [10, 5] is used`);
    config.warnings = [10, 5];
  } else {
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

function isSharing(value) {
  return Array.isArray(value) ? value.length > 0 : isPlainObject(value);
}

function parsePresence(value) {
  return value === 'Yes' ? true : (value === 'No' ? false : undefined);
}


function createConditions({ log }) {
  let notedPresence = false;

  const read = (what, task) => attempt('createConditions()', `Reading ${what}`, () => withTimeout(task(), COMMAND_TIMEOUT_MS, what));

  async function inCall() {
    return Number(await read('NumberOfActiveCalls', () => xapi.Status.SystemUnit.State.NumberOfActiveCalls.get())) > 0;
  }

  async function presenting() {
    return isSharing(await read('Conference Presentation LocalInstance', () => xapi.Status.Conference.Presentation.LocalInstance.get()));
  }

  async function presence() {
    try {
      const value = await withTimeout(xapi.Status.RoomAnalytics.PeoplePresence.get(), COMMAND_TIMEOUT_MS, 'PeoplePresence');
      return parsePresence(value);
    } catch {
      return undefined;
    }
  }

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


const ANSWER_GRACE_MS = 5000;

function createDisplay({ i18n, log }) {
  let promptUntil = 0;

  function sound() {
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
      'Option.1': i18n.t('optionContinue'),
      'Option.2': i18n.t('optionEnd'),
      Duration: PROMPT_SECONDS
    }), COMMAND_TIMEOUT_MS, 'Prompt Display'));
  }

  function endCalls() {
    return attempt('endCalls()', 'Ending the calls', () => withTimeout(xapi.Command.Call.Disconnect(), COMMAND_TIMEOUT_MS, 'Call Disconnect'));
  }

  function start() {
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


function createWarnings({ conditions, display, i18n, log }) {
  const armed = new Map();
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

  function update({ current, next, now }) {
    const wanted = new Map();
    if (current !== undefined) {
      const nextStart = next !== undefined ? Math.max(next.start, current.end) : undefined;
      const base = `${current.id}|${current.end}`;
      for (const minutes of config.warnings) {
        wanted.set(`${base}|${minutes}`, { kind: 'warning', at: current.end - minutes * MINUTE_MS, end: current.end, minutes, nextStart });
      }
      if (config.endPrompt) {
        wanted.set(`${base}|end`, { kind: 'end', at: current.end, end: current.end, minutes: 0, nextStart });
      }
    }
    for (const [key, entry] of armed) {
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


const log = createLogger(macroName);

async function init() {
  checkConfig(log);
  const i18n = createI18n({ texts, overrides: config.texts, language: config.language });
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
    days: 2,
    noCalendarMessage: 'Bookings List does not work on this device (no calendar?), Meeting_End_Warning does nothing'
  }).start();
}

init().catch((e) => log.error({ 'Error': e, 'Message': 'Meeting_End_Warning stopped working', 'Associated_Function': 'init()' }));
