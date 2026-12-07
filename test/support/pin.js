// The PIN flow of the macros with a PIN prompt (Macro_Manager, Settings_Pro): widget events, the prompt, the answer
import { widget, textInput } from './macro-harness.js';

// feedbackId: the FeedbackId of the PIN prompt; defaultPin: the PIN the tests enter unless they say another
export function pinActions(feedbackId, defaultPin) {
  const advance = (run, ms) => run.clock.advance(ms);

  // A widget event, then the macro gets time to react
  async function press(run, id, type, value) {
    widget(run.mock, id, type, value);
    await advance(run, 50);
  }

  // The answer to the PIN prompt
  async function enterPin(run, pin = defaultPin) {
    textInput(run.mock, feedbackId, pin);
    await advance(run, 50);
  }

  // A widget event, the PIN, and the time to apply it
  async function pressWithPin(run, id, type, value, pin = defaultPin) {
    await press(run, id, type, value);
    await enterPin(run, pin);
    await advance(run, 50);
  }

  // The user closes the PIN prompt (the macro ignores a Clear within 500 ms of the prompt)
  async function cancelPin(run) {
    await advance(run, 600);
    run.mock.emit('UserInterface Message TextInput Clear', { FeedbackId: feedbackId });
    await advance(run, 50);
  }

  return { press, enterPin, pressWithPin, cancelPin };
}
