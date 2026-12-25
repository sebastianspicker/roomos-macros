import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { boot, settle, cleanupAll } from './helpers.js';
import { widget, panelClicked } from '../support/macro-harness.js';

const { createPanelKit, installPanel } = await import('../../macros/shared/panel.js');
const { createWidgets, throttle, toSlider, fromSlider, onOff, isOn } = await import('../../macros/shared/widgets.js');

afterEach(cleanupAll);

const quietLog = () => {
  const entries = [];
  return { entries, debug() { }, info() { }, warn: (e) => entries.push(e), error: (e) => entries.push(e) };
};

const HOUR_MS = 3600000;
const kit = createPanelKit('wd_');
const PANEL = kit.panel({
  id: 'wd_panel',
  name: 'Widgets',
  pages: [kit.page({
    id: 'wd_page',
    name: 'Page',
    rows: [kit.row({ widgets: [kit.slider({ id: 'wd_vol' }), kit.slider({ id: 'wd_vol2' }), kit.toggle({ id: 'wd_on' })] })]
  })]
});

async function setup() {
  const run = await boot();
  await installPanel({ id: 'wd_panel', xml: PANEL });
  const log = quietLog();
  const widgets = createWidgets({ log });
  widgets.start();
  return { ...run, log, widgets };
}
const setValues = (mock) => mock.commandsOf('userinterface extensions widget setvalue').map(c => `${c.args.WidgetId}=${c.args.Value}`);

test('events are dispatched by exact id, never by prefix', async () => {
  const { mock, widgets } = await setup();
  const seen = [];
  widgets.on('wd_vol', (e) => seen.push(['vol', e]));
  widgets.on('wd_vol2', (e) => seen.push(['vol2', e]));
  widget(mock, 'wd_vol2', 'changed', '10');
  widget(mock, 'wd_vol', 'changed', '20');
  widget(mock, 'wd_vol3', 'changed', '30');
  assert.deepEqual(seen, [
    ['vol2', { Type: 'changed', Value: '10', WidgetId: 'wd_vol2' }],
    ['vol', { Type: 'changed', Value: '20', WidgetId: 'wd_vol' }]
  ]);
});

test('start registers one listener per event, however often it is called', async () => {
  const { mock, widgets } = await setup();
  widgets.start();
  widgets.start();
  const seen = [];
  widgets.on('wd_on', (e) => seen.push(e.Value));
  widgets.onPanel('wd_panel', (e) => seen.push(e.PanelId));
  widgets.onPanel('wd_panel2', () => seen.push('wrong'));
  widget(mock, 'wd_on', 'changed', 'on');
  panelClicked(mock, 'wd_panel');
  panelClicked(mock, 'wd_panel_other');
  assert.deepEqual(seen, ['on', 'wd_panel']);
});

test('a handler that throws or rejects is logged and does not stop the dispatch', async () => {
  const { mock, widgets, log } = await setup();
  const seen = [];
  widgets.on('wd_vol', () => { throw new Error('sync'); });
  widgets.on('wd_vol2', () => Promise.reject(new Error('async')));
  widgets.on('wd_on', (e) => seen.push(e.Value));
  widget(mock, 'wd_vol', 'clicked', '');
  widget(mock, 'wd_vol2', 'clicked', '');
  widget(mock, 'wd_on', 'changed', 'off');
  await settle(mock);
  assert.deepEqual(seen, ['off']);
  assert.equal(log.entries.length, 2);
  assert.deepEqual(mock.unhandled, []);
});

test('set sends only changed values and reset forgets them', async () => {
  const { mock, widgets } = await setup();
  assert.equal(await widgets.set('wd_on', 'on'), true);
  assert.equal(await widgets.set('wd_on', 'on'), false);
  assert.equal(await widgets.set('wd_on', 'off'), true);
  assert.equal(await widgets.set('wd_vol', 128), true);
  assert.equal(await widgets.set('wd_vol', '128'), false);
  assert.deepEqual(setValues(mock), ['wd_on=on', 'wd_on=off', 'wd_vol=128']);

  // a saved panel drops the values on the device
  widgets.reset();
  assert.equal(await widgets.set('wd_on', 'off'), true);
  assert.deepEqual(setValues(mock).slice(3), ['wd_on=off']);
});

