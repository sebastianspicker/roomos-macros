import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { boot, restart, advance, cleanupAll, press, keys, setValues, xmlOf, alerts, logs, W, PREFIX, SCENE_ALL } from './helpers.js';
import { widget, textInput } from '../support/macro-harness.js';
import { assertContract } from '../support/contract.js';
import { published } from '../support/bus.js';

afterEach(cleanupAll);

// The commands a scene sends, in order
const SCENE_COMMANDS = ['standby deactivate', 'camera preset activate', 'audio volume set', 'video selfview set', 'cameras speakertrack activate',
  'cameras speakertrack deactivate', 'conference donotdisturb activate', 'conference donotdisturb deactivate', 'standby halfwake', 'standby activate'];
const sceneKeys = (mock, from = 0) => keys(mock).slice(from).filter((key) => SCENE_COMMANDS.includes(key));

test('a scene runs its steps in the fixed order, standby last', async () => {
  const run = await boot({ overrides: { scenes: [SCENE_ALL] } });
  const from = run.mock.commands.length;
  await press(run, 'all');
  assert.deepEqual(sceneKeys(run.mock, from), [
    'camera preset activate', 'audio volume set', 'video selfview set', 'cameras speakertrack activate', 'conference donotdisturb activate', 'standby halfwake'
  ]);
  const sent = (key) => run.mock.commandsOf(key).at(-1).args;
  assert.deepEqual(sent('camera preset activate'), { PresetId: 1 });
  assert.deepEqual(sent('audio volume set'), { Level: 40 });
  assert.deepEqual(sent('video selfview set'), { Mode: 'On', FullscreenMode: 'On' });
  assert.equal(alerts(run.mock).length, 0);
  assertContract(run.mock, { prefix: PREFIX });
});

test('a scene with standby awake wakes the device first, and only when it sleeps', async () => {
  const scene = { id: 'wake', name: { en: 'Wake' }, standby: 'awake', volume: 30, cameraPreset: 1 };
  const run = await boot({ overrides: { scenes: [scene] }, status: { 'Standby State': 'Standby' } });
  const from = run.mock.commands.length;
  await press(run, 'wake');
  assert.deepEqual(sceneKeys(run.mock, from), ['standby deactivate', 'camera preset activate', 'audio volume set']);
  const again = run.mock.commands.length;
  await press(run, 'wake');
  assert.deepEqual(sceneKeys(run.mock, again), ['camera preset activate', 'audio volume set']);
});

test('a camera preset given as text is found by its name', async () => {
  const scene = { id: 'podium', name: { en: 'Podium' }, cameraPreset: 'podium' };
  const run = await boot({ profile: 'codecProDualPtz', overrides: { scenes: [scene, { id: 'aud', name: { en: 'Audience' }, cameraPreset: ' AUDIENCE ' }] } });
  await press(run, 'podium');
  assert.deepEqual(run.mock.commandsOf('camera preset activate').map((c) => c.args), [{ PresetId: 1 }]);
  await press(run, 'aud');
  assert.deepEqual(run.mock.commandsOf('camera preset activate').map((c) => c.args), [{ PresetId: 1 }, { PresetId: 2 }]);
  assert.equal(alerts(run.mock).length, 0);
});

test('an unknown camera preset is logged and skipped, the other steps run, the alert lists it', async () => {
  const scene = { id: 'x', name: { en: 'X' }, cameraPreset: 'Nowhere', volume: 35 };
  const run = await boot({ overrides: { scenes: [scene] } });
  await press(run, 'x');
  assert.equal(run.mock.commandsOf('camera preset activate').length, 0);
  assert.deepEqual(run.mock.commandsOf('audio volume set').map((c) => c.args), [{ Level: 35 }]);
  assert.equal(alerts(run.mock).length, 1);
  assert.match(alerts(run.mock)[0].args.Text, /Camera view "Nowhere" not found/);
  assert.ok(logs(run.mock, 'warn').some((l) => JSON.stringify(l.args).includes('Nowhere')));
});

