import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { boot, cleanupAll, pagesOf, rowsOf, shown, hasWidget, xmlOf, warnings, infoLines, saves, writes, id, PANEL, PREFIX, W } from './helpers.js';
import { assertContract } from '../support/contract.js';

afterEach(cleanupAll);

const PIN_OVERRIDES = { pin: '4711', settings: ['DefaultVolume', 'MicLevel', 'MicMode', 'UsbcLevel', 'InternalSpeakerMode'] };

test('Room 55: output, microphones and inputs as documented, no equalizer page', async () => {
  const { mock } = await boot();
  assert.deepEqual(pagesOf(mock).map((p) => p.name), ['Output', 'Microphones', 'Inputs', 'My settings']);
  assert.deepEqual(rowsOf(mock, 'output'), ['Default volume', 'Ring volume']);
  assert.deepEqual(rowsOf(mock, 'mics'), [
    'Microphone 2: Level', 'Microphone 3: Level', 'Microphone 2: Noise reduction', 'Microphone 3: Noise reduction',
    'Microphone 2: Dereverberation', 'Microphone 3: Dereverberation', 'USB microphone 1: Level', 'Noise removal', 'Music mode'
  ]);
  assert.deepEqual(rowsOf(mock, 'inputs'), ['HDMI in 1: Level', 'HDMI in 2: Level']);
  assert.equal(rowsOf(mock, 'eq'), undefined);
  assert.match(xmlOf(mock), /<Name>Audio<\/Name>/);
  assert.match(xmlOf(mock), /<Location>ControlPanel<\/Location>/);
  assert.match(xmlOf(mock), /<Icon>Media<\/Icon>/);
  assert.match(xmlOf(mock), /<WidgetId>prjAUD_miclevel_2<\/WidgetId><Type>Spinner<\/Type>/);
  assert.match(xmlOf(mock), /<WidgetId>prjAUD_micnoisereduction_2<\/WidgetId><Type>ToggleButton<\/Type>/);
  assert.equal(hasWidget(mock, id('MicLevel.1')), false, 'Microphone 1 has no Level on a Room 55');
  assert.equal(shown(mock, id('DefaultVolume')), '50');
  assert.equal(shown(mock, id('MicLevel.2')), '14 dB');
  assert.equal(shown(mock, id('HdmiLevel.1')), '-5 dB');
  assert.equal(shown(mock, id('MicNoiseReduction.2')), 'on');
  assert.equal(shown(mock, id('MicDereverberation.2')), 'off');
  assert.equal(shown(mock, id('NoiseRemoval')), 'off');
  assert.equal(shown(mock, W.music), 'off');
  assert.deepEqual(writes(mock), []);
  assert.deepEqual(warnings(mock), []);
  assertContract(mock, { prefix: PREFIX });
});

test('Room 55 with a PIN: every setting has its own connector range (Microphone 2..3 Level, Microphone 1..3 Mode)', async () => {
  const { mock } = await boot({ overrides: PIN_OVERRIDES });
  assert.deepEqual(rowsOf(mock, 'mics'), [
    'Microphone 2: Level', 'Microphone 3: Level', 'Microphone 1: Active', 'Microphone 2: Active', 'Microphone 3: Active'
  ]);
  assert.deepEqual(rowsOf(mock, 'output'), ['Default volume', 'Internal speaker']);
  // a risky row has the text (PIN) in front of its widget, an everyday row none
  assert.match(xmlOf(mock), /<Row><Name>Microphone 1: Active<\/Name><Widget><WidgetId>prjAUD_micmode_1_pin<\/WidgetId><Name>\(PIN\)<\/Name><Type>Text<\/Type>/);
  assert.equal(hasWidget(mock, 'prjAUD_miclevel_2_pin'), false);
  assert.equal(shown(mock, id('InternalSpeakerMode')), 'On', 'a choice shows the value of the device');
  assert.equal(rowsOf(mock, 'inputs'), undefined, 'no USB-C input on a Room 55');
  assertContract(mock, { prefix: PREFIX });
});