test('unset clears the value and the cache', async () => {
  const { mock, widgets } = await setup();
  await widgets.set('wd_on', 'on');
  assert.equal(mock.widgets.get('wd_on'), 'on');
  assert.equal(await widgets.unset('wd_on'), true);
  assert.equal(mock.widgets.has('wd_on'), false);
  assert.equal(await widgets.set('wd_on', 'on'), true);
});

test('a failing SetValue is logged and tried again by the next set', async () => {
  const { mock, widgets, log } = await setup();
  mock.failCommand('userinterface extensions widget setvalue', new Error('no widget'), { times: 1 });
  assert.equal(await widgets.set('wd_on', 'on'), false);
  assert.equal(log.entries.length, 1);
  assert.match(log.entries[0].Message, /wd_on/);
  assert.equal(await widgets.set('wd_on', 'on'), true);
  assert.equal(await widgets.unset('wd_missing'), false);
  assert.equal(log.entries.length, 2);
  assert.deepEqual(mock.unhandled, []);
});

test('drag guard: no feedback while a slider is held and for 1500 ms after it was released', async () => {
  const { mock, clock, widgets } = await setup();
  widget(mock, 'wd_vol', 'pressed', '100');
  widget(mock, 'wd_vol', 'changed', '100');
  assert.equal(await widgets.set('wd_vol', 100), false);
  await clock.advance(5000);
  assert.equal(await widgets.set('wd_vol', 100), false);

  widget(mock, 'wd_vol', 'released', '100');
  assert.equal(await widgets.set('wd_vol', 100), false);
  await clock.advance(1499);
  assert.equal(await widgets.set('wd_vol', 100), false);
  await clock.advance(2);
  assert.equal(await widgets.set('wd_vol', 100), true);
  assert.deepEqual(setValues(mock), ['wd_vol=100']);
});

test('drag guard: other widgets, toggles and plain buttons are not held back', async () => {
  const { mock, widgets } = await setup();
  widget(mock, 'wd_vol', 'changed', '50');
  assert.equal(await widgets.set('wd_vol2', 7), true);
  // a toggle sends 'changed' with on/off and no 'released'
  widget(mock, 'wd_on', 'changed', 'on');
  assert.equal(await widgets.set('wd_on', 'on'), true);
  // a button that was pressed and released is not a slider
  widget(mock, 'wd_vol2', 'pressed', '');
  widget(mock, 'wd_vol2', 'released', '');
  assert.equal(await widgets.set('wd_vol2', 8), true);
});

test('drag guard: a lost released event does not block the widget for good', async () => {
  const { mock, clock, widgets } = await setup();
  widget(mock, 'wd_vol', 'changed', '50');
  await clock.advance(9000);
  assert.equal(await widgets.set('wd_vol', 1), false);
  await clock.advance(1500);
  assert.equal(await widgets.set('wd_vol', 1), true);
});

test('a skipped set is not cached', async () => {
  const { mock, clock, widgets } = await setup();
  widget(mock, 'wd_vol', 'changed', '50');
  widget(mock, 'wd_vol', 'released', '50');
  assert.equal(await widgets.set('wd_vol', 50), false);
  await clock.advance(1600);
  assert.equal(await widgets.set('wd_vol', 50), true);
});

