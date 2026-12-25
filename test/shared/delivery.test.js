import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { boot, cleanupAll, captureConsole, callsText, MACRO, STORAGE_MACRO } from './helpers.js';

const { createDelivery, checkTargets } = await import('../../macros/shared/delivery.js');
const { createStorage } = await import('../../macros/shared/storage.js');
const { createLogger } = await import('../../macros/shared/log.js');

let capture;
afterEach(() => {
  capture?.restore();
  cleanupAll();
});

const log = createLogger('Test');
const URL = 'https://hooks.example.test/services/T000/SECRET-PATH';
const MIN = 60000;
const HOUR = 60 * MIN;
const configOf = () => ({ targets: [{ type: 'webhook', url: URL, headers: { Authorization: 'Bearer SECRET-TOKEN' } }], allowHttp: false });
const message = (text) => ({ title: 't', text, severity: 'info', fields: {} });

async function setup(options = {}) {
  capture = captureConsole();
  const booted = await boot();
  const storage = createStorage({ storageMacro: STORAGE_MACRO, template: 'var memory = {}', localScript: MACRO, logValues: false });
  await storage.memoryInit();
  const make = (extra = {}) => createDelivery({ config: configOf(), storage, log, ...options, ...extra });
  return { ...booted, storage, make, delivery: make() };
}

// Runs the promise to its end while the virtual clock moves on
async function finish(clock, promise, step = 5000) {
  let done = false;
  promise.then(() => { done = true; }, () => { done = true; });
  for (let i = 0; i < 40 && !done; i++) await clock.advance(step);
  return promise;
}

const loud = (calls) => calls.filter((call) => ['info', 'warn', 'error'].includes(call.level));
const text = (call) => JSON.stringify(call.args);

test('checkTargets takes the config as a parameter and leaves the usable targets in it', () => {
  capture = captureConsole();
  const config = {
    allowHttp: false,
    targets: [{ type: 'webhook', url: '' }, { type: 'webhook', url: 'http://x.test/SECRET' }, { type: 'webhook', url: URL }, { type: 'x' }]
  };
  checkTargets(config, log);
  assert.deepEqual(config.targets.map((target) => target.url), [URL]);
  const warnings = capture.calls.filter((call) => call.level === 'warn').map(text);
  assert.equal(warnings.length, 2);
  assert.doesNotMatch(warnings.join(), /SECRET/);
  const bad = { allowHttp: 'yes', targets: 'no' };
  checkTargets(bad, log);
  assert.deepEqual(bad, { allowHttp: false, targets: [] });
});

test('send resolves sent, none and failed', async () => {
  const { mock, clock, make, delivery } = await setup();
  mock.http.respond(URL, { StatusCode: 200, Body: '' });
  assert.equal(await finish(clock, delivery.send(message('a'))), 'sent');
  assert.equal(delivery.configured, true);
  const none = createDelivery({ config: { targets: [], allowHttp: false }, storage: {}, log });
  assert.equal(none.configured, false);
  assert.equal(await none.send(message('b')), 'none');
  mock.http.respond(URL, { fail: 404, Body: '' });
  assert.equal(await finish(clock, make().send(message('c'))), 'failed');
});

test('the outcome is the one of this message: an older message refused in the same flush does not fail a delivered one', async () => {
  const { mock, clock, make } = await setup();
  const first = make();
  mock.http.respond(URL, { fail: 503 });
  assert.equal(await finish(clock, first.send(message('OLDER'))), 'queued');
  //a restart: the older message is still stored, and now the endpoint refuses it for good but takes the new one
  const second = make();
  mock.http.respond(URL, (req) => (req.body.includes('OLDER') ? { fail: 404, Body: 'gone' } : { StatusCode: 200, Body: '' }));
  assert.equal(await finish(clock, second.send(message('NEWER'))), 'sent');
  assert.equal(second.waiting(), 0);
  const bodies = mock.http.requests.map((req) => JSON.parse(req.body).text);
  assert.deepEqual(bodies.slice(-2), ['OLDER', 'NEWER']);
});

test('the outcome is queued when an older message in front keeps failing', async () => {
  const { mock, clock, make } = await setup();
  mock.http.respond(URL, { fail: 503 });
  assert.equal(await finish(clock, make().send(message('OLDER'))), 'queued');
  const second = make();
  assert.equal(await finish(clock, second.send(message('NEWER'))), 'queued');
  assert.equal(second.waiting(), 2);
});

