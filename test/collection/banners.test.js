// The banner of every bundle in dist/ is its version: line 2 is "<name> <version>", and USB_Mode_Version_2 keeps the same version
// in its header and in macros/usb-mode/constants.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MACROS } from '../../scripts/collection.js';
import { parseVersion } from '../../macros/shared/version.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

for (const macro of MACROS) {
  test(`${macro.name}: dist has a version in its banner`, () => {
    const code = fs.readFileSync(path.join(ROOT, 'dist', `${macro.name}.js`), 'utf8');
    const version = parseVersion(code);
    assert.ok(version, 'the banner has no version');
    if (macro.name === 'USB_Mode_Version_2') {
      // Not imported: constants.js imports 'xapi'
      const source = fs.readFileSync(path.join(ROOT, macro.dir, 'constants.js'), 'utf8');
      assert.equal(/export const version = '([^']+)'/.exec(source)?.[1], version, 'constants.js and the banner disagree');
    } else {
      assert.equal(code.split('\n')[1], `${macro.name} ${version}`);
    }
  });
}
