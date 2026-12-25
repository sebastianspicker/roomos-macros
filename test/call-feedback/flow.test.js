import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  boot, restart, advance, cleanupAll, call, connect, hangUp, answer, rate, prompts, delivered, answering, setCalls, fromPeer,
  STORAGE, NAME, CALLS, RATING, MINUTE
} from './helpers.js';

afterEach(cleanupAll);

const lastAsked = (mock) => mock.getStore(STORAGE)?.[NAME]?.lastAsked?.at;

test('a long call is followed by the rating question with five options', async () => {
  const run = await boot();
  assert.equal(prompts(run.mock).length, 0);
  await call(run, 6);
  assert.equal(prompts(run.mock).length, 1);
  const args = prompts(run.mock)[0].args;
  assert.equal(args.FeedbackId, RATING);
  assert.equal(args.Title, 'How was the call?');
  assert.deepEqual([1, 2, 3, 4, 5].map((i) => args[`Option.${i}`]), ['1 – very poor', '2 – poor', '3 – okay', '4 – good', '5 – very good']);
  assert.equal(args.Duration, 45);
});

test('the German texts follow the device language', async () => {
  const run = await boot({ config: { 'UserInterface Language': 'German' } });
  await call(run, 6);
  const args = prompts(run.mock)[0].args;
  assert.equal(args.Title, 'Wie war der Anruf?');
  assert.equal(args['Option.1'], '1 – sehr schlecht');
  assert.equal(args['Option.5'], '5 – sehr gut');
});

test('a short call is not asked about, the limit is minCallMinutes', async () => {
  const run = await boot();
  await call(run, 2);
  assert.equal(prompts(run.mock).length, 0);
  await call(run, 4.9);
  assert.equal(prompts(run.mock).length, 0);
  await call(run, 5);
  assert.equal(prompts(run.mock).length, 1);
});

test('a call that never connected is not asked about', async () => {
  const run = await boot();
  await connect(run, '1', { Status: 'Ringing' });
  await advance(run, 10 * MINUTE);
  await hangUp(run, '1');
  await advance(run, 5000);
  assert.equal(prompts(run.mock).length, 0);
});

test('not while another call is running; the question follows the end of the last call', async () => {
  const run = await boot();
  await connect(run, '1');
  await connect(run, '2');
  await advance(run, 6 * MINUTE);
  await hangUp(run, '1');
  await advance(run, 5000);
  assert.equal(prompts(run.mock).length, 0, 'call 2 is still running');
  await advance(run, 6 * MINUTE);
  await hangUp(run, '2');
  await advance(run, 3000);
  assert.equal(prompts(run.mock).length, 1);
});

test('a new call within the wait cancels the question for the one that ended', async () => {
  const run = await boot({ overrides: { askAfterSeconds: 10 } });
  await connect(run, '1');
  await advance(run, 6 * MINUTE);
  await hangUp(run, '1');
  await advance(run, 3000);
  await connect(run, '2');
  await advance(run, 20000);
  assert.equal(prompts(run.mock).length, 0);
});

test('not when the device still counts an active call', async () => {
  const run = await boot();
  await connect(run, '1');
  await advance(run, 6 * MINUTE);
  await hangUp(run, '1');
  run.mock.setStatus('SystemUnit State NumberOfActiveCalls', '1');
  await advance(run, 3000);
  assert.equal(prompts(run.mock).length, 0);
});

test('not when the number of active calls reads as null (unknown, not 0)', async () => {
  const run = await boot();
  await connect(run, '1');
  await advance(run, 6 * MINUTE);
  await hangUp(run, '1');
  run.mock.setStatus('SystemUnit State NumberOfActiveCalls', null);
  await advance(run, 30000);
  assert.equal(prompts(run.mock).length, 0);
});

test('not in standby or halfwake', async () => {
  const run = await boot();
  run.mock.setStatus('Standby State', 'Standby');
  await call(run, 6);
  assert.equal(prompts(run.mock).length, 0);
  run.mock.setStatus('Standby State', 'Halfwake');
  await call(run, 6);
  assert.equal(prompts(run.mock).length, 0);
  run.mock.setStatus('Standby State', 'Off');
  await call(run, 6);
  assert.equal(prompts(run.mock).length, 1);
});

