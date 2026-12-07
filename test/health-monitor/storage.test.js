import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { boot, restart, advance, cleanupAll, delivered, titles, warnings, infoLines, allLogs, logsOf, TARGETS, MINUTE, HOUR, NAME } from './helpers.js';
import { assertContract } from '../support/contract.js';
import { ROOM_SENSOR_STATUS, navigatorSensorStatus } from '../../scripts/simulator/xapiMock.js';

afterEach(cleanupAll);

const DAY = 24 * HOUR;
const MARKER = 'MARKER_SECRET_77c1';
// 1 KB of storage: any macro of 2 KB is far above 80 %
const SMALL = { ...TARGETS, storage: { limitKb: 1 } };
const BIG = 'x'.repeat(2048);
const banner = (name, version) => `/********************************************************\n${name} ${version}\n\nText\n`;
const storageTitles = (mock) => titles(mock).filter((title) => /^Macro storage use|^Makro-Speicher/.test(title));

// --- the storage issue -----------------------------------------------------------------------------------------------------------

test('storage: at or above warnPercent an alert names the percentage and the total, and never the content', async () => {
  const run = await boot({ overrides: SMALL, macros: { Big: `/* ${MARKER} */${BIG}` } });
  const [body] = delivered(run.mock).filter((entry) => entry.fields.Check === 'storage');
  assert.match(body.title, /^Macro storage use is high: \d+ %$/);
  assert.match(body.text, /^The macros use \d+\.\d KB of 1 KB \(\d+ %\)\. The alert starts at 80 %\.$/);
  assert.equal(body.severity, 'warning');
  assert.ok(Number(/(\d+) %/.exec(body.title)[1]) >= 200);
  assert.ok(!JSON.stringify(delivered(run.mock)).includes(MARKER) && !allLogs(run.mock).includes(MARKER), 'no content');
  assertContract(run.mock, { prefix: 'prjHM_', allowLogs: [] });
});

test('storage: below warnPercent there is no alert, and the check is logged', async () => {
  const run = await boot({ overrides: TARGETS, macros: { Small: 'x' } });
  await advance(run, 2 * DAY);
  assert.deepEqual(delivered(run.mock), []);
  assert.ok(infoLines(run.mock).some((line) => /^Macro storage: \d+\.\d KB of 2048 KB \(0 %\) used by \d+ macro\(s\)$/.test(line)));
});

test('storage: warnPercent decides', async () => {
  const run = await boot({ overrides: { ...TARGETS, storage: { limitKb: 100, warnPercent: 2 } }, macros: { Mid: 'x'.repeat(3000) } });
  assert.equal(storageTitles(run.mock).length, 1);
  cleanupAll();
  const quiet = await boot({ overrides: { ...TARGETS, storage: { limitKb: 100, warnPercent: 50 } }, macros: { Mid: 'x'.repeat(3000) } });
  assert.deepEqual(storageTitles(quiet.mock), []);
});

test('storage: cooldown, then resolved when the use falls below', async () => {
  const run = await boot({ overrides: { ...SMALL, cooldownMinutes: 10080 }, macros: { Big: BIG } });
  assert.equal(storageTitles(run.mock).length, 1, 'alerted once');
  //the same problem a day later is not alerted again, the issue is open
  await advance(run, DAY + 5 * MINUTE);
  assert.equal(storageTitles(run.mock).length, 1);
  run.mock.macros.set('Big', 'x');
  run.mock.macros.set('Health_Monitor_Storage', 'var memory = {}');
  await advance(run, DAY);
  assert.deepEqual(titles(run.mock).slice(-1), ['Macro storage use is back to normal']);
  const resolved = delivered(run.mock).at(-1);
  assert.equal(resolved.severity, 'info');
  assert.equal(resolved.text, 'The macros use less than 80 % of the storage again.');
  //too large again: the cooldown of the key (7 days since the alert) holds the alert back
  run.mock.macros.set('Big', BIG);
  await advance(run, 3 * DAY);
  assert.equal(storageTitles(run.mock).length, 2, 'only alert and resolved');
  await advance(run, 4 * DAY);
  assert.equal(storageTitles(run.mock).length, 3, 'alerted again once the cooldown is over');
  assert.match(storageTitles(run.mock)[2], /^Macro storage use is high: \d+ %$/);
});

