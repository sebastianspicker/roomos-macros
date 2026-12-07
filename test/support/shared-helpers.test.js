// The pure parts of the shared test helpers (bus, logs, ui, bookings, webhook, calls)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { envelope, answering, published } from './bus.js';
import { logText, messageOf, allLogs, logDump, warnings, warningTexts } from './logs.js';
import { alerts, prompts, inputs, xmlOf, hasWidget, panelName, saves } from './ui.js';
import { bookingsFrom, MINUTE } from './bookings.js';
import { targets, TARGETS, URL } from './webhook.js';
import { setCalls, CALLS } from './calls.js';

test('bus: the envelope has a default sender, answering answers only the topics it knows', () => {
  assert.deepEqual(JSON.parse(envelope('a/b', { x: 1 })), { v: 1, from: 'Fake_Sender', topic: 'a/b', data: { x: 1 } });
  const emitted = [];
  const mock = { records: [] };
  const send = answering({ 'usb-mode/state': { active: true } }, { from: 'USB' })['message send'];
  const api = { mock, emitLater: (event, args) => emitted.push([event, args]) };
  const query = (topic) => ({ Text: JSON.stringify({ v: 1, from: 'me', topic: '$query', data: { topic } }) });
  send(query('usb-mode/state'), undefined, api);
  send(query('privacy/state'), undefined, api);
  send({ Text: 'not json' }, undefined, api);
  assert.equal(mock.records.length, 3);
  const answers = emitted.filter(([, args]) => args.Text.includes('"from":"USB"'));
  assert.equal(answers.length, 1);
  assert.equal(JSON.parse(answers[0][1].Text).topic, 'usb-mode/state');
  assert.equal(emitted.length, 3 + 1);
});

test('bus: published returns the envelopes of a topic', () => {
  const mock = { recordsOf: () => [{ args: { Text: envelope('t/1', 1) } }, { args: { Text: envelope('t/2', 2) } }] };
  assert.deepEqual(published(mock, 't/2').map((sent) => sent.data), [2]);
});

test('logs: text of a line, message of an object, the dumps', () => {
  const object = { Message: 'visible', Other: 1 };
  const mock = {
    logs: [
      { level: 'warn', args: [object] },
      { level: 'info', args: ['a', new Error('boom')] }
    ]
  };
  assert.equal(messageOf(mock.logs[0]), 'visible');
  assert.equal(logText(mock.logs[0]), JSON.stringify(object));
  assert.deepEqual(warnings(mock), ['visible']);
  assert.deepEqual(warningTexts(mock), [JSON.stringify(object)]);
  assert.equal(allLogs(mock), `${JSON.stringify(object)}\na "boom"`);
  assert.match(logDump(mock), /Error: boom/);
});

test('ui: displays by kind and FeedbackId, saved XML of a panel', () => {
  const mock = {
    ui: [
      { kind: 'alert display', args: { Text: 'a' } },
      { kind: 'prompt display', args: { FeedbackId: 'p1' } },
      { kind: 'textinput display', args: { FeedbackId: 'i1' } },
      { kind: 'textinput display', args: { FeedbackId: 'i2' } }
    ],
    panelXml: new Map([['P', '<Panel><Name>Name</Name><WidgetId>w1</WidgetId></Panel>']]),
    commandsOf: () => [{ args: { PanelId: 'P' } }, { args: { PanelId: 'Q' } }]
  };
  assert.deepEqual(alerts(mock, { args: true }), [{ Text: 'a' }]);
  assert.equal(prompts(mock).length, 1);
  assert.deepEqual(inputs(mock, { feedbackId: 'i2', args: true }), [{ FeedbackId: 'i2' }]);
  assert.equal(xmlOf(mock, 'missing'), '');
  assert.ok(hasWidget(mock, 'w1', 'P'));
  assert.equal(panelName(mock, 'P'), 'Name');
  assert.equal(saves(mock).length, 2);
  assert.equal(saves(mock, 'P').length, 1);
});

test('bookings: times are relative to the start', () => {
  const { at, booking } = bookingsFrom('2026-10-21T13:00:00');
  assert.equal(Date.parse(at(5)) - Date.parse(at(0)), 5 * MINUTE);
  assert.deepEqual(booking(0, 30, { Id: 'x' }), { Time: { StartTime: at(0), EndTime: at(30) }, Id: 'x' });
});

test('webhook: the target and its extras', () => {
  assert.equal(TARGETS.targets[0].url, URL);
  assert.equal(targets({ startupGraceSeconds: 0 }).startupGraceSeconds, 0);
  assert.equal(TARGETS.startupGraceSeconds, undefined);
});

test('calls: defaults, overrides and the count of active calls', () => {
  const status = new Map();
  const mock = { setStatus: (path, value) => status.set(path, value) };
  setCalls(mock, [{ id: '1', Status: 'Ringing' }], { count: true });
  assert.deepEqual(status.get('Call'), [{ CallType: 'Video', Status: 'Ringing', id: '1' }]);
  assert.equal(status.get(CALLS), '1');
});