test('the alert is in German with a German UI', async () => {
  const scene = { id: 'x', name: { en: 'X' }, cameraPreset: 'Nowhere' };
  const run = await boot({ overrides: { scenes: [scene] }, config: { 'UserInterface Language': 'German' } });
  await press(run, 'x');
  assert.equal(alerts(run.mock)[0].args.Title, 'Szene nicht vollständig angewendet');
  assert.match(alerts(run.mock)[0].args.Text, /Kameraansicht "Nowhere" nicht gefunden/);
});

test('a failing step shows an alert that lists it, the other steps still run', async () => {
  const run = await boot({ overrides: { scenes: [SCENE_ALL] } });
  run.mock.failCommand('audio volume set');
  run.mock.failCommand('conference donotdisturb activate');
  await press(run, 'all');
  assert.equal(run.mock.commandsOf('video selfview set').length, 1);
  assert.equal(run.mock.commandsOf('standby halfwake').length, 1);
  assert.equal(alerts(run.mock).length, 1);
  assert.equal(alerts(run.mock)[0].args.Text, 'Please set by hand: Volume, Do Not Disturb');
});

test('rows.speakerTrack false only hides the row: a scene still switches SpeakerTrack', async () => {
  const scene = { id: 'st', name: { en: 'ST' }, speakerTrack: true };
  const run = await boot({ overrides: { rows: { speakerTrack: false }, scenes: [scene] } });
  assert.equal(xmlOf(run.mock).includes(W.speakerTrack), false);
  await press(run, 'st');
  assert.equal(run.mock.commandsOf('cameras speakertrack activate').length, 1);
  assert.equal(alerts(run.mock).length, 0);
});

test('a step the device cannot do is skipped with a log, without an alert', async () => {
  const scene = { id: 'st', name: { en: 'ST' }, speakerTrack: true, volume: 30 };
  const run = await boot({ profile: 'boardPro', overrides: { scenes: [scene] } });
  await press(run, 'st');
  assert.equal(run.mock.commandsOf('cameras speakertrack activate').length, 0);
  assert.equal(run.mock.commandsOf('audio volume set').length, 1);
  assert.equal(alerts(run.mock).length, 0);
  assert.ok(run.mock.logs.some((l) => l.level === 'info' && JSON.stringify(l.args).includes('no SpeakerTrack')));
});

test('a scene volume is clamped to the volume range', async () => {
  const scene = { id: 'loud', name: { en: 'Loud' }, volume: 100 };
  const run = await boot({ overrides: { scenes: [scene], volumeRange: { min: 0, max: 70 } } });
  await press(run, 'loud');
  assert.deepEqual(run.mock.commandsOf('audio volume set').map((c) => c.args), [{ Level: 70 }]);
});

test('with a PIN the scene waits: wrong PIN, then right PIN', async () => {
  const run = await boot({ overrides: { scenes: [SCENE_ALL], scenesPin: '4711' } });
  await press(run, 'all');
  const prompts = () => run.mock.ui.filter((u) => u.kind === 'textinput display');
  assert.equal(prompts().length, 1);
  assert.equal(prompts()[0].args.FeedbackId, 'prjRC_pin');
  assert.equal(run.mock.commandsOf('audio volume set').length, 0, 'nothing before the PIN');
  textInput(run.mock, 'prjRC_pin', '0000');
  await advance(run, 1000);
  assert.equal(run.mock.commandsOf('audio volume set').length, 0, 'a wrong PIN does not apply the scene');
  assert.equal(prompts().length, 2, 'asked again');
  textInput(run.mock, 'prjRC_pin', '4711');
  await advance(run, 1000);
  assert.equal(run.mock.commandsOf('audio volume set').length, 1);
  assert.equal(run.mock.commandsOf('standby halfwake').length, 1);
  assertContract(run.mock, { prefix: PREFIX });
});

