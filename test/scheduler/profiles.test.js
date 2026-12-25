import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { boot, restart, advance, cleanupAll, storeOf, infoLines, warnings, errors, logsOf, logText, answering, fromPeer, forged, CALLS, MINUTE, HOUR, USB } from './helpers.js';
import { assertContract } from '../support/contract.js';
import { literal, schemaFromDocs } from '../../scripts/simulator/devices/common.js';

afterEach(cleanupAll);

const EVENING = '2026-10-21T17:55:00';
const evening = (extra = {}) => ({ name: 'Evening', at: '18:00', set: { 'Audio DefaultVolume': '40' }, ...extra });
const withProfiles = (...profiles) => ({ profiles });
const sets = (mock) => mock.configLog.map((entry) => entry.path);
const contract = (run, allowLogs = []) => assertContract(run.mock, { prefix: 'prjSCH_', allowLogs });

test('a profile is applied at its time', async () => {
  const run = await boot({ overrides: withProfiles(evening()), now: EVENING });
  await advance(run, 4 * MINUTE);
  assert.deepEqual(run.mock.configLog, []);
  await advance(run, 2 * MINUTE);
  assert.deepEqual(run.mock.configLog, [{ path: 'Audio DefaultVolume', value: '40' }]);
  assert.equal(run.mock.getConfig('Audio DefaultVolume'), '40');
  const line = infoLines(run.mock).find((entry) => entry.includes('Profile "Evening" applied'));
  assert.match(line, /1 value\(s\) changed/);
  assert.ok(!logsOf(run.mock, 'info').concat(logsOf(run.mock, 'debug')).some((entry) => /\b40\b/.test(logText(entry))), 'no value in the log');
  const stored = storeOf(run.mock);
  assert.equal(stored.lastRun['profile Evening'].result, '1 changed');
  //every day
  await advance(run, 24 * HOUR);
  assert.equal(infoLines(run.mock).filter((entry) => entry.includes('Profile "Evening" applied')).length, 2);
  contract(run);
});

test('only the values that differ are written', async () => {
  const set = { 'Audio DefaultVolume': '50', 'Standby Delay': '20', 'Standby Control': 'On' };
  const run = await boot({ overrides: withProfiles(evening({ set })), now: EVENING });
  await advance(run, 6 * MINUTE);
  assert.deepEqual(run.mock.configLog, [{ path: 'Standby Delay', value: '20' }]);
  assert.match(infoLines(run.mock).join('\n'), /Profile "Evening" applied: 1 value\(s\) changed/);
  //nothing differs the next day: nothing is written
  await advance(run, 24 * HOUR);
  assert.equal(run.mock.configLog.length, 1);
  assert.match(infoLines(run.mock).join('\n'), /0 value\(s\) changed/);
});

test('true and false are written as the texts True and False and pass the value space', async () => {
  const docs = { 'Configuration Conference Test Flag': literal('True', 'False') };
  const run = await boot({
    overrides: withProfiles(evening({ set: { 'Conference Test Flag': true } })), now: EVENING,
    docs, extraConfigSchema: schemaFromDocs(docs), config: { 'Conference Test Flag': 'False' }
  });
  assert.deepEqual(warnings(run.mock), []);
  await advance(run, 6 * MINUTE);
  assert.deepEqual(run.mock.configLog, [{ path: 'Conference Test Flag', value: 'True' }]);
  assert.match(infoLines(run.mock).join('\n'), /Profile "Evening" applied: 1 value\(s\) changed/);
});

test('two profiles with the same name: the second is ignored with a warning (they would share one last run)', async () => {
  const run = await boot({ overrides: withProfiles(evening(), evening({ at: '19:00', set: { 'Standby Delay': '20' } })), now: EVENING });
  assert.equal(warnings(run.mock).filter((line) => /used by an earlier profile/.test(line)).length, 1);
  await advance(run, 6 * MINUTE);
  assert.deepEqual(run.mock.configLog, [{ path: 'Audio DefaultVolume', value: '40' }]);
  await advance(run, 70 * MINUTE);
  assert.deepEqual(run.mock.configLog, [{ path: 'Audio DefaultVolume', value: '40' }], 'the second profile never runs');
});

test('a number in the profile equals the text the device holds', async () => {
  const run = await boot({ overrides: withProfiles(evening({ set: { 'Audio DefaultVolume': 50 } })), now: EVENING });
  await advance(run, 6 * MINUTE);
  assert.deepEqual(run.mock.configLog, []);
});

