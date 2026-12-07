import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { boot, advance, cleanupAll, setValues, keys, xmlOf, W, PREFIX } from './helpers.js';
import { widget } from '../support/macro-harness.js';
import { assertContract } from '../support/contract.js';

afterEach(cleanupAll);

// The conversion of the slider (0..255) for the range 0..100
const toSlider = (level) => Math.round(level / 100 * 255);
const fromSlider = (value) => Math.round(value / 255 * 100);

const volumeSets = (mock) => mock.commandsOf('audio volume set');

test('dragging the slider sends throttled Set commands: the first at once, then the last value', async () => {
  const run = await boot();
  const drag = ['10', '60', '120', '180', '200'];
  for (const value of drag) {
    widget(run.mock, W.volume, 'changed', value);
  }
  await advance(run, 0);
  assert.equal(volumeSets(run.mock).length, 1, 'leading call');
  assert.deepEqual(volumeSets(run.mock)[0].args, { Level: fromSlider(10) });
  await advance(run, 1000);
  assert.equal(volumeSets(run.mock).length, 2, 'trailing call');
  assert.deepEqual(volumeSets(run.mock)[1].args, { Level: fromSlider(200) });
  assert.equal(run.mock.getStatus('Audio Volume'), String(fromSlider(200)));
  assertContract(run.mock, { prefix: PREFIX });
});

test('the text next to the slider follows the drag', async () => {
  const run = await boot();
  widget(run.mock, W.volume, 'changed', '255');
  await advance(run);
  assert.equal(run.mock.widgets.get(W.volumeText), '100');
  widget(run.mock, W.volume, 'changed', '0');
  await advance(run, 500);
  assert.equal(run.mock.widgets.get(W.volumeText), '0');
});

test('feedback of the device during the drag does not move the slider back', async () => {
  const run = await boot();
  const before = setValues(run.mock, W.volume).length;
  widget(run.mock, W.volume, 'changed', '200');
  run.mock.setStatus('Audio Volume', '20');
  await advance(run, 300);
  widget(run.mock, W.volume, 'changed', '220');
  run.mock.setStatus('Audio Volume', '25');
  await advance(run, 300);
  assert.equal(setValues(run.mock, W.volume).length, before, 'the slider was not written during the drag');
  assert.equal(run.mock.widgets.get(W.volumeText), String(fromSlider(220)), 'the text shows the finger');
  widget(run.mock, W.volume, 'released', '220');
  await advance(run, 3000);
  //A change from outside after the drag is shown again
  run.mock.setStatus('Audio Volume', '40');
  await advance(run);
  assert.equal(run.mock.widgets.get(W.volume), String(toSlider(40)));
  assert.equal(run.mock.widgets.get(W.volumeText), '40');
});

test('volumeRange narrows the slider', async () => {
  const { mock } = await boot({ overrides: { volumeRange: { min: 20, max: 80 } }, status: { 'Audio Volume': '20' } });
  assert.equal(mock.widgets.get(W.volume), '0');
  assert.equal(mock.widgets.get(W.volumeText), '20');
});

test('selfview: off, pip and fullscreen send Video Selfview Set and are not echoed to the pressed widget', async () => {
  const run = await boot();
  const expected = {
    pip: { Mode: 'On', FullscreenMode: 'Off' },
    fullscreen: { Mode: 'On', FullscreenMode: 'On' },
    off: { Mode: 'Off', FullscreenMode: 'Off' }
  };
  for (const key of ['pip', 'fullscreen', 'off']) {
    const sets = setValues(run.mock, W.selfview).length;
    const calls = run.mock.commandsOf('video selfview set').length;
    widget(run.mock, W.selfview, 'pressed', key);
    widget(run.mock, W.selfview, 'released', key);
    await advance(run);
    assert.equal(run.mock.commandsOf('video selfview set').length, calls + 1);
    assert.deepEqual(run.mock.commandsOf('video selfview set').at(-1).args, expected[key]);
    assert.equal(setValues(run.mock, W.selfview).length, sets, `no SetValue to the pressed widget (${key})`);
  }
  assertContract(run.mock, { prefix: PREFIX });
});

