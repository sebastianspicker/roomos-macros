// The preflight of scripts/deploy/preflight.js, against the in-memory fake device
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyRoomSettings, configKeys } from '../../../scripts/deploy/configMerge.js';
import { literalDeclarations, redactMessage } from '../../../scripts/deploy/preflight.js';
import { blockProblem } from '../../../scripts/configBlock.js';
import { withTmp, fakeDevice, runCli, macroText } from './fake-device.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

const write = (dir, name, value) => writeFile(path.join(dir, name), typeof value === 'string' ? value : JSON.stringify(value));
const hasSeparator = text => [0x2028, 0x2029].some(code => text.includes(String.fromCharCode(code)));

//The preflight boots the real bundle of Join_Zoom: an enabled personal room needs a PIN as text
const JOIN_ZOOM = await readFile(path.join(root, 'dist', 'Join_Zoom.js'), 'utf8');
const BAD_PIN_BLOCK = "personal: { enabled: true, pin: 1234 }";
const GOOD_BLOCK = "personal: { enabled: false, pin: '' }";
const joinZoomScenario = block => {
  assert.ok(JOIN_ZOOM.includes(GOOD_BLOCK));
  const dist = { Join_Zoom: `${JOIN_ZOOM}\n//build 2\n` };
  return { dist, device: fakeDevice({ Join_Zoom: { content: JOIN_ZOOM.replace(GOOD_BLOCK, block) } }) };
};

test('preflight: a bad PIN in a device block is shown, and blocks with --strict', async () => {
  const { dist, device } = joinZoomScenario(BAD_PIN_BLOCK);
  const shown = await runCli(['--host', 'room', '--only', 'Join_Zoom'], { device, dist, preflight: true });
  assert.equal(shown.code, 0, shown.stderr);
  assert.match(shown.stdout, /update\s+Join_Zoom .*\(preflight: 1 error/);
  assert.match(shown.stdout, /WARNING: preflight error in Join_Zoom: personal\.pin must be a text/);

  const strict = await runCli(['--host', 'room', '--only', 'Join_Zoom', '--strict', '--apply'], { device, dist, preflight: true });
  assert.equal(strict.code, 1);
  assert.match(strict.stdout, /blocked\s+Join_Zoom\s+[\d.]+ KB\s+preflight found 1 error \(--strict\)/);
  assert.deepEqual(device.writes.filter(w => w.verb !== 'Get'), []);

  const skipped = await runCli(['--host', 'room', '--only', 'Join_Zoom', '--strict', '--no-preflight'], { device, dist, preflight: true });
  assert.equal(skipped.code, 2, '--strict needs the preflight');
  const off = await runCli(['--host', 'room', '--only', 'Join_Zoom'], { device, dist });
  assert.ok(!/preflight/.test(off.stdout));
});

test('preflight: a good configuration is ok; a profile can be chosen', async () => {
  const { dist, device } = joinZoomScenario(GOOD_BLOCK.replace("pin: ''", "pin: '4711'"));
  for (const profile of ['room55', 'boardPro']) {
    const result = await runCli(['--host', 'room', '--only', 'Join_Zoom', '--strict', '--profile', profile], { device, dist, preflight: true });
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /\(preflight: (ok|\d+ warnings?)\)/);
    assert.ok(!/preflight error/.test(result.stdout));
  }
});

test('preflight: a value that is not a literal is not checkable and never executed', async () => {
  const key = '__deployPreflightMarker';
  delete globalThis[key];
  const { dist, device } = joinZoomScenario(`personal: { enabled: (globalThis.${key} = 'MARKER-RAN', false), pin: '' }`);
  const result = await runCli(['--host', 'room', '--only', 'Join_Zoom'], { device, dist, preflight: true });
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /\(preflight: not checkable\)/);
  assert.match(result.stdout, /WARNING: preflight: the configuration of Join_Zoom cannot be checked/);
  assert.equal(globalThis[key], undefined, 'the code of the device block was not run');
  assert.ok(!result.all.includes('MARKER-RAN'));
  //--strict does not send what it cannot check
  const strict = await runCli(['--host', 'room', '--only', 'Join_Zoom', '--strict', '--apply'], { device, dist, preflight: true });
  assert.equal(strict.code, 1);
  assert.match(strict.stdout, /blocked\s+Join_Zoom\s+.*cannot be checked by the preflight \(--strict\)/);
  assert.deepEqual(device.writes.filter(write => write.verb !== 'Get'), []);
  assert.equal(globalThis[key], undefined);
});

test('preflight: room settings are part of what is checked', async () => {
  const { dist, device } = joinZoomScenario(GOOD_BLOCK);
  await withTmp(async tmp => {
    await write(tmp, 'room.json', { Join_Zoom: { personal: { enabled: true, pin: 55667788 } } });
    const result = await runCli(['--host', 'room', '--only', 'Join_Zoom', '--room-config', path.join(tmp, 'room.json'), '--strict'], { device, dist, preflight: true });
    assert.equal(result.code, 1);
    assert.match(result.stdout, /blocked\s+Join_Zoom\s+[\d.]+ KB\s+preflight found 1 error/);
    assert.ok(!result.all.includes('55667788'));
  });
});

