import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { boot, restart, cleanupAll, captureConsole, callsText, MACRO, STORAGE_MACRO } from './helpers.js';

const { createStorage } = await import('../../macros/shared/storage.js');
const { createHttp, createOutbox, redactUrl, redactHeaders, redactText, isRetryable } = await import('../../macros/shared/http.js');
const { createLogger } = await import('../../macros/shared/log.js');

let capture;
afterEach(() => {
  capture?.restore();
  cleanupAll();
});

const URL = 'https://api.example.test/hook';
const log = createLogger('Test');

async function setup(options = {}) {
  capture = captureConsole();
  const booted = await boot(options);
  return { ...booted, http: createHttp({ log }) };
}

// Runs the promise to its end while the virtual clock moves on
async function finish(clock, promise, step = 60000) {
  let done = false;
  promise.then(() => { done = true; }, () => { done = true; });
  for (let i = 0; i < 20 && !done; i++) await clock.advance(step);
  return promise;
}

// Answers with the given responses one after another (the last one repeats)
function sequence(mock, match, responses) {
  let i = 0;
  return mock.http.respond(match, () => responses[Math.min(i++, responses.length - 1)]);
}

test('request sends the xAPI command with Url, Header, AllowInsecureHTTPS, Timeout and ResultBody and resolves status and body', async () => {
  const { mock, clock, http } = await setup();
  mock.http.respond(URL, { StatusCode: 201, Body: '{"id":1}' });
  const result = await finish(clock, http.request({ url: URL, headers: { 'Content-Type': 'application/json', 'X-Test': 'a' }, body: '{"a":1}' }));
  assert.deepEqual(result, { ok: true, status: 201, body: '{"id":1}' });
  assert.equal(mock.http.requests.length, 1);
  assert.equal(mock.http.requests[0].method, 'POST');
  assert.deepEqual(mock.http.requests[0].args, {
    Url: URL, Header: ['Content-Type: application/json', 'X-Test: a'], AllowInsecureHTTPS: 'False', Timeout: 20, ResultBody: 'PlainText'
  });
  assert.equal(mock.http.requests[0].body, '{"a":1}');
});

test('every method calls its command, Get and Delete without a body, AllowInsecureHTTPS follows allowInsecure', async () => {
  const { mock, clock, http } = await setup();
  mock.http.respond(URL, { StatusCode: 200, Body: '' });
  for (const method of ['Get', 'Post', 'Put', 'Patch', 'Delete', 'put']) {
    await finish(clock, http.request({ method, url: URL, body: 'b', allowInsecure: true }));
  }
  assert.deepEqual(mock.http.requests.map(r => r.method), ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'PUT']);
  assert.deepEqual(mock.http.requests.map(r => r.body), [undefined, 'b', 'b', 'b', undefined, 'b']);
  assert.ok(mock.http.requests.every(r => r.args.AllowInsecureHTTPS === 'True'));
  const bad = await http.request({ method: 'Trace', url: URL });
  assert.equal(bad.ok, false);
  assert.equal(mock.http.requests.length, 6);
});

test('three concurrent requests run one after another, the mock never sees an overlap', async () => {
  const { mock, clock, http } = await setup();
  mock.http.respond(URL, { StatusCode: 200, Body: 'ok' });
  const results = await finish(clock, Promise.all([1, 2, 3].map(n => http.request({ url: `${URL}?n=${n}`, body: String(n) }))));
  assert.deepEqual(results.map(r => r.ok), [true, true, true]);
  assert.equal(mock.http.requests.length, 3);
  assert.ok(mock.http.requests.every(r => !r.rejected));
  assert.deepEqual(mock.http.requests.map(r => r.body), ['1', '2', '3']);
  assert.equal(capture.calls.some(c => callsText([c]).includes('No available http connections')), false);
});

test('a 503 is retried with the backoff delays, then succeeds', async () => {
  const { mock, clock, http } = await setup();
  sequence(mock, URL, [{ fail: 503 }, { fail: 503 }, { StatusCode: 200, Body: 'finally' }]);
  const result = http.request({ url: URL, body: 'x' });
  await clock.advance(0);
  assert.equal(mock.http.requests.length, 1);
  await clock.advance(1999);
  assert.equal(mock.http.requests.length, 1);
  await clock.advance(1);
  assert.equal(mock.http.requests.length, 2);
  await clock.advance(9999);
  assert.equal(mock.http.requests.length, 2);
  await clock.advance(1);
  assert.equal(mock.http.requests.length, 3);
  assert.deepEqual(await result, { ok: true, status: 200, body: 'finally' });
});

