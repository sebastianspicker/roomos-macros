import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  boot, advance, cleanupAll, resets, infoLines, actionKeys, fromPeer, forged, answering, unknownPaths, CALLS, STANDBY, PRESENCE, STORAGE, NAME, DIRTY, MINUTE, warnings,
  logsOf, logText
} from './helpers.js';
import { assertContract } from '../support/contract.js';

afterEach(cleanupAll);

const contract = (run, allowLogs = []) => assertContract(run.mock, { prefix: 'prjRR_', allowLogs });

test('callEnded: the last call ends and the reset runs after debounceSeconds', async () => {
  const run = await boot({ status: { ...DIRTY, [CALLS]: '1' } });
  run.mock.setStatus(CALLS, '0');
  await advance(run, 9000);
  assert.equal(resets(run.mock).length, 0, 'not before the debounce');
  await advance(run, 2000);
  assert.deepEqual(resets(run.mock).map((m) => m.data.trigger), ['callEnded']);
  assert.equal(run.mock.getStatus('Audio Microphones Mute'), 'Off');
  assert.equal(run.mock.getStatus('Audio Volume'), '50');
  assert.equal(run.mock.getStatus('Conference DoNotDisturb'), 'Inactive');
  assert.match(infoLines(run.mock).join('\n'), /Room reset \(callEnded\)\. Done: presentation, selfview, video, volume, mics, dnd, webviews; skipped: none/);
  const stored = run.mock.getStore(STORAGE)[NAME].lastReset;
  assert.equal(stored.trigger, 'callEnded');
  assert.equal(typeof stored.at, 'string');
  contract(run);
});

test('callEnded: off in the configuration', async () => {
  const run = await boot({ overrides: { triggers: { callEnded: false } }, status: { [CALLS]: '1' } });
  run.mock.setStatus(CALLS, '0');
  await advance(run, 60000);
  assert.equal(resets(run.mock).length, 0);
});

test('callEnded: a call that is running at the start and ends counts', async () => {
  const run = await boot({ overrides: { debounceSeconds: 0 }, status: { [CALLS]: '2' } });
  run.mock.setStatus(CALLS, '1');
  await advance(run, 5000);
  assert.equal(resets(run.mock).length, 0, 'one call is still running');
  run.mock.setStatus(CALLS, '0');
  await advance(run, 1000);
  assert.equal(resets(run.mock).length, 1);
});

test('standby Halfwake: halfwake and standby trigger, waking up does not', async () => {
  const run = await boot();
  run.mock.setStatus(STANDBY, 'Halfwake');
  await advance(run);
  assert.deepEqual(resets(run.mock).map((m) => m.data.trigger), ['standby']);
  //a reset a moment ago: the second trigger is part of it
  run.mock.setStatus(STANDBY, 'Standby');
  await advance(run);
  assert.equal(resets(run.mock).length, 1, 'one reset for halfwake and the standby right after it');
  await advance(run, 20000);
  run.mock.setStatus(STANDBY, 'Off');
  await advance(run, 20000);
  assert.equal(resets(run.mock).length, 1, 'waking up resets nothing');
  run.mock.setStatus(STANDBY, 'Standby');
  await advance(run);
  assert.equal(resets(run.mock).length, 2);
  contract(run);
});

test("standby 'Standby': halfwake is ignored", async () => {
  const run = await boot({ overrides: { triggers: { standby: 'Standby' } } });
  run.mock.setStatus(STANDBY, 'Halfwake');
  await advance(run, 20000);
  assert.equal(resets(run.mock).length, 0);
  run.mock.setStatus(STANDBY, 'Standby');
  await advance(run);
  assert.equal(resets(run.mock).length, 1);
});

test("standby 'Off': nothing", async () => {
  const run = await boot({ overrides: { triggers: { standby: 'Off' } } });
  run.mock.setStatus(STANDBY, 'Halfwake');
  await advance(run, 20000);
  run.mock.setStatus(STANDBY, 'Standby');
  await advance(run, 20000);
  assert.equal(resets(run.mock).length, 0);
});

