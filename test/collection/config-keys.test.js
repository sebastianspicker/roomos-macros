// Every macro with `contract: true` must start when the admin's configuration block lacks a key (an older block pasted over a
// newer macro, or a deleted line): dist/<name>.js is booted once per top-level key of config.js with that key deleted.
// One device profile is enough, the configuration check does not depend on the device.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { MACROS } from '../../scripts/collection.js';
import { bootMacro, cleanupAll } from '../support/macro-harness.js';
import { contractChecks } from '../support/contract.js';
import { configWithoutKey } from '../support/variant.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

// Settings without a sensible default may refuse to start the feature with an error, as long as nothing throws
const REFUSES = { Language_Selector: { languages: /No language is left/ } };

afterEach(cleanupAll);

for (const macro of MACROS.filter((entry) => entry.contract === true)) {
  //Warnings are the expected reaction to a missing key; errors are not
  const allowLogs = [...(macro.contractAllowLogs ?? []), /^warn: /];
  const { config } = await import(pathToFileURL(path.join(ROOT, macro.config)).href);

  test(`${macro.name} starts when a configuration key is missing`, async () => {
    const failures = [];
    for (const key of Object.keys(config)) {
      try {
        const booted = await bootMacro({ name: macro.name, file: configWithoutKey(macro.name, key) });
        await booted.mock.loaded;
        await booted.clock.advance(5000);
        const problems = contractChecks(booted.mock, { prefix: macro.prefix, allowLogs: [...allowLogs, ...(REFUSES[macro.name]?.[key] ? [REFUSES[macro.name][key]] : [])] });
        if (problems.length > 0) failures.push(`without config.${key}: ${problems.join('; ')}`);
      } catch (error) {
        failures.push(`without config.${key}: failed to start: ${error?.message ?? error}`);
      } finally {
        cleanupAll();
      }
    }
    assert.deepEqual(failures, []);
  });
}
