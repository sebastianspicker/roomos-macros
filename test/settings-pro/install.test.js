import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { boot, restart, cleanupAll, widget, advance, xmlOf, logs, allLogs, setValues, W, PREFIX, PANEL, PIN } from './helpers.js';
import { assertContract, assertNoPanelResave } from '../support/contract.js';

afterEach(cleanupAll);

const noPanel = (run) => {
  assert.equal(run.mock.panelXml.size, 0);
  assert.equal(run.mock.commandsOf('userinterface extensions panel save').length, 0);
};

test('a missing PIN installs no panel and the warning explains how to set it', async () => {
  const run = await boot({ overrides: { pin: '' } });
  noPanel(run);
  assert.equal(logs(run.mock, 'error').length, 0);
  const warns = logs(run.mock, 'warn');
  assert.equal(warns.length, 1);
  assert.match(allLogs(run.mock), /No PIN is set.*pin: '4711'/);
  //no handler is registered: a widget event does nothing
  const before = run.mock.commands.length;
  widget(run.mock, W.webOpen, 'clicked', '');
  await advance(run, 500);
  assert.equal(run.mock.commands.length, before);
});

for (const pin of ['123', '123456789', '12ab', ' 1234', 1234, null]) {
  test(`an invalid PIN (${JSON.stringify(pin)}) installs no panel and logs an error without the PIN`, async () => {
    const run = await boot({ overrides: { pin } });
    noPanel(run);
    assert.equal(logs(run.mock, 'error').length, 1);
    assert.match(allLogs(run.mock), /The PIN is not valid/);
    if (typeof pin === 'string' && pin.length > 3) assert.ok(!allLogs(run.mock).includes(pin));
  });
}

test('a panel from an earlier start is removed when the PIN is missing', async () => {
  const run = await boot({ overrides: { pin: '' }, panels: [{ PanelId: PANEL, Name: 'AV settings' }] });
  assert.equal(run.mock.panels.has(PANEL), false);
  assert.equal(run.mock.commandsOf('userinterface extensions panel remove').length, 1);
});

test('a valid PIN installs the panel in the settings area with the Sliders icon', async () => {
  const run = await boot();
  const xml = xmlOf(run.mock);
  assert.match(xml, /<PanelId>prjSP_panel<\/PanelId>/);
  assert.match(xml, /<Location>ControlPanel<\/Location>/);
  assert.match(xml, /<Icon>Sliders<\/Icon>/);
  assert.match(xml, /<Name>AV settings<\/Name>/);
  for (const page of ['General', 'Immersive Share', 'Web']) assert.ok(xml.includes(`<Name>${page}</Name>`), page);
  assert.match(xml, /<PageId>prjSP_page_general<\/PageId>/);
  assert.match(xml, /<PageId>prjSP_page_web<\/PageId>/);
  assertContract(run.mock, { prefix: PREFIX });
  assert.ok(!allLogs(run.mock).includes(PIN), 'the PIN is not logged');
});

test('German texts, location and icon are configurable', async () => {
  const run = await boot({
    overrides: { location: 'HomeScreen', icon: 'Info', texts: { de: { pageWeb: 'Internet' } } },
    config: { 'UserInterface Language': 'German' }
  });
  const xml = xmlOf(run.mock);
  assert.match(xml, /<Name>Technik-Einstellungen<\/Name>/);
  assert.match(xml, /<Name>Allgemein<\/Name>/);
  assert.match(xml, /<Name>Internet<\/Name>/);
  assert.match(xml, /<Location>HomeScreen<\/Location>/);
  assert.match(xml, /<Icon>Info<\/Icon>/);
});

test('invalid options fall back to the defaults with a warning', async () => {
  const run = await boot({ overrides: { location: 'Nowhere', unlockMinutes: 0, remoteDebuggingMinutes: 1000, searchUrl: 'ftp://x/{q}', icon: 'a b' } });
  const text = allLogs(run.mock);
  for (const part of ['location', 'unlockMinutes', 'remoteDebuggingMinutes', 'searchUrl', 'icon']) assert.match(text, new RegExp(part));
  assert.match(xmlOf(run.mock), /<Location>ControlPanel<\/Location>/);
  assert.ok(!text.includes(PIN));
});

test('the panel is not saved again on a restart', async () => {
  const first = await boot();
  const second = await restart(first);
  assertNoPanelResave(first.mock, second.mock);
  assertContract(second.mock, { prefix: PREFIX });
});

test('widgets and panels of other macros do nothing', async () => {
  const run = await boot();
  const before = run.mock.commands.length;
  for (const id of ['ultrasound', 'prjSP_ultrasound2', 'settingspro-selfview', 'panel_1', 'prjSP_web']) {
    widget(run.mock, id, 'changed', 'on');
    widget(run.mock, id, 'clicked', '');
  }
  await advance(run, 2000);
  assert.equal(run.mock.commands.length, before);
});

test('a panel that cannot be saved is not shown as ready; it is tried again after a minute with a warning', async () => {
  const run = await boot({ prelude: "globalThis.__xapi.failCommand('userinterface extensions panel save', new Error('busy'), { times: 1 });" });
  assert.equal(run.mock.panelXml.size, 0);
  assert.equal(run.mock.widgets.size, 0, 'no widget is written to a panel that is not there');
  assert.equal(run.mock.commandsOf('userinterface extensions widget setvalue').length, 0);
  assert.ok(logs(run.mock, 'warn').some((l) => /could not be saved, trying again in 60 s/.test(JSON.stringify(l.args))));
  await advance(run, 54000);
  assert.equal(run.mock.panelXml.size, 0);
  await advance(run, 10000);
  assert.ok(xmlOf(run.mock).includes('<PanelId>prjSP_panel</PanelId>'));
  assert.equal(run.mock.widgets.get(W.halfwake), 'off', 'the widgets are written once the panel exists');
  assert.ok(setValues(run.mock, W.halfwake).length > 0);
  assertContract(run.mock, { prefix: PREFIX, allowLogs: [/could not be saved/, /Saving the panel/] });
});

test('a panel that keeps failing is tried again every minute', async () => {
  const run = await boot({ prelude: "globalThis.__xapi.failCommand('userinterface extensions panel save', new Error('busy'), { times: 2 });" });
  await advance(run, 61000);
  assert.equal(run.mock.panelXml.size, 0);
  assert.equal(run.mock.commandsOf('userinterface extensions widget setvalue').length, 0);
  await advance(run, 60000);
  assert.equal(run.mock.panelXml.size, 1);
});

test('a panel from an earlier start is removed when the panel cannot be set up', async () => {
  //setUpPanel compares the record of the support probes with JSON.stringify: a throw there breaks it
  const prelude = 'globalThis.__origStringify = JSON.stringify; JSON.stringify = (v, ...a) => { if (v && typeof v === \'object\' && \'ultrasound\' in v) throw new Error(\'broken\'); return globalThis.__origStringify(v, ...a); };';
  try {
    const run = await boot({ prelude, panels: [{ PanelId: PANEL, Name: 'AV settings' }] });
    assert.ok(logs(run.mock, 'error').some((l) => JSON.stringify(l.args).includes('The panel could not be set up')), 'setUpPanel threw');
    assert.equal(run.mock.panels.has(PANEL), false);
  } finally {
    if (globalThis.__origStringify) JSON.stringify = globalThis.__origStringify;
  }
});
