import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  boot, restart, advance, cleanupAll, answering, fromPeer, forged, published, boots, storeOf, noteStorageAtBoot, storageWith, infoLines, errors, warnings,
  CALLS, IN_PROGRESS, PRESENCE, PRESENTATION, UPTIME, USB, PRIVACY, STORAGE, MINUTE, HOUR, BEFORE_WINDOW, REBOOT_ON, UP
} from './helpers.js';
import { assertContract } from '../support/contract.js';

afterEach(cleanupAll);

const contract = (run, allowLogs = []) => assertContract(run.mock, { prefix: 'prjSCH_', allowLogs });
const nightly = async (extra = {}) => boot({ overrides: REBOOT_ON, now: BEFORE_WINDOW, ...extra, status: { ...UP, ...extra.status } });

test('reboots inside the window when the room is idle: the date is stored and the bus told before the Boot', async () => {
  const note = noteStorageAtBoot();
  const run = await nightly({ extraCommands: note.commands });
  await advance(run, 4 * MINUTE);
  assert.equal(boots(run.mock).length, 0, 'not before the window');
  await advance(run, 2 * MINUTE);
  assert.deepEqual(boots(run.mock).map((record) => record.args), [{ Action: 'Restart' }]);
  assert.equal(note.seen.length, 1);
  assert.equal(note.seen[0].stored.date, '2026-10-21', 'the storage held the date when the Boot ran');
  assert.ok(note.seen[0].sent >= 1, 'the bus message was sent before the Boot');
  const told = published(run.mock, 'scheduler/reboot');
  assert.equal(told.length, 1);
  assert.equal(typeof told[0].data.at, 'string');
  assert.deepEqual(Object.keys(told[0].data), ['at']);
  const keys = run.mock.commands.map((command) => command.key);
  assert.ok(keys.indexOf('systemunit boot') > keys.indexOf('message send'));
  //not again in the same window, nor later
  await advance(run, 3 * HOUR);
  assert.equal(boots(run.mock).length, 1);
  assert.match(infoLines(run.mock).join('\n'), /Rebooting the device/);
  contract(run);
});

test('a busy room is tried again every retryMinutes', async () => {
  const run = await nightly({ status: { [CALLS]: '1' } });
  await advance(run, 55 * MINUTE);
  assert.equal(boots(run.mock).length, 0, 'a call is running');
  run.mock.setStatus(CALLS, '0');
  //the macro looks every 15 minutes (02:10, 02:25, 02:40, 02:55 ...)
  await advance(run, 4 * MINUTE);
  assert.equal(boots(run.mock).length, 0, 'the next look is up to retryMinutes away');
  await advance(run, 2 * MINUTE);
  assert.equal(boots(run.mock).length, 1);
});

test('it gives up at the end of the window with one info line', async () => {
  const run = await nightly({ status: { [CALLS]: '1' } });
  await advance(run, 2 * HOUR + 10 * MINUTE);
  assert.equal(boots(run.mock).length, 0);
  assert.deepEqual(infoLines(run.mock).filter((line) => line.includes('no reboot tonight')).length, 1);
  assert.match(infoLines(run.mock).join('\n'), /no reboot tonight: a call is running/);
  assert.match(storeOf(run.mock).lastRun.reboot.result, /a call is running/);
  assert.equal(storeOf(run.mock).lastReboot, undefined);
  //it looks again the next night
  run.mock.setStatus(CALLS, '0');
  await advance(run, 24 * HOUR);
  assert.equal(boots(run.mock).length, 1);
  assert.equal(storeOf(run.mock).lastReboot.date, '2026-10-22');
});

test('minUptimeHours: a device that was started recently is left alone', async () => {
  const young = await nightly({ status: { [UPTIME]: '71999' } });
  await advance(young, 2 * HOUR + 10 * MINUTE);
  assert.equal(boots(young.mock).length, 0);
  assert.match(infoLines(young.mock).join('\n'), /no reboot tonight: the uptime is below 20 h/);
  cleanupAll();
  const exact = await nightly({ status: { [UPTIME]: '72000' } });
  await advance(exact, 6 * MINUTE);
  assert.equal(boots(exact.mock).length, 1, '20 hours are enough');
  cleanupAll();
  const none = await boot({ overrides: { reboot: { enabled: true, minUptimeHours: 0 } }, now: BEFORE_WINDOW, status: { [UPTIME]: '5' } });
  await advance(none, 6 * MINUTE);
  assert.equal(boots(none.mock).length, 1, '0 means no minimum');
});

