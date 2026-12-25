import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { boot, restart, cleanupAll, advance, answerHide, hideAll, press, pressWithPin, enterPin, pinPrompts, configSets, STORAGE_NAME, W } from './helpers.js';

afterEach(cleanupAll);

const HIDE = 'UserInterface Features HideAll';
const CALLS = 'SystemUnit State NumberOfActiveCalls';
const store = (mock) => mock.getStore(STORAGE_NAME).Settings_Pro;
const values = (mock) => configSets(mock, HIDE).map((c) => c.value);
const withUi = { overrides: { showUiDuringCalls: true }, config: { [HIDE]: 'True' } };

async function call(run, calls) {
  run.mock.setStatus(CALLS, String(calls));
  await advance(run, 100);
}

test('HideAll is switched off for a call and on again when the call ends', async () => {
  const run = await boot(withUi);
  assert.equal(run.mock.widgets.get(W.hideAll), 'on');
  await call(run, 1);
  assert.deepEqual(values(run.mock), ['False']);
  assert.equal(run.mock.getConfig(HIDE), 'False');
  assert.equal(store(run.mock).hideAllDuringCall, true);
  assert.equal(run.mock.widgets.get(W.hideAll), 'off');
  await call(run, 2);
  assert.deepEqual(values(run.mock), ['False'], 'a second call changes nothing');
  await call(run, 1);
  assert.deepEqual(values(run.mock), ['False']);
  await call(run, 0);
  assert.deepEqual(values(run.mock), ['False', 'True']);
  assert.equal(run.mock.getConfig(HIDE), 'True');
  assert.equal(store(run.mock).hideAllDuringCall, false);
  assert.equal(run.mock.widgets.get(W.hideAll), 'on');
  //the next call again
  await call(run, 1);
  assert.deepEqual(values(run.mock), ['False', 'True', 'False']);
});

test('HideAll is not forced to False and not restored when it is not hidden', async () => {
  const run = await boot({ overrides: { showUiDuringCalls: true }, config: { [HIDE]: 'False' } });
  await call(run, 1);
  await call(run, 0);
  assert.deepEqual(values(run.mock), []);
  assert.equal(store(run.mock).hideAllDuringCall, undefined);
});

test('by default a call does not touch HideAll (the upstream macro forced it to False for good)', async () => {
  const run = await boot({ config: { [HIDE]: 'True' } });
  await call(run, 1);
  await call(run, 0);
  assert.deepEqual(values(run.mock), []);
  assert.equal(run.mock.getConfig(HIDE), 'True');
});

test('a restart in the middle of a call still restores HideAll', async () => {
  const first = await boot(withUi);
  await call(first, 1);
  const second = await restart(first);
  assert.deepEqual(values(second.mock), [], 'the restart changes nothing during the call');
  assert.equal(second.mock.getConfig(HIDE), 'False');
  await call(second, 0);
  assert.deepEqual(values(second.mock), ['True']);
  assert.equal(store(second.mock).hideAllDuringCall, false);
});

test('a call that ended while the macro was not running is restored at the start', async () => {
  const first = await boot(withUi);
  await call(first, 1);
  first.mock.setStatus(CALLS, '0');
  const second = await restart(first);
  assert.deepEqual(values(second.mock), ['True']);
});

test('a call that is already running when the macro starts switches HideAll off', async () => {
  const run = await boot({ ...withUi, status: { [CALLS]: '1' } });
  assert.deepEqual(values(run.mock), ['False']);
  await call(run, 0);
  assert.deepEqual(values(run.mock), ['False', 'True']);
});

test('someone who switches HideAll on during the call keeps it: nothing is restored', async () => {
  const run = await boot(withUi);
  await call(run, 1);
  run.mock.setConfig(HIDE, 'True');
  await advance(run, 100);
  assert.equal(store(run.mock).hideAllDuringCall, false);
  await call(run, 0);
  assert.deepEqual(values(run.mock), ['False'], 'no second write');
  assert.equal(run.mock.getConfig(HIDE), 'True');
});

test('and it is not switched off again within the same call', async () => {
  const run = await boot(withUi);
  await call(run, 1);
  run.mock.setConfig(HIDE, 'True');
  await advance(run, 100);
  await call(run, 2);
  assert.deepEqual(values(run.mock), ['False']);
});

test('a change in the panel during the call is respected', async () => {
  const run = await boot(withUi);
  await call(run, 1);
  await hideAll(run);
  assert.deepEqual(values(run.mock), ['False', 'True']);
  await call(run, 0);
  assert.deepEqual(values(run.mock), ['False', 'True']);
  assert.equal(store(run.mock).hideAllDuringCall, false);
});

