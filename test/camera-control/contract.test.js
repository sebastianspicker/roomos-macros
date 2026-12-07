import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { boot, restart, advance, cleanupAll, press, tap, ramps, sources, trackingCommands, xmlOf, W, PREFIX, PANEL, STORAGE_NAME, logs } from './helpers.js';
import { PROFILES } from '../support/macro-harness.js';
import { assertContract, assertNoPanelResave } from '../support/contract.js';

afterEach(cleanupAll);

const LABELS = { presetLabels: { 1: { en: 'One', de: 'Eins' } } };
const COMPOSITE = { composite: { enabled: true, layout: 'Equal' }, location: 'CallControls' };

test('the storage macro is created once, the panel hash is kept in it', async () => {
  const first = await boot();
  assert.ok(first.mock.macros.has(STORAGE_NAME));
  assert.ok(first.mock.getStore(STORAGE_NAME).Camera_Control[`panelHash.${PANEL}`]);
});

test('a restart does not save the panel again', async () => {
  const first = await boot({ profile: 'codecProDualPtz' });
  const second = await restart(first);
  assertNoPanelResave(first.mock, second.mock);
  assert.equal(second.mock.commandsOf('userinterface extensions panel save').length, 0);
  assertContract(second.mock, { prefix: PREFIX });
});

test('a change of the configuration saves the panel on the next start', async () => {
  const first = await boot();
  const second = await restart(first, { file: (await boot({ overrides: { icon: 'Home' } })).file });
  assert.equal(second.mock.commandsOf('userinterface extensions panel save').length, 1);
  assert.match(xmlOf(second.mock), /<Icon>Home<\/Icon>/);
});

test('wrong values in the configuration fall back to the defaults with warnings', async () => {
  const run = await boot({
    overrides: {
      location: 'Nowhere', icon: 'bad icon', maxPresets: 0, rampSafetyStopSeconds: 0, resumeTrackingSeconds: -1,
      presetLabels: 5, composite: 'yes'
    }
  });
  assert.match(xmlOf(run.mock), /<Location>HomeScreenAndCallControls<\/Location>/);
  assert.match(xmlOf(run.mock), /<Icon>Camera<\/Icon>/);
  const warnings = logs(run.mock, 'warn').map((l) => l.args.map((a) => a?.Message ?? String(a)).join(' '));
  const expected = [
    'location "Nowhere"', 'icon "bad icon"', 'presetLabels must be an object', 'maxPresets must be', 'rampSafetyStopSeconds must be',
    'resumeTrackingSeconds must be', 'composite must be an object'
  ];
  for (const text of expected) assert.ok(warnings.some((w) => w.includes(text)), `a warning about: ${text}`);
  assert.equal(warnings.filter((w) => !expected.some((text) => w.includes(text))).length, 0, 'no other warning');
  assertContract(run.mock, { prefix: PREFIX, allowLogs: ['is not valid', 'must be'] });
});

test('composite.layout, pauseTracking and speed: wrong values fall back to the defaults with a warning each', async () => {
  const run = await boot({
    profile: 'codecProDualPtz',
    status: { 'Cameras SpeakerTrack Status': 'Active' },
    overrides: { composite: { enabled: true, layout: 'Equal; drop' }, pauseTracking: 'no', speed: 16 }
  });
  const warnings = logs(run.mock, 'warn').map((l) => l.args.map((a) => a?.Message ?? String(a)).join(' '));
  assert.equal(warnings.length, 3);
  for (const text of ['composite.layout must be a text', 'pauseTracking must be true or false', 'speed must be a whole number from 1 to 15']) {
    assert.ok(warnings.some((w) => w.includes(text)), `a warning about: ${text}`);
  }
  await tap(run, W.camera, 'composite');
  assert.deepEqual(sources(run.mock), [{ ConnectorId: [1, 2], Layout: 'Equal' }]);
  await press(run, W.dpad, 'left');
  assert.equal(ramps(run.mock)[0].PanSpeed, 7);
  assert.deepEqual(trackingCommands(run.mock), ['deactivate'], 'pauseTracking is on');
  assertContract(run.mock, { prefix: PREFIX, allowLogs: ['composite.layout must be', 'pauseTracking must be', 'speed must be'] });
});

test('valid values of composite.layout, pauseTracking and speed raise no warning', async () => {
  const run = await boot({ overrides: { composite: { enabled: true, layout: 'PIP' }, pauseTracking: false, speed: 15 } });
  assert.equal(logs(run.mock, 'warn').length, 0);
  assertContract(run.mock, { prefix: PREFIX });
});

for (const profile of Object.keys(PROFILES)) {
  test(`contract on ${profile}: default configuration, composite and labels variants, restart`, async () => {
    const plain = await boot({ profile });
    assertContract(plain.mock, { prefix: PREFIX });
    const composite = await boot({ profile, overrides: COMPOSITE });
    await advance(composite, 5000);
    assertContract(composite.mock, { prefix: PREFIX });
    const labels = await boot({ profile, overrides: LABELS, config: { 'UserInterface Language': 'German' } });
    assertContract(labels.mock, { prefix: PREFIX });
    const again = await restart(composite);
    assertNoPanelResave(composite.mock, again.mock);
    assertContract(again.mock, { prefix: PREFIX });
  });
}

test('the composite variant on the dual PTZ codec presses and moves without contract violations', async () => {
  const run = await boot({ profile: 'codecProDualPtz', overrides: COMPOSITE, status: { 'Cameras SpeakerTrack Status': 'Active' } });
  run.mock.emit('UserInterface Extensions Widget Action', { WidgetId: W.camera, Type: 'released', Value: 'composite' });
  await advance(run);
  await press(run, W.dpad, 'left');
  await advance(run, 130000);
  assertContract(run.mock, { prefix: PREFIX });
});