test('maxWaitMs: a delivery that takes longer is answered queued and goes on in the background', async () => {
  const { mock, clock, delivery } = await setup();
  const hold = mock.http.respond(URL, { hold: true });
  const outcome = delivery.send(message('slow'), undefined, { maxWaitMs: 12000 });
  let answered;
  outcome.then((value) => { answered = value; });
  await clock.advance(11000);
  assert.equal(answered, undefined);
  await clock.advance(2000);
  assert.equal(answered, 'queued');
  assert.equal(delivery.waiting(), 1);
  mock.http.respond(URL, { StatusCode: 200, Body: '' });
  hold.release();
  await clock.advance(20000);
  assert.equal(delivery.waiting(), 0, 'delivered afterwards');
});

test('an outage: one warning at the first failure with the host only, then quiet, and one line when it works again', async () => {
  const { mock, clock, delivery } = await setup();
  const rule = mock.http.respond(URL, { fail: 503 });
  assert.equal(await finish(clock, delivery.send(message('x'))), 'queued');
  const first = loud(capture.calls);
  assert.equal(first.filter((call) => call.level === 'warn').length, 1, JSON.stringify(first));
  const warn = text(first.find((call) => call.level === 'warn'));
  assert.match(warn, /https:\/\/hooks\.example\.test failed \(HTTP 503\): 1 message\(s\) waiting, next retry in 5 min/);
  assert.doesNotMatch(callsText(capture.calls), /SECRET|services|T000/);
  //the next tries are single attempts and silent
  const before = mock.http.requests.length;
  await clock.advance(6 * MIN);
  assert.equal(mock.http.requests.length, before + 1);
  assert.equal(loud(capture.calls).length, first.length, 'nothing new at info or above');
  rule.response = { StatusCode: 200, Body: '' };
  await clock.advance(20 * MIN);
  const info = loud(capture.calls).filter((call) => call.level === 'info').map(text);
  assert.equal(info.length, 1);
  assert.match(info[0], /works again: 1 waiting message\(s\) delivered after \d+ min/);
  assert.equal(delivery.waiting(), 0);
});

test('24 hours of an outage give about 30 log lines at info or above, one warning per hour', async () => {
  const { mock, clock, delivery } = await setup();
  mock.http.respond(URL, { fail: 503 });
  await finish(clock, delivery.send(message('x')));
  await clock.advance(24 * HOUR);
  const lines = loud(capture.calls);
  assert.ok(lines.length <= 30, `${lines.length} lines`);
  const hourly = lines.map(text).filter((line) => /message\(s\) waiting since \d\d:\d\d/.test(line));
  assert.ok(hourly.length >= 20 && hourly.length <= 24, `${hourly.length} hourly lines`);
  //retries: 5, 15 and then every 60 minutes, one attempt each
  assert.ok(mock.http.requests.length <= 3 + 2 + 23, `${mock.http.requests.length} requests`);
  assert.doesNotMatch(callsText(capture.calls), /SECRET|services|T000/);
});

test('ttlMs: a message that waited longer than that is dropped with one warning that has only a count', async () => {
  const { mock, clock, make } = await setup();
  mock.http.respond(URL, { fail: 503 });
  const delivery = make({ ttlMs: 2 * HOUR });
  await finish(clock, delivery.send(message('SECRET-BODY')));
  await clock.advance(3 * HOUR);
  assert.equal(delivery.waiting(), 0);
  const expired = capture.calls.filter((call) => call.level === 'warn' && /expired/.test(text(call)));
  assert.equal(expired.length, 1);
  assert.match(text(expired[0]), /1 stored request\(s\) expired and were dropped/);
  assert.doesNotMatch(text(expired[0]), /SECRET/);
});

test('setup hint: HttpClient Mode Off is logged once at the start, not as chatter', async () => {
  const { mock, delivery } = await setup();
  mock.setConfig('HttpClient Mode', 'Off');
  await delivery.start();
  const hints = loud(capture.calls).filter((call) => /HttpClient Mode is .{1,2}Off/.test(text(call)));
  assert.equal(hints.length, 1);
  assert.equal(hints[0].level, 'warn');
});