test('not while USB mode is active, and again when it is over', async () => {
  const run = await boot({ extraCommands: answering({ 'usb-mode/state': { active: true } }) });
  await call(run, 6);
  assert.equal(prompts(run.mock).length, 0);
  fromPeer(run.mock, 'usb-mode/state', { active: false });
  await advance(run, 100);
  await call(run, 6);
  assert.equal(prompts(run.mock).length, 1);
});

test('not while privacy mode is active; data that is not { active: boolean } is ignored', async () => {
  const run = await boot();
  fromPeer(run.mock, 'privacy/state', { active: true });
  await advance(run, 100);
  await call(run, 6);
  assert.equal(prompts(run.mock).length, 0);
  fromPeer(run.mock, 'privacy/state', { active: 'no' });
  await advance(run, 100);
  await call(run, 6);
  assert.equal(prompts(run.mock).length, 0, 'the invalid message did not clear the state');
  fromPeer(run.mock, 'privacy/state', { active: false });
  await advance(run, 100);
  await call(run, 6);
  assert.equal(prompts(run.mock).length, 1);
});

test('the cooldown allows one question per hour, also across a restart', async () => {
  const first = await boot();
  await rate(first, 5);
  assert.equal(prompts(first.mock).length, 1);
  await call(first, 6);
  assert.equal(prompts(first.mock).length, 1, 'within the cooldown');
  const second = await restart(first);
  await call(second, 6);
  assert.equal(prompts(second.mock).length, 0, 'the restart did not reset the cooldown');
  await advance(second, 60 * MINUTE);
  await call(second, 6);
  assert.equal(prompts(second.mock).length, 1);
});

test('cooldownMinutes 0 asks after every long call', async () => {
  const run = await boot({ overrides: { cooldownMinutes: 0 } });
  await call(run, 6);
  await call(run, 6);
  assert.equal(prompts(run.mock).length, 2);
});

test('without a target nothing is asked', async () => {
  const run = await boot({ overrides: { targets: [{ type: 'webhook', url: '', headers: {} }] } });
  await call(run, 6);
  assert.equal(prompts(run.mock).length, 0);
});

test('the length comes from the event when it is plausible, else from the measurement', async () => {
  const run = await boot({ overrides: { cooldownMinutes: 0 } });
  await call(run, 6, { duration: 400 });
  answer(run.mock, 5);
  await advance(run, 500);
  await call(run, 6, { duration: 999999 });
  answer(run.mock, 5);
  await advance(run, 500);
  await call(run, 6, { duration: 'abc' });
  answer(run.mock, 5);
  await advance(run, 500);
  await call(run, 6);
  answer(run.mock, 5);
  await advance(run, 500);
  assert.deepEqual(delivered(run.mock).map((body) => body.fields.callMinutes), [7, 6, 6, 6]);
});

test('an event that comes after the status improves the length', async () => {
  const run = await boot();
  await connect(run, '1');
  await advance(run, 6 * MINUTE);
  await hangUp(run, '1', { event: false });
  run.mock.emit('CallDisconnect', { CallId: '1', Duration: '400' });
  await advance(run, 3000);
  answer(run.mock, 4);
  await advance(run, 500);
  assert.equal(delivered(run.mock)[0].fields.callMinutes, 7);
});

test('a last-asked time in the future (clock set back) counts as now and is corrected in the storage', async () => {
  const first = await boot();
  await call(first, 6);
  assert.equal(prompts(first.mock).length, 1);
  answer(first.mock, 5);
  await advance(first, 500);
  //the clock of the next start is five days earlier
  const second = await restart(first, { now: '2026-10-16T08:00:00Z' });
  assert.ok(lastAsked(second.mock) <= second.clock.now, 'the stored time was clamped');
  await call(second, 6);
  assert.equal(prompts(second.mock).length, 0, 'the cooldown runs from the clamped time, not for five days');
  await advance(second, 61 * MINUTE);
  await call(second, 6);
  assert.equal(prompts(second.mock).length, 1);
});