test('429 and network errors are retried, the last failure is returned after the retries', async () => {
  const { mock, clock, http } = await setup();
  sequence(mock, URL, [{ fail: 429 }, new Error('connection refused'), new Error('connection refused')]);
  const result = await finish(clock, http.request({ url: URL }));
  assert.equal(mock.http.requests.length, 3);
  assert.deepEqual(result, { ok: false, status: 0, error: 'connection refused' });
});

test('a 400 is not retried and keeps its status', async () => {
  const { mock, clock, http } = await setup();
  mock.http.respond(URL, { fail: 400, Body: 'bad request' });
  const result = http.request({ url: URL });
  await clock.advance(60000);
  assert.deepEqual(await result, { ok: false, status: 400, error: 'HTTP 400' });
  assert.equal(mock.http.requests.length, 1);
});

test('a timeout is retried', async () => {
  capture = captureConsole();
  const { mock, clock } = await boot();
  const http = createHttp({ log, timeoutMs: 1000, backoffMs: [100] });
  const hold = mock.http.respond(URL, { hold: true });
  const result = http.request({ url: URL });
  await clock.advance(5999);
  assert.equal(mock.http.requests.length, 1);
  assert.equal(mock.http.requests[0].args.Timeout, 1);
  await clock.advance(1);
  // the first request is still held on the device; once it is released the retry gets through
  hold.release();
  mock.http.respond(URL, { StatusCode: 200, Body: 'late' });
  await clock.advance(100);
  assert.equal(mock.http.requests.length, 2);
  assert.deepEqual(await result, { ok: true, status: 200, body: 'late' });
  assert.match(callsText(capture.calls), /timed out after 6000 ms/);
});

test('a request that never succeeds does not reject and does not leave an unhandled rejection', async () => {
  const { mock, clock, http } = await setup();
  mock.http.respond(URL, { fail: 500 });
  const result = await finish(clock, http.request({ url: URL }));
  assert.equal(result.ok, false);
  assert.equal(result.status, 500);
  assert.deepEqual(mock.unhandled, []);
});

test('isRetryable', () => {
  assert.equal(isRetryable({ ok: false, status: 0 }), true);
  assert.equal(isRetryable({ ok: false, status: 429 }), true);
  assert.equal(isRetryable({ ok: false, status: 502 }), true);
  assert.equal(isRetryable({ ok: false, status: 404 }), false);
  assert.equal(isRetryable({ ok: true, status: 200 }), false);
});

test('redactUrl keeps scheme and host only, as scheme://host/…', () => {
  assert.equal(redactUrl('https://hooks.slack.com/services/T000/B000/XXXX'), 'https://hooks.slack.com/…');
  assert.equal(redactUrl('https://h.test/p?a=1&token=abc&Key=def&x=y#f'), 'https://h.test/…');
  assert.equal(redactUrl('https://h.test/?Api_Key=v&code=c'), 'https://h.test/…');
  assert.equal(redactUrl('https://h.test:8443/p/q'), 'https://h.test:8443/…');
  assert.equal(redactUrl('https://user:pw@h.test/p'), 'https://h.test/…');
  assert.equal(redactUrl('https://user:p@ss@h.test'), 'https://h.test/…');
  assert.equal(redactUrl('https://h.test/?name=visible#frag'), 'https://h.test/…');
  assert.doesNotMatch(redactUrl('https://h.test/services/FIRSTSEGMENT/x'), /FIRSTSEGMENT|services/);
  for (const bad of ['', 'not a url', '/path?token=abc', 'https://', undefined]) {
    assert.equal(redactUrl(bad), '***', String(bad));
  }
  assert.doesNotMatch(redactUrl('https://u:SECRETPW@h.test/p?Api_Key=SECRETKEY&code=SECRETCODE'), /SECRET/);
});