test('an unreadable uptime stops the reboot', async () => {
  const run = await nightly({ status: { [UPTIME]: undefined } });
  await advance(run, 2 * HOUR + 10 * MINUTE);
  assert.equal(boots(run.mock).length, 0);
  assert.match(infoLines(run.mock).join('\n'), /no reboot tonight: the uptime cannot be read/);
});

test('no second reboot after the restart the reboot causes', async () => {
  const run = await nightly();
  await advance(run, 6 * MINUTE);
  assert.equal(boots(run.mock).length, 1);
  //the device started again: a small uptime, the macros start inside the window
  const after = await restart(run, { status: { [UPTIME]: '40' } });
  await advance(after, 3 * HOUR);
  assert.equal(boots(after.mock).length, 0);
  assert.equal(storeOf(after.mock).lastReboot.date, '2026-10-21');
  //the date alone holds it back, whatever the uptime says
  const noMinimum = await restart(after, { status: { [UPTIME]: '90000' }, now: '2026-10-21T02:30:00' });
  await advance(noMinimum, 20 * MINUTE);
  assert.equal(boots(noMinimum.mock).length, 0, 'the storage says it was rebooted in this window');
});

test('the date in the storage holds the reboot back when the uptime does not', async () => {
  const run = await boot({
    overrides: { reboot: { enabled: true, minUptimeHours: 0 } }, now: BEFORE_WINDOW, status: { [UPTIME]: '60' },
    macros: { [STORAGE]: storageWith({ lastReboot: { date: '2026-10-21', at: '2026-10-21T01:00:00.000Z' } }) }
  });
  await advance(run, 3 * HOUR);
  assert.equal(boots(run.mock).length, 0);
  assert.equal(infoLines(run.mock).filter((line) => line.includes('no reboot tonight')).length, 0, 'nothing to explain');
  //the next night is another window
  await advance(run, 22 * HOUR);
  assert.equal(boots(run.mock).length, 1);
});

test('a failed storage write means no reboot, and the next look tries again', async () => {
  const run = await nightly();
  run.mock.failCommand('macros macro save', new Error('storage is full'));
  await advance(run, 20 * MINUTE);
  assert.equal(boots(run.mock).length, 0);
  assert.equal(published(run.mock, 'scheduler/reboot').length, 0);
  assert.ok(errors(run.mock).some((line) => line.includes('the device is not rebooted')));
  run.mock.clearFailures();
  await advance(run, 16 * MINUTE);
  assert.equal(boots(run.mock).length, 1);
  contract(run, [/the device is not rebooted/, /could not be stored/]);
});

test('a refused Boot is logged as an error and the date is taken back, so a later look tries again', async () => {
  const run = await nightly();
  run.mock.failCommand('systemunit boot', new Error('Boot is not allowed'), { times: 1 });
  await advance(run, 6 * MINUTE);
  assert.ok(errors(run.mock).some((line) => line.includes('SystemUnit Boot was refused')));
  assert.notEqual(storeOf(run.mock)?.lastReboot?.date, '2026-10-21', 'the date of tonight was taken back');
  await advance(run, 16 * MINUTE);
  assert.equal(boots(run.mock).length, 1, 'the next look reboots');
  contract(run, [/SystemUnit Boot was refused/]);
});

test('a Boot that does not answer (timeout) keeps the date: the device may be restarting', async () => {
  const run = await nightly();
  run.mock.failCommand('systemunit boot', new Error('SystemUnit Boot timed out after 15000 ms'), { times: 1 });
  await advance(run, 6 * MINUTE);
  assert.equal(errors(run.mock).length, 0);
  assert.equal(storeOf(run.mock)?.lastReboot?.date, '2026-10-21');
  await advance(run, 30 * MINUTE);
  assert.equal(boots(run.mock).length, 0, 'not again in this window');
});

