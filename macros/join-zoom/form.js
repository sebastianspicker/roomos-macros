//The form (meeting ID, passcode, role, host key) and its steps: 'panel' fills it from the widgets, 'prompts' asks in turn
import { hasOwn } from '../shared/xapi.js';
import { config } from './config.js';
import { FB, ROLE_HOST, ROLE_PARTICIPANT } from './constants.js';
import { maskSecret } from './rules.js';

const empty = () => ({ meetingId: '', passcode: '', hostKey: '', role: ROLE_PARTICIPANT });
//The FeedbackId of every text input of the form and the field it fills
const FIELD_OF = { [FB.meetingId]: 'meetingId', [FB.passcode]: 'passcode', [FB.hostKey]: 'hostKey' };

//onReset: runs with every reset, also the one of the idle timer
export function createForm({ prompts, rules, dialer, i18n, log, onChange, onReset = () => {} }) {
  const t = i18n.t;
  let data = empty();
  //The input or choice that is asked for now: 'idle', 'meetingId', 'passcode', 'hostKey', 'role', 'confirm' or 'missingPasscode'
  let step = 'idle';
  //true: after the next entry the confirmation is shown again (prompts style, "Change ..." of the confirmation)
  let back = false;
  let timer;
  let dialing = false;
  //FeedbackId -> the keys of the options that are on the screen
  let choices = {};

  const prompting = () => config.style === 'prompts';
  const submitText = () => t(prompting() ? 'next' : 'enter');
  const isActive = () => step !== 'idle' || data.meetingId !== '' || data.passcode !== '' || data.hostKey !== '' || data.role !== ROLE_PARTICIPANT;

  //*****[State]**************************/
  //The form is cleared when nobody touched it for formTimeoutSeconds, so the next person never sees the entries of the one before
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

  //Clears the form and takes down the inputs of the macro that are on the screen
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

  //*****[Questions]**********************/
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
      //The digits are not shown while they are typed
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

  //*****[Dial]***************************/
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
      //Cleared after dialling; when the device refused the dial the entries stay for another try
      if (ok) {
        await reset();
      }
    } finally {
      dialing = false;
    }
  }

  //The button "Connect to Zoom"
  function connect() {
    if (data.meetingId === '') {
      return askMeetingId({ missing: true });
    }
    if (data.passcode === '') {
      return askMissingPasscode();
    }
    return dial();
  }

  //*****[Answers]************************/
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

  //Resolves true when the FeedbackId is one of the form; an entry that is not valid is asked for again with an error text
  async function onInput(feedbackId, text) {
    const field = hasOwn(FIELD_OF, feedbackId) ? FIELD_OF[feedbackId] : undefined;
    if (field === undefined) {
      return false;
    }
    prompts.answered(feedbackId);
    //An answer to an input that is not asked for any more (the form was cleared meanwhile) is dropped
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

  //The user dismissed a text input of the form. Dismissing the host key input makes the role Participant again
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

  //The answer of a choice (role, confirmation, missing passcode). Resolves true when the FeedbackId is one of the form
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

  //*****[Entry points]*******************/
  //The style 'prompts': the button of the home screen starts with a clean form
  async function start() {
    await reset();
    await askMeetingId();
  }

  //The style 'panel': the Role widget. Host asks for the host key first, the role changes when a valid key (or none) was entered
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
