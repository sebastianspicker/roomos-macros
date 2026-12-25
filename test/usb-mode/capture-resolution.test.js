import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  boot, settle, cleanup, until, quiesce, click, usbState, bootEnabled, replaceIn, editAll, configSets, savedDefaults, assertNoUnexpectedLogs,
  bootProfile,
  ENABLE, DISABLE
} from './harness.js';

after(cleanup);

// config.captureOutputResolution: '' leaves the output untouched, otherwise the capture connector's resolution is saved,
// set during USB mode and restored
const T = { timeout: 30000 };
const resolution = (n) => `Video Output Connector ${n} Resolution`;
const withResolution = (value) => replaceIn("captureOutputResolution: ''", `captureOutputResolution: '${value}'`);
const outputs = (count) => Object.fromEntries(Array.from({ length: count }, (_, i) => [
  [`Video Output Connector ${i + 1} MonitorRole`, i === 0 ? 'First' : 'Second'],
  [`Video Output Connector ${i + 1} Location HorizontalOffset`, '0'],
  [resolution(i + 1), 'Auto']
]).flat());

async function enableAndDisable(mock) {
  const mark = mock.configLog.length;
  click(mock, ENABLE);
  await until(() => usbState(mock) === true, { message: 'USB mode on' });
  await quiesce(mock);
  const during = { 2: configSets(mock, resolution(2), mark), 3: configSets(mock, resolution(3), mark), live: { 2: mock.getConfig(resolution(2)), 3: mock.getConfig(resolution(3)) } };
  click(mock, DISABLE);
  await until(() => usbState(mock) === false, { message: 'USB mode off' });
  await quiesce(mock);
  return { during, after: { 2: configSets(mock, resolution(2), mark), 3: configSets(mock, resolution(3), mark) } };
}

test('captureOutputResolution empty: the resolution is never read into the defaults or changed', T, async () => {
  const mock = await bootEnabled({ config: { [resolution(2)]: '3840_2160_30' } });
  assert.equal(mock.getConfig(resolution(2)), '3840_2160_30');
  assert.deepEqual(configSets(mock, resolution(2)), []);
  assert.equal(savedDefaults(mock).outputResolution_capture, undefined);
  click(mock, DISABLE);
  await until(() => usbState(mock) === false, { message: 'USB mode off' });
  await quiesce(mock);
  assert.deepEqual(configSets(mock, resolution(2)), []);
  assert.equal(mock.getConfig(resolution(2)), '3840_2160_30');
  assertNoUnexpectedLogs(mock);
});

test('captureOutputResolution on a Room 55: saved with the defaults, set during USB mode on output 2, restored', T, async () => {
  const mock = await bootEnabled({ config: { [resolution(2)]: '3840_2160_30' }, edit: withResolution('1920_1080_60') });
  assert.equal(savedDefaults(mock).outputResolution_capture, '3840_2160_30', 'saved');
  assert.equal(mock.getConfig(resolution(2)), '1920_1080_60', 'set during USB mode');
  assert.deepEqual(configSets(mock, resolution(2)), ['1920_1080_60']);
  click(mock, DISABLE);
  await until(() => usbState(mock) === false, { message: 'USB mode off' });
  await quiesce(mock);
  assert.equal(mock.getConfig(resolution(2)), '3840_2160_30', 'restored');
  assert.deepEqual(configSets(mock, resolution(2)), ['1920_1080_60', '3840_2160_30']);
  assertNoUnexpectedLogs(mock);
});

test('captureOutputResolution: Auto is valid', T, async () => {
  const mock = await bootEnabled({ config: { [resolution(2)]: '1280_720_60' }, edit: withResolution('Auto') });
  assert.equal(mock.getConfig(resolution(2)), 'Auto');
  click(mock, DISABLE);
  await until(() => usbState(mock) === false, { message: 'USB mode off' });
  await quiesce(mock);
  assert.equal(mock.getConfig(resolution(2)), '1280_720_60');
});

