//Edits of the configuration block of a macro: keeps the block of the device in a new file, sets room settings into it.
//The block is only parsed, never run (see scripts/configBlock.js)
import { parseAst } from 'rollup/parseAst';
import { findBlock, parseBlock, topLevelObjects, declaredNames, hasMarker } from '../configBlock.js';
import { oneLine, listKeys, jsonText } from './text.js';

function propertyName(property) {
  if (property.type !== 'Property' || property.computed) {
    throw new Error('unsupported property');
  }
  if (property.key.type === 'Identifier') {
    return property.key.name;
  }
  if (property.key.type === 'Literal') {
    return String(property.key.value);
  }
  throw new Error('unsupported property');
}

//A key path that two properties produce (for example texts.en from `const texts` and from config.texts) is ambiguous
class DuplicateKey extends Error {}

const keyProblem = error => new Error(error instanceof DuplicateKey
  ? `the key ${oneLine(error.message)} is defined twice (two objects or two properties give the same key path)`
  : 'an object of the block has spread elements or computed keys');

function collectKeys(objectNode, prefix, keys) {
  for (const property of objectNode.properties) {
    const key = prefix + propertyName(property);
    if (keys.has(key)) {
      throw new DuplicateKey(key);
    }
    keys.add(key);
    if (property.value.type === 'ObjectExpression') {
      collectKeys(property.value, `${key}.`, keys);
    }
  }
}

//Parses (never runs) the block and returns the key paths of every top-level `const x = { ... }` object, e.g. 'reboot',
//'reboot.days'; the keys of `config` have no prefix, those of another object start with its name ('texts.en').
//Errors carry no parser message: it could quote values of the block
export function configKeys(block) {
  const ast = parseBlock(block);
  const keys = new Set();
  const objects = topLevelObjects(ast);
  for (const { name, init } of objects) {
    try {
      collectKeys(init, name === 'config' ? '' : `${name}.`, keys);
    } catch (error) {
      throw keyProblem(error);
    }
  }
  if (!objects.length) {
    throw new Error('the block has no `const config = { ... }`');
  }
  return keys;
}

//Below a `texts` node the keys are text overrides of the admin: extra keys there are normal and give no warning
const belowTexts = key => key.split('.').slice(0, -1).includes('texts');

//'crlf' or 'lf' when the text uses one line ending only, else undefined
function lineEnding(text) {
  const crlf = /\r\n/.test(text);
  const lf = /(?<!\r)\n/.test(text);
  return crlf && !lf ? 'crlf' : lf && !crlf ? 'lf' : undefined;
}

//Puts the block of the device between the markers of the new file, word for word (only a block with one consistent line
//ending that differs from the one of the new file is converted, so that an unchanged macro is seen as unchanged)
export function mergeConfig(name, dist, deviceContent) {
  const fresh = findBlock(dist);
  if (fresh === undefined) {
    return findBlock(deviceContent) === undefined ? { content: dist, kept: 0, warnings: [] }
      : { blocked: `dist/${name}.js has no configuration block but the macro on the device has one: its settings would be lost; run npm run build` };
  }
  if (fresh === null) {
    throw new Error(`dist/${name}.js has configuration markers that do not form one block`);
  }
  const device = findBlock(deviceContent);
  if (!device) {
    return { blocked: `the device copy of ${name} has no (single) configuration block between its markers; fix it or use --fresh-config ${name}` };
  }
  let defaults;
  try {
    defaults = configKeys(fresh.body);
  } catch (error) {
    throw new Error(`the default configuration of ${name} in dist/ cannot be read: ${error.message}`);
  }
  let present;
  try {
    present = configKeys(device.body);
  } catch (error) {
    return { blocked: `the configuration block on the device for ${name} cannot be read (${error.message}); fix it or use --fresh-config ${name}` };
  }
  const missing = [...defaults].filter(key => !present.has(key));
  if (missing.length) {
    return { blocked: `configuration of ${name} lacks: ${listKeys(missing)} — add them on the device or use --fresh-config ${name}` };
  }
  const extra = [...present].filter(key => !defaults.has(key) && !belowTexts(key));
  let body = device.body;
  const wanted = lineEnding(fresh.body);
  const actual = lineEnding(body);
  if (wanted && actual && wanted !== actual) {
    body = body.replace(/\r\n/g, '\n');
    if (wanted === 'crlf') {
      body = body.replace(/\n/g, '\r\n');
    }
  }
  const content = dist.slice(0, fresh.bodyStart) + body + dist.slice(fresh.bodyEnd);
  try {
    parseAst(content);
  } catch {
    return { blocked: `${name} would not be valid JavaScript with the configuration block of the device; fix the block or use --fresh-config ${name}` };
  }
  //A name that the block declares and the rest of the new version declares too would stop the whole macro
  const outside = new Set(declaredNames(parseAst(dist.slice(0, fresh.bodyStart) + dist.slice(fresh.bodyEnd))));
  const clash = declaredNames(parseBlock(device.body)).filter(entry => outside.has(entry));
  if (clash.length) {
    return { blocked: `the configuration block on the device for ${name} declares ${listKeys(clash)}, which the macro uses itself; remove it there or use --fresh-config ${name}` };
  }
  return {
    content,
    kept: present.size,
    warnings: extra.length
      ? [`the configuration of ${name} on the device has keys the new default lacks: ${listKeys(extra)} (kept as they are)`]
      : []
  };
}