test('with a PIN, the German texts of the prompt come from the shared PIN texts', async () => {
  const run = await boot({ overrides: { scenes: [SCENE_ALL], scenesPin: '4711' }, config: { 'UserInterface Language': 'German' } });
  await press(run, 'all');
  assert.equal(run.mock.ui.find((u) => u.kind === 'textinput display').args.Title, 'PIN eingeben');
});

test('a PIN that is not 4 to 8 digits keeps the scenes closed', async () => {
  const run = await boot({ overrides: { scenes: [SCENE_ALL], scenesPin: '12' } });
  await press(run, 'all');
  assert.equal(run.mock.commandsOf('audio volume set').length, 0);
  assert.equal(alerts(run.mock).length, 1);
  assert.ok(logs(run.mock, 'error').length > 0);
});

test('the active scene is highlighted after applying and unset when the volume changes', async () => {
  const run = await boot({ status: { 'Audio Volume': '10' } });
  assert.equal(run.mock.widgets.has(W.scenes), false);
  await press(run, 'lecture');
  assert.equal(run.mock.getStatus('Audio Volume'), '60');
  assert.equal(run.mock.widgets.get(W.scenes), 'lecture');
  await advance(run, 2000);
  run.mock.setStatus('Audio Volume', '61');
  await advance(run);
  assert.equal(run.mock.widgets.has(W.scenes), false, 'unset');
  run.mock.setStatus('Audio Volume', '60');
  await advance(run);
  assert.equal(run.mock.widgets.get(W.scenes), 'lecture');
  assertContract(run.mock, { prefix: PREFIX });
});

test('the scene whose settings match the live state is active, cameraPreset is not compared', async () => {
  const run = await boot();
  //volume 50 and selfview off match no default scene; pip + SpeakerTrack on make "Discussion" match
  run.mock.setStatus('Video Selfview Mode', 'On');
  run.mock.setStatus('Cameras SpeakerTrack Status', 'Active');
  await advance(run);
  assert.equal(run.mock.widgets.get(W.scenes), 'discussion');
  //a scene with a cameraPreset only never matches
  const only = await boot({ overrides: { scenes: [{ id: 'cam', name: { en: 'Cam' }, cameraPreset: 1 }] } });
  await press(only, 'cam');
  await advance(only, 2000);
  assert.equal(only.mock.widgets.has(W.scenes), false);
});

test('a setting the device does not report is not compared (Discussion on a device without SpeakerTrack)', async () => {
  const run = await boot({ profile: 'boardPro', status: { 'Video Selfview Mode': 'On' } });
  assert.equal(run.mock.widgets.get(W.scenes), 'discussion');
});

test('a scene that was refused by the PIN is not left highlighted', async () => {
  const run = await boot({ overrides: { scenes: [SCENE_ALL], scenesPin: '4711' } });
  const unsets = () => run.mock.commandsOf('userinterface extensions widget unsetvalue').filter((c) => c.args.WidgetId === W.scenes).length;
  const before = unsets();
  await press(run, 'all');
  //The user closes the prompt
  await advance(run, 1000);
  run.mock.emit('UserInterface Message TextInput Clear', { FeedbackId: 'prjRC_pin' });
  await advance(run, 1000);
  assert.equal(run.mock.commandsOf('audio volume set').length, 0);
  assert.equal(unsets(), before + 1, 'the pressed scene is taken off the widget');
});

