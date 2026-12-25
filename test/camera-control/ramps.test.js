import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { boot, restart, advance, cleanupAll, press, release, tap, ramps, allRamps, widget, entryOf, logs, visit, W, PREFIX, PAGE_CONTROL } from './helpers.js';
import { assertContract } from '../support/contract.js';
import { bootReady } from '../support/macro-harness.js';
import { configVariant } from '../support/variant.js';

afterEach(cleanupAll);

const DUAL = { profile: 'codecProDualPtz' };
const COMPOSITE = { composite: { enabled: true } };
const isStop = (axis) => (args) => args.CameraId !== undefined && args[axis] === 'Stop';
const camera = (id) => (args) => args.CameraId === id;

test('safety stop: a release that never arrives stops the movement after 30 seconds', async () => {
  const run = await boot();
  await press(run, W.dpad, 'left');
  await advance(run, 29000);
  assert.deepEqual(ramps(run.mock), [{ CameraId: 1, Pan: 'Left', PanSpeed: 7 }]);
  await advance(run, 1000);
  assert.deepEqual(ramps(run.mock), [{ CameraId: 1, Pan: 'Left', PanSpeed: 7 }, { CameraId: 1, Pan: 'Stop' }]);
  // a late release does not stop a second time
  await release(run, W.dpad, 'left');
  assert.equal(ramps(run.mock).length, 2);
  assert.equal(logs(run.mock, 'info').filter((l) => JSON.stringify(l.args).includes('No release')).length, 1);
  assertContract(run.mock, { prefix: PREFIX });
});

test('safety stop: a release in time cancels it', async () => {
  const run = await boot();
  await press(run, W.zoomIn, 'x');
  await advance(run, 5000);
  await release(run, W.zoomIn, 'x');
  await advance(run, 30000);
  assert.deepEqual(ramps(run.mock), [{ CameraId: 1, Zoom: 'In', ZoomSpeed: 7 }, { CameraId: 1, Zoom: 'Stop' }]);
});

test('safety stop: rampSafetyStopSeconds is configurable and stops the axis on every camera of the composite', async () => {
  const run = await boot({ profile: 'codecProDualPtz', overrides: { rampSafetyStopSeconds: 3, composite: { enabled: true } } });
  widget(run.mock, W.camera, 'released', 'composite');
  await advance(run);
  await press(run, W.dpad, 'up');
  await advance(run, 3000);
  assert.deepEqual(ramps(run.mock).slice(2), [{ CameraId: 1, Tilt: 'Stop' }, { CameraId: 2, Tilt: 'Stop' }]);
});

test('the axes are independent: pan keeps moving while tilt is released', async () => {
  const run = await boot();
  await press(run, W.dpad, 'left');
  await press(run, W.dpad, 'up');
  await release(run, W.dpad, 'up');
  assert.deepEqual(ramps(run.mock).slice(2), [{ CameraId: 1, Tilt: 'Stop' }]);
  await release(run, W.dpad, 'left');
  assert.deepEqual(ramps(run.mock).slice(3), [{ CameraId: 1, Pan: 'Stop' }]);
});

test('a ramp keeps stopping the cameras it started on when the selection changes meanwhile', async () => {
  const run = await boot({ profile: 'codecProDualPtz' });
  await press(run, W.dpad, 'left');
  run.mock.setStatus('Video Input MainVideoSource', '2');
  await advance(run);
  await release(run, W.dpad, 'left');
  assert.deepEqual(ramps(run.mock), [{ CameraId: 1, Pan: 'Left', PanSpeed: 7 }, { CameraId: 1, Pan: 'Stop' }]);
});

test('the speed is kept in the storage and used after a restart', async () => {
  const first = await boot();
  widget(first.mock, W.speed, 'changed', '255');
  await advance(first);
  widget(first.mock, W.speed, 'released', '255');
  await advance(first, 100);
  assert.equal(entryOf(first.mock).speed, 15);
  const second = await restart(first);
  assert.equal(second.mock.widgets.get(W.speed), '255');
  await press(second, W.dpad, 'right');
  assert.deepEqual(ramps(second.mock), [{ CameraId: 1, Pan: 'Right', PanSpeed: 15 }]);
  assertContract(second.mock, { prefix: PREFIX });
});

test('a speed dragged without a release is kept as well', async () => {
  const first = await boot();
  widget(first.mock, W.speed, 'changed', '0');
  await advance(first, 3000);
  assert.equal(entryOf(first.mock).speed, 1);
});

