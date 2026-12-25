//The configuration block of a macro: the text between the '[... Configuration Start]' and '[... Configuration End]' marker lines
//of config.js, which the admin edits on the device. One home for how it is found (build, deploy, tests) and for how its
//declarations are read with the parser (never by running the block)
import { parseAst } from 'rollup/parseAst';

//The strictness is on purpose: the build fails on a block that deploy could not merge
//The text before the marker has no '[': otherwise a line of many '[' makes the match quadratic
const START_MARKER = /^[^\n[]*\[[^\n\]]*Configuration Start\][^\n]*\n/gm;
const END_MARKER = /^[^\n[]*\[[^\n\]]*Configuration End\]/gm;

//undefined: no markers; null: markers that do not form one block (not exactly one Start line and one End line, or End before Start);
//otherwise { bodyStart, bodyEnd, body, startLine, endLineEnd }: body is the text between the marker lines (it includes the line
//break before the End line), startLine the 0-based index of the Start line, endLineEnd the offset of the end of the End line
//(before its line break)
export function findBlock(text) {
  const starts = [...text.matchAll(START_MARKER)];
  const ends = [...text.matchAll(END_MARKER)];
  if (!starts.length && !ends.length) {
    return undefined;
  }
  if (starts.length !== 1 || ends.length !== 1 || ends[0].index < starts[0].index + starts[0][0].length) {
    return null;
  }
  const bodyStart = starts[0].index + starts[0][0].length;
  const endMarkerEnd = ends[0].index + ends[0][0].length;
  const lineBreak = text.indexOf('\n', endMarkerEnd);
  let endLineEnd = lineBreak === -1 ? text.length : lineBreak;
  if (endLineEnd > endMarkerEnd && text[endLineEnd - 1] === '\r') {
    endLineEnd--;
  }
  return {
    bodyStart, bodyEnd: ends[0].index, body: text.slice(bodyStart, ends[0].index),
    startLine: text.slice(0, starts[0].index).split('\n').length - 1, endLineEnd
  };
}

const MAX_BLOCK_CHARS = 256 * 1024;
const MAX_NESTING = 200;

//Linear pre-scan of text that came from a device, before it reaches the parser (a very long or very deeply nested text could crash
//the native parser): a reason when the text is too long or nested too deeply, else undefined. Brackets in strings and comments
//are not counted
export function blockProblem(text) {
  if (text.length > MAX_BLOCK_CHARS) {
    return `the block is longer than ${MAX_BLOCK_CHARS / 1024} KB`;
  }
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"' || c === "'" || c === '`') {
      for (i++; i < text.length && text[i] !== c && !(c !== '`' && text[i] === '\n'); i++) {
        if (text[i] === '\\') {
          i++;
        }
      }
    } else if (c === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') {
        i++;
      }
    } else if (c === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      i = end === -1 ? text.length : end + 1;
    } else if (c === '(' || c === '[' || c === '{') {
      if (++depth > MAX_NESTING) {
        return `the block is nested deeper than ${MAX_NESTING} levels`;
      }
    } else if ((c === ')' || c === ']' || c === '}') && depth > 0) {
      depth--;
    }
  }
  return undefined;
}

//Parses (never runs) the block text: throws an Error with the blockProblem text or 'the block is not valid JavaScript'.
//The errors carry no parser message: it could quote values of the block
export function parseBlock(block) {
  const problem = blockProblem(block);
  if (problem) {
    throw new Error(problem);
  }
  try {
    return parseAst(block);
  } catch {
    throw new Error('the block is not valid JavaScript');
  }
}

//[{ name, init }] of every top-level `const name = { ... }` and `export const name = { ... }` of a parsed block, in order
export function topLevelObjects(ast) {
  const objects = [];
  for (const statement of ast.body) {
    const declaration = statement.type === 'ExportNamedDeclaration' ? statement.declaration : statement;
    if (declaration?.type !== 'VariableDeclaration') {
      continue;
    }
    for (const declarator of declaration.declarations) {
      if (declarator.id.type === 'Identifier' && declarator.init?.type === 'ObjectExpression') {
        objects.push({ name: declarator.id.name, init: declarator.init });
      }
    }
  }
  return objects;
}

//The names a list of statements declares at its top level (declarations, functions, classes, imports; simple names only)
export function declaredNames(ast) {
  const names = [];
  for (const statement of ast.body) {
    const declaration = statement.type === 'ExportNamedDeclaration' ? statement.declaration : statement;
    if (declaration?.type === 'VariableDeclaration') {
      names.push(...declaration.declarations.filter(({ id }) => id.type === 'Identifier').map(({ id }) => id.name));
    } else if ((declaration?.type === 'FunctionDeclaration' || declaration?.type === 'ClassDeclaration') && declaration.id) {
      names.push(declaration.id.name);
    } else if (declaration?.type === 'ImportDeclaration') {
      names.push(...declaration.specifiers.map(({ local }) => local.name));
    }
  }
  return names;
}

//Whether every statement is a `const name = { ... }` (exported or not): anything else would run or declare something
export const onlyObjects = ast => ast.body.every(statement => {
  const declaration = statement.type === 'ExportNamedDeclaration' ? statement.declaration : statement;
  return declaration?.type === 'VariableDeclaration' && declaration.declarations.every(({ id, init }) => id.type === 'Identifier' && init?.type === 'ObjectExpression');
});

//A value that carries a marker could end or split the configuration block that the next deploy reads
export const hasMarker = text => /Configuration (Start|End)\]/.test(text);
