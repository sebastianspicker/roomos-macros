import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import '../../scripts/simulator/loader.js';
import { boot, advance, cleanupAll, delivered, warnings, logsOf, TARGETS, MINUTE, HOUR } from './helpers.js';
import { ROOM_SENSOR_STATUS, navigatorSensorStatus } from '../../scripts/simulator/xapiMock.js';

afterEach(cleanupAll);

const { versionsFields } = await import('../../macros/health-monitor/usage.js');

// --- versionsFields at the boundaries ------------------------------------------------------------------------------------------------

// Items of exactly 28 characters: 'M' + 21 digits + ' 1-0-0'
const item28 = (i) => ({ name: `M${String(i).padStart(21, '0')}`, version: '1-0-0', bytes: 1 });
const list28 = (n) => Array.from({ length: n }, (_v, i) => item28(i));
const joined = (fields) => Object.keys(fields).filter((key) => /^Versions( \d)?$/.test(key)).map((key) => fields[key]).join(', ');

test('versionsFields: a list that fits in full uses the whole limits and has no ellipsis', () => {
  //33 items of 28 and one of 10 characters: exactly 1000 characters joined with ', '
  const macros = [...list28(33), { name: 'Zzzz', version: '1-0-0', bytes: 1 }];
  const fields = versionsFields(macros);
  assert.equal(joined(fields).length, 1000);
  assert.ok(!joined(fields).includes('…'));
  assert.ok(joined(fields).endsWith('Zzzz 1-0-0'));
  for (const [name, value] of Object.entries(fields)) assert.ok(value.length <= 300, `${name}: ${value.length}`);
  //the first field is not shortened for an ellipsis that does not come: 10 items of 28 = 298 characters
  assert.equal(fields.Versions.length, 298);
});

test('versionsFields: one item more and the list is cut, with room for the ellipsis, in fields of at most 300', () => {
  const macros = [...list28(33), { name: 'Zzzz', version: '1-0-0', bytes: 1 }, { name: 'Zzzzz', version: '1-0-0', bytes: 1 }];
  const fields = versionsFields(macros);
  const all = joined(fields);
  assert.ok(all.endsWith(', …'));
  assert.ok(all.length <= 1000 && all.length >= 990, `${all.length}`);
  assert.ok(!all.includes('Zzzzz'));
  for (const [name, value] of Object.entries(fields)) assert.ok(value.length <= 300, `${name}: ${value.length}`);
});

test('versionsFields: a single field of exactly 300 characters is kept; 301 splits', () => {
  //9 items of 28 (9*28+8*2 = 268) and one of 30: 268 + 2 + 30 = 300
  const nine = list28(9);
  const exact = versionsFields([...nine, { name: 'N'.repeat(24), version: '1-0-0', bytes: 1 }]);
  assert.deepEqual(Object.keys(exact), ['Versions']);
  assert.equal(exact.Versions.length, 300);
  const over = versionsFields([...nine, { name: 'N'.repeat(25), version: '1-0-0', bytes: 1 }]);
  assert.deepEqual(Object.keys(over), ['Versions', 'Versions 2']);
  assert.ok(over.Versions.length <= 300);
});

test('versionsFields: macros without a version are left out, none at all gives no field', () => {
  assert.deepEqual(versionsFields([{ name: 'A', bytes: 1 }, { name: 'B_Storage', bytes: 5 }]), {});
  assert.deepEqual(versionsFields([]), {});
});

test('versionsFields: macros that could not be read add a note that the list may be incomplete', () => {
  const fields = versionsFields([{ name: 'A', version: '1-0-0', bytes: 1 }, { name: 'B', bytes: undefined }, { name: 'C', bytes: undefined }]);
  assert.equal(fields.Versions, 'A 1-0-0');
  assert.equal(fields['Versions note'], 'incomplete: 2 macro(s) could not be read');
  assert.equal(versionsFields([{ name: 'A', version: '1-0-0', bytes: 1 }])['Versions note'], undefined);
  //also without any version
  assert.deepEqual(Object.keys(versionsFields([{ name: 'B', bytes: undefined }])), ['Versions note']);
});

// --- the summary --------------------------------------------------------------------------------------------------------------------

const HEARTBEAT = { ...TARGETS, heartbeat: { at: '08:30' } };
const summaryOf = (run) => delivered(run.mock).find((entry) => entry.title === 'Health summary');
const banner = (name, version) => `/********************************************************\n${name} ${version}\n\nText\n`;

test('heartbeat: a storage issue that the reading of the summary opens is in its count', async () => {
  const run = await boot({ overrides: { ...HEARTBEAT, storage: { limitKb: 10 } } });
  assert.deepEqual(delivered(run.mock), [], 'nothing is wrong at the start');
  run.mock.macros.set('Big', 'x'.repeat(20 * 1024));
  await advance(run, 31 * MINUTE);
  const summary = summaryOf(run);
  assert.equal(summary.fields['Open issues'], 1);
  assert.match(summary.text, /^1 open issue\(s\): Macro storage use is high: \d+ %\./);
  assert.equal(summary.severity, 'warning');
  //and one that it ends is not counted
  run.mock.macros.set('Big', 'x');
  await advance(run, 24 * HOUR);
  const second = delivered(run.mock).filter((entry) => entry.title === 'Health summary')[1];
  assert.equal(second.fields['Open issues'], 0);
});