test('the configured speed is the start value, an invalid one falls back to 7 with a warning', async () => {
  const run = await boot({ overrides: { speed: 3 } });
  await press(run, W.dpad, 'left');
  assert.equal(ramps(run.mock)[0].PanSpeed, 3);
  await cleanupAll();
  const bad = await boot({ overrides: { speed: 99 } });
  await press(bad, W.dpad, 'left');
  assert.equal(ramps(bad.mock)[0].PanSpeed, 7);
  assertContract(bad.mock, { prefix: PREFIX, allowLogs: ['speed must be a whole number'] });
});

test('a failed ramp is logged and does not break the next one', async () => {
  const run = await boot();
  run.mock.failCommand('camera ramp', new Error('busy'), { times: 1 });
  await press(run, W.dpad, 'left');
  await release(run, W.dpad, 'left');
  await press(run, W.dpad, 'left');
  assert.equal(ramps(run.mock).length, 3);
  assertContract(run.mock, { prefix: PREFIX, allowLogs: ['Camera Ramp'] });
});

test('two axes have their own safety timers at the same time', async () => {
  const run = await boot();
  await press(run, W.dpad, 'left');
  await advance(run, 10000);
  await press(run, W.dpad, 'up');
  await advance(run, 19000);
  assert.equal(ramps(run.mock).length, 2, '29 s after the pan, 19 s after the tilt');
  await advance(run, 1000);
  assert.deepEqual(ramps(run.mock).slice(2), [{ CameraId: 1, Pan: 'Stop' }]);
  await advance(run, 9000);
  assert.equal(ramps(run.mock).length, 3);
  await advance(run, 1000);
  assert.deepEqual(ramps(run.mock).slice(3), [{ CameraId: 1, Tilt: 'Stop' }]);
  await advance(run, 60000);
  assert.equal(ramps(run.mock).length, 4);
});

test('a hold longer than the safety stop goes on while events of the button arrive', async () => {
  const run = await boot();
  await press(run, W.dpad, 'left');
  await advance(run, 20000);
  widget(run.mock, W.dpad, 'changed', 'left');
  await advance(run, 20000);
  assert.equal(ramps(run.mock).length, 1, '40 s after the press, 20 s after the event');
  widget(run.mock, W.dpad, 'pressed', 'left');
  await advance(run, 29000);
  assert.equal(ramps(run.mock).length, 1);
  await advance(run, 1000);
  assert.deepEqual(ramps(run.mock), [{ CameraId: 1, Pan: 'Left', PanSpeed: 7 }, { CameraId: 1, Pan: 'Stop' }]);
  assert.equal(logs(run.mock, 'info').filter((l) => JSON.stringify(l.args).includes('No release')).length, 1);
  assertContract(run.mock, { prefix: PREFIX });
});

test('events of the zoom button re-arm the safety stop as well; an event without a movement does nothing', async () => {
  const run = await boot({ overrides: { rampSafetyStopSeconds: 5 } });
  widget(run.mock, W.zoomIn, 'changed', 'x');
  await advance(run, 10000);
  assert.equal(ramps(run.mock).length, 0);
  await press(run, W.zoomIn, 'x');
  await advance(run, 4000);
  widget(run.mock, W.zoomIn, 'changed', 'x');
  await advance(run, 4000);
  assert.equal(ramps(run.mock).length, 1);
  await advance(run, 1000);
  assert.deepEqual(ramps(run.mock).slice(1), [{ CameraId: 1, Zoom: 'Stop' }]);
});

test('opposite directions on one axis: the release of the older one keeps the newer one running', async () => {
  const run = await boot();
  await press(run, W.dpad, 'left');
  await press(run, W.dpad, 'right');
  await release(run, W.dpad, 'left');
  assert.deepEqual(ramps(run.mock), [{ CameraId: 1, Pan: 'Left', PanSpeed: 7 }, { CameraId: 1, Pan: 'Right', PanSpeed: 7 }]);
  await release(run, W.dpad, 'right');
  assert.deepEqual(ramps(run.mock).slice(2), [{ CameraId: 1, Pan: 'Stop' }]);
  await press(run, W.zoomIn, 'x');
  await press(run, W.zoomOut, 'x');
  await release(run, W.zoomIn, 'x');
  assert.equal(ramps(run.mock).length, 5);
  await release(run, W.zoomOut, 'x');
  assert.deepEqual(ramps(run.mock).slice(5), [{ CameraId: 1, Zoom: 'Stop' }]);
});

