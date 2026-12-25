//Text inputs and choices on the touch panel: which are on the screen, and when each was shown or answered (echo check)
import xapi from 'xapi';
import { attempt, withTimeout } from '../shared/xapi.js';
import { config } from './config.js';
import { CLEAR_ECHO_MS, COMMAND_TIMEOUT_MS } from './constants.js';

export function createPrompts({ log }) {
  const open = new Map();     // FeedbackId -> 'input' | 'choice'
  const touched = new Map();  // FeedbackId -> when it was shown or answered (ms)

  function playError() {
    if (config.errorSound !== true) {
      return Promise.resolve();
    }
    //ASSUMPTION, to verify on a device: Audio Sound Play { Sound: 'Binding' } (the sound the upstream macro plays)
    return attempt('playError()', 'Playing the error sound', () => withTimeout(xapi.Command.Audio.Sound.Play({ Sound: 'Binding' }), COMMAND_TIMEOUT_MS, 'Audio Sound Play'));
  }

  //error: true plays the error sound first (the entry before was not valid)
  async function input({ id, title, text, placeholder, submit, type, duration = 0, error = false }) {
    if (error) {
      await playError();
    }
    touched.set(id, Date.now());
    open.set(id, 'input');
    const shown = await attempt('input()', `Showing the input "${id}"`, () => withTimeout(xapi.Command.UserInterface.Message.TextInput.Display({
      Title: title,
      Text: text,
      Placeholder: placeholder,
      SubmitText: submit,
      FeedbackId: id,
      InputType: type,
      KeyboardState: 'Open',
      Duration: duration
    }), COMMAND_TIMEOUT_MS, 'TextInput Display').then(() => true));
    touched.set(id, Date.now());
    if (!shown) {
      open.delete(id);
    }
    return Boolean(shown);
  }

  //options: the texts of the buttons (at most 5); duration: seconds until the device takes the question down, 0: never
  async function choice({ id, title, text, options, duration = 0 }) {
    touched.set(id, Date.now());
    open.set(id, 'choice');
    const args = { Title: title, Text: text, FeedbackId: id, ...(duration > 0 ? { Duration: duration } : {}) };
    options.forEach((option, i) => { args[`Option.${i + 1}`] = option; });
    const shown = await attempt('choice()', `Showing the prompt "${id}"`, () => withTimeout(
      xapi.Command.UserInterface.Message.Prompt.Display(args), COMMAND_TIMEOUT_MS, 'Prompt Display').then(() => true));
    touched.set(id, Date.now());
    if (!shown) {
      open.delete(id);
    }
    return Boolean(shown);
  }

  //The user answered input or choice id
  function answered(id) {
    touched.set(id, Date.now());
    open.delete(id);
  }

  //A Clear event of id: true when the user dismissed it (false: the echo of an answer or of the display)
  function dismissed(id) {
    const at = touched.get(id);
    if (at !== undefined && Date.now() - at < CLEAR_ECHO_MS) {
      return false;
    }
    open.delete(id);
    return true;
  }

  //Takes down every input and choice of the macro that is on the screen
  async function clearAll() {
    const shown = [...open.entries()];
    open.clear();
    for (const [id, kind] of shown) {
      touched.set(id, Date.now());
      await attempt('clearAll()', `Clearing "${id}"`, () => withTimeout(kind === 'input'
        ? xapi.Command.UserInterface.Message.TextInput.Clear({ FeedbackId: id })
        : xapi.Command.UserInterface.Message.Prompt.Clear({ FeedbackId: id }), COMMAND_TIMEOUT_MS, 'Clear'));
    }
    if (shown.length > 0) {
      log.debug(`${shown.length} input(s) taken down`);
    }
  }

  return { input, choice, answered, dismissed, clearAll };
}
