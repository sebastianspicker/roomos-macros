import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  boot, bootWithPrelude, cleanupAll, spin, writes, shown, xmlOf, hasWidget, rowNames, groupOf, warnings, infoLines, saves, widget, advance,
  W, P, PANEL, PREFIX
} from './helpers.js';
import { assertContract } from '../support/contract.js';
import { integer, literal } from '../../scripts/simulator/devices/common.js';

afterEach(cleanupAll);

test('Room 55: brightness, white balance and gamma with Auto toggles and backlight compensation, no black and white', async () => {
  const { mock } = await boot();
  assert.deepEqual(rowNames(mock), ['Brightness', 'White balance', 'Gamma', 'Backlight compensation', 'Memory 1', 'Memory 2', 'Memory 3', 'Original values']);
  for (const id of [W.brightness, W.brightnessAuto, W.whitebalance, W.whitebalanceAuto, W.gamma, W.gammaAuto, W.backlight]) {
    assert.ok(hasWidget(mock, id), id);
  }
  for (const id of [W.saturation, W.exposure, W.bw, W.camera]) assert.equal(hasWidget(mock, id), false, id);
  assert.match(xmlOf(mock), /<Name>Image<\/Name>/);
  assert.match(xmlOf(mock), /<Location>ControlPanel<\/Location>/);
  assert.match(xmlOf(mock), /<Icon>Lightbulb<\/Icon>/);
  assert.match(xmlOf(mock), /<WidgetId>prjIMG_brightness<\/WidgetId><Type>Spinner<\/Type>/);
  assert.equal(shown(mock, W.brightness), '1');
  assert.equal(shown(mock, W.whitebalance), '1');
  assert.equal(shown(mock, W.gamma), '0');
  assert.equal(shown(mock, W.brightnessAuto), 'on');
  assert.equal(shown(mock, W.backlight), 'off');
  assert.deepEqual(writes(mock), []);
  assertContract(mock, { prefix: PREFIX });
});

test('Desk Pro: saturation and exposure on the paths without an index, black and white, no Auto toggles', async () => {
  const run = await boot({ profile: 'deskPro' });
  assert.deepEqual(rowNames(run.mock), ['Colour', 'Exposure', 'Black and white', 'Memory 1', 'Memory 2', 'Memory 3', 'Original values']);
  assert.equal(shown(run.mock, W.saturation), '0');
  assert.equal(shown(run.mock, W.exposure), '0');
  assert.equal(shown(run.mock, W.bw), 'off');
  assert.equal(hasWidget(run.mock, 'prjIMG_colorsaturation_auto'), false);
  assert.equal(hasWidget(run.mock, W.backlight), false);
  await spin(run, W.exposure);
  assert.deepEqual(writes(run.mock), [[P.exposure, 1]]);
  assertContract(run.mock, { prefix: PREFIX });
});

test('two cameras: a camera selector, the values of the selected camera, writes to its paths', async () => {
  const run = await boot({ profile: 'codecProDualPtz', config: { 'Cameras Camera 2 Brightness DefaultLevel': 9 } });
  assert.deepEqual(groupOf(run.mock, W.camera), [{ key: '1', name: 'Camera 1' }, { key: '2', name: 'Camera 2' }]);
  assert.equal(rowNames(run.mock)[0], 'Camera');
  assert.equal(shown(run.mock, W.camera), '1');
  assert.equal(shown(run.mock, W.brightness), '1');
  widget(run.mock, W.camera, 'pressed', '2');
  widget(run.mock, W.camera, 'released', '2');
  await advance(run, 100);
  assert.equal(shown(run.mock, W.camera), '2');
  assert.equal(shown(run.mock, W.brightness), '9');
  await spin(run, W.brightness);
  assert.deepEqual(writes(run.mock), [['Cameras Camera 2 Brightness Mode', 'Manual'], ['Cameras Camera 2 Brightness DefaultLevel', 10]]);
  assert.equal(run.mock.getConfig(P.brightness), 1);
  // the selector ignores a camera that is not in it
  widget(run.mock, W.camera, 'released', '3');
  await advance(run, 100);
  assert.equal(shown(run.mock, W.camera), '2');
  assertContract(run.mock, { prefix: PREFIX });
});

