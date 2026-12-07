import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  panelSummary, scrub, errorText, shape, pick, redact, serialise, lines, attempt, failed, show, countOr, minutesToMs, createProbe, createEvents
} from '../../macros/shared/probe.js';

// Runs fn with console.log replaced and, with stubTimers, setTimeout too; resolves { logged, timers } (timers: [{ ms, fn }], never run
// unless the test does)
async function capture(fn, { stubTimers = false } = {}) {
  const logged = [];
  const timers = [];
  const log = console.log;
  const setTimer = globalThis.setTimeout;
  console.log = (text) => { logged.push(text); };
  if (stubTimers) globalThis.setTimeout = (callback, ms) => { timers.push({ ms, fn: callback }); return timers.length; };
  try {
    await fn(timers);
  } finally {
    console.log = log;
    globalThis.setTimeout = setTimer;
  }
  return { logged, timers };
}

test('scrub removes IP and MAC addresses and SIP, Webex and mail style addresses', () => {
  assert.equal(scrub('from 10.1.2.3 and 192.168.0.1:5060'), 'from <ip> and <ip>:5060');
  assert.equal(scrub('fe80:0:0:0:1:2:3:4'), '<ip>');
  // a MAC address with colons looks like a short IPv6 address and is replaced as that
  assert.equal(scrub('00:11:22:33:44:55 / aa-bb-cc-dd-ee-ff'), '<ip> / <mac>');
  assert.equal(scrub('sip:alice@example.com;x'), '<uri>;x');
  assert.equal(scrub('webex:room1 and bob@example.com'), '<uri> and <uri>');
  assert.equal(scrub('nothing here'), 'nothing here');
});

test('errorText takes the message, scrubs it and copes with values that are no errors', () => {
  assert.equal(errorText(new Error('No route to 10.0.0.1')), 'No route to <ip>');
  assert.equal(errorText('plain'), 'plain');
  assert.equal(errorText(undefined), 'undefined');
  assert.equal(errorText({ message: '' }), '[object Object]');
});

test('shape replaces leaves with their type and cuts long lists', () => {
  assert.deepEqual(shape({ a: 'abc', b: 1, c: null, d: [1, 2, 3, 4, 5], e: { f: true } }), {
    a: 'string(3)', b: 'number', c: 'null', d: ['number', 'number', 'number', '+2 more'], e: { f: 'boolean' }
  });
});

test('pick keeps only the named leaves with their path and scrubs texts', () => {
  const value = { Item: [{ id: '1', Status: 'ok 10.1.1.1', Name: 'secret' }, { id: '2', Other: 'x' }], Name: 'top', Status: 'Registered' };
  assert.deepEqual(pick(value, ['Status']), { Item: [{ Status: 'ok <ip>' }, {}], Status: 'Registered' });
  assert.equal(pick('text', ['Status']), undefined);
});

test('redact replaces the values of keys that identify a device or a person, nothing else', () => {
  const value = { SerialNumber: 'FOC1', MacAddress: 'aa', IPAddress: '1.2.3.4', ip: 'x', Uri: 'sip:a@b', Email: 'a@b', Name: 'Room', Version: '11.28.1.5', nested: [{ SerialNumber: 'FOC2', keep: 1 }] };
  assert.deepEqual(redact(value), {
    SerialNumber: '<redacted>', MacAddress: '<redacted>', IPAddress: '<redacted>', ip: '<redacted>', Uri: '<redacted>', Email: '<redacted>',
    Name: 'Room', Version: '11.28.1.5', nested: [{ SerialNumber: '<redacted>', keep: 1 }]
  });
  assert.deepEqual(redact({ SerialNumbers: { a: 1 } }), { SerialNumbers: { a: 1 } }, 'an object under a secret key is walked, not replaced');
});

test('serialise gives texts as they are, JSON for the rest (redacted) and survives circular values', () => {
  assert.equal(serialise('11.28.1.5'), '11.28.1.5');
  assert.equal(serialise({ SerialNumber: 'x', a: 1 }), '{"SerialNumber":"<redacted>","a":1}');
  assert.equal(serialise(undefined), 'undefined');
  const circular = {};
  circular.self = circular;
  assert.match(serialise(circular), /^<not serialisable: /);
});

