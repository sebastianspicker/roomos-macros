import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { ESLint } from 'eslint';

const lint = new ESLint({ cwd: path.resolve(import.meta.dirname, '../..') });

async function messages(filePath, source) {
  const results = await lint.lintText(source, { filePath, warnIgnored: false });
  return results.flatMap(result => result.messages);
}

test('lint path selection keeps legitimate macro, tooling and simulator imports', async () => {
  for (const [file, source] of [
    ['macros/lint-fixture/main.js', "import './config.js'; import xapi from 'xapi'; console.log(xapi);"],
    ['scripts/example.js', "console.log('offline');"],
    ['scripts/deploy/transport.js', "import 'node:https';"],
    ['scripts/simulator/example.js', "import { readFileSync } from 'node:fs'; console.log(readFileSync);"],
    ['test/scripts/deploy/tls.test.js', "import 'node:https';"],
    ['test/scripts/deploy-room55.test.js', "import 'node:child_process';"]
  ]) {
    assert.deepEqual(await messages(file, source), [], file);
  }
});

test('lint path selection retains macro, network and filesystem restrictions', async () => {
  for (const [file, source, rule] of [
    ['macros/lint-fixture/main.js', "import 'node:fs';", 'no-restricted-imports'],
    ['macros/lint-fixture/main.js', "import('./config.js');", 'no-restricted-syntax'],
    ['dist/Lint_Fixture.js', "import './module.js';", 'no-restricted-imports'],
    ['macros/lint-fixture/main.js', "import './Other_Macro';", 'no-restricted-imports'],
    ['dist/Lint_Fixture.js', "import './Other_Macro';", 'no-restricted-imports'],
    ['scripts/example.js', "import 'node:https';", 'no-restricted-imports'],
    ['scripts/example.js', "import 'node:http2';", 'no-restricted-imports'],
    ['test/example.test.js', "import 'dns/promises';", 'no-restricted-imports'],
    ['scripts/example.js', "import('node:dns/promises');", 'no-restricted-syntax'],
    ['scripts/example.js', "process.getBuiltinModule('node:https');", 'no-restricted-syntax'],
    ['scripts/simulator/example.js', "process.getBuiltinModule('node:https');", 'no-restricted-syntax'],
    ['test/example.test.js', "process['getBuiltinModule']('node:https');", 'no-restricted-syntax'],
    ['scripts/example.js', "global.fetch('https://example.com');", 'no-restricted-properties'],
    ['scripts/example.js', "import '../test/support/tmp.js';", 'no-restricted-imports'],
    ['scripts/simulator/example.js', "import { writeFileSync } from 'node:fs'; console.log(writeFileSync);", 'no-restricted-imports'],
    ['test/example.test.js', "import { rmSync } from 'node:fs'; console.log(rmSync);", 'no-restricted-imports']
  ]) {
    const errors = await messages(file, source);
    assert.ok(errors.some(message => message.ruleId === rule && message.severity === 2), `${file}: ${rule}`);
  }
});

test('lint ignores local caches and unmodified reference fixtures without ignoring source', async () => {
  for (const file of [
    'node_modules/lint-fixture/broken.js', '.agents/broken.js',
    'deploy-backups/nested/broken.js', 'test/usb-mode/fixtures/nested/broken.js',
    'macros/join-zoom/legacy/nested/broken.js'
  ]) {
    assert.deepEqual(await messages(file, 'this is not JavaScript'), [], file);
  }
  for (const file of ['macros/lint-fixture/nested/source.js', 'scripts/nested/source.js', 'test/nested/source.test.js']) {
    assert.ok((await messages(file, 'this is not JavaScript')).some(message => message.fatal), file);
  }
});
