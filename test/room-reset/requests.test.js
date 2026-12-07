import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  boot, advance, cleanupAll, resets, infoLines, actionKeys, fromPeer, answering, logsOf, logText, warnings, CALLS, DIRTY, USB, PRIVACY, STANDBY
} from './helpers.js';
import { assertContract } from '../support/contract.js';

afterEach(cleanupAll);

const REQUEST = 'room-reset/request';
const contract = (run) => assertContract(run.mock, { prefix: 'prjRR_' });

test('request: a reset runs with the reason in the log line and in room-reset/done', async () => {
  const run = await boot({ status: DIRTY });
  fromPeer(run.mock, REQUEST, { reason: 'scene-end' });
  await advance(run, 1000);
  assert.deepEqual(resets(run.mock).map((m) => m.data.trigger), ['request:scene-end']);
  assert.match(infoLines(run.mock).join('\n'), /Room reset \(request:scene-end\)\. Done: presentation/);
  assert.equal(run.mock.getStatus('Audio Volume'), '50');
  contract(run);
});

test('request: a missing or invalid reason is "request"', async () => {
  for (const reason of [undefined, '', 'UPPER', 'has space', 'x'.repeat(33), 42, { a: 1 }]) {
    const run = await boot({ status: DIRTY });
    fromPeer(run.mock, REQUEST, reason === undefined ? {} : { reason });
    await advance(run, 1000);
    assert.deepEqual(resets(run.mock).map((m) => m.data.trigger), ['request'], `reason ${JSON.stringify(reason)}`);
    await cleanupAll();
  }
});

test('request: a reason of 32 characters of a-z0-9_- is kept', async () => {
  const reason = 'a-b_c0'.repeat(5) + 'zz';
  const run = await boot({ status: DIRTY });
  fromPeer(run.mock, REQUEST, { reason });
  await advance(run, 1000);
  assert.deepEqual(resets(run.mock).map((m) => m.data.trigger), [`request:${reason}`]);
});

test('request: data that is not a plain object is ignored with a debug line', async () => {
  const run = await boot({ status: DIRTY });
  for (const data of ['scene-end', 5, true, ['x'], null, undefined]) {
    fromPeer(run.mock, REQUEST, data);
  }
  await advance(run, 5000);
  assert.equal(resets(run.mock).length, 0);
  assert.equal(actionKeys(run.mock).length, 0);
  assert.equal(logsOf(run.mock, 'debug').filter((entry) => logText(entry).includes('is not an object')).length, 6);
  assert.deepEqual(warnings(run.mock), []);
  contract(run);
});

test('request: an invalid message does not use up the rate limit', async () => {
  const run = await boot({ status: DIRTY });
  fromPeer(run.mock, REQUEST, 'nope');
  fromPeer(run.mock, REQUEST, { reason: 'ok' });
  await advance(run, 1000);
  assert.deepEqual(resets(run.mock).map((m) => m.data.trigger), ['request:ok']);
});

test('request: at most one request per 60 seconds is accepted', async () => {
  const run = await boot({ status: DIRTY });
  fromPeer(run.mock, REQUEST, { reason: 'one' });
  await advance(run, 1000);
  assert.equal(resets(run.mock).length, 1);
  //after the debounce (10 s) but within 60 s
  await advance(run, 30000);
  fromPeer(run.mock, REQUEST, { reason: 'two' });
  await advance(run, 1000);
  assert.equal(resets(run.mock).length, 1, 'ignored');
  assert.ok(logsOf(run.mock, 'debug').some((entry) => /Request \W*two\W* ignored/.test(logText(entry))));
  await advance(run, 40000);
  fromPeer(run.mock, REQUEST, { reason: 'three' });
  await advance(run, 1000);
  assert.deepEqual(resets(run.mock).map((m) => m.data.trigger), ['request:one', 'request:three']);
  contract(run);
});

test('request: skipped during a call, nothing is done and nothing is published', async () => {
  const run = await boot({ status: { ...DIRTY, [CALLS]: '1' } });
  fromPeer(run.mock, REQUEST, { reason: 'scene-end' });
  await advance(run, 1000);
  assert.equal(resets(run.mock).length, 0);
  assert.equal(actionKeys(run.mock).length, 0);
  assert.match(infoLines(run.mock).join('\n'), /Room reset \(request:scene-end\) skipped: a call is running/);
  contract(run);
});

test('request: skipped while USB mode is active, and done when it ends', async () => {
  const run = await boot({ status: DIRTY, extraCommands: answering({ [USB]: { active: true } }) });
  fromPeer(run.mock, REQUEST, { reason: 'scene-end' });
  await advance(run, 1000);
  assert.equal(resets(run.mock).length, 0);
  assert.match(infoLines(run.mock).join('\n'), /skipped: USB mode is active/);
  fromPeer(run.mock, USB, { active: false });
  await advance(run, 15000);
  assert.deepEqual(resets(run.mock).map((m) => m.data.trigger), ['request:scene-end']);
});

test('request: skipped while privacy mode is active', async () => {
  const run = await boot({ status: DIRTY, extraCommands: answering({ [PRIVACY]: { active: true } }) });
  fromPeer(run.mock, REQUEST, { reason: 'scene-end' });
  await advance(run, 1000);
  assert.equal(resets(run.mock).length, 0);
  assert.match(infoLines(run.mock).join('\n'), /skipped: privacy mode is active/);
});

test('request: a request dropped by the debounce does not use up the limit', async () => {
  const run = await boot({ status: DIRTY });
  run.mock.setStatus(STANDBY, 'Halfwake');
  await advance(run, 1000);
  assert.deepEqual(resets(run.mock).map((m) => m.data.trigger), ['standby']);
  //within debounceSeconds (10 s) of that reset: dropped
  fromPeer(run.mock, REQUEST, { reason: 'early' });
  await advance(run, 1000);
  assert.equal(resets(run.mock).length, 1);
  assert.ok(logsOf(run.mock, 'debug').some((entry) => logText(entry).includes('the room was reset a moment ago')));
  //after the debounce, but well within 60 s of the dropped request: accepted
  await advance(run, 15000);
  fromPeer(run.mock, REQUEST, { reason: 'later' });
  await advance(run, 1000);
  assert.deepEqual(resets(run.mock).map((m) => m.data.trigger), ['standby', 'request:later']);
  //now the limit counts
  await advance(run, 15000);
  fromPeer(run.mock, REQUEST, { reason: 'again' });
  await advance(run, 1000);
  assert.equal(resets(run.mock).length, 2);
  contract(run);
});

test('request: triggers.request false ignores the message', async () => {
  const run = await boot({ overrides: { triggers: { request: false } }, status: DIRTY });
  fromPeer(run.mock, REQUEST, { reason: 'scene-end' });
  await advance(run, 5000);
  assert.equal(resets(run.mock).length, 0);
  assert.equal(actionKeys(run.mock).length, 0);
});

test('request: triggers.request that is not true or false falls back to true with a warning', async () => {
  const run = await boot({ overrides: { triggers: { request: 'yes' } }, status: DIRTY });
  assert.ok(warnings(run.mock).some((line) => line.includes('triggers.request must be true or false')));
  fromPeer(run.mock, REQUEST, { reason: 'scene-end' });
  await advance(run, 1000);
  assert.equal(resets(run.mock).length, 1);
});
