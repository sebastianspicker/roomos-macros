import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { boot, advance, cleanupAll, press, release, tap, ramps, resets, sources, alerts, logs, W, PREFIX, groupOf, hasWidget, restart, setValues, xmlOf } from './helpers.js';
import { assertContract, assertNoPanelResave, contractChecks } from '../support/contract.js';

afterEach(cleanupAll);

const DUAL = { profile: 'codecProDualPtz' };
// Camera 1 on connector 3 and camera 2 on connector 4
const MAPPED = { ...DUAL, config: { 'Video Input Connector 3 CameraControl CameraId': '1', 'Video Input Connector 4 CameraControl CameraId': '2' } };
const COMPOSITE = { composite: { enabled: true, layout: 'PIP' } };

test('two cameras: the selector lists both, without composite by default', async () => {
  const { mock } = await boot(DUAL);
  assert.deepEqual(groupOf(mock, W.camera), [{ key: '1', name: 'Camera 1' }, { key: '2', name: 'Camera 2' }]);
  assert.equal(mock.widgets.get(W.camera), '1', 'follows MainVideoSource 1');
  assertContract(mock, { prefix: PREFIX });
});

test('the camera selector maps the cameras to the connectors set in the configuration', async () => {
  const { mock } = await boot({ ...MAPPED, status: { 'Video Input MainVideoSource': '3' } });
  assert.equal(mock.widgets.get(W.camera), '1');
  assert.equal(logs(mock, 'warn').length, 0);
  const run = await boot({ ...MAPPED, status: { 'Video Input MainVideoSource': '3' } });
  await tap(run, W.camera, '2');
  assert.deepEqual(sources(run.mock), [{ ConnectorId: 4 }]);
  // the widget shows what was pressed, the status of the device is the same, so nothing is written
  assert.equal(setValues(run.mock, W.camera).length, 1);
  run.mock.setStatus('Video Input MainVideoSource', '3');
  await advance(run);
  assert.equal(run.mock.widgets.get(W.camera), '1');
});

test('without CameraControl CameraId the connector is the camera id (debug log)', async () => {
  const run = await boot(DUAL);
  await tap(run, W.camera, '2');
  assert.deepEqual(sources(run.mock), [{ ConnectorId: 2 }]);
  assert.ok(logs(run.mock, 'debug').some((l) => JSON.stringify(l.args).includes('connector 1 is used for camera 1')));
});

test('only one of the cameras has a configured connector: the other falls back to its own id', async () => {
  const run = await boot({ ...DUAL, config: { 'Video Input Connector 5 CameraControl CameraId': '2' } });
  await tap(run, W.camera, '2');
  await tap(run, W.camera, '1');
  assert.deepEqual(sources(run.mock), [{ ConnectorId: 5 }, { ConnectorId: 1 }]);
});

test('the selection follows Status Video Input MainVideoSource; an unknown source unsets it', async () => {
  const run = await boot(MAPPED);
  run.mock.setStatus('Video Input MainVideoSource', '4');
  await advance(run);
  assert.equal(run.mock.widgets.get(W.camera), '2');
  run.mock.setStatus('Video Input MainVideoSource', '3');
  await advance(run);
  assert.equal(run.mock.widgets.get(W.camera), '1');
  run.mock.setStatus('Video Input MainVideoSource', '7');
  await advance(run);
  assert.equal(run.mock.widgets.has(W.camera), false);
  assertContract(run.mock, { prefix: PREFIX });
});

test('the D-pad moves the selected camera only, also after the source changed from outside', async () => {
  const run = await boot(MAPPED);
  run.mock.setStatus('Video Input MainVideoSource', '4');
  await advance(run);
  await press(run, W.dpad, 'left');
  await release(run, W.dpad, 'left');
  assert.deepEqual(ramps(run.mock), [{ CameraId: 2, Pan: 'Left', PanSpeed: 7 }, { CameraId: 2, Pan: 'Stop' }]);
});

