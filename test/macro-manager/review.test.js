import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import '../../scripts/simulator/loader.js';
import {
  boot, cleanupAll, advance, press, pressApply, open, openReady, enterPin, answer, pinPrompts, prompts, alerts, switches, restarts, panelSaves,
  unescapedLogs, xmlOf, W, macroId, sizeId, sizeReads, OPENED, CLOSED
} from './helpers.js';

afterEach(cleanupAll);

const { safeName, switchable } = await import('../../macros/macro-manager/device.js');

const close = async (run) => {
  run.mock.emit(CLOSED, { PageId: 'prjMM_page_overview' });
  await advance(run, 1200);
};

test('Refresh with a failing read keeps the wishes and the widgets; Apply still applies them', async () => {
  const run = await boot();
  await openReady(run);
  await press(run, macroId(0), 'changed', 'off');
  assert.equal(run.mock.widgets.get(W.pending), '1 change pending');
  run.mock.failCommand('macros macro get', new Error('busy'), { match: (args) => args?.Name === undefined, times: 1 });
  await press(run, W.refresh, 'clicked', '');
  assert.equal(alerts(run.mock).length, 1);
  assert.equal(run.mock.widgets.get(W.pending), '1 change pending');
  assert.equal(run.mock.widgets.get(macroId(0)), 'off');
  await pressApply(run);
  await answer(run, '1');
  assert.deepEqual(switches(run.mock), ['deactivate Fake_A']);
  assert.equal(restarts(run.mock).length, 1);
});

test('a wish only exists for a macro with a toggle on the panel on the screen (maxRows shift)', async () => {
  const run = await boot({ overrides: { maxRows: 3 } });
  await openReady(run);
  assert.ok(xmlOf(run.mock).includes('prjMM_macro_2'));
  await press(run, macroId(2), 'changed', 'off');
  assert.equal(run.mock.widgets.get(W.pending), '1 change pending');
  //a new macro that sorts first pushes Fake_C beyond maxRows
  run.mock.macros.set('Aaa', 'x');
  await close(run);
  await open(run);
  assert.equal(run.mock.widgets.get(W.pending), '1 change pending', 'the toggle of Fake_C is still on the screen');
  assert.equal(panelSaves(run.mock).length, 2, 'not saved while the panel is open');
  await close(run);
  assert.equal(panelSaves(run.mock).length, 3);
  assert.ok(!xmlOf(run.mock).includes('<Name>Fake_C</Name>'));
  await open(run);
  assert.equal(run.mock.widgets.get(W.pending), 'No changes pending', 'Fake_C has no toggle any more');
  await pressApply(run);
  assert.equal(prompts(run.mock).length, 0);
  assert.deepEqual(switches(run.mock), []);
});

test('the first opening after an install saves nothing while the panel is open, shows the hint, and the next opening shows the rows', async () => {
  const run = await boot();
  const saves = panelSaves(run.mock).length;
  await open(run);
  assert.equal(panelSaves(run.mock).length, saves, 'no Panel Save while the panel is open');
  assert.ok(!xmlOf(run.mock).includes('prjMM_macro_'));
  assert.match(run.mock.widgets.get(W.notice), /^The list of macros changed\. Close and open the panel again to see it\.$/);
  assert.match(run.mock.widgets.get(W.usage), /KB of 2048 KB/, 'the overview has the data');
  await close(run);
  assert.equal(panelSaves(run.mock).length, saves + 1);
  assert.ok(xmlOf(run.mock).includes('prjMM_macro_0'));
  await open(run);
  assert.equal(run.mock.widgets.get(sizeId(1)), '1.5 KB');
  assert.equal(run.mock.widgets.get(W.notice), '–');
});

test('the hint is German with a German device', async () => {
  const run = await boot({ config: { 'UserInterface Language': 'German' } });
  await open(run);
  assert.equal(run.mock.widgets.get(W.notice), 'Die Liste der Makros hat sich geändert. Panel schließen und erneut öffnen, um sie zu sehen.');
});

test('a toggle event while the panel is being saved is ignored, also when the PIN comes during the save', async () => {
  const run = await boot();
  await openReady(run);
  run.mock.macros.set('Fake_D', 'dddd');
  await close(run);
  await open(run);
  const hold = run.mock.hold('userinterface extensions panel save');
  await close(run);
  assert.equal(hold.arrivals, 1, 'the save is on its way');
  //locked and saving: a toggle event is dropped before it asks for a PIN
  const asked = pinPrompts(run.mock).length;
  await press(run, macroId(0), 'changed', 'off');
  assert.equal(pinPrompts(run.mock).length, asked);
  hold.release();
  await advance(run, 200);
  assert.ok(xmlOf(run.mock).includes('<Name>Fake_D</Name>'));
  assert.equal(run.mock.widgets.get(W.pending), '–', 'a locked panel shows no data');
});

