import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs, { readFileSync } from 'node:fs';
import { boot, cleanupAll, advance, warnings, errors, infoLines, standbyCommands, MINUTE, HOUR } from './helpers.js';
import { assertContract } from '../support/contract.js';
import { literal, integer, schemaFromDocs } from '../../scripts/simulator/devices/common.js';

afterEach(cleanupAll);

// The recipes of the README are the configurations under test: every ```js and ```json block of the section "Recipes"
const readme = fs.readFileSync(new URL('../../macros/scheduler/README.md', import.meta.url), 'utf8');
const section = readme.slice(readme.indexOf('## Recipes'), readme.indexOf('## Storage'));
const blocks = (language) => [...section.matchAll(new RegExp('```' + language + '\\n([\\s\\S]*?)```', 'g'))].map((match) => match[1]);
// eslint-disable-next-line no-new-func -- evaluates the config literal of a README recipe, a repository file, not external input
const configs = blocks('js').map((code) => new Function(`${code.replace('export const config', 'const config')}; return config;`)());
const roomFiles = blocks('json').map((code) => JSON.parse(code));
const rooms = roomFiles.filter((file) => file.Scheduler).map((file) => file.Scheduler);
const GUARD = roomFiles.find((file) => file.Call_Guard)?.Call_Guard;
const [EXAM, LECTURE_FREE] = configs;
const [SWITCH_ON, SWITCH_OFF] = rooms;

// The paths of the recipes are not in the mock device: they are added with the value spaces the README states (to verify on a device)
const docs = {
  'Configuration Audio SoundsAndAlerts RingVolume': integer(0, 100),
  'Configuration Audio KeyTones Mode': literal('On', 'Off'),
  'Configuration Conference AutoAnswer Mode': literal('On', 'Off')
};
const device = (config) => ({ docs, extraConfigSchema: schemaFromDocs(docs), config });
const NORMAL = { 'Audio SoundsAndAlerts RingVolume': '50', 'Audio KeyTones Mode': 'On', 'Conference AutoAnswer Mode': 'On', 'Audio DefaultVolume': '50' };
const contract = (run) => assertContract(run.mock, { prefix: 'prjSCH_' });

// 2026-10-21 is a Wednesday
const day = (time, date = '2026-10-21') => `${date}T${time}`;

test('the README holds two configurations and two room files', () => {
  assert.equal(configs.length, 2);
  assert.equal(rooms.length, 2);
});

test('the Call_Guard room file of the README sets keys that exist and passes the validator of Call_Guard', async () => {
  assert.ok(GUARD, 'the README has the example');
  const { bootReady } = await import('../support/macro-harness.js');
  const { configVariant } = await import('../support/variant.js');
  const run = await bootReady({ name: 'Call_Guard', file: configVariant('Call_Guard', GUARD) });
  assert.deepEqual(warnings(run.mock), []);
  assert.deepEqual(errors(run.mock), []);
  const source = readFileSync(new URL('../../macros/call-guard/config.js', import.meta.url), 'utf8');
  for (const key of Object.keys(GUARD)) {
    assert.match(source, new RegExp(`^  ${key}:`, 'm'), `${key} is an option of Call_Guard`);
  }
});

test('every recipe configuration passes the validator: no warning, no error, every profile and standby entry is kept', async () => {
  for (const [config, profiles, standby] of [[EXAM, 2, 0], [LECTURE_FREE, 1, 1]]) {
    const run = await boot({ overrides: config, ...device(NORMAL) });
    assert.deepEqual(warnings(run.mock), []);
    assert.deepEqual(errors(run.mock), []);
    assert.equal(config.profiles.length, profiles);
    assert.equal(config.standby.length, standby);
    contract(run);
    cleanupAll();
  }
});

test('the room files of the semester switch pass the validator as well', async () => {
  for (const room of [SWITCH_ON, SWITCH_OFF]) {
    const run = await boot({ overrides: room, ...device(NORMAL) });
    assert.deepEqual(warnings(run.mock), []);
    assert.deepEqual(errors(run.mock), []);
    contract(run);
    cleanupAll();
  }
});

