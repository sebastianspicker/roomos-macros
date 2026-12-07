import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  boot, cleanupAll, spin, toggle, click, open, writes, shown, warnings, errors, widget, panelClicked, advance, W, P, PANEL, PAGE_LOOKS, PREFIX
} from './helpers.js';
import { assertContract } from '../support/contract.js';
import { integer } from '../../scripts/simulator/devices/common.js';

afterEach(cleanupAll);

test('the spinner steps by one and writes nothing beyond the limits', async () => {
  const run = await boot({ config: { [P.gammaMode]: 'Manual' } });
  await spin(run, W.gamma, 'decrement');
  assert.deepEqual(writes(run.mock), [], 'the minimum 0');
  await spin(run, W.gamma);
  assert.deepEqual(writes(run.mock), [[P.gamma, 1]]);
  assert.equal(shown(run.mock, W.gamma), '1');

  const top = await boot({ config: { [P.gammaMode]: 'Manual', [P.gamma]: 7 } });
  await spin(top, W.gamma);
  assert.deepEqual(writes(top.mock), [], 'the maximum 7');
  await spin(top, W.gamma, 'decrement');
  assert.deepEqual(writes(top.mock), [[P.gamma, 6]]);
});

test('a span above 40 steps by a twentieth of the span, a span of 40 by one', async () => {
  const path = 'Cameras Camera Brightness Level';
  const run = await boot({
    profile: 'deskPro',
    docs: { [`Configuration ${path}`]: integer(0, 100) },
    config: { [path]: 50 },
    extraConfigSchema: [[/^Cameras Camera Brightness Level$/i, (v) => Number.isInteger(Number(v))]]
  });
  await spin(run, W.brightness);
  await spin(run, W.brightness, 'decrement');
  await spin(run, W.brightness, 'decrement');
  assert.deepEqual(writes(run.mock), [[path, 55], [path, 50], [path, 45]]);
  assert.equal(shown(run.mock, W.brightness), '45');
  // the saturation of the Desk Pro: -20 to 20
  await spin(run, W.saturation, 'decrement');
  assert.deepEqual(writes(run.mock).at(-1), [P.saturation, -1]);
});

test('quick presses end in few writes and the last value wins', async () => {
  const run = await boot({ profile: 'deskPro' });
  for (let i = 0; i < 5; i++) widget(run.mock, W.saturation, 'clicked', 'increment');
  await advance(run, 100);
  const done = writes(run.mock);
  assert.ok(done.length <= 2, `${done.length} writes`);
  assert.deepEqual(done.at(-1), [P.saturation, 5]);
  assert.equal(run.mock.getConfig(P.saturation), 5);
  assert.equal(shown(run.mock, W.saturation), '5');
});

test('a press while the Mode is Auto writes Mode Manual first, then the Level, and the Auto toggle goes off', async () => {
  const run = await boot();
  assert.equal(shown(run.mock, W.brightnessAuto), 'on');
  await spin(run, W.brightness);
  assert.deepEqual(writes(run.mock), [[P.brightnessMode, 'Manual'], [P.brightness, 2]]);
  assert.equal(shown(run.mock, W.brightnessAuto), 'off');
  assert.equal(shown(run.mock, W.brightness), '2');
});

test('quick presses while the Mode is Auto keep the Mode ahead of the Level', async () => {
  const run = await boot();
  for (let i = 0; i < 4; i++) widget(run.mock, W.brightness, 'clicked', 'increment');
  await advance(run, 100);
  const done = writes(run.mock);
  assert.deepEqual(done[0], [P.brightnessMode, 'Manual']);
  assert.deepEqual(done.at(-1), [P.brightness, 5]);
  assert.ok(done.length <= 3, `${done.length} writes`);
});