test('debounce: a call that ends twice within the wait gives one reset, after the last end', async () => {
  const run = await boot({ status: { ...DIRTY, [CALLS]: '1' } });
  run.mock.setStatus(CALLS, '0');
  await advance(run, 5000);
  run.mock.setStatus(CALLS, '1');
  await advance(run, 1000);
  run.mock.setStatus(CALLS, '0');
  await advance(run, 8000);
  assert.equal(resets(run.mock).length, 0, '10 seconds after the first end is not enough: the second end restarted the wait');
  await advance(run, 3000);
  assert.equal(resets(run.mock).length, 1);
  await advance(run, 60000);
  assert.equal(resets(run.mock).length, 1);
});

test('coalescing: the call end and a standby right after it give one reset', async () => {
  const run = await boot({ status: { ...DIRTY, [CALLS]: '1' } });
  run.mock.setStatus(CALLS, '0');
  await advance(run, 3000);
  run.mock.setStatus(STANDBY, 'Halfwake');
  await advance(run, 1000);
  assert.equal(resets(run.mock).length, 1, 'the standby does not wait for the debounce');
  await advance(run, 30000);
  assert.equal(resets(run.mock).length, 1, 'the call end joined it');
  assert.equal(actionKeys(run.mock).filter((key) => key === 'audio microphones unmute').length, 1);
});

test('coalescing: a trigger within debounceSeconds after a reset is dropped, a later one resets again', async () => {
  const run = await boot({ overrides: { debounceSeconds: 30 } });
  run.mock.setStatus(STANDBY, 'Halfwake');
  await advance(run, 1000);
  run.mock.setStatus(STANDBY, 'Standby');
  await advance(run, 5000);
  assert.equal(resets(run.mock).length, 1);
  await advance(run, 40000);
  run.mock.setStatus(STANDBY, 'Off');
  await advance(run, 1000);
  run.mock.setStatus(STANDBY, 'Standby');
  await advance(run, 1000);
  assert.equal(resets(run.mock).length, 2);
});

test('coalescing: a clock that steps back does not drop triggers', async () => {
  const run = await boot();
  run.mock.setStatus(STANDBY, 'Halfwake');
  await advance(run, 1000);
  assert.equal(resets(run.mock).length, 1);
  await run.clock.set(new Date(Date.now() - 3600000).toISOString());
  run.mock.setStatus(STANDBY, 'Off');
  await advance(run, 1000);
  run.mock.setStatus(STANDBY, 'Halfwake');
  await advance(run, 1000);
  assert.equal(resets(run.mock).length, 2);
});

test('a trigger while a reset runs is dropped', async () => {
  const run = await boot();
  const hold = run.mock.hold('userinterface webview clear');
  run.mock.setStatus(STANDBY, 'Halfwake');
  await advance(run, 100);
  assert.equal(hold.arrivals, 1, 'the reset is running');
  run.mock.setStatus(STANDBY, 'Off');
  await advance(run);
  run.mock.setStatus(STANDBY, 'Standby');
  await advance(run);
  hold.release();
  await advance(run, 1000);
  assert.equal(resets(run.mock).length, 1);
  assert.equal(run.mock.commandsOf('userinterface webview clear').length, 1);
});

test('never in a call: a trigger during a call does nothing', async () => {
  const run = await boot({ status: { ...DIRTY, [CALLS]: '1' } });
  run.mock.setStatus(STANDBY, 'Halfwake');
  await advance(run, 30000);
  assert.equal(resets(run.mock).length, 0);
  assert.deepEqual(actionKeys(run.mock), []);
  assert.match(infoLines(run.mock).join('\n'), /Room reset \(standby\) skipped: a call is running/);
});