test('a source that is no camera: the D-pad keeps the last camera, the selector shows nothing', async () => {
  const run = await boot(MAPPED);
  await tap(run, W.camera, '2');
  run.mock.setStatus('Video Input MainVideoSource', '7');
  await advance(run);
  await press(run, W.dpad, 'up');
  assert.deepEqual(ramps(run.mock), [{ CameraId: 2, Tilt: 'Up', TiltSpeed: 7 }]);
  assert.equal(run.mock.widgets.has(W.camera), false);
});

test('composite: offered with two cameras, sends both connectors with the layout', async () => {
  const run = await boot({ ...MAPPED, overrides: COMPOSITE });
  assert.deepEqual(groupOf(run.mock, W.camera).map((o) => o.key), ['1', '2', 'composite']);
  await tap(run, W.camera, 'composite');
  assert.deepEqual(sources(run.mock), [{ ConnectorId: [3, 4], Layout: 'PIP' }]);
  assert.equal(setValues(run.mock, W.camera).length, 0, 'the pressed widget is not written (MainVideoSource 1 is no camera here)');
  // a device that reports only one connector of the composite: the composite stays selected
  run.mock.setStatus('Video Input MainVideoSource', '3');
  await advance(run);
  assert.equal(setValues(run.mock, W.camera).length, 0);
  assert.equal(run.mock.widgets.has(W.camera), false);
  // only another source makes the selector follow
  run.mock.setStatus('Video Input MainVideoSource', '7');
  await advance(run);
  run.mock.setStatus('Video Input MainVideoSource', '3');
  await advance(run);
  assert.equal(run.mock.widgets.get(W.camera), '1');
  run.mock.setStatus('Video Input MainVideoSource', '3,4');
  await advance(run);
  assert.equal(run.mock.widgets.get(W.camera), 'composite');
  assertContract(run.mock, { prefix: PREFIX });
});

test('composite uses the layout Equal by default', async () => {
  const run = await boot({ ...DUAL, overrides: { composite: { enabled: true } } });
  await tap(run, W.camera, 'composite');
  assert.deepEqual(sources(run.mock), [{ ConnectorId: [1, 2], Layout: 'Equal' }]);
});

test('composite: a layout that the command does not list is left out with a warning', async () => {
  const docs = { 'Command Video Input SetMainVideoSource': { Layout: { ValueSpace: { type: 'Literal', Value: ['Equal', 'PIP'] } } } };
  const run = await boot({ ...DUAL, docs, overrides: { composite: { enabled: true, layout: 'Mosaic' } } });
  await tap(run, W.camera, 'composite');
  assert.deepEqual(sources(run.mock), [{ ConnectorId: [1, 2] }]);
  assert.equal(logs(run.mock, 'warn').length, 1);
  assert.match(JSON.stringify(logs(run.mock, 'warn')[0].args), /Mosaic/);
});

test('composite: a layout that the command lists is sent', async () => {
  const docs = { 'Command Video Input SetMainVideoSource': { Layout: { ValueSpace: { type: 'Literal', Value: ['Equal', 'PIP'] } } } };
  const run = await boot({ ...DUAL, docs, overrides: COMPOSITE });
  await tap(run, W.camera, 'composite');
  assert.deepEqual(sources(run.mock), [{ ConnectorId: [1, 2], Layout: 'PIP' }]);
  assertContract(run.mock, { prefix: PREFIX });
});

test('composite: the D-pad moves both cameras in every direction', async () => {
  const run = await boot({ ...MAPPED, overrides: COMPOSITE });
  await tap(run, W.camera, 'composite');
  const directions = {
    up: { Tilt: 'Up', TiltSpeed: 7, stop: { Tilt: 'Stop' } },
    down: { Tilt: 'Down', TiltSpeed: 7, stop: { Tilt: 'Stop' } },
    left: { Pan: 'Left', PanSpeed: 7, stop: { Pan: 'Stop' } },
    right: { Pan: 'Right', PanSpeed: 7, stop: { Pan: 'Stop' } }
  };
  for (const [direction, { stop, ...params }] of Object.entries(directions)) {
    const before = ramps(run.mock).length;
    await press(run, W.dpad, direction);
    await release(run, W.dpad, direction);
    assert.deepEqual(ramps(run.mock).slice(before), [
      { CameraId: 1, ...params }, { CameraId: 2, ...params }, { CameraId: 1, ...stop }, { CameraId: 2, ...stop }
    ], direction);
  }
});