test('Desk Pro: microphone mode as a choice, USB microphone, HDMI 1 and (with a PIN) USB-C', async () => {
  const desk = await boot({ profile: 'deskPro' });
  assert.deepEqual(rowsOf(desk.mock, 'mics'), ['USB microphone 1: Level', 'Microphone mode', 'Noise removal', 'Music mode']);
  assert.deepEqual(rowsOf(desk.mock, 'inputs'), ['HDMI in 1: Level']);
  assert.match(xmlOf(desk.mock), /<WidgetId>prjAUD_microphonemode<\/WidgetId><Type>Spinner<\/Type>/);
  assert.equal(shown(desk.mock, id('MicrophoneMode')), 'Focused');
  cleanupAll();
  const pinned = await boot({ profile: 'deskPro', overrides: PIN_OVERRIDES });
  assert.deepEqual(rowsOf(pinned.mock, 'inputs'), ['USB-C 1: Level']);
  assert.equal(shown(pinned.mock, id('UsbcLevel.1')), '-5 dB');
});

test('Board Pro: Microphone 1, USB microphone and HDMI 1', async () => {
  const { mock } = await boot({ profile: 'boardPro' });
  assert.deepEqual(rowsOf(mock, 'mics'), ['Microphone 1: Level', 'USB microphone 1: Level', 'Noise removal', 'Music mode']);
  assert.deepEqual(rowsOf(mock, 'inputs'), ['HDMI in 1: Level']);
  assertContract(mock, { prefix: PREFIX });
});

test('Codec Pro: eight microphones with 0..70, line out and the equalizer page of the connectors', async () => {
  const { mock } = await boot({ profile: 'codecProDualPtz' });
  assert.equal(rowsOf(mock, 'mics').length, 10);
  assert.deepEqual(rowsOf(mock, 'output'), ['Default volume', 'Ring volume', 'Line out 1: Level']);
  assert.equal(shown(mock, id('MicLevel.8')), '58 dB');
  const eq = rowsOf(mock, 'eq');
  assert.equal(eq.length, 18);
  assert.deepEqual([eq[0], eq[8], eq[16], eq[17]], ['Microphone 1: Equalizer', 'Microphone 1: EQ number', 'Line out 1: Equalizer', 'Line out 1: EQ number']);
  assert.equal(shown(mock, id('MicEqualizerId.1')), '1');
  assert.equal(shown(mock, id('MicEqualizerMode.1')), 'off');
  assert.deepEqual(warnings(mock), []);
  assertContract(mock, { prefix: PREFIX });
});

test('connectors and connectorNames: only the connectors listed, with the names of the administrator in both languages', async () => {
  const overrides = { settings: ['MicLevel', 'MicNoiseReduction', 'HdmiLevel'], connectors: { Microphone: [3], HDMI: ['2'] }, connectorNames: { 'Microphone.3': { en: 'Lectern', de: 'Pult' } } };
  const en = await boot({ overrides });
  assert.deepEqual(rowsOf(en.mock, 'mics'), ['Lectern: Level', 'Lectern: Noise reduction']);
  assert.deepEqual(rowsOf(en.mock, 'inputs'), ['HDMI in 2: Level']);
  cleanupAll();
  const de = await boot({ overrides, config: { 'UserInterface Language': 'German' } });
  assert.deepEqual(rowsOf(de.mock, 'mics'), ['Pult: Pegel', 'Pult: Rauschfilter']);
  assert.deepEqual(rowsOf(de.mock, 'inputs'), ['HDMI-Eingang 2: Pegel']);
  assert.deepEqual(pagesOf(de.mock).map((p) => p.name), ['Mikrofone', 'Eingänge', 'Eigene Werte']);
});

test('maxConnectors limits the connectors that are looked for', async () => {
  const { mock } = await boot({ profile: 'codecProDualPtz', overrides: { settings: ['MicLevel'], maxConnectors: 3 } });
  assert.deepEqual(rowsOf(mock, 'mics'), ['Microphone 1: Level', 'Microphone 2: Level', 'Microphone 3: Level']);
});

test('a device without any setting of the configuration saves no panel, logs an info line and removes a panel of an earlier start', async () => {
  const { mock } = await boot({ overrides: { settings: ['LineLevel', 'OutputHdmiLevel'] }, panels: [{ PanelId: PANEL, Name: 'Audio' }] });
  assert.equal(saves(mock).length, 0);
  assert.equal(mock.panels.has(PANEL), false);
  assert.ok(infoLines(mock).some((line) => /no audio setting of the configuration/.test(line)));
  assert.deepEqual(warnings(mock), []);
});

test('the profile without its audio settings still gets a panel with the default volume', async () => {
  const { mock } = await boot({ audio: false });
  assert.deepEqual(pagesOf(mock).map((p) => p.name), ['Output', 'My settings']);
  assert.deepEqual(rowsOf(mock, 'output'), ['Default volume']);
  assertContract(mock, { prefix: PREFIX });
});
