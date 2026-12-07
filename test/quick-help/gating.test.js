import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { boot, advance, cleanupAll, pageIds, textsOf, saves, activeFlags, withMacros, logsOf, PREFIX } from './helpers.js';
import { assertContract } from '../support/contract.js';

// The macros import 'xapi', which the harness maps to the mock: they are loaded after the helpers
const { texts: usbTexts } = await import('../../macros/usb-mode/config.js');
const { texts: zoomTexts } = await import('../../macros/join-zoom/texts.js');
const { texts: sipTexts } = await import('../../macros/sip-join/texts.js');
const { texts: helpTexts } = await import('../../macros/help-button/texts.js');
const { texts: resetTexts } = await import('../../macros/room-reset/texts.js');
const usb = await import('../../macros/usb-mode/constants.js');
const zoom = await import('../../macros/join-zoom/constants.js');
const sip = await import('../../macros/sip-join/constants.js');
const help = await import('../../macros/help-button/constants.js');
const reset = await import('../../macros/room-reset/constants.js');

afterEach(cleanupAll);

const ALL = ['usbmode', 'zoom', 'sip', 'report', 'reset'];
const MINUTE = 60000;

test('the panel ids Quick_Help looks for are the ones of the macros', () => {
  assert.deepEqual([usb.PANEL_ENABLE, usb.PANEL_DISABLE, zoom.PANEL_JOIN, sip.PANEL_ID, help.PANEL_ID, reset.PANEL_ID],
    ['prjUSB_widget_disabled', 'prjUSB_widget_enabled', 'prjZOOM_join', 'prjSIP_join', 'prjHELP_panel', 'prjRR_panel']);
});

