import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { boot, advance, cleanupAll, setValues, xmlOf, failingFirst, W, PREFIX, PANEL, SCENE_ALL } from './helpers.js';
import { pageOpened, pageClosed, saves } from '../support/ui.js';
import { widget, panelClicked } from '../support/macro-harness.js';
import { assertContract } from '../support/contract.js';

afterEach(cleanupAll);

const LIVE = {
  'Audio Volume': '30',
  'Video Selfview Mode': 'On',
  'Video Selfview FullscreenMode': 'On',
  'Standby State': 'Halfwake',
  'Cameras SpeakerTrack Status': 'Active'
};

test('every widget is synced on start from the live state (English)', async () => {
  const { mock } = await boot({ status: LIVE });
  assert.equal(mock.widgets.get(W.volume), '77');
  assert.equal(mock.widgets.get(W.volumeText), '30');
  assert.equal(mock.widgets.get(W.selfview), 'fullscreen');
  assert.equal(mock.widgets.get(W.standby), 'halfwake');
  assert.equal(mock.widgets.get(W.speakerTrack), 'on');
  assert.equal(mock.widgets.has(W.scenes), false, 'no scene matches');
  const xml = xmlOf(mock);
  assert.match(xml, /<Name>Room settings<\/Name>/);
  assert.match(xml, /<Icon>Sliders<\/Icon>/);
  assert.match(xml, /<Location>HomeScreen<\/Location>/);
  assert.match(xml, /<PageId>prjRC_page_controls<\/PageId>/);
  assert.match(xml, /<PageId>prjRC_page_scenes<\/PageId>/);
  assert.match(xml, /<Name>Controls<\/Name>/);
  assert.match(xml, /<Name>Lecture<\/Name>/);
  assertContract(mock, { prefix: PREFIX });
});

test('a failed first Panel Save is tried again after 60 s; no widget is written before', async () => {
  const { mock, clock } = await boot({ status: LIVE, extraCommands: failingFirst('userinterface extensions panel save') });
  assert.equal(saves(mock).length, 1);
  assert.equal(mock.panelXml.has(PANEL), false);
  await clock.advance(30000);
  assert.equal(mock.commandsOf('userinterface extensions widget setvalue').length, 0);
  await clock.advance(31000);
  assert.equal(saves(mock).length, 2);
  assert.equal(mock.panelXml.has(PANEL), true);
  assert.equal(mock.widgets.get(W.volumeText), '30');
  await clock.advance(5 * 60000);
  assert.equal(saves(mock).length, 2, 'no further tries');
  assertContract(mock, { prefix: PREFIX, allowLogs: ['Saving the panel', 'could not be installed'] });
});

test('every widget is synced on start from the live state (German)', async () => {
  const { mock } = await boot({
    status: { ...LIVE, 'Audio Volume': '60', 'Video Selfview Mode': 'Off', 'Standby State': 'Off', 'Cameras SpeakerTrack Status': 'Inactive', 'Conference DoNotDisturb': 'Active' },
    config: { 'UserInterface Language': 'German' }
  });
  assert.equal(mock.widgets.get(W.volume), '153');
  assert.equal(mock.widgets.get(W.volumeText), '60');
  assert.equal(mock.widgets.get(W.selfview), 'off');
  assert.equal(mock.widgets.get(W.standby), 'awake');
  assert.equal(mock.widgets.get(W.speakerTrack), 'off');
  assert.equal(mock.widgets.get(W.scenes), 'lecture', 'volume 60, selfview off, Do Not Disturb on: the first scene is active');
  const xml = xmlOf(mock);
  assert.match(xml, /<Name>Raumeinstellungen<\/Name>/);
  assert.match(xml, /<Name>Steuerung<\/Name>/);
  assert.match(xml, /<Name>Szenen<\/Name>/);
  assert.match(xml, /<Name>Vorlesung<\/Name>/);
  assert.match(xml, /<Name>Lautstärke<\/Name>/);
  assertContract(mock, { prefix: PREFIX });
});

test('selfview in PIP mode is shown as pip', async () => {
  const { mock } = await boot({ status: { 'Video Selfview Mode': 'On', 'Video Selfview FullscreenMode': 'Off' } });
  assert.equal(mock.widgets.get(W.selfview), 'pip');
});

test('EnteringStandby is shown as standby', async () => {
  const { mock } = await boot({ status: { 'Standby State': 'EnteringStandby' } });
  assert.equal(mock.widgets.get(W.standby), 'standby');
});

test('widgets and panels of another macro do nothing', async () => {
  const run = await boot();
  const before = run.mock.commands.length;
  for (const id of ['volume', 'prjRC_volume2', 'selfview', 'prjRC_selfview2', 'panel_1', 'prjRC_scenes2']) {
    widget(run.mock, id, 'changed', '200');
    widget(run.mock, id, 'released', 'pip');
  }
  panelClicked(run.mock, 'panel_1');
  panelClicked(run.mock, PANEL + '2');
  await advance(run, 2000);
  assert.equal(run.mock.commands.length, before);
});

test('a status change after the start updates the widgets from the event value', async () => {
  const run = await boot();
  run.mock.setStatus('Video Selfview Mode', 'On');
  run.mock.setStatus('Standby State', 'Halfwake');
  run.mock.setStatus('Cameras SpeakerTrack Status', 'Active');
  await advance(run);
  assert.equal(run.mock.widgets.get(W.selfview), 'pip');
  assert.equal(run.mock.widgets.get(W.standby), 'halfwake');
  assert.equal(run.mock.widgets.get(W.speakerTrack), 'on');
  assert.equal(setValues(run.mock, W.selfview).length, 2);
  assertContract(run.mock, { prefix: PREFIX });
});

test('a language change rebuilds the panel and writes the widgets again', async () => {
  const run = await boot({ status: LIVE });
  const saves = run.mock.commandsOf('userinterface extensions panel save').length;
  const before = setValues(run.mock, W.volume).length;
  run.mock.setConfig('UserInterface Language', 'German');
  await advance(run, 1000);
  assert.equal(run.mock.commandsOf('userinterface extensions panel save').length, saves + 1);
  assert.match(xmlOf(run.mock), /<Name>Raumeinstellungen<\/Name>/);
  assert.equal(setValues(run.mock, W.volume).length, before + 1);
  assert.equal(run.mock.widgets.get(W.volume), '77');
  assertContract(run.mock, { prefix: PREFIX });
});

test('a rebuild waits while a page of the panel is open and runs when it is closed', async () => {
  const run = await boot({ overrides: { scenes: [SCENE_ALL] } });
  const saves = () => run.mock.commandsOf('userinterface extensions panel save').length;
  const before = saves();
  pageOpened(run.mock, 'prjRC_page_controls');
  await advance(run, 100);
  run.mock.setConfig('UserInterface Language', 'German');
  await advance(run, 1000);
  assert.equal(saves(), before, 'not saved while the page is open');
  pageClosed(run.mock, 'prjRC_page_controls');
  await advance(run, 1000);
  assert.equal(saves(), before + 1);
});

test('a page of another macro does not hold the rebuild back', async () => {
  const run = await boot();
  const before = run.mock.commandsOf('userinterface extensions panel save').length;
  pageOpened(run.mock, 'other_page');
  await advance(run, 100);
  run.mock.setConfig('UserInterface Language', 'German');
  await advance(run, 1000);
  assert.equal(run.mock.commandsOf('userinterface extensions panel save').length, before + 1);
});
