// The finder and the parser helpers of the configuration block (scripts/configBlock.js)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseAst } from 'rollup/parseAst';
import { findBlock, blockProblem, parseBlock, topLevelObjects, hasMarker } from '../../scripts/configBlock.js';

const START = '// [Demo Configuration Start]';
const END = '// [Demo Configuration End]';

test('findBlock: text without markers has no block', () => {
  assert.equal(findBlock(''), undefined);
  assert.equal(findBlock('const config = {};\n'), undefined);
});

test('findBlock: markers that do not form exactly one block are null', () => {
  assert.equal(findBlock(`${START}\n${START}\nconst a = {};\n${END}\n`), null);
  assert.equal(findBlock(`${START}\nconst a = {};\n${END}\n${END}\n`), null);
  assert.equal(findBlock(`${END}\nconst a = {};\n${START}\n`), null);
  assert.equal(findBlock(`${START}\nconst a = {};\n`), null);
  assert.equal(findBlock(`const a = {};\n${END}\n`), null);
});

test('findBlock: offsets, body, start line and end of the End line in LF text', () => {
  const text = `code();\n${START}\nconst a = {};\n${END}\nmore();\n`;
  const block = findBlock(text);
  assert.equal(block.body, 'const a = {};\n');
  assert.equal(text.slice(block.bodyStart, block.bodyEnd), block.body);
  assert.equal(block.startLine, 1);
  assert.equal(text.slice(0, block.endLineEnd), `code();\n${START}\nconst a = {};\n${END}`);
});

test('findBlock: offsets in CRLF text, the End line ends before its CR', () => {
  const text = `${START}\r\nconst a = {};\r\n${END}\r\nmore();`;
  const block = findBlock(text);
  assert.equal(block.body, 'const a = {};\r\n');
  assert.equal(block.startLine, 0);
  assert.equal(text.slice(block.endLineEnd), '\r\nmore();');
});

test('findBlock: an End line at the end of the text without a line break', () => {
  const text = `${START}\nconst a = {};\n${END}`;
  assert.equal(findBlock(text).endLineEnd, text.length);
});

test('parseBlock: parses a block and reports the size and syntax problems with fixed messages', () => {
  assert.equal(parseBlock('const config = { a: 1 };').type, 'Program');
  assert.throws(() => parseBlock(`const config = { a: ${'['.repeat(201)}${']'.repeat(201)} };`), { message: blockProblem(`const config = { a: ${'['.repeat(201)}${']'.repeat(201)} };`) });
  assert.throws(() => parseBlock('x'.repeat(300 * 1024)), { message: 'the block is longer than 256 KB' });
  assert.throws(() => parseBlock('const config = {'), { message: 'the block is not valid JavaScript' });
});

test('topLevelObjects: const and export const objects in order, other declarations are ignored', () => {
  const ast = parseAst([
    'export const config = { a: 1 };',
    'const texts = { en: {} };',
    'const n = 5;',
    'const list = [1];',
    'let mutable = { b: 2 };',
    'const { x } = { x: 1 };',
    'function f() { const inner = {}; }',
    'export function g() {}'
  ].join('\n'));
  const objects = topLevelObjects(ast);
  assert.deepEqual(objects.map(object => object.name), ['config', 'texts', 'mutable']);
  assert.ok(objects.every(object => object.init.type === 'ObjectExpression'));
});

test('hasMarker: finds a Start or End marker in a text', () => {
  assert.equal(hasMarker('x [Demo Configuration Start] y'), true);
  assert.equal(hasMarker('[Demo Configuration End]'), true);
  assert.equal(hasMarker('a Configuration value'), false);
});

test('findBlock: a line of many [ is scanned in linear time', () => {
  const begin = performance.now();
  assert.equal(findBlock(`${'['.repeat(80000)}\n`), undefined);
  assert.ok(performance.now() - begin < 300, 'findBlock took too long');
});