test('throttle runs the first call at once and the latest of the others once after the delay', async () => {
  const { clock } = await boot();
  const calls = [];
  const fn = throttle((value) => calls.push([value, clock.now]), 100);
  const t0 = clock.now;
  fn(1);
  fn(2);
  fn(3);
  assert.deepEqual(calls, [[1, t0]]);
  await clock.advance(99);
  assert.equal(calls.length, 1);
  await clock.advance(1);
  assert.deepEqual(calls, [[1, t0], [3, t0 + 100]]);
  await clock.advance(1000);
  assert.equal(calls.length, 2);

  // idle for longer than the delay: leading again, no trailing call when nothing else came in
  fn(4);
  await clock.advance(500);
  assert.deepEqual(calls.slice(2).map(c => c[0]), [4]);

  // a call right after the trailing one waits for its own turn
  fn(5);
  fn(6);
  await clock.advance(100);
  fn(7);
  await clock.advance(100);
  assert.deepEqual(calls.slice(3).map(c => c[0]), [5, 6, 7]);
});

test('slider conversion is rounded and clamped', () => {
  assert.equal(toSlider(0, 0, 100), 0);
  assert.equal(toSlider(100, 0, 100), 255);
  assert.equal(toSlider(50, 0, 100), 128);
  assert.equal(toSlider('50', 0, 100), 128);
  assert.equal(toSlider(-5, 0, 100), 0);
  assert.equal(toSlider(500, 0, 100), 255);
  assert.equal(toSlider(0, -10, 10), 128);
  assert.equal(toSlider('x', 0, 100), 0);
  assert.equal(toSlider(5, 5, 5), 0);
  assert.equal(fromSlider(0, 0, 100), 0);
  assert.equal(fromSlider(255, 0, 100), 100);
  assert.equal(fromSlider(128, 0, 100), 50);
  assert.equal(fromSlider('128', 0, 100), 50);
  assert.equal(fromSlider(300, 0, 100), 100);
  assert.equal(fromSlider(-1, 0, 100), 0);
  assert.equal(fromSlider(0, -10, 10), -10);
  assert.equal(fromSlider('x', 3, 9), 3);
  for (const v of [0, 1, 17, 50, 99, 100]) assert.equal(fromSlider(toSlider(v, 0, 100), 0, 100), v);
});

test('onOff and isOn', () => {
  assert.equal(onOff(true), 'on');
  assert.equal(onOff(false), 'off');
  assert.equal(isOn('on'), true);
  assert.equal(isOn('On'), true);
  assert.equal(isOn(true), true);
  assert.equal(isOn('off'), false);
  assert.equal(isOn(undefined), false);
  assert.equal(isOn(''), false);
});

test('an action of the user drops the cached value of that widget only', async () => {
  const { mock, widgets } = await setup();
  assert.equal(await widgets.set('wd_on', 'on'), true);
  assert.equal(await widgets.set('wd_vol2', '10'), true);
  assert.equal(await widgets.set('wd_on', 'on'), false);
  // the user switched the toggle, the handler failed and the status did not change: the same value is sent again
  widgets.on('wd_on', () => { throw new Error('handler failed'); });
  widget(mock, 'wd_on', 'changed', 'off');
  await settle(mock);
  assert.equal(await widgets.set('wd_on', 'on'), true);
  assert.equal(await widgets.set('wd_on', 'on'), false);
  assert.equal(await widgets.set('wd_vol2', '10'), false);
  for (const types of [['clicked'], ['pressed', 'released']]) {
    for (const type of types) widget(mock, 'wd_on', type, '');
    assert.equal(await widgets.set('wd_on', 'on'), true, types.join());
  }
  assert.deepEqual(setValues(mock), ['wd_on=on', 'wd_vol2=10', 'wd_on=on', 'wd_on=on', 'wd_on=on']);
});

test('a clock that steps back holds back neither a slider nor its feedback', async () => {
  const { mock, clock, widgets } = await setup();
  const sent = [];
  const send = throttle((value) => sent.push(value), 200);
  send(1);
  widget(mock, 'wd_vol', 'changed', '10');
  widget(mock, 'wd_vol', 'released', '10');
  await settle(mock);
  await clock.set(clock.now - HOUR_MS);
  send(2);
  await clock.advance(200);
  assert.deepEqual(sent, [1, 2]);
  assert.equal(await widgets.set('wd_vol', 50), true);
});
