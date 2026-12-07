import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { boot, advance, cleanupAll, press, tap, pageOpened, pageClosed, visit, W, PREFIX, NAME, PAGE_PRESETS, PAGE_CONTROL, groupOf, alerts, logs, hasPage, xmlOf, setValues } from './helpers.js';
import { bootMacro } from '../support/macro-harness.js';
import { assertContract } from '../support/contract.js';

afterEach(cleanupAll);

const activations = (mock) => mock.recordsOf('camera preset activate').map((r) => r.args);
const LABELS = { presetLabels: { 1: { en: 'Everybody', de: 'Alle' }, 2: { en: 'Lectern' } } };

test('the presets page lists the presets of the device with their names; selecting one activates it', async () => {
  const run = await boot({ profile: 'codecProDualPtz' });
  assert.deepEqual(groupOf(run.mock, W.presets), [{ key: '1', name: 'Podium' }, { key: '2', name: 'Audience' }]);
  await tap(run, W.presets, '2');
  assert.deepEqual(activations(run.mock), [{ PresetId: 2 }]);
  assertContract(run.mock, { prefix: PREFIX });
});

test('labels from the configuration win, per language; missing ones fall back to the name of the device', async () => {
  const en = await boot({ profile: 'codecProDualPtz', overrides: LABELS });
  assert.deepEqual(groupOf(en.mock, W.presets), [{ key: '1', name: 'Everybody' }, { key: '2', name: 'Lectern' }]);
  await cleanupAll();
  const de = await boot({ profile: 'codecProDualPtz', overrides: LABELS, config: { 'UserInterface Language': 'German' } });
  assert.deepEqual(groupOf(de.mock, W.presets), [{ key: '1', name: 'Alle' }, { key: '2', name: 'Audience' }]);
});

test('the language change at runtime renames the presets', async () => {
  const run = await boot({ overrides: LABELS });
  assert.deepEqual(groupOf(run.mock, W.presets), [{ key: '1', name: 'Everybody' }]);
  run.mock.setConfig('UserInterface Language', 'German');
  await advance(run, 100);
  assert.deepEqual(groupOf(run.mock, W.presets), [{ key: '1', name: 'Alle' }]);
  assert.match(xmlOf(run.mock), /<Name>Kamera<\/Name>/);
});

test('a preset without a name shows Preset <id>', async () => {
  const run = await boot();
  run.mock.cameraPresets.push({ PresetId: '4', Name: '', CameraId: '1' });
  await visit(run, PAGE_PRESETS);
  assert.deepEqual(groupOf(run.mock, W.presets).map((o) => o.name), ['Whole room', 'Preset 4']);
});

test('the last activated preset is highlighted', async () => {
  const run = await boot({ profile: 'codecProDualPtz' });
  assert.equal(run.mock.widgets.has(W.presets), false);
  await tap(run, W.presets, '1');
  // the pressed button shows itself; a rebuild or a restart of the widget values must write it
  await visit(run, PAGE_PRESETS);
  assert.equal(run.mock.widgets.has(W.presets), false);
  run.mock.cameraPresets.push({ PresetId: '3', Name: 'Third', CameraId: '1' });
  await visit(run, PAGE_PRESETS);
  assert.equal(run.mock.widgets.get(W.presets), '1', 'written again after the panel was saved with the new list');
});

test('the highlight is cleared by a manual move, and by choosing another preset', async () => {
  const run = await boot({ profile: 'codecProDualPtz' });
  run.mock.cameraPresets.push({ PresetId: '3', Name: 'Third', CameraId: '1' });
  await tap(run, W.presets, '1');
  await visit(run, PAGE_PRESETS);
  assert.equal(run.mock.widgets.get(W.presets), '1');
  await press(run, W.dpad, 'left');
  assert.equal(run.mock.widgets.has(W.presets), false, 'cleared by the D-pad');
  await tap(run, W.presets, '2');
  run.mock.cameraPresets.push({ PresetId: '4', Name: 'Fourth', CameraId: '1' });
  await visit(run, PAGE_PRESETS);
  assert.equal(run.mock.widgets.get(W.presets), '2');
  await tap(run, W.zoomIn, 'x');
  assert.equal(run.mock.widgets.has(W.presets), false, 'cleared by the zoom');
  await tap(run, W.presets, '3');
  await press(run, W.dpad, 'center');
  assert.equal(run.mock.widgets.has(W.presets), false, 'cleared by center');
});

