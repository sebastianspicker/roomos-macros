import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  boot, restart, cleanupAll, advance, press, enterPin, cancelPin, open, openReady, setValues, pinPrompts, prompts, alerts, sizeReads, switches, restarts,
  OPENED, CLOSED, STORAGE_NAME, W, macroId, MINUTE
} from './helpers.js';

afterEach(cleanupAll);

// Only the PIN prompt and the storage of the macro itself are touched before the PIN
const harmless = (command) => command.key === 'userinterface message textinput display'
  || (command.key === 'macros macro get' && command.args?.Name === STORAGE_NAME);

const deviceReads = (mock) => mock.commands.filter((c) => c.key === 'macros runtime status' || (c.key === 'macros macro get' && c.args?.Name !== STORAGE_NAME));

test('opening the panel asks for the PIN first and reads nothing before it is right', async () => {
  const run = await boot();
  const before = run.mock.commands.length;
  const base = deviceReads(run.mock).length;
  run.mock.emit(OPENED, { PageId: 'prjMM_page_overview' });
  await advance(run, 100);
  assert.equal(pinPrompts(run.mock).length, 1);
  assert.deepEqual(run.mock.commands.slice(before).filter((c) => !harmless(c)), []);
  await enterPin(run, '0000');
  await advance(run, 100);
  assert.equal(deviceReads(run.mock).length, base, 'a wrong PIN reads nothing');
  assert.equal(setValues(run.mock, W.usage).length, 0);
  await enterPin(run);
  await advance(run, 200);
  assert.ok(deviceReads(run.mock).length > base);
  assert.equal(run.mock.commandsOf('macros runtime status').length, 1);
  assert.equal(sizeReads(run.mock).length, 5, 'one size read per macro (the storage macro is read by the macro itself as well, so it is not counted)');
  assert.ok(run.mock.widgets.get(W.usage));
});

test('a closed PIN prompt reads nothing', async () => {
  const run = await boot();
  const base = deviceReads(run.mock).length;
  run.mock.emit(OPENED, { PageId: 'prjMM_page_overview' });
  await advance(run, 100);
  await cancelPin(run);
  await advance(run, 2000);
  assert.equal(deviceReads(run.mock).length, base);
  assert.equal(run.mock.widgets.size, 0);
});

test('the runtime state is not read at the start, only when the panel is opened', async () => {
  const run = await boot();
  await advance(run, 30000);
  assert.equal(run.mock.commandsOf('macros runtime status').length, 0);
  await open(run);
  assert.equal(run.mock.commandsOf('macros runtime status').length, 1);
  assert.equal(run.mock.widgets.get(W.runtime), 'Running');
});

test('a page of another macro does not ask for the PIN; switching pages of the panel reads nothing again', async () => {
  const run = await boot();
  run.mock.emit(OPENED, { PageId: 'prjSP_page_general' });
  await advance(run, 100);
  assert.equal(pinPrompts(run.mock).length, 0);
  await open(run);
  const reads = sizeReads(run.mock).length;
  run.mock.emit(CLOSED, { PageId: 'prjMM_page_overview' });
  await advance(run, 300);
  run.mock.emit(OPENED, { PageId: 'prjMM_page_macros' });
  await advance(run, 300);
  await advance(run, 5000);
  assert.equal(sizeReads(run.mock).length, reads);
  assert.equal(pinPrompts(run.mock).length, 1);
});

test('closing the panel locks it a second later: the next opening asks for the PIN again and reads again', async () => {
  const run = await boot();
  await open(run);
  const reads = sizeReads(run.mock).length;
  run.mock.emit(CLOSED, { PageId: 'prjMM_page_overview' });
  await advance(run, 1200);
  run.mock.emit(OPENED, { PageId: 'prjMM_page_overview' });
  await advance(run, 100);
  assert.equal(pinPrompts(run.mock).length, 2);
  assert.equal(sizeReads(run.mock).length, reads);
  await enterPin(run);
  await advance(run, 200);
  assert.equal(sizeReads(run.mock).length, reads * 2);
});