test('the topics name the buttons the other macros show (a rename there breaks this test)', async () => {
  const run = await boot(withMacros(...ALL));
  const lines = (id) => {
    const xml = run.mock.panelXml.get('prjQH_panel');
    const page = xml.split('<Page>').find((part) => part.includes(`prjQH_page_${id}<`)) ?? '';
    return [...page.matchAll(/<Name>(.*?)<\/Name>/g)].map((m) => m[1]).join('\n').replace(/&apos;|&#39;/g, '\'');
  };
  assert.deepEqual(pageIds(run.mock).length, 6);
  const expected = {
    usbmode: [usbTexts.en.panelEnable, usbTexts.en.panelDisable],
    zoom: [zoomTexts.en.panelName],
    sip: [sipTexts.en.panelName],
    report: [helpTexts.en.panelName],
    reset: [resetTexts.en.panelName]
  };
  for (const [id, names] of Object.entries(expected)) {
    for (const name of names) assert.ok(lines(id).includes(`'${name}'`), `${id} (en) names '${name}'`);
  }
  // German: boot again with the device in German
  const de = await boot({ ...withMacros(...ALL), config: { 'UserInterface Language': 'German' } });
  const deLines = (id) => {
    const page = de.mock.panelXml.get('prjQH_panel').split('<Page>').find((part) => part.includes(`prjQH_page_${id}<`)) ?? '';
    return [...page.matchAll(/<Name>(.*?)<\/Name>/g)].map((m) => m[1]).join('\n');
  };
  const expectedDe = {
    usbmode: [usbTexts.de.panelEnable, usbTexts.de.panelDisable],
    zoom: [zoomTexts.de.panelName],
    sip: [sipTexts.de.panelName],
    report: [helpTexts.de.panelName],
    reset: [resetTexts.de.panelName]
  };
  for (const [id, names] of Object.entries(expectedDe)) {
    for (const name of names) assert.ok(deLines(id).includes(`'${name}'`), `${id} (de) names '${name}'`);
  }
});

test('an inactive macro gives no topic', async () => {
  const run = await boot({ ...withMacros(...ALL), extraCommands: activeFlags(['Join_Zoom', 'USB_Mode_Version_2']) });
  assert.deepEqual(pageIds(run.mock), ['prjQH_page_sip', 'prjQH_page_report', 'prjQH_page_reset', 'prjQH_page_laptop']);
  assertContract(run.mock, { prefix: PREFIX });
});

test('a macro without its button gives no topic (Help_Button without a target saves no panel)', async () => {
  const both = withMacros('report', 'zoom');
  const run = await boot({ macros: both.macros, panels: both.panels.filter((panel) => panel.PanelId !== 'prjHELP_panel') });
  assert.deepEqual(pageIds(run.mock), ['prjQH_page_zoom', 'prjQH_page_laptop']);
});

test('Room_Reset needs only the active macro; the sentence about its button needs the button', async () => {
  const without = await boot({ macros: withMacros('reset').macros });
  assert.deepEqual(pageIds(without.mock), ['prjQH_page_reset', 'prjQH_page_laptop']);
  assert.deepEqual(textsOf(without.mock).filter((t) => t.includes('Reset room')), []);
  assert.ok(textsOf(without.mock).includes('The room resets itself after the meeting.'));
  const withButton = await boot(withMacros('reset'));
  assert.deepEqual(textsOf(withButton.mock).filter((t) => t.includes('Reset room')).length, 1);

  const inactive = await boot({ ...withMacros('reset'), extraCommands: activeFlags(['Room_Reset']) });
  assert.deepEqual(pageIds(inactive.mock), ['prjQH_page_laptop']);
});

test('a button that another macro saves later adds the topic after the look at 60 s, once', async () => {
  const run = await boot({ macros: withMacros('zoom').macros });
  assert.deepEqual(pageIds(run.mock), ['prjQH_page_laptop']);
  assert.equal(saves(run.mock).length, 1);
  run.mock.addPanel({ PanelId: 'prjZOOM_join', Name: 'Join Zoom' });
  // the boot waited 5 s; nothing changes before the minute is over
  await advance(run, 50 * 1000);
  assert.deepEqual(pageIds(run.mock), ['prjQH_page_laptop']);
  await advance(run, 10 * 1000);
  assert.deepEqual(pageIds(run.mock), ['prjQH_page_zoom', 'prjQH_page_laptop']);
  assert.equal(saves(run.mock).length, 2);
  // later looks find the same and save nothing
  await advance(run, 35 * MINUTE);
  assert.equal(saves(run.mock).length, 2);
  assert.equal(logsOf(run.mock, 'warn').length, 0);
  assertContract(run.mock, { prefix: PREFIX });
});

test('a panel that appears after the first look is found by the look every 10 minutes', async () => {
  const run = await boot();
  await advance(run, 2 * MINUTE);
  run.mock.addPanel({ PanelId: 'prjSIP_join', Name: 'Video conference' });
  run.mock.macros.set('SIP_Join', '/* macro */');
  await advance(run, 5 * MINUTE);
  assert.deepEqual(pageIds(run.mock), ['prjQH_page_laptop']);
  await advance(run, 6 * MINUTE);
  assert.deepEqual(pageIds(run.mock), ['prjQH_page_sip', 'prjQH_page_laptop']);
});

test('a look that fails keeps the topics', async () => {
  const run = await boot(withMacros('zoom'));
  assert.deepEqual(pageIds(run.mock), ['prjQH_page_zoom', 'prjQH_page_laptop']);
  run.mock.failCommand('userinterface extensions list', new Error('busy'));
  await advance(run, 2 * MINUTE);
  assert.deepEqual(pageIds(run.mock), ['prjQH_page_zoom', 'prjQH_page_laptop']);
  assert.equal(saves(run.mock).length, 1);
});

test('the look is off when builtInTopics is false', async () => {
  const run = await boot({ overrides: { builtInTopics: false, topics: [{ id: 'own', title: { en: 'Own' }, lines: { en: ['x'] } }] }, ...withMacros('zoom') });
  await advance(run, 12 * MINUTE);
  assert.deepEqual(pageIds(run.mock), ['prjQH_page_own']);
  assert.equal(saves(run.mock).length, 1);
});
