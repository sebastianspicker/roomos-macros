import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import '../../scripts/simulator/loader.js';
import { MACROS as COLLECTION } from '../../scripts/collection.js';
import {
  boot, restart, cleanupAll, advance, press, open, openReady, setValues, xmlOf, alerts, unescapedLogs, panelSaves, W, macroId, sizeId, STORAGE_NAME, MACROS, PANEL, CLOSED
} from './helpers.js';

afterEach(cleanupAll);

const { switchable, summarize, describeRuntime } = await import('../../macros/macro-manager/device.js');
const { utf8Length } = await import('../../macros/shared/macros.js');

test('utf8Length counts UTF-8 bytes, not characters', () => {
  assert.equal(utf8Length(''), 0);
  assert.equal(utf8Length('abc'), 3);
  assert.equal(utf8Length('ä'), 2);
  assert.equal(utf8Length('€'), 3);
  assert.equal(utf8Length('😀'), 4);
  assert.equal(utf8Length('a😀ä'), 7);
  //a lone surrogate is written as the replacement character (3 bytes), like TextEncoder does
  assert.equal(utf8Length('\ud83d'), 3);
  assert.equal(utf8Length('\ude00a'), 4);
  for (const text of ['Grüße', '日本語', 'x😀y😀', 'plain']) assert.equal(utf8Length(text), Buffer.byteLength(text, 'utf8'), text);
});

test('switchable: not the manager, no storage macro, no protected macro, only names', () => {
  const options = { self: 'Macro_Manager', protectedMacros: ['Scheduler'] };
  assert.equal(switchable('Fake_A', options), true);
  assert.equal(switchable('USB_Mode_Version_2', options), true);
  assert.equal(switchable('Macro_Manager', options), false);
  assert.equal(switchable('Settings_Pro_Storage', options), false);
  assert.equal(switchable('Macro_Manager_Storage', options), false);
  assert.equal(switchable('_Storage', options), false);
  assert.equal(switchable('Memory_Storage', options), false);
  assert.equal(switchable('Scheduler', options), false);
  assert.equal(switchable('scheduler', options), true, 'names are compared exactly');
  assert.equal(switchable('Storage_Test', options), true, 'only the ending _Storage counts');
  //the manager under another name
  assert.equal(switchable('Manager2', { self: 'Manager2' }), false);
  for (const bad of ['', undefined, null, 5, {}, ['Fake_A']]) assert.equal(switchable(bad, options), false, JSON.stringify(bad));
  assert.equal(switchable('Fake_A'), true);
  assert.equal(switchable('Fake_A', { protectedMacros: 'Fake_A' }), true, 'a protectedMacros that is no list protects nothing (main.js repairs it)');
});

test('summarize: the warning starts at the percentage, an unknown size is counted apart', () => {
  const options = { limitKb: 1000, warnPercent: 80 };
  assert.deepEqual(summarize([{ bytes: 819199 }], options).warn, false);
  assert.deepEqual(summarize([{ bytes: 819200 }], options).warn, true);
  const partial = summarize([{ bytes: 100 }, { bytes: undefined }, { bytes: 0 }], options);
  assert.equal(partial.totalBytes, 100);
  assert.equal(partial.unknown, 1);
});

test('describeRuntime shows the answer as it is', () => {
  assert.equal(describeRuntime('Running'), 'Running');
  assert.equal(describeRuntime({ Status: 'Running' }), 'Running');
  assert.equal(describeRuntime({ State: 'Stopped' }), 'Stopped');
  assert.equal(describeRuntime({ Version: 2, Mode: 'x', Nested: { a: 1 } }), 'Version: 2, Mode: x');
  assert.equal(describeRuntime(undefined), '');
  assert.equal(describeRuntime(null), '');
});