test('selfview: a failing command shows the real state again', async () => {
  const run = await boot();
  run.mock.failCommand('video selfview set');
  widget(run.mock, W.selfview, 'released', 'fullscreen');
  await advance(run);
  assert.equal(run.mock.widgets.get(W.selfview), 'off');
});

test('standby: the buttons send Deactivate, Halfwake and Activate (and nothing misspelt)', async () => {
  const run = await boot();
  for (const key of ['halfwake', 'standby', 'awake']) {
    widget(run.mock, W.standby, 'released', key);
    await advance(run);
  }
  const sent = keys(run.mock).filter((key) => key.startsWith('standby'));
  assert.deepEqual(sent, ['standby halfwake', 'standby activate', 'standby deactivate']);
  assert.ok(!keys(run.mock).some((key) => key.includes('dectivate')), 'upstream typo: Standby Dectivate');
  assert.equal(run.mock.getStatus('Standby State'), 'Off');
  assertContract(run.mock, { prefix: PREFIX });
});

test('standby: an unknown value does nothing', async () => {
  const run = await boot();
  widget(run.mock, W.standby, 'released', 'sleep');
  await advance(run);
  assert.equal(keys(run.mock).filter((key) => key.startsWith('standby')).length, 0);
});

for (const [profile, expected] of [['room55', true], ['codecProDualPtz', true], ['boardPro', false], ['deskPro', false]]) {
  test(`SpeakerTrack row on ${profile}: ${expected ? 'present' : 'absent'}`, async () => {
    const { mock } = await boot({ profile });
    assert.equal(xmlOf(mock).includes(W.speakerTrack), expected);
    assert.equal(mock.widgets.has(W.speakerTrack), expected);
    assertContract(mock, { prefix: PREFIX });
  });
}

test('SpeakerTrack: the toggle activates and deactivates, the status follows', async () => {
  const run = await boot();
  const sets = setValues(run.mock, W.speakerTrack).length;
  widget(run.mock, W.speakerTrack, 'changed', 'on');
  await advance(run);
  assert.equal(run.mock.commandsOf('cameras speakertrack activate').length, 1);
  assert.equal(setValues(run.mock, W.speakerTrack).length, sets, 'no echo');
  widget(run.mock, W.speakerTrack, 'changed', 'off');
  await advance(run);
  assert.equal(run.mock.commandsOf('cameras speakertrack deactivate').length, 1);
  run.mock.setStatus('Cameras SpeakerTrack Status', 'Active');
  await advance(run);
  assert.equal(run.mock.widgets.get(W.speakerTrack), 'on');
});

test('no SpeakerTrack diagnostics call anywhere', async () => {
  const run = await boot();
  widget(run.mock, W.speakerTrack, 'changed', 'on');
  await advance(run);
  assert.ok(!keys(run.mock).some((key) => key.includes('diagnostics')));
});

test('a SpeakerTrack row that the device supports can be disabled in the configuration', async () => {
  const { mock } = await boot({ overrides: { rows: { speakerTrack: false } } });
  assert.equal(xmlOf(mock).includes(W.speakerTrack), false);
  assert.equal(xmlOf(mock).includes(W.volume), true);
});

test('a disabled row is absent from the XML and its widget does nothing', async () => {
  const run = await boot({ overrides: { rows: { volume: false, selfview: false, standby: false } } });
  const xml = xmlOf(run.mock);
  for (const id of [W.volume, W.volumeText, W.selfview, W.standby]) {
    assert.equal(xml.includes(id), false, id);
  }
  assert.equal(xml.includes(W.speakerTrack), true);
  widget(run.mock, W.volume, 'changed', '100');
  widget(run.mock, W.standby, 'released', 'standby');
  await advance(run, 1000);
  assert.equal(volumeSets(run.mock).length, 0);
  assert.equal(keys(run.mock).filter((key) => key.startsWith('standby')).length, 0);
  assertContract(run.mock, { prefix: PREFIX });
});