test('redactText masks every URL, scheme tokens and secret headers', () => {
  const text = redactText('cannot reach https://a:PW1@one.test/x/y?code=C1 and http://b:PW2@two.test/z?x-api-key=K2, via Bearer TOK1 '
    + 'Basic QUJD Token T3 Digest D4 Authorization: Bearer TOK5 X-Api-Key=KEY6 x-hook-signature: SIG7 x_other: visible');
  assert.doesNotMatch(text, /PW1|PW2|C1|K2|TOK1|QUJD|T3|D4|TOK5|KEY6|SIG7/);
  assert.match(text, /https:\/\/one\.test\/…/);
  assert.match(text, /http:\/\/two\.test\/…,/);
  assert.match(text, /x_other: visible/);
});

test('redactHeaders shows the values of Content-Type and Accept only', () => {
  assert.deepEqual(redactHeaders({
    'Authorization': 'Bearer abc', 'X-Api-Key': 'k', 'X-Custom': 'secret-in-disguise', 'content-type': 'application/json', 'Accept': 'text/plain'
  }), { 'Authorization': '***', 'X-Api-Key': '***', 'X-Custom': '***', 'content-type': 'application/json', 'Accept': 'text/plain' });
  assert.deepEqual(redactHeaders(undefined), {});
});

test('no secret reaches the logs, neither of successes nor of failures', async () => {
  const { mock, clock, http } = await setup();
  const headers = { 'Authorization': 'Bearer TOPSECRET1', 'X-Api-Key': 'TOPSECRET2' };
  mock.http.respond('fail.example.test', (req) => new Error(`cannot reach ${req.url} with Bearer TOPSECRET1`));
  mock.http.respond('ok.example.test', { StatusCode: 200, Body: 'TOPSECRET1' });
  mock.http.respond('slack.example.test', (req) => new Error(`cannot reach ${req.url} and https://u:TOPSECRET9@other.test/p?code=TOPSECRET10`));
  const failed = await finish(clock, http.request({ url: 'https://fail.example.test/x?token=TOPSECRET3&sig=TOPSECRET4&Api_Key=TOPSECRET7&code=TOPSECRET8', headers, body: 'TOPSECRET5' }));
  await finish(clock, http.request({ url: 'https://ok.example.test/x?access_token=TOPSECRET6', headers }));
  const slack = await finish(clock, http.request({ url: 'https://slack.example.test/services/TOPSECRET11/B/C', headers }));
  assert.doesNotMatch(slack.error, /TOPSECRET/);
  const text = callsText(capture.calls);
  assert.doesNotMatch(text, /TOPSECRET/);
  assert.match(text, /\*\*\*/);
  assert.doesNotMatch(failed.error, /TOPSECRET/);
  assert.ok(capture.calls.length > 0);
});

test('checkSetup reports HttpClient Mode Off and http without AllowHTTP, and suggests https', async () => {
  const { mock, http } = await setup({ config: { 'HttpClient Mode': 'Off', 'HttpClient AllowHTTP': 'False', 'HttpClient AllowInsecureHTTPS': 'False' } });
  const result = await http.checkSetup('http://10.0.0.5/hook');
  assert.equal(result.ok, false);
  assert.equal(result.problems.length, 2);
  assert.match(result.problems[0], /HttpClient Mode is "Off".*xConfiguration HttpClient Mode: On/);
  assert.match(result.problems[1], /AllowHTTP.*use an https URL/);
  assert.doesNotMatch(result.problems.join('\n'), /AllowHTTP: True/);
  const warnings = capture.calls.filter(c => c.level === 'warn');
  assert.equal(warnings.length, 2);
  assert.deepEqual(mock.unhandled, []);
});

test('checkSetup is ok for https with Mode On, and checks AllowInsecureHTTPS only when requests use it', async () => {
  const { http } = await setup({ config: { 'HttpClient Mode': 'On', 'HttpClient AllowHTTP': 'False', 'HttpClient AllowInsecureHTTPS': 'False' } });
  assert.deepEqual(await http.checkSetup('https://h.test/'), { ok: true, problems: [] });
  const insecure = await http.checkSetup('https://h.test/', { allowInsecure: true });
  assert.equal(insecure.ok, false);
  assert.match(insecure.problems[0], /AllowInsecureHTTPS/);
  assert.doesNotMatch(insecure.problems[0], /AllowInsecureHTTPS: True/);
});

test('checkSetup does not report what it cannot read', async () => {
  const { mock, http } = await setup({ config: { 'HttpClient Mode': 'On' } });
  mock.failConfigGet('HttpClient AllowHTTP');
  const result = await http.checkSetup('http://h.test/');
  assert.deepEqual(result, { ok: true, problems: [] });
  assert.match(callsText(capture.calls.filter(c => c.level === 'warn')), /AllowHTTP.{1,3} failed/);
});