test('the overview shows the runtime, the macros and the storage; sizes are in UTF-8 bytes', async () => {
  //1024 bytes each: 512 times a two-byte character, 256 times a four-byte character
  const run = await boot({ macros: { Fake_A: 'ä'.repeat(512), Fake_B: '😀'.repeat(256) } });
  run.mock.runtimeState = 'Running';
  await openReady(run);
  const { widgets } = run.mock;
  assert.equal(widgets.get(W.runtime), 'Running');
  assert.equal(widgets.get(W.count), '6 of 6 on');
  assert.match(widgets.get(W.usage), /^\d+\.\d KB of 2048 KB \(0 %\)$/);
  assert.equal(widgets.get(W.warning), 'Enough space left.');
  assert.equal(widgets.get(W.pending), 'No changes pending');
  assert.equal(widgets.get(sizeId(0)), '1.0 KB');
  assert.equal(widgets.get(sizeId(1)), '1.0 KB');
  assert.equal(widgets.get(sizeId(2)), '0.1 KB');
  assert.equal(widgets.get(macroId(0)), 'on');
  //the rows without a toggle show the state as text
  assert.match(widgets.get(sizeId(3)), /^\d+\.\d KB, on$/);
  assert.match(widgets.get(sizeId(4)), /^\d+\.\d KB, on$/);
  assert.equal(widgets.get(macroId(3)), undefined);
  assert.equal(widgets.get(macroId(4)), undefined);
});

test('the total is the sum of the sizes in bytes', async () => {
  const run = await boot({ overrides: { storageLimitKb: 10 } });
  await openReady(run);
  const bytes = (entries) => entries.reduce((sum, [, content]) => sum + Buffer.byteLength(content, 'utf8'), 0);
  const all = bytes([...run.mock.macros]);
  const others = bytes([...run.mock.macros].filter(([name]) => name !== STORAGE_NAME));
  const shown = Number(/^([\d.]+) KB of 10 KB/.exec(run.mock.widgets.get(W.usage))[1]);
  //the rows of the panel are written to the storage after the reading, so the storage is a little larger now
  assert.ok(shown >= others / 1024 - 0.05 && shown <= all / 1024 + 0.05, `${shown} KB, the macros hold ${(others / 1024).toFixed(1)} to ${(all / 1024).toFixed(1)} KB`);
});

test('a state that is missing shows ?, has no toggle, and the macro cannot be staged', async () => {
  const run = await boot();
  (run.mock.macroActive ??= new Map()).set('Fake_C', null);
  await openReady(run);
  assert.equal(run.mock.widgets.get(sizeId(2)), '0.1 KB, ?');
  assert.ok(!xmlOf(run.mock).includes('prjMM_macro_2'));
  assert.equal(run.mock.widgets.get(W.count), '5 of 6 on, 1 unknown');
  await press(run, macroId(2), 'changed', 'off');
  assert.equal(run.mock.widgets.get(W.pending), 'No changes pending');
});

test('a size that cannot be read is unknown, never 0, and the total says "at least"', async () => {
  const run = await boot();
  run.mock.failCommand('macros macro get', new Error('busy'), { match: (args) => args?.Name === 'Fake_B' && args.Content === 'True' });
  await openReady(run);
  assert.equal(run.mock.widgets.get(sizeId(1)), '?');
  assert.match(run.mock.widgets.get(W.usage), /^at least \d+\.\d KB of 2048 KB \(0 %\)$/);
  assert.match(unescapedLogs(run.mock), /Reading the size of .{1,2}Fake_B.{1,2} failed/);
  assert.equal(run.mock.widgets.get(sizeId(0)), '0.0 KB');
});

test('a read without a content is unknown as well', async () => {
  const run = await boot();
  run.mock.noContent = new Set(['Fake_C']);
  await openReady(run);
  assert.equal(run.mock.widgets.get(sizeId(2)), '?');
  assert.match(run.mock.widgets.get(W.usage), /^at least /);
});

test('the warning shows at warnPercent and above, not below', async () => {
  const over = await boot({ overrides: { storageLimitKb: 3, warnPercent: 50 } });
  await openReady(over);
  assert.match(over.mock.widgets.get(W.warning), /^Warning: \d+ % used, the warning starts at 50 %\.$/);
  const under = await boot({ overrides: { storageLimitKb: 3, warnPercent: 99 } });
  await openReady(under);
  assert.equal(under.mock.widgets.get(W.warning), 'Enough space left.');
});

test('the runtime state that cannot be read shows ?', async () => {
  const run = await boot({ extraCommands: { 'macros runtime status': () => Promise.reject(new Error('no such command')) } });
  await openReady(run);
  assert.equal(run.mock.widgets.get(W.runtime), '?');
  assert.ok(run.mock.widgets.get(W.usage), 'the rest is shown');
});

test('a list that cannot be read shows an alert and changes nothing', async () => {
  const run = await boot();
  const saves = panelSaves(run.mock).length;
  run.mock.failCommand('macros macro get', new Error('busy'), { match: (args) => args?.Name === undefined });
  await open(run);
  assert.equal(alerts(run.mock).length, 1);
  assert.match(alerts(run.mock)[0].args.Text, /could not be read/);
  assert.equal(setValues(run.mock, W.usage).length, 0);
  assert.equal(panelSaves(run.mock).length, saves, 'only the panel of the start');
});

