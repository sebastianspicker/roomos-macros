// A copy of a built macro (dist/<name>.js) with other configuration values, as an admin would edit them on the device.
// The overrides are deep-merged into the macro's `config` object right after its '[... Configuration End]' marker,
// before the macro keeps it alive, so every module of the bundle sees them. Plain objects merge, everything else replaces.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeTempDir, removeTempDir } from './tmp.js';
import { findBlock } from '../../scripts/configBlock.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const created = [];

process.on('exit', () => {
  for (const dir of created.splice(0)) removeTempDir(dir);
});

const MERGE = '(function __mergeConfig(target, source) { for (const key of Object.keys(source)) { const value = source[key];'
  + ' if (value && typeof value === \'object\' && !Array.isArray(value) && target[key] && typeof target[key] === \'object\''
  + ' && !Array.isArray(target[key])) __mergeConfig(target[key], value); else target[key] = value; } })';

// Offset of the end of the End marker line of the code of `file` (throws when it has no configuration block)
function endOfBlock(code, file) {
  const block = findBlock(code);
  if (!block) throw new Error(`variant: ${path.relative(ROOT, file)} has no '[... Configuration End]' marker`);
  return block.endLineEnd;
}

// The code of dist/<name>.js (or of `file`) with the overrides applied (throws when the bundle has no configuration block)
export function variantCode(name, overrides, file = path.join(ROOT, 'dist', `${name}.js`)) {
  const code = fs.readFileSync(file, 'utf8');
  const at = endOfBlock(code, file);
  return `${code.slice(0, at)}\n${MERGE}(config, ${JSON.stringify(overrides)});${code.slice(at)}`;
}

// Path of a temp file with the variant, for bootMacro({ name, file }); undefined without overrides and prelude (the built file is used).
// prelude: code that runs in the macro file before the macro itself, with the mock already in globalThis.__xapi (it can make a call
// fail during the start, which a test cannot do from outside)
export function configVariant(name, overrides, { prelude } = {}) {
  if ((!overrides || Object.keys(overrides).length === 0) && !prelude) return undefined;
  const dir = makeTempDir('variant');
  created.push(dir);
  const file = path.join(dir, `${name}.js`);
  const code = variantCode(name, overrides);
  fs.writeFileSync(file, prelude ? `${prelude}\n${code}` : code);
  return file;
}

// Path of a temp file with `key` deleted from the configuration block, as if an older block lacked that line
export function configWithoutKey(name, key, file = path.join(ROOT, 'dist', `${name}.js`)) {
  const code = fs.readFileSync(file, 'utf8');
  const at = endOfBlock(code, file);
  const dir = makeTempDir('variant');
  created.push(dir);
  const target = path.join(dir, `${name}.js`);
  fs.writeFileSync(target, `${code.slice(0, at)}\ndelete config[${JSON.stringify(key)}];${code.slice(at)}`);
  return target;
}
