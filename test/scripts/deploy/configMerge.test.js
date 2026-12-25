// mergeConfig and configKeys of scripts/deploy/configMerge.js: the device block is kept, the code around it is the new one
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { MACRO_NAMES } from '../../../scripts/deploy/names.js';
import { mergeConfig, configKeys, applyRoomSettings } from '../../../scripts/deploy/configMerge.js';
import { literalDeclarations } from '../../../scripts/deploy/preflight.js';
import { macroText, DEVICE_CONFIG, VALUE_MARKER } from './fake-device.js';

test('configKeys lists nested key paths without running the block', () => {
  const keys = configKeys("const config = { a: 1, b: { c: [1, { d: 1 }], 'e-f': { g: process.exit(9) } }, h: () => {} };");
  assert.deepEqual([...keys], ['a', 'b', 'b.c', 'b.e-f', 'b.e-f.g', 'h']);
  assert.throws(() => configKeys('const config = { ...x };'));
  assert.throws(() => configKeys('const config = { [k]: 1 };'));
  assert.throws(() => configKeys('const x = 1;'));
});

test('mergeConfig output equals the device block spliced into dist', () => {
  const dist = macroText('M', { code: 'newer();' });
  const device = macroText('M', { config: DEVICE_CONFIG, code: 'older();' });
  assert.equal(mergeConfig('M', dist, device).content, macroText('M', { config: DEVICE_CONFIG, code: 'newer();' }));
});

test('every dist file merges with itself unchanged and its config block parses', async () => {
  for (const name of MACRO_NAMES) {
    const text = await readFile(new URL(`../../../dist/${name}.js`, import.meta.url), 'utf8');
    const merged = mergeConfig(name, text, text);
    assert.equal(merged.content, text, name);
    assert.equal(merged.blocked, undefined, name);
  }
});

test('the merged file must parse; a file that does not parse blocks the macro without quoting source', () => {
  const dist = macroText('M', { code: 'run(' });
  const merged = mergeConfig('M', dist, macroText('M', { config: DEVICE_CONFIG }));
  assert.match(merged.blocked, /M would not be valid JavaScript/);
  assert.ok(!merged.blocked.includes(VALUE_MARKER));
});

test('every top-level object of the block is compared; below texts only missing keys matter', () => {
  const dist = macroText('M', { config: "const config = { a: 1, ui: { texts: { en: { x: 'X' }, de: {} } } };\nconst texts = { en: { hello: 'Hi' } };" });
  const base = { a: 2, ui: { texts: { en: { x: 'mine', extra: 'e' }, de: { more: 'm' } } } };
  const make = (cfg, texts) => macroText('M', { config: `const config = ${JSON.stringify(cfg)};\nconst texts = ${JSON.stringify(texts)};` });

  const fine = mergeConfig('M', dist, make(base, { en: { hello: 'Hallo', own: 'x' } }));
  assert.equal(fine.blocked, undefined);
  assert.deepEqual(fine.warnings, [], 'extra keys below texts are overrides, not drift');

  const noTexts = mergeConfig('M', dist, make(base, { en: {} }));
  assert.match(noTexts.blocked, /lacks: texts\.en\.hello/);

  const lacks = mergeConfig('M', dist, make({ a: 1, ui: { texts: { en: {}, de: {} } } }, { en: { hello: 'x' } }));
  assert.match(lacks.blocked, /lacks: ui\.texts\.en\.x/);

  const other = mergeConfig('M', macroText('M', { config: 'const config = { a: 1 };\nconst extras = { p: 1 };' }), make({ a: 1 }, {}));
  assert.match(other.blocked, /lacks: extras\.p/);
  assert.deepEqual([...configKeys('const config = { a: { b: 1 } };\nconst texts = { en: { c: 1 } };\nconst n = 1;')], ['a', 'a.b', 'texts.en', 'texts.en.c']);
});

test('a key path that two objects or properties produce is blocked; preflight writes only the objects of the default block', () => {
  const twice = 'const config = { texts: { en: { a: 1 } } };\nconst texts = { en: { a: 2 } };';
  assert.throws(() => configKeys(twice), /key texts\.en is defined twice/);
  assert.throws(() => configKeys('const config = { a: 1, a: 2 };'), /key a is defined twice/);
  const merged = mergeConfig('Alpha', macroText('Alpha'), macroText('Alpha', { config: twice }));
  assert.match(merged.blocked, /cannot be read \(the key texts\.en is defined twice/);
  assert.match(applyRoomSettings('Alpha', macroText('Alpha', { config: twice }), { 'texts.en': 1 }).blocked, /defined twice/);
  const out = literalDeclarations('const config = { a: 1 };\nconst evil = { b: 2 };', new Set(['config']));
  assert.ok(out.text.includes('const config') && !out.text.includes('evil'));
});

test('the connectors example of Audio_Tuning does not block an update', async () => {
  const dist = await readFile(new URL('../../../dist/Audio_Tuning.js', import.meta.url), 'utf8');
  const example = /e\.g\.\s*\/\/ connectors: (\{[^}]*\})/.exec(dist)?.[1];
  assert.ok(example, 'the example is in the settings block');
  const device = dist.replace(/\n {2}connectors: \{[^}]*\}/, `\n  connectors: ${example}`);
  assert.notEqual(device, dist);
  assert.equal(mergeConfig('Audio_Tuning', dist, device).blocked, undefined);
});

test('a dist file that lost its block never replaces the settings of a device', () => {
  const merged = mergeConfig('M', "import xapi from 'xapi';\nrun(1);\n", macroText('M', { config: DEVICE_CONFIG }));
  assert.match(merged.blocked, /has no configuration block but the macro on the device has one/);
  assert.equal(mergeConfig('M', 'run(1);\n', 'run(0);\n').content, 'run(1);\n', 'without settings on either side there is nothing to lose');
});

test('a name that the block of the device declares and the new version uses itself blocks the macro', () => {
  const dist = macroText('M', { code: "const log = 1;\nfunction run() {}\nrun(log);" });
  for (const line of ['const log = { a: 1 };', 'const run = {};', "import xapi from 'other';"]) {
    const merged = mergeConfig('M', dist, macroText('M', { config: `${DEVICE_CONFIG}\n${line}` }));
    assert.ok(merged.blocked, line);
    assert.ok(!merged.blocked.includes(VALUE_MARKER));
  }
  assert.equal(mergeConfig('M', dist, macroText('M', { config: `${DEVICE_CONFIG}\nconst own = {};` })).blocked, undefined);
});