test('invalid and duplicate scene ids are skipped and logged', async () => {
  const scenes = [
    { id: 'bad id!', name: { en: 'Bad' }, volume: 10 },
    { id: 'good', name: { en: 'Good' }, volume: 10 },
    { id: 'good', name: { en: 'Twin' }, volume: 20 },
    { id: 'x'.repeat(33), name: { en: 'Long' }, volume: 10 },
    { name: { en: 'No id' }, volume: 10 },
    { id: 'empty', name: { en: 'Empty' } },
    { id: 'half', name: { en: 'Half' }, volume: 'loud', selfview: 'pip' }
  ];
  const { mock } = await boot({ overrides: { scenes } });
  const xml = xmlOf(mock);
  const sceneKeys = [...xml.slice(xml.indexOf('prjRC_scenes')).matchAll(/<Key>(.*?)<\/Key>/g)].map((m) => m[1]);
  assert.deepEqual(sceneKeys, ['good', 'half']);
  assert.equal(xml.includes('Bad'), false);
  assert.equal(xml.includes('Twin'), false);
  assert.equal(logs(mock, 'warn').length, 6, 'five scenes and one setting');
  assertContract(mock, { prefix: PREFIX, allowLogs: ['warn: '] });
});

test('scene names: the language, then English, then the id', async () => {
  const scenes = [
    { id: 'a', name: { en: 'Alpha', de: 'Anton' }, volume: 10 },
    { id: 'b', name: { en: 'Beta' }, volume: 10 },
    { id: 'c', volume: 10 }
  ];
  const german = await boot({ overrides: { scenes }, config: { 'UserInterface Language': 'German' } });
  const names = (mock) => [...xmlOf(mock).matchAll(/<Key>([abc])<\/Key><Name>(.*?)<\/Name>/g)].map((m) => m[2]);
  assert.deepEqual(names(german.mock), ['Anton', 'Beta', 'c']);
  const english = await boot({ overrides: { scenes } });
  assert.deepEqual(names(english.mock), ['Alpha', 'Beta', 'c']);
});

test('no scenes: no scenes page and no scenes widget', async () => {
  const { mock } = await boot({ overrides: { scenes: [] } });
  const xml = xmlOf(mock);
  assert.equal(xml.includes('prjRC_page_scenes'), false);
  assert.equal(xml.includes(W.scenes), false);
  assert.match(xml, /prjRC_page_controls/);
  assertContract(mock, { prefix: PREFIX });
});

// --- No queued taps, the highlight, the wake wait and the new validation ------------------------------------------
const toSlider = (level) => Math.round(level / 100 * 255);
const prompts = (mock) => mock.ui.filter((u) => u.kind === 'textinput display');
const sceneUnsets = (mock) => mock.commandsOf('userinterface extensions widget unsetvalue').filter((c) => c.args.WidgetId === W.scenes).length;
const tap = (mock, id) => {
  widget(mock, W.scenes, 'pressed', id);
  widget(mock, W.scenes, 'released', id);
};

test('a second tap while a scene is applied is ignored and nothing is queued', async () => {
  const run = await boot();
  const hold = run.mock.hold('audio volume set');
  await press(run, 'lecture');
  assert.equal(hold.arrivals, 1);
  await press(run, 'discussion');
  assert.ok(logs(run.mock, 'info').some((l) => JSON.stringify(l.args).includes('ignored')));
  hold.release();
  await advance(run, 3000);
  assert.deepEqual(run.mock.commandsOf('audio volume set').map((c) => c.args), [{ Level: 60 }]);
  assert.equal(run.mock.commandsOf('cameras speakertrack activate').length, 0);
  assert.equal(run.mock.widgets.get(W.scenes), 'lecture', 'the running scene is shown again after the ignored tap');
});

test('a tap while the PIN prompt is open is ignored, and no second prompt follows', async () => {
  const run = await boot({ overrides: { scenesPin: '4711' } });
  await press(run, 'lecture');
  assert.equal(prompts(run.mock).length, 1);
  await press(run, 'discussion');
  assert.equal(prompts(run.mock).length, 1);
  textInput(run.mock, 'prjRC_pin', '4711');
  await advance(run, 3000);
  assert.equal(prompts(run.mock).length, 1, 'no second prompt after the first one was answered');
  assert.deepEqual(run.mock.commandsOf('audio volume set').map((c) => c.args), [{ Level: 60 }]);
  assert.equal(run.mock.commandsOf('cameras speakertrack activate').length, 0);
  assert.equal(run.mock.widgets.get(W.scenes), 'lecture');
});