test('captureOutputResolution: an invalid stored value is not restored', T, async () => {
  const mock = await bootEnabled({ config: { [resolution(2)]: '3840_2160_30' }, edit: withResolution('1920_1080_60') });
  assert.equal(savedDefaults(mock).outputResolution_capture, '3840_2160_30');
  // Defaults changed on the device (or by hand) to something that is no resolution
  const store = mock.getStore();
  store.USB_Mode_Version_2.usbMode_Defaults.defaults.saved_Defaults.outputResolution_capture = 'fast';
  mock.macros.set('USB_Mode_Storage', `var memory = ${JSON.stringify(store)}`);
  click(mock, DISABLE);
  await until(() => usbState(mock) === false, { message: 'USB mode off' });
  await quiesce(mock);
  assert.deepEqual(configSets(mock, resolution(2)), ['1920_1080_60'], 'nothing applied on the restore');
  assert.ok(mock.logs.some((l) => l.level === 'warn' && JSON.stringify(l.args).includes('is invalid')), 'warning logged');
});

test('captureOutputResolution on a Codec Pro: output 3, output 2 stays untouched', T, async () => {
  const mock = await bootProfile({
    platform: 'Codec Pro', edit: withResolution('1920_1080_60'),
    config: { 'Video Monitors': 'Single', ...outputs(3), [resolution(3)]: '3840_2160_30' }
  });
  const { during, after } = await enableAndDisable(mock);
  assert.deepEqual(during[3], ['1920_1080_60']);
  assert.deepEqual(during[2], []);
  assert.deepEqual(after[3], ['1920_1080_60', '3840_2160_30']);
  assert.deepEqual(after[2], []);
  assert.equal(mock.getConfig(resolution(3)), '3840_2160_30');
});

test('captureOutputResolution on an SX80 with sx80_Mx700_800_selfviewOutput Second: output 2', T, async () => {
  const mock = await bootProfile({
    platform: 'SX80', config: { 'Video Monitors': 'DualPresentationOnly', ...outputs(3), [resolution(2)]: '3840_2160_30' },
    edit: editAll(withResolution('1920_1080_60'), replaceIn("sx80_Mx700_800_selfviewOutput: 'Third'", "sx80_Mx700_800_selfviewOutput: 'Second'"))
  });
  const { during, after } = await enableAndDisable(mock);
  assert.deepEqual(during[2], ['1920_1080_60']);
  assert.deepEqual(during[3], []);
  assert.deepEqual(after[2], ['1920_1080_60', '3840_2160_30']);
  assert.equal(mock.getConfig(resolution(2)), '3840_2160_30');
});

test('captureOutputResolution on an SX80 with the default override (Third): output 3', T, async () => {
  const mock = await bootProfile({
    platform: 'SX80', config: { 'Video Monitors': 'DualPresentationOnly', ...outputs(3), [resolution(3)]: '3840_2160_30' }, edit: withResolution('1920_1080_60')
  });
  const { during, after } = await enableAndDisable(mock);
  assert.deepEqual(during[3], ['1920_1080_60']);
  assert.deepEqual(during[2], []);
  assert.deepEqual(after[3], ['1920_1080_60', '3840_2160_30']);
});

test('captureOutputResolution that is invalid is ignored with a warning', T, async () => {
  for (const value of ['4k', '1920x1080', '1920_1080', 'auto']) {
    const mock = await bootEnabled({ config: { [resolution(2)]: '3840_2160_30' }, edit: withResolution(value) });
    assert.ok(mock.logs.some((l) => l.level === 'warn' && String(l.args[0]?.Message).includes(`captureOutputResolution "${value}" is ignored`)), `warning for ${value}`);
    assert.deepEqual(configSets(mock, resolution(2)), [], `${value} never set`);
    assert.equal(savedDefaults(mock).outputResolution_capture, undefined, `${value} not saved`);
    assert.equal(mock.getConfig(resolution(2)), '3840_2160_30');
  }
});

test('captureOutputResolution taken out of the configuration during USB mode: the resolution is still restored', T, async () => {
  const first = await bootEnabled({ config: { [resolution(2)]: '3840_2160_30' }, edit: withResolution('1920_1080_60') });
  const config = Object.fromEntries([resolution(2), 'Video Monitors', 'Audio Output Line 1 Mode', 'Audio Output Line 1 OutputType', 'Audio Output HDMI 2 Mode', 'UserInterface Features HideAll'].map((path) => [path, first.getConfig(path)]));
  const mock = await boot({ config, macros: Object.fromEntries(first.macros), status: { 'Conference Presentation LocalInstance': [{ Source: '2' }] } });
  await settle(mock);
  click(mock, DISABLE);
  await until(() => usbState(mock) === false, { message: 'USB mode off' });
  await quiesce(mock);
  assert.equal(mock.getConfig(resolution(2)), '3840_2160_30');
});
