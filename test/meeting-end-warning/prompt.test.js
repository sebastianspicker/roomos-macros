import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  boot, advance, cleanupAll, promptResponse, alerts, prompts, disconnects, booking, MINUTE, CALLS, FEEDBACK
} from './helpers.js';
import { assertContract } from '../support/contract.js';

afterEach(cleanupAll);

const PROMPT = { endPrompt: true, warnings: [] };
const IN_CALL = { [CALLS]: '1' };

async function promptShown(overrides = PROMPT) {
  const run = await boot({ overrides, status: IN_CALL, bookings: [booking(-20, 30, 'a'), booking(40, 90, 'b')] });
  await advance(run, 29 * MINUTE);
  assert.equal(prompts(run.mock).length, 0);
  await advance(run, MINUTE + 2000);
  return run;
}

test('endPrompt: at the end, in a call, with a booking right after: a prompt with the exact FeedbackId', async () => {
  const run = await promptShown();
  assert.equal(prompts(run.mock).length, 1);
  const prompt = prompts(run.mock)[0];
  assert.equal(prompt.FeedbackId, 'prjMEW_fb_end');
  assert.equal(prompt['Option.1'], 'Keep call');
  assert.equal(prompt['Option.2'], 'End call');
  assert.match(prompt.Text, /13:40/);
  assert.equal(disconnects(run.mock).length, 0, 'no call is ended by itself');
  await advance(run, 120 * MINUTE);
  assert.equal(prompts(run.mock).length, 1);
  assertContract(run.mock, { prefix: 'prjMEW_' });
});

test('endPrompt: "End call" disconnects the calls', async () => {
  const run = await promptShown();
  promptResponse(run.mock, FEEDBACK, '2');
  await advance(run, 100);
  assert.equal(disconnects(run.mock).length, 1);
  assert.equal(run.mock.getStatus(CALLS), '0');
  promptResponse(run.mock, FEEDBACK, '2');
  await advance(run, 100);
  assert.equal(disconnects(run.mock).length, 1, 'a second tap has nothing to end');
});

test('endPrompt: Keep call, dismiss, timeout and other FeedbackIds do nothing', async () => {
  const run = await promptShown();
  promptResponse(run.mock, FEEDBACK, '1');
  promptResponse(run.mock, FEEDBACK, '0');
  promptResponse(run.mock, FEEDBACK, undefined);
  promptResponse(run.mock, 'prjMEW_fb_end2', '2');
  promptResponse(run.mock, 'prjMEW_fb_', '2');
  promptResponse(run.mock, 'prjRR_fb_confirm', '2');
  await advance(run, 100);
  assert.equal(disconnects(run.mock).length, 0);
  assert.equal(run.mock.getStatus(CALLS), '1');
});

test('endPrompt: an answer long after the prompt is gone does nothing', async () => {
  const run = await promptShown();
  await advance(run, 10 * MINUTE);
  promptResponse(run.mock, FEEDBACK, '2');
  await advance(run, 100);
  assert.equal(disconnects(run.mock).length, 0);
});

test('endPrompt: an answer when no prompt was shown does nothing', async () => {
  const run = await boot({ overrides: PROMPT, status: IN_CALL, bookings: [booking(-20, 30)] });
  promptResponse(run.mock, FEEDBACK, '2');
  await advance(run, 100);
  assert.equal(disconnects(run.mock).length, 0);
});

test('endPrompt: no prompt without a call, without a booking right after, or when it is off', async () => {
  let run = await boot({ overrides: PROMPT, bookings: [booking(-20, 30, 'a'), booking(40, 90, 'b')] });
  await advance(run, 31 * MINUTE);
  assert.equal(prompts(run.mock).length, 0, 'no call');
  cleanupAll();
  run = await boot({ overrides: PROMPT, status: IN_CALL, bookings: [booking(-20, 30, 'a'), booking(46, 90, 'b')] });
  await advance(run, 31 * MINUTE);
  assert.equal(prompts(run.mock).length, 0, 'the next booking is more than 15 minutes later');
  cleanupAll();
  run = await boot({ overrides: PROMPT, status: IN_CALL, bookings: [booking(-20, 30, 'a')] });
  await advance(run, 31 * MINUTE);
  assert.equal(prompts(run.mock).length, 0, 'no next booking');
  cleanupAll();
  run = await boot({ overrides: { warnings: [] }, status: IN_CALL, bookings: [booking(-20, 30, 'a'), booking(40, 90, 'b')] });
  await advance(run, 31 * MINUTE);
  assert.equal(prompts(run.mock).length, 0, 'endPrompt: false');
});

test('endPrompt: a booking that is extended moves the prompt', async () => {
  const run = await boot({ overrides: PROMPT, status: IN_CALL, bookings: [booking(-20, 30, 'a'), booking(40, 90, 'b')] });
  await advance(run, 20 * MINUTE);
  run.mock.bookings.splice(0, 1, booking(-20, 38, 'a'));
  run.mock.emit('Bookings Updated', {});
  await advance(run, 12 * MINUTE);
  assert.equal(prompts(run.mock).length, 0, 'the old end passed');
  await advance(run, 8 * MINUTE);
  assert.equal(prompts(run.mock).length, 1);
});

test('endPrompt together with the warnings: both come', async () => {
  const run = await promptShown({ endPrompt: true });
  assert.equal(alerts(run.mock).length, 2);
  assert.equal(prompts(run.mock).length, 1);
});

test('endPrompt: an answer 34 seconds after the prompt counts, one after 36 seconds does not', async () => {
  for (const [seconds, ended] of [[34, 1], [36, 0]]) {
    const run = await boot({ overrides: PROMPT, status: IN_CALL, bookings: [booking(-20, 30, 'a'), booking(40, 90, 'b')] });
    // the boot left the clock 5 seconds after the start: the prompt is shown at the end time
    await advance(run, 30 * MINUTE - 5000);
    assert.equal(prompts(run.mock).length, 1);
    await advance(run, seconds * 1000);
    promptResponse(run.mock, FEEDBACK, '2');
    await advance(run, 100);
    assert.equal(disconnects(run.mock).length, ended, `${seconds} seconds`);
    cleanupAll();
  }
});

test('endPrompt: a booking that is gone when its end timer is due still gets the prompt (the look and the timer come in the same instant)', async () => {
  // The booking ends before the first regular look, so the look at the end is the timer of the first read and comes before the end timer
  const run = await boot({ overrides: PROMPT, status: IN_CALL, bookings: [booking(-20, 10, 'a'), booking(20, 60, 'b')] });
  await advance(run, 5 * MINUTE);
  // both bookings vanish without an event; the look at the end time sees an empty list
  run.mock.bookings.splice(0, 2);
  await advance(run, 6 * MINUTE);
  assert.equal(prompts(run.mock).length, 1);
  assert.match(prompts(run.mock)[0].Text, /13:20/);
});