test('two cameras with config.cameras: only the cameras listed, so no selector', async () => {
  const { mock } = await boot({ profile: 'codecProDualPtz', overrides: { cameras: ['2'] } });
  assert.equal(hasWidget(mock, W.camera), false);
  assert.ok(hasWidget(mock, W.brightness));
  assert.deepEqual(warnings(mock), []);
});

const NO_IMAGE_DOCS = { 'Configuration Cameras Camera ColorSaturation Level': undefined, 'Configuration Cameras Camera ExposureCompensation Level': undefined };

test('a device without image settings saves no panel, logs an info line and removes a panel of an earlier start', async () => {
  const { mock } = await boot({ profile: 'deskPro', docs: NO_IMAGE_DOCS, panels: [{ PanelId: PANEL, Name: 'Image' }] });
  assert.equal(saves(mock).length, 0);
  assert.equal(mock.panels.has(PANEL), false);
  assert.ok(mock.commandsOf('userinterface extensions panel remove').some((c) => c.args.PanelId === PANEL));
  assert.ok(infoLines(mock).some((line) => /No camera has an image setting/.test(line)));
  assert.deepEqual(warnings(mock), []);
  assertContract(mock, { prefix: PREFIX });
});

test('a device without image settings and without an old panel removes nothing', async () => {
  const { mock } = await boot({ profile: 'deskPro', docs: NO_IMAGE_DOCS });
  assert.equal(mock.commandsOf('userinterface extensions panel remove').length, 0);
  assert.equal(saves(mock).length, 0);
});

test('paths: a path of the administrator wins and is used for reads and writes', async () => {
  const run = await boot({
    overrides: { paths: { Whitebalance: 'Cameras Camera {n} Whitebalance Custom' } },
    docs: { 'Configuration Cameras Camera 1 Whitebalance Custom': integer(0, 10) },
    config: { 'Cameras Camera 1 Whitebalance Custom': 5 },
    extraConfigSchema: [[/^Cameras Camera 1 Whitebalance Custom$/i, (v) => Number.isInteger(Number(v))]]
  });
  assert.equal(shown(run.mock, W.whitebalance), '5');
  // no Mode next to the custom path, so no Auto toggle
  assert.equal(hasWidget(run.mock, W.whitebalanceAuto), false);
  await spin(run, W.whitebalance);
  assert.deepEqual(writes(run.mock), [['Cameras Camera 1 Whitebalance Custom', 6]]);
  assert.deepEqual(warnings(run.mock), []);
});

test('paths: a path without a value space is skipped with a warning (no fallback to the paths found on the device)', async () => {
  const { mock } = await boot({ overrides: { paths: { Gamma: 'Cameras Camera {n} Gamma Nowhere' } } });
  assert.equal(hasWidget(mock, W.gamma), false);
  assert.ok(hasWidget(mock, W.brightness));
  assert.deepEqual(warnings(mock), ['paths.Gamma: "Cameras Camera 1 Gamma Nowhere" has no usable value space on this device (xapi.doc), the setting is skipped for camera 1']);
});

test('settings: the subset and the order of config.settings', async () => {
  const { mock } = await boot({ overrides: { settings: ['Backlight', 'Gamma'] } });
  assert.deepEqual(rowNames(mock), ['Backlight compensation', 'Gamma', 'Memory 1', 'Memory 2', 'Memory 3', 'Original values']);
  assert.equal(hasWidget(mock, W.brightness), false);
});

test('the cameras cannot be read: the device counts as one camera and the paths without an index are found', async () => {
  const { mock } = await bootWithPrelude("globalThis.__xapi.failStatus('Cameras Camera');", { profile: 'deskPro' });
  assert.ok(hasWidget(mock, W.saturation));
  assert.equal(shown(mock, W.saturation), '0');
  assert.deepEqual(warnings(mock), ['The cameras cannot be read, the device is treated as one with camera 1']);
});

