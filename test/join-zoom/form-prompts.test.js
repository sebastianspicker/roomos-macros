import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { boot, cleanupAll, tap, answer, choose, dismiss, advance, W, FB, PANEL, panelClicked, xmlOf, inputs, prompts, lastInput, lastPrompt, dials } from './helpers.js';
import { promptsUntilConfirm, OFF } from './flow.js';

afterEach(cleanupAll);

const STYLE = { ...OFF, style: 'prompts' };
const ZOOM = '123456789.4242.504@zoomcrc.com';

test('the style prompts: the panel is a button without pages', async () => {
  const { mock } = await boot({ overrides: STYLE });
  assert.ok(xmlOf(mock).includes('prjZOOM_join'));
  assert.equal(xmlOf(mock).includes('<Page>'), false);
  assert.deepEqual(mock.widgetIdsOf(PANEL), []);
});

test('the button opens meeting ID, role, passcode, host key and the confirmation with masked secrets', async () => {
  const run = await boot({ overrides: STYLE });
  panelClicked(run.mock, PANEL);
  await advance(run);
  assert.equal(lastInput(run.mock).FeedbackId, FB.meetingId);
  assert.equal(lastInput(run.mock).SubmitText, 'Next');
  await answer(run, FB.meetingId, '98765432101');
  assert.equal(lastPrompt(run.mock).FeedbackId, FB.role);
  assert.match(lastPrompt(run.mock).Text, /98765432101/);
  assert.equal(lastPrompt(run.mock)['Option.1'], 'Participant');
  assert.equal(lastPrompt(run.mock)['Option.2'], 'Host');
  await choose(run, FB.role, 2);
  assert.equal(lastInput(run.mock).FeedbackId, FB.passcode);
  await answer(run, FB.passcode, '424242');
  assert.equal(lastInput(run.mock).FeedbackId, FB.hostKey);
  assert.equal(lastInput(run.mock).InputType, 'PIN');
  await answer(run, FB.hostKey, '13579246');
  const confirm = lastPrompt(run.mock);
  assert.equal(confirm.FeedbackId, FB.confirm);
  assert.match(confirm.Text, /Meeting ID: 98765432101/);
  assert.match(confirm.Text, /Role: Host/);
  assert.match(confirm.Text, /Host key: ••••••••/);
  assert.match(confirm.Text, /Passcode: ••••••/);
  assert.equal(JSON.stringify(confirm).includes('424242') || JSON.stringify(confirm).includes('13579246'), false);
  assert.deepEqual([1, 2, 3, 4, 5].map((n) => confirm[`Option.${n}`]), [
    'Correct! Connect me to Zoom!', 'Change meeting ID', 'Change passcode', 'Change host key', 'Dismiss'
  ]);
  assert.deepEqual(dials(run.mock), []);
  await choose(run, FB.confirm, 1);
  assert.deepEqual(dials(run.mock), ['98765432101.424242.504.13579246@zoomcrc.com']);
  assert.equal(prompts(run.mock).at(-1).FeedbackId, FB.connecting);
  assert.equal(prompts(run.mock).at(-1).Duration, 5);
});

test('a participant is asked for the meeting ID, role and passcode, no host key, and the confirmation has four options', async () => {
  const run = await boot({ overrides: STYLE });
  await promptsUntilConfirm(run);
  const confirm = lastPrompt(run.mock);
  assert.equal(confirm.FeedbackId, FB.confirm);
  assert.equal(inputs(run.mock).some((i) => i.FeedbackId === FB.hostKey), false);
  assert.match(confirm.Text, /Role: Participant/);
  assert.equal(confirm['Option.4'], 'Dismiss');
  assert.equal(confirm['Option.5'], undefined);
  await choose(run, FB.confirm, 1);
  assert.deepEqual(dials(run.mock), ['123456789.4242.504@zoomcrc.com']);
  assert.equal(prompts(run.mock).at(-1).Duration, 20);
});

test('the "Change ..." options return to the confirmation', async () => {
  const run = await boot({ overrides: STYLE });
  await promptsUntilConfirm(run, { host: true });
  await choose(run, FB.confirm, 2);
  assert.equal(lastInput(run.mock).FeedbackId, FB.meetingId);
  await answer(run, FB.meetingId, '55555');
  assert.equal(lastPrompt(run.mock).FeedbackId, FB.confirm);
  assert.match(lastPrompt(run.mock).Text, /Meeting ID: 55555/);

  await choose(run, FB.confirm, 3);
  assert.equal(lastInput(run.mock).FeedbackId, FB.passcode);
  await answer(run, FB.passcode, '9999');
  assert.equal(lastPrompt(run.mock).FeedbackId, FB.confirm);
  assert.match(lastPrompt(run.mock).Text, /Passcode: ••••/);

  await choose(run, FB.confirm, 4);
  assert.equal(lastInput(run.mock).FeedbackId, FB.hostKey);
  await answer(run, FB.hostKey, '87654321');
  assert.equal(lastPrompt(run.mock).FeedbackId, FB.confirm);
  assert.deepEqual(dials(run.mock), []);
  await choose(run, FB.confirm, 1);
  assert.deepEqual(dials(run.mock), ['55555.9999.504.87654321@zoomcrc.com']);
});