test('a storage that cannot be read means no reboot', async () => {
  const run = await nightly({ macros: { [STORAGE]: 'this is not a storage' } });
  await advance(run, 30 * MINUTE);
  assert.equal(boots(run.mock).length, 0);
  assert.ok(errors(run.mock).some((line) => line.includes('cannot be read')));
});

test('a window that crosses midnight counts for the date it started', async () => {
  const overrides = { reboot: { enabled: true, from: '23:00', to: '01:00' } };
  const evening = await boot({ overrides, now: '2026-10-21T22:55:00', status: UP });
  await advance(evening, 10 * MINUTE);
  assert.equal(boots(evening.mock).length, 1);
  assert.equal(storeOf(evening.mock).lastReboot.date, '2026-10-21');
  //after midnight, still the window of the 21st: no second reboot
  await advance(evening, 40 * MINUTE);
  const later = await restart(evening, { status: UP });
  await advance(later, 10 * MINUTE);
  assert.equal(boots(later.mock).length, 0);
  cleanupAll();
  //a macro that starts after midnight inside the window reboots, with the date of the day before
  const night = await boot({ overrides, now: '2026-10-22T00:20:00', status: UP });
  await advance(night, 5 * MINUTE);
  assert.equal(boots(night.mock).length, 1);
  assert.equal(storeOf(night.mock).lastReboot.date, '2026-10-21');
  //after the end it gives up quietly
  cleanupAll();
  const late = await boot({ overrides, now: '2026-10-22T01:10:00', status: UP });
  await advance(late, 30 * MINUTE);
  assert.equal(boots(late.mock).length, 0);
});

test('days: the window is only used on a listed day, and a window that crosses midnight starts on the listed day', async () => {
  //2026-10-21 is a Wednesday (3); only Thursday (4) is listed
  const run = await boot({ overrides: { reboot: { enabled: true, days: [4] } }, now: BEFORE_WINDOW, status: UP });
  await advance(run, 3 * HOUR);
  assert.equal(boots(run.mock).length, 0);
  await advance(run, 22 * HOUR);
  assert.equal(boots(run.mock).length, 1);
  assert.equal(storeOf(run.mock).lastReboot.date, '2026-10-22');
  cleanupAll();
  //Wednesday 23:00 to Thursday 01:00 belongs to Wednesday, which is not listed
  const crossing = await boot({ overrides: { reboot: { enabled: true, from: '23:00', to: '01:00', days: [4] } }, now: '2026-10-22T00:10:00', status: UP });
  await advance(crossing, 20 * MINUTE);
  assert.equal(boots(crossing.mock).length, 0);
});

test('a clock that jumps out of the window means no reboot', async () => {
  const run = await nightly({ status: { [CALLS]: '1' } });
  await advance(run, 30 * MINUTE);
  run.mock.setStatus(CALLS, '0');
  await run.clock.set('2026-10-21T05:00:00');
  await advance(run, 30 * MINUTE);
  assert.equal(boots(run.mock).length, 0);
  assert.match(infoLines(run.mock).join('\n'), /no reboot tonight: a call is running/);
});

test('a clock that jumps out of the window while the date is stored means no Boot', async () => {
  const run = await nightly();
  //the window is checked again after the storage write
  const hold = run.mock.hold('macros macro save');
  await advance(run, 5 * MINUTE + 1000);
  assert.ok(hold.arrivals >= 1, 'the macro waits for the storage');
  await run.clock.set('2026-10-21T05:00:00');
  hold.release();
  await advance(run, MINUTE);
  assert.equal(boots(run.mock).length, 0);
  assert.equal(published(run.mock, 'scheduler/reboot').length, 0);
  assert.ok(infoLines(run.mock).some((line) => line.includes('The window ended while the reboot was prepared')));
});

test('the bus message and the Boot happen once per window', async () => {
  const run = await nightly();
  await advance(run, 3 * HOUR);
  assert.equal(published(run.mock, 'scheduler/reboot').length, 1);
  assert.equal(boots(run.mock).length, 1);
});

