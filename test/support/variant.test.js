import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { variantCode, configVariant } from '../support/variant.js';
import { bootMacro, cleanupAll } from '../support/macro-harness.js';

afterEach(cleanupAll);

test('variant: overrides are merged right after the configuration block, before the keep-alive call', () => {
  const code = variantCode('Soft_Mute', { muteOnWake: true, privacy: { enabled: true } });
  const merge = code.indexOf('(config, {"muteOnWake":true,"privacy":{"enabled":true}});');
  assert.ok(merge > code.indexOf('Configuration End]'));
  assert.ok(merge < code.indexOf('Object.assign(config, {})'));
});

test('variant: no overrides uses the built file', () => {
  assert.equal(configVariant('Soft_Mute', {}), undefined);
  // every bundle of the collection has a configuration block now, so the check runs on a file without one
  const markerless = fileURLToPath(new URL('../../scripts/simulator/xapiEntry.js', import.meta.url));
  assert.throws(() => variantCode('x', { a: 1 }, markerless), /no '\[\.\.\. Configuration End\]' marker/);
});

test('variant: a nested override keeps the other keys of the object (Soft_Mute privacy button appears)', async () => {
  const file = configVariant('Soft_Mute', { privacy: { enabled: true } });
  const { mock, clock } = await bootMacro({ name: 'Soft_Mute', file });
  await mock.loaded;
  await clock.advance(5000);
  assert.ok(mock.panelXml.has('prjMUTE_privacy'));
});
