import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { boot, restart, cleanupAll, captureConsole, callsText, MACRO, STORAGE_MACRO } from './helpers.js';

const { createNotifier, collectDeviceInfo } = await import('../../macros/shared/notify.js');
const { createHttp, createOutbox } = await import('../../macros/shared/http.js');
const { createStorage } = await import('../../macros/shared/storage.js');
const { createLogger } = await import('../../macros/shared/log.js');

let capture;
afterEach(() => {
  capture?.restore();
  cleanupAll();
});

const log = createLogger('Test');
const DEVICE = { name: 'Room 55', productId: 'Cisco Room 55', softwareVersion: '11.28.1.2', ip: '10.1.2.3' };
const MESSAGE = { title: 'Privacy on', text: 'The camera is covered', severity: 'warning', fields: { Room: '55', Count: 2 } };

// A http that records the requests
function fakeHttp(answer = { ok: true, status: 200 }) {
  const requests = [];
  return { requests, request: async (request) => { requests.push(request); return typeof answer === 'function' ? answer(request) : answer; } };
}

async function notifierOf(targets, extra = {}) {
  capture = captureConsole();
  const http = extra.http ?? fakeHttp();
  return { http, notifier: createNotifier({ http, targets, deviceInfo: async () => DEVICE, log, ...extra }) };
}

test('a webhook gets the JSON with title, text, severity, fields and device', async () => {
  const { http, notifier } = await notifierOf([{ type: 'webhook', url: 'https://hooks.example.test/a', headers: { 'X-Token': 'abc' } }]);
  assert.deepEqual(await notifier.send(MESSAGE), { sent: 1, failed: 0 });
  assert.equal(http.requests.length, 1);
  const [request] = http.requests;
  assert.equal(request.method, 'Post');
  assert.equal(request.url, 'https://hooks.example.test/a');
  assert.deepEqual(request.headers, { 'X-Token': 'abc', 'Content-Type': 'application/json' });
  assert.deepEqual(JSON.parse(request.body), {
    title: 'Privacy on', text: 'The camera is covered', severity: 'warning', fields: { Room: '55', Count: 2 }, device: DEVICE
  });
});

test('a user Content-Type header in any case is dropped with one warning', async () => {
  const { http, notifier } = await notifierOf([{ type: 'webhook', url: 'https://hooks.example.test/a', headers: { 'content-type': 'text/plain', 'X-Token': 'abc' } }]);
  await notifier.send(MESSAGE);
  await notifier.send(MESSAGE);
  assert.equal(http.requests.length, 2);
  for (const request of http.requests) assert.deepEqual(request.headers, { 'X-Token': 'abc', 'Content-Type': 'application/json' });
  const warnings = capture.calls.filter((call) => call.level === 'warn');
  assert.equal(warnings.length, 1);
  assert.match(JSON.stringify(warnings[0].args), /Content-Type header, it is dropped/);
});

test('severity defaults to info and fields to an empty object', async () => {
  const { http, notifier } = await notifierOf([{ type: 'webhook', url: 'https://hooks.example.test/a' }]);
  await notifier.send({ title: 't', text: 'x' });
  assert.deepEqual(JSON.parse(http.requests[0].body), { title: 't', text: 'x', severity: 'info', fields: {}, device: DEVICE });
});

test('Webex gets the Bearer token, the room and a markdown body', async () => {
  const { http, notifier } = await notifierOf([
    { type: 'webex', token: 'WEBEX-TOKEN', roomId: 'room-1' },
    { type: 'webex', token: 'WEBEX-TOKEN', toPersonEmail: 'someone@example.test' }
  ]);
  assert.deepEqual(await notifier.send(MESSAGE), { sent: 2, failed: 0 });
  for (const request of http.requests) {
    assert.equal(request.url, 'https://webexapis.com/v1/messages');
    assert.equal(request.headers.Authorization, 'Bearer WEBEX-TOKEN');
    assert.equal(request.headers['Content-Type'], 'application/json');
  }
  const [room, person] = http.requests.map(r => JSON.parse(r.body));
  assert.equal(room.roomId, 'room-1');
  assert.equal(room.toPersonEmail, undefined);
  assert.equal(person.toPersonEmail, 'someone@example.test');
  assert.equal(person.roomId, undefined);
  assert.equal(room.markdown, [
    '**Privacy on**', '', 'The camera is covered', '', '- Room: 55', '- Count: 2', '', '_warning - Room 55, Cisco Room 55, 11.28.1.2, 10.1.2.3_'
  ].join('\n'));
});

