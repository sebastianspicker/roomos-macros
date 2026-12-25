import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  boot, restart, cleanupAll, advance, openReady, widget, xmlOf, logs, unescapedLogs, panelSaves, STORAGE_NAME, macroId, W, PREFIX, PANEL, PIN, MACROS
} from './helpers.js';
import { PROFILES } from '../support/macro-harness.js';
import { assertContract, assertNoPanelResave } from '../support/contract.js';

afterEach(cleanupAll);

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

const noPanel = (run) => {
  assert.equal(run.mock.panelXml.size, 0);
  assert.equal(panelSaves(run.mock).length, 0);
};

test('a missing PIN installs no panel and the warning explains how to set it', async () => {
  const run = await boot({ overrides: { pin: '' } });
  noPanel(run);
  assert.equal(logs(run.mock, 'error').length, 0);
  assert.equal(logs(run.mock, 'warn').length, 1);
  assert.match(unescapedLogs(run.mock), /No PIN is set.*pin: '4711'/);
  assert.equal(run.mock.macros.has(STORAGE_NAME), false, 'no storage macro without a panel');
  //no handler is registered: a widget event does nothing
  const before = run.mock.commands.length;
  widget(run.mock, W.apply, 'clicked', '');
  run.mock.emit('UserInterface Extensions Event PageOpened', { PageId: 'prjMM_page_overview' });
  await advance(run, 500);
  assert.equal(run.mock.commands.length, before);
});

for (const pin of ['123', '123456789', '12ab', ' 1234', 1234, null]) {
  test(`an invalid PIN (${JSON.stringify(pin)}) installs no panel and logs an error without the PIN`, async () => {
    const run = await boot({ overrides: { pin } });
    noPanel(run);
    assert.equal(logs(run.mock, 'error').length, 1);
    assert.match(unescapedLogs(run.mock), /The PIN is not valid/);
    if (typeof pin === 'string' && pin.length > 3) assert.ok(!unescapedLogs(run.mock).includes(pin));
  });
}

test('a panel from an earlier start is removed when the PIN is missing', async () => {
  const run = await boot({ overrides: { pin: '' }, panels: [{ PanelId: PANEL, Name: 'Macros (AV/IT)' }] });
  assert.equal(run.mock.panels.has(PANEL), false);
  assert.equal(run.mock.commandsOf('userinterface extensions panel remove').length, 1);
});

test('a valid PIN installs the panel in the settings area with two pages and, on a first start, only a placeholder list (no names are known yet)', async () => {
  const run = await boot();
  const xml = xmlOf(run.mock);
  assert.match(xml, /<PanelId>prjMM_panel<\/PanelId>/);
  assert.match(xml, /<Location>ControlPanel<\/Location>/);
  assert.match(xml, /<Icon>Disc<\/Icon>/);
  assert.match(xml, /<Name>Macros \(AV\/IT\)<\/Name>/);
  for (const page of ['Overview', 'Macros']) assert.ok(xml.includes(`<Name>${page}</Name>`), page);
  assert.match(xml, /<PageId>prjMM_page_overview<\/PageId>/);
  assert.match(xml, /<PageId>prjMM_page_macros<\/PageId>/);
  for (const id of Object.values(W)) assert.ok(xml.includes(`<WidgetId>${id}</WidgetId>`), id);
  assert.ok(!xml.includes('prjMM_macro_'), 'a first start knows no macros');
  assert.ok(!xml.includes('Fake_A'));
  assertContract(run.mock, { prefix: PREFIX });
  assert.ok(!unescapedLogs(run.mock).includes(PIN), 'the PIN is not logged');
  assert.ok(run.mock.macros.has(STORAGE_NAME));
});

test('after the PIN the panel has one row per macro, a toggle only where it can be switched', async () => {
  const run = await boot();
  await openReady(run);
  const xml = xmlOf(run.mock);
  for (const name of [...Object.keys(MACROS), 'Macro_Manager', STORAGE_NAME, 'USB_Mode_Version_2']) assert.ok(xml.includes(`<Name>${name}</Name>`), name);
  const toggles = [...xml.matchAll(/<WidgetId>(prjMM_macro_\d+)<\/WidgetId>/g)].map((m) => m[1]);
  assert.deepEqual(toggles, ['prjMM_macro_0', 'prjMM_macro_1', 'prjMM_macro_2']);
  assertContract(run.mock, { prefix: PREFIX });
});