test('lines: one line up to 1000 characters, else parts of 900 that add up to the whole value', () => {
  assert.deepEqual(lines('Q01 head', 'short'), ['Q01 head: short']);
  const text = 'x'.repeat(980 - 'Q01 head: '.length);
  assert.equal(lines('Q01 head', text).length, 1);
  const long = 'abcdefghij'.repeat(250);
  const parts = lines('Q01 head', long);
  assert.equal(parts.length, 3);
  assert.ok(parts[0].startsWith('Q01 head (part 1/3): ') && parts[2].startsWith('Q01 head (part 3/3): '));
  assert.ok(parts.every((line) => line.length <= 1000));
  assert.equal(parts.map((line) => line.split('): ')[1]).join(''), long);
});

test('attempt resolves value, error (scrubbed) or timeout and never rejects', async () => {
  assert.deepEqual(await attempt(() => 5), { value: 5 });
  assert.deepEqual(await attempt(async () => 'a'), { value: 'a' });
  assert.deepEqual(await attempt(() => { throw new Error('bad 10.0.0.9'); }), { error: 'bad <ip>' });
  assert.deepEqual(await attempt(() => Promise.reject(new Error('no'))), { error: 'no' });
  assert.deepEqual(await attempt(() => new Promise(() => { }), 20), { timeout: true });
  assert.ok(failed({ timeout: true }) && failed({ error: 'x' }) && !failed({ value: undefined }));
  assert.equal(show({ timeout: true }), '<timeout>');
  assert.equal(show({ error: 'x' }), '<unavailable: x>');
  assert.equal(show({ value: 3 }), 3);
});

test('countOr and minutesToMs fall back on wrong values', () => {
  assert.equal(countOr(5, 20), 5);
  assert.equal(countOr(0, 20), 0);
  for (const wrong of [-1, 1.5, '3', NaN, undefined, null]) assert.equal(countOr(wrong, 20), 20);
  assert.equal(minutesToMs(30, 5), 1800000);
  assert.equal(minutesToMs(0, 5), 0);
  for (const wrong of [-1, NaN, Infinity, '30', undefined]) assert.equal(minutesToMs(wrong, 5), 300000);
  //a timer above 2^31-1 ms (about 24.8 days) would fire at once: one day at most
  assert.equal(minutesToMs(1440, 5), 86400000);
  assert.equal(minutesToMs(100000000, 5), 86400000);
  assert.equal(minutesToMs(undefined, 100000), 86400000);
});

test('createProbe: ask numbers the questions, logs with the prefix and writes a Summary', async () => {
  const { logged } = await capture(async () => {
    const probe = createProbe({ prefix: 'probe' });
    assert.equal(await probe.ask('first', () => 'one'), 'one');
    assert.equal(await probe.ask('second', () => { throw new Error('nope'); }), undefined);
    await probe.ask('third', (q) => { q.answered = false; return 'partial'; });
    await probe.ask('fourth', () => new Promise(() => { }), 5);
    await probe.ask('fifth', () => ({ SerialNumber: 'FOC1', value: 1 }));
    assert.deepEqual(probe.questions.map((q) => [q.id, q.answered]), [['Q01', true], ['Q02', false], ['Q03', false], ['Q04', false], ['Q05', true]]);
    probe.summary();
  });
  assert.deepEqual(logged, [
    '[probe] Q01 first: one',
    '[probe] Q02 second: <unavailable: nope>',
    '[probe] Q03 third: partial',
    '[probe] Q04 fourth: <timeout>',
    '[probe] Q05 fifth: {"SerialNumber":"<redacted>","value":1}',
    '[probe] Summary Q01 answered first',
    '[probe] Summary Q02 unavailable second',
    '[probe] Summary Q03 unavailable third',
    '[probe] Summary Q04 unavailable fourth',
    '[probe] Summary Q05 answered fifth'
  ]);
});

test('createProbe: read logs without an id and resolves the result', async () => {
  const { logged } = await capture(async () => {
    const probe = createProbe({ prefix: 'diag' });
    assert.deepEqual(await probe.read('Config A', () => 'x'), { value: 'x' });
    assert.deepEqual(await probe.read('Config B', () => { throw new Error('gone'); }), { error: 'gone' });
    assert.deepEqual(await probe.read('Config C', () => new Promise(() => { }), 5), { timeout: true });
    assert.deepEqual(probe.questions, []);
  });
  assert.deepEqual(logged, ['[diag] Config A: x', '[diag] Config B: <unavailable: gone>', '[diag] Config C: <timeout>']);
});