test('Teams gets an adaptive card message', async () => {
  const { http, notifier } = await notifierOf([{ type: 'teams', url: 'https://prod.workflows.example.test/x?sig=abc' }]);
  assert.deepEqual(await notifier.send(MESSAGE), { sent: 1, failed: 0 });
  const [request] = http.requests;
  assert.equal(request.url, 'https://prod.workflows.example.test/x?sig=abc');
  assert.equal(request.headers['Content-Type'], 'application/json');
  assert.deepEqual(JSON.parse(request.body), {
    type: 'message',
    attachments: [{
      contentType: 'application/vnd.microsoft.card.adaptive',
      content: {
        type: 'AdaptiveCard',
        version: '1.4',
        $schema: 'http://adaptivecards.io/schemas/adaptive-card.json',
        body: [
          { type: 'TextBlock', text: 'Privacy on', weight: 'Bolder', size: 'Large', wrap: true },
          { type: 'TextBlock', text: 'The camera is covered', wrap: true },
          { type: 'FactSet', facts: [{ title: 'Room', value: '55' }, { title: 'Count', value: '2' }] },
          { type: 'TextBlock', text: 'Room 55, Cisco Room 55, 11.28.1.2, 10.1.2.3', isSubtle: true, size: 'Small', wrap: true }
        ]
      }
    }]
  });
});

test('with an outbox only a reference to the target and the body are queued, http is not called', async () => {
  const queued = [];
  const outbox = { enqueue: async (request) => { queued.push(request); return true; } };
  const { http, notifier } = await notifierOf([
    { type: 'webhook', url: 'https://hooks.example.test/a?sig=SECRET-SIG' }, { type: 'webex', token: 'WEBEX-SECRET', roomId: 'room-1' }
  ], { outbox });
  assert.deepEqual(await notifier.send(MESSAGE), { sent: 2, failed: 0 });
  assert.deepEqual(http.requests, []);
  for (const item of queued) {
    assert.deepEqual(Object.keys(item).sort(), ['body', 'check']);
  }
  assert.doesNotMatch(JSON.stringify(queued), /SECRET/);
});

// The storage logs every value it writes, so a queued request must not carry the URL or the credentials
test('a queued Webex message keeps the token out of the storage and the logs and gets it back when it is sent', async () => {
  capture = captureConsole();
  const targets = [{ type: 'webex', token: 'WEBEX-SECRET', roomId: 'room-1' }];
  const first = await boot();
  const storage = createStorage({ storageMacro: STORAGE_MACRO, template: 'var memory = {}', localScript: MACRO });
  await storage.memoryInit();
  const http = createHttp({ log, retries: 0 });
  const outbox = createOutbox({ http, storage, log, retryMs: 1000 });
  const notifier = createNotifier({ http, outbox, targets, deviceInfo: async () => DEVICE, log });
  first.mock.http.respond('webexapis.com', { fail: 503 });
  assert.deepEqual(await notifier.send(MESSAGE), { sent: 1, failed: 0 });
  await first.clock.advance(0);
  assert.equal(outbox.size(), 1);
  assert.match(first.mock.http.requests[0].args.Header.join('\n'), /Authorization: Bearer WEBEX-SECRET/);
  assert.doesNotMatch(first.mock.macros.get(STORAGE_MACRO), /WEBEX-SECRET/);
  assert.doesNotMatch(callsText(capture.calls), /WEBEX-SECRET/);

  // After a restart the same configuration delivers the stored message with the token
  const second = await restart(first);
  const storage2 = createStorage({ storageMacro: STORAGE_MACRO, template: 'var memory = {}', localScript: MACRO });
  const http2 = createHttp({ log, retries: 0 });
  const outbox2 = createOutbox({ http: http2, storage: storage2, log, retryMs: 1000 });
  createNotifier({ http: http2, outbox: outbox2, targets, deviceInfo: async () => DEVICE, log });
  second.mock.http.respond('webexapis.com', { StatusCode: 200, Body: '{}' });
  await outbox2.flush();
  assert.equal(second.mock.http.requests.length, 1);
  assert.match(second.mock.http.requests[0].args.Header.join('\n'), /Authorization: Bearer WEBEX-SECRET/);
  assert.equal(JSON.parse(second.mock.http.requests[0].body).roomId, 'room-1');
  assert.equal(outbox2.size(), 0);
});