test('a value the device rejects is counted as failed and the others are still written', async () => {
  const run = await boot({ overrides: withProfiles(evening({ set: { 'Standby Delay': '20', 'Audio DefaultVolume': '40' } })), now: EVENING });
  run.mock.failConfigSet('Standby Delay');
  await advance(run, 6 * MINUTE);
  assert.deepEqual(sets(run.mock), ['Audio DefaultVolume']);
  assert.match(infoLines(run.mock).join('\n'), /Profile "Evening" applied: 1 value\(s\) changed, 1 failed/);
  contract(run, [/could not be set/]);
});

test('onlyWhenIdle: a busy room is tried again every 5 minutes', async () => {
  const run = await boot({ overrides: withProfiles(evening()), now: EVENING, status: { [CALLS]: '1' } });
  await advance(run, 30 * MINUTE);
  assert.deepEqual(run.mock.configLog, []);
  run.mock.setStatus(CALLS, '0');
  await advance(run, 5 * MINUTE);
  assert.deepEqual(sets(run.mock), ['Audio DefaultVolume']);
});

test('onlyWhenIdle: after maxDelayMinutes the profile is skipped with an info line', async () => {
  const run = await boot({ overrides: withProfiles(evening({ maxDelayMinutes: 10 })), now: EVENING, status: { [CALLS]: '1' } });
  await advance(run, 17 * MINUTE);
  assert.equal(infoLines(run.mock).filter((line) => line.includes('Profile "Evening" skipped: a call is running')).length, 1);
  run.mock.setStatus(CALLS, '0');
  await advance(run, HOUR);
  assert.deepEqual(run.mock.configLog, []);
  assert.match(storeOf(run.mock).lastRun['profile Evening'].result, /skipped/);
});

test('maxDelayMinutes 0 skips a busy room at once', async () => {
  const run = await boot({ overrides: withProfiles(evening({ maxDelayMinutes: 0 })), now: EVENING, status: { [CALLS]: '1' } });
  await advance(run, 6 * MINUTE);
  assert.equal(infoLines(run.mock).filter((line) => line.includes('skipped: a call is running')).length, 1);
});

test('onlyWhenIdle: false applies the profile in a call', async () => {
  const run = await boot({ overrides: withProfiles(evening({ onlyWhenIdle: false })), now: EVENING, status: { [CALLS]: '1' } });
  await advance(run, 6 * MINUTE);
  assert.deepEqual(sets(run.mock), ['Audio DefaultVolume']);
});

test('onlyWhenIdle: false and a setting of USB mode: the profile waits while USB mode is active, then it is applied', async () => {
  const monitors = { name: 'Screens', at: '18:00', set: { 'Video Monitors': 'Dual' }, onlyWhenIdle: false };
  const run = await boot({ overrides: withProfiles(monitors), now: EVENING, extraCommands: answering({ [USB]: { active: true } }) });
  await advance(run, 6 * MINUTE);
  assert.deepEqual(run.mock.configLog, [], 'not applied during USB mode');
  fromPeer(run.mock, USB, { active: false });
  await advance(run, 5 * MINUTE);
  assert.deepEqual(sets(run.mock), ['Video Monitors']);
});

test('onlyWhenIdle: false and no setting of USB mode: the profile is applied during USB mode', async () => {
  const run = await boot({ overrides: withProfiles(evening({ onlyWhenIdle: false })), now: EVENING, extraCommands: answering({ [USB]: { active: true } }) });
  await advance(run, 6 * MINUTE);
  assert.deepEqual(sets(run.mock), ['Audio DefaultVolume']);
});

test('days: a profile only runs on its days', async () => {
  //Wednesday: only Thursday is listed
  const run = await boot({ overrides: withProfiles(evening({ days: [4] })), now: EVENING });
  await advance(run, 6 * MINUTE);
  assert.deepEqual(run.mock.configLog, []);
  await advance(run, 24 * HOUR);
  assert.deepEqual(sets(run.mock), ['Audio DefaultVolume']);
});