test('a PIN that arrives while the panel is being saved stages nothing', async () => {
  const run = await boot();
  await openReady(run);
  await close(run);
  await press(run, macroId(0), 'changed', 'off');
  run.mock.macros.set('Fake_D', 'dddd');
  //the PIN prompt is open; the panel list changes through a language change (a save of the same rows)
  const hold = run.mock.hold('userinterface extensions panel save');
  run.mock.setConfig('UserInterface Language', 'German');
  run.mock.emit('UserInterface Extensions Event PageClosed', { PageId: 'prjMM_page_other' });
  await advance(run, 100);
  await enterPin(run);
  hold.release();
  await advance(run, 300);
  const text = run.mock.widgets.get(W.pending);
  assert.ok(text === undefined || /^(–|Keine)/.test(text), String(text));
  assert.deepEqual(switches(run.mock), []);
});

test('Apply asks for a fresh PIN even inside the unlock window; the answer uses the window', async () => {
  const run = await boot();
  await openReady(run);
  await press(run, macroId(0), 'changed', 'off');
  const asked = pinPrompts(run.mock).length;
  await press(run, W.apply, 'clicked', '');
  assert.equal(pinPrompts(run.mock).length, asked + 1);
  assert.equal(prompts(run.mock).length, 0, 'no question before the PIN');
  await enterPin(run);
  assert.equal(prompts(run.mock).length, 1);
  await answer(run, '1');
  assert.equal(pinPrompts(run.mock).length, asked + 1, 'the answer needed no PIN');
  assert.deepEqual(switches(run.mock), ['deactivate Fake_A']);
});

test('the question names the changes (at most 5, then "and N more") and only those are applied', async () => {
  const extra = Object.fromEntries(['Fake_D', 'Fake_E', 'Fake_F', 'Fake_G'].map((name) => [name, 'x']));
  const run = await boot({ macros: extra });
  await openReady(run);
  //Fake_A..Fake_G are rows 0..6
  for (let i = 0; i < 7; i++) await press(run, macroId(i), 'changed', 'off');
  await pressApply(run);
  const text = prompts(run.mock)[0].args.Text;
  assert.match(text, /^7 change\(s\) will be made: Fake_A: off, Fake_B: off, Fake_C: off, Fake_D: off, Fake_E: off and 2 more\. ALL macros restart/);
  //after the question was shown: one wish is taken back, another one is new
  await press(run, macroId(0), 'changed', 'on');
  await press(run, macroId(5), 'changed', 'on');
  await press(run, macroId(5), 'changed', 'off');
  await answer(run, '1');
  assert.deepEqual(switches(run.mock), ['deactivate Fake_B', 'deactivate Fake_C', 'deactivate Fake_D', 'deactivate Fake_E', 'deactivate Fake_F', 'deactivate Fake_G']);
  assert.match(unescapedLogs(run.mock), /"Fake_A" is skipped: the wish changed after the question was shown/);
});

test('a wish that is new after the question was shown is not applied', async () => {
  const run = await boot();
  await openReady(run);
  await press(run, macroId(0), 'changed', 'off');
  await pressApply(run);
  await press(run, macroId(1), 'changed', 'off');
  await answer(run, '1');
  assert.deepEqual(switches(run.mock), ['deactivate Fake_A']);
  assert.equal(run.mock.widgets.get(W.pending), '1 change pending', 'Fake_B is still a wish');
});

test('locking resets the data widgets and takes the question down; a late answer does nothing', async () => {
  const run = await boot();
  await openReady(run);
  await press(run, macroId(0), 'changed', 'off');
  await pressApply(run);
  assert.equal(prompts(run.mock).length, 1);
  await close(run);
  const clears = run.mock.ui.filter((u) => u.kind === 'prompt clear');
  assert.equal(clears.length, 1);
  assert.equal(clears[0].args.FeedbackId, 'prjMM_confirm');
  for (const id of [W.runtime, W.count, W.usage, W.warning, W.notice, W.pending, sizeId(0), sizeId(1), sizeId(3)]) assert.equal(run.mock.widgets.get(id), '–', id);
  assert.equal(run.mock.widgets.get(macroId(0)), undefined, 'the toggle has no state');
  await answer(run, '1');
  assert.deepEqual(switches(run.mock), []);
  assert.equal(restarts(run.mock).length, 0);
});