test('a queued message whose target was changed in the configuration is dropped, not sent elsewhere', async () => {
  capture = captureConsole();
  const first = await boot();
  const storage = createStorage({ storageMacro: STORAGE_MACRO, template: 'var memory = {}', localScript: MACRO });
  await storage.memoryInit();
  const http = createHttp({ log, retries: 0 });
  const outbox = createOutbox({ http, storage, log, retryMs: 1000 });
  const notifier = createNotifier({ http, outbox, targets: [{ type: 'webhook', url: 'https://old.example.test/' }], log });
  first.mock.http.respond('old.example.test', { fail: 503 });
  await notifier.send(MESSAGE);
  await first.clock.advance(0);
  assert.equal(outbox.size(), 1);

  const second = await restart(first);
  const storage2 = createStorage({ storageMacro: STORAGE_MACRO, template: 'var memory = {}', localScript: MACRO });
  const http2 = createHttp({ log, retries: 0 });
  const outbox2 = createOutbox({ http: http2, storage: storage2, log, retryMs: 1000 });
  createNotifier({ http: http2, outbox: outbox2, targets: [{ type: 'webhook', url: 'https://new.example.test/' }], log });
  second.mock.http.respond('new.example.test', { StatusCode: 200, Body: 'ok' });
  await outbox2.flush();
  assert.equal(second.mock.http.requests.length, 0);
  assert.equal(outbox2.size(), 0);
  assert.match(callsText(capture.calls), /no longer valid and is dropped/);
});

test('an outbox that refuses or throws counts as failed and send does not reject', async () => {
  let n = 0;
  const outbox = { enqueue: async () => { if (++n === 1) throw new Error('outbox broke'); return false; } };
  const { notifier } = await notifierOf([
    { type: 'webhook', url: 'https://hooks.example.test/a' }, { type: 'webhook', url: 'https://hooks.example.test/b' }
  ], { outbox });
  assert.deepEqual(await notifier.send(MESSAGE), { sent: 0, failed: 2 });
  assert.match(callsText(capture.calls), /outbox broke/);
});

test('without an outbox the results of the requests are counted', async () => {
  const { notifier } = await notifierOf([
    { type: 'webhook', url: 'https://good.example.test/' }, { type: 'webhook', url: 'https://bad.example.test/' }
  ], { http: fakeHttp(request => ({ ok: request.url.includes('good'), status: 500 })) });
  assert.deepEqual(await notifier.send(MESSAGE), { sent: 1, failed: 1 });
});

test('the notifier works with the real http on the device mock', async () => {
  capture = captureConsole();
  const { mock, clock } = await boot();
  mock.http.respond('good.example.test', { StatusCode: 200, Body: '' });
  mock.http.respond('bad.example.test', { fail: 400 });
  const notifier = createNotifier({
    http: createHttp({ log, retries: 0 }),
    targets: [{ type: 'webhook', url: 'https://good.example.test/' }, { type: 'webhook', url: 'https://bad.example.test/' }],
    deviceInfo: collectDeviceInfo,
    log
  });
  const result = notifier.send(MESSAGE);
  await clock.advance(0);
  assert.deepEqual(await result, { sent: 1, failed: 1 });
  assert.equal(JSON.parse(mock.http.requests[0].body).device.productId, 'Cisco Webex Room 55');
});

test('an unknown target type is logged once and skipped, an incomplete target counts as failed', async () => {
  const { http, notifier } = await notifierOf([
    { type: 'pager', url: 'x' }, { type: 'webex', token: 't' }, { type: 'webhook', url: 'https://hooks.example.test/a' }
  ]);
  assert.deepEqual(await notifier.send(MESSAGE), { sent: 1, failed: 1 });
  await notifier.send(MESSAGE);
  assert.equal(http.requests.length, 2);
  const errors = capture.calls.filter(c => c.level === 'error');
  assert.equal(errors.filter(c => /Unknown notification target type .{1,3}pager/.test(callsText([c]))).length, 1);
  assert.equal(errors.filter(c => /webex target 2/.test(callsText([c]))).length, 1);
});

test('a failing deviceInfo is logged and the message is sent without device data', async () => {
  const { http, notifier } = await notifierOf([{ type: 'webhook', url: 'https://hooks.example.test/a' }, { type: 'webex', token: 't', roomId: 'r' }], {
    deviceInfo: async () => { throw new Error('no device info'); }
  });
  assert.deepEqual(await notifier.send(MESSAGE), { sent: 2, failed: 0 });
  assert.deepEqual(JSON.parse(http.requests[0].body).device, {});
  assert.doesNotMatch(JSON.parse(http.requests[1].body).markdown, /Room 55/);
  assert.match(callsText(capture.calls.filter(c => c.level === 'warn')), /no device info/);
});

