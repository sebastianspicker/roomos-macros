//PIN protection of an action: a TextInput prompt, wrong-entry counting and a lockout that doubles up to a maximum
import xapi from 'xapi';
import { attempt, withTimeout } from './xapi.js';
import { createLogger } from './log.js';

export const PIN_REGEX = /^\d{4,8}$/;
const COMMAND_TIMEOUT_MS = 15000;
const ALERT_SECONDS = 10;
//A Clear event this soon after a PIN was sent (or after this gate displayed a prompt) belongs to the prompt that was just answered, not to the next one
//A prompt that was shown longer ago than this is shown again when the gate is asked again (a double tap is faster)
const SHOW_AGAIN_MS = 1000;
const CLEAR_ECHO_MS = 500;
//A prompt that nobody answers or closes is taken down after this long
const DEFAULT_PROMPT_TIMEOUT_MS = 120000;
const STATE_KEY = 'pinState';
//handleEntry() resolves NEXT when the prompt stays open for another entry
const NEXT = Symbol('next');

//Default texts, to be merged into the texts of the macro: { en: { ...PIN_TEXTS.en, ... }, de: { ...PIN_TEXTS.de, ... } }
export const PIN_TEXTS = {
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

//Checks the PIN of a panel macro and resolves true when it is usable. Without a usable PIN the panel is not installed.
//The value of the PIN is never logged
export function checkPanelPin(pin, log) {
  if (typeof pin === 'string' && PIN_REGEX.test(pin)) {
    return true;
  }
  if (pin === '' || pin === undefined) {
    log.warn({ 'Message': 'No PIN is set, so the panel is not installed. Set pin in the configuration block at the top of the macro to 4 to 8 digits as text, for example pin: \'4711\'', 'Associated_Function': 'checkConfig()' });
  } else {
    log.error({ 'Message': 'The PIN is not valid, so the panel is not installed. Set pin in the configuration block at the top of the macro to 4 to 8 digits as text, for example pin: \'4711\'', 'Associated_Function': 'checkConfig()' });
  }
  return false;
}

//t(key, vars) returns the text; storage (optional) is the object of createStorage and keeps the lockout over a restart
export function createPinGate({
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
  //How long ago a time of this gate is; a clock that stepped back counts as long ago
  const since = (at) => Math.abs(Date.now() - at);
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
      Duration: ALERT_SECONDS
    }), COMMAND_TIMEOUT_MS, 'Alert Display'));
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
    if (current && event && event.FeedbackId === feedbackId && since(answeredAt) > CLEAR_ECHO_MS && since(displayedAt) > CLEAR_ECHO_MS) {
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
    }), COMMAND_TIMEOUT_MS, 'TextInput Display').then(() => true));
    displayedAt = Date.now();
    if (!shown) {
      finish(false);
    }
  }

  function clearPrompt(context) {
    return attempt(context, 'TextInput Clear', () => withTimeout(xapi.Command.UserInterface.Message.TextInput.Clear({
      FeedbackId: feedbackId
    }), COMMAND_TIMEOUT_MS, 'TextInput Clear'));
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
    //Nor does a lockout that was set while the clock was ahead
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

  //Resolves true when the PIN was entered right (or was within unlockWindowMs), false when it was not
  //(locked, cancelled, too many wrong entries, PIN not valid).
  //fresh: true always asks, also within the unlock window; a right entry opens (or refreshes) the window as usual
  function request({ fresh = false } = {}) {
    //Asked again while the prompt should be on the screen: it is gone (another prompt took its place), so it is shown again
    if (pending && current && !handling && since(displayedAt) > SHOW_AGAIN_MS) {
      const prompt = current;
      clearTimeout(prompt.timer);
      prompt.timer = setTimeout(() => expire(prompt), promptTimeoutMs);
      showPrompt('pinTitle');
    }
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
