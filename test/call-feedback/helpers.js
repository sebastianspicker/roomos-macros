// Helpers of the Call_Feedback tests: boots dist/Call_Feedback.js, optionally with another macro configuration
import { createBooter, cleanupAll, promptResponse } from '../support/macro-harness.js';
import { URL, HEADER, TARGETS, DEVICE_CONFIG, serve, accept, posts, delivered } from '../support/webhook.js';
import { envelope, fromPeer, answering } from '../support/bus.js';
import { setCalls as setCallsWith, CALLS } from '../support/calls.js';
import { uiOf, alerts, prompts } from '../support/ui.js';
import { logText, messageOf, warnings, allLogs } from '../support/logs.js';

export { cleanupAll, promptResponse, URL, HEADER, TARGETS, DEVICE_CONFIG, serve, accept, posts, delivered };
export { envelope, fromPeer, answering, CALLS, uiOf, alerts, prompts, logText, messageOf, warnings, allLogs };

export const NAME = 'Call_Feedback';
export const STORAGE = 'Call_Feedback_Storage';
export const RATING = 'prjCF_rating';
export const PROBLEM = 'prjCF_problem';

export const MARKER = 'sip:secret-marker-4711@remote.example.test';

// overrides: values of the macro configuration (deep-merged, the target is always set); other options go to bootMacro
export const { boot, restart } = createBooter({
  name: NAME,
  variant: (overrides) => ({ ...TARGETS, ...overrides }),
  defaults: { config: DEVICE_CONFIG },
  after: (run) => accept(run.mock)
});

export const advance = (run, ms = 0) => run.clock.advance(ms);
export const MINUTE = 60000;

// --- Calls of the device -------------------------------------------------------------------------------------------------
export const setCalls = (mock, calls) => setCallsWith(mock, calls, { defaults: { CallType: 'Video', Status: 'Connected', RemoteNumber: MARKER }, count: true });
export async function connect(run, id = '1', extra) {
  run.calls = [...(run.calls ?? []), { id, ...extra }];
  setCalls(run.mock, run.calls);
  await advance(run, 100);
}
// The call ends: the feedback of the status and the event CallDisconnect (duration: seconds, undefined for none)
export async function hangUp(run, id = '1', { duration, event = true } = {}) {
  run.calls = (run.calls ?? []).filter((call) => call.id !== id);
  setCalls(run.mock, run.calls);
  if (event) run.mock.emit('CallDisconnect', { CallId: id, RemoteURI: MARKER, ...(duration === undefined ? {} : { Duration: String(duration) }) });
  await advance(run, 100);
}
// A call of the given length, from connected to ended, and the time for the question to appear
export async function call(run, minutes, options = {}) {
  //The device numbers its calls up, the macro relies on it
  run.seq = (run.seq ?? 0) + 1;
  const id = options.id ?? String(run.seq);
  await connect(run, id);
  await advance(run, minutes * MINUTE);
  await hangUp(run, id, options);
  await advance(run, options.wait ?? 3000);
}

// --- What was sent -----------------------------------------------------------------------------------------------
export const outbox = (mock) => mock.getStore(STORAGE)?.[NAME]?.outbox ?? [];

export const answer = (mock, option, id = RATING) => promptResponse(mock, id, String(option));
export const dismiss = (mock, id = RATING) => mock.emit('UserInterface Message Prompt Cleared', { FeedbackId: id });

// A long call, then the answer to the rating question
export async function rate(run, option, minutes = 6) {
  await call(run, minutes);
  answer(run.mock, option);
  await advance(run, 500);
}