test('HideAll that was switched off by hand during the call stays off', async () => {
  const run = await boot(withUi);
  await call(run, 1);
  await pressWithPin(run, W.hideAll, 'changed', 'off');
  await call(run, 0);
  assert.equal(run.mock.getConfig(HIDE), 'False');
  assert.equal(values(run.mock).at(-1), 'False');
});

test('when HideAll cannot be restored it stays pending and is tried at the next change of the calls', async () => {
  const run = await boot(withUi);
  await call(run, 1);
  run.mock.failConfigSet(HIDE, new Error('busy'), { times: 1 });
  await call(run, 0);
  assert.equal(run.mock.getConfig(HIDE), 'False');
  assert.equal(store(run.mock).hideAllDuringCall, true);
  await call(run, 0);
  run.mock.setStatus(CALLS, '1');
  await advance(run, 100);
  await call(run, 0);
  assert.equal(run.mock.getConfig(HIDE), 'True');
});

//*****[The user toggles HideAll during a call]*****/
test('a failed write of the user keeps the pending restore: the call end still restores HideAll', async () => {
  const run = await boot(withUi);
  await call(run, 1);
  assert.equal(store(run.mock).hideAllDuringCall, true);
  run.mock.failConfigSet(HIDE, new Error('busy'), { times: 1 });
  await hideAll(run);
  assert.equal(run.mock.getConfig(HIDE), 'False', 'the user write failed');
  assert.equal(store(run.mock).hideAllDuringCall, true, 'the flag is only cleared after a write that worked');
  await call(run, 0);
  assert.equal(run.mock.getConfig(HIDE), 'True');
  assert.equal(store(run.mock).hideAllDuringCall, false);
});

test('a write of the user that worked clears the flag, so the call end changes nothing', async () => {
  const run = await boot(withUi);
  await call(run, 1);
  await hideAll(run);
  assert.equal(store(run.mock).hideAllDuringCall, false);
  const writes = values(run.mock).length;
  await call(run, 0);
  assert.equal(values(run.mock).length, writes);
  assert.equal(run.mock.getConfig(HIDE), 'True');
});

test('a restart between storing the flag and the switch-off write leaves HideAll as it is for that call', async () => {
  const first = await boot(withUi);
  await call(first, 1);
  //the state after a restart in that gap: the flag is stored, HideAll is still on
  const second = await restart(first, { config: { [HIDE]: 'True' } });
  assert.deepEqual(values(second.mock), [], 'the macro cannot tell this from someone who switched it on again');
  assert.equal(second.mock.getConfig(HIDE), 'True');
  assert.equal(store(second.mock).hideAllDuringCall, true);
  await call(second, 0);
  assert.deepEqual(values(second.mock), [], 'nothing to restore, HideAll is on');
  assert.equal(store(second.mock).hideAllDuringCall, false);
  //and the next call works as usual
  await call(second, 1);
  assert.deepEqual(values(second.mock), ['False']);
});

test('a failed switch-off write leaves HideAll on, clears the flag and restores nothing at the end', async () => {
  const run = await boot(withUi);
  run.mock.failConfigSet(HIDE, new Error('busy'), { times: 1 });
  await call(run, 1);
  assert.equal(run.mock.getConfig(HIDE), 'True');
  assert.equal(store(run.mock).hideAllDuringCall, false);
  await call(run, 0);
  assert.deepEqual(values(run.mock), []);
  assert.equal(run.mock.getConfig(HIDE), 'True');
  //the next call is handled normally
  await call(run, 1);
  assert.deepEqual(values(run.mock), ['False']);
});

test('a call that starts while the PIN prompt of the toggle is open: what the user decides wins', async () => {
  const run = await boot(withUi);
  await press(run, W.hideAll, 'changed', 'off');
  assert.equal(pinPrompts(run.mock).length, 1);
  await call(run, 1);
  assert.deepEqual(values(run.mock), ['False'], 'the macro switched it off for the call');
  await enterPin(run);
  await advance(run, 100);
  assert.equal(store(run.mock).hideAllDuringCall, false, 'the user has decided: nothing to restore');
  await call(run, 0);
  assert.equal(run.mock.getConfig(HIDE), 'False');
  assert.ok(!values(run.mock).includes('True'));
});