test('a double tap with a PIN asks once and applies once', async () => {
  const run = await boot({ overrides: { scenesPin: '4711' } });
  tap(run.mock, 'lecture');
  tap(run.mock, 'lecture');
  await advance(run, 500);
  assert.equal(prompts(run.mock).length, 1);
  textInput(run.mock, 'prjRC_pin', '4711');
  await advance(run, 3000);
  assert.equal(prompts(run.mock).length, 1);
  assert.equal(run.mock.commandsOf('audio volume set').length, 1);
  assert.equal(run.mock.commandsOf('camera preset activate').length, 1);
});

test('the applied scene is highlighted at once, late status events do not make it flicker', async () => {
  // The volume of the device changes later than the command resolves
  const extraCommands = { 'audio volume set': () => ({}) };
  const run = await boot({ extraCommands, status: { 'Audio Volume': '10' } });
  const before = sceneUnsets(run.mock);
  await press(run, 'lecture');
  assert.equal(run.mock.widgets.get(W.scenes), 'lecture', 'highlighted before the status is in');
  run.mock.setStatus('Audio Volume', '55');
  await advance(run, 300);
  run.mock.setStatus('Audio Volume', '60');
  await advance(run, 3000);
  assert.equal(run.mock.widgets.get(W.scenes), 'lecture');
  assert.equal(sceneUnsets(run.mock), before, 'never unhighlighted in between');
});

test('the highlight is taken away 2 seconds after the scene when the state does not match', async () => {
  const extraCommands = { 'audio volume set': () => ({}) };
  const run = await boot({ extraCommands, status: { 'Audio Volume': '10' } });
  await press(run, 'lecture');
  assert.equal(run.mock.widgets.get(W.scenes), 'lecture');
  await advance(run, 1000);
  assert.equal(run.mock.widgets.get(W.scenes), 'lecture');
  await advance(run, 1000);
  assert.equal(run.mock.widgets.has(W.scenes), false);
});

test('two matching scenes: the one applied last wins, otherwise the first in the list', async () => {
  const scenes = [{ id: 'a', name: { en: 'A' }, volume: 40 }, { id: 'b', name: { en: 'B' }, volume: 40 }];
  const run = await boot({ overrides: { scenes }, status: { 'Audio Volume': '40' } });
  assert.equal(run.mock.widgets.get(W.scenes), 'a', 'the first');
  await press(run, 'b');
  await advance(run, 3000);
  assert.equal(run.mock.widgets.get(W.scenes), 'b', 'the last applied');
  await press(run, 'a');
  await advance(run, 3000);
  assert.equal(run.mock.widgets.get(W.scenes), 'a');
});

test('a scene tapped within 1.5 s of a slider move ends with the slider at the volume of the scene', async () => {
  const run = await boot({ status: { 'Audio Volume': '10' } });
  widget(run.mock, W.volume, 'changed', '200');
  widget(run.mock, W.volume, 'released', '200');
  await advance(run, 200);
  await press(run, 'lecture');
  await advance(run, 3000);
  assert.equal(run.mock.getStatus('Audio Volume'), '60');
  assert.equal(setValues(run.mock, W.volume).at(-1).args.Value, String(toSlider(60)));
  assert.equal(run.mock.widgets.get(W.volumeText), '60');
});

test('a scene with standby awake waits until the device reports that it is awake', async () => {
  const scene = { id: 'wake', name: { en: 'Wake' }, standby: 'awake', volume: 30, cameraPreset: 1 };
  const extraCommands = { 'standby deactivate': (_args, _body, api) => { setTimeout(() => api.status.set('Standby State', 'Off'), 2000); return {}; } };
  const run = await boot({ overrides: { scenes: [scene] }, status: { 'Standby State': 'Standby' }, extraCommands });
  const from = run.mock.commands.length;
  await press(run, 'wake');
  assert.deepEqual(sceneKeys(run.mock, from), ['standby deactivate'], 'the next steps wait');
  await advance(run, 2000);
  assert.deepEqual(sceneKeys(run.mock, from), ['standby deactivate', 'camera preset activate', 'audio volume set']);
  assert.equal(logs(run.mock, 'info').some((l) => JSON.stringify(l.args).includes('did not report')), false);
});