test('a call, a call in progress, a presentation, people, USB mode and privacy each block the reboot', async () => {
  const cases = [
    ['a call', { status: { [CALLS]: '1' } }, (mock) => mock.setStatus(CALLS, '0')],
    ['a call in progress', { status: { [IN_PROGRESS]: '1' } }, (mock) => mock.setStatus(IN_PROGRESS, '0')],
    ['a presentation', { status: { [PRESENTATION]: [{ Source: '2' }] } }, (mock) => mock.setStatus(PRESENTATION, [])],
    ['people', { status: { [PRESENCE]: 'Yes' } }, (mock) => mock.setStatus(PRESENCE, 'No')],
    ['USB mode', { extraCommands: answering({ [USB]: { active: true } }) }, (mock) => fromPeer(mock, USB, { active: false })],
    ['privacy', { extraCommands: answering({ [PRIVACY]: { active: true } }) }, (mock) => fromPeer(mock, PRIVACY, { active: false })]
  ];
  for (const [what, options, clear] of cases) {
    const run = await nightly(options);
    await advance(run, 50 * MINUTE);
    assert.equal(boots(run.mock).length, 0, `${what} blocks the reboot`);
    clear(run.mock);
    await advance(run, 16 * MINUTE);
    assert.equal(boots(run.mock).length, 1, `after ${what} ended the device is restarted`);
    cleanupAll();
  }
});

test('a missing presentation status ("No match") counts as no presentation, any other failure blocks the reboot', async () => {
  const missing = await nightly();
  missing.mock.failStatus(PRESENTATION, new Error('No match on address expression'));
  await advance(missing, 6 * MINUTE);
  assert.equal(boots(missing.mock).length, 1, 'nothing shared: the device is restarted');
  await cleanupAll();
  const broken = await nightly();
  broken.mock.failStatus(PRESENTATION, new Error('Status read timed out'));
  await advance(broken, 6 * MINUTE);
  assert.equal(boots(broken.mock).length, 0, 'an unknown presentation state blocks the reboot');
});

test('a call that starts while the date is stored stops the Boot, the date is taken back and a later look reboots', async () => {
  const run = await nightly({
    extraCommands: {
      //The first write of the date is where the call comes in
      'macros macro save': (args, body, { mock, builtin }) => {
        if (args?.Name === STORAGE && String(body).includes('2026-10-21') && !mock.callStarted) {
          mock.callStarted = true;
          mock.setStatus(CALLS, '1');
        }
        return builtin('macros macro save', args, body);
      }
    }
  });
  await advance(run, 6 * MINUTE);
  assert.equal(boots(run.mock).length, 0, 'the call started before the Boot');
  assert.ok(run.mock.callStarted, 'the date was written');
  assert.notEqual(storeOf(run.mock)?.lastReboot?.date, '2026-10-21', 'the date of tonight was taken back');
  run.mock.setStatus(CALLS, '0');
  await advance(run, 16 * MINUTE);
  assert.equal(boots(run.mock).length, 1, 'the next look restarts the idle room');
});

test('a call that starts while the bus message goes out stops the Boot, after the message', async () => {
  const run = await nightly({
    extraCommands: {
      'message send': (args, _body, { mock }) => {
        mock.records.push({ kind: 'message send', args });
        if (String(args?.Text).includes('scheduler/reboot')) mock.setStatus(CALLS, '1');
        return {};
      }
    }
  });
  await advance(run, 6 * MINUTE);
  assert.equal(published(run.mock, 'scheduler/reboot').length, 1, 'the message went out');
  assert.equal(boots(run.mock).length, 0, 'the last check before the Boot saw the call');
  assert.match(infoLines(run.mock).join('\n'), /^(?![\s\S]*Rebooting the device)/);
  assert.notEqual(storeOf(run.mock)?.lastReboot?.date, '2026-10-21', 'the date was taken back');
});

