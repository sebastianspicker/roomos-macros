// bundle() of scripts/bundle.js on a tiny fixture
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { bundle } from '../../scripts/bundle.js';
import { makeTempDir, removeTempDir } from '../support/tmp.js';

test('bundle: bundles the fixture with the banner, keeps xapi external and reports the modules', async () => {
  const dir = makeTempDir('bundle');
  try {
    fs.writeFileSync(path.join(dir, 'banner.txt'), '//Banner line\n\n');
    fs.writeFileSync(path.join(dir, 'dep.js'), 'export const answer = 42;\n');
    fs.writeFileSync(path.join(dir, 'main.js'), "import xapi from 'xapi';\nimport { answer } from './dep.js';\nxapi.Command.Echo({ answer });\n");
    const { code, modules } = await bundle({ entry: path.join(dir, 'main.js'), banner: path.join(dir, 'banner.txt'), treeshake: true });
    assert.ok(code.startsWith('//Banner line\n'));
    assert.match(code, /import xapi from 'xapi';/);
    assert.match(code, /answer = 42/);
    assert.deepEqual(Object.keys(modules).map(id => path.basename(id)).sort(), ['dep.js', 'main.js']);
  } finally {
    removeTempDir(dir);
  }
});

test('bundle: a Rollup warning is an error', async () => {
  const dir = makeTempDir('bundle');
  try {
    fs.writeFileSync(path.join(dir, 'banner.txt'), '//B');
    fs.writeFileSync(path.join(dir, 'main.js'), "import { missing } from './dep.js';\nconsole.log(missing);\n");
    fs.writeFileSync(path.join(dir, 'dep.js'), 'export const present = 1;\n');
    await assert.rejects(bundle({ entry: path.join(dir, 'main.js'), banner: path.join(dir, 'banner.txt') }));
  } finally {
    removeTempDir(dir);
  }
});
