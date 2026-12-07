// Contract test of the whole collection: every macro with `contract: true` in scripts/collection.js is booted from dist/ on
// every device profile. A new macro only needs its entry in scripts/collection.js.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MACROS, BUNDLE_BUDGET_KB, COLLECTION_BUDGET_KB } from '../../scripts/collection.js';
import { findBlock } from '../../scripts/configBlock.js';
import { bootReady, restartReady, cleanupAll, PROFILES } from '../support/macro-harness.js';
import { assertContract, assertNoPanelResave, forbiddenApis } from '../support/contract.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

afterEach(cleanupAll);

//Every file in dist/ (the build check guarantees there is no other), including macros without a contract test
for (const macro of MACROS) {
  test(`${macro.name}: dist uses no API that is missing on RoomOS`, () => {
    const code = fs.readFileSync(path.join(ROOT, 'dist', `${macro.name}.js`), 'utf8');
    assert.deepEqual(forbiddenApis(code), []);
  });
}

for (const macro of MACROS.filter((entry) => entry.contract === true)) {
  assert.equal(typeof macro.prefix, 'string', `${macro.name}: scripts/collection.js needs a prefix`);
  const allowLogs = macro.contractAllowLogs ?? [];

  test(`${macro.name}: the configuration block sits at the top of dist`, () => {
    const configFile = path.join(ROOT, macro.config);
    if (!fs.existsSync(configFile) || !/Configuration Start\]/.test(fs.readFileSync(configFile, 'utf8'))) return;
    const block = findBlock(fs.readFileSync(path.join(ROOT, 'dist', `${macro.name}.js`), 'utf8'));
    const at = block ? block.startLine : -1;
    assert.ok(at >= 0 && at < 120, `the Configuration Start marker is at line ${at + 1}, expected within the first 120 lines (import ./config.js first in main.js)`);
  });

  for (const profile of Object.keys(PROFILES)) {
    test(`${macro.name} keeps the contract on ${profile}`, async () => {
      const first = await bootReady({ name: macro.name, profile });
      assertContract(first.mock, { prefix: macro.prefix, allowLogs });
      if (macro.contractNoPanel === true) assert.equal(first.mock.panelXml.size, 0, 'the default configuration must not save a panel');
      else assert.ok(first.mock.panelXml.size > 0, 'the macro saved no panel');

      const second = await restartReady(first);
      assertContract(second.mock, { prefix: macro.prefix, allowLogs });
      assertNoPanelResave(first.mock, second.mock);
    });
  }
}

// RoomOS keeps all macros, the storage macros included, in about 2 MB. Every bundle carries its own copy of the shared
// modules, so the sizes are budgeted: a bundle above the limit, or a collection that leaves too little room, fails here
const BUNDLE_LIMIT_BYTES = BUNDLE_BUDGET_KB * 1024;
//(the shared budget leaves about 48 KB of the assumed 2 MB for the storage macros)
const COLLECTION_LIMIT_BYTES = COLLECTION_BUDGET_KB * 1024;

test('size budget: every macro in dist/ and the whole collection stay within the device macro storage', () => {
  const sizes = fs.readdirSync(path.join(ROOT, 'dist')).filter((file) => file.endsWith('.js'))
    .map((file) => [file, fs.statSync(path.join(ROOT, 'dist', file)).size]);
  for (const [file, size] of sizes) {
    assert.ok(size <= BUNDLE_LIMIT_BYTES, `dist/${file} is ${size} bytes, more than ${BUNDLE_LIMIT_BYTES}`);
  }
  const total = sizes.reduce((sum, [, size]) => sum + size, 0);
  assert.ok(total <= COLLECTION_LIMIT_BYTES, `dist/ holds ${total} bytes, more than ${COLLECTION_LIMIT_BYTES}`);
});