test('both D-pad axes at once, and rapid double taps', async () => {
  const run = await boot();
  await press(run, W.dpad, 'up');
  await press(run, W.dpad, 'left');
  await release(run, W.dpad, 'left');
  await release(run, W.dpad, 'up');
  assert.deepEqual(ramps(run.mock), [
    { CameraId: 1, Tilt: 'Up', TiltSpeed: 7 }, { CameraId: 1, Pan: 'Left', PanSpeed: 7 }, { CameraId: 1, Pan: 'Stop' }, { CameraId: 1, Tilt: 'Stop' }
  ]);
  for (let i = 0; i < 3; i++) {
    await tap(run, W.dpad, 'right');
  }
  assert.deepEqual(ramps(run.mock).slice(4), [
    { CameraId: 1, Pan: 'Right', PanSpeed: 7 }, { CameraId: 1, Pan: 'Stop' }, { CameraId: 1, Pan: 'Right', PanSpeed: 7 }, { CameraId: 1, Pan: 'Stop' },
    { CameraId: 1, Pan: 'Right', PanSpeed: 7 }, { CameraId: 1, Pan: 'Stop' }
  ]);
  await advance(run, 60000);
  assert.equal(ramps(run.mock).length, 10, 'no safety stop is left over');
});

test('the same axis pressed again on other cameras: the dropped cameras stop at once, the safety stop stays armed for the rest', async () => {
  const run = await boot({ ...DUAL, overrides: COMPOSITE });
  await tap(run, W.camera, 'composite');
  await press(run, W.dpad, 'left');
  assert.deepEqual(ramps(run.mock), [{ CameraId: 1, Pan: 'Left', PanSpeed: 7 }, { CameraId: 2, Pan: 'Left', PanSpeed: 7 }]);
  await advance(run, 10000);
  await tap(run, W.camera, '2');
  await press(run, W.dpad, 'left');
  assert.deepEqual(ramps(run.mock).slice(2), [{ CameraId: 1, Pan: 'Stop' }, { CameraId: 2, Pan: 'Left', PanSpeed: 7 }]);
  await advance(run, 29000);
  assert.equal(ramps(run.mock).length, 4, 'still 29 s after the second press');
  await advance(run, 1000);
  assert.deepEqual(ramps(run.mock).slice(4), [{ CameraId: 2, Pan: 'Stop' }], 'the camera that is still moving is stopped by the safety stop');
  await advance(run, 60000);
  assert.equal(ramps(run.mock).length, 5);
  assertContract(run.mock, { prefix: PREFIX });
});

test('a failed Stop is sent once more after 500 ms', async () => {
  const run = await boot();
  run.mock.failCommand('camera ramp', new Error('busy'), { times: 1, match: isStop('Pan') });
  await press(run, W.dpad, 'left');
  await release(run, W.dpad, 'left');
  assert.deepEqual(ramps(run.mock), [{ CameraId: 1, Pan: 'Left', PanSpeed: 7 }, { CameraId: 1, Pan: 'Stop' }]);
  await advance(run, 499);
  assert.equal(ramps(run.mock).length, 2);
  await advance(run, 1);
  assert.deepEqual(ramps(run.mock).slice(2), [{ CameraId: 1, Pan: 'Stop' }]);
  assert.equal(logs(run.mock, 'error').length, 0);
  assertContract(run.mock, { prefix: PREFIX, allowLogs: ['Camera Ramp'] });
});

test('a Stop that fails twice is logged as an error, and the retry never stops a movement that started again', async () => {
  const run = await boot();
  run.mock.failCommand('camera ramp', new Error('busy'), { times: 2, match: isStop('Pan') });
  await press(run, W.dpad, 'left');
  await release(run, W.dpad, 'left');
  await advance(run, 500);
  assert.equal(ramps(run.mock).length, 3);
  assert.equal(logs(run.mock, 'error').filter((l) => JSON.stringify(l.args).includes('Stop failed twice')).length, 1);
  await cleanupAll();

  const again = await boot();
  again.mock.failCommand('camera ramp', new Error('busy'), { times: 1, match: isStop('Pan') });
  await press(again, W.dpad, 'left');
  await release(again, W.dpad, 'left');
  await press(again, W.dpad, 'left');
  await advance(again, 500);
  assert.deepEqual(ramps(again.mock).map((args) => args.Pan), ['Left', 'Stop', 'Left'], 'no second Stop while the camera moves again');
});