test('a call that starts while the PIN prompt for switching HideAll on is open leaves the user choice', async () => {
  const run = await boot({ overrides: { showUiDuringCalls: true }, config: { [HIDE]: 'False' } });
  await press(run, W.hideAll, 'changed', 'on');
  await call(run, 1);
  assert.deepEqual(values(run.mock), []);
  await enterPin(run);
  await answerHide(run);
  assert.deepEqual(values(run.mock), ['True']);
  await call(run, 0);
  assert.deepEqual(values(run.mock), ['True']);
  assert.equal(store(run.mock).hideAllDuringCall, undefined);
});

//*****[A stored flag while showUiDuringCalls is false]*****/
test('a stored flag is still restored after the call although showUiDuringCalls is false now', async () => {
  const first = await boot(withUi);
  await call(first, 1);
  assert.equal(store(first.mock).hideAllDuringCall, true);
  const second = await restart(first, { overrides: { showUiDuringCalls: false } });
  assert.deepEqual(values(second.mock), [], 'during the call nothing is changed');
  await call(second, 0);
  assert.deepEqual(values(second.mock), ['True'], 'what the macro switched off is switched on again');
  assert.equal(store(second.mock).hideAllDuringCall, false);
  //with the option off a new call changes nothing
  await call(second, 1);
  await call(second, 0);
  assert.deepEqual(values(second.mock), ['True']);
});

test('a failed switch-off of HideAll is tried again at the next change of the calls in the same call', async () => {
  const run = await boot(withUi);
  run.mock.failConfigSet(HIDE, new Error('busy'), { times: 1 });
  run.mock.setStatus(CALLS, '1');
  await advance(run, 100);
  assert.equal(run.mock.getConfig(HIDE), 'True');
  run.mock.setStatus(CALLS, '2');
  await advance(run, 100);
  assert.equal(run.mock.getConfig(HIDE), 'False');
  run.mock.setStatus(CALLS, '0');
  await advance(run, 100);
  assert.equal(run.mock.getConfig(HIDE), 'True');
  assert.equal(W.hideAll, 'prjSP_hideall');
});

test('HideAll that an administrator switches on during a call stays on when a second call joins', async () => {
  const run = await boot({ overrides: { showUiDuringCalls: true }, config: { [HIDE]: 'False' } });
  await call(run, 1);
  run.mock.setConfig(HIDE, 'True');
  await advance(run, 100);
  await call(run, 2);
  assert.deepEqual(values(run.mock), []);
  await call(run, 0);
  assert.equal(run.mock.getConfig(HIDE), 'True');
  await call(run, 1);
  assert.deepEqual(values(run.mock), ['False'], 'the next call shows the user interface again');
});

test('restoreUiOnStandby: standby shows what the toggle of the panel hid, also after a restart', async () => {
  const overrides = { restoreUiOnStandby: true };
  const first = await boot({ overrides });
  await hideAll(first);
  assert.equal(first.mock.getConfig(HIDE), 'True');
  first.mock.setStatus('Standby State', 'Halfwake');
  await advance(first, 100);
  assert.equal(first.mock.getConfig(HIDE), 'True', 'halfwake changes nothing');
  const second = await restart(first);
  second.mock.setStatus('Standby State', 'Standby');
  await advance(second, 1000);
  assert.equal(second.mock.getConfig(HIDE), 'False');
  assert.equal(store(second.mock).hideAllByPanel, false);
});

test('restoreUiOnStandby leaves alone what somebody else hid, and is off by default', async () => {
  const run = await boot({ overrides: { restoreUiOnStandby: true }, config: { [HIDE]: 'True' } });
  run.mock.setStatus('Standby State', 'Standby');
  await advance(run, 1000);
  assert.equal(run.mock.getConfig(HIDE), 'True');
  cleanupAll();
  const off = await boot();
  await hideAll(off);
  off.mock.setStatus('Standby State', 'Standby');
  await advance(off, 1000);
  assert.equal(off.mock.getConfig(HIDE), 'True');
});

test('restoreUiOnStandby: shown again while the macro was off, then hidden by somebody else: standby leaves it hidden', async () => {
  const first = await boot({ overrides: { restoreUiOnStandby: true } });
  await hideAll(first);
  const second = await restart(first, { config: { [HIDE]: 'False' } });
  await advance(second, 100);
  assert.equal(store(second.mock).hideAllByPanel, false);
  second.mock.setConfig(HIDE, 'True');
  await advance(second, 100);
  second.mock.setStatus('Standby State', 'Standby');
  await advance(second, 1000);
  assert.equal(second.mock.getConfig(HIDE), 'True');
});
