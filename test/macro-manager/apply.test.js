import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  boot, restart, cleanupAll, advance, press, pressApply, open, openReady, enterPin, cancelPin, answer, pinPrompts, prompts, alerts, switches, restarts, panelSaves,
  unescapedLogs, xmlOf, W, macroId, sizeId, CLOSED
} from './helpers.js';

afterEach(cleanupAll);

// Fake_A 0, Fake_B 1, Fake_C 2, Macro_Manager 3 (self), Macro_Manager_Storage 4, USB_Mode_Version_2 5 (protected by default: the switchable
// macros come first, so with protectedMacros: [] USB_Mode_Version_2 is row 3, the manager 4 and its storage 5)
const inactive = (run, ...names) => {
  for (const name of names) (run.mock.macroActive ??= new Map()).set(name, 'False');
};

async function stage(run, ...changes) {
  for (const [index, value] of changes) await press(run, macroId(index), 'changed', value);
}

test('a toggle only stages the change: the toggle and "N changes pending" show it, nothing is sent', async () => {
  const run = await boot();
  await openReady(run);
  await stage(run, [0, 'off']);
  assert.equal(run.mock.widgets.get(W.pending), '1 change pending');
  assert.equal(run.mock.widgets.get(macroId(0)), 'off');
  await stage(run, [1, 'off']);
  assert.equal(run.mock.widgets.get(W.pending), '2 changes pending');
  //back to the state of the device: no change any more
  await stage(run, [0, 'on'], [1, 'on']);
  assert.equal(run.mock.widgets.get(W.pending), 'No changes pending');
  assert.deepEqual(switches(run.mock), []);
  assert.equal(restarts(run.mock).length, 0);
  assert.equal(prompts(run.mock).length, 0);
});

test('Apply changes asks, then runs the exact Activate and Deactivate calls and restarts the runtime once', async () => {
  const run = await boot({ overrides: { protectedMacros: [] } });
  inactive(run, 'USB_Mode_Version_2');
  await openReady(run);
  assert.equal(run.mock.widgets.get(macroId(3)), 'off');
  await stage(run, [0, 'off'], [3, 'on'], [2, 'off']);
  assert.equal(run.mock.widgets.get(W.pending), '3 changes pending');
  await pressApply(run);
  assert.equal(prompts(run.mock).length, 1);
  const prompt = prompts(run.mock)[0].args;
  assert.equal(prompt['Option.1'], 'Cancel');
  assert.equal(prompt['Option.2'], 'Apply');
  assert.match(prompt.Text, /3 change\(s\).*ALL macros restart/);
  assert.deepEqual(switches(run.mock), [], 'nothing before the answer');
  await answer(run, '2');
  assert.deepEqual(switches(run.mock), ['deactivate Fake_A', 'activate USB_Mode_Version_2', 'deactivate Fake_C']);
  assert.equal(restarts(run.mock).length, 1);
  const order = run.mock.commands.map((c) => c.key);
  assert.ok(order.lastIndexOf('macros macro deactivate') < order.indexOf('macros runtime restart'), 'the restart comes after the changes');
  assert.match(unescapedLogs(run.mock), /Deactivate "Fake_A": done/);
  assert.match(unescapedLogs(run.mock), /Activate "USB_Mode_Version_2": done/);
  assert.match(unescapedLogs(run.mock), /3 change\(s\) made, restarting the macro runtime/);
  assert.equal(alerts(run.mock).length, 0);
});

test('Apply changes with nothing pending says so and asks nothing', async () => {
  const run = await boot();
  await openReady(run);
  await pressApply(run);
  assert.equal(prompts(run.mock).length, 0);
  assert.equal(alerts(run.mock).length, 1);
  assert.equal(alerts(run.mock)[0].args.Text, 'There is nothing to change.');
});

test('Cancel changes nothing and sends no command', async () => {
  const run = await boot();
  await openReady(run);
  await stage(run, [0, 'off']);
  await pressApply(run);
  const before = run.mock.commands.length;
  await answer(run, '1');
  assert.equal(run.mock.commands.length, before);
  assert.deepEqual(switches(run.mock), []);
  assert.equal(restarts(run.mock).length, 0);
  //the answer is used up: a second Apply answer does nothing
  await answer(run, '2');
  assert.deepEqual(switches(run.mock), []);
});

