// The comment lines that the build takes out of a bundle (scripts/stripComments.js)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { stripComments } from '../../scripts/stripComments.js';
import { findBlock } from '../../scripts/configBlock.js';
import { MACROS } from '../../scripts/collection.js';
import { root } from '../../scripts/paths.js';

test('stripComments: comment lines go, code and comments behind code stay', () => {
  assert.equal(stripComments("//one\nconst a = 1; //two\n  // three\nconst b = 'x//y';\n"), "const a = 1; //two\nconst b = 'x//y';\n");
});

test('stripComments: the settings block keeps its comments and its marker lines', () => {
  const block = "//[Demo Configuration Start]***/\nconst config = {\n  // What it does\n  a: 1\n};\n//[Demo Configuration End]***/";
  assert.equal(stripComments(`//above\n${block}\n//below\nObject.assign(config, {});\n`), `${block}\nObject.assign(config, {});\n`);
});

test('stripComments: a line of a template literal that starts with // is text', () => {
  const code = 'const text = `first\n// second\n//${1 + 1}\n`;\n';
  assert.equal(stripComments(code), code);
});

for (const macro of MACROS) {
  test(`${macro.name}: dist keeps the banner and the settings word for word and has no other comment line`, () => {
    const code = fs.readFileSync(path.join(root, 'dist', `${macro.name}.js`), 'utf8');
    const banner = fs.readFileSync(path.join(root, macro.banner), 'utf8').trimEnd();
    assert.ok(code.startsWith(`${banner}\n`), 'the banner is not the start of the file');
    const rest = code.slice(banner.length + 1);
    const block = findBlock(rest);
    const outside = block ? rest.slice(0, rest.lastIndexOf('\n', block.bodyStart - 2) + 1) + rest.slice(block.endLineEnd) : rest;
    assert.deepEqual(outside.split('\n').filter((line) => /^\s*\/\//.test(line)), []);
    assert.equal(stripComments(rest), rest);
  });
}