test('storage: sizes that could not be read make the total "at least"', async () => {
  const run = await boot({ overrides: { ...SMALL, startupGraceSeconds: 30 }, macros: { Big: BIG, Hidden: 'y' } });
  run.mock.failCommand('macros macro get', new Error('cannot read'), { match: (args) => args?.Name === 'Hidden' && args.Content === 'True' });
  await advance(run, 60000);
  const [body] = delivered(run.mock).filter((entry) => entry.fields.Check === 'storage');
  assert.match(body.title, /^Macro storage use is high: at least \d+ %$/);
  assert.match(body.text, /^The macros use at least \d+\.\d KB of 1 KB/);
  assert.ok(warnings(run.mock).some((line) => line.includes('Reading the size of "Hidden" failed')));
});

test('storage: below the limit with unknown sizes an open issue stays, it ends when everything is known', async () => {
  const run = await boot({ overrides: { ...SMALL, startupGraceSeconds: 30 }, macros: { Big: BIG, Hidden: 'y' } });
  await advance(run, 60000);
  assert.equal(storageTitles(run.mock).length, 1);
  run.mock.macros.set('Big', 'x');
  run.mock.macros.set('Health_Monitor_Storage', 'var memory = {}');
  run.mock.failCommand('macros macro get', new Error('cannot read'), { match: (args) => args?.Name === 'Hidden' && args.Content === 'True' });
  await advance(run, DAY);
  assert.equal(storageTitles(run.mock).length, 1, 'the use may be higher: not resolved');
  run.mock.clearFailures();
  await advance(run, DAY);
  assert.deepEqual(storageTitles(run.mock).slice(1), ['Macro storage use is back to normal']);
});

test('storage: the macros cannot be read, nothing is alerted and the issue stays', async () => {
  const run = await boot({ overrides: { ...SMALL, startupGraceSeconds: 30 }, macros: { Big: BIG } });
  await advance(run, 60000);
  assert.equal(storageTitles(run.mock).length, 1);
  run.mock.failCommand('macros macro get', new Error('down'));
  await advance(run, DAY);
  assert.equal(storageTitles(run.mock).length, 1);
  assert.ok(warnings(run.mock).some((line) => line.includes('The macros could not be read, the storage use is not checked')));
});

test('storage: the first check waits for the startup grace, then once a day', async () => {
  const run = await boot({ overrides: { ...SMALL, startupGraceSeconds: 600 }, macros: { Big: BIG } });
  const reads = () => run.mock.commandsOf('macros macro get').filter((c) => c.args?.Name === 'Big').length;
  assert.equal(reads(), 0);
  await advance(run, 600000);
  assert.equal(reads(), 1);
  assert.equal(storageTitles(run.mock).length, 1);
  await advance(run, DAY);
  assert.equal(reads(), 2);
  await advance(run, DAY);
  assert.equal(reads(), 3);
});

test('storage: with heartbeat.at the summary does the daily check, not a second timer', async () => {
  const run = await boot({ overrides: { ...SMALL, heartbeat: { at: '08:30' } }, macros: { Big: BIG } });
  const reads = () => run.mock.commandsOf('macros macro get').filter((c) => c.args?.Name === 'Big').length;
  assert.equal(reads(), 1, 'the first check');
  await advance(run, 31 * MINUTE);
  assert.equal(reads(), 2, 'the summary reads once');
  await advance(run, 12 * HOUR);
  assert.equal(reads(), 2);
  await advance(run, 12 * HOUR);
  assert.equal(reads(), 3, 'the next day');
});

test('storage: enabled false checks nothing and the open issue is forgotten without an alert', async () => {
  const first = await boot({ overrides: SMALL, macros: { Big: BIG } });
  assert.equal(storageTitles(first.mock).length, 1);
  const second = await restart(first, { overrides: { ...SMALL, storage: { enabled: false, limitKb: 1 } } });
  await advance(second, 2 * DAY);
  assert.equal(storageTitles(second.mock).length, 0, 'no new alert and no resolved');
  assert.deepEqual(second.mock.getStore('Health_Monitor_Storage')[NAME].state.issues, {});
  assert.ok(!logsOf(second.mock, 'info').some((entry) => JSON.stringify(entry.args).includes('Macro storage:')));
});

test('storage: German texts', async () => {
  const run = await boot({ overrides: SMALL, macros: { Big: BIG }, config: { 'UserInterface Language': 'German' } });
  assert.match(storageTitles(run.mock)[0], /^Makro-Speicher stark belegt: \d+ %$/);
  assert.match(delivered(run.mock).find((entry) => entry.fields.Check === 'storage').text, /^Die Makros belegen \d+,\d KB von 1 KB \(\d+ %\)\. Die Meldung beginnt bei 80 %\.$/);
});