test('request refuses http unless allowHttp is true, which logs a warning', async () => {
  const { mock, clock, http } = await setup();
  mock.http.respond('10.0.0.5', { StatusCode: 200, Body: 'ok' });
  assert.deepEqual(await http.request({ url: 'http://10.0.0.5/hook' }), { ok: false, status: 0, error: 'https required' });
  assert.deepEqual(await http.request({ url: 'ftp://10.0.0.5/hook' }), { ok: false, status: 0, error: 'https required' });
  assert.equal(mock.http.requests.length, 0);
  const result = await finish(clock, http.request({ url: 'http://10.0.0.5/hook', allowHttp: true }));
  assert.equal(result.ok, true);
  assert.equal(mock.http.requests.length, 1);
  assert.match(callsText(capture.calls.filter(c => c.level === 'warn')), /without https/);
});

test('the Timeout parameter is the timeout in seconds, clamped to 1..30, and our deadline is 5 s later', async () => {
  capture = captureConsole();
  const { mock, clock } = await boot();
  mock.http.respond(URL, { StatusCode: 200, Body: '' });
  for (const timeoutMs of [100, 1500, 20000, 90000]) {
    await finish(clock, createHttp({ log, timeoutMs }).request({ url: URL }));
  }
  assert.deepEqual(mock.http.requests.map(r => r.args.Timeout), [1, 2, 20, 30]);
});

test('more than maxPending waiting requests are refused at once with queue full', async () => {
  capture = captureConsole();
  const { mock, clock } = await boot();
  const http = createHttp({ log, maxPending: 2, retries: 0 });
  mock.http.respond(URL, { StatusCode: 200, Body: '' });
  const results = [1, 2, 3, 4].map(n => http.request({ url: `${URL}?n=${n}` }));
  assert.deepEqual(await results[2], { ok: false, status: 0, error: 'queue full' });
  assert.deepEqual(await results[3], { ok: false, status: 0, error: 'queue full' });
  assert.match(callsText(capture.calls.filter(c => c.level === 'warn')), /queue full/);
  const done = await finish(clock, Promise.all(results.slice(0, 2)));
  assert.deepEqual(done.map(r => r.ok), [true, true]);
  // room again once they are done
  assert.equal((await finish(clock, http.request({ url: URL }))).ok, true);
});

// --- Outbox -----------------------------------------------------------------------------------------------------
const REQUEST = (n = 1) => ({ method: 'Post', url: `${URL}?n=${n}`, headers: { 'Content-Type': 'application/json' }, body: `{"n":${n}}` });

async function outboxOf(options = {}) {
  const storage = createStorage({ storageMacro: STORAGE_MACRO, template: 'var memory = {}', localScript: MACRO });
  await storage.memoryInit();
  const http = createHttp({ log, retries: 0 });
  return { http, storage, outbox: createOutbox({ http, storage, log, retryMs: 1000, ...options }) };
}

const stored = (mock) => mock.getStore(STORAGE_MACRO)?.[MACRO]?.outbox;

test('the outbox persists across a restart and delivers after the endpoint recovers', async () => {
  capture = captureConsole();
  const first = await boot();
  const { outbox } = await outboxOf();
  first.mock.http.respond(URL, { fail: 503 });
  assert.equal(await outbox.enqueue(REQUEST(1)), true);
  await outbox.enqueue(REQUEST(2));
  await first.clock.advance(0);
  assert.equal(outbox.size(), 2);
  assert.deepEqual(stored(first.mock).map(r => r.body), ['{"n":1}', '{"n":2}']);

  const second = await restart(first);
  const again = await outboxOf();
  assert.equal(again.outbox.size(), 0);
  second.mock.http.respond(URL, { StatusCode: 200, Body: 'ok' });
  await again.outbox.flush();
  assert.deepEqual(second.mock.http.requests.map(r => r.body), ['{"n":1}', '{"n":2}']);
  assert.equal(again.outbox.size(), 0);
  assert.deepEqual(stored(second.mock), []);
});

