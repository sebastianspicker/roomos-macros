import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  boot, answerCategory, answerText, restart, advance, cleanupAll, request, panelClicked, prompts, alerts, posts, delivered, warnings,
  answeringAtStart, serve, TARGETS, URL, DESCRIPTION, MINUTE, STORAGE, NAME, PANEL
} from './helpers.js';
import { assertContract } from '../support/contract.js';

afterEach(cleanupAll);

const outbox = (mock) => mock.getStore(STORAGE)?.[NAME]?.outbox ?? [];

test('HttpClient off: one hint in the log at the start, the request is queued and sent when the endpoint works', async () => {
  const run = await boot({ overrides: TARGETS, config: { 'HttpClient Mode': 'Off' } });
  assert.equal(warnings(run.mock).filter((line) => line.includes('HttpClient Mode is "Off"')).length, 1);
  assert.match(warnings(run.mock).find((line) => line.includes('HttpClient Mode')), /xConfiguration HttpClient Mode: On/);
  await request(run, { description: DESCRIPTION, wait: 30000 });
  assert.equal(alerts(run.mock).length, 1);
  assert.equal(alerts(run.mock)[0].args.Text, 'Thanks, the request is saved. It will be sent as soon as the connection works.');
  assert.equal(delivered(run.mock).length, 0);
  assert.equal(outbox(run.mock).length, 1, 'kept in the storage');
  assert.equal(warnings(run.mock).filter((line) => line.includes('HttpClient Mode is "Off"')).length, 1, 'the hint is given once');
  //the endpoint works again: the outbox retry sends it, in the original form, and nothing else is shown
  run.mock.setConfig('HttpClient Mode', 'On');
  await advance(run, 6 * MINUTE);
  assert.equal(delivered(run.mock).length, 1);
  assert.equal(delivered(run.mock)[0].text, DESCRIPTION);
  assert.equal(delivered(run.mock)[0].title, 'Help request: Audio/video – Room 55');
  assert.equal(outbox(run.mock).length, 0);
  assert.equal(alerts(run.mock).length, 1);
  assertContract(run.mock, { prefix: 'prjHELP_', allowLogs: [/HttpClient Mode/, /failed|gave up|stay in the outbox/] });
});

test('a failing endpoint (HTTP 503) queues the request, and the retry sends it when the endpoint recovers', async () => {
  const run = await boot({ overrides: TARGETS });
  let healthy = false;
  serve(run.mock, URL, () => (healthy ? { StatusCode: 200, Body: '{}' } : { fail: 503, Body: 'unavailable' }));
  await request(run, { description: 'first', wait: 30000 });
  assert.match(alerts(run.mock).at(-1).args.Text, /saved/);
  assert.equal(posts(run.mock).length, 3, 'one try and two retries');
  //still down at the next retry: kept; a retry in the background is a single try
  await advance(run, 6 * MINUTE);
  assert.equal(posts(run.mock).length, 4);
  healthy = true;
  await advance(run, 16 * MINUTE);
  assert.equal(outbox(run.mock).length, 0);
  assert.deepEqual(delivered(run.mock).map((body) => body.text), ['first']);
  await advance(run, 60 * MINUTE);
  assert.equal(posts(run.mock).length, 5, 'nothing is sent again');
});

test('while the endpoint is down a second request gets one try and is queued, and both are sent in order later', async () => {
  const run = await boot({ overrides: { ...TARGETS, cooldownSeconds: 0 } });
  run.mock.endpoint.up = false;
  await request(run, { description: 'one', wait: 30000 });
  const tries = posts(run.mock).length;
  await request(run, { description: 'two', wait: 2000 });
  assert.equal(posts(run.mock).length, tries + 1, 'somebody waits, so it is tried once although the retry is not due');
  assert.match(alerts(run.mock).at(-1).args.Text, /saved/);
  assert.equal(outbox(run.mock).length, 2);
  run.mock.endpoint.up = true;
  await advance(run, 6 * MINUTE);
  assert.deepEqual(delivered(run.mock).map((body) => body.text), ['one', 'two']);
});

test('a request that waits for delivery is sent after a restart of the macro', async () => {
  const first = await boot({ overrides: TARGETS });
  first.mock.endpoint.up = false;
  await request(first, { description: 'kept', wait: 30000 });
  assert.equal(outbox(first.mock).length, 1);
  const second = await restart(first, { extraCommands: answeringAtStart() });
  await advance(second, 30000);
  assert.deepEqual(delivered(second.mock).map((body) => body.text), ['kept']);
  assert.equal(outbox(second.mock).length, 0);
});