test('an answer to a question that was never asked, or to another one, does nothing', async () => {
  const run = await boot();
  await openReady(run);
  await stage(run, [0, 'off']);
  await answer(run, '2');
  run.mock.emit('UserInterface Message Prompt Response', { FeedbackId: 'prjSP_confirm', OptionId: '2' });
  await advance(run, 100);
  assert.deepEqual(switches(run.mock), []);
  assert.equal(restarts(run.mock).length, 0);
  assert.equal(alerts(run.mock).length, 0);
});

test('a question that ran out is not answered later: the macro says so and changes nothing', async () => {
  const run = await boot();
  await openReady(run);
  await stage(run, [0, 'off']);
  await pressApply(run);
  await advance(run, 121 * 1000);
  await answer(run, '2');
  assert.deepEqual(switches(run.mock), []);
  assert.equal(alerts(run.mock).length, 1);
  assert.equal(alerts(run.mock)[0].args.Text, 'The question expired.');
});

test('Apply checks the list again: a removed macro and one that is in the wished state already are skipped', async () => {
  const run = await boot();
  await openReady(run);
  await stage(run, [0, 'off'], [1, 'off'], [2, 'off']);
  await pressApply(run);
  run.mock.macros.delete('Fake_A');
  inactive(run, 'Fake_B');
  await answer(run, '2');
  assert.deepEqual(switches(run.mock), ['deactivate Fake_C']);
  assert.equal(restarts(run.mock).length, 1);
  assert.match(unescapedLogs(run.mock), /"Fake_A" is skipped/);
  assert.match(unescapedLogs(run.mock), /"Fake_B" is skipped/);
});

test('when nothing is left to change after the check there is no restart', async () => {
  const run = await boot();
  await openReady(run);
  await stage(run, [0, 'off']);
  await pressApply(run);
  inactive(run, 'Fake_A');
  await answer(run, '2');
  assert.deepEqual(switches(run.mock), []);
  assert.equal(restarts(run.mock).length, 0);
  assert.equal(alerts(run.mock)[0].args.Text, 'There is nothing to change.');
  assert.equal(run.mock.widgets.get(W.pending), 'No changes pending');
});

test('when every call fails there is an error alert and no restart', async () => {
  const run = await boot();
  inactive(run, 'Fake_B');
  await openReady(run);
  run.mock.failCommand('macros macro deactivate', new Error('refused'));
  run.mock.failCommand('macros macro activate', new Error('refused'));
  await stage(run, [0, 'off'], [1, 'on']);
  await pressApply(run);
  await answer(run, '2');
  assert.equal(run.mock.commandsOf('macros macro deactivate').length, 1);
  assert.equal(run.mock.commandsOf('macros macro activate').length, 1);
  assert.equal(restarts(run.mock).length, 0);
  assert.equal(alerts(run.mock).length, 1);
  assert.equal(alerts(run.mock)[0].args.Text, 'Nothing could be changed, the macros keep running as they are.');
  assert.match(unescapedLogs(run.mock), /Deactivate "Fake_A": failed/);
  assert.equal(run.mock.widgets.get(W.pending), '2 changes pending', 'the wishes stay for another try');
});

test('when one call fails and one works the runtime is restarted once', async () => {
  const run = await boot();
  await openReady(run);
  run.mock.failCommand('macros macro deactivate', new Error('refused'), { match: (args) => args?.Name === 'Fake_A' });
  await stage(run, [0, 'off'], [2, 'off']);
  await pressApply(run);
  await answer(run, '2');
  assert.equal(run.mock.commandsOf('macros macro deactivate').length, 2);
  assert.equal(restarts(run.mock).length, 1);
  assert.match(unescapedLogs(run.mock), /Deactivate "Fake_A": failed/);
  assert.match(unescapedLogs(run.mock), /Deactivate "Fake_C": done/);
});

test('a restart that fails after the changes shows an alert', async () => {
  const run = await boot();
  await openReady(run);
  run.mock.failCommand('macros runtime restart', new Error('refused'));
  await stage(run, [0, 'off']);
  await pressApply(run);
  await answer(run, '2');
  assert.deepEqual(switches(run.mock), ['deactivate Fake_A']);
  assert.match(alerts(run.mock)[0].args.Text, /could not be restarted/);
});