test('the outbox retries after retryMs and keeps the order', async () => {
  capture = captureConsole();
  const { mock, clock } = await boot();
  const { outbox } = await outboxOf();
  mock.http.respond(URL, { fail: 503 });
  await outbox.enqueue(REQUEST(1));
  await outbox.enqueue(REQUEST(2));
  await clock.advance(0);
  // only the first request is tried while it fails, the second one waits behind it
  assert.ok(mock.http.requests.every(r => r.body === '{"n":1}'));
  const failedTries = mock.http.requests.length;
  mock.http.respond(URL, { StatusCode: 200, Body: '' });
  await clock.advance(999);
  assert.equal(mock.http.requests.length, failedTries);
  await clock.advance(1);
  assert.deepEqual(mock.http.requests.slice(failedTries).map(r => r.body), ['{"n":1}', '{"n":2}']);
  assert.equal(outbox.size(), 0);
  assert.deepEqual(stored(mock), []);
});

test('retryNow sends at once what waits for the retry timer, and starts the backoff over', async () => {
  capture = captureConsole();
  const { mock, clock } = await boot();
  const { outbox } = await outboxOf({ retryMs: (cycles) => cycles * 100000 });
  mock.http.respond(URL, { fail: 503 });
  await outbox.enqueue(REQUEST(1));
  await clock.advance(0);
  assert.equal(outbox.size(), 1);
  assert.ok(outbox.nextRetryAt());
  mock.http.respond(URL, { StatusCode: 200, Body: '' });
  await outbox.retryNow();
  assert.equal(outbox.size(), 0);
  assert.equal(outbox.nextRetryAt(), undefined);
  assert.equal(clock.pending(), 0, 'the old retry timer is gone');
  //a failure after that starts again with the first delay
  mock.http.respond(URL, { fail: 503 });
  await outbox.enqueue(REQUEST(2));
  await clock.advance(0);
  assert.equal(outbox.nextRetryAt() - Date.now(), 100000);
});

test('retryNow while a try is under way: the retry that this try plans is replaced, the item is sent again at once', async () => {
  capture = captureConsole();
  const { clock } = await boot();
  const storage = createStorage({ storageMacro: STORAGE_MACRO, template: 'var memory = {}', localScript: MACRO });
  await storage.memoryInit();
  const sent = [];
  const answers = [];
  const http = { request: (request) => { sent.push(request.body); return new Promise((resolve) => answers.push(resolve)); } };
  const outbox = createOutbox({ http, storage, log, retryMs: 300000 });
  await outbox.enqueue(REQUEST(1));
  await clock.advance(0);
  assert.equal(sent.length, 1, 'the first try is under way');
  const retried = outbox.retryNow();
  answers[0]({ ok: false, status: 503, error: 'HTTP 503' });
  await clock.advance(0);
  assert.equal(sent.length, 2, 'sent again at once, not after the 5-minute retry timer');
  answers[1]({ ok: true, status: 200 });
  await retried;
  assert.equal(outbox.size(), 0);
  assert.equal(outbox.nextRetryAt(), undefined);
  assert.equal(clock.pending(), 0, 'no retry timer is left');
});

test('the outbox drops a request that fails with a 4xx and goes on', async () => {
  capture = captureConsole();
  const { mock, clock } = await boot();
  const { outbox } = await outboxOf();
  mock.http.respond('n=1', { fail: 400 });
  mock.http.respond('n=2', { StatusCode: 200, Body: '' });
  await outbox.enqueue(REQUEST(1));
  await outbox.enqueue(REQUEST(2));
  await clock.advance(0);
  assert.deepEqual(mock.http.requests.map(r => r.body), ['{"n":1}', '{"n":2}']);
  assert.equal(outbox.size(), 0);
  assert.deepEqual(stored(mock), []);
  assert.match(callsText(capture.calls.filter(c => c.level === 'error')), /dropped: status 400/);
  assert.equal(clock.pending(), 0);
});

test('the outbox keeps at most max requests and drops the oldest with a warning', async () => {
  capture = captureConsole();
  const { mock, clock } = await boot();
  const { outbox } = await outboxOf({ max: 2 });
  mock.http.respond(URL, { fail: 503 });
  for (const n of [1, 2, 3]) await outbox.enqueue(REQUEST(n));
  await clock.advance(0);
  assert.equal(outbox.size(), 2);
  assert.deepEqual(stored(mock).map(r => r.body), ['{"n":2}', '{"n":3}']);
  assert.match(callsText(capture.calls.filter(c => c.level === 'warn')), /outbox is full \(2\)/);
});