test('the literal evaluator accepts literals only', () => {
  const ok = literalDeclarations("const config = { a: -1, b: +2, c: `t`, d: [1, 'x', null, true], 'e-f': { g: 0 } };\nconst texts = { en: {} };");
  assert.ok(ok.text.includes('"a": -1') && ok.text.includes('const texts = {}'.replace('{}', '{\n  "en": {}\n}')));
  const bad = [
    'const config = { a: f() };', 'const config = { a: `x${1}` };', 'const config = { a: 1 + 2 };', 'const config = { a: undefined };',
    'const config = { ...other };', 'const config = { [k]: 1 };', 'const config = { a: () => 1 };', 'const config = { a: /x/ };',
    'const config = { a: [1,,2] };', 'const config = { a: Infinity };', 'const config = { get a() { return 1; } };', 'const config = { a: 1n };',
    "const config = { a: -'x' };", 'const config = {', 'const x = 1;'
  ];
  for (const block of bad) {
    assert.ok(literalDeclarations(block).reason, block);
  }
});

test('preflight messages are redacted: quoted text, URLs and every run of digits', async () => {
  assert.equal(redactMessage('url "https://hooks.example.com/abc" and https://x.example/y?k=1 pin 123456 ok 12 \'secret\''),
    'url "<29 chars>" and <url> pin <digits> ok <digits> "<6 chars>"');
  assert.equal(redactMessage('id 7 and 42 and 3'), 'id <digits> and <digits> and <digits>');
  const joinZoom = await readFile(path.join(root, 'dist', 'Join_Zoom.js'), 'utf8');
  const good = "personal: { enabled: false, pin: '' }";
  assert.ok(joinZoom.includes(good));
  const device = fakeDevice({ Join_Zoom: { content: joinZoom.replace(good, 'personal: { enabled: true, pin: 1234 }') } });
  const result = await runCli(['--host', 'room', '--only', 'Join_Zoom'], { device, dist: { Join_Zoom: `${joinZoom}\n//build 2\n` }, preflight: true });
  assert.match(result.stdout, /personal\.pin must be a text like "<4 chars>"/);
  assert.match(result.stdout, /Preflight messages are redacted/);
  assert.ok(!result.all.includes("'1234'"));
});

test('device text that is too long or nested too deeply is blocked before the parser sees it', async () => {
  assert.equal(blockProblem('const config = { a: "[[[[" };'), undefined, 'brackets in strings and comments do not count');
  assert.equal(blockProblem(`// ${'['.repeat(500)}\nconst config = {};`), undefined);
  assert.match(blockProblem(`const config = { a: ${'['.repeat(201)}${']'.repeat(201)} };`), /nested deeper than 200/);
  assert.match(blockProblem(`const config = { a: '${'x'.repeat(300 * 1024)}' };`), /longer than 256 KB/);
  assert.throws(() => configKeys(`const config = { a: ${'['.repeat(300)} };`), /nested deeper/);
  assert.match(literalDeclarations(`const config = { a: ${'['.repeat(300)} };`).reason, /nested deeper/);
  const dist = { Alpha: macroText('Alpha') };
  for (const config of [`const config = { pin: ${'['.repeat(300)}${']'.repeat(300)} };`, `const config = { pin: '${'x'.repeat(300 * 1024)}' };`]) {
    const device = fakeDevice({ Alpha: { content: macroText('Alpha', { config }) } });
    const result = await runCli(['--host', 'room', '--only', 'Alpha'], { device, dist });
    assert.equal(result.code, 1);
    assert.match(result.stderr, /Alpha: .*cannot be read \(the block is (nested|longer)/);
  }
});

test('numbers that are not finite are rejected in the preflight and in room files', async () => {
  assert.ok(literalDeclarations('const config = { a: -1e999 };').reason);
  assert.ok(literalDeclarations('const config = { a: +1e999 };').reason);
  assert.ok(literalDeclarations('const config = { a: 1e999 };').reason);
  await withTmp(async tmp => {
    await write(tmp, 'room.json', '{ "Alpha": { "reboot.days": [1e999] } }');
    const result = await runCli(['--host', 'room', '--room-config', path.join(tmp, 'room.json')], { device: fakeDevice(), dist: { Alpha: macroText('Alpha') } });
    assert.equal(result.code, 2);
    assert.match(result.stderr, /reboot\.days.*not finite/);
  });
});

test('U+2028 and U+2029 are escaped in injected JSON text', () => {
  const generated = literalDeclarations('const config = { a: "x\\u2028y\\u2029z" };').text;
  assert.ok(!hasSeparator(generated));
  assert.ok(generated.includes('x\\u2028y\\u2029z'));
  const set = applyRoomSettings('Alpha', macroText('Alpha'), { pin: 'a b c' });
  assert.ok(!hasSeparator(set.content));
  assert.ok(set.content.includes('a\\u2028b\\u2029c'));
});

test('a block with more than settings objects is not checkable', () => {
  for (const extra of ['start();', 'let x = 1;', 'const f = () => {};', 'if (true) {}', "const other = 'text';"]) {
    const literal = literalDeclarations(`const config = { a: 1 };\n${extra}`);
    assert.match(literal.reason ?? '', /more than/, extra);
  }
  assert.equal(literalDeclarations('const config = { a: 1 };\nconst texts = {};').reason, undefined);
});