test('HttpClient Mode switched On sends the waiting message within seconds, not after the retry timer', async () => {
  const { mock, clock, delivery } = await setup();
  mock.setConfig('HttpClient Mode', 'Off');
  await delivery.start();
  //Mode Off: the request is refused, the message is queued with a retry in 5 minutes
  mock.http.respond(URL, { fail: 503 });
  assert.equal(await finish(clock, delivery.send(message('WAITING'))), 'queued');
  assert.equal(delivery.waiting(), 1);
  mock.http.respond(URL, { StatusCode: 200, Body: '' });
  await clock.advance(10000);
  assert.equal(delivery.waiting(), 1, 'still waiting while Mode is Off');
  const tries = mock.http.requests.length;
  mock.setConfig('HttpClient Mode', 'On');
  await clock.advance(5000);
  assert.equal(delivery.waiting(), 0);
  assert.equal(mock.http.requests.length, tries + 1);
  assert.equal(mock.http.requests.at(-1).body.includes('WAITING'), true);
  //a new message after that is sent at once as well
  assert.equal(await finish(clock, delivery.send(message('NEXT'))), 'sent');
});

test('HttpClient Mode set to Off again does not send anything', async () => {
  const { mock, clock, delivery } = await setup();
  await delivery.start();
  mock.http.respond(URL, { fail: 503 });
  await finish(clock, delivery.send(message('WAITING')));
  const before = mock.http.requests.length;
  mock.setConfig('HttpClient Mode', 'Off');
  await clock.advance(5000);
  assert.equal(mock.http.requests.length, before);
  assert.equal(delivery.waiting(), 1);
});

const A = 'https://a.example.test/hook';
const B = 'https://b.example.test/hook';
const both = { targets: [{ type: 'webhook', url: A }, { type: 'webhook', url: B }], allowHttp: false };
const sentTo = (mock, url) => mock.http.requests.filter((request) => request.args.Url === url).length;

test('a target that keeps failing does not hold up the others', async () => {
  const { mock, clock, storage, make } = await setup();
  const delivery = make({ config: both });
  mock.http.respond(A, { fail: 503 });
  mock.http.respond(B, { StatusCode: 200, Body: '' });
  assert.equal(await finish(clock, delivery.send(message('one'))), 'queued');
  assert.equal(sentTo(mock, B), 1, 'B gets the first message at once');
  assert.equal(delivery.waiting(), 1, 'only the message for A waits');
  await finish(clock, delivery.send(message('two')));
  assert.equal(sentTo(mock, B), 2, 'B gets the second message although A is in a pause');
  assert.equal((await storage.read('outbox')).length, 2);
  mock.http.respond(A, { StatusCode: 200, Body: '' });
  await clock.advance(HOUR);
  assert.equal(delivery.waiting(), 0);
  assert.equal(sentTo(mock, B), 2, 'B gets nothing twice');
});

test('a person who waits (maxWaitMs) gets a try during the pause of an outage, a report without a person does not', async () => {
  const { mock, clock, delivery } = await setup();
  mock.http.respond(URL, { fail: 503 });
  assert.equal(await finish(clock, delivery.send(message('one'))), 'queued');
  mock.http.respond(URL, { StatusCode: 200, Body: '' });
  const before = mock.http.requests.length;
  assert.equal(await finish(clock, delivery.send(message('report'))), 'queued');
  assert.equal(mock.http.requests.length, before, 'no try before the pause is over');
  assert.equal(await finish(clock, delivery.send(message('help'), undefined, { maxWaitMs: 30000 }), 1000), 'sent');
  assert.equal(delivery.waiting(), 0, 'the messages in front went out as well');
});

test('without a target the messages of an earlier configuration are removed from the storage', async () => {
  const { mock, clock, storage, make, delivery } = await setup();
  mock.http.respond(URL, { fail: 503 });
  assert.equal(await finish(clock, delivery.send(message('NAME OF A PERSON'))), 'queued');
  assert.match(callsText([{ level: 'x', args: [await storage.read('outbox')] }]), /NAME OF A PERSON/);
  const requests = mock.http.requests.length;
  await finish(clock, make({ config: { targets: [], allowHttp: false } }).start());
  await clock.advance(MIN);
  assert.deepEqual(await storage.read('outbox'), []);
  assert.equal(mock.http.requests.length, requests);
});
