import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  boot, advance, cleanupAll, call, answer, dismiss, rate, prompts, alerts, delivered, posts, serve, outbox, warnings, URL,
  RATING, PROBLEM, MINUTE
} from './helpers.js';
import { assertContract } from '../support/contract.js';

afterEach(cleanupAll);

test('a rating of 4 is sent with the payload and thanked', async () => {
  const run = await boot();
  await rate(run, 4, 6);
  const bodies = delivered(run.mock);
  assert.equal(bodies.length, 1);
  const body = bodies[0];
  assert.equal(body.fields.type, 'call-feedback');
  assert.equal(body.fields.rating, 4);
  assert.equal(body.fields.callMinutes, 6);
  assert.ok(!('problem' in body.fields), 'no problem for a good rating');
  assert.deepEqual(Object.keys(body.fields), ['type', 'rating', 'callMinutes', 'at']);
  assert.match(body.fields.at, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00Z$/);
  assert.ok(Math.abs(Date.parse(body.fields.at) - run.clock.now) < 60000);
  assert.equal(body.title, 'Call feedback');
  assert.deepEqual(body.device, { name: 'Room 55', productId: run.mock.dumpStatus()['SystemUnit ProductId'] });
  assert.equal(prompts(run.mock).length, 1, 'no problem question for a good rating');
  assert.deepEqual(alerts(run.mock).map((alert) => alert.args.Text), ['Thank you for your feedback.']);
});

test('thanks: false shows no alert', async () => {
  const run = await boot({ overrides: { thanks: false } });
  await rate(run, 5);
  assert.equal(delivered(run.mock).length, 1);
  assert.equal(alerts(run.mock).length, 0);
});

test('the call length is rounded to whole minutes', async () => {
  const run = await boot();
  await rate(run, 3, 7.4);
  assert.equal(delivered(run.mock)[0].fields.callMinutes, 7);
});

test('a low rating asks for the problem and sends both', async () => {
  const run = await boot();
  await rate(run, 2);
  assert.equal(delivered(run.mock).length, 0, 'nothing is sent before the problem is chosen');
  assert.equal(prompts(run.mock).length, 2);
  const args = prompts(run.mock)[1].args;
  assert.equal(args.FeedbackId, PROBLEM);
  assert.deepEqual([1, 2, 3, 4, 5].map((i) => args[`Option.${i}`]), ['Audio', 'Video', 'Connection', 'Content sharing', 'Other']);
  answer(run.mock, 4, PROBLEM);
  await advance(run, 500);
  assert.equal(delivered(run.mock).length, 1);
  assert.deepEqual(delivered(run.mock)[0].fields, {
    type: 'call-feedback', rating: 2, problem: 'sharing', callMinutes: 6, at: delivered(run.mock)[0].fields.at
  });
  assert.equal(alerts(run.mock).length, 1, 'one thanks, after the last answer');
});

test('every problem option has its word', async () => {
  const run = await boot({ overrides: { cooldownMinutes: 0 } });
  const words = ['audio', 'video', 'connection', 'sharing', 'other'];
  for (let i = 1; i <= 5; i++) {
    await rate(run, 1);
    answer(run.mock, i, PROBLEM);
    await advance(run, 500);
  }
  assert.deepEqual(delivered(run.mock).map((body) => body.fields.problem), words);
  assert.deepEqual(delivered(run.mock).map((body) => body.fields.rating), [1, 1, 1, 1, 1]);
});

test('askProblem: false sends a low rating at once', async () => {
  const run = await boot({ overrides: { askProblem: false } });
  await rate(run, 1);
  assert.equal(prompts(run.mock).length, 1);
  assert.equal(delivered(run.mock)[0].fields.rating, 1);
  assert.ok(!('problem' in delivered(run.mock)[0].fields));
});

test('a rating of 3 does not ask for the problem', async () => {
  const run = await boot();
  await rate(run, 3);
  assert.equal(prompts(run.mock).length, 1);
  assert.equal(delivered(run.mock)[0].fields.rating, 3);
});