test('all rows disabled and no scenes: no page, no widget', async () => {
  const run = await boot({ overrides: { rows: { volume: false, selfview: false, standby: false, speakerTrack: false }, scenes: [] } });
  assert.equal(xmlOf(run.mock).includes('<Page>'), false);
  assert.equal(run.mock.widgets.size, 0);
  assertContract(run.mock, { prefix: PREFIX });
});

test('a wrong configuration falls back to the defaults with warnings', async () => {
  const run = await boot({ overrides: { location: 'Nowhere', icon: 'bad icon', volumeRange: { min: 90, max: 10 }, rows: 5 } });
  const warnings = run.mock.logs.filter((l) => l.level === 'warn');
  assert.equal(warnings.length, 4);
  assert.match(xmlOf(run.mock), /<Location>HomeScreen<\/Location>/);
  assert.match(xmlOf(run.mock), /<Icon>Sliders<\/Icon>/);
  assert.equal(run.mock.widgets.get(W.volume), '128');
  assert.equal(run.mock.ui.filter((u) => u.kind === 'textinput display').length, 0);
});

// --- The volume row always ends on the value of the device ---------------------------------------------------------
const lastSlider = (mock) => setValues(mock, W.volume).at(-1)?.args.Value;
const dragTo = async (run, value) => {
  widget(run.mock, W.volume, 'changed', String(value));
  widget(run.mock, W.volume, 'released', String(value));
  await advance(run);
};

test('volume: a failing Set leaves the slider at the value of the device after the quiet window', async () => {
  const run = await boot({ status: { 'Audio Volume': '50' } });
  run.mock.failCommand('audio volume set');
  const before = setValues(run.mock, W.volume).length;
  await dragTo(run, 200);
  assert.equal(volumeSets(run.mock).length, 1);
  await advance(run, 3000);
  assert.ok(setValues(run.mock, W.volume).length > before, 'the slider was written again');
  assert.equal(lastSlider(run.mock), String(toSlider(50)));
  assert.equal(run.mock.widgets.get(W.volumeText), '50');
  assertContract(run.mock, { prefix: PREFIX, allowLogs: ['warn: '] });
});

test('volume: a status that arrives only inside the quiet window is shown when the window ends', async () => {
  const run = await boot({ status: { 'Audio Volume': '50' } });
  await dragTo(run, 200);
  await advance(run, 300);
  run.mock.setStatus('Audio Volume', '30');
  await advance(run, 300);
  assert.equal(lastSlider(run.mock), '128', 'nothing is written inside the window');
  await advance(run, 3000);
  assert.equal(lastSlider(run.mock), String(toSlider(30)));
  assert.equal(run.mock.widgets.get(W.volumeText), '30');
});

test('volume: drag to X, feedback X dropped, a remote change back to the old value moves the slider', async () => {
  const run = await boot({ status: { 'Audio Volume': '50' } });
  await dragTo(run, 200);
  assert.equal(run.mock.getStatus('Audio Volume'), String(fromSlider(200)), 'the feedback of X came inside the window');
  await advance(run, 3000);
  run.mock.setStatus('Audio Volume', '50');
  await advance(run, 500);
  assert.equal(lastSlider(run.mock), String(toSlider(50)));
  assert.equal(run.mock.widgets.get(W.volumeText), '50');
});

test('volumeRange is narrowed by the value space of Audio DefaultVolume', async () => {
  const docs = { 'Configuration Audio DefaultVolume': { ValueSpace: { type: 'Integer', Min: '10', Max: '90' } } };
  const scenes = [{ id: 'loud', name: { en: 'Loud' }, volume: 100 }, { id: 'quiet', name: { en: 'Quiet' }, volume: 0 }];
  const run = await boot({ docs, status: { 'Audio Volume': '10' }, overrides: { scenes } });
  assert.equal(run.mock.widgets.get(W.volume), '0', '10 is the lowest value of the slider');
  assert.equal(run.mock.widgets.get(W.volumeText), '10');
  widget(run.mock, W.volume, 'changed', '255');
  widget(run.mock, W.volume, 'released', '255');
  await advance(run, 500);
  assert.deepEqual(volumeSets(run.mock).at(-1).args, { Level: 90 });
  widget(run.mock, W.volume, 'changed', '0');
  widget(run.mock, W.volume, 'released', '0');
  await advance(run, 500);
  assert.deepEqual(volumeSets(run.mock).at(-1).args, { Level: 10 });
  widget(run.mock, W.scenes, 'released', 'loud');
  await advance(run, 500);
  assert.deepEqual(volumeSets(run.mock).at(-1).args, { Level: 90 });
  widget(run.mock, W.scenes, 'released', 'quiet');
  await advance(run, 500);
  assert.deepEqual(volumeSets(run.mock).at(-1).args, { Level: 10 });
});