test('an invalid entry in "Change ..." is asked again, then the confirmation returns', async () => {
  const run = await boot({ overrides: STYLE });
  await promptsUntilConfirm(run);
  await choose(run, FB.confirm, 3);
  await answer(run, FB.passcode, 'abc');
  assert.match(lastInput(run.mock).Text, /passcode criteria/);
  await answer(run, FB.passcode, '77');
  assert.equal(lastPrompt(run.mock).FeedbackId, FB.confirm);
});

test('Dismiss of the confirmation dials nothing', async () => {
  const run = await boot({ overrides: STYLE });
  await promptsUntilConfirm(run);
  await choose(run, FB.confirm, 4);
  assert.deepEqual(dials(run.mock), []);
});

test('dismissing the host key input makes the role participant: no host key is dialled', async () => {
  const run = await boot({ overrides: STYLE });
  await promptsUntilConfirm(run, { host: true, hostKey: '13579246' });
  //the host key is in the form; the user goes through "Change host key" and dismisses the input
  await choose(run, FB.confirm, 4);
  await dismiss(run, FB.hostKey);
  assert.equal(lastPrompt(run.mock).FeedbackId, FB.confirm);
  assert.equal(lastInput(run.mock).FeedbackId, FB.hostKey);
  //nothing is asked after the dismissal and nothing is dialled
  const shown = prompts(run.mock).length;
  await advance(run, 5000);
  assert.equal(prompts(run.mock).length, shown);
  assert.deepEqual(dials(run.mock), []);
});

test('the button starts with a clean form each time', async () => {
  const run = await boot({ overrides: STYLE });
  await promptsUntilConfirm(run, { id: '11111' });
  panelClicked(run.mock, PANEL);
  await advance(run);
  assert.equal(lastInput(run.mock).FeedbackId, FB.meetingId);
  await answer(run, FB.meetingId, '22222');
  await choose(run, FB.role, 1);
  await answer(run, FB.passcode, '1');
  assert.match(lastPrompt(run.mock).Text, /Meeting ID: 22222/);
});

test('dismissing the host key input makes the role participant: a later connect dials without a host key', async () => {
  const run = await boot({ overrides: STYLE });
  await promptsUntilConfirm(run, { host: true, hostKey: '13579246' });
  await choose(run, FB.confirm, 4);
  assert.equal(lastInput(run.mock).FeedbackId, FB.hostKey);
  await advance(run, 1000);
  run.mock.emit('UserInterface Message TextInput Clear', { FeedbackId: FB.hostKey });
  await advance(run);
  assert.deepEqual(dials(run.mock), []);
  await tap(run, W.connect);
  assert.deepEqual(dials(run.mock), [ZOOM]);
  assert.equal(prompts(run.mock).at(-1).FeedbackId, FB.connecting);
  assert.equal(prompts(run.mock).at(-1).Duration, 20, 'a participant');
});

test('style prompts: standby takes the open prompt down and a stale choice is dropped', async () => {
  const run = await boot({ overrides: STYLE });
  panelClicked(run.mock, PANEL);
  await advance(run);
  await answer(run, FB.meetingId, '123456789');
  assert.equal(lastPrompt(run.mock).FeedbackId, FB.role);
  run.mock.setStatus('Standby State', 'Standby');
  await advance(run);
  assert.deepEqual(run.mock.ui.filter((u) => u.kind === 'prompt clear').map((u) => u.args), [{ FeedbackId: FB.role }]);
  const shown = inputs(run.mock).length + prompts(run.mock).length;
  await choose(run, FB.role, 2);
  assert.equal(inputs(run.mock).length + prompts(run.mock).length, shown, 'the stale answer asks nothing');
  assert.deepEqual(dials(run.mock), []);
});

test('style prompts: the idle timeout resets the form and a stale confirmation is dropped', async () => {
  const run = await boot({ overrides: { ...STYLE, formTimeoutSeconds: 60 } });
  await promptsUntilConfirm(run);
  await advance(run, 59000);
  assert.equal(lastPrompt(run.mock).FeedbackId, FB.confirm);
  assert.equal(run.mock.ui.filter((u) => u.kind === 'prompt clear').length, 0);
  await advance(run, 1000);
  assert.deepEqual(run.mock.ui.filter((u) => u.kind === 'prompt clear').map((u) => u.args), [{ FeedbackId: FB.confirm }]);
  await choose(run, FB.confirm, 1);
  assert.deepEqual(dials(run.mock), []);
});

test('style prompts: a stale text input answer after the reset is dropped', async () => {
  const run = await boot({ overrides: STYLE });
  panelClicked(run.mock, PANEL);
  await advance(run);
  run.mock.setStatus('Standby State', 'Halfwake');
  await advance(run);
  const shown = prompts(run.mock).length;
  await answer(run, FB.meetingId, '123456789');
  assert.equal(prompts(run.mock).length, shown, 'no role prompt');
});