test('heartbeat: macros that cannot be listed do not stop the summary', async () => {
  const run = await boot({ overrides: HEARTBEAT, macros: { A: banner('A', '1-0-0') } });
  run.mock.failCommand('macros macro get', new Error('down'), { match: (args) => args?.Name === undefined });
  await advance(run, 31 * MINUTE);
  const summary = summaryOf(run);
  assert.ok(summary, 'the summary is sent');
  assert.equal(summary.fields.Versions, undefined);
  assert.equal(summary.fields.Storage, undefined);
});

test('heartbeat: unreadable macros are named in the note of the versions', async () => {
  const run = await boot({ overrides: HEARTBEAT, macros: { A: banner('A', '1-0-0'), Hidden: banner('Hidden', '1-0-0') } });
  run.mock.failCommand('macros macro get', new Error('cannot read'), { match: (args) => args?.Name === 'Hidden' && args.Content === 'True' });
  await advance(run, 31 * MINUTE);
  const { fields } = summaryOf(run);
  assert.equal(fields.Versions, 'A 1-0-0');
  assert.equal(fields['Versions note'], 'incomplete: 1 macro(s) could not be read');
});

// --- room figures: probing -----------------------------------------------------------------------------------------------------------

const PERIPHERALS = 'Peripherals ConnectedDevice';
const navigator = (extra = {}) => ({ ID: '1001', Type: 'Navigator', Name: 'Cisco Room Navigator', Status: 'Connected', ...extra });
const sensors = (id) => ({
  [`${PERIPHERALS} ${id} RoomAnalytics AmbientTemperature`]: '21.0',
  [`${PERIPHERALS} ${id} RoomAnalytics RelativeHumidity`]: '38',
  [`${PERIPHERALS} ${id} RoomAnalytics AirQuality Index`]: '7'
});
const FIGURES = ['Temperature', 'Humidity', 'Air quality'];

test('room figures: only a Navigator that is Connected is asked', async () => {
  for (const device of [
    { ID: '2001', Type: 'TouchPanel', Name: 'Cisco Touch 10', Status: 'Connected' },
    { ID: '2001', Type: 'Camera', Name: 'Camera', Status: 'Connected' },
    navigator({ Status: 'Disconnected' }),
    navigator({ ID: 'nav-1' })
  ]) {
    const run = await boot({ overrides: HEARTBEAT, status: { [PERIPHERALS]: [device], ...sensors(device.ID) } });
    await advance(run, 31 * MINUTE);
    for (const name of FIGURES) assert.equal(summaryOf(run).fields[name], undefined, `${JSON.stringify(device)} ${name}`);
    cleanupAll();
  }
  const run = await boot({ overrides: HEARTBEAT, status: { [PERIPHERALS]: [navigator({ Type: 'navigator' })], ...sensors('1001') } });
  await advance(run, 31 * MINUTE);
  assert.equal(summaryOf(run).fields.Temperature, '21.0 °C', 'the type is compared without regard to case');
});

test('room figures: a Navigator path that was missing is asked again at the next summary', async () => {
  const run = await boot({ overrides: HEARTBEAT, status: { [PERIPHERALS]: [navigator()] } });
  await advance(run, 31 * MINUTE);
  for (const name of FIGURES) assert.equal(summaryOf(run).fields[name], undefined, name);
  for (const [path, value] of Object.entries(sensors('1001'))) run.mock.setStatus(path, value);
  await advance(run, 24 * HOUR);
  const second = delivered(run.mock).filter((entry) => entry.title === 'Health summary')[1];
  assert.equal(second.fields.Temperature, '21.0 °C');
  assert.equal(second.fields.Humidity, '38 %');
  assert.deepEqual(warnings(run.mock), []);
  assert.deepEqual(logsOf(run.mock, 'error'), []);
});

test('room figures: the probing of one summary is capped at 20 seconds', async () => {
  const run = await boot({ overrides: HEARTBEAT, status: { ...navigatorSensorStatus('1001') } });
  for (const path of ['RoomAnalytics AmbientTemperature', 'RoomAnalytics RelativeHumidity', 'RoomAnalytics AirQuality Index']) {
    run.mock.hangStatus(path);
    run.mock.hangStatus(`${PERIPHERALS} 1001 ${path}`);
  }
  //the summary is due at 08:30:00, 30 minutes after the start (the harness ran 5 s already)
  await advance(run, 30 * MINUTE + 25000);
  const summary = summaryOf(run);
  assert.ok(summary, 'sent within 25 seconds of its time, without the cap it would take a minute');
  for (const name of FIGURES) assert.equal(summary.fields[name], undefined, name);
});

test('room figures: only a number or a decimal text is a figure', async () => {
  const cases = [
    [null, undefined], [[], undefined], [false, undefined], [true, undefined], ['0x10', undefined], ['', undefined], [' 5 ', undefined],
    ['1e1', undefined], ['abc', undefined], [{}, undefined], ['22.5', '22.5 °C'], ['-3.5', '-3.5 °C'], [22, '22.0 °C'], [19.25, '19.3 °C'], ['7', '7.0 °C']
  ];
  for (const [value, expected] of cases) {
    const run = await boot({ overrides: HEARTBEAT, status: { 'RoomAnalytics AmbientTemperature': value } });
    await advance(run, 31 * MINUTE);
    assert.equal(summaryOf(run).fields.Temperature, expected, JSON.stringify(value));
    cleanupAll();
  }
  const run = await boot({ overrides: HEARTBEAT, status: { ...ROOM_SENSOR_STATUS, 'RoomAnalytics RelativeHumidity': 45, 'RoomAnalytics AirQuality Index': '0x10' } });
  await advance(run, 31 * MINUTE);
  assert.equal(summaryOf(run).fields.Humidity, '45 %');
  assert.equal(summaryOf(run).fields['Air quality'], undefined);
});