test('entries that are not valid are skipped with a warning and the valid one still runs', async () => {
  const entries = [
    evening({ name: '' }),
    { at: '18:00', set: { 'Audio DefaultVolume': '41' } },
    evening({ name: 'Bad time', at: '25:00' }),
    evening({ name: 'Bad days', days: ['x'] }),
    evening({ name: 'No set', set: {} }),
    evening({ name: 'Set is a list', set: ['Audio DefaultVolume'] }),
    evening({ name: 'Bad value type', set: { 'Audio DefaultVolume': { level: 1 } } }),
    evening({ name: 'Bad path', set: { 'Audio  DefaultVolume;': '40' } }),
    evening({ name: 'Missing path', set: { 'Audio NoSuchSetting': '1' } }),
    'not an object',
    evening({ name: 'Good', set: { 'Standby Delay': '25' } })
  ];
  const run = await boot({ overrides: withProfiles(...entries), now: EVENING });
  const lines = warnings(run.mock);
  assert.equal(lines.length, 10, lines.join('\n'));
  assert.ok(lines.some((line) => line.includes('profiles[0].name')));
  assert.ok(lines.some((line) => line.includes('profiles[1].name')));
  assert.ok(lines.some((line) => line.includes('profile "Bad time".at')));
  assert.ok(lines.some((line) => line.includes('profile "Bad days".days')));
  assert.ok(lines.some((line) => line.includes('profile "No set": set must be')));
  assert.ok(lines.some((line) => line.includes('profile "Set is a list": set must be')));
  assert.ok(lines.some((line) => line.includes('profile "Bad value type"')));
  assert.ok(lines.some((line) => line.includes('profile "Bad path"')));
  assert.ok(lines.some((line) => line.includes('profile "Missing path" is ignored: Configuration Audio NoSuchSetting does not exist')));
  assert.ok(lines.some((line) => line.includes('profiles[9] must be an object')));
  await advance(run, 6 * MINUTE);
  assert.deepEqual(run.mock.configLog, [{ path: 'Standby Delay', value: '25' }]);
  contract(run, [/./]);
});

test('paths of the denylist are refused with an error and never written', async () => {
  const denied = [
    'Macros Mode', 'Network 1 DNS Server 1 Address', 'NetworkServices HTTP Mode', 'Security Audit Server Address', 'Provisioning Mode',
    'HttpClient Mode', 'SystemUnit Name', 'UserManagement LDAP Mode', 'Peripherals Pairing CiscoTouchPanels Mode', 'macros mode',
    'SIP DefaultTransport', 'H323 NAT Mode', 'Webex Mode', 'Time Zone'
  ];
  const profiles = denied.map((path, index) => evening({ name: `Denied ${index}`, set: { [path]: 'Off' } }));
  profiles.push(evening({ name: 'Mixed', set: { 'Audio DefaultVolume': '40', 'SystemUnit Name': 'Hacked' } }));
  profiles.push(evening({ name: 'Allowed', set: { 'Peripherals Profile Cameras': 'Minimum1' } }));
  //the mock accepts every one of these writes, so only the macro can keep them out
  const everything = [/^(Macros|Network|NetworkServices|Security|Provisioning|HttpClient|SystemUnit|UserManagement|Peripherals|SIP|H323|Webex|Time) /i, () => true];
  const run = await boot({
    overrides: withProfiles(...profiles), now: EVENING, extraConfigSchema: [everything],
    config: Object.fromEntries([...denied, 'SystemUnit Name', 'Peripherals Profile Cameras'].map((path) => [path, 'On']))
  });
  await advance(run, 6 * MINUTE);
  await advance(run, 24 * HOUR);
  const refused = errors(run.mock);
  assert.equal(refused.length, 15, refused.join('\n'));
  assert.deepEqual(sets(run.mock).filter((path) => !path.startsWith('Peripherals Profile')), [], 'no denied path was written');
  assert.ok(!sets(run.mock).includes('Audio DefaultVolume'), 'a profile with a denied path is refused as a whole');
  //the same paths in another case are denied as well
  assert.ok(sets(run.mock).every((path) => path === 'Peripherals Profile Cameras'));
  contract(run, [/./]);
});

test('values outside the value space of the device are skipped', async () => {
  const profiles = [
    evening({ name: 'Too loud', set: { 'Audio DefaultVolume': '150' } }),
    evening({ name: 'Not a number', set: { 'Audio DefaultVolume': 'loud' } }),
    evening({ name: 'Not in the list', set: { 'Standby Control': 'Maybe' } }),
    evening({ name: 'Fraction', set: { 'Standby Delay': '2.5' } }),
    evening({ name: 'Fine', set: { 'Standby Control': 'Off', 'Standby Delay': 480 } })
  ];
  const run = await boot({ overrides: withProfiles(...profiles), now: EVENING });
  assert.equal(warnings(run.mock).filter((line) => line.includes('outside the values the device accepts')).length, 4);
  await advance(run, 6 * MINUTE);
  assert.deepEqual(sets(run.mock), ['Standby Control', 'Standby Delay']);
  contract(run, [/outside the values/]);
});

test('a profile whose time passed while the macro was down is not run late, and does not run twice', async () => {
  const first = await boot({ overrides: withProfiles(evening()), now: EVENING });
  await advance(first, 6 * MINUTE);
  assert.equal(first.mock.configLog.length, 1);
  //a restart right after the run: the value is right again anyway, but it must not even be looked at
  const down = await restart(first, { now: '2026-10-21T18:30:00', config: { 'Audio DefaultVolume': '60' } });
  await advance(down, 10 * MINUTE);
  assert.deepEqual(down.mock.configLog, [], 'not run late');
  assert.equal(down.mock.getConfig('Audio DefaultVolume'), '60');
  const quick = await restart(first, { now: '2026-10-21T18:00:20', config: { 'Audio DefaultVolume': '60' } });
  await advance(quick, 10 * MINUTE);
  assert.deepEqual(quick.mock.configLog, [], 'not run twice');
  await advance(quick, 24 * HOUR);
  assert.deepEqual(quick.mock.configLog, [{ path: 'Audio DefaultVolume', value: '40' }], 'the next day it runs');
});