test('a volumeRange outside the device range falls back to the device range with a warning', async () => {
  const docs = { 'Configuration Audio DefaultVolume': { ValueSpace: { type: 'Integer', Min: '0', Max: '70' } } };
  const scenes = [{ id: 'loud', name: { en: 'Loud' }, volume: 60 }];
  const run = await boot({ docs, status: { 'Audio Volume': '0' }, overrides: { scenes, volumeRange: { min: 90, max: 100 } } });
  assert.ok(run.mock.logs.some((entry) => entry.level === 'warn' && JSON.stringify(entry.args).includes('does not fit the device range')));
  widget(run.mock, W.scenes, 'released', 'loud');
  await advance(run, 500);
  assert.deepEqual(volumeSets(run.mock).at(-1).args, { Level: 60 });
  widget(run.mock, W.volume, 'changed', '255');
  widget(run.mock, W.volume, 'released', '255');
  await advance(run, 500);
  assert.deepEqual(volumeSets(run.mock).at(-1).args, { Level: 70 });
});

// --- SpeakerTrack follows its availability ----------------------------------------------------------------------
const COMMAND_DOC = { 'Command Cameras SpeakerTrack Activate': {} };
const saves = (mock) => mock.commandsOf('userinterface extensions panel save').length;

test('SpeakerTrack: the command exists but Availability is Unavailable, so there is no row', async () => {
  const { mock } = await boot({ docs: COMMAND_DOC, status: { 'Cameras SpeakerTrack Availability': 'Unavailable' } });
  assert.equal(xmlOf(mock).includes(W.speakerTrack), false);
  assert.equal(mock.widgets.has(W.speakerTrack), false);
  assertContract(mock, { prefix: PREFIX });
});

test('SpeakerTrack: when Availability cannot be read the command decides', async () => {
  const withCommand = await boot({ profile: 'boardPro', docs: COMMAND_DOC });
  assert.equal(xmlOf(withCommand.mock).includes(W.speakerTrack), true);
  const without = await boot({ profile: 'boardPro' });
  assert.equal(xmlOf(without.mock).includes(W.speakerTrack), false);
});

test('SpeakerTrack: Availability follows at runtime, the row is added and removed', async () => {
  const run = await boot({ status: { 'Cameras SpeakerTrack Availability': 'Unavailable' } });
  assert.equal(xmlOf(run.mock).includes(W.speakerTrack), false);
  const first = saves(run.mock);
  run.mock.setStatus('Cameras SpeakerTrack Status', 'Active');
  run.mock.setStatus('Cameras SpeakerTrack Availability', 'Available');
  await advance(run, 1000);
  assert.equal(saves(run.mock), first + 1);
  assert.equal(xmlOf(run.mock).includes(W.speakerTrack), true);
  assert.equal(run.mock.widgets.get(W.speakerTrack), 'on', 'the new row is synced');
  widget(run.mock, W.speakerTrack, 'changed', 'off');
  await advance(run);
  assert.equal(run.mock.commandsOf('cameras speakertrack deactivate').length, 1);
  assertContract(run.mock, { prefix: PREFIX });
  run.mock.setStatus('Cameras SpeakerTrack Availability', 'Unavailable');
  await advance(run, 1000);
  assert.equal(saves(run.mock), first + 2);
  assert.equal(xmlOf(run.mock).includes(W.speakerTrack), false);
  widget(run.mock, W.speakerTrack, 'changed', 'on');
  await advance(run);
  assert.equal(run.mock.commandsOf('cameras speakertrack activate').length, 0, 'an unavailable SpeakerTrack is not switched');
});