test('send never rejects, even when http does', async () => {
  const http = { request: async () => { throw new Error('http exploded'); } };
  const { notifier } = await notifierOf([{ type: 'webhook', url: 'https://hooks.example.test/a' }], { http });
  assert.deepEqual(await notifier.send(MESSAGE), { sent: 0, failed: 1 });
});

test('collectDeviceInfo reads name, product, software, IP and uptime', async () => {
  capture = captureConsole();
  await boot({ config: { 'SystemUnit Name': 'Room 55' }, status: { 'Network 1 IPv4 Address': '10.1.2.3', 'SystemUnit Uptime': '3600' } });
  assert.deepEqual(await collectDeviceInfo(), {
    name: 'Room 55', productId: 'Cisco Webex Room 55', softwareVersion: '11.28.1.2 d1f9a4c7a1e', ip: '10.1.2.3', uptime: '3600'
  });
});

test('collectDeviceInfo leaves out missing values and falls back to the contact name', async () => {
  capture = captureConsole();
  await boot({ status: { 'UserInterface ContactInfo Name': 'Contact Room' } });
  assert.deepEqual(await collectDeviceInfo(), { name: 'Contact Room', productId: 'Cisco Webex Room 55', softwareVersion: '11.28.1.2 d1f9a4c7a1e' });
});

test('collectDeviceInfo does not fail when reads fail or the values are empty', async () => {
  capture = captureConsole();
  const { mock } = await boot({ config: { 'SystemUnit Name': '' }, status: { 'SystemUnit ProductId': undefined } });
  mock.failStatus('SystemUnit Software');
  mock.failStatus('UserInterface ContactInfo');
  assert.deepEqual(await collectDeviceInfo(), {});
  assert.deepEqual(mock.unhandled, []);
});

test('Webex markdown escapes user text: no mention, link or image gets through', async () => {
  const { http, notifier } = await notifierOf([{ type: 'webex', token: 't', roomId: 'r' }]);
  await notifier.send({
    title: '<@all> *bold*', text: '[x](https://evil.test) ![i](https://evil.test/i.png) `c` # h | t ~s~ _u_ \\',
    fields: { '<@all>': '[a](b)', 'k_1': '*v*!' }
  });
  const { markdown } = JSON.parse(http.requests[0].body);
  assert.match(markdown, /^\*\*\\<@all\\> \\\*bold\\\*\*\*/);
  assert.ok(markdown.includes('\\[x\\]\\(https://evil.test\\) \\!\\[i\\]\\(https://evil.test/i.png\\)'));
  assert.ok(markdown.includes('- \\<@all\\>: \\[a\\]\\(b\\)'));
  assert.ok(markdown.includes('- k\\_1: \\*v\\*\\!'));
  assert.ok(markdown.includes('\\`c\\` \\# h \\| t \\~s\\~ \\_u\\_ \\\\'));
});

test('Teams TextBlocks escape the same characters, a webhook gets the raw text', async () => {
  const { http, notifier } = await notifierOf([
    { type: 'teams', url: 'https://prod.workflows.example.test/x' }, { type: 'webhook', url: 'https://hooks.example.test/a' }
  ]);
  await notifier.send({ title: '<@all>', text: '[x](y) *z*', fields: { 'a_b': '![i](j)' } });
  const card = JSON.parse(http.requests[0].body).attachments[0].content.body;
  assert.equal(card[0].text, '\\<@all\\>');
  assert.equal(card[1].text, '\\[x\\]\\(y\\) \\*z\\*');
  assert.deepEqual(card[2].facts, [{ title: 'a\\_b', value: '\\!\\[i\\]\\(j\\)' }]);
  const hook = JSON.parse(http.requests[1].body);
  assert.deepEqual([hook.title, hook.text, hook.fields], ['<@all>', '[x](y) *z*', { 'a_b': '![i](j)' }]);
});