test('a device that does not wake up within 5 seconds: the scene goes on and logs it', async () => {
  const scene = { id: 'wake', name: { en: 'Wake' }, standby: 'awake', volume: 30 };
  const extraCommands = { 'standby deactivate': (_args, _body, api) => { setTimeout(() => api.status.set('Standby State', 'Off'), 9000); return {}; } };
  const run = await boot({ overrides: { scenes: [scene] }, status: { 'Standby State': 'Standby' }, extraCommands });
  await press(run, 'wake');
  assert.equal(run.mock.commandsOf('audio volume set').length, 0);
  await advance(run, 4000);
  assert.equal(run.mock.commandsOf('audio volume set').length, 0, 'still waiting after 4.5 s');
  await advance(run, 1000);
  assert.equal(run.mock.commandsOf('audio volume set').length, 1);
  assert.ok(logs(run.mock, 'info').some((l) => JSON.stringify(l.args).includes('did not report')));
  assert.equal(alerts(run.mock).length, 0);
});

test('cameraPreset: a whole number from 1 or a text of digits is a PresetId, 0 and 1.5 are invalid', async () => {
  const scenes = [
    { id: 'zero', name: { en: 'Zero' }, cameraPreset: 0, volume: 11 },
    { id: 'frac', name: { en: 'Frac' }, cameraPreset: 1.5, volume: 12 },
    { id: 'digits', name: { en: 'Digits' }, cameraPreset: '1' },
    { id: 'zerotext', name: { en: 'Zero text' }, cameraPreset: '0', volume: 13 },
    { id: 'one', name: { en: 'One' }, cameraPreset: 1, volume: 14 }
  ];
  const run = await boot({ overrides: { scenes } });
  const warnings = logs(run.mock, 'warn').map((l) => JSON.stringify(l.args));
  assert.equal(warnings.length, 3);
  for (const index of [0, 1, 3]) {
    assert.ok(warnings.some((w) => w.includes(`scenes[${index}]`) && w.includes('cameraPreset')), `scenes[${index}]`);
  }
  await press(run, 'zero');
  await press(run, 'frac');
  await press(run, 'zerotext');
  assert.equal(run.mock.commandsOf('camera preset activate').length, 0, 'the invalid step is skipped');
  assert.deepEqual(run.mock.commandsOf('audio volume set').map((c) => c.args), [{ Level: 11 }, { Level: 12 }, { Level: 13 }]);
  await press(run, 'digits');
  await press(run, 'one');
  assert.deepEqual(run.mock.commandsOf('camera preset activate').map((c) => c.args), [{ PresetId: 1 }, { PresetId: 1 }]);
  assert.equal(alerts(run.mock).length, 0);
});

test('Do Not Disturb sends the Timeout of the configuration', async () => {
  const scenes = [{ id: 'on', name: { en: 'On' }, doNotDisturb: true }, { id: 'off', name: { en: 'Off' }, doNotDisturb: false }];
  const run = await boot({ overrides: { scenes } });
  await press(run, 'on');
  assert.deepEqual(run.mock.commandsOf('conference donotdisturb activate').map((c) => c.args), [{ Timeout: 1440 }]);
  const custom = await boot({ overrides: { scenes, doNotDisturbMinutes: 90 } });
  await press(custom, 'on');
  assert.deepEqual(custom.mock.commandsOf('conference donotdisturb activate').map((c) => c.args), [{ Timeout: 90 }]);
  for (const bad of [0, 1441, 1.5, '60']) {
    const wrong = await boot({ overrides: { scenes, doNotDisturbMinutes: bad } });
    assert.ok(logs(wrong.mock, 'warn').some((l) => JSON.stringify(l.args).includes('doNotDisturbMinutes')), String(bad));
    await press(wrong, 'on');
    assert.deepEqual(wrong.mock.commandsOf('conference donotdisturb activate').map((c) => c.args), [{ Timeout: 1440 }], String(bad));
  }
});