test('an endpoint that refuses the request for good (HTTP 404) gives the error alert and keeps nothing', async () => {
  const run = await boot({ overrides: TARGETS });
  run.mock.http.respond(URL, { fail: 404, Body: 'no such hook' });
  await request(run, { description: 'x', wait: 30000 });
  assert.equal(alerts(run.mock).length, 1);
  assert.equal(alerts(run.mock)[0].args.Text, 'Not sent. Please call AV/IT support.');
  assert.equal(outbox(run.mock).length, 0);
  assert.equal(posts(run.mock).length, 1, 'a 404 is not retried');
});

test('a macro without HttpClient setup problems logs no hint', async () => {
  const run = await boot({ overrides: TARGETS });
  assert.deepEqual(warnings(run.mock), []);
});

test('an http URL is used only with allowHttp, and the setup hint names AllowHTTP', async () => {
  const target = { type: 'webhook', url: 'http://intranet.example.test/hook' };
  const refused = await boot({ overrides: { targets: [target] } });
  assert.equal(refused.mock.panelXml.size, 0, 'no usable target');
  assert.equal(warnings(refused.mock).filter((line) => line.includes('uses http, but allowHttp is false')).length, 1);
  cleanupAll();
  const run = await boot({ overrides: { targets: [target], allowHttp: true } });
  assert.ok(run.mock.panelXml.get(PANEL));
  assert.equal(warnings(run.mock).filter((line) => line.includes('HttpClient AllowHTTP is "False"')).length, 1);
  run.mock.http.respond('intranet.example.test', { StatusCode: 200 });
  await request(run, { description: 'x' });
  const [post] = posts(run.mock);
  assert.equal(post.url, 'http://intranet.example.test/hook');
  assert.equal(alerts(run.mock)[0].args.Text, 'Thanks, the request was sent.');
});

test('a Webex target gets a markdown message with the token as Bearer', async () => {
  const run = await boot({ overrides: { targets: [{ type: 'webex', token: 'WEBEX-TOKEN', roomId: 'room-1' }] } });
  run.mock.http.respond('webexapis.com', { StatusCode: 200, Body: '{}' });
  await request(run, { category: '4', description: 'Hello' });
  const [post] = posts(run.mock);
  assert.equal(post.url, 'https://webexapis.com/v1/messages');
  assert.ok(post.args.Header.includes('Authorization: Bearer WEBEX-TOKEN'));
  const body = JSON.parse(post.body);
  assert.equal(body.roomId, 'room-1');
  assert.match(body.markdown, /Help request: Other/);
  assert.match(body.markdown, /Hello/);
  assert.equal(JSON.stringify(run.mock.logs).includes('WEBEX-TOKEN'), false);
});

test('two targets: both get the request', async () => {
  const run = await boot({
    overrides: { targets: [{ type: 'webhook', url: URL, id: 'a' }, { type: 'webhook', url: 'https://second.example.test/hook', id: 'b' }] }
  });
  run.mock.http.respond('second.example.test', { StatusCode: 200 });
  await request(run, { description: 'both' });
  assert.deepEqual(posts(run.mock).map((post) => post.url), [URL, 'https://second.example.test/hook']);
  assert.equal(alerts(run.mock)[0].args.Text, 'Thanks, the request was sent.');
});

test('the endpoint is not asked at the start when nothing waits', async () => {
  const run = await boot({ overrides: TARGETS });
  assert.equal(run.mock.http.requests.length, 0);
});

test('a second tap during sending does not start a second request', async () => {
  const run = await boot({ overrides: { ...TARGETS, cooldownSeconds: 0 } });
  const hold = run.mock.http.respond(URL, { hold: true });
  panelClicked(run.mock, PANEL);
  await advance(run, 100);
  answerCategory(run.mock, '1');
  await advance(run, 100);
  answerText(run.mock, 'description', 'x');
  await advance(run, 3000);
  panelClicked(run.mock, PANEL);
  await advance(run, 100);
  assert.equal(prompts(run.mock).length, 1, 'no second prompt while sending');
  hold.release();
  await advance(run, 5000);
  assert.equal(posts(run.mock).length, 1);
  assert.equal(alerts(run.mock).at(-1).args.Text, 'Thanks, the request was sent.');
});