test('storage: invalid values fall back to the default with one warning each', async () => {
  const run = await boot({ overrides: { ...TARGETS, storage: { enabled: 'yes', limitKb: 0, warnPercent: 101 }, heartbeat: { at: '', versions: 'yes' }, roomFigures: { enabled: 1 } } });
  for (const key of ['storage.enabled', 'storage.limitKb', 'storage.warnPercent', 'heartbeat.versions', 'roomFigures.enabled']) {
    assert.equal(warnings(run.mock).filter((line) => line.includes(`${key} must be`)).length, 1, key);
  }
});

// --- the summary: versions and storage -----------------------------------------------------------------------------------------------

const HEARTBEAT = { ...TARGETS, heartbeat: { at: '08:30' } };
const summaryOf = (run) => delivered(run.mock).find((entry) => entry.title === 'Health summary');

test('heartbeat: the versions are sorted by name, only macros with a version', async () => {
  const run = await boot({
    overrides: HEARTBEAT,
    macros: {
      Zeta: banner('Zeta', '1-2-3'), alpha: banner('alpha', '10-0-1'), Health_Monitor: banner('Health_Monitor', '1-1-0'),
      No_Banner: '/* nothing */', Other_Storage: 'var memory = {}', Wrong: banner('Wrong', '1-0'), Secret: `/****\nSecret 1-0-0 ${MARKER}\n`
    }
  });
  await advance(run, 31 * MINUTE);
  const { fields } = summaryOf(run);
  assert.equal(fields.Versions, 'alpha 10-0-1, Health_Monitor 1-1-0, Zeta 1-2-3');
  assert.match(fields.Storage, /^0 % \(\d+\.\d KB of 2048 KB\)$/);
  assert.equal(fields['Open issues'], 0);
  assert.ok(!JSON.stringify(delivered(run.mock)).includes(MARKER) && !allLogs(run.mock).includes(MARKER));
});

test('heartbeat: the list of versions is capped at 1000 characters, in fields of at most 300, and ends with an ellipsis', async () => {
  const macros = {};
  for (let i = 0; i < 150; i++) macros[`Macro_${String(i).padStart(3, '0')}`] = banner(`Macro_${String(i).padStart(3, '0')}`, '1-0-0');
  const run = await boot({ overrides: HEARTBEAT, macros });
  await advance(run, 31 * MINUTE);
  const { fields } = summaryOf(run);
  const names = Object.keys(fields).filter((name) => name.startsWith('Versions'));
  assert.deepEqual(names, ['Versions', 'Versions 2', 'Versions 3', 'Versions 4']);
  for (const name of names) assert.ok(fields[name].length <= 300, `${name}: ${fields[name].length} characters`);
  const all = names.map((name) => fields[name]).join(', ');
  assert.ok(all.length <= 1000 && all.length > 950, `${all.length} characters`);
  assert.ok(all.endsWith(', …'));
  assert.ok(all.startsWith('Macro_000 1-0-0, Macro_001 1-0-0, '));
  assert.ok(!all.includes('Macro_149'));
  //a list that fits has one field and no ellipsis
  cleanupAll();
  const few = await boot({ overrides: HEARTBEAT, macros: { A: banner('A', '1-0-0'), B: banner('B', '1-0-0') } });
  await advance(few, 31 * MINUTE);
  assert.deepEqual(Object.keys(summaryOf(few).fields).filter((name) => name.startsWith('Versions')), ['Versions']);
  assert.ok(!summaryOf(few).fields.Versions.includes('…'));
});

test('heartbeat: versions false leaves them out, storage false leaves out the figure, both false read nothing', async () => {
  const macros = { Fake: banner('Fake', '1-0-0') };
  const noVersions = await boot({ overrides: { ...HEARTBEAT, heartbeat: { at: '08:30', versions: false } }, macros });
  await advance(noVersions, 31 * MINUTE);
  assert.equal(summaryOf(noVersions).fields.Versions, undefined);
  assert.ok(summaryOf(noVersions).fields.Storage);
  cleanupAll();
  const noStorage = await boot({ overrides: { ...HEARTBEAT, storage: { enabled: false } }, macros });
  await advance(noStorage, 31 * MINUTE);
  assert.equal(summaryOf(noStorage).fields.Versions, 'Fake 1-0-0');
  assert.equal(summaryOf(noStorage).fields.Storage, undefined);
  cleanupAll();
  const neither = await boot({ overrides: { ...HEARTBEAT, storage: { enabled: false }, heartbeat: { at: '08:30', versions: false } }, macros });
  await advance(neither, 31 * MINUTE);
  assert.deepEqual(Object.keys(summaryOf(neither).fields).sort(), ['Check', 'Open issues']);
  assert.equal(neither.mock.commandsOf('macros macro get').filter((c) => c.args?.Name === 'Fake').length, 0, 'no macro was read');
});