test('never in a call: a call that starts during the debounce stops the reset', async () => {
  const run = await boot({ status: { ...DIRTY, [CALLS]: '1' } });
  run.mock.setStatus(CALLS, '0');
  await advance(run, 4000);
  run.mock.setStatus(CALLS, '1');
  await advance(run, 30000);
  assert.equal(resets(run.mock).length, 0);
  assert.deepEqual(actionKeys(run.mock), []);
  assert.equal(run.mock.getStatus('Audio Microphones Mute'), 'On', 'untouched');
});

test('never in a call: the number of calls is read fresh, not taken from the last event', async () => {
  const run = await boot({ status: { [CALLS]: '1' } });
  run.mock.setStatus(CALLS, '0');
  await advance(run, 5000);
  //no event is delivered for this change that the macro could remember: it is read before acting
  run.mock.setStatus(CALLS, '1');
  run.mock.setStatus(STANDBY, 'Halfwake');
  await advance(run, 30000);
  assert.equal(resets(run.mock).length, 0);
});

test('a number of calls that cannot be read: no reset', async () => {
  const run = await boot();
  run.mock.failStatus(CALLS);
  run.mock.setStatus(STANDBY, 'Halfwake');
  await advance(run, 5000);
  assert.equal(resets(run.mock).length, 0);
  assert.match(infoLines(run.mock).join('\n'), /the number of calls cannot be read/);
  run.mock.clearFailures();
  contract(run, [/Reading Status SystemUnit State NumberOfActiveCalls failed/]);
});

test('USB mode active (message on the bus): no reset, and a reset when it ends', async () => {
  const run = await boot({ status: DIRTY });
  fromPeer(run.mock, 'usb-mode/state', { active: true });
  await advance(run);
  run.mock.setStatus(STANDBY, 'Halfwake');
  await advance(run, 5000);
  assert.equal(resets(run.mock).length, 0);
  assert.match(infoLines(run.mock).join('\n'), /Room reset \(standby\) skipped: USB mode is active/);
  fromPeer(run.mock, 'usb-mode/state', { active: false });
  await advance(run);
  run.mock.setStatus(STANDBY, 'Off');
  await advance(run, 1000);
  run.mock.setStatus(STANDBY, 'Halfwake');
  await advance(run, 5000);
  assert.equal(resets(run.mock).length, 1);
});

test('privacy active (message on the bus): no reset', async () => {
  const run = await boot({ status: DIRTY });
  fromPeer(run.mock, 'privacy/state', { active: true });
  await advance(run);
  run.mock.setStatus(STANDBY, 'Halfwake');
  await advance(run, 5000);
  assert.equal(resets(run.mock).length, 0);
  assert.match(infoLines(run.mock).join('\n'), /skipped: privacy mode is active/);
  assert.equal(run.mock.getStatus('Audio Microphones Mute'), 'On', 'privacy keeps the microphones muted');
});

test('skipDuringUsbMode and skipDuringPrivacy can be switched off', async () => {
  const run = await boot({ overrides: { skipDuringUsbMode: false, skipDuringPrivacy: false }, status: DIRTY });
  fromPeer(run.mock, 'usb-mode/state', { active: true });
  fromPeer(run.mock, 'privacy/state', { active: true });
  await advance(run);
  run.mock.setStatus(STANDBY, 'Halfwake');
  await advance(run, 5000);
  assert.equal(resets(run.mock).length, 1);
  assert.equal(run.mock.recordsOf('message send').filter((r) => JSON.parse(r.args.Text).topic === '$query').length, 0, 'nothing is asked');
});