test('a storage that fails is logged and the request is still tried once in memory', async () => {
  capture = captureConsole();
  const { mock, clock } = await boot();
  const storage = {
    read: async () => { throw new Error('storage unreadable'); },
    write: async () => { throw new Error('storage unwritable'); }
  };
  const outbox = createOutbox({ http: createHttp({ log, retries: 0 }), storage, log });
  mock.http.respond(URL, { StatusCode: 200, Body: '' });
  assert.equal(await outbox.enqueue(REQUEST(1)), true);
  await clock.advance(0);
  assert.equal(mock.http.requests.length, 1);
  assert.equal(outbox.size(), 0);
  assert.match(callsText(capture.calls.filter(c => c.level === 'warn')), /storage unreadable/);
  assert.deepEqual(mock.unhandled, []);
});

test('an item sent while the stored list could not be read is not sent again when the list is read later', async () => {
  capture = captureConsole();
  const { mock, clock } = await boot();
  //the storage already holds both items (a write that timed out earlier landed), but its first reads fail (the one of the enqueue and the one of the flush)
  const list = [{ ...REQUEST(1), id: 'a', at: clock.now }, { ...REQUEST(2), id: 'b', at: clock.now }];
  let reads = 0;
  const writes = [];
  const storage = {
    read: async () => {
      if (reads++ < 2) throw new Error('storage unreadable');
      return list.map((item) => ({ ...item }));
    },
    write: async (_key, value) => { writes.push(value.map((item) => item.id)); }
  };
  const outbox = createOutbox({ http: createHttp({ log, retries: 0 }), storage, log });
  mock.http.respond(URL, { StatusCode: 200, Body: '' });
  assert.equal(await outbox.enqueue({ ...REQUEST(1), id: 'a' }), true);
  await clock.advance(0);
  assert.equal(mock.http.requests.length, 1);
  //a later flush reads the list: 'a' was delivered already
  await outbox.flush();
  await clock.advance(0);
  assert.deepEqual(mock.http.requests.map((request) => request.body), ['{"n":1}', '{"n":2}']);
  assert.deepEqual(writes.at(-1), [], 'the delivered items are gone from the storage');
});

test('a storage write that fails is logged, the request is delivered and not lost', async () => {
  capture = captureConsole();
  const { mock, clock } = await boot();
  const storage = {
    read: async () => { throw Object.assign(new Error('not found'), { code: 'NOT_FOUND' }); },
    write: async () => { throw new Error('storage unwritable'); }
  };
  const outbox = createOutbox({ http: createHttp({ log, retries: 0 }), storage, log });
  mock.http.respond(URL, { StatusCode: 200, Body: '' });
  await outbox.enqueue(REQUEST(1));
  await clock.advance(0);
  assert.equal(mock.http.requests.length, 1);
  assert.match(callsText(capture.calls.filter(c => c.level === 'warn')), /storage unwritable/);
});

test('enqueue resolves while a slow failing flush runs, without waiting for it', async () => {
  capture = captureConsole();
  const { mock, clock } = await boot();
  const storage = createStorage({ storageMacro: STORAGE_MACRO, template: 'var memory = {}', localScript: MACRO });
  await storage.memoryInit();
  // every request fails after 30 s
  const http = { request: () => new Promise(resolve => setTimeout(() => resolve({ ok: false, status: 503, error: 'down' }), 30000)) };
  const outbox = createOutbox({ http, storage, log, retryMs: 300000 });
  assert.equal(await outbox.enqueue(REQUEST(1)), true);
  const started = clock.now;
  let second;
  outbox.enqueue(REQUEST(2)).then((value) => { second = value; });
  await clock.advance(0);
  assert.equal(second, true);
  assert.equal(clock.now, started);
  assert.deepEqual(stored(mock).map(r => r.body), ['{"n":1}', '{"n":2}']);
});

test('ten enqueues during an outage cause one retry cycle, not ten', async () => {
  capture = captureConsole();
  const { mock, clock } = await boot();
  const { outbox } = await outboxOf();
  mock.http.respond(URL, { fail: 503 });
  assert.equal(await outbox.enqueue(REQUEST(0)), true);
  await clock.advance(0);
  assert.equal(mock.http.requests.length, 1);
  for (let n = 1; n <= 10; n++) assert.equal(await outbox.enqueue(REQUEST(n)), true);
  await clock.advance(0);
  assert.equal(mock.http.requests.length, 1);
  assert.equal(outbox.size(), 11);
  await clock.advance(1000);
  assert.equal(mock.http.requests.length, 2);
  assert.equal(clock.pending(), 1);
});