test('maxRows: the other macros are named in the log and counted in the total, not in the panel', async () => {
  const run = await boot({ overrides: { maxRows: 2 } });
  await openReady(run);
  const xml = xmlOf(run.mock);
  assert.ok(xml.includes('<Name>Fake_A</Name>') && xml.includes('<Name>Fake_B</Name>'));
  assert.ok(!xml.includes('<Name>Fake_C</Name>'));
  assert.ok(!xml.includes('prjMM_size_2'));
  assert.match(run.mock.widgets.get(W.count), /6 of 6 on 4 more are not listed \(see the log\)\.$/);
  assert.match(unescapedLogs(run.mock), /4 macro\(s\) are not rows of the panel \(maxRows is 2\): Fake_C, USB_Mode_Version_2, Macro_Manager, Macro_Manager_Storage/);
  assert.match(run.mock.widgets.get(W.usage), /^\d+\.\d KB of/);
});

test('protectedMacros are listed without a toggle', async () => {
  const run = await boot({ overrides: { protectedMacros: ['Fake_C', 'USB_Mode_Version_2'] } });
  await openReady(run);
  assert.ok(!xmlOf(run.mock).includes('prjMM_macro_2'));
  assert.equal(run.mock.widgets.get(sizeId(2)), '0.1 KB, on');
  assert.ok(xmlOf(run.mock).includes('prjMM_macro_1'));
});

test('a changed list is saved when the panel is closed, never while it is open; an unchanged list is not saved', async () => {
  const run = await boot();
  await openReady(run);
  const saves = panelSaves(run.mock).length;
  await press(run, W.refresh, 'clicked', '');
  run.mock.emit(CLOSED, { PageId: 'prjMM_page_overview' });
  await advance(run, 1200);
  assert.equal(panelSaves(run.mock).length, saves, 'same list, no save');
  await open(run);
  run.mock.macros.set('Fake_D', 'dddd');
  await press(run, W.refresh, 'clicked', '');
  assert.equal(panelSaves(run.mock).length, saves, 'no save while a page is open');
  assert.ok(!xmlOf(run.mock).includes('<Name>Fake_D</Name>'));
  assert.match(run.mock.widgets.get(W.notice), /^The list of macros changed\./);
  assert.equal(run.mock.widgets.get(W.count), '7 of 7 on', 'the overview shows the new data');
  run.mock.emit(CLOSED, { PageId: 'prjMM_page_overview' });
  await advance(run, 1200);
  assert.equal(panelSaves(run.mock).length, saves + 1);
  assert.ok(xmlOf(run.mock).includes('<Name>Fake_D</Name>'));
  await open(run);
  assert.equal(run.mock.widgets.get(sizeId(3)), '0.0 KB');
  assert.equal(run.mock.widgets.get(W.notice), '–');
  //a macro that went away
  run.mock.macros.delete('Fake_A');
  await press(run, W.refresh, 'clicked', '');
  run.mock.emit(CLOSED, { PageId: 'prjMM_page_overview' });
  await advance(run, 1200);
  assert.equal(panelSaves(run.mock).length, saves + 2);
  assert.ok(!xmlOf(run.mock).includes('<Name>Fake_A</Name>'));
  //the new rows survive a restart without a save
  const second = await restart(run);
  assert.equal(panelSaves(second.mock).length, 0);
  assert.equal(xmlOf(second.mock), xmlOf(run.mock));
  assert.ok(second.mock.panels.has(PANEL));
});

test('German texts in the widgets', async () => {
  const run = await boot({ config: { 'UserInterface Language': 'German' }, macros: { Fake_B: 'b'.repeat(1536) } });
  await openReady(run);
  assert.equal(run.mock.widgets.get(W.count), '6 von 6 an');
  assert.equal(run.mock.widgets.get(W.pending), 'Keine Änderungen vorgemerkt');
  assert.equal(run.mock.widgets.get(W.warning), 'Noch genug Platz.');
  assert.match(run.mock.widgets.get(W.usage), /^\d+,\d KB von 2048 KB \(0 %\)$/);
  assert.equal(run.mock.widgets.get(sizeId(1)), '1,5 KB');
  assert.match(run.mock.widgets.get(sizeId(3)), /, an$/);
});

