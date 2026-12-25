// The word-for-word check of the configuration block in a bundle (scripts/build.js)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { writeFileSync } from 'node:fs';
import { checkConfigBlock, readConfigSource, parseBuildArgs } from '../../scripts/build.js';
import { makeTempDir, removeTempDir } from '../support/tmp.js';

test('readConfigSource: a missing file is undefined, any other read error is thrown', async () => {
  const dir = makeTempDir('build');
  try {
    writeFileSync(path.join(dir, 'config.js'), 'x');
    assert.equal(await readConfigSource(path.join(dir, 'config.js')), 'x');
    assert.equal(await readConfigSource(path.join(dir, 'missing.js')), undefined);
    await assert.rejects(readConfigSource(dir), { code: 'EISDIR' });
  } finally {
    removeTempDir(dir);
  }
});

test('parseBuildArgs: only --check is accepted', () => {
  assert.equal(parseBuildArgs([]), false);
  assert.equal(parseBuildArgs(['--check']), true);
  assert.throws(() => parseBuildArgs(['--chek']), /unknown argument/);
  assert.throws(() => parseBuildArgs(['--check', 'x']), /unknown argument/);
});

const START = '// [Demo Configuration Start]';
const END = '// [Demo Configuration End]';
const BODY = "export const config = {\n  pin: '',\n  days: [1, 2]\n};";
const configSource = `import x from 'x';\n${START}\n${BODY}\n${END}\nObject.assign(config, {});\n`;
const bundle = `/* banner */\n${START}\nconst config = {\n  pin: '',\n  days: [1, 2]\n};\n${END}\nObject.assign(config, {});\n`;

test('checkConfigBlock: a block that is in the bundle word for word passes', () => {
  assert.doesNotThrow(() => checkConfigBlock(configSource, bundle, true));
  assert.doesNotThrow(() => checkConfigBlock(configSource, bundle, false));
});

test('checkConfigBlock: an altered block throws', () => {
  const altered = bundle.replace("pin: ''", 'pin: undefined');
  assert.throws(() => checkConfigBlock(configSource, altered, true), /is not in the bundle word for word/);
});

test('checkConfigBlock: tree-shaking without Object.assign(config, {}) throws, without tree-shaking it does not', () => {
  const without = bundle.replace('Object.assign(config, {});\n', '');
  assert.throws(() => checkConfigBlock(configSource, without, true), /has no Object\.assign\(config, \{\}\)/);
  assert.doesNotThrow(() => checkConfigBlock(configSource, without, false));
});

test('checkConfigBlock: a config without markers throws, or a deploy would replace the settings of a device', () => {
  assert.throws(() => checkConfigBlock('export const config = {};\n', 'anything', true), /no configuration markers/);
});

test('checkConfigBlock: markers that do not form one block throw', () => {
  const twice = `${START}\n${BODY}\n${END}\n${START}\n`;
  assert.throws(() => checkConfigBlock(twice, bundle, true, { config: 'macros/demo/config.js', entry: 'macros/demo/main.js' }),
    /markers of macros\/demo\/config\.js do not form one block/);
  // A second End line after the block: the build accepted it before it used the finder of deploy, which cannot merge such a block
  const twoEnds = `${START}\n${BODY}\n${END}\nObject.assign(config, {});\n${END}\n`;
  assert.throws(() => checkConfigBlock(twoEnds, bundle, true), /do not form one block/);
});

test('checkConfigBlock: a CRLF config passes when the LF bundle contains the block', () => {
  assert.doesNotThrow(() => checkConfigBlock(configSource.replace(/\n/g, '\r\n'), bundle, true));
});