test('a Literal level steps through its values', async () => {
  const run = await boot({
    profile: 'deskPro',
    docs: { 'Configuration Cameras Camera Brightness': literal('Low', 'Medium', 'High') },
    config: { 'Cameras Camera Brightness': 'Medium' },
    extraConfigSchema: [[/^Cameras Camera Brightness$/i, (v) => ['Low', 'Medium', 'High'].includes(v)]]
  });
  assert.equal(shown(run.mock, W.brightness), 'Medium');
  await spin(run, W.brightness);
  await spin(run, W.brightness);
  assert.equal(writes(run.mock).length, 1, 'no write beyond the last value');
  assert.equal(shown(run.mock, W.brightness), 'High');
  await spin(run, W.brightness, 'decrement');
  await spin(run, W.brightness, 'decrement');
  await spin(run, W.brightness, 'decrement');
  // the third decrement is beyond the first value: no write
  assert.deepEqual(writes(run.mock), [['Cameras Camera Brightness', 'High'], ['Cameras Camera Brightness', 'Medium'], ['Cameras Camera Brightness', 'Low']]);
  assert.equal(shown(run.mock, W.brightness), 'Low');
});

test('paths: an override ending in DefaultLevel finds its Mode', async () => {
  const { mock } = await boot({ overrides: { paths: { Brightness: 'Cameras Camera {n} Brightness DefaultLevel' } } });
  assert.ok(hasWidget(mock, W.brightnessAuto));
  assert.deepEqual(warnings(mock), []);
});

test('paths: a path without {n} while two cameras are in use belongs to the camera of its index, or to the first camera', async () => {
  const custom = {
    docs: { 'Configuration Cameras Camera 2 Whitebalance Custom': integer(0, 10), 'Configuration Cameras Camera Whitebalance Custom': integer(0, 10) },
    config: { 'Cameras Camera 2 Whitebalance Custom': 4, 'Cameras Camera Whitebalance Custom': 6 },
    extraConfigSchema: [[/^Cameras Camera (2 )?Whitebalance Custom$/i, (v) => Number.isInteger(Number(v))]]
  };
  const run = await boot({ profile: 'codecProDualPtz', overrides: { paths: { Whitebalance: 'Cameras Camera 2 Whitebalance Custom' } }, ...custom });
  assert.deepEqual(warnings(run.mock), ['paths.Whitebalance has no {n}, so it is used for camera 2 only; the other cameras use the paths found on the device']);
  assert.equal(shown(run.mock, W.whitebalance), '1', 'camera 1: the path found on the device');
  widget(run.mock, W.camera, 'released', '2');
  await advance(run, 100);
  assert.equal(shown(run.mock, W.whitebalance), '4');
  await spin(run, W.whitebalance);
  assert.deepEqual(writes(run.mock), [['Cameras Camera 2 Whitebalance Custom', 5]]);

  const first = await boot({ profile: 'codecProDualPtz', overrides: { paths: { Whitebalance: 'Cameras Camera Whitebalance Custom' } }, ...custom });
  assert.deepEqual(warnings(first.mock), ['paths.Whitebalance has no {n}, so it is used for camera 1 only; the other cameras use the paths found on the device']);
  assert.equal(shown(first.mock, W.whitebalance), '6');
  widget(first.mock, W.camera, 'released', '2');
  await advance(first, 100);
  assert.equal(shown(first.mock, W.whitebalance), '1', 'camera 2: the path found on the device');
});

test('no connected camera: a panel of an earlier start stays, the cameras are looked for again every 5 minutes', async () => {
  const run = await boot({ status: { 'Cameras Camera 1 Connected': 'False' }, panels: [{ PanelId: PANEL, Name: 'Image' }] });
  assert.deepEqual(warnings(run.mock), ['No camera is connected, the cameras are looked for again in 5 minutes']);
  assert.ok(run.mock.panels.has(PANEL));
  assert.equal(run.mock.commandsOf('userinterface extensions panel remove').length, 0);
  await advance(run, 5 * 60000);
  assert.equal(warnings(run.mock).length, 2);
  run.mock.setStatus('Cameras Camera 1 Connected', 'True');
  await advance(run, 5 * 60000);
  assert.equal(saves(run.mock, PANEL).length, 1, 'the normal start goes on');
  assert.equal(shown(run.mock, W.brightness), '1');
  assert.equal(warnings(run.mock).length, 2);
});