test('the state of the macros is asked at the start: an answer "active" blocks from the first trigger', async () => {
  const run = await boot({ status: DIRTY, extraCommands: answering({ 'usb-mode/state': { active: true }, 'privacy/state': { active: false } }) });
  const queries = run.mock.recordsOf('message send').map((r) => JSON.parse(r.args.Text)).filter((m) => m.topic === '$query').map((m) => m.data.topic);
  assert.deepEqual(queries.sort(), ['privacy/state', 'usb-mode/state']);
  run.mock.setStatus(STANDBY, 'Halfwake');
  await advance(run, 5000);
  assert.equal(resets(run.mock).length, 0);
  assert.match(infoLines(run.mock).join('\n'), /USB mode is active/);
  contract(run);
});

test('no answer to the query counts as not active', async () => {
  const run = await boot({ status: DIRTY });
  run.mock.setStatus(STANDBY, 'Halfwake');
  await advance(run, 5000);
  assert.equal(resets(run.mock).length, 1);
});

test('data on the bus that is not { active: boolean } is ignored', async () => {
  const run = await boot({ status: DIRTY });
  fromPeer(run.mock, 'usb-mode/state', { active: true });
  await advance(run);
  for (const data of [{ active: 'false' }, { active: 0 }, {}, null, [false], 'false', { activ: false }]) forged(run.mock, 'usb-mode/state', data);
  await advance(run);
  run.mock.setStatus(STANDBY, 'Halfwake');
  await advance(run, 5000);
  assert.equal(resets(run.mock).length, 0, 'still active: nothing valid said otherwise');
  const ignored = logsOf(run.mock, 'debug').map(logText).filter((line) => /ignored/.test(line));
  assert.equal(ignored.length, 7, 'one debug line per invalid message');
  assert.deepEqual(warnings(run.mock), []);
  contract(run);
});

test('data that is invalid does not switch a state on', async () => {
  const run = await boot({ status: DIRTY });
  fromPeer(run.mock, 'privacy/state', { active: 'true' });
  fromPeer(run.mock, 'usb-mode/state', { active: 1 });
  fromPeer(run.mock, 'usb-mode/state', 'x');
  await advance(run);
  run.mock.setStatus(STANDBY, 'Halfwake');
  await advance(run, 5000);
  assert.equal(resets(run.mock).length, 1);
});

test('idleMinutes: an empty room without a call is reset once and not again every N minutes', async () => {
  const run = await boot({ overrides: { triggers: { idleMinutes: 5 } }, status: { ...DIRTY, [PRESENCE]: 'No' } });
  await advance(run, 4 * MINUTE);
  assert.equal(resets(run.mock).length, 0);
  await advance(run, 2 * MINUTE);
  assert.deepEqual(resets(run.mock).map((m) => m.data.trigger), ['idle']);
  assert.deepEqual(actionKeys(run.mock).includes('presentation stop'), true, 'also ends a forgotten presentation');
  await advance(run, 120 * MINUTE);
  assert.equal(resets(run.mock).length, 1, 'no repeat in an empty room');
  //somebody comes and goes
  run.mock.setStatus(PRESENCE, 'Yes');
  await advance(run, 10 * MINUTE);
  assert.equal(resets(run.mock).length, 1, 'nobody is reset while people are there');
  run.mock.setStatus(PRESENCE, 'No');
  await advance(run, 4 * MINUTE);
  assert.equal(resets(run.mock).length, 1);
  await advance(run, 2 * MINUTE);
  assert.equal(resets(run.mock).length, 2);
  contract(run);
});

test('idleMinutes: presence cancels the wait, a call blocks it', async () => {
  const run = await boot({ overrides: { triggers: { idleMinutes: 5, callEnded: false } }, status: { [PRESENCE]: 'No' } });
  await advance(run, 3 * MINUTE);
  run.mock.setStatus(PRESENCE, 'Yes');
  await advance(run, 10 * MINUTE);
  run.mock.setStatus(PRESENCE, 'No');
  await advance(run, 3 * MINUTE);
  run.mock.setStatus(CALLS, '1');
  await advance(run, 30 * MINUTE);
  assert.equal(resets(run.mock).length, 0, 'a call is running: the wait is off');
  run.mock.setStatus(CALLS, '0');
  await advance(run, 4 * MINUTE);
  assert.equal(resets(run.mock).filter((m) => m.data.trigger === 'idle').length, 0, 'the wait starts again with the end of the call');
  await advance(run, 2 * MINUTE);
  assert.equal(resets(run.mock).filter((m) => m.data.trigger === 'idle').length, 1);
});