test('the row names stay in the saved panel after a lock, the data does not', async () => {
  const run = await boot();
  await openReady(run);
  await close(run);
  assert.ok(xmlOf(run.mock).includes('<Name>Fake_A</Name>'));
  assert.equal(run.mock.widgets.get(sizeId(1)), '–');
});

test('safeName replaces control characters and lone surrogates and caps the length', () => {
  assert.equal(safeName('Fake_A'), 'Fake_A');
  assert.equal(safeName('A\nB\u0007C\u0085D\u007f'), 'A?B?C?D?');
  assert.equal(safeName('a\ud83dB'), 'a?B');
  assert.equal(safeName('\ude00'), '?');
  assert.equal(safeName('😀ä'), '😀ä');
  assert.equal(safeName('x'.repeat(100)).length, 64);
  assert.equal(safeName('a'.repeat(63) + '😀'), 'a'.repeat(63) + '?', 'a pair that is cut is not kept');
});

test('odd names are shown and logged sanitized, commands get the real name', async () => {
  const odd = 'Ev\u0007il\nName';
  const run = await boot({ macros: { [odd]: 'x' } });
  await openReady(run);
  const xml = xmlOf(run.mock);
  assert.ok(xml.includes('<Name>Ev?il?Name</Name>'));
  assert.ok([...xml].every((ch) => ch.charCodeAt(0) >= 0x20 || ch === '\n' || ch === '\t' || ch === '\r'), 'no control character in the XML');
  await press(run, macroId(0), 'changed', 'off');
  await pressApply(run);
  assert.ok(prompts(run.mock)[0].args.Text.includes('Ev?il?Name: off'));
  await answer(run, '1');
  assert.deepEqual(run.mock.commandsOf('macros macro deactivate').map((c) => c.args.Name), [odd]);
  assert.match(unescapedLogs(run.mock), /Deactivate "Ev\?il\?Name": done/);
  assert.ok(!unescapedLogs(run.mock).includes('\u0007'));
});

test('the log names at most 10 hidden macros', async () => {
  const many = Object.fromEntries(Array.from({ length: 14 }, (_v, i) => [`Many_${String(i).padStart(2, '0')}`, 'x']));
  const run = await boot({ overrides: { maxRows: 1 }, macros: many });
  await open(run);
  assert.match(unescapedLogs(run.mock), /macro\(s\) are not rows of the panel \(maxRows is 1\): ([^,]+, ){9}[^,]+ and \d+ more/);
});

test('the shipped name Macro_Manager is never switchable, whatever name the macro runs under', async () => {
  assert.equal(switchable('Macro_Manager', { self: 'Other_Name' }), false);
  assert.equal(switchable('Other_Name', { self: 'Other_Name' }), false);
  const run = await boot({ name: 'Other_Name', macros: { Macro_Manager: 'x' } });
  assert.match(unescapedLogs(run.mock), /runs as "Other_Name", not as "Macro_Manager"\. Both names are protected/);
  await openReady(run);
  const xml = xmlOf(run.mock);
  //Fake_A 0, Fake_B 1, Fake_C 2, Macro_Manager 3, Macro_Manager_Storage 4 (not Other_Name_Storage), Other_Name 5
  assert.ok(xml.includes('prjMM_macro_2'));
  assert.ok(!xml.includes('prjMM_macro_3'));
});

test('a size read that hangs stops the reading: the other sizes are unknown and the total says "at least"', async () => {
  const run = await boot();
  run.mock.hangSizes = new Set(['Fake_A']);
  run.mock.emit(OPENED, { PageId: 'prjMM_page_overview' });
  await advance(run, 100);
  await enterPin(run);
  await advance(run, 30000);
  const names = sizeReads(run.mock).map((c) => c.args.Name);
  assert.ok(names.includes('Fake_A'));
  assert.ok(!names.includes('Fake_B') && !names.includes('Fake_C'), `no further size is read after the timeout: ${names}`);
  assert.equal(run.mock.widgets.get(sizeId(0)), undefined, 'the panel on the screen has no rows yet');
  assert.match(run.mock.widgets.get(W.usage), /^at least 0\.0 KB of 2048 KB/);
  assert.match(unescapedLogs(run.mock), /reading of the sizes was stopped/);
});
