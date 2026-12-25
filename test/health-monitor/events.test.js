import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  boot, restart, advance, cleanupAll, set, delivered, titles, infoLines, warnings, UPTIME, DIAGNOSTICS, warning, MINUTE, HOUR, TARGETS, PREFIX, STORAGE, NAME
} from './helpers.js';
import { assertContract } from '../support/contract.js';

afterEach(cleanupAll);

const state = (mock) => mock.getStore(STORAGE)[NAME].reboot;

// --- reboot ----------------------------------------------------------------------------------------------------------------

test('the first start stores the uptime and sends nothing', async () => {
  const run = await boot({ status: { [UPTIME]: '600' } });
  assert.deepEqual(delivered(run.mock), []);
  assert.equal(state(run.mock).uptime, 600);
  assert.equal(state(run.mock).boots, 0);
});

test('a restart of the macros with a larger uptime is only logged', async () => {
  const first = await boot({ status: { [UPTIME]: '600' } });
  const second = await restart(first, { status: { [UPTIME]: '5000' } });
  await advance(second, 10 * MINUTE);
  assert.deepEqual(delivered(second.mock), []);
  assert.ok(infoLines(second.mock).some((line) => line.includes('The macros were restarted, the device was not (uptime 1 h 23 min)')));
  assert.equal(state(second.mock).boots, 0);
  assert.equal(state(second.mock).uptime, 5000);
});

test('notifyMacroRestart: true sends an alert for a restart of the macros', async () => {
  const overrides = { ...TARGETS, reboot: { notifyMacroRestart: true } };
  const first = await boot({ overrides, status: { [UPTIME]: '600' } });
  assert.deepEqual(delivered(first.mock), [], 'the first start is no restart');
  const second = await restart(first, { status: { [UPTIME]: '5000' } });
  await advance(second, 5000);
  assert.deepEqual(titles(second.mock), ['Macros restarted']);
  assert.equal(delivered(second.mock)[0].text, 'The macros were restarted, the device was not (uptime 1 h 23 min).');
  assert.equal(delivered(second.mock)[0].severity, 'info');
});

test('a smaller uptime than the stored one is a restart of the device: alert with the uptime and the counter', async () => {
  const first = await boot({ status: { [UPTIME]: '90000' } });
  const second = await restart(first, { status: { [UPTIME]: '45' } });
  await advance(second, 5000);
  assert.deepEqual(titles(second.mock), ['Device restarted']);
  assert.equal(delivered(second.mock)[0].text, 'The device restarted (uptime 0 min). Restarts seen by this macro: 1.');
  assert.equal(delivered(second.mock)[0].severity, 'warning');
  assert.equal(delivered(second.mock)[0].fields.Check, 'reboot');
  assert.equal(state(second.mock).boots, 1);
  assert.equal(state(second.mock).uptime, 45);
  assertContract(second.mock, { prefix: PREFIX });
});

test('a restart is noticed even when the new uptime is larger than the stored one, if the clock says a few minutes more have passed', async () => {
  const first = await boot({ status: { [UPTIME]: '100' } });
  await advance(first, 6 * MINUTE);
  //the stored uptime is from the start (100 s); 6 minutes later the device is 150 s old: it restarted 2.5 minutes ago
  const second = await restart(first, { status: { [UPTIME]: '150' } });
  await advance(second, 5000);
  assert.deepEqual(titles(second.mock), ['Device restarted']);
});

test('a clock that was stepped forward (NTP) is no restart: only the uptime counts then', async () => {
  const first = await boot({ status: { [UPTIME]: '600' } });
  //the clock jumps 3 hours, the uptime grows by 100 s
  await first.clock.set('2026-10-21T11:00:00');
  const second = await restart(first, { status: { [UPTIME]: '700' } });
  await advance(second, 5000);
  assert.deepEqual(delivered(second.mock), []);
  assert.equal(state(second.mock).boots, 0);
  assert.ok(infoLines(second.mock).some((line) => line.includes('The macros were restarted, the device was not')));
});

test('a clock that was set back is no restart either, a smaller uptime still is', async () => {
  const first = await boot({ status: { [UPTIME]: '600' } });
  await first.clock.set('2026-10-21T06:00:00');
  const same = await restart(first, { status: { [UPTIME]: '700' } });
  await advance(same, 5000);
  assert.deepEqual(delivered(same.mock), []);
  const rebooted = await restart(same, { status: { [UPTIME]: '20' } });
  await advance(rebooted, 5000);
  assert.deepEqual(titles(rebooted.mock), ['Device restarted']);
});