test('an unanswered problem question sends the rating alone, a dismissed one too', async () => {
  const run = await boot({ overrides: { cooldownMinutes: 0 } });
  await rate(run, 2);
  await advance(run, 60000);
  assert.equal(delivered(run.mock).length, 1);
  assert.equal(delivered(run.mock)[0].fields.rating, 2);
  assert.ok(!('problem' in delivered(run.mock)[0].fields));
  await rate(run, 1);
  await advance(run, 1000);
  dismiss(run.mock, PROBLEM);
  await advance(run, 500);
  assert.equal(delivered(run.mock).length, 2);
  assert.equal(delivered(run.mock)[1].fields.rating, 1);
});

test('the Cleared event of the rating prompt after an answer is not a dismissal of the problem question', async () => {
  const run = await boot();
  await rate(run, 2);
  await advance(run, 1000);
  dismiss(run.mock, RATING);
  await advance(run, 500);
  assert.equal(delivered(run.mock).length, 0, 'the problem question is still open');
  answer(run.mock, 1, PROBLEM);
  await advance(run, 500);
  assert.equal(delivered(run.mock)[0].fields.problem, 'audio');
});

test('a dismissed or unanswered rating question sends nothing', async () => {
  const run = await boot({ overrides: { cooldownMinutes: 0 } });
  await call(run, 6);
  await advance(run, 1000);
  dismiss(run.mock);
  await advance(run, 1000);
  assert.equal(delivered(run.mock).length, 0);
  assert.equal(alerts(run.mock).length, 0, 'no thanks without an answer');
  await call(run, 6);
  await advance(run, 60000);
  assert.equal(delivered(run.mock).length, 0, 'the question timed out');
  //an answer that comes after the question is gone does nothing
  answer(run.mock, 5);
  await advance(run, 5000);
  assert.equal(delivered(run.mock).length, 0);
  assert.equal(posts(run.mock).length, 0);
});

test('the Cleared echo right after showing the question is not a dismissal', async () => {
  const run = await boot();
  await call(run, 6, { wait: 2000 });
  assert.equal(prompts(run.mock).length, 1);
  dismiss(run.mock);
  await advance(run, 100);
  answer(run.mock, 5);
  await advance(run, 500);
  assert.equal(delivered(run.mock).length, 1);
});

test('stale, forged and invalid answers are ignored', async () => {
  const run = await boot({ overrides: { cooldownMinutes: 0 } });
  //no question is open
  answer(run.mock, 5);
  answer(run.mock, 5, PROBLEM);
  await advance(run, 500);
  assert.equal(delivered(run.mock).length, 0);
  await call(run, 6);
  //another FeedbackId, the problem id while the rating question is open, invalid options
  answer(run.mock, 5, 'prjCF_other');
  answer(run.mock, 5, 'prjHELP_fb_category_1');
  answer(run.mock, 5, PROBLEM);
  answer(run.mock, 0);
  answer(run.mock, 6);
  answer(run.mock, 'x');
  answer(run.mock, '2.5');
  await advance(run, 500);
  assert.equal(delivered(run.mock).length, 0);
  answer(run.mock, 5);
  await advance(run, 500);
  assert.equal(delivered(run.mock).length, 1);
  //a second answer to the same question
  answer(run.mock, 1);
  await advance(run, 500);
  assert.equal(delivered(run.mock).length, 1);
  assert.equal(prompts(run.mock).length, 1, 'the second answer did not open the problem question');
  //a rating answer while the problem question is open
  await call(run, 6);
  answer(run.mock, 2);
  await advance(run, 500);
  answer(run.mock, 5);
  answer(run.mock, 1, RATING);
  await advance(run, 500);
  assert.equal(delivered(run.mock).length, 1, 'still waiting for the problem');
  answer(run.mock, 2, PROBLEM);
  await advance(run, 500);
  assert.equal(delivered(run.mock).length, 2);
  assert.equal(delivered(run.mock)[1].fields.rating, 2);
  assert.equal(delivered(run.mock)[1].fields.problem, 'video');
});