for (const profile of Object.keys(PROFILES)) {
  test(`${profile}: the contract holds before and after the PIN, and a restart saves nothing again`, async () => {
    const first = await boot({ profile });
    assertContract(first.mock, { prefix: PREFIX });
    await openReady(first);
    assertContract(first.mock, { prefix: PREFIX });
    assert.ok(first.mock.widgets.get(W.usage));
    const second = await restart(first);
    assertContract(second.mock, { prefix: PREFIX });
    assertNoPanelResave(first.mock, second.mock);
    assert.equal(panelSaves(second.mock).length, 0, 'the rows come from the storage, so the XML is the same');
    assert.equal(xmlOf(second.mock), xmlOf(first.mock));
  });
}

test('German texts, location and icon are configurable, a text can be overridden', async () => {
  const run = await boot({
    overrides: { location: 'HomeScreen', icon: 'Info', texts: { de: { pageMacros: 'Alle Makros' } } },
    config: { 'UserInterface Language': 'German' }
  });
  const xml = xmlOf(run.mock);
  assert.match(xml, /<Name>Makros \(Medientechnik\)<\/Name>/);
  assert.match(xml, /<Name>Übersicht<\/Name>/);
  assert.match(xml, /<Name>Alle Makros<\/Name>/);
  assert.match(xml, /<Location>HomeScreen<\/Location>/);
  assert.match(xml, /<Icon>Info<\/Icon>/);
});

test('invalid options fall back to the defaults with a warning', async () => {
  const run = await boot({
    overrides: { location: 'Nowhere', unlockMinutes: 0, storageLimitKb: 0, warnPercent: 101, maxRows: 0, startupCheck: 'yes', protectedMacros: 'x', icon: 'a b' }
  });
  const text = unescapedLogs(run.mock);
  for (const part of ['location', 'unlockMinutes', 'storageLimitKb', 'warnPercent', 'maxRows', 'startupCheck', 'protectedMacros', 'icon']) assert.match(text, new RegExp(part));
  assert.match(xmlOf(run.mock), /<Location>ControlPanel<\/Location>/);
  assert.ok(!text.includes(PIN));
});

test('widgets and panels of other macros do nothing', async () => {
  const run = await boot();
  const before = run.mock.commands.length;
  for (const id of ['apply', 'prjMM_apply2', 'prjMM_macro', 'prjMM_macro_x', 'panel_1', 'prjSP_refresh']) {
    widget(run.mock, id, 'changed', 'on');
    widget(run.mock, id, 'clicked', '');
  }
  await advance(run, 2000);
  assert.equal(run.mock.commands.length, before);
});

test('a panel that cannot be saved is not shown as ready; it is tried again after a minute with a warning', async () => {
  const run = await boot({ prelude: "globalThis.__xapi.failCommand('userinterface extensions panel save', new Error('busy'), { times: 1 });" });
  assert.equal(run.mock.panelXml.size, 0);
  assert.equal(run.mock.commandsOf('userinterface extensions widget setvalue').length, 0, 'no widget is written to a panel that is not there');
  assert.ok(logs(run.mock, 'warn').some((l) => /could not be saved, trying again in 60 s/.test(JSON.stringify(l.args))));
  //a macro in the panel rows is ignored while the panel is not on the device
  widget(run.mock, macroId(0), 'changed', 'off');
  await advance(run, 54000);
  assert.equal(run.mock.panelXml.size, 0);
  await advance(run, 10000);
  assert.ok(xmlOf(run.mock).includes('<PanelId>prjMM_panel</PanelId>'));
  assertContract(run.mock, { prefix: PREFIX, allowLogs: [/could not be saved/, /Saving the panel/] });
});

test('dist carries the licence', () => {
  const code = fs.readFileSync(path.join(ROOT, 'dist', 'Macro_Manager.js'), 'utf8');
  assert.match(code, /^Macro_Manager \d+-\d+-\d+$/m);
  assert.ok(code.includes('Copyright (c) 2026 Sebastian J. Spicker'));
});

test('protectedMacros as a text protects that macro besides the default ones, [] protects none', async () => {
  for (const [protectedMacros, expected] of [['Fake_A', [0, 1]], [[7], [0, 1, 2]], [[], [0, 1, 2, 3, 4]]]) {
    const run = await boot({ overrides: { protectedMacros }, macros: { Settings_Pro: '//x' } });
    await openReady(run);
    const toggles = [0, 1, 2, 3, 4, 5].filter((index) => xmlOf(run.mock).includes(`<WidgetId>${macroId(index)}</WidgetId>`));
    assert.deepEqual(toggles, expected, JSON.stringify(protectedMacros));
    cleanupAll();
  }
});
