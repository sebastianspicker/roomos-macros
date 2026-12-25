//What the people in the room see and hear: the alert, the sound and the prompt at the end of the booking
import xapi from 'xapi';
import { attempt, withTimeout } from '../shared/xapi.js';
import { listen, guarded } from '../shared/listen.js';
import { showAlert } from '../shared/common.js';
import { config } from './config.js';
import { FB_END, OPTION_END, PROMPT_SECONDS, COMMAND_TIMEOUT_MS, SOUND } from './constants.js';

//A tap that comes this long after the prompt should have gone is not an answer to it
const ANSWER_GRACE_MS = 5000;

export function createDisplay({ i18n, log }) {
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
      //The option that changes nothing comes first, in every question of the collection
      'Option.1': i18n.t('optionContinue'),
      'Option.2': i18n.t('optionEnd'),
      Duration: PROMPT_SECONDS
    }), COMMAND_TIMEOUT_MS, 'Prompt Display'));
  }

  //Every call; only run after a tap on "End call"
  function endCalls() {
    return attempt('endCalls()', 'Ending the calls', () => withTimeout(xapi.Command.Call.Disconnect(), COMMAND_TIMEOUT_MS, 'Call Disconnect'));
  }

  function start() {
    //ASSUMPTION, to verify on a device: Event UserInterface Message Prompt Response has { FeedbackId, OptionId } (the number of the option,
    //2 = End call). Only that option of this prompt ends the calls; Keep call, a dismissed or timed out prompt do nothing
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
