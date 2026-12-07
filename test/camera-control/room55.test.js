import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { boot, advance, cleanupAll, press, release, tap, ramps, resets, W, PREFIX, PAGE_PRESETS, PAGE_CONTROL, hasWidget, hasPage, groupOf, xmlOf, widget, setValues, logs } from './helpers.js';
import { assertContract } from '../support/contract.js';

afterEach(cleanupAll);

test('Room 55: a presets page and a control page, no camera selector, no composite', async () => {
  const { mock } = await boot();
  assert.ok(hasPage(mock, PAGE_PRESETS));
  assert.ok(hasPage(mock, PAGE_CONTROL));
  assert.ok(hasWidget(mock, W.dpad));
  assert.ok(hasWidget(mock, W.zoomIn));
  assert.ok(hasWidget(mock, W.zoomOut));
  assert.ok(hasWidget(mock, W.speed));
  assert.ok(hasWidget(mock, W.tracking));
  assert.equal(hasWidget(mock, W.camera), false);
  assert.deepEqual(groupOf(mock, W.presets), [{ key: '1', name: 'Whole room' }]);
  assert.match(xmlOf(mock), /<Name>Camera<\/Name>/);
  assert.match(xmlOf(mock), /<Icon>Camera<\/Icon>/);
  assert.match(xmlOf(mock), /<Location>HomeScreenAndCallControls<\/Location>/);
  assertContract(mock, { prefix: PREFIX });
});

test('Room 55 with composite enabled still has no selector and no composite', async () => {
  const { mock } = await boot({ overrides: { composite: { enabled: true } } });
  assert.equal(hasWidget(mock, W.camera), false);
  assert.doesNotMatch(xmlOf(mock), /composite/);
});

test('the German device language names the panel Kamera', async () => {
  const { mock } = await boot({ config: { 'UserInterface Language': 'German' } });
  assert.match(xmlOf(mock), /<Name>Kamera<\/Name>/);
  assert.match(xmlOf(mock), /<Name>Steuern<\/Name>/);
});

test('the D-pad ramps camera 1 with the speed and a release stops it', async () => {
  const run = await boot();
  const expected = {
    up: { Tilt: 'Up', TiltSpeed: 7 },
    down: { Tilt: 'Down', TiltSpeed: 7 },
    left: { Pan: 'Left', PanSpeed: 7 },
    right: { Pan: 'Right', PanSpeed: 7 }
  };
  for (const [direction, params] of Object.entries(expected)) {
    const before = ramps(run.mock).length;
    await press(run, W.dpad, direction);
    assert.deepEqual(ramps(run.mock).slice(before), [{ CameraId: 1, ...params }]);
    await release(run, W.dpad, direction);
    const stop = params.Pan ? { Pan: 'Stop' } : { Tilt: 'Stop' };
    assert.deepEqual(ramps(run.mock).slice(before + 1), [{ CameraId: 1, ...stop }]);
  }
  assertContract(run.mock, { prefix: PREFIX });
});

test('the speed setting is used for pan, tilt and zoom', async () => {
  const run = await boot({ overrides: { speed: 12 } });
  await press(run, W.dpad, 'left');
  await release(run, W.dpad, 'left');
  await press(run, W.zoomIn, 'pressed');
  await release(run, W.zoomIn, 'released');
  assert.deepEqual(ramps(run.mock), [
    { CameraId: 1, Pan: 'Left', PanSpeed: 12 }, { CameraId: 1, Pan: 'Stop' },
    { CameraId: 1, Zoom: 'In', ZoomSpeed: 12 }, { CameraId: 1, Zoom: 'Stop' }
  ]);
});

test('center resets the position of camera 1', async () => {
  const run = await boot();
  await press(run, W.dpad, 'center');
  await release(run, W.dpad, 'center');
  assert.deepEqual(resets(run.mock), [{ CameraId: 1 }]);
  assert.deepEqual(ramps(run.mock), []);
});

test('zoom in and out ramp Zoom and a release stops it', async () => {
  const run = await boot();
  await tap(run, W.zoomIn, 'x');
  await tap(run, W.zoomOut, 'x');
  assert.deepEqual(ramps(run.mock), [
    { CameraId: 1, Zoom: 'In', ZoomSpeed: 7 }, { CameraId: 1, Zoom: 'Stop' },
    { CameraId: 1, Zoom: 'Out', ZoomSpeed: 7 }, { CameraId: 1, Zoom: 'Stop' }
  ]);
});

test('a release without a press sends nothing, an unknown D-pad value is ignored', async () => {
  const run = await boot();
  await release(run, W.dpad, 'left');
  await press(run, W.dpad, 'diagonal');
  await release(run, W.zoomIn, 'x');
  await advance(run, 60000);
  assert.deepEqual(ramps(run.mock), []);
  assert.deepEqual(resets(run.mock), []);
  assert.equal(run.mock.commandsOf('camera ramp').length, 0, 'no command was sent');
  assert.equal(run.mock.commandsOf('camera positionreset').length, 0);
});

test('the speed slider maps 0..255 to 1..15 and moves with the next ramp', async () => {
  const run = await boot();
  assert.equal(run.mock.widgets.get(W.speed), '109');
  widget(run.mock, W.speed, 'changed', '255');
  await advance(run);
  widget(run.mock, W.speed, 'released', '255');
  await advance(run);
  await press(run, W.dpad, 'up');
  assert.equal(ramps(run.mock)[0].TiltSpeed, 15);
  await release(run, W.dpad, 'up');
  widget(run.mock, W.speed, 'changed', '0');
  await advance(run, 2000);
  await press(run, W.dpad, 'up');
  assert.equal(ramps(run.mock).at(-1).TiltSpeed, 1);
  assert.equal(setValues(run.mock, W.speed).length, 1, 'the slider is written once, at the start');
});