test('a Stop to a camera that disconnected fails twice and is logged; the other camera of the composite is stopped', async () => {
  const run = await boot({ ...DUAL, overrides: COMPOSITE });
  await tap(run, W.camera, 'composite');
  await press(run, W.dpad, 'up');
  run.mock.setStatus('Cameras Camera 2 Connected', 'False');
  run.mock.failCommand('camera ramp', new Error('no camera'), { match: (args) => camera(2)(args) && args.Tilt === 'Stop' });
  await advance(run, 100);
  await release(run, W.dpad, 'up');
  await advance(run, 1000);
  assert.deepEqual(ramps(run.mock).slice(2), [{ CameraId: 1, Tilt: 'Stop' }, { CameraId: 2, Tilt: 'Stop' }, { CameraId: 2, Tilt: 'Stop' }]);
  assert.equal(logs(run.mock, 'error').filter((l) => JSON.stringify(l.args).includes('camera 2')).length, 1);
  await press(run, W.dpad, 'up');
  assert.equal(ramps(run.mock).length, 6, 'the next movement works (camera 1 only)');
  assertContract(run.mock, { prefix: PREFIX, allowLogs: ['Camera Ramp', 'Stop failed twice'] });
});

test('a composite where one Ramp fails: Stop goes to every camera of the movement, with an error log and no alert', async () => {
  const run = await boot({ ...DUAL, overrides: COMPOSITE });
  await tap(run, W.camera, 'composite');
  run.mock.failCommand('camera ramp', new Error('busy'), { times: 1, match: (args) => camera(2)(args) && args.Pan === 'Left' });
  await press(run, W.dpad, 'left');
  assert.deepEqual(ramps(run.mock), [
    { CameraId: 1, Pan: 'Left', PanSpeed: 7 }, { CameraId: 2, Pan: 'Left', PanSpeed: 7 }, { CameraId: 1, Pan: 'Stop' }, { CameraId: 2, Pan: 'Stop' }
  ]);
  assert.equal(logs(run.mock, 'error').filter((l) => JSON.stringify(l.args).includes('stopped on all cameras')).length, 1);
  assert.equal(run.mock.ui.filter((u) => u.kind === 'alert display').length, 0);
  await release(run, W.dpad, 'left');
  await advance(run, 60000);
  assert.equal(ramps(run.mock).length, 4, 'the movement is over: no second Stop');
  assertContract(run.mock, { prefix: PREFIX, allowLogs: ['Camera Ramp', 'stopped on all cameras'] });
});

test('a failed Ramp of a single camera stops the axis as well', async () => {
  const run = await boot();
  run.mock.failCommand('camera ramp', new Error('busy'), { times: 1 });
  await press(run, W.dpad, 'left');
  assert.deepEqual(ramps(run.mock).map((args) => args.Pan), ['Left', 'Stop']);
});

test('switching the camera during a ramp: the release still stops the cameras the ramp started on', async () => {
  const run = await boot({ ...DUAL, overrides: COMPOSITE });
  await tap(run, W.camera, 'composite');
  await press(run, W.dpad, 'right');
  await tap(run, W.camera, '1');
  await release(run, W.dpad, 'right');
  assert.deepEqual(ramps(run.mock).slice(2), [{ CameraId: 1, Pan: 'Stop' }, { CameraId: 2, Pan: 'Stop' }]);
});

test('a restart while a button is held: the start stops every axis of a camera that can move', async () => {
  const first = await boot();
  await press(first, W.dpad, 'left');
  const second = await restart(first);
  const stops = allRamps(second.mock);
  const ids = [...new Set(stops.map((args) => args.CameraId))];
  assert.ok(ids.length > 0);
  for (const CameraId of ids) {
    for (const axis of ['Pan', 'Tilt', 'Zoom']) assert.ok(stops.some((args) => args.CameraId === CameraId && args[axis] === 'Stop'), `${axis} of camera ${CameraId}`);
  }
});

const bootAfter = (prelude) => bootReady({ name: 'Camera_Control', file: configVariant('Camera_Control', {}, { prelude: `{ const mock = globalThis.__xapi; ${prelude} }` }) });

test('the stop at the start is sent once more when it fails', async () => {
  const run = await bootAfter("mock.failCommand('camera ramp', new Error('busy'), { times: 1 });");
  await advance(run, 5000);
  const stops = allRamps(run.mock).map((args) => Object.keys(args).find((key) => args[key] === 'Stop'));
  assert.equal(stops.length, 4);
  assert.deepEqual([...new Set(stops)].sort(), ['Pan', 'Tilt', 'Zoom']);
});

test('the stop at the start comes with the first cameras that can be read, once', async () => {
  const run = await bootAfter("mock.failStatus('Cameras Camera', undefined, { times: 1 });");
  assert.deepEqual(allRamps(run.mock), []);
  await visit(run, PAGE_CONTROL);
  await advance(run, 5000);
  assert.equal(allRamps(run.mock).length, 3);
  run.mock.setStatus('Cameras Camera 1 Connected', 'False');
  run.mock.setStatus('Cameras Camera 1 Connected', 'True');
  await advance(run, 5000);
  assert.equal(allRamps(run.mock).length, 3);
});