test('heartbeat: the storage figure says "at least" with unknown sizes', async () => {
  const run = await boot({ overrides: HEARTBEAT, macros: { Hidden: 'y' } });
  run.mock.failCommand('macros macro get', new Error('cannot read'), { match: (args) => args?.Name === 'Hidden' && args.Content === 'True' });
  await advance(run, 31 * MINUTE);
  assert.match(summaryOf(run).fields.Storage, /^at least 0 % /);
});

// --- the summary: room figures -----------------------------------------------------------------------------------------------------

const FIGURE_FIELDS = ['Temperature', 'Humidity', 'Air quality'];

test('room figures: the default profile (a Room 55 without sensors) shows nothing and logs nothing above debug', async () => {
  const run = await boot({ overrides: HEARTBEAT });
  await advance(run, 31 * MINUTE);
  const { fields } = summaryOf(run);
  for (const name of FIGURE_FIELDS) assert.equal(fields[name], undefined, name);
  const loud = run.mock.logs.filter((entry) => entry.level !== 'debug' && /RoomAnalytics|Peripherals ConnectedDevice \d/.test(JSON.stringify(entry.args)));
  assert.deepEqual(loud, []);
  assert.deepEqual(warnings(run.mock), []);
  assert.deepEqual(logsOf(run.mock, 'error'), []);
});

test('room figures: a device with the sensors shows temperature, humidity and air quality', async () => {
  const run = await boot({ overrides: HEARTBEAT, status: ROOM_SENSOR_STATUS });
  await advance(run, 31 * MINUTE);
  const { fields } = summaryOf(run);
  assert.equal(fields.Temperature, '22.5 °C');
  assert.equal(fields.Humidity, '45 %');
  assert.equal(fields['Air quality'], '12');
  assert.deepEqual(warnings(run.mock), []);
  assertContract(run.mock, { prefix: 'prjHM_', allowLogs: [] });
});

test('room figures: a Room Navigator reports them when the device does not', async () => {
  const run = await boot({ overrides: HEARTBEAT, status: navigatorSensorStatus('1001') });
  await advance(run, 31 * MINUTE);
  const { fields } = summaryOf(run);
  assert.equal(fields.Temperature, '21.0 °C');
  assert.equal(fields.Humidity, '38 %');
  assert.equal(fields['Air quality'], '7');
  cleanupAll();
  //the device wins over the Navigator, a figure the device lacks comes from the Navigator
  const mixed = await boot({ overrides: HEARTBEAT, status: { ...navigatorSensorStatus('1001'), 'RoomAnalytics AmbientTemperature': '19.5' } });
  await advance(mixed, 31 * MINUTE);
  assert.equal(summaryOf(mixed).fields.Temperature, '19.5 °C');
  assert.equal(summaryOf(mixed).fields.Humidity, '38 %');
});

test('room figures: values that are no numbers or out of range are left out', async () => {
  const run = await boot({
    overrides: HEARTBEAT,
    status: { 'RoomAnalytics AmbientTemperature': 'n/a', 'RoomAnalytics RelativeHumidity': '140', 'RoomAnalytics AirQuality Index': '' }
  });
  await advance(run, 31 * MINUTE);
  for (const name of FIGURE_FIELDS) assert.equal(summaryOf(run).fields[name], undefined, name);
});

test('room figures: a path that cannot be read is logged at debug level only', async () => {
  const run = await boot({ overrides: HEARTBEAT, status: ROOM_SENSOR_STATUS });
  run.mock.failStatus('RoomAnalytics AmbientTemperature');
  await advance(run, 31 * MINUTE);
  const { fields } = summaryOf(run);
  assert.equal(fields.Temperature, undefined);
  assert.equal(fields.Humidity, '45 %');
  assert.deepEqual(warnings(run.mock), []);
});

test('room figures: enabled false shows none, even on a device with the sensors', async () => {
  const run = await boot({ overrides: { ...HEARTBEAT, roomFigures: { enabled: false } }, status: ROOM_SENSOR_STATUS });
  await advance(run, 31 * MINUTE);
  for (const name of FIGURE_FIELDS) assert.equal(summaryOf(run).fields[name], undefined, name);
});

test('room figures: only the summary has them, an alert has not', async () => {
  const run = await boot({ overrides: SMALL, status: ROOM_SENSOR_STATUS, macros: { Big: BIG } });
  const [body] = delivered(run.mock).filter((entry) => entry.fields.Check === 'storage');
  for (const name of FIGURE_FIELDS) assert.equal(body.fields[name], undefined, name);
  assert.equal(body.fields.Versions, undefined);
});