test('createEvents: logs up to the cap per kind, then one suppression line, and the kinds count separately', async () => {
  const { logged } = await capture(() => {
    const events = createEvents(createProbe({ prefix: 'diag' }), { maxPerKind: 3 });
    const handlers = {};
    events.watch({ kind: 'A' }, (handler) => { handlers.A = handler; });
    events.watch({ kind: 'B', word: 'Status', format: (v) => ({ value: v }) }, (handler) => { handlers.B = handler; });
    for (let i = 0; i < 6; i++) handlers.A({ n: i });
    handlers.B('on');
  });
  assert.equal(logged.length, 5);
  assert.match(logged[0], /^\[diag\] Event \d{4}-\d\d-\d\dT[\d:.]+Z A: \{"n":0\}$/);
  assert.match(logged[3], /^\[diag\] Event \S+ A: suppressed, more than 3 events$/);
  assert.match(logged[4], /^\[diag\] Status \S+ B: \{"value":"on"\}$/);
});

test('createEvents: a wrong cap falls back to 20; a payload is redacted and a format that throws is logged', async () => {
  const { logged } = await capture(() => {
    const events = createEvents(createProbe({ prefix: 'diag' }), { maxPerKind: 'many' });
    let handler;
    events.watch({ kind: 'A' }, (h) => { handler = h; });
    handler({ SerialNumber: 'FOC1', IPAddress: '10.1.1.1', Cause: 'noSignal' });
    for (let i = 0; i < 25; i++) handler(i);
    let throwing;
    events.watch({ kind: 'T', format: () => { throw new Error('bad 10.2.2.2'); } }, (h) => { throwing = h; });
    throwing({});
  });
  assert.match(logged[0], /A: \{"SerialNumber":"<redacted>","IPAddress":"<redacted>","Cause":"noSignal"\}$/);
  assert.equal(logged.filter((line) => / A: \d+$/.test(line)).length, 19, '20 lines in all, the first one above');
  assert.equal(logged.filter((line) => line.includes('suppressed, more than 20 events')).length, 1);
  assert.match(logged[logged.length - 1], / T: <not readable: bad <ip>>$/);
});

test('createEvents: stop() is the off switch, endAfter stops after the window and logs Events end once', async () => {
  const calls = [];
  const { logged } = await capture(async (timers) => {
    const probe = createProbe({ prefix: 'diag' });
    const events = createEvents(probe, { maxPerKind: 5 });
    let handler;
    events.watch({ kind: 'A' }, (h) => { handler = h; return () => calls.push('off A'); });
    events.track(() => calls.push('off tracked'));
    events.track(undefined);
    events.endAfter(2, async () => { calls.push('before end'); });
    assert.equal(timers.length, 1);
    assert.equal(timers[0].ms, 120000);
    handler('first');
    assert.ok(events.isListening());
    await timers[0].fn();
    await new Promise((resolve) => setImmediate(resolve));
    assert.ok(!events.isListening());
    handler('late');
    events.stop();
  }, { stubTimers: true });
  assert.deepEqual(calls, ['off A', 'off tracked', 'before end']);
  assert.equal(logged.filter((line) => line.includes(' A: ')).length, 1, 'nothing is logged after the window');
  assert.equal(logged[logged.length - 1], '[diag] Events end');
});

test('createEvents: a listener that cannot be removed does not stop the others, a failing beforeEnd is logged', async () => {
  const calls = [];
  const { logged } = await capture(async (timers) => {
    const events = createEvents(createProbe({ prefix: 'diag' }), { maxPerKind: 5 });
    events.watch({ kind: 'A' }, () => () => { throw new Error('already off'); });
    events.watch({ kind: 'B' }, () => () => calls.push('off B'));
    events.endAfter(undefined, () => { throw new Error('panel stuck 10.0.0.5'); });
    assert.equal(timers[0].ms, 30 * 60000, 'a missing window falls back to 30 minutes');
    timers[0].fn();
    await new Promise((resolve) => setImmediate(resolve));
  }, { stubTimers: true });
  assert.deepEqual(calls, ['off B']);
  assert.deepEqual(logged, ['[diag] Events end failed: panel stuck <ip>']);
});

test('panelSummary keeps PanelId, Name, Location, Type and Visibility, nothing else', () => {
  const panel = { PanelId: 'p1', Name: 'N', Location: 'HomeScreen', Type: 'Statusbar', Visibility: 'Auto', Order: 3, Secret: 'xml' };
  assert.deepEqual(panelSummary({ Extensions: { Panel: [panel] } }), [{ PanelId: 'p1', Name: 'N', Location: 'HomeScreen', Type: 'Statusbar', Visibility: 'Auto' }]);
  assert.deepEqual(panelSummary({ Extensions: { Panel: panel } }).map((p) => p.Visibility), ['Auto']);
  assert.deepEqual(panelSummary({}), []);
});