test('items added while a flush runs are picked up by it', async () => {
  capture = captureConsole();
  const { mock, clock } = await boot();
  const { outbox } = await outboxOf();
  const hold = mock.http.respond(URL, { hold: true });
  await outbox.enqueue(REQUEST(1));
  await clock.advance(0);
  await outbox.enqueue(REQUEST(2));
  hold.release();
  mock.http.respond(URL, { StatusCode: 200, Body: '' });
  await clock.advance(0);
  await outbox.flush();
  assert.equal(outbox.size(), 0);
  assert.ok(mock.http.requests.some(r => r.body === '{"n":2}'));
});

test('the outbox drops the oldest items until the JSON fits maxBytes', async () => {
  capture = captureConsole();
  const { mock, clock } = await boot();
  const { outbox } = await outboxOf({ maxBytes: 300 });
  mock.http.respond(URL, { fail: 503 });
  const big = (n) => ({ ...REQUEST(n), body: 'x'.repeat(100) + n });
  for (const n of [1, 2, 3, 4]) assert.equal(await outbox.enqueue(big(n)), true);
  await clock.advance(0);
  assert.ok(JSON.stringify(stored(mock)).length <= 300);
  assert.ok(outbox.size() < 4);
  assert.ok(stored(mock)[stored(mock).length - 1].body.endsWith('4'));
  assert.match(callsText(capture.calls.filter(c => c.level === 'warn')), /exceeds 300 characters/);
  // an item that is too big alone cannot be queued
  assert.equal(await outbox.enqueue({ ...REQUEST(5), body: 'y'.repeat(400) }), false);
});

test('enqueue resolves false when the item cannot be queued at all', async () => {
  capture = captureConsole();
  await boot();
  const { outbox } = await outboxOf();
  const circular = {};
  circular.self = circular;
  assert.equal(await outbox.enqueue({ method: 'Post', url: URL, body: circular }), false);
  assert.equal(outbox.size(), 0);
  assert.equal(await outbox.enqueue(REQUEST(1)), true);
});

// --- Per-request retries, growing retry pause, expiry and ids of the outbox ----------------------------------------
test('request({ retries }) overrides the retries of createHttp for that request only', async () => {
  const { mock, clock, http } = await setup();
  mock.http.respond(URL, { fail: 503 });
  await finish(clock, http.request({ url: URL, body: 'a', retries: 0 }));
  assert.equal(mock.http.requests.length, 1, 'a single attempt');
  await finish(clock, http.request({ url: URL, body: 'b' }));
  assert.equal(mock.http.requests.length, 4, 'the default: one attempt and two retries');
});

test('retryMs can be a function of the failed cycles, and the count starts again after a success', async () => {
  capture = captureConsole();
  const { mock, clock } = await boot();
  const { outbox } = await outboxOf({ retryMs: (cycles) => cycles * 1000 });
  const rule = mock.http.respond(URL, { fail: 503 });
  await outbox.enqueue(REQUEST(1));
  await clock.advance(0);
  assert.equal(mock.http.requests.length, 1);
  assert.ok(outbox.nextRetryAt() > Date.now(), 'a retry is planned');
  await clock.advance(1100);
  assert.equal(mock.http.requests.length, 2, 'after 1 s');
  await clock.advance(1800);
  assert.equal(mock.http.requests.length, 2, 'the second pause is 2 s');
  await clock.advance(300);
  assert.equal(mock.http.requests.length, 3);
  rule.response = { StatusCode: 200, Body: 'ok' };
  await clock.advance(4000);
  assert.equal(outbox.size(), 0);
  assert.equal(outbox.nextRetryAt(), undefined);
  rule.response = { fail: 503 };
  await outbox.enqueue(REQUEST(2));
  await clock.advance(1100);
  assert.equal(mock.http.requests.length, 6, 'after the success the first pause is 1 s again');
});