test('the Auto toggle writes Mode Auto and Mode Manual', async () => {
  const run = await boot({ config: { [P.whitebalanceMode]: 'Manual' } });
  assert.equal(shown(run.mock, W.whitebalanceAuto), 'off');
  await toggle(run, W.whitebalanceAuto, true);
  await toggle(run, W.whitebalanceAuto, false);
  assert.deepEqual(writes(run.mock), [[P.whitebalanceMode, 'Auto'], [P.whitebalanceMode, 'Manual']]);
  assert.equal(shown(run.mock, W.whitebalanceAuto), 'off');
});

test('the backlight toggle writes On and Off', async () => {
  const run = await boot();
  await toggle(run, W.backlight, true);
  assert.equal(shown(run.mock, W.backlight), 'on');
  await toggle(run, W.backlight, false);
  assert.deepEqual(writes(run.mock), [[P.backlight, 'On'], [P.backlight, 'Off']]);
});

test('a failed write is logged with its path, the value is read again and the widget shows it', async () => {
  const run = await boot({ profile: 'deskPro' });
  run.mock.failConfigSet(P.saturation, new Error('rejected'), { times: 1 });
  await spin(run, W.saturation);
  assert.equal(run.mock.getConfig(P.saturation), 0);
  assert.equal(shown(run.mock, W.saturation), '0');
  assert.deepEqual(warnings(run.mock), [`Setting "${P.saturation}" to 1 failed, the value is read again`]);
  assert.equal(shown(run.mock, W.status), 'A value could not be set');
  // the next press starts from the value of the device
  await spin(run, W.saturation);
  assert.deepEqual(writes(run.mock), [[P.saturation, 1]]);
});

test('opening a page of the panel reads the values again (a change made elsewhere is shown)', async () => {
  const run = await boot();
  run.mock.setConfig(P.brightness, 20);
  run.mock.setConfig(P.gammaMode, 'Manual');
  await open(run, PAGE_LOOKS);
  assert.equal(shown(run.mock, W.brightness), '20');
  assert.equal(shown(run.mock, W.gammaAuto), 'off');
  run.mock.setConfig(P.brightness, 21);
  panelClicked(run.mock, PANEL);
  await advance(run, 100);
  assert.equal(shown(run.mock, W.brightness), '21');
  // the next press starts from the value read
  await spin(run, W.brightness);
  assert.deepEqual(writes(run.mock).at(-1), [P.brightness, 22]);
});

test('widget ids are matched exactly, never by prefix', async () => {
  const run = await boot();
  for (const id of ['prjIMG_brightnes', 'prjIMG_brightness_x', 'prjIMG_brightness_autotext', 'prjIMG_brightness_auto_', 'prjIMG_look_u1', 'prjIMG_look_a', 'prjIMG_reset2', 'prjIMG_']) {
    widget(run.mock, id, 'clicked', 'increment');
    widget(run.mock, id, 'changed', 'on');
  }
  await click(run, 'prjIMG_look_u1_apply_x');
  // types other than clicked do nothing on a spinner, values other than increment and decrement neither
  widget(run.mock, W.brightness, 'pressed', 'increment');
  widget(run.mock, W.brightness, 'released', 'increment');
  widget(run.mock, W.brightness, 'clicked', 'up');
  widget(run.mock, W.backlight, 'changed', 'maybe');
  await advance(run, 100);
  assert.deepEqual(writes(run.mock), []);
  assert.deepEqual(errors(run.mock), []);
  assertContract(run.mock, { prefix: PREFIX });
});

test('a failed Mode write: the Auto toggle shows the Mode of the device again and the status says so', async () => {
  const run = await boot();
  run.mock.failConfigSet(P.brightnessMode, new Error('rejected'), { times: 1 });
  await toggle(run, W.brightnessAuto, false);
  assert.equal(run.mock.getConfig(P.brightnessMode), 'Auto');
  assert.equal(shown(run.mock, W.brightnessAuto), 'on');
  assert.equal(shown(run.mock, W.status), 'A value could not be set');
  assert.deepEqual(warnings(run.mock), [`Setting "${P.brightnessMode}" to "Manual" failed, the value is read again`]);
});