test('statuses that are unsure block the reboot: calls in progress, presentation and presence', async () => {
  //the probe of NumberOfInProgressCalls does not give an answer: it is not known whether the status exists
  const unsure = await nightly();
  unsure.mock.failStatus(IN_PROGRESS, new Error('Status read timed out'));
  await advance(unsure, 6 * MINUTE);
  assert.equal(boots(unsure.mock).length, 0, 'a failing read of the calls in progress blocks');
  assert.match(infoLines(unsure.mock).join('\n'), /^(?![\s\S]*Rebooting the device)/);
  assert.equal(infoLines(unsure.mock).filter((line) => line.includes('no reboot tonight')).length, 0, 'the window is still open');
  await cleanupAll();
  //only an empty list is no presentation
  for (const value of [undefined, null, '', 'None', { Source: '1' }, [{ Source: '1' }]]) {
    const run = await nightly({ status: { [PRESENTATION]: value } });
    run.mock.setStatus(PRESENTATION, value);
    await advance(run, 6 * MINUTE);
    assert.equal(boots(run.mock).length, 0, `presentation ${JSON.stringify(value)} blocks`);
    await cleanupAll();
  }
  //only 'No' is no people
  for (const value of ['Yes', 'Unknown', '', 'Maybe']) {
    const run = await nightly({ status: { [PRESENCE]: value } });
    await advance(run, 6 * MINUTE);
    assert.equal(boots(run.mock).length, 0, `presence ${JSON.stringify(value)} blocks`);
    await cleanupAll();
  }
  const no = await nightly({ status: { [PRESENCE]: 'No' } });
  await advance(no, 6 * MINUTE);
  assert.equal(boots(no.mock).length, 1);
});

test('an idle condition that is switched off does not block', async () => {
  const overrides = { reboot: { enabled: true }, idle: { noCall: false, noPeople: false } };
  const run = await boot({ overrides, now: BEFORE_WINDOW, status: { ...UP, [CALLS]: '2', [PRESENCE]: 'Yes' } });
  await advance(run, 6 * MINUTE);
  assert.equal(boots(run.mock).length, 1);
});

test('without the presence status the people condition is skipped with one info line', async () => {
  const run = await nightly({ status: { [PRESENCE]: undefined } });
  await advance(run, 3 * HOUR);
  assert.equal(boots(run.mock).length, 1);
  assert.equal(infoLines(run.mock).filter((line) => line.includes(PRESENCE)).length, 1);
  assert.deepEqual(warnings(run.mock), []);
});

test('calls that cannot be read block the reboot', async () => {
  const run = await nightly({ status: { [CALLS]: undefined } });
  await advance(run, 2 * HOUR + 10 * MINUTE);
  assert.equal(boots(run.mock).length, 0);
  assert.match(infoLines(run.mock).join('\n'), /no reboot tonight: the number of calls cannot be read/);
});

test('a macro restart inside the window and before the reboot looks again at once', async () => {
  const run = await nightly({ status: { [CALLS]: '1' } });
  await advance(run, 20 * MINUTE);
  run.mock.setStatus(CALLS, '0');
  const again = await restart(run);
  assert.equal(boots(again.mock).length, 1);
  assert.ok(storeOf(again.mock).lastReboot);
});

test('the reboot is off by default', async () => {
  const run = await boot({ now: BEFORE_WINDOW, status: UP });
  await advance(run, 3 * HOUR);
  assert.equal(boots(run.mock).length, 0);
  assert.equal(run.mock.commands.length, 0, 'the default configuration sends no command');
});

test('an unknown presence is named as such, not as people in the room', async () => {
  const run = await nightly({ status: { [PRESENCE]: 'Unknown' } });
  await advance(run, 3 * HOUR);
  assert.equal(boots(run.mock).length, 0);
  assert.match(infoLines(run.mock).join('\n'), /the presence is unknown/);
  assert.doesNotMatch(infoLines(run.mock).join('\n'), /people are in the room/);
});

test('a USB mode that somebody else declared over still blocks the reboot', async () => {
  const run = await nightly({ extraCommands: answering({ [USB]: { active: true } }) });
  forged(run.mock, USB, { active: false });
  await advance(run, 3 * HOUR);
  assert.equal(boots(run.mock).length, 0);
});