test('ttlMs drops expired items with one warning that has only a count, and reports them', async () => {
  capture = captureConsole();
  const { mock, clock } = await boot();
  const results = [];
  const { outbox } = await outboxOf({ ttlMs: 3000, retryMs: 5000, onResult: (result) => results.push(result.outcome) });
  mock.http.respond(URL, { fail: 503 });
  await outbox.enqueue({ ...REQUEST(1), body: 'SECRET-CONTENT' });
  await clock.advance(0);
  assert.equal(outbox.size(), 1);
  await clock.advance(5100);
  assert.equal(outbox.size(), 0);
  assert.equal(mock.http.requests.length, 1, 'not tried again');
  assert.deepEqual(results, ['expired']);
  const warnings = capture.calls.filter((call) => call.level === 'warn' && JSON.stringify(call.args).includes('expired'));
  assert.equal(warnings.length, 1);
  assert.doesNotMatch(JSON.stringify(warnings), /SECRET-CONTENT/);
  assert.deepEqual(stored(mock), []);
});

test('without ttlMs nothing expires', async () => {
  capture = captureConsole();
  const { mock, clock } = await boot();
  const { outbox } = await outboxOf({ retryMs: 60000 });
  mock.http.respond(URL, { fail: 503 });
  await outbox.enqueue(REQUEST(1));
  await clock.advance(30 * 24 * 3600000);
  assert.equal(outbox.size(), 1);
});

test('every item has an id and a time, has() finds it and onResult says how it left', async () => {
  capture = captureConsole();
  const { mock, clock } = await boot();
  const results = [];
  const { outbox } = await outboxOf({ onResult: ({ item, outcome }) => results.push([item.id, outcome]) });
  const rule = mock.http.respond(URL, { fail: 503 });
  await outbox.enqueue({ ...REQUEST(1), id: 'mine' });
  await outbox.enqueue(REQUEST(2));
  await clock.advance(0);
  const items = stored(mock);
  assert.equal(items[0].id, 'mine');
  assert.equal(typeof items[1].id, 'string');
  assert.notEqual(items[1].id, 'mine');
  assert.ok(Number.isFinite(items[0].at));
  assert.equal(outbox.has('mine'), true);
  rule.response = { StatusCode: 200, Body: 'ok' };
  await clock.advance(2000);
  assert.equal(outbox.has('mine'), false);
  assert.deepEqual(results.map((entry) => entry[1]), ['sent', 'sent']);
  rule.response = { fail: 404 };
  await outbox.enqueue({ ...REQUEST(3), id: 'refused' });
  await clock.advance(100);
  assert.deepEqual(results.at(-1), ['refused', 'refused']);
});

test('a redirect is not a delivery', async () => {
  const { mock, clock } = await boot();
  const http = createHttp({ log: createLogger('Test') });
  capture = captureConsole();
  mock.http.respond('', { StatusCode: 302, Body: '' });
  const pending = http.request({ url: 'https://moved.example.test/hook', body: '{}' });
  await clock.advance(60000);
  const result = await pending;
  assert.equal(result.ok, false);
  assert.equal(result.status, 302);
  assert.equal(mock.http.requests.length, 1, 'a redirect is not tried again');
});

test('a clock that is set back during a pause does not hold the outbox', async () => {
  for (const days of [2, 40]) {
    capture = captureConsole();
    const { mock, clock } = await boot();
    const { outbox } = await outboxOf({ retryMs: 300000 });
    mock.http.respond(URL, { fail: 503 });
    await outbox.enqueue(REQUEST(1));
    await clock.advance(0);
    mock.http.respond(URL, { StatusCode: 200, Body: '' });
    await clock.set(new Date(Date.now() - days * 86400000).toISOString());
    await clock.advance(300000);
    assert.equal(outbox.size(), 0, `${days} days back`);
    capture.restore();
    cleanupAll();
  }
});

test('a clock that is set back: the next request is sent at once and the pause that follows is a normal one', async () => {
  capture = captureConsole();
  const { mock, clock } = await boot();
  const { outbox } = await outboxOf({ retryMs: 300000 });
  mock.http.respond(URL, { fail: 503 });
  await outbox.enqueue(REQUEST(1));
  await clock.advance(0);
  const tries = mock.http.requests.length;
  await clock.set(new Date(Date.now() - 86400000).toISOString());
  await outbox.enqueue(REQUEST(2));
  await clock.advance(0);
  assert.equal(mock.http.requests.length, tries + 1);
  assert.equal(outbox.nextRetryAt() - Date.now(), 300000);
});