test('no connected camera: after 12 more tries the macro gives up, the panel stays', async () => {
  const run = await boot({ status: { 'Cameras Camera 1 Connected': 'False' }, panels: [{ PanelId: PANEL, Name: 'Image' }] });
  await advance(run, 13 * 5 * 60000);
  const lines = warnings(run.mock);
  assert.equal(lines.filter((line) => /looked for again/.test(line)).length, 12);
  assert.deepEqual(lines.slice(12), ['Still no camera is connected after 12 tries, Image_Tuning stops until the next start']);
  assert.ok(run.mock.panels.has(PANEL));
  assert.equal(saves(run.mock).length, 0);
  const reads = run.mock.activity;
  await advance(run, 60 * 60000);
  assert.equal(run.mock.activity, reads, 'nothing is read any more');
});

// xapi.doc answers "device busy" while globalThis.__docBusy is set
const BUSY_DOC = 'globalThis.__docBusy = true; const __doc = globalThis.__xapi.doc; globalThis.__xapi.doc = (path) => (globalThis.__docBusy ? Promise.reject(new Error("device busy")) : __doc(path));';

test('xapi.doc fails at the start: the panel of an earlier start stays, a warning is logged, the next try builds the panel', async () => {
  const run = await bootWithPrelude(BUSY_DOC, { panels: [{ PanelId: PANEL, Name: 'Image' }] });
  assert.deepEqual(warnings(run.mock), ['xapi.doc does not answer, so the camera settings cannot be looked up; the panel of an earlier start is kept, they are looked up again in 5 minutes']);
  assert.ok(run.mock.panels.has(PANEL));
  assert.equal(run.mock.commandsOf('userinterface extensions panel remove').length, 0);
  assert.equal(saves(run.mock).length, 0);
  globalThis.__docBusy = false;
  await advance(run, 5 * 60000);
  assert.equal(saves(run.mock, PANEL).length, 1, 'the normal start goes on');
  assert.equal(shown(run.mock, W.brightness), '1');
  assert.equal(warnings(run.mock).length, 1);
});

test('xapi.doc fails for good: after 12 more tries the macro gives up and the panel stays', async () => {
  const run = await bootWithPrelude(BUSY_DOC, { panels: [{ PanelId: PANEL, Name: 'Image' }] });
  await advance(run, 13 * 5 * 60000);
  const lines = warnings(run.mock);
  assert.equal(lines.filter((line) => /looked up again/.test(line)).length, 12);
  assert.deepEqual(lines.slice(12), ['xapi.doc still does not answer after 12 tries, Image_Tuning stops until the next start']);
  assert.ok(run.mock.panels.has(PANEL));
  assert.equal(run.mock.commandsOf('userinterface extensions panel remove').length, 0);
  assert.equal(saves(run.mock).length, 0);
});

test('no xapi.doc: no retries, a warning, the panel of an earlier start stays', async () => {
  const run = await bootWithPrelude('globalThis.__xapi.doc = undefined;', { panels: [{ PanelId: PANEL, Name: 'Image' }] });
  await advance(run, 60 * 60000);
  assert.deepEqual(warnings(run.mock), ['xapi.doc is not available, so the camera settings cannot be looked up; Image_Tuning stops until the next start, the panel of an earlier start is kept']);
  assert.ok(run.mock.panels.has(PANEL));
  assert.equal(run.mock.commandsOf('userinterface extensions panel remove').length, 0);
  assert.equal(saves(run.mock).length, 0);
});