//The source range of the value of every key path of the block, found with the parser (never by running the block); the key paths
//are those of configKeys(). Errors carry no parser message
function valueRanges(block) {
  const ast = parseBlock(block);
  const ranges = new Map();
  const walk = (objectNode, prefix) => {
    for (const property of objectNode.properties) {
      const key = prefix + propertyName(property);
      if (ranges.has(key)) {
        throw new DuplicateKey(key);
      }
      ranges.set(key, { start: property.value.start, end: property.value.end });
      if (property.value.type === 'ObjectExpression') {
        walk(property.value, `${key}.`);
      }
    }
  };
  for (const { name, init } of topLevelObjects(ast)) {
    try {
      walk(init, name === 'config' ? '' : `${name}.`);
    } catch (error) {
      throw keyProblem(error);
    }
  }
  return ranges;
}

//Sets the values of one macro into the configuration block of content: the source range of the value of an existing key path is
//replaced by JSON text that is indented to fit. { content, keys } or { blocked }; names of keys only, never values.
//dist: the macro with the default block, its keys must all stay (as in mergeConfig); entries of a free map (presetLabels, texts) may go
export function applyRoomSettings(name, content, settings, dist = content) {
  const keys = Object.keys(settings);
  const block = findBlock(content);
  if (!block) {
    return { blocked: `room settings for ${name} (${listKeys(keys)}): the macro has no configuration block` };
  }
  let ranges;
  try {
    ranges = valueRanges(block.body);
  } catch (error) {
    return { blocked: `room settings for ${name}: ${error.message}` };
  }
  const unknown = keys.filter(key => !ranges.has(key));
  if (unknown.length) {
    return { blocked: `room settings for ${name}: unknown key ${listKeys(unknown)} (only keys of the configuration block can be set)` };
  }
  const edits = keys.map(key => ({ key, ...ranges.get(key) })).sort((a, b) => a.start - b.start);
  for (let i = 1; i < edits.length; i++) {
    if (edits[i].start < edits[i - 1].end) {
      return { blocked: `room settings for ${name}: ${edits[i].key} lies inside ${edits[i - 1].key}, set only one of them` };
    }
  }
  const marked = keys.find(key => hasMarker(jsonText(settings[key])));
  if (marked !== undefined) {
    return { blocked: `room settings for ${name}: the value of ${oneLine(marked)} contains a configuration marker ("Configuration Start]" or "Configuration End]")` };
  }
  const eol = lineEnding(block.body) === 'crlf' ? '\r\n' : '\n';
  let body = block.body;
  for (const edit of [...edits].reverse()) {
    const lineStart = body.lastIndexOf('\n', edit.start - 1) + 1;
    const indent = /^[ \t]*/.exec(body.slice(lineStart, edit.start))[0];
    const text = jsonText(settings[edit.key]).split('\n').join(eol + indent);
    body = body.slice(0, edit.start) + text + body.slice(edit.end);
  }
  const merged = content.slice(0, block.bodyStart) + body + content.slice(block.bodyEnd);
  //The merged text must still have the one block it had: the same markers, only the body changed
  const after = findBlock(merged);
  if (!after || after.bodyStart !== block.bodyStart || merged.slice(0, block.bodyStart) !== content.slice(0, block.bodyStart)
    || merged.slice(after.bodyEnd) !== content.slice(block.bodyEnd)) {
    return { blocked: `${name} would not keep exactly one configuration block with the room settings (${listKeys(keys)})` };
  }
  //A value for a parent key replaces the whole object: every key of the default must still be there, or the next deploy is blocked
  try {
    const present = configKeys(after.body);
    const defaults = findBlock(dist);
    const lost = [...configKeys(defaults ? defaults.body : block.body)].filter(key => !present.has(key));
    if (lost.length) {
      const parents = keys.filter(key => lost.some(entry => entry.startsWith(`${key}.`)));
      return { blocked: `room settings for ${name}: the new value of ${listKeys(parents)} lacks ${listKeys(lost)}; give every key, or set single keys such as ${oneLine(lost[0])}` };
    }
  } catch (error) {
    return { blocked: `room settings for ${name}: ${error.message}` };
  }
  try {
    parseAst(merged);
  } catch {
    return { blocked: `${name} would not be valid JavaScript with the room settings (${listKeys(keys)})` };
  }
  return { content: merged, keys };
}