test('a Do Not Disturb scene on and off, and the highlight goes when DND ends by itself', async () => {
  const scenes = [{ id: 'on', name: { en: 'On' }, doNotDisturb: true }, { id: 'off', name: { en: 'Off' }, doNotDisturb: false }];
  const run = await boot({ overrides: { scenes } });
  assert.equal(run.mock.widgets.get(W.scenes), 'off');
  await press(run, 'on');
  await advance(run, 3000);
  assert.equal(run.mock.getStatus('Conference DoNotDisturb'), 'Active');
  assert.equal(run.mock.widgets.get(W.scenes), 'on');
  run.mock.setStatus('Conference DoNotDisturb', 'Inactive');
  await advance(run, 500);
  assert.equal(run.mock.widgets.get(W.scenes), 'off', 'the 24 h are over');
  await press(run, 'on');
  await press(run, 'off');
  await advance(run, 3000);
  assert.equal(run.mock.commandsOf('conference donotdisturb deactivate').length, 1);
  assert.equal(run.mock.getStatus('Conference DoNotDisturb'), 'Inactive');
  assert.equal(run.mock.widgets.get(W.scenes), 'off');
});

test('halfwake and standby scenes run their standby step last', async () => {
  const scenes = [
    { id: 'half', name: { en: 'Half' }, standby: 'halfwake', cameraPreset: 1, volume: 20, selfview: 'off', doNotDisturb: true },
    { id: 'night', name: { en: 'Night' }, standby: 'standby', cameraPreset: 1, volume: 20, selfview: 'off', speakerTrack: false }
  ];
  const run = await boot({ overrides: { scenes } });
  let from = run.mock.commands.length;
  await press(run, 'half');
  assert.deepEqual(sceneKeys(run.mock, from), ['camera preset activate', 'audio volume set', 'video selfview set', 'conference donotdisturb activate', 'standby halfwake']);
  assert.equal(run.mock.getStatus('Standby State'), 'Halfwake');
  from = run.mock.commands.length;
  await press(run, 'night');
  assert.deepEqual(sceneKeys(run.mock, from), ['cameras speakertrack deactivate', 'camera preset activate', 'audio volume set', 'video selfview set', 'standby activate']);
});

test('a failing Camera Preset Activate is listed in the alert, the other steps run', async () => {
  const scene = { id: 'c', name: { en: 'C' }, cameraPreset: 1, volume: 20 };
  const run = await boot({ overrides: { scenes: [scene] } });
  run.mock.failCommand('camera preset activate');
  await press(run, 'c');
  assert.equal(run.mock.commandsOf('audio volume set').length, 1);
  assert.equal(alerts(run.mock).length, 1);
  assert.equal(alerts(run.mock)[0].args.Text, 'Please set by hand: Camera view');
});

test('a scene step with speakerTrack is skipped with a log when SpeakerTrack is Unavailable', async () => {
  const scene = { id: 'st', name: { en: 'ST' }, speakerTrack: true, volume: 30 };
  const run = await boot({
    overrides: { scenes: [scene] },
    docs: { 'Command Cameras SpeakerTrack Activate': {} },
    status: { 'Cameras SpeakerTrack Availability': 'Unavailable' }
  });
  await press(run, 'st');
  assert.equal(run.mock.commandsOf('cameras speakertrack activate').length, 0);
  assert.equal(run.mock.commandsOf('audio volume set').length, 1);
  assert.equal(alerts(run.mock).length, 0);
  assert.ok(logs(run.mock, 'info').some((l) => JSON.stringify(l.args).includes('SpeakerTrack')));
});

