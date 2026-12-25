import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { boot, advance, cleanupAll, call, answer, rate, allLogs, outbox, posts, MARKER, URL, HEADER, STORAGE, PROBLEM, MINUTE } from './helpers.js';

afterEach(cleanupAll);

// The remote side of the call: no part of it may reach a payload, the log or the storage
const REMOTE = [MARKER, 'secret-marker-4711', 'remote.example.test'];
// The URL of the target and its headers must not reach the log or the storage
const SECRETS = [URL, 'SECRET-PATH-TOKEN', '/services/T000', HEADER, 'SECRET-HEADER-TOKEN'];

const assertNone = (text, values, what) => {
  for (const value of values) assert.equal(text.includes(value), false, `${what} shows "${value}"`);
};

test('no number or address of the remote side in the payload, the logs or the storage', async () => {
  const run = await boot();
  await rate(run, 2);
  answer(run.mock, 3, PROBLEM);
  await advance(run, 2000);
  assert.equal(posts(run.mock).length, 1);
  assertNone(posts(run.mock).map((request) => request.body).join('\n'), REMOTE, 'the payload');
  assertNone(allLogs(run.mock), REMOTE, 'the log');
  assertNone(JSON.stringify(run.mock.getStore(STORAGE)), REMOTE, 'the storage');
  //every string of every command (arguments and body) and of everything shown
  assertNone(JSON.stringify(run.mock.commands.map((command) => [command.args, command.body])), REMOTE, 'a command');
  assertNone(JSON.stringify(run.mock.ui), REMOTE, 'the screen');
});

test('the payload holds the type, rating, problem, minutes, time and the device name, nothing else', async () => {
  const run = await boot();
  await rate(run, 1);
  answer(run.mock, 2, PROBLEM);
  await advance(run, 2000);
  const body = JSON.parse(posts(run.mock)[0].body);
  assert.deepEqual(Object.keys(body).sort(), ['device', 'fields', 'severity', 'text', 'title']);
  assert.deepEqual(Object.keys(body.fields), ['type', 'rating', 'problem', 'callMinutes', 'at']);
  assert.deepEqual(Object.keys(body.device).sort(), ['name', 'productId']);
  assert.equal(body.text, '');
});

test('the URL and the headers of the target stay out of the log and the storage, also while retrying', async () => {
  const run = await boot();
  run.mock.endpoint.up = false;
  await rate(run, 4);
  await advance(run, 30000);
  assert.equal(outbox(run.mock).length, 1);
  assertNone(JSON.stringify(run.mock.getStore(STORAGE)), SECRETS, 'the storage');
  await advance(run, 20 * MINUTE);
  assertNone(allLogs(run.mock), SECRETS, 'the log');
  //the redacted host may be shown
  assert.match(allLogs(run.mock), /hooks\.example\.test/);
});

test('the log shows the result of an answer, not its content', async () => {
  const run = await boot();
  await call(run, 6);
  answer(run.mock, 4);
  await advance(run, 2000);
  const text = allLogs(run.mock);
  assert.match(text, /Call feedback: sent/);
  assert.equal(/call-feedback|rating/i.test(text.replace(/The rating question/g, '')), false, 'no payload in the log');
});

test('without a target what an earlier configuration left waiting is removed', async () => {
  const run = await boot({
    overrides: { targets: [] },
    macros: { Call_Feedback_Storage: `var memory = ${JSON.stringify({ Call_Feedback: { outbox: [{ id: 'x', at: Date.now(), check: 'webhook|x', body: 'NAME OF A PERSON' }] } })}` }
  });
  await run.clock.advance(60000);
  assert.deepEqual(run.mock.getStore('Call_Feedback_Storage').Call_Feedback.outbox, []);
});