test('the list is read again when a page of the panel opens', async () => {
  const run = await boot();
  assert.equal(groupOf(run.mock, W.presets).length, 1);
  run.mock.cameraPresets.push({ PresetId: '2', Name: 'New one', CameraId: '1' });
  pageOpened(run.mock, 'prjCAM_something_else');
  await advance(run, 100);
  assert.equal(groupOf(run.mock, W.presets).length, 1, 'a page of another macro does not count');
  await visit(run, PAGE_PRESETS);
  assert.deepEqual(groupOf(run.mock, W.presets).map((o) => o.name), ['Whole room', 'New one']);
  run.mock.cameraPresets.length = 0;
  await visit(run, PAGE_CONTROL);
  assert.equal(hasPage(run.mock, PAGE_PRESETS), false, 'no presets, no page');
  assert.equal(hasPage(run.mock, PAGE_CONTROL), true);
});

test('Event Camera PresetListUpdated reads the list again; an unchanged list does not save the panel', async () => {
  const run = await boot();
  const saves = () => run.mock.commandsOf('userinterface extensions panel save').length;
  const before = saves();
  run.mock.emit('Camera PresetListUpdated', {});
  await advance(run, 100);
  assert.equal(saves(), before);
  run.mock.cameraPresets.push({ PresetId: '2', Name: 'Stored on the device', CameraId: '1' });
  run.mock.emit('Camera PresetListUpdated', {});
  await advance(run, 100);
  assert.equal(saves(), before + 1);
  assert.equal(groupOf(run.mock, W.presets).length, 2);
});

test('no presets on the device: no presets page, and one appears when it is stored', async () => {
  const run = await boot({ status: {} });
  run.mock.cameraPresets.length = 0;
  await visit(run, PAGE_CONTROL);
  assert.equal(hasPage(run.mock, PAGE_PRESETS), false);
  run.mock.cameraPresets.push({ PresetId: '1', Name: 'Back', CameraId: '1' });
  run.mock.emit('Camera PresetListUpdated', {});
  await advance(run, 100);
  assert.equal(hasPage(run.mock, PAGE_PRESETS), true);
});

test('at most maxPresets (20) presets are shown, and the cut is logged once', async () => {
  const profile = 'codecProDualPtz';
  const run = await boot({ profile });
  for (let i = 3; i <= 25; i++) run.mock.cameraPresets.push({ PresetId: String(i), Name: `P${i}`, CameraId: '1' });
  await visit(run, PAGE_PRESETS);
  await visit(run, PAGE_PRESETS);
  assert.equal(groupOf(run.mock, W.presets).length, 20);
  assert.equal(logs(run.mock, 'warn').length, 1);
  assert.match(JSON.stringify(logs(run.mock, 'warn')[0].args), /25 camera presets, only the first 20/);
  assertContract(run.mock, { prefix: PREFIX, allowLogs: ['only the first 20'] });
});

test('maxPresets is configurable', async () => {
  const run = await boot({ profile: 'codecProDualPtz', overrides: { maxPresets: 1 } });
  assert.deepEqual(groupOf(run.mock, W.presets).map((o) => o.key), ['1']);
  assertContract(run.mock, { prefix: PREFIX, allowLogs: ['only the first 1'] });
});

test('a failed Activate shows an alert, takes the highlight back and reads the list again', async () => {
  const run = await boot({ profile: 'codecProDualPtz' });
  run.mock.failCommand('camera preset activate', new Error('gone'), { times: 1 });
  run.mock.cameraPresets.splice(1, 1);
  await tap(run, W.presets, '2');
  assert.equal(alerts(run.mock).length, 1);
  assert.match(alerts(run.mock)[0].args.Text, /Audience/);
  assert.equal(run.mock.widgets.has(W.presets), false);
  assert.deepEqual(groupOf(run.mock, W.presets), [{ key: '1', name: 'Podium' }], 'the list was read again');
  assertContract(run.mock, { prefix: PREFIX, allowLogs: ['Camera Preset Activate'] });
});