test('a second restart within the cooldown is counted but not alerted again', async () => {
  const first = await boot({ status: { [UPTIME]: '90000' } });
  const second = await restart(first, { status: { [UPTIME]: '45' } });
  await advance(second, 5000);
  const third = await restart(second, { status: { [UPTIME]: '30' } });
  await advance(third, 5000);
  assert.deepEqual(titles(third.mock), [], 'the first restart was alerted in the run before');
  assert.equal(state(third.mock).boots, 2);
  assert.ok(infoLines(third.mock).some((line) => line.includes('is not sent again')));
  //after the cooldown the next one is alerted
  await advance(third, 2 * HOUR);
  const fourth = await restart(third, { status: { [UPTIME]: '20' } });
  await advance(fourth, 5000);
  assert.deepEqual(titles(fourth.mock), ['Device restarted']);
  assert.match(delivered(fourth.mock)[0].text, /Restarts seen by this macro: 3\./);
});

test('the uptime is stored again every hour', async () => {
  const run = await boot({ status: { [UPTIME]: '600' } });
  run.mock.setStatus(UPTIME, '4200');
  await advance(run, 61 * MINUTE);
  assert.equal(state(run.mock).uptime, 4200);
});

test('reboot: enabled: false and a device without the uptime switch the check off', async () => {
  const off = await boot({ overrides: { ...TARGETS, reboot: { enabled: false } }, status: { [UPTIME]: '600' } });
  assert.equal(off.mock.getStore(STORAGE)[NAME].reboot, undefined);
  cleanupAll();
  const missing = await boot({ status: { [UPTIME]: undefined } });
  assert.equal(infoLines(missing.mock).filter((line) => line.includes('SystemUnit Uptime does not exist')).length, 1);
  assert.deepEqual(warnings(missing.mock), []);
  set(missing, DIAGNOSTICS, [warning('still works')]);
  await advance(missing, 5000);
  assert.equal(delivered(missing.mock).length, 1);
});

test('the uptime that is no number is ignored', async () => {
  const run = await boot({ status: { [UPTIME]: 'soon' } });
  assert.equal(infoLines(run.mock).filter((line) => line.includes('SystemUnit Uptime does not exist or cannot be read')).length, 1);
});

// --- heartbeat -------------------------------------------------------------------------------------------------------------

const HEARTBEAT = { ...TARGETS, heartbeat: { at: '08:30' } };

test('heartbeat: off by default', async () => {
  const run = await boot();
  await advance(run, 48 * HOUR);
  assert.deepEqual(delivered(run.mock), []);
});

test('heartbeat: a summary every day at the scheduled time', async () => {
  //the harness starts at 2026-10-21 08:00 local time
  const run = await boot({ overrides: HEARTBEAT, status: { [UPTIME]: '7500' } });
  await advance(run, 29 * MINUTE);
  assert.deepEqual(delivered(run.mock), []);
  await advance(run, 2 * MINUTE);
  assert.equal(delivered(run.mock).length, 1);
  const [body] = delivered(run.mock);
  assert.equal(body.title, 'Health summary');
  assert.equal(body.text, 'No open issues. Uptime 2 h 5 min, software 11.28.1.2 d1f9a4c7a1e.');
  assert.equal(body.severity, 'info');
  assert.equal(body.fields['Open issues'], 0);
  await advance(run, 12 * HOUR);
  assert.equal(delivered(run.mock).length, 1);
  await advance(run, 12 * HOUR);
  assert.equal(delivered(run.mock).length, 2, 'the next day');
  assertContract(run.mock, { prefix: PREFIX });
});

test('heartbeat: lists the open issues', async () => {
  const run = await boot({ overrides: HEARTBEAT });
  set(run, DIAGNOSTICS, [warning('first problem'), warning('second problem')]);
  await advance(run, 40 * MINUTE);
  const summary = delivered(run.mock).find((body) => body.title === 'Health summary');
  assert.match(summary.text, /^Open issues: 2 \(Diagnostics Warning: first problem; Diagnostics Warning: second problem\)\. Uptime /);
  assert.equal(summary.severity, 'warning');
  assert.equal(summary.fields['Open issues'], 2);
});

test('heartbeat: German texts on a German device', async () => {
  const run = await boot({ overrides: HEARTBEAT, config: { 'UserInterface Language': 'German' } });
  await advance(run, 31 * MINUTE);
  assert.equal(delivered(run.mock)[0].title, 'Zustandsübersicht');
  assert.match(delivered(run.mock)[0].text, /^Keine offenen Probleme\. Laufzeit /);
});

test('heartbeat: is not held back by the startup grace', async () => {
  const run = await boot({ overrides: { ...HEARTBEAT, startupGraceSeconds: 3600 } });
  await advance(run, 31 * MINUTE);
  assert.equal(delivered(run.mock).length, 1);
});

test('a clock that was corrected by some minutes is no restart of a device that has been up for long', async () => {
  const first = await boot({ status: { [UPTIME]: '90000' } });
  await first.clock.set(new Date(first.clock.now + 5 * MINUTE).toISOString());
  const second = await restart(first, { status: { [UPTIME]: '90060' } });
  await advance(second, 5000);
  assert.deepEqual(delivered(second.mock), []);
  assert.equal(state(second.mock).boots, 0);
});