for (const profile of ['deskPro', 'boardPro']) {
  test(`${profile}: a camera that cannot move gets a note instead of the controls, and no presets page`, async () => {
    const { mock } = await boot({ profile });
    assert.ok(hasPage(mock, PAGE_CONTROL));
    assert.equal(hasPage(mock, PAGE_PRESETS), false);
    assert.ok(hasWidget(mock, 'prjCAM_info'));
    for (const id of [W.dpad, W.zoomIn, W.speed, W.tracking, W.camera]) assert.equal(hasWidget(mock, id), false, id);
    assert.match(xmlOf(mock), /No connected camera can be moved/);
    assertContract(mock, { prefix: PREFIX });
  });
}

test('the last camera that moves is unplugged: the controls give way to the note', async () => {
  const run = await boot();
  assert.ok(hasWidget(run.mock, W.dpad));
  run.mock.setStatus('Cameras Camera 1 Connected', 'False');
  await advance(run, 100);
  assert.equal(hasWidget(run.mock, W.dpad), false);
  assert.ok(hasWidget(run.mock, 'prjCAM_info'));
  run.mock.setStatus('Cameras Camera 1 Connected', 'True');
  await advance(run, 100);
  assert.ok(hasWidget(run.mock, W.dpad));
  assert.equal(run.mock.widgets.get(W.speed), '109');
});

const OPTIONS = (options) => ({ 'Cameras Camera 1 Capabilities Options': options });

test('PTZ detection: Capabilities Options decides, p/t give the D-pad and z gives the zoom buttons', async () => {
  const both = await boot({ status: OPTIONS('ptzf') });
  assert.ok(hasWidget(both.mock, W.dpad));
  assert.ok(hasWidget(both.mock, W.zoomIn));
  await cleanupAll();
  const zoomOnly = await boot({ status: OPTIONS('zf') });
  assert.equal(hasWidget(zoomOnly.mock, W.dpad), false);
  assert.ok(hasWidget(zoomOnly.mock, W.zoomIn));
  assert.ok(hasWidget(zoomOnly.mock, W.zoomOut));
  assert.ok(hasWidget(zoomOnly.mock, W.speed));
  assert.equal(hasWidget(zoomOnly.mock, 'prjCAM_info'), false);
  await press(zoomOnly, W.zoomIn, 'x');
  assert.deepEqual(ramps(zoomOnly.mock), [{ CameraId: 1, Zoom: 'In', ZoomSpeed: 7 }]);
  assertContract(zoomOnly.mock, { prefix: PREFIX });
  await cleanupAll();
  const moveOnly = await boot({ status: OPTIONS('pt') });
  assert.ok(hasWidget(moveOnly.mock, W.dpad));
  assert.equal(hasWidget(moveOnly.mock, W.zoomIn), false);
  assert.equal(hasWidget(moveOnly.mock, W.zoomOut), false);
  await press(moveOnly, W.dpad, 'center');
  assert.deepEqual(resets(moveOnly.mock), [{ CameraId: 1 }]);
});

test('PTZ detection: Options without p, t and z means a fixed camera, even when it reports a position', async () => {
  const run = await boot({ status: OPTIONS('f') });
  assert.ok(hasWidget(run.mock, 'prjCAM_info'));
  assert.equal(hasWidget(run.mock, W.dpad), false);
  assert.equal(hasWidget(run.mock, W.zoomIn), false);
  assertContract(run.mock, { prefix: PREFIX });
});

test('PTZ detection: a camera with Options but without a Position status can move', async () => {
  const run = await boot({ status: { ...OPTIONS('ptz'), 'Cameras Camera 1 Position Pan': undefined } });
  assert.ok(hasWidget(run.mock, W.dpad));
  assert.ok(hasWidget(run.mock, W.zoomIn));
});

test('PTZ detection: where Options cannot be read, a readable Position Pan decides', async () => {
  const run = await boot();
  assert.ok(hasWidget(run.mock, W.dpad));
  assert.ok(hasWidget(run.mock, W.zoomIn));
  assert.ok(logs(run.mock, 'debug').some((l) => JSON.stringify(l.args).includes('Capabilities Options cannot be read')));
});

test('a device without PTZ: the note page, and the panel has no controls and no tracking row', async () => {
  const { mock } = await boot({ profile: 'deskPro' });
  assert.match(xmlOf(mock), /No connected camera can be moved/);
  assert.equal(hasWidget(mock, W.tracking), false);
  assert.equal(hasWidget(mock, W.speed), false);
});

test('two cameras with different abilities: the D-pad moves only the camera that pans, the zoom both', async () => {
  const run = await boot({
    profile: 'codecProDualPtz', overrides: { composite: { enabled: true } },
    status: { 'Cameras Camera 1 Capabilities Options': 'ptzf', 'Cameras Camera 2 Capabilities Options': 'z' }
  });
  widget(run.mock, W.camera, 'released', 'composite');
  await advance(run);
  await press(run, W.dpad, 'left');
  await press(run, W.zoomIn, 'x');
  assert.deepEqual(ramps(run.mock), [
    { CameraId: 1, Pan: 'Left', PanSpeed: 7 }, { CameraId: 1, Zoom: 'In', ZoomSpeed: 7 }, { CameraId: 2, Zoom: 'In', ZoomSpeed: 7 }
  ]);
});