test('a second tap while a preset is being activated is ignored', async () => {
  const run = await boot({ profile: 'codecProDualPtz' });
  const hold = run.mock.hold('camera preset activate');
  run.mock.emit('UserInterface Extensions Widget Action', { WidgetId: W.presets, Type: 'released', Value: '1' });
  await advance(run);
  run.mock.emit('UserInterface Extensions Widget Action', { WidgetId: W.presets, Type: 'released', Value: '2' });
  await advance(run);
  assert.equal(hold.arrivals, 1);
  hold.release();
  await advance(run);
  assert.deepEqual(activations(run.mock), [{ PresetId: 1 }]);
});

test('a tap on a source switch while a preset is being activated is ignored', async () => {
  const run = await boot({ profile: 'codecProDualPtz' });
  const hold = run.mock.hold('camera preset activate');
  run.mock.emit('UserInterface Extensions Widget Action', { WidgetId: W.presets, Type: 'released', Value: '1' });
  await advance(run);
  run.mock.emit('UserInterface Extensions Widget Action', { WidgetId: W.camera, Type: 'released', Value: '2' });
  await advance(run);
  assert.equal(run.mock.commandsOf('video input setmainvideosource').length, 0);
  hold.release();
  await advance(run);
});

const saves = (mock) => mock.commandsOf('userinterface extensions panel save').length;
const removePreset = (mock, id) => { mock.cameraPresets = mock.cameraPresets.filter((p) => p.PresetId !== id); };
const german = (run) => run.mock.setConfig('UserInterface Language', 'German');

test('a preset that is removed on the device while it is highlighted loses the highlight, also after the panel is saved again', async () => {
  const run = await boot({ profile: 'codecProDualPtz' });
  await tap(run, W.presets, '2');
  pageOpened(run.mock, 'prjCAM_something_else');
  removePreset(run.mock, '2');
  run.mock.emit('Camera PresetListUpdated', {});
  await advance(run, 100);
  assert.deepEqual(groupOf(run.mock, W.presets), [{ key: '1', name: 'Podium' }]);
  assert.equal(run.mock.widgets.has(W.presets), false, 'the highlight is gone');
  german(run);
  await advance(run, 100);
  assert.equal(run.mock.widgets.has(W.presets), false, 'and does not come back with the next panel');
  assertContract(run.mock, { prefix: PREFIX });
});

test('a preset that is removed while its Activate is in flight gets no highlight', async () => {
  // Activate works on the device, the list shows the preset gone by the time the answer arrives
  const run = await boot({
    profile: 'codecProDualPtz',
    extraCommands: { 'camera preset activate': (args, _body, { mock }) => { mock.records.push({ kind: 'camera preset activate', args }); return {}; } }
  });
  const hold = run.mock.hold('camera preset activate');
  run.mock.emit('UserInterface Extensions Widget Action', { WidgetId: W.presets, Type: 'released', Value: '2' });
  await advance(run);
  assert.equal(hold.arrivals, 1);
  removePreset(run.mock, '2');
  run.mock.emit('Camera PresetListUpdated', {});
  await advance(run, 100);
  assert.deepEqual(groupOf(run.mock, W.presets), [{ key: '1', name: 'Podium' }]);
  hold.release();
  await advance(run, 100);
  assert.deepEqual(activations(run.mock), [{ PresetId: 2 }]);
  german(run);
  await advance(run, 100);
  assert.equal(run.mock.widgets.has(W.presets), false, 'no highlight for a preset that is not in the list');
  assert.equal(alerts(run.mock).length, 0);
  assertContract(run.mock, { prefix: PREFIX });
});

