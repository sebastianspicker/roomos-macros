import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { boot, restart, cleanupAll, advance, press, pressWithPin, enterPin, allLogs, PREFIX, W } from './helpers.js';
import { PROFILES, bootReady, restartReady } from '../support/macro-harness.js';
import { configVariant } from '../support/variant.js';
import { assertContract, assertNoPanelResave } from '../support/contract.js';

afterEach(cleanupAll);

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

for (const profile of Object.keys(PROFILES)) {
  for (const settings of [true, false]) {
    test(`${profile}${settings ? '' : ' (settings not documented)'}: a valid PIN keeps the contract and a restart saves nothing again`, async () => {
      const first = await boot({ profile, settings });
      assertContract(first.mock, { prefix: PREFIX });
      assert.ok(first.mock.panelXml.size > 0);
      const second = await restart(first);
      assertContract(second.mock, { prefix: PREFIX });
      assertNoPanelResave(first.mock, second.mock);
    });
  }
}

// The way test/collection/contract.test.js boots a macro (no documentation of the settings, no test helpers), with a PIN set through configVariant
for (const profile of Object.keys(PROFILES)) {
  test(`${profile}: the collection contract holds with a PIN, and the second boot saves nothing again`, async () => {
    const file = configVariant('Settings_Pro', { pin: '4711' });
    const first = await bootReady({ name: 'Settings_Pro', file, profile });
    assertContract(first.mock, { prefix: PREFIX });
    assert.ok(first.mock.panelXml.size > 0, 'the macro saved no panel');
    const second = await restartReady(first, { file });
    assertContract(second.mock, { prefix: PREFIX });
    assertNoPanelResave(first.mock, second.mock);
  });
}

test('the PIN is never logged: not the right one, not the wrong ones, not after a lockout or a restart', async () => {
  const run = await boot({ overrides: { pin: '90817' } });
  await press(run, W.halfwake, 'changed', 'on');
  for (const wrong of ['11111', '22222', '33333', '44444', '55555']) await enterPin(run, wrong);
  await advance(run, 61000);
  await press(run, W.halfwake, 'changed', 'on');
  await enterPin(run, '90817');
  await advance(run, 100);
  const again = await restart(run);
  await pressWithPin(again, W.hideAll, 'changed', 'on', '90817');
  for (const mock of [run.mock, again.mock]) {
    const text = allLogs(mock);
    for (const secret of ['90817', '11111', '22222', '33333', '44444', '55555']) assert.ok(!text.includes(secret), `the log contains ${secret}`);
    assert.ok(!JSON.stringify(mock.ui).includes('90817'), 'no prompt shows the PIN');
    assert.ok(!(mock.panelXml.get('prjSP_panel') ?? '').includes('90817'));
  }
  assert.ok(!run.mock.macros.get('Settings_Pro_Storage').includes('90817'), 'the PIN is not stored');
});

test('dist carries the credit', () => {
  const code = fs.readFileSync(path.join(ROOT, 'dist', 'Settings_Pro.js'), 'utf8');
  assert.ok(code.includes("Based on the 'Settings Pro' sample"));
  assert.ok(code.includes('Copyright (c) 2018 Cisco Systems'));
  assert.ok(code.includes('Rewrite: Sebastian J. Spicker'));
});