test('composite: center and zoom apply to both cameras', async () => {
  const run = await boot({ ...MAPPED, overrides: COMPOSITE });
  await tap(run, W.camera, 'composite');
  await press(run, W.dpad, 'center');
  assert.deepEqual(resets(run.mock), [{ CameraId: 1 }, { CameraId: 2 }]);
  await tap(run, W.zoomIn, 'x');
  assert.deepEqual(ramps(run.mock), [
    { CameraId: 1, Zoom: 'In', ZoomSpeed: 7 }, { CameraId: 2, Zoom: 'In', ZoomSpeed: 7 },
    { CameraId: 1, Zoom: 'Stop' }, { CameraId: 2, Zoom: 'Stop' }
  ]);
});

test('a single camera: center resets that camera only', async () => {
  const run = await boot(MAPPED);
  await tap(run, W.camera, '1');
  await press(run, W.dpad, 'center');
  assert.deepEqual(resets(run.mock), [{ CameraId: 1 }]);
});

test('a camera that disconnects at runtime leaves the selector, and the panel has no selector with one camera left', async () => {
  const run = await boot({ ...DUAL, overrides: COMPOSITE });
  assert.ok(hasWidget(run.mock, W.camera));
  run.mock.setStatus('Cameras Camera 2 Connected', 'False');
  await advance(run, 100);
  assert.equal(hasWidget(run.mock, W.camera), false);
  await press(run, W.dpad, 'left');
  assert.deepEqual(ramps(run.mock), [{ CameraId: 1, Pan: 'Left', PanSpeed: 7 }]);
  // (the write of the removed selector widget at the start is history, not a violation)
  assert.deepEqual(contractChecks(run.mock, { prefix: PREFIX }), []);
});

test('a camera that connects at runtime joins the selector', async () => {
  const run = await boot({ ...DUAL, status: { 'Cameras Camera 2 Connected': 'False' } });
  assert.equal(hasWidget(run.mock, W.camera), false);
  run.mock.setStatus('Cameras Camera 2 Connected', 'True');
  await advance(run, 100);
  assert.deepEqual(groupOf(run.mock, W.camera).map((o) => o.key), ['1', '2']);
  assert.equal(run.mock.widgets.get(W.camera), '1');
});

test('camera movement (position) events do not read the cameras again', async () => {
  const run = await boot(DUAL);
  const saves = run.mock.commandsOf('userinterface extensions panel save').length;
  run.mock.setStatus('Cameras Camera 1 Position Pan', '120');
  await advance(run, 100);
  assert.equal(run.mock.commandsOf('userinterface extensions panel save').length, saves);
});

test('a second tap during a source switch is ignored', async () => {
  const run = await boot(DUAL);
  const hold = run.mock.hold('video input setmainvideosource');
  widget2(run, '2');
  await advance(run);
  widget2(run, '1');
  await advance(run);
  assert.equal(hold.arrivals, 1, 'only the first tap reached the device');
  hold.release();
  await advance(run);
  assert.deepEqual(sources(run.mock), [{ ConnectorId: 2 }]);
  // the next tap works again
  await tap(run, W.camera, '1');
  assert.deepEqual(sources(run.mock), [{ ConnectorId: 2 }, { ConnectorId: 1 }]);
});

test('ramps are not blocked while a source switch is in flight', async () => {
  const run = await boot(DUAL);
  const hold = run.mock.hold('video input setmainvideosource');
  widget2(run, '2');
  await advance(run);
  await press(run, W.dpad, 'up');
  assert.equal(ramps(run.mock).length, 1);
  hold.release();
  await advance(run);
});