test('the cooldown starts only when the device took the question', async () => {
  const run = await boot();
  run.mock.failCommand('userinterface message prompt display');
  await call(run, 6);
  assert.equal(lastAsked(run.mock), undefined, 'nothing stored when the display failed');
});

test('minCallMinutes 0 asks after a connected call, but never after a call that was not connected', async () => {
  const run = await boot({ overrides: { minCallMinutes: 0, cooldownMinutes: 0 } });
  await connect(run, '9', { Status: 'Ringing' });
  await advance(run, 1000);
  await hangUp(run, '9');
  await advance(run, 5000);
  assert.equal(prompts(run.mock).length, 0, 'a call that never connected');
  await call(run, 0.05);
  assert.equal(prompts(run.mock).length, 1);
});

test('a failed read of the standby state means no question', async () => {
  const run = await boot();
  run.mock.hangStatus('Standby State');
  await call(run, 6, { wait: 20000 });
  assert.equal(prompts(run.mock).length, 0);
});

test('the number of calls that lags is looked at again after 10 seconds', async () => {
  const run = await boot();
  await connect(run, '1');
  await advance(run, 6 * MINUTE);
  await hangUp(run, '1');
  run.mock.setStatus(CALLS, '1');
  await advance(run, 3000);
  assert.equal(prompts(run.mock).length, 0);
  run.mock.setStatus(CALLS, '0');
  await advance(run, 10000);
  assert.equal(prompts(run.mock).length, 1);
});

test('a number of calls that stays above 0 means no question after the second look', async () => {
  const run = await boot();
  await connect(run, '1');
  await advance(run, 6 * MINUTE);
  await hangUp(run, '1');
  run.mock.setStatus(CALLS, '1');
  await advance(run, 30000);
  assert.equal(prompts(run.mock).length, 0);
});

test('a number of calls that cannot be read is looked at again, then no question', async () => {
  const run = await boot();
  await connect(run, '1');
  await advance(run, 6 * MINUTE);
  run.mock.hangStatus(CALLS);
  await hangUp(run, '1');
  await advance(run, 60000);
  assert.equal(prompts(run.mock).length, 0);
});

test('a short consult call at the end of a long call does not suppress the question', async () => {
  const run = await boot();
  await connect(run, '1');
  await advance(run, 10 * MINUTE);
  await connect(run, '2');
  await advance(run, 1 * MINUTE);
  await hangUp(run, '1');
  await advance(run, 30000);
  await hangUp(run, '2');
  await advance(run, 3000);
  assert.equal(prompts(run.mock).length, 1);
  answer(run.mock, 5);
  await advance(run, 500);
  assert.equal(delivered(run.mock)[0].fields.callMinutes, 11, 'the length of the long call');
});

test('a declined call does not replace a long one', async () => {
  const run = await boot();
  await connect(run, '1');
  await advance(run, 10 * MINUTE);
  await connect(run, '2', { Status: 'Ringing' });
  await advance(run, 1000);
  await hangUp(run, '1');
  await advance(run, 1000);
  await hangUp(run, '2');
  await advance(run, 3000);
  assert.equal(prompts(run.mock).length, 1);
  answer(run.mock, 5);
  await advance(run, 500);
  assert.equal(delivered(run.mock)[0].fields.callMinutes, 10);
});

test('hold and resume do not end or restart the call', async () => {
  const run = await boot();
  await connect(run, '1');
  await advance(run, 3 * MINUTE);
  setCalls(run.mock, [{ id: '1', Status: 'OnHold' }]);
  await advance(run, 3 * MINUTE);
  setCalls(run.mock, [{ id: '1', Status: 'Connected' }]);
  await advance(run, 2 * MINUTE);
  assert.equal(prompts(run.mock).length, 0, 'no question during the call');
  await hangUp(run, '1');
  await advance(run, 3000);
  assert.equal(prompts(run.mock).length, 1);
  answer(run.mock, 5);
  await advance(run, 500);
  assert.equal(delivered(run.mock)[0].fields.callMinutes, 8);
});