test('reads of the preset list run one at a time; the newest read wins even when the answers come late', async () => {
  const waiting = [];
  let manual = false;
  const run = await boot({
    profile: 'codecProDualPtz',
    extraCommands: {
      'camera preset list': (_args, _body, { mock }) => {
        const snapshot = mock.cameraPresets.map((preset) => ({ ...preset }));
        return manual ? new Promise((resolve) => waiting.push(() => resolve({ Preset: snapshot }))) : { Preset: snapshot };
      }
    }
  });
  manual = true;
  run.mock.cameraPresets.push({ PresetId: '3', Name: 'Third', CameraId: '1' });
  run.mock.emit('Camera PresetListUpdated', {});
  await advance(run, 100);
  run.mock.cameraPresets.push({ PresetId: '4', Name: 'Fourth', CameraId: '1' });
  run.mock.emit('Camera PresetListUpdated', {});
  await advance(run, 100);
  assert.equal(waiting.length, 1, 'one read in flight, the second request waits');
  waiting.shift()();
  await advance(run, 100);
  assert.equal(waiting.length, 1, 'the newer read starts when the older one is done');
  waiting.shift()();
  await advance(run, 100);
  assert.deepEqual(groupOf(run.mock, W.presets).map((o) => o.key), ['1', '2', '3', '4']);
  assert.equal(waiting.length, 0);
});

test('the panel is not saved while a page of it is open; it is saved when the page closes', async () => {
  const run = await boot({ profile: 'codecProDualPtz' });
  const before = saves(run.mock);
  pageOpened(run.mock, PAGE_PRESETS);
  await advance(run, 100);
  run.mock.cameraPresets.push({ PresetId: '3', Name: 'Third', CameraId: '1' });
  run.mock.emit('Camera PresetListUpdated', {});
  await advance(run, 100);
  german(run);
  await advance(run, 100);
  assert.equal(saves(run.mock), before, 'nothing is saved while the page is open');
  pageClosed(run.mock, PAGE_PRESETS);
  await advance(run, 100);
  assert.equal(saves(run.mock), before + 1, 'one save for both changes');
  assert.deepEqual(groupOf(run.mock, W.presets).map((o) => o.name), ['Podium', 'Audience', 'Third']);
  assert.match(xmlOf(run.mock), /<Name>Kamera<\/Name>/);
  assertContract(run.mock, { prefix: PREFIX });
});

test('a page of another macro opening ends the wait; the close of a page of another macro does not', async () => {
  const run = await boot();
  const before = saves(run.mock);
  pageOpened(run.mock, PAGE_CONTROL);
  run.mock.cameraPresets.push({ PresetId: '2', Name: 'Second', CameraId: '1' });
  run.mock.emit('Camera PresetListUpdated', {});
  await advance(run, 100);
  pageClosed(run.mock, 'other_page');
  await advance(run, 100);
  assert.equal(saves(run.mock), before);
  pageOpened(run.mock, 'other_page');
  await advance(run, 100);
  assert.equal(saves(run.mock), before + 1);
});

test('a preset can be activated while its page is open', async () => {
  const run = await boot({ profile: 'codecProDualPtz' });
  pageOpened(run.mock, PAGE_PRESETS);
  await advance(run, 100);
  await tap(run, W.presets, '1');
  assert.equal(setValues(run.mock, W.presets).length, 0, 'the pressed button shows itself');
  assert.deepEqual(activations(run.mock), [{ PresetId: 1 }]);
});

test('a failed read of the cameras at the start is read again when a page opens', async () => {
  const run = await bootMacro({ name: NAME, profile: 'codecProDualPtz' });
  //the read of Status Cameras Camera fails while the macro starts
  run.mock.failStatus('Cameras Camera');
  await run.mock.loaded;
  await advance(run, 5000);
  assert.equal(groupOf(run.mock, W.camera), undefined,'no camera is offered after the failed read');
  assert.ok(run.mock.logs.some((l) => JSON.stringify(l.args).includes('The cameras cannot be read')));
  //the device answers again
  run.mock.clearFailures();
  pageOpened(run.mock, PAGE_CONTROL);
  await advance(run, 100);
  pageClosed(run.mock, PAGE_CONTROL);
  await advance(run, 100);
  assert.deepEqual(groupOf(run.mock, W.camera), [{ key: '1', name: 'Camera 1' }, { key: '2', name: 'Camera 2' }]);
});