test('a failed source switch shows an alert and the real source again', async () => {
  const run = await boot(DUAL);
  run.mock.failCommand('video input setmainvideosource', new Error('no'), { times: 1 });
  await tap(run, W.camera, '2');
  assert.equal(alerts(run.mock).length, 1);
  assert.equal(run.mock.widgets.get(W.camera), '1');
  await tap(run, W.camera, '2');
  assert.deepEqual(sources(run.mock), [{ ConnectorId: 2 }, { ConnectorId: 2 }]);
  run.mock.setStatus('Video Input MainVideoSource', '1');
  await advance(run);
  assertContract(run.mock, { prefix: PREFIX, allowLogs: ['SetMainVideoSource'] });
});

test('a restart keeps the panel and syncs the selector again', async () => {
  const first = await boot({ ...MAPPED, status: { 'Video Input MainVideoSource': '4' } });
  const second = await restart(first);
  assertNoPanelResave(first.mock, second.mock);
  assert.equal(second.mock.widgets.get(W.camera), '2');
  assertContract(second.mock, { prefix: PREFIX });
});

const SOURCES_SWAPPED = { 'Video Input Source 1 ConnectorId': '2', 'Video Input Source 2 ConnectorId': '1' };

test('MainVideoSource is a source id: it is mapped to a connector through Status Video Input Source ConnectorId', async () => {
  const run = await boot({ ...DUAL, status: SOURCES_SWAPPED });
  // source 1 is on connector 2, which is camera 2
  assert.equal(run.mock.widgets.get(W.camera), '2');
  await press(run, W.dpad, 'left');
  assert.deepEqual(ramps(run.mock), [{ CameraId: 2, Pan: 'Left', PanSpeed: 7 }]);
  await release(run, W.dpad, 'left');
  run.mock.setStatus('Video Input MainVideoSource', '2');
  await advance(run);
  assert.equal(run.mock.widgets.get(W.camera), '1');
  // the mapping is followed live
  run.mock.setStatus('Video Input Source 2 ConnectorId', '5');
  await advance(run, 100);
  assert.equal(run.mock.widgets.has(W.camera), false, 'source 2 is on connector 5 now: no camera');
  run.mock.setStatus('Video Input Source 2 ConnectorId', '2');
  await advance(run, 100);
  assert.equal(run.mock.widgets.get(W.camera), '2');
  assertContract(run.mock, { prefix: PREFIX });
});

test('the commands keep using the connector id', async () => {
  const run = await boot({ ...DUAL, status: SOURCES_SWAPPED });
  await tap(run, W.camera, '1');
  assert.deepEqual(sources(run.mock), [{ ConnectorId: 1 }]);
});

test('without Status Video Input Source the source id is the connector id (debug log)', async () => {
  const run = await boot({ ...DUAL, status: { 'Video Input MainVideoSource': '2' } });
  assert.equal(run.mock.widgets.get(W.camera), '2');
  assert.ok(logs(run.mock, 'debug').some((l) => JSON.stringify(l.args).includes('Status Video Input Source cannot be read')));
  assertContract(run.mock, { prefix: PREFIX });
});

test('MainVideoSource as a number, a list, a text with a comma or an object does not break the selector', async () => {
  const run = await boot({ ...DUAL, overrides: COMPOSITE });
  const shows = async (value, expected) => {
    run.mock.setStatus('Video Input MainVideoSource', '7');
    await advance(run, 10);
    run.mock.setStatus('Video Input MainVideoSource', value);
    await advance(run, 10);
    assert.equal(run.mock.widgets.get(W.camera), expected, JSON.stringify(value));
  };
  await shows(2, '2');
  await shows(['1', '2'], 'composite');
  await shows([2], '2');
  await shows('1, 2', 'composite');
  await shows('2;1', 'composite');
  await shows({ SourceId: '2' }, '2');
  await shows({ id: 1 }, '1');
  await shows(['2', { value: '1' }], 'composite');
  run.mock.setStatus('Video Input MainVideoSource', {});
  await advance(run, 10);
  assert.equal(run.mock.widgets.has(W.camera), false);
  run.mock.setStatus('Video Input MainVideoSource', []);
  await advance(run, 10);
  assert.equal(run.mock.widgets.has(W.camera), false);
  assertContract(run.mock, { prefix: PREFIX });
});

