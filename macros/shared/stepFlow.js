//A flow of steps on the screen: a prompt first, then text inputs. Its FeedbackIds end with the number of the flow, so a late
//answer of an earlier flow is dropped, and a Clear event that echoes the macro's own display or answer is no dismissal
import xapi from 'xapi';
import { attempt, withTimeout } from './xapi.js';

const COMMAND_TIMEOUT_MS = 15000;
//A Clear event this soon after a step was shown or answered is the echo of it
const CLEAR_ECHO_MS = 500;

//ids: { <step>: FeedbackId } in the order of the steps; what: named in the log; timeoutMs(): how long an abandoned flow lives;
//onStop(): forgets the answers. step is 'idle', a step, or what the macro sets while it finishes (e.g. 'sending')
export function createStepFlow({ ids, what, timeoutMs, onStop, log }) {
  const names = Object.keys(ids);
  const flow = { step: 'idle' };
  let flowNumber = 0;
  //Counts the steps, so a timeout can tell that an answer moved the flow on while it was taking things down
  let generation = 0;
  let timer;
  //FeedbackId -> when it was shown or answered (ms)
  const touched = new Map();
  const idOf = (which) => `${ids[which]}_${flowNumber}`;
  const stepOf = (feedbackId) => names.find((which) => idOf(which) === feedbackId);
  const mark = (id) => touched.set(id, Date.now());

  //Takes down the prompt or input that is on the screen
  function takeDown() {
    if (!names.includes(flow.step)) {
      return Promise.resolve();
    }
    const id = idOf(flow.step);
    mark(id);
    const clear = flow.step === names[0]
      ? () => xapi.Command.UserInterface.Message.Prompt.Clear({ FeedbackId: id })
      : () => xapi.Command.UserInterface.Message.TextInput.Clear({ FeedbackId: id });
    return attempt('takeDown()', `Clearing "${id}"`, () => withTimeout(clear(), COMMAND_TIMEOUT_MS, 'Clear'));
  }

  function stop() {
    clearTimeout(timer);
    timer = undefined;
    flow.step = 'idle';
    onStop();
    //Only the entries that can still tell an echo apart are kept
    const now = Date.now();
    for (const [id, at] of [...touched]) {
      if (now - at >= CLEAR_ECHO_MS) {
        touched.delete(id);
      }
    }
  }

  //Enters a step; an abandoned flow is dropped, and so is what it still shows
  function enter(which) {
    flow.step = which;
    clearTimeout(timer);
    const mine = ++generation;
    timer = setTimeout(async () => {
      timer = undefined;
      log.info(`The ${what} was dropped: no input for a while`);
      await takeDown();
      //An answer that came while the input was taken down has moved the flow on: it is not dropped
      if (generation === mine) {
        stop();
      }
    }, timeoutMs());
  }

  //Leaves the steps for a final state (e.g. 'sending'): the timeout of the last step must not drop it
  function finish(state) {
    flow.step = state;
    generation++;
    clearTimeout(timer);
    timer = undefined;
  }

  //A new flow: the answers of the earlier one are dropped
  function begin() {
    stop();
    flowNumber++;
  }

  async function show(id, display) {
    mark(id);
    const shown = await attempt('show()', `Showing "${id}"`, () => withTimeout(display(), COMMAND_TIMEOUT_MS, 'Display').then(() => true));
    mark(id);
    //A late failure of an earlier step or flow must not stop the current one
    if (!shown && id === idOf(flow.step)) {
      stop();
    }
  }

  //A prompt or input was dismissed. A Clear event of the macro's own display or answer is not a dismissal
  function onCleared(event) {
    const which = event && stepOf(event.FeedbackId);
    if (which === undefined || which !== flow.step) {
      return;
    }
    const at = touched.get(event.FeedbackId);
    if (at !== undefined && Date.now() - at < CLEAR_ECHO_MS) {
      return;
    }
    stop();
  }

  return Object.assign(flow, { idOf, stepOf, mark, takeDown, stop, enter, finish, begin, show, onCleared });
}
