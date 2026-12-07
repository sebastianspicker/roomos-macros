// isMain of scripts/cli.js: direct run, also through a symlink
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { isMain } from '../../scripts/cli.js';
import { makeTempDir, removeTempDir } from '../support/tmp.js';

test('isMain: true for the script that was started, also through a symlink; false for another or a missing one', () => {
  const dir = makeTempDir('scripts');
  try {
    const real = path.join(dir, 'real.js');
    const link = path.join(dir, 'link.js');
    const other = path.join(dir, 'other.js');
    fs.writeFileSync(real, '');
    fs.writeFileSync(other, '');
    fs.symlinkSync(real, link);
    const url = pathToFileURL(real).href;
    assert.equal(isMain(url, real), true);
    assert.equal(isMain(url, link), true);
    assert.equal(isMain(url, other), false);
    assert.equal(isMain(url, path.join(dir, 'missing.js')), false);
    assert.equal(isMain(url, undefined), false);
  } finally {
    removeTempDir(dir);
  }
});