test('Refresh drops the pending changes after the PIN', async () => {
  const run = await boot();
  await openReady(run);
  await stage(run, [0, 'off'], [1, 'off']);
  assert.equal(run.mock.widgets.get(W.pending), '2 changes pending');
  await press(run, W.refresh, 'clicked', '');
  assert.equal(run.mock.widgets.get(W.pending), 'No changes pending');
  assert.equal(run.mock.widgets.get(macroId(0)), 'on');
  await pressApply(run);
  assert.equal(prompts(run.mock).length, 0);
  assert.deepEqual(switches(run.mock), []);
});

test('Refresh on a locked panel asks for the PIN and keeps the changes when it is not entered', async () => {
  const run = await boot();
  await openReady(run);
  await stage(run, [0, 'off']);
  run.mock.emit(CLOSED, { PageId: 'prjMM_page_overview' });
  await advance(run, 1200);
  await press(run, W.refresh, 'clicked', '');
  await cancelPin(run);
  assert.equal(run.mock.widgets.get(W.pending), '–', 'a locked panel shows no data');
  await open(run);
  assert.equal(run.mock.widgets.get(W.pending), '1 change pending', 'the wish was kept');
});

test('the PIN is asked again for the answer when the unlock window is over', async () => {
  const run = await boot({ overrides: { unlockMinutes: 1 } });
  await openReady(run);
  await stage(run, [0, 'off']);
  await pressApply(run);
  const asked = pinPrompts(run.mock).length;
  await advance(run, 90 * 1000);
  await answer(run, '2');
  assert.equal(pinPrompts(run.mock).length, asked + 1);
  assert.deepEqual(switches(run.mock), []);
  await enterPin(run);
  await advance(run, 200);
  assert.deepEqual(switches(run.mock), ['deactivate Fake_A']);
  assert.equal(restarts(run.mock).length, 1);
});

test('a wrong PIN for the answer changes nothing', async () => {
  const run = await boot({ overrides: { unlockMinutes: 1 } });
  await openReady(run);
  await stage(run, [0, 'off']);
  await pressApply(run);
  await advance(run, 90 * 1000);
  await answer(run, '2');
  await enterPin(run, '0000');
  await cancelPin(run);
  assert.deepEqual(switches(run.mock), []);
  assert.equal(restarts(run.mock).length, 0);
});

test('widget events for rows that cannot be switched or do not exist are ignored', async () => {
  const run = await boot({ overrides: { protectedMacros: ['Fake_C', 'USB_Mode_Version_2'] } });
  await openReady(run);
  const prompts0 = pinPrompts(run.mock).length;
  const before = run.mock.commands.length;
  //2 protected, 3 the manager itself, 4 a storage macro, 5 USB_Mode_Version_2 (protected by default), 6 and 29 no row, 30 and 99 no handler
  for (const index of [2, 3, 4, 5, 6, 29, 30, 99]) {
    await press(run, macroId(index), 'changed', 'off');
    await press(run, macroId(index), 'changed', 'on');
  }
  await press(run, 'prjMM_macro_', 'changed', 'off');
  await press(run, 'prjMM_macro_01', 'changed', 'off');
  await press(run, 'prjMM_macro_x', 'changed', 'off');
  assert.equal(run.mock.commands.length, before, 'no command, not even a Widget SetValue');
  assert.equal(pinPrompts(run.mock).length, prompts0);
  assert.equal(run.mock.widgets.get(W.pending), 'No changes pending');
  //nothing was staged, so Apply has nothing to do
  await pressApply(run);
  assert.equal(prompts(run.mock).length, 0);
});

test('a toggle from a panel that was saved before protectedMacros was set is ignored, then the panel is saved without it', async () => {
  const first = await boot();
  await openReady(first);
  assert.ok(xmlOf(first.mock).includes('prjMM_macro_2'));
  const run = await restart(first, { overrides: { protectedMacros: ['Fake_C', 'USB_Mode_Version_2'] } });
  await press(run, macroId(2), 'changed', 'off');
  assert.equal(pinPrompts(run.mock).length, 0);
  await openReady(run);
  assert.ok(!xmlOf(run.mock).includes('prjMM_macro_2'));
  assert.equal(panelSaves(run.mock).length, 1);
  await press(run, macroId(2), 'changed', 'off');
  assert.equal(run.mock.widgets.get(W.pending), 'No changes pending');
  assert.equal(run.mock.widgets.get(sizeId(2)), '0.1 KB, on');
});