test('the unlock window: no second prompt within unlockMinutes, a prompt after it', async () => {
  const run = await boot({ overrides: { unlockMinutes: 3 } });
  await open(run);
  await advance(run, 2 * MINUTE);
  await press(run, W.refresh, 'clicked', '');
  assert.equal(pinPrompts(run.mock).length, 1, 'still unlocked');
  await advance(run, 2 * MINUTE);
  await press(run, W.refresh, 'clicked', '');
  assert.equal(pinPrompts(run.mock).length, 2, 'the window of 3 minutes is over');
});

test('Refresh and Apply changes ask for the PIN when the panel is locked; nothing happens without it', async () => {
  const run = await boot();
  await open(run);
  run.mock.emit(CLOSED, { PageId: 'prjMM_page_overview' });
  await advance(run, 1200);
  const reads = sizeReads(run.mock).length;
  for (const id of [W.refresh, W.apply]) {
    await press(run, id, 'clicked', '');
    await cancelPin(run);
    await advance(run, 500);
  }
  assert.equal(pinPrompts(run.mock).length, 3);
  assert.equal(sizeReads(run.mock).length, reads);
  assert.equal(prompts(run.mock).length, 0);
  assert.equal(alerts(run.mock).length, 0);
});

test('a toggle event on a locked panel stages nothing', async () => {
  const run = await boot();
  await openReady(run);
  run.mock.emit(CLOSED, { PageId: 'prjMM_page_overview' });
  await advance(run, 1200);
  const asked = pinPrompts(run.mock).length;
  await press(run, macroId(0), 'changed', 'off');
  assert.equal(pinPrompts(run.mock).length, asked + 1);
  await cancelPin(run);
  await advance(run, 500);
  assert.equal(run.mock.widgets.get(W.pending), '–');
  assert.equal(run.mock.widgets.get(macroId(0)), undefined, 'a locked panel shows no toggle state');
  assert.deepEqual(switches(run.mock), []);
});

test('standby locks the panel', async () => {
  const run = await boot();
  await open(run);
  run.mock.setStatus('Standby State', 'Standby');
  await advance(run, 100);
  await press(run, W.refresh, 'clicked', '');
  assert.equal(pinPrompts(run.mock).length, 2);
  assert.equal(restarts(run.mock).length, 0);
});

test('a reading that started before the panel was locked is not joined by the next opening', async () => {
  const run = await boot();
  await openReady(run);
  assert.match(run.mock.widgets.get(W.count), /of/);
  //a reading is on its way (Refresh) while the panel is closed and locked
  const hold = run.mock.hold('macros macro get');
  await press(run, W.refresh, 'clicked', '');
  assert.ok(hold.arrivals >= 1, 'the reading is waiting');
  run.mock.emit(CLOSED, { PageId: 'prjMM_page_overview' });
  await advance(run, 1200);
  assert.equal(run.mock.widgets.get(W.count), '–', 'locked');
  //the panel is opened again and the PIN entered: this opening reads for itself
  run.mock.emit(OPENED, { PageId: 'prjMM_page_overview' });
  await advance(run, 100);
  await enterPin(run);
  await advance(run, 100);
  hold.release();
  await advance(run, 500);
  assert.match(run.mock.widgets.get(W.count), /of/, 'the new reading is shown, not the dropped one');
});

test('a toggle after a cancelled PIN: the PIN is asked, the list is read and the change is staged', async () => {
  const first = await boot();
  await openReady(first);
  const run = await restart(first);
  await open(run, { pin: undefined });
  await cancelPin(run);
  await press(run, macroId(0), 'changed', 'off');
  await enterPin(run);
  await advance(run, 1000);
  assert.equal(run.mock.widgets.get(W.pending), '1 change pending');
  assert.equal(run.mock.widgets.get(macroId(0)), 'off');
});
