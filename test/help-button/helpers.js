// Helpers of the Help_Button tests: boots dist/Help_Button.js, optionally with another macro configuration
import { createBooter, cleanupAll, panelClicked, promptResponse, textInput } from '../support/macro-harness.js';
import { URL, HEADER, TARGETS, DEVICE_CONFIG, OK, serve, accept, answeringAtStart, posts, delivered } from '../support/webhook.js';
import { fromPeer as fromPeerOf, answering } from '../support/bus.js';
import { uiOf, prompts, inputs, alerts } from '../support/ui.js';
import { logsOf, logText, messageOf, warnings, infoLines, allLogs } from '../support/logs.js';

export { cleanupAll, panelClicked, promptResponse, textInput, URL, HEADER, TARGETS, DEVICE_CONFIG, serve, accept, answeringAtStart, posts, delivered };
export { uiOf, prompts, inputs, alerts, logsOf, logText, messageOf, warnings, infoLines, allLogs };

export const NAME = 'Help_Button';
export const PREFIX = 'prjHELP_';
export const PANEL = 'prjHELP_panel';
export const FB = { category: 'prjHELP_fb_category', description: 'prjHELP_fb_description', contact: 'prjHELP_fb_contact' };
export const STORAGE = 'Help_Button_Storage';

// Distinctive values, so a scan of the logs finds them wherever they leak
export const DESCRIPTION = 'SECRET-DESCRIPTION the projector shows nothing';
export const CONTACT = 'SECRET-CONTACT anna@example.test';

// overrides: values of the macro configuration (deep-merged); other options go to bootMacro. The default device accepts the requests.
// A restart takes the configuration of the first start unless it has other overrides
export const { boot, restart } = createBooter({ name: NAME, defaults: { config: DEVICE_CONFIG }, after: (run) => accept(run.mock) });

export const advance = (run, ms = 0) => run.clock.advance(ms);
export const MINUTE = 60000;

// A rule on top of the others: the endpoint answers 200
export const serveOk = (mock) => serve(mock, URL, () => OK);

// --- The bus: a device whose USB mode macro answers the query ----------------------------------------------------------
const USB_MODE = 'USB_Mode_Version_2';
export const usbAnswering = (active) => answering({ 'usb-mode/state': { active } }, { from: USB_MODE });
export const fromPeer = (mock, topic, data) => fromPeerOf(mock, topic, data, USB_MODE);

// The FeedbackId a step of the latest request was shown with (each request has its own, see FB)
export function idOf(mock, which) {
  const shown = which === 'category' ? prompts(mock) : inputs(mock).filter((input) => input.args.FeedbackId.startsWith(`${FB[which]}_`));
  return shown.at(-1)?.args.FeedbackId ?? `${FB[which]}_0`;
}
export const answerCategory = (mock, option) => promptResponse(mock, idOf(mock, 'category'), option);
export const answerText = (mock, which, text) => textInput(mock, idOf(mock, which), text);
// The step of an id, without the number of the request
export const stepOfId = (id) => id.replace(/_\d+$/, '');

// The whole flow with the given answers; resolves when the macro is quiet. options.category is the number of the option
export async function request(run, { category = '1', description, contact, wait = 5000 } = {}) {
  panelClicked(run.mock, PANEL);
  await advance(run, 100);
  answerCategory(run.mock, category);
  await advance(run, 100);
  if (description !== undefined) {
    answerText(run.mock, 'description', description);
    await advance(run, 100);
  }
  if (contact !== undefined) {
    answerText(run.mock, 'contact', contact);
    await advance(run, 100);
  }
  await advance(run, wait);
}

// A dismissal of the step 'category', 'description' or 'contact' of the latest request: the device reports it later than the echo
export async function dismiss(run, which) {
  const id = idOf(run.mock, which);
  await advance(run, 1000);
  run.mock.emit(which === 'category' ? 'UserInterface Message Prompt Cleared' : 'UserInterface Message TextInput Clear', { FeedbackId: id });
  await advance(run, 100);
}
