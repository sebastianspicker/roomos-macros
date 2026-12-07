//The personal room { meetingId, passcode, hostKey } in Join_Zoom_Storage ("personal"); every action needs the PIN if set
import { isPlainObject } from '../shared/xapi.js';
import { config } from './config.js';
import { FB, PERSONAL_KEY } from './constants.js';

//A personal input that nobody answers is taken down after this long (seconds)
const PERSONAL_INPUT_SECONDS = 120;
const emptyRoom = () => ({ meetingId: '', passcode: '', hostKey: '' });

export function createPersonal({ storage, prompts, rules, dialer, gate, i18n, log, onChange }) {
  const t = i18n.t;
  let room = emptyRoom();
  //A room that could not be read is never overwritten
  let loaded = false;
  //The fields whose input was opened after the PIN: an answer for another field is not stored
  const armed = new Set();

  const fields = {
    meetingId: { fb: FB.personalMeetingId, title: 'personalIdTitle', text: 'personalIdText', placeholder: 'meetingIdPlaceholder', error: 'meetingIdError', valid: rules.meetingId, type: () => 'Numeric' },
    passcode: { fb: FB.personalPasscode, title: 'personalPasscodeTitle', text: 'personalPasscodeText', placeholder: 'passcodePlaceholder', error: 'passcodeError', valid: rules.passcode, type: () => (config.passcodeRule === 'alphanumeric' ? 'SingleLine' : 'Numeric') },
    hostKey: { fb: FB.personalHostKey, title: 'personalHostKeyTitle', text: 'personalHostKeyText', placeholder: 'hostKeyPlaceholder', error: 'hostKeyError', valid: rules.hostKey, type: () => 'PIN' }
  };
  const fieldOf = (feedbackId) => Object.keys(fields).find((name) => fields[name].fb === feedbackId);

  //Keeps only what is valid under the current rules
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

  //true when no PIN is configured or the right PIN was entered
  const allowed = () => (gate ? gate.request({ fresh: true }) : Promise.resolve(true));

  function ask(name, error = false) {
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

  //The form was reset (standby, last call ended): an answer that comes later is not stored
  function disarm() {
    armed.clear();
  }

  //One of the three "Store ..." buttons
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
    //Nothing is kept: the stored entry is replaced by null, which reads as "no personal room"
    await save(null);
  }

  //Starts the personal room as host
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

  //Resolves true when the FeedbackId is one of a personal input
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

  //What the page shows: the meeting ID, and whether a passcode and a host key are stored
  function info() {
    return {
      id: room.meetingId === '' ? t('personalIdNotSet') : room.meetingId,
      passcode: t(room.passcode === '' ? 'notSet' : 'set'),
      hostKey: t(room.hostKey === '' ? 'notSet' : 'set')
    };
  }

  return { load, store, clear, disarm, startRoom, onInput, onClear, info, isSet: () => room.meetingId !== '' };
}
