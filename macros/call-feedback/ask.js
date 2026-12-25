//The question after a call: decides whether to ask, shows the rating prompt (and for a poor rating the problem prompt), and
//sends the answer. Only the answer to the question that is open counts; an unanswered or dismissed question sends nothing
import xapi from 'xapi';
import { attempt, withTimeout, isPlainObject } from '../shared/xapi.js';
import { showAlert } from '../shared/common.js';
import { collectDeviceInfo } from '../shared/notify.js';
import { config } from './config.js';
import {
  FB_RATING, FB_PROBLEM, PROBLEMS, LAST_ASKED_KEY, COMMAND_TIMEOUT_MS, FLUSH_WAIT_MS, ALERT_SECONDS, CLEAR_ECHO_MS, PROMPT_SLACK_MS, RECHECK_MS
} from './constants.js';

export function createAsk({ calls, peers, delivery, storage, i18n, log }) {
  const t = i18n.t;
  //When the last question was shown (ms), kept in the storage
  let lastAsked = 0;
  let askTimer;
  //The open question: { stage: 'rating' | 'problem', rating, minutes, shownAt }, undefined when none
  let open;
  let promptTimer;
  let retryTimer;
  //A decision is being made or a question is being shown
  let asking = false;

  async function load() {
    try {
      const stored = await storage.read(LAST_ASKED_KEY);
      if (isPlainObject(stored) && Number.isFinite(stored.at)) {
        lastAsked = stored.at;
        await clampLastAsked(Date.now());
      }
    } catch (e) {
      if (!e || e.code !== 'NOT_FOUND') {
        log.warn({ 'Error': e, 'Message': 'The time of the last question could not be read, the cooldown starts empty', 'Associated_Function': 'load()' });
      }
    }
  }

  async function remember(now) {
    lastAsked = now;
    try {
      await storage.write(LAST_ASKED_KEY, { at: now });
    } catch (e) {
      log.warn({ 'Error': e, 'Message': 'The time of the question could not be stored, the cooldown is kept in memory only', 'Associated_Function': 'remember()' });
    }
  }

  //A time in the future (the clock was set back) counts as now; the corrected time is stored
  async function clampLastAsked(now) {
    if (lastAsked > now) {
      await remember(now);
    }
  }

  const alert = (text) => showAlert(t('alertTitle'), text, ALERT_SECONDS, 'alert()');

  function closeTimer() {
    clearTimeout(promptTimer);
    promptTimer = undefined;
  }

  //Shows a question with five options; resolves true when the device took it
  async function display(feedbackId, kind, minutes, rating) {
    const args = { Title: t(`${kind}Title`), Text: t(`${kind}Text`), FeedbackId: feedbackId, Duration: config.promptSeconds };
    for (let i = 1; i <= 5; i++) {
      args[`Option.${i}`] = t(`${kind === 'rating' ? 'rating' : 'problem'}${i}`);
    }
    const shown = await attempt('display()', 'Showing the question', () => withTimeout(
      xapi.Command.UserInterface.Message.Prompt.Display(args), COMMAND_TIMEOUT_MS, 'Prompt Display').then(() => true));
    if (!shown) {
      return false;
    }
    open = { stage: kind, rating, minutes, shownAt: Date.now() };
    closeTimer();
    promptTimer = setTimeout(() => {
      promptTimer = undefined;
      finishUnanswered('timeout').catch((e) => log.error({ 'Error': e, 'Message': 'Closing the question failed', 'Associated_Function': 'display()' }));
    }, config.promptSeconds * 1000 + PROMPT_SLACK_MS);
    //A call that began while the device was showing the question
    if (calls.running()) {
      cancel();
    }
    return true;
  }

  //The payload goes into the fields of the shared message, whose webhook body is { title, text, severity, fields, device }.
  //Nothing about the call or its participants but the length; the device is only named
  async function send(rating, problem, minutes) {
    let result = 'failed';
    try {
      const info = await collectDeviceInfo();
      const device = {};
      for (const key of ['name', 'productId']) {
        if (info[key] !== undefined) {
          device[key] = info[key];
        }
      }
      const fields = { type: 'call-feedback', rating };
      if (problem !== undefined) {
        fields.problem = problem;
      }
      fields.callMinutes = minutes;
      //The time of the answer, to the minute
      fields.at = `${new Date().toISOString().slice(0, 16)}:00Z`;
      result = await delivery.send({ title: t('messageTitle'), text: '', severity: 'info', fields }, device, { maxWaitMs: FLUSH_WAIT_MS });
    } catch (e) {
      log.error({ 'Error': e, 'Message': 'Sending the answer failed', 'Associated_Function': 'send()' });
    }
    //Only the result is logged, never the target or the payload
    log.info({ 'Message': `Call feedback: ${result}`, 'Associated_Function': 'send()' });
  }

  //The answer is complete: thank, then send
  async function answered(rating, problem, minutes) {
    if (config.thanks) {
      await alert(t('alertThanks'));
    }
    await send(rating, problem, minutes);
  }

  //The question went away without an answer. A rating that was given before the problem question is still sent
  async function finishUnanswered(why) {
    const question = open;
    open = undefined;
    closeTimer();
    if (!question) {
      return;
    }
    log.info({ 'Message': `The ${question.stage} question was not answered (${why})`, 'Associated_Function': 'finishUnanswered()' });
    if (question.stage === 'problem') {
      await answered(question.rating, undefined, question.minutes);
    }
  }

  //ASSUMPTION, to verify on a device: Status Standby State is 'Off', 'Halfwake' or 'Standby'
  //The state, undefined when it cannot be read
  const standbyState = () => attempt('standbyState()', 'Reading the standby state', () => withTimeout(
    xapi.Status.Standby.State.get(), COMMAND_TIMEOUT_MS, 'Status Standby State'));

  //The question for this session is decided (asked, or not to be asked): the next call begins a new session
  function drop(why) {
    calls.consume();
    log.debug({ 'Message': `No question: ${why}`, 'Associated_Function': 'maybeAsk()' });
  }

  //Decides whether to ask, from the longest connected call since the room was last idle. attemptNo 1 is the re-check after a
  //reading that lagged or failed
  async function maybeAsk(attemptNo = 0) {
    if (asking) {
      return;
    }
    asking = true;
    try {
      const seconds = calls.longest();
      if (seconds === undefined) {
        drop('no call reached Connected');
        return;
      }
      if (seconds < config.minCallMinutes * 60) {
        drop('the call was short');
        return;
      }
      if (open) {
        drop('a question is open');
        return;
      }
      //The end of the last call asks again
      if (calls.running()) {
        return;
      }
      //The device may count the ended call for a moment longer: look again once, then give up
      const active = await calls.activeCalls();
      if (active === undefined || active > 0) {
        if (attemptNo === 0) {
          clearTimeout(retryTimer);
          retryTimer = setTimeout(() => {
            retryTimer = undefined;
            maybeAsk(1).catch((e) => log.error({ 'Error': e, 'Message': 'Asking for feedback failed', 'Associated_Function': 'maybeAsk()' }));
          }, RECHECK_MS);
          log.debug({ 'Message': 'The number of calls is not 0 yet, looking again', 'Associated_Function': 'maybeAsk()' });
        } else {
          drop('the number of active calls is not 0 or cannot be read');
        }
        return;
      }
      //Only the state 'Off' (awake) allows a question; a failed read does not
      if (await standbyState() !== 'Off') {
        drop('the device is not awake or its state cannot be read');
        return;
      }
      if (calls.running()) {
        return;
      }
      if (peers.blocked()) {
        drop('USB mode or privacy mode is active');
        return;
      }
      const now = Date.now();
      await clampLastAsked(now);
      if (lastAsked > 0 && now - lastAsked < config.cooldownMinutes * 60000) {
        drop('the cooldown is not over');
        return;
      }
      calls.consume();
      log.info({ 'Message': 'Asking for feedback after a call', 'Associated_Function': 'maybeAsk()' });
      //The cooldown starts only when the device took the question
      if (await display(FB_RATING, 'rating', Math.round(seconds / 60))) {
        await remember(Date.now());
      }
    } finally {
      asking = false;
    }
  }

  //(Re)starts the wait for the question; the longest call of the session is read when the wait is over
  function schedule() {
    clearTimeout(askTimer);
    clearTimeout(retryTimer);
    retryTimer = undefined;
    askTimer = setTimeout(() => {
      askTimer = undefined;
      maybeAsk().catch((e) => log.error({ 'Error': e, 'Message': 'Asking for feedback failed', 'Associated_Function': 'schedule()' }));
    }, config.askAfterSeconds * 1000);
  }

  //A new call began: no question for the one that ended
  function cancel() {
    clearTimeout(askTimer);
    clearTimeout(retryTimer);
    askTimer = undefined;
    retryTimer = undefined;
    if (open) {
      //The question about the last call must not lie over the new one. A rating that was given already is still sent
      const feedbackId = open.stage === 'rating' ? FB_RATING : FB_PROBLEM;
      attempt('cancel()', 'Taking the question down', () => withTimeout(xapi.Command.UserInterface.Message.Prompt.Clear({ FeedbackId: feedbackId }), COMMAND_TIMEOUT_MS, 'Prompt Clear'));
      finishUnanswered('a new call began').catch((e) => log.error({ 'Error': e, 'Message': 'Closing the question failed', 'Associated_Function': 'cancel()' }));
    }
  }

  //The answer to a question: the number of the option, 1 to 5
  async function onResponse(event) {
    if (!event || (event.FeedbackId !== FB_RATING && event.FeedbackId !== FB_PROBLEM)) {
      return;
    }
    const question = open;
    //An answer to a question that is not open (stale, late, or forged) is dropped
    if (!question || (question.stage === 'rating' ? FB_RATING : FB_PROBLEM) !== event.FeedbackId) {
      log.debug({ 'Message': 'An answer to a question that is not open was ignored', 'Associated_Function': 'onResponse()' });
      return;
    }
    const option = Number(event.OptionId);
    if (!Number.isInteger(option) || option < 1 || option > 5) {
      return;
    }
    open = undefined;
    closeTimer();
    if (question.stage === 'problem') {
      await answered(question.rating, PROBLEMS[option - 1], question.minutes);
      return;
    }
    if (option <= 2 && config.askProblem) {
      if (!await display(FB_PROBLEM, 'problem', question.minutes, option)) {
        await answered(option, undefined, question.minutes);
      }
      return;
    }
    await answered(option, undefined, question.minutes);
  }

  //The question was dismissed. A Clear event of the macro's own display or answer is not a dismissal
  async function onCleared(event) {
    const question = open;
    if (!event || !question || (question.stage === 'rating' ? FB_RATING : FB_PROBLEM) !== event.FeedbackId) {
      return;
    }
    if (Date.now() - question.shownAt < CLEAR_ECHO_MS) {
      return;
    }
    await finishUnanswered('dismissed');
  }

  return { load, schedule, cancel, onResponse, onCleared };
}