test('xapi.doc stops answering during the camera lookup: a camera-less result does not remove the panel', async () => {
  const prelude = 'const __doc = globalThis.__xapi.doc; let __calls = 0; globalThis.__xapi.doc = (path) => (String(path) === "Configuration Audio DefaultVolume" && ++__calls > 1 ? Promise.reject(new Error("device busy")) : __doc(path));';
  const run = await bootWithPrelude(prelude, { profile: 'deskPro', docs: NO_IMAGE_DOCS, panels: [{ PanelId: PANEL, Name: 'Image' }] });
  assert.ok(run.mock.panels.has(PANEL));
  assert.equal(run.mock.commandsOf('userinterface extensions panel remove').length, 0);
  assert.equal(warnings(run.mock).length, 1);
  assert.match(warnings(run.mock)[0], /^xapi\.doc does not answer/);
});

test('a second camera that is connected after the start gets on the panel, with its own baseline and looks', async () => {
  const looks = [{ name: { en: 'Bright', de: 'Hell' }, values: { Brightness: 12 } }];
  const run = await boot({ profile: 'codecProDualPtz', overrides: { looks }, status: { 'Cameras Camera 2 Connected': 'False' }, config: { 'Cameras Camera 2 Brightness DefaultLevel': 9 } });
  assert.equal(hasWidget(run.mock, W.camera), false);
  run.mock.setStatus('Cameras Camera 2 Connected', 'True');
  await advance(run, 6000);
  assert.deepEqual(groupOf(run.mock, W.camera).map(({ key }) => key), ['1', '2']);
  widget(run.mock, W.camera, 'released', '2');
  await advance(run, 100);
  assert.equal(shown(run.mock, W.brightness), '9');
  widget(run.mock, 'prjIMG_look_a1', 'clicked', '');
  await advance(run, 100);
  assert.equal(run.mock.getConfig('Cameras Camera 2 Brightness DefaultLevel'), 12);
  widget(run.mock, W.reset, 'clicked', '');
  await advance(run, 100);
  assert.equal(run.mock.getConfig('Cameras Camera 2 Brightness DefaultLevel'), 9);
  assert.equal(run.mock.getConfig(P.brightness), 1, 'camera 1 is not touched');
});

const SECOND_LATE = { profile: 'codecProDualPtz', status: { 'Cameras Camera 2 Connected': 'False' } };
const cameraOptions = (mock) => groupOf(mock, W.camera).map(({ key }) => key);

test('two looks at the same time add a new camera once', async () => {
  const run = await boot(SECOND_LATE);
  await advance(run, 6000);
  //the lookup of the settings is slow
  const { doc } = run.mock;
  run.mock.doc = (path) => new Promise((resolve) => setTimeout(resolve, 2000)).then(() => doc.call(run.mock, path));
  run.mock.setStatus('Cameras Camera 2 Connected', 'True');
  await advance(run, 6000);
  run.mock.setStatus('Cameras Camera 2 SignalStatus', 'OK');
  await advance(run, 120000);
  assert.deepEqual(cameraOptions(run.mock), ['1', '2']);
});

test('a camera that is connected between the first look and the listener is found without another event', async () => {
  //no event reaches the listener at all, so only the look after the start can find the camera
  const run = await bootWithPrelude(`{
    const mock = globalThis.__xapi;
    mock.failRegistration('Cameras Camera');
    const { push } = mock.commands;
    mock.commands.push = function (command) {
      if (command.key === 'macros macro save' && String(command.body).includes('baseline') && mock.getStatus('Cameras Camera 2 Connected') === 'False') {
        mock.setStatus('Cameras Camera 2 Connected', 'True');
      }
      return push.call(this, command);
    };
  }`, SECOND_LATE);
  await advance(run, 10000);
  assert.deepEqual(cameraOptions(run.mock), ['1', '2']);
});

test('a later look that cannot read the cameras adds none', async () => {
  const run = await boot({ ...SECOND_LATE, overrides: { cameras: ['1', '2'] } });
  await advance(run, 6000);
  run.mock.failStatus('Cameras Camera');
  run.mock.setStatus('Cameras Camera 1 SignalStatus', 'OK');
  await advance(run, 10000);
  assert.equal(infoLines(run.mock).some((line) => /was connected/.test(line)), false);
  assert.equal(hasWidget(run.mock, W.camera), false);
});
