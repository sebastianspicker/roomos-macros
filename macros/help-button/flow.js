//The request: category (prompt), description and contact (text inputs, both optional to answer), then sending. Dismissing any step
//cancels the request. An answer to a step that is not on the screen any more is dropped (as in the form of Join_Zoom)
import xapi from 'xapi';
import { showAlert } from '../shared/common.js';
import { createStepFlow } from '../shared/stepFlow.js';
import { config } from './config.js';
import { FB, FLUSH_WAIT_MS, ALERT_SECONDS, MAX_DESCRIPTION_LENGTH, MAX_CONTACT_LENGTH } from './constants.js';
import { captureContext, buildMessage } from './context.js';


export function createFlow({ delivery, limit, bus, i18n, log }) {
  const t = i18n.t;
  let answers = {};
  //Read when the button was tapped (a promise that never rejects)
  let context;
  //step: 'idle', 'category', 'description', 'contact' or 'sending'
  const flow = createStepFlow({
    ids: FB, what: 'request', timeoutMs: () => config.flowTimeoutSeconds * 1000, log,
    onStop: () => { answers = {}; context = undefined; }
  });
  const { idOf, stepOf, mark, takeDown, show } = flow;

  const label = (category) => category[i18n.lang()] || category.en;

  const alert = (text) => showAlert(t('alertTitle'), text, ALERT_SECONDS, 'alert()');

  function askCategory() {
    flow.enter('category');
    return show(idOf('category'), () => {
      const args = { Title: t('categoryTitle'), Text: t('categoryText'), FeedbackId: idOf('category'), Duration: 0 };
      config.categories.forEach((category, i) => { args[`Option.${i + 1}`] = label(category); });
      args[`Option.${config.categories.length + 1}`] = t('optionCancel');
      return xapi.Command.UserInterface.Message.Prompt.Display(args);
    });
  }

  function askText(which) {
    flow.enter(which);
    const last = which === 'contact' || !config.askContact;
    return show(idOf(which), () => xapi.Command.UserInterface.Message.TextInput.Display({
      Title: t(`${which}Title`),
      Text: t(`${which}Text`),
      Placeholder: t(`${which}Placeholder`),
      SubmitText: t(last ? 'send' : 'next'),
      FeedbackId: idOf(which),
      InputType: 'SingleLine',
      KeyboardState: 'Open',
      Duration: 0
    }));
  }

  //The step after the one that was answered
  function advance(after) {
    if (after === 'category' && config.askDescription) {
      return askText('description');
    }
    if (after !== 'contact' && config.askContact) {
      return askText('contact');
    }
    return submit();
  }

  async function submit() {
    flow.finish('sending');
    const category = answers.category;
    let result = 'failed';
    try {
      const snapshot = await context;
      const message = buildMessage({ category: category.en, description: answers.description || '', contact: answers.contact || '', context: snapshot, t });
      //Every submitted request counts for the pause and the limit, whatever comes of it
      await limit.record();
      result = await delivery.send(message, snapshot.device, { maxWaitMs: FLUSH_WAIT_MS });
    } catch (e) {
      log.error({ 'Error': e, 'Message': 'The request failed', 'Associated_Function': 'submit()' });
    }
    //Only the category and the result are logged, never what the person typed
    log.info({ 'Message': `Help request "${category.en}": ${result}`, 'Associated_Function': 'submit()' });
    flow.stop();
    await alert(t(result === 'sent' ? 'alertSent' : (result === 'queued' ? 'alertQueued' : 'alertFailed')));
  }

  //The button was tapped
  async function start() {
    if (flow.step === 'sending') {
      return;
    }
    const limited = limit.check();
    if (limited) {
      log.info(`Help request refused: ${limited.reason}`);
      await alert(limited.reason === 'cooldown' ? t('alertCooldown', { seconds: limited.seconds }) : t('alertHourly', { minutes: limited.minutes }));
      return;
    }
    await takeDown();
    //An answer that came while the input was taken down has sent the request: it is not interrupted
    if (flow.step === 'sending') {
      return;
    }
    flow.begin();
    context = captureContext({ bus });
    await askCategory();
  }

  //The answer of the category prompt: the number of the option; the last option is Cancel
  function onPrompt(event) {
    if (!event || event.FeedbackId !== idOf('category')) {
      return undefined;
    }
    mark(event.FeedbackId);
    if (flow.step !== 'category') {
      return undefined;
    }
    const category = config.categories[Number(event.OptionId) - 1];
    if (!category) {
      flow.stop();
      return undefined;
    }
    answers.category = category;
    return advance('category');
  }

  //The answer of the description or the contact
  function onInput(event) {
    const which = event && stepOf(event.FeedbackId);
    if (which !== 'description' && which !== 'contact') {
      return undefined;
    }
    mark(event.FeedbackId);
    if (flow.step !== which) {
      return undefined;
    }
    const max = which === 'description' ? MAX_DESCRIPTION_LENGTH : MAX_CONTACT_LENGTH;
    answers[which] = event.Text === undefined || event.Text === null ? '' : String(event.Text).trim().slice(0, max);
    return advance(which);
  }

  return { start, onPrompt, onInput, onCleared: flow.onCleared };
}