test('text is cut at 2000 and field values at 300 characters, a body stays below 8000', async () => {
  const { http, notifier } = await notifierOf([
    { type: 'webhook', url: 'https://hooks.example.test/a' }, { type: 'webex', token: 't', roomId: 'r' }
  ]);
  const fields = {};
  for (let i = 0; i < 60; i++) fields[`field${i}`] = 'v'.repeat(500);
  await notifier.send({ title: 't', text: 'x'.repeat(5000), fields });
  const [hook, webex] = http.requests.map(r => r.body);
  assert.ok(hook.length <= 8000 && webex.length <= 8000, `${hook.length} ${webex.length}`);
  const parsed = JSON.parse(hook);
  assert.equal(parsed.text.length, 2000);
  assert.ok(parsed.text.endsWith('…'));
  const values = Object.values(parsed.fields);
  assert.ok(values.length > 0 && values.every(v => v.length === 300 && v.endsWith('…')));
});

test('the fingerprint ignores secrets: a new token or URL path still delivers, a new host or room does not', async () => {
  capture = captureConsole();
  const first = await boot();
  const storage = createStorage({ storageMacro: STORAGE_MACRO, template: 'var memory = {}', localScript: MACRO });
  await storage.memoryInit();
  const http = createHttp({ log, retries: 0 });
  const outbox = createOutbox({ http, storage, log, retryMs: 1000 });
  const old = [{ type: 'webex', token: 'OLD', roomId: 'room-1' }, { type: 'teams', url: 'https://h.example.test/a?sig=OLD' }];
  const notifier = createNotifier({ http, outbox, targets: old, log });
  first.mock.http.respond('', { fail: 503 });
  await notifier.send(MESSAGE);
  await first.clock.advance(0);
  assert.equal(outbox.size(), 2);
  assert.doesNotMatch(first.mock.macros.get(STORAGE_MACRO), /OLD/);

  const second = await restart(first);
  const storage2 = createStorage({ storageMacro: STORAGE_MACRO, template: 'var memory = {}', localScript: MACRO });
  const http2 = createHttp({ log, retries: 0 });
  const outbox2 = createOutbox({ http: http2, storage: storage2, log, retryMs: 1000 });
  createNotifier({
    http: http2, outbox: outbox2, log,
    targets: [{ type: 'webex', token: 'NEW', roomId: 'room-1' }, { type: 'teams', url: 'https://other.example.test/a?sig=NEW' }]
  });
  second.mock.http.respond('', { StatusCode: 200, Body: '' });
  await outbox2.flush();
  assert.equal(second.mock.http.requests.length, 1);
  assert.match(second.mock.http.requests[0].args.Header.join('\n'), /Bearer NEW/);
});

test('targets with the same host but different ids get different fingerprints', async () => {
  const queued = [];
  const outbox = { enqueue: async (request) => { queued.push(request); return true; } };
  const targets = [{ type: 'webhook', id: 'a', url: 'https://hooks.example.test/a' }, { type: 'webhook', id: 'b', url: 'https://hooks.example.test/a' }];
  const { notifier } = await notifierOf(targets, { outbox });
  await notifier.send(MESSAGE);
  assert.notEqual(queued[0].check, queued[1].check);
});

test('a target with an id that moved in the list still gets its waiting message', async () => {
  let resolve;
  const queued = [];
  const outbox = { enqueue: async (request) => { queued.push(request); return true; }, setResolve: (fn) => { resolve = fn; } };
  const a = { type: 'webhook', id: 'a', url: 'https://hooks.example.test/a' };
  const b = { type: 'webhook', id: 'b', url: 'https://hooks.example.test/b' };
  const { notifier } = await notifierOf([a], { outbox });
  await notifier.send(MESSAGE);
  createNotifier({ http: {}, outbox, targets: [b, a] });
  assert.equal(resolve(queued[0])?.url, a.url);
  createNotifier({ http: {}, outbox, targets: [b] });
  assert.equal(resolve(queued[0]), null, 'a target that is gone gets nothing');
});

test('two targets with a copied id on one host each get their own message', async () => {
  let resolve;
  const queued = [];
  const outbox = { enqueue: async (request) => { queued.push(request); return true; }, setResolve: (fn) => { resolve = fn; } };
  for (const ids of [[1, 1], [1, undefined]]) {
    queued.length = 0;
    const targets = ids.map((id, i) => ({ type: 'webhook', ...(id === undefined ? {} : { id }), url: `https://hooks.example.test/${i}` }));
    const { notifier } = await notifierOf(targets, { outbox });
    await notifier.send(MESSAGE);
    assert.deepEqual(queued.map((item) => resolve(item)?.url), targets.map((target) => target.url));
  }
  assert.equal(resolve({ body: 'x' }), null, 'an item without a fingerprint belongs to no target');
});