test('with the whole collection on the device the switchable macros are rows and the storage macros are left out', async () => {
  const names = COLLECTION.map((macro) => macro.name).filter((name) => name !== 'Macro_Manager');
  const macros = Object.fromEntries([...names, ...names.map((name) => `${name}_Storage`), 'Memory_Storage'].map((name) => [name, 'x']));
  const run = await boot({ macros, overrides: { protectedMacros: [] } });
  await openReady(run);
  const xml = xmlOf(run.mock);
  const known = new Set([...Object.keys(macros), ...Object.keys(MACROS), 'Macro_Manager', STORAGE_NAME]);
  const rows = [...xml.matchAll(/<Name>([^<]+)<\/Name>/g)].map((m) => m[1]).filter((name) => known.has(name));
  assert.ok(known.size >= 44, 'a realistic list');
  assert.equal(rows.length, 30);
  for (const name of ['USB_Mode_Version_2', 'Settings_Pro', 'Scheduler', 'SIP_Join', 'Soft_Mute']) assert.ok(rows.includes(name), name);
  const firstStorage = rows.findIndex((name) => name.endsWith('_Storage') || name === 'Memory_Storage');
  assert.ok(firstStorage > 0 && rows.slice(firstStorage).every((name) => !switchable(name, { self: 'Macro_Manager' })), 'no storage macro before a switchable one');
  assert.deepEqual(rows.filter((name) => !name.endsWith('_Storage') && name !== 'Memory_Storage' && name !== 'Macro_Manager').length, names.length + 3, 'every switchable macro has a row');
  const tight = await boot({ macros, overrides: { protectedMacros: [], maxRows: 24 } });
  await openReady(tight);
  assert.ok(!/<Name>[^<]*_Storage<\/Name>/.test(xmlOf(tight.mock)), 'with 24 rows no storage macro takes one');
  assert.match(unescapedLogs(run.mock), /macro\(s\) are not rows of the panel \(maxRows is 30\): .*_Storage/);
});

test('with the whole collection and the default configuration the protected USB_Mode_Version_2 still has a row, without a toggle', async () => {
  const names = COLLECTION.map((macro) => macro.name).filter((name) => name !== 'Macro_Manager');
  const macros = Object.fromEntries([...names, ...names.map((name) => `${name}_Storage`), 'Memory_Storage'].map((name) => [name, 'x']));
  const run = await boot({ macros });
  await openReady(run);
  const xml = xmlOf(run.mock);
  const known = new Set([...Object.keys(macros), ...Object.keys(MACROS), 'Macro_Manager', STORAGE_NAME]);
  const rows = [...xml.matchAll(/<Name>([^<]+)<\/Name>/g)].map((m) => m[1]).filter((name) => known.has(name));
  const row = rows.indexOf('USB_Mode_Version_2') + 1;
  assert.ok(row > 0, 'USB_Mode_Version_2 is a row');
  assert.ok(rows.slice(0, row - 1).every((name) => switchable(name, { self: 'Macro_Manager' })), 'only switchable macros before it');
  assert.ok(rows.slice(row).some((name) => name.endsWith('_Storage')), 'storage macros after it');
  assert.ok(!xml.includes(`>${macroId(row)}<`), 'no toggle');
  assert.equal(run.mock.widgets.get(sizeId(row)).endsWith(', on'), true, 'the row shows its state');
  const leftOut = /not rows of the panel \(maxRows is 30\): ([^"]*)/.exec(unescapedLogs(run.mock));
  assert.ok(leftOut && !leftOut[1].includes('USB_Mode_Version_2') && leftOut[1].includes('_Storage'), 'storage macros are left out, USB mode is not');
});

test('with the default configuration USB_Mode_Version_2 is listed but cannot be switched', async () => {
  const run = await boot();
  await openReady(run);
  assert.ok(xmlOf(run.mock).includes('<Name>USB_Mode_Version_2</Name>'));
  assert.ok(!xmlOf(run.mock).includes('prjMM_macro_5'), 'no toggle');
  assert.equal(run.mock.widgets.get(sizeId(5)).endsWith(', on'), true);
  await press(run, macroId(5), 'changed', 'off');
  assert.equal(run.mock.widgets.get(W.pending), 'No changes pending');
  assert.equal(switchable('USB_Mode_Version_2', { self: 'Macro_Manager', protectedMacros: ['USB_Mode_Version_2'] }), false);
});