test('composite reported as one source: the composite stays selected and the D-pad moves both cameras', async () => {
  const run = await boot({ ...DUAL, overrides: COMPOSITE });
  await tap(run, W.camera, 'composite');
  const written = setValues(run.mock, W.camera).length;
  run.mock.setStatus('Video Input MainVideoSource', '1');
  await advance(run);
  assert.equal(setValues(run.mock, W.camera).length, written, 'camera 1 is not written to the selector');
  await press(run, W.dpad, 'up');
  assert.deepEqual(ramps(run.mock), [{ CameraId: 1, Tilt: 'Up', TiltSpeed: 7 }, { CameraId: 2, Tilt: 'Up', TiltSpeed: 7 }]);
  await release(run, W.dpad, 'up');
  // another source is reported: the target follows it
  run.mock.setStatus('Video Input MainVideoSource', '7');
  await advance(run);
  run.mock.setStatus('Video Input MainVideoSource', '1');
  await advance(run);
  assert.equal(run.mock.widgets.get(W.camera), '1');
  await press(run, W.dpad, 'down');
  assert.deepEqual(ramps(run.mock).slice(4), [{ CameraId: 1, Tilt: 'Down', TiltSpeed: 7 }]);
});

test('a selection of a single camera is not mistaken for the composite', async () => {
  const run = await boot({ ...DUAL, overrides: COMPOSITE });
  await tap(run, W.camera, 'composite');
  await tap(run, W.camera, '1');
  run.mock.setStatus('Video Input MainVideoSource', '1');
  await advance(run);
  await press(run, W.dpad, 'left');
  assert.deepEqual(ramps(run.mock), [{ CameraId: 1, Pan: 'Left', PanSpeed: 7 }]);
});

test('a camera whose fallback connector belongs to another camera is not offered, and it is logged', async () => {
  // camera 1 is on connector 2, so connector 2 is not the connector of camera 2
  const run = await boot({ ...DUAL, overrides: COMPOSITE, config: { 'Video Input Connector 2 CameraControl CameraId': '1' } });
  assert.equal(hasWidget(run.mock, W.camera), false, 'one camera that can be selected: no selector, no composite');
  assert.ok(hasWidget(run.mock, W.dpad));
  assert.ok(logs(run.mock, 'warn').some((l) => JSON.stringify(l.args).includes('Camera 2 has no connector')));
  await press(run, W.dpad, 'left');
  assert.deepEqual(ramps(run.mock), [{ CameraId: 1, Pan: 'Left', PanSpeed: 7 }]);
  assert.doesNotMatch(xmlOf(run.mock), /composite/);
  assertContract(run.mock, { prefix: PREFIX, allowLogs: ['Camera 2 has no connector'] });
});

test('a duplicate CameraId: the lowest connector wins, with a warning', async () => {
  const run = await boot({ ...DUAL, config: { 'Video Input Connector 4 CameraControl CameraId': '1', 'Video Input Connector 3 CameraControl CameraId': '1' } });
  assert.ok(logs(run.mock, 'warn').some((l) => JSON.stringify(l.args).includes('CameraId 1 is set on the connectors 3 and 4')));
  await tap(run, W.camera, '1');
  assert.deepEqual(sources(run.mock), [{ ConnectorId: 3 }]);
  assertContract(run.mock, { prefix: PREFIX, allowLogs: ['CameraId 1 is set on the connectors 3 and 4'] });
});

test('the composite never sends the same connector twice', async () => {
  const run = await boot({ ...DUAL, overrides: COMPOSITE, config: { 'Video Input Connector 1 CameraControl CameraId': '2' } });
  // camera 2 is on connector 1; camera 1 falls back to connector 1, which belongs to camera 2: only one camera can be selected
  assert.equal(hasWidget(run.mock, W.camera), false);
  assert.deepEqual(sources(run.mock), []);
  assertContract(run.mock, { prefix: PREFIX, allowLogs: ['Camera 1 has no connector'] });
});

function widget2(run, key) {
  run.mock.emit('UserInterface Extensions Widget Action', { WidgetId: W.camera, Type: 'released', Value: key });
}