test('a stale answer between two questions is dropped, only the answer to the open one counts', async () => {
  const run = await boot({ overrides: { cooldownMinutes: 0 } });
  await call(run, 6);
  await advance(run, 60000);
  assert.equal(prompts(run.mock).length, 1);
  //the first question is gone; this answer is late
  answer(run.mock, 4);
  await advance(run, 500);
  assert.equal(delivered(run.mock).length, 0, 'the late answer sent nothing');
  await call(run, 6);
  assert.equal(prompts(run.mock).length, 2);
  answer(run.mock, 5);
  await advance(run, 500);
  assert.deepEqual(delivered(run.mock).map((body) => body.fields.rating), [5]);
});

test('an answer is kept and retried while the endpoint is down', async () => {
  const run = await boot();
  run.mock.endpoint.up = false;
  await rate(run, 4);
  await advance(run, 30000);
  assert.equal(delivered(run.mock).length, 0);
  assert.equal(outbox(run.mock).length, 1, 'kept in the storage');
  run.mock.endpoint.up = true;
  await advance(run, 6 * MINUTE);
  assert.equal(outbox(run.mock).length, 0);
  assert.equal(delivered(run.mock).length, 1);
  assert.equal(delivered(run.mock)[0].fields.rating, 4);
  await advance(run, 60 * MINUTE);
  assert.equal(delivered(run.mock).length, 1, 'nothing is sent twice');
});

test('a failing endpoint (HTTP 503) queues the answer, the retry sends it', async () => {
  const run = await boot();
  let healthy = false;
  serve(run.mock, URL, () => (healthy ? { StatusCode: 200, Body: '{}' } : { fail: 503, Body: 'unavailable' }));
  await rate(run, 5);
  await advance(run, 30000);
  assert.equal(outbox(run.mock).length, 1);
  healthy = true;
  await advance(run, 16 * MINUTE);
  assert.equal(outbox(run.mock).length, 0);
  assert.equal(delivered(run.mock).length, 1);
});

test('without a target the macro warns once, asks nothing and passes the contract', async () => {
  const run = await boot({ overrides: { targets: [{ type: 'webhook', url: '', headers: {} }] } });
  await call(run, 6);
  assert.equal(prompts(run.mock).length, 0);
  assert.equal(warnings(run.mock).filter((line) => line.includes('No notification target is configured')).length, 1);
  assertContract(run.mock, { prefix: 'prjCF_', allowLogs: [/No notification target is configured/] });
});

test('a normal run passes the contract', async () => {
  const run = await boot();
  await rate(run, 2);
  answer(run.mock, 3, PROBLEM);
  await advance(run, 2000);
  assertContract(run.mock, { prefix: 'prjCF_' });
});

test('wrong configuration values fall back with a warning', async () => {
  const run = await boot({ overrides: { minCallMinutes: -1, cooldownMinutes: 'x', askAfterSeconds: 100, promptSeconds: 1, askProblem: 'yes', thanks: 1, bogus: 1 } });
  const lines = warnings(run.mock).join('\n');
  for (const key of ['minCallMinutes', 'cooldownMinutes', 'askAfterSeconds', 'promptSeconds', 'askProblem', 'thanks', 'bogus']) assert.match(lines, new RegExp(key));
  await call(run, 6);
  assert.equal(prompts(run.mock).length, 1, 'the defaults apply');
});

test('a question that another macro replaced is closed by the Cleared event, and no answer counts afterwards', async () => {
  const run = await boot();
  await call(run, 6);
  assert.equal(prompts(run.mock).length, 1);
  await advance(run, 1000);
  //another macro shows its own prompt: the device clears ours
  dismiss(run.mock, RATING);
  await advance(run, 100);
  answer(run.mock, 5, 'prjOTHER_prompt');
  answer(run.mock, 5, RATING);
  await advance(run, 60000);
  assert.equal(delivered(run.mock).length, 0);
});

test('the question names what is sent besides the rating', async () => {
  for (const [language, words] of [['English', ['room', 'time', 'length']], ['German', ['Raum', 'Uhrzeit', 'Dauer']]]) {
    const run = await boot({ config: { 'UserInterface Language': language } });
    await call(run, 6);
    for (const word of words) assert.ok(JSON.stringify(prompts(run.mock)[0]).includes(word), word);
    cleanupAll();
  }
});