test('5 wrong PINs lock the gate and show the alert', async () => {
  const run = await boot({ overrides: { scenes: [SCENE_ALL], scenesPin: '4711' } });
  await press(run, 'all');
  for (let i = 0; i < 5; i++) {
    textInput(run.mock, 'prjRC_pin', '0000');
    await advance(run, 1000);
  }
  assert.equal(prompts(run.mock).length, 5, 'asked at the start and after each of the first 4 wrong entries');
  assert.equal(alerts(run.mock).length, 1);
  assert.equal(alerts(run.mock)[0].args.Title, 'Too many wrong PIN entries');
  assert.equal(run.mock.commandsOf('audio volume set').length, 0);
  await press(run, 'all');
  assert.equal(prompts(run.mock).length, 5, 'locked: no prompt');
  assert.equal(alerts(run.mock).length, 2);
  assert.equal(run.mock.commandsOf('audio volume set').length, 0);
});

test('a stored lockout is still in force after a restart', async () => {
  const first = await boot({ overrides: { scenes: [SCENE_ALL], scenesPin: '4711' } });
  await press(first, 'all');
  for (let i = 0; i < 5; i++) {
    textInput(first.mock, 'prjRC_pin', '0000');
    await advance(first, 1000);
  }
  assert.equal(alerts(first.mock).length, 1);
  const second = await restart(first);
  await press(second, 'all');
  assert.equal(prompts(second.mock).length, 0, 'locked: no prompt');
  assert.equal(alerts(second.mock).length, 1);
  assert.equal(alerts(second.mock)[0].args.Title, 'Too many wrong PIN entries');
  assert.equal(second.mock.commandsOf('audio volume set').length, 0);
  assertContract(second.mock, { prefix: PREFIX });
});

test('a PIN written as a number is used as the PIN, not dropped', async () => {
  const run = await boot({ overrides: { scenes: [SCENE_ALL], scenesPin: 1234 } });
  await press(run, 'all');
  assert.equal(prompts(run.mock).length, 1, 'the scene asks for the PIN');
  assert.equal(run.mock.commandsOf('audio volume set').length, 0);
  textInput(run.mock, 'prjRC_pin', '1234');
  await advance(run, 1000);
  assert.equal(run.mock.commandsOf('audio volume set').length, 1);
});

for (const pin of ['12', 'abcd', '123456789', true, {}]) {
  test(`an invalid scenesPin (${JSON.stringify(pin)}) logs an error at the start and keeps the scenes locked`, async () => {
    const run = await boot({ overrides: { scenes: [SCENE_ALL], scenesPin: pin } });
    const errors = logs(run.mock, 'error');
    assert.equal(errors.length, 1);
    assert.match(JSON.stringify(errors[0].args), /scenesPin must be 4 to 8 digits/);
    await press(run, 'all');
    assert.equal(run.mock.commandsOf('audio volume set').length, 0);
    assert.equal(prompts(run.mock).length, 0);
    assert.equal(alerts(run.mock).length, 1, 'the PIN-not-set-up alert');
  });
}

test('SpeakerTrack is switched off before the preset and on after it, and Camera_Control is told', async () => {
  const scenes = [{ id: 'off', cameraPreset: 1, speakerTrack: false, volume: 30 }, { id: 'on', cameraPreset: 1, speakerTrack: true, volume: 40 }];
  const run = await boot({ overrides: { scenes }, status: { 'Cameras SpeakerTrack Status': 'Active', 'Cameras SpeakerTrack Availability': 'Available' } });
  const steps = () => run.mock.commands.map((c) => c.key).filter((key) => key === 'camera preset activate' || key.startsWith('cameras speakertrack'));
  await press(run, 'off');
  assert.deepEqual(steps(), ['cameras speakertrack deactivate', 'camera preset activate']);
  await press(run, 'on');
  assert.deepEqual(steps().slice(2), ['camera preset activate', 'cameras speakertrack activate']);
  assert.deepEqual(published(run.mock, 'camera/tracking-set').map((sent) => sent.data), [{ on: false }, { on: true }]);
});