test('a stale Status Call that still lists an ended call does not start a new call', async () => {
  const run = await boot();
  await connect(run, '1');
  await advance(run, 6 * MINUTE);
  await hangUp(run, '1');
  //a stale read of the list; the count of the device is right
  run.mock.setStatus('Call', [{ id: '1', Status: 'Connected', CallType: 'Video' }]);
  await advance(run, 3000);
  assert.equal(prompts(run.mock).length, 1);
});

test('an ended call is forgotten after a minute: the same id is a new call then', async () => {
  const run = await boot({ overrides: { cooldownMinutes: 0 } });
  await connect(run, '1');
  await advance(run, 6 * MINUTE);
  await hangUp(run, '1');
  await advance(run, 3000);
  answer(run.mock, 5);
  await advance(run, 61000);
  await connect(run, '1');
  await advance(run, 6 * MINUTE);
  await hangUp(run, '1');
  await advance(run, 3000);
  assert.equal(prompts(run.mock).length, 2);
});

test('a restart in the middle of a call counts the length from the restart, or from the Duration of the device', async () => {
  const first = await boot({ overrides: { cooldownMinutes: 0 } });
  await connect(first, '1');
  await advance(first, 3 * MINUTE);
  const second = await restart(first);
  await advance(second, 3 * MINUTE);
  await hangUp(second, '1');
  await advance(second, 3000);
  assert.equal(prompts(second.mock).length, 0, 'only 3 minutes are known');

  const third = await boot({ overrides: { cooldownMinutes: 0 } });
  await connect(third, '2');
  await advance(third, 3 * MINUTE);
  const fourth = await restart(third);
  await advance(fourth, 3 * MINUTE);
  await hangUp(fourth, '2', { duration: 400 });
  await advance(fourth, 3000);
  assert.equal(prompts(fourth.mock).length, 1, 'the device knows the call started before the restart');
  answer(fourth.mock, 5);
  await advance(fourth, 500);
  assert.equal(delivered(fourth.mock)[0].fields.callMinutes, 7);
});

test('two calls that end within the wait show one question', async () => {
  const run = await boot({ overrides: { cooldownMinutes: 0, askAfterSeconds: 5 } });
  await connect(run, '1');
  await advance(run, 6 * MINUTE);
  await hangUp(run, '1');
  await advance(run, 1000);
  await connect(run, '2');
  await advance(run, 100);
  await hangUp(run, '2');
  await advance(run, 8000);
  assert.equal(prompts(run.mock).length, 1);
});

test('USB mode that is reported on the bus blocks the question', async () => {
  const run = await boot();
  fromPeer(run.mock, 'usb-mode/state', { active: true });
  await advance(run, 100);
  await call(run, 6);
  assert.equal(prompts(run.mock).length, 0);
});

test('a new call takes the open question down; a rating that was given already is still sent', async () => {
  const run = await boot();
  await call(run, 6);
  assert.equal(prompts(run.mock).length, 1);
  await connect(run, '2');
  assert.deepEqual(run.mock.commandsOf('userinterface message prompt clear').map((r) => r.args), [{ FeedbackId: RATING }]);
  answer(run.mock, 5);
  await advance(run, 1000);
  assert.equal(delivered(run.mock).length, 0, 'the question is closed');
  await hangUp(run, '2');
  cleanupAll();

  const second = await boot();
  await call(second, 6);
  answer(second.mock, 1);
  await advance(second, 500);
  await connect(second, '2');
  await advance(second, 1000);
  assert.deepEqual(delivered(second.mock).map((body) => [body.fields.rating, body.fields.problem]), [[1, undefined]]);
});

test('a call that begins while the device is still showing the question takes it down', async () => {
  const run = await boot();
  const hold = run.mock.hold('userinterface message prompt display');
  await call(run, 6);
  assert.equal(hold.arrivals, 1);
  await connect(run, '2');
  assert.equal(run.mock.commandsOf('userinterface message prompt clear').length, 0);
  hold.release();
  await advance(run, 100);
  assert.deepEqual(run.mock.commandsOf('userinterface message prompt clear').map((c) => c.args.FeedbackId), [RATING]);
});