test('exam mode: quiet from 08:00 on weekdays, the normal values come back at 12:00, nothing happens on a Saturday', async () => {
  const run = await boot({ overrides: EXAM, now: day('07:55'), ...device(NORMAL) });
  await advance(run, 4 * MINUTE);
  assert.deepEqual(run.mock.configLog, []);
  await advance(run, 2 * MINUTE);
  assert.equal(run.mock.getConfig('Audio SoundsAndAlerts RingVolume'), '0');
  assert.equal(run.mock.getConfig('Audio KeyTones Mode'), 'Off');
  assert.equal(run.mock.getConfig('Conference AutoAnswer Mode'), 'Off');
  assert.match(infoLines(run.mock).join('\n'), /Profile "Exam mode on" applied: 3 value\(s\) changed/);
  await advance(run, 4 * HOUR);
  assert.equal(run.mock.getConfig('Audio SoundsAndAlerts RingVolume'), '50');
  assert.equal(run.mock.getConfig('Audio KeyTones Mode'), 'On');
  assert.equal(run.mock.getConfig('Conference AutoAnswer Mode'), 'On');
  assert.match(infoLines(run.mock).join('\n'), /Profile "Exam mode off" applied: 3 value\(s\) changed/);
  assert.deepEqual(warnings(run.mock), []);
  contract(run);
});

test('exam mode is applied in a call too (onlyWhenIdle is false), and weekends are left alone', async () => {
  const run = await boot({ overrides: EXAM, now: day('07:55'), status: { 'SystemUnit State NumberOfActiveCalls': '1' }, ...device(NORMAL) });
  await advance(run, 6 * MINUTE);
  assert.equal(run.mock.getConfig('Audio SoundsAndAlerts RingVolume'), '0');
  cleanupAll();
  // 2026-10-24 is a Saturday
  const weekend = await boot({ overrides: EXAM, now: day('07:55', '2026-10-24'), ...device(NORMAL) });
  await advance(weekend, 6 * MINUTE);
  assert.deepEqual(weekend.mock.configLog, []);
});

test('lecture-free time: standby at 17:00 on weekdays and the lower default volume at 07:00', async () => {
  const run = await boot({ overrides: LECTURE_FREE, now: day('06:55'), ...device(NORMAL) });
  await advance(run, 6 * MINUTE);
  assert.deepEqual(run.mock.configLog, [{ path: 'Audio DefaultVolume', value: '30' }]);
  assert.equal(standbyCommands(run.mock).length, 0);
  await advance(run, 10 * HOUR);
  assert.equal(standbyCommands(run.mock).length, 1);
  assert.equal(run.mock.getConfig('Audio DefaultVolume'), '30');
  assert.deepEqual(warnings(run.mock), []);
  contract(run);
});

test('the room files switch the lecture-free time on and off: the second one puts the volume back', async () => {
  const on = await boot({ overrides: SWITCH_ON, now: day('06:55'), ...device(NORMAL) });
  await advance(on, 6 * MINUTE);
  assert.equal(on.mock.getConfig('Audio DefaultVolume'), '30');
  cleanupAll();
  const off = await boot({ overrides: SWITCH_OFF, now: day('06:55'), ...device({ ...NORMAL, 'Audio DefaultVolume': '30' }) });
  await advance(off, 6 * MINUTE);
  assert.equal(off.mock.getConfig('Audio DefaultVolume'), '50');
  assert.equal(SWITCH_ON.standby[0].at, '17:00');
  assert.equal(SWITCH_OFF.standby[0].at, '19:00');
});

test('a recipe path that the device does not have: both profiles that use it are skipped with a warning that names the path, nothing is written', async () => {
  const without = { ...NORMAL };
  delete without['Audio KeyTones Mode'];
  const fewer = { ...docs };
  delete fewer['Configuration Audio KeyTones Mode'];
  const run = await boot({ overrides: EXAM, now: day('07:55'), ...device(without), docs: fewer });
  await advance(run, 6 * MINUTE);
  assert.equal(warnings(run.mock).length, 2);
  assert.match(warnings(run.mock)[0], /profile "Exam mode on" is ignored: Configuration Audio KeyTones Mode does not exist/);
  assert.match(warnings(run.mock)[1], /profile "Exam mode off" is ignored: Configuration Audio KeyTones Mode does not exist/);
  assert.deepEqual(run.mock.configLog, []);
});
