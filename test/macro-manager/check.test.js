import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  boot, restart, cleanupAll, advance, press, pressApply, openReady, answer, logs, unescapedLogs, pinPrompts, prompts, alerts, MARKER, STORAGE_NAME, W, macroId
} from './helpers.js';

afterEach(cleanupAll);

const infoText = (mock) => logs(mock, 'info').map((l) => JSON.stringify(l.args)).join('\n');

test('the start check logs the usage once after a minute and runs no command other than Macros Macro Get', async () => {
  const run = await boot();
  const before = run.mock.commands.length;
  assert.ok(!/Macro storage:/.test(infoText(run.mock)), 'not at the start');
  await advance(run, 50000);
  assert.equal(run.mock.commands.length, before, 'not before 60 seconds');
  await advance(run, 8000);
  const added = run.mock.commands.slice(before);
  assert.ok(added.length >= 6, 'the list and a size per macro');
  assert.deepEqual([...new Set(added.map((c) => c.key))], ['macros macro get']);
  assert.match(infoText(run.mock), /Macro storage: \d+\.\d KB of 2048 KB \(0 %\) used by 6 macro\(s\)/);
  assert.equal(logs(run.mock, 'warn').length, 0);
  //it never asks for the PIN, shows nothing and does not touch the panel
  assert.equal(pinPrompts(run.mock).length, 0);
  assert.equal(run.mock.ui.length, 0);
  assert.equal(run.mock.widgets.size, 0);
  assert.equal(run.mock.commandsOf('userinterface extensions panel save').length, 1, 'only the panel of the start');
  //once
  const total = run.mock.commands.length;
  await advance(run, 600000);
  assert.equal(run.mock.commands.length, total);
});

test('the start check warns at warnPercent', async () => {
  const run = await boot({ overrides: { storageLimitKb: 1 } });
  await advance(run, 61000);
  const warns = logs(run.mock, 'warn').map((l) => JSON.stringify(l.args));
  assert.equal(warns.length, 1);
  assert.match(warns[0], /Macro storage: \d+\.\d KB of 1 KB \(\d+ %\) used by 6 macro\(s\)\. The warning starts at 80 %/);
});

test('the start check says "at least" when a size cannot be read', async () => {
  const run = await boot();
  run.mock.failCommand('macros macro get', new Error('busy'), { match: (args) => args?.Name === 'Fake_B' && args.Content === 'True' });
  await advance(run, 61000);
  assert.match(infoText(run.mock), /Macro storage: at least \d+\.\d KB of 2048 KB/);
  assert.match(infoText(run.mock), /the size of 1 macro\(s\) could not be read/);
});

test('the start check logs a warning when the list cannot be read', async () => {
  const run = await boot();
  run.mock.failCommand('macros macro get', new Error('busy'), { match: (args) => args?.Name === undefined });
  await advance(run, 61000);
  assert.match(unescapedLogs(run.mock), /The macros could not be read, the storage usage is not checked/);
});

test('startupCheck: false reads nothing', async () => {
  const run = await boot({ overrides: { startupCheck: false } });
  const before = run.mock.commands.length;
  await advance(run, 120000);
  assert.equal(run.mock.commands.length, before);
});

test('the start check also runs without a PIN, and then only logs', async () => {
  const run = await boot({ overrides: { pin: '' } });
  const before = run.mock.commands.length;
  await advance(run, 61000);
  assert.deepEqual([...new Set(run.mock.commands.slice(before).map((c) => c.key))], ['macros macro get']);
  assert.match(infoText(run.mock), /Macro storage:/);
  assert.equal(run.mock.panelXml.size, 0);
});

test('the content of a macro is nowhere: not in the log, the prompts, the panel, the widgets, the storage or any command', async () => {
  const run = await boot();
  run.mock.failCommand('macros macro get', new Error('busy'), { match: (args) => args?.Name === 'Fake_B' && args.Content === 'True' });
  await advance(run, 61000);
  await openReady(run);
  await press(run, macroId(0), 'changed', 'off');
  await press(run, macroId(2), 'changed', 'off');
  await pressApply(run);
  await answer(run, '1');
  run.mock.failCommand('macros macro deactivate', new Error('refused'));
  await press(run, W.refresh, 'clicked', '');
  await press(run, macroId(2), 'changed', 'off');
  await pressApply(run);
  await answer(run, '1');
  assert.ok(run.mock.macros.get('Fake_A').includes(MARKER), 'the marker is in the macro');
  assert.ok(run.mock.logs.length > 5);
  assert.ok(prompts(run.mock).length > 0 && alerts(run.mock).length > 0);
  const places = {
    logs: JSON.stringify(run.mock.logs, (_k, v) => (v instanceof Error ? v.message : v)),
    ui: JSON.stringify(run.mock.ui),
    panels: JSON.stringify([...run.mock.panelXml]),
    widgets: JSON.stringify([...run.mock.widgets]),
    storage: run.mock.macros.get(STORAGE_NAME),
    commands: JSON.stringify(run.mock.commands),
    records: JSON.stringify(run.mock.records)
  };
  for (const [place, text] of Object.entries(places)) assert.ok(!text.includes(MARKER), `the content is in ${place}`);
  assert.ok(!run.mock.macros.get('Macro_Manager').includes(MARKER));
});

test('a restart after the changes shows the new state without a panel save', async () => {
  const first = await boot();
  await openReady(first);
  await press(first, macroId(0), 'changed', 'off');
  await press(first, W.apply, 'clicked', '');
  await answer(first, '1');
  const second = await restart(first);
  (second.mock.macroActive ??= new Map()).set('Fake_A', 'False');
  await openReady(second);
  assert.equal(second.mock.widgets.get(macroId(0)), 'off');
  assert.equal(second.mock.widgets.get(W.pending), 'No changes pending');
  assert.equal(second.mock.commandsOf('userinterface extensions panel save').length, 0);
});