test('a profile that waited does not put back what a later one set, its other values are written', async () => {
  const set = { 'Audio DefaultVolume': '40', 'Standby Delay': '20' };
  const night = { name: 'Night', at: '18:20', set: { 'audio defaultvolume': '10' }, onlyWhenIdle: false };
  const run = await boot({ overrides: withProfiles(evening({ set }), night), now: EVENING, status: { [CALLS]: '1' } });
  await advance(run, 30 * MINUTE);
  assert.equal(run.mock.getConfig('Audio DefaultVolume'), '10');
  run.mock.setStatus(CALLS, '0');
  await advance(run, 10 * MINUTE);
  assert.equal(run.mock.getConfig('Audio DefaultVolume'), '10');
  assert.equal(run.mock.getConfig('Standby Delay'), '20');
  assert.match(infoLines(run.mock).join('\n'), /Profile "Evening" applied: 1 value\(s\) changed, 1 left to a later profile/);
});

test('noUsbMode false: a profile still waits with the settings of USB mode while it is active', async () => {
  const set = { 'UserInterface Features HideAll': 'False' };
  for (const onlyWhenIdle of [true, false]) {
    const run = await boot({
      overrides: { ...withProfiles(evening({ set, onlyWhenIdle })), idle: { noUsbMode: false } }, now: EVENING,
      config: { 'UserInterface Features HideAll': 'True' }, extraCommands: answering({ [USB]: { active: true } })
    });
    await advance(run, 20 * MINUTE);
    assert.deepEqual(sets(run.mock), [], `onlyWhenIdle ${onlyWhenIdle}`);
    fromPeer(run.mock, USB, { active: false });
    await advance(run, 6 * MINUTE);
    assert.deepEqual(sets(run.mock), ['UserInterface Features HideAll']);
    cleanupAll();
  }
});

test('a later profile that was skipped holds nothing back: the one that waited writes its value', async () => {
  const night = { name: 'Night', at: '18:20', set: { 'Audio DefaultVolume': '10' }, maxDelayMinutes: 0 };
  const run = await boot({ overrides: withProfiles(evening(), night), now: EVENING, status: { [CALLS]: '1' } });
  await advance(run, 34 * MINUTE);
  run.mock.setStatus(CALLS, '0');
  await advance(run, 10 * MINUTE);
  assert.match(infoLines(run.mock).join('\n'), /Profile "Night" skipped/);
  assert.equal(run.mock.getConfig('Audio DefaultVolume'), '40');
});

test('a message of another macro that USB mode is off does not let a profile change a setting of USB mode', async () => {
  const run = await boot({
    overrides: withProfiles(evening({ set: { 'UserInterface Features HideAll': 'False' }, onlyWhenIdle: false })), now: EVENING,
    config: { 'UserInterface Features HideAll': 'True' }, extraCommands: answering({ [USB]: { active: true } })
  });
  await advance(run, MINUTE);
  forged(run.mock, USB, { active: false });
  await advance(run, 10 * MINUTE);
  assert.deepEqual(sets(run.mock), []);
});

test('two profiles at the same moment write one after the other: the later one wins', async () => {
  const night = { name: 'Night', at: '18:00', set: { 'Standby Delay': '20', 'Audio DefaultVolume': '50' }, onlyWhenIdle: false };
  const run = await boot({ overrides: withProfiles(evening({ onlyWhenIdle: false }), night), now: EVENING, config: { 'Audio DefaultVolume': '50' } });
  //the writes take a moment: the first profile is still writing while the second one reads the value
  const { Config } = run.mock;
  const slow = (node, ms) => ({ get: () => node.get(), set: (value) => new Promise((resolve) => setTimeout(resolve, ms)).then(() => node.set(value)) });
  run.mock.Config = new Proxy(Config, {
    get: (target, prop) => {
      if (prop === 'Audio') return { DefaultVolume: slow(target.Audio.DefaultVolume, 200) };
      return prop === 'Standby' ? { Delay: slow(target.Standby.Delay, 100) } : target[prop];
    }
  });
  await advance(run, 6 * MINUTE);
  assert.match(infoLines(run.mock).join('\n'), /Profile "Evening" applied/);
  assert.equal(run.mock.getConfig('Audio DefaultVolume'), '50');
});