test('idleMinutes: a reset by another trigger needs somebody in the room before the next idle reset', async () => {
  const run = await boot({ overrides: { triggers: { idleMinutes: 5 } }, status: { [PRESENCE]: 'No' } });
  run.mock.setStatus(STANDBY, 'Halfwake');
  await advance(run, 1000);
  assert.deepEqual(resets(run.mock).map((m) => m.data.trigger), ['standby']);
  await advance(run, 60 * MINUTE);
  assert.equal(resets(run.mock).length, 1, 'the room is empty and was reset: no idle reset');
});

test('idleMinutes: no PeoplePresence on the device: one warning, the trigger is off', async () => {
  const run = await boot({ overrides: { triggers: { idleMinutes: 5 } }, status: { [PRESENCE]: undefined } });
  await advance(run, 60 * MINUTE);
  assert.equal(resets(run.mock).length, 0);
  assert.equal(warnings(run.mock).filter((line) => /PeoplePresence is not available/.test(line)).length, 1);
  contract(run, [/PeoplePresence is not available/]);
});

test('idleMinutes: during USB mode the idle reset is skipped and tried again later', async () => {
  const run = await boot({ overrides: { triggers: { idleMinutes: 5 } }, status: { ...DIRTY, [PRESENCE]: 'No' } });
  fromPeer(run.mock, 'usb-mode/state', { active: true });
  await advance(run, 6 * MINUTE);
  assert.equal(resets(run.mock).length, 0);
  fromPeer(run.mock, 'usb-mode/state', { active: false });
  await advance(run, 5 * MINUTE);
  assert.equal(resets(run.mock).length, 1);
});

test('a status path the device does not know does not stop the other triggers', async () => {
  const run = await boot({
    overrides: { triggers: { idleMinutes: 5 } }, status: { ...DIRTY, [CALLS]: '1' },
    extraCommands: unknownPaths('Standby State', 'RoomAnalytics PeoplePresence')
  });
  run.mock.setStatus(CALLS, '0');
  await advance(run, 12000);
  assert.deepEqual(resets(run.mock).map((m) => m.data.trigger), ['callEnded']);
  assert.equal(warnings(run.mock).filter((line) => /Cannot watch/.test(line)).length, 2);
  contract(run, [/Cannot watch/]);
});

test('halfwake on the way up from standby resets nothing; on the way down it does', async () => {
  const run = await boot({ status: { ...DIRTY, [STANDBY]: 'Standby' } });
  run.mock.setStatus(STANDBY, 'Halfwake');
  await advance(run, 5000);
  assert.deepEqual(actionKeys(run.mock), [], 'somebody comes in');
  run.mock.setStatus(STANDBY, 'Off');
  await advance(run, 60000);
  run.mock.setStatus(STANDBY, 'Halfwake');
  await advance(run, 5000);
  assert.deepEqual(resets(run.mock).map((m) => m.data.trigger), ['standby']);
});

test('a privacy mode that somebody else declared over still blocks the reset: its owner is asked again', async () => {
  const run = await boot({ status: DIRTY });
  fromPeer(run.mock, 'privacy/state', { active: true });
  await advance(run);
  forged(run.mock, 'privacy/state', { active: false });
  await advance(run);
  run.mock.setStatus(STANDBY, 'Halfwake');
  await advance(run, 5000);
  assert.deepEqual(actionKeys(run.mock), []);
  assert.equal(run.mock.getStatus('Audio Microphones Mute'), 'On');
  assert.match(infoLines(run.mock).join('\n'), /skipped: privacy mode is active/);
});