test('the panel on the screen keeps its rows: the toggle of a macro that is gone is ignored until the panel was closed and opened again', async () => {
  const run = await boot();
  await openReady(run);
  run.mock.macros.delete('Fake_A');
  await press(run, W.refresh, 'clicked', '');
  //Fake_A is still index 0 of the panel on the screen, but it is gone: '–' and the toggle does nothing
  assert.equal(run.mock.widgets.get(sizeId(0)), '–');
  assert.match(run.mock.widgets.get(W.notice), /^The list of macros changed\. Close and open the panel again/);
  await press(run, macroId(0), 'changed', 'off');
  assert.equal(run.mock.widgets.get(W.pending), 'No changes pending');
  //the row of a macro that is still there is the one of the panel, by name
  await press(run, macroId(1), 'changed', 'off');
  assert.equal(run.mock.widgets.get(W.pending), '1 change pending');
  await pressApply(run);
  await answer(run, '2');
  assert.deepEqual(switches(run.mock), ['deactivate Fake_B']);
  //closed and opened again: index 0 is Fake_B now
  run.mock.emit(CLOSED, { PageId: 'prjMM_page_overview' });
  await advance(run, 1200);
  await open(run);
  assert.equal(run.mock.widgets.get(W.notice), '–');
  await press(run, macroId(0), 'changed', 'on');
  assert.equal(run.mock.widgets.get(W.pending), '1 change pending');
});

test('German prompt and alert texts', async () => {
  const run = await boot({ config: { 'UserInterface Language': 'German' } });
  await openReady(run);
  await pressApply(run);
  assert.equal(alerts(run.mock)[0].args.Text, 'Es gibt nichts zu ändern.');
  await stage(run, [0, 'off']);
  assert.equal(run.mock.widgets.get(W.pending), '1 Änderung vorgemerkt');
  await pressApply(run);
  const prompt = prompts(run.mock)[0].args;
  assert.equal(prompt.Title, 'Änderungen anwenden?');
  assert.equal(prompt['Option.1'], 'Abbrechen');
  assert.equal(prompt['Option.2'], 'Anwenden');
  assert.match(prompt.Text, /1 Änderung\(en\).*ALLE Makros/);
});

test('a change that fails is named, the others restart the runtime', async () => {
  const run = await boot({ extraCommands: { 'macros macro deactivate': (args, _body, { mock }) => {
    if (args.Name === 'Fake_B') return Promise.reject(new Error('no'));
    (mock.macroActive ??= new Map()).set(args.Name, 'False');
    return {};
  } } });
  await openReady(run);
  await stage(run, [0, 'off'], [1, 'off']);
  await pressApply(run);
  await answer(run, '2');
  await advance(run, 1000);
  assert.match(alerts(run.mock).at(-1).args.Text, /^Not changed: Fake_B\./);
  assert.equal(restarts(run.mock).length, 1);
});

test('a runtime that does not restart: the panel shows the new state of the macros', async () => {
  const run = await boot({ extraCommands: { 'macros runtime restart': () => Promise.reject(new Error('no')) } });
  await openReady(run);
  await stage(run, [0, 'off']);
  await pressApply(run);
  await answer(run, '2');
  await advance(run, 1000);
  assert.match(alerts(run.mock).at(-1).args.Text, /could not be restarted/);
  assert.equal(run.mock.widgets.get(macroId(0)), 'off');
});

test('a restart that fails after the panel was locked does not fill the locked panel again', async () => {
  let fail;
  const run = await boot({ extraCommands: { 'macros runtime restart': () => new Promise((_resolve, reject) => { fail = reject; }) } });
  await openReady(run);
  await stage(run, [0, 'off']);
  await pressApply(run);
  await answer(run, '2');
  assert.equal(typeof fail, 'function', 'the restart is under way');
  run.mock.setStatus('Standby State', 'Standby');
  await advance(run, 100);
  const reads = () => run.mock.commandsOf('macros macro get').length;
  const before = reads();
  const shownThen = run.mock.widgets.get(macroId(1));
  fail(new Error('busy'));
  await advance(run, 5000);
  assert.match(alerts(run.mock).at(-1).args.Text, /could not be restarted/);
  assert.equal(reads(), before, 'the list is not read again');
  assert.equal(run.mock.widgets.get(macroId(1)), shownThen);
});
