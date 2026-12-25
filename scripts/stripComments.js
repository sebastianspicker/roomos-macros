//Removes the comment lines of a bundle: a device keeps all macros in about 2 MB, and the comments are in the repository anyway.
//The settings block of the admin keeps every word. Only whole lines that start with // go; the banner is added afterwards (bundle.js)
import { parseAst } from 'rollup/parseAst';
import { findBlock } from './configBlock.js';

const COMMENT_LINE = /^\s*\/\//;

//[start, end] of the text that is kept word for word: the settings block with its marker lines, and every template literal
//(a line of it that starts with // is text, not a comment)
function keptRanges(code, ast) {
  const ranges = [];
  const visit = (node) => {
    if (Array.isArray(node)) {
      node.forEach(visit);
    } else if (node && typeof node === 'object') {
      if (node.type === 'TemplateLiteral') {
        ranges.push([node.start, node.end]);
      }
      Object.values(node).forEach(visit);
    }
  };
  visit(ast);
  const block = findBlock(code);
  if (block) {
    ranges.push([code.lastIndexOf('\n', block.bodyStart - 2) + 1, block.endLineEnd]);
  }
  return ranges;
}

//The syntax tree as text, without the positions
const POSITIONS = new Set(['start', 'end', '_rollupAnnotations']);
const shape = (ast) => JSON.stringify(ast, (key, value) => {
  if (POSITIONS.has(key)) {
    return undefined;
  }
  return typeof value === 'bigint' ? `${value}n` : value;
});

//Throws when the code without the comments is not the same program
export function stripComments(code) {
  const ast = parseAst(code);
  const kept = keptRanges(code, ast);
  let offset = 0;
  const lines = code.split('\n').filter((line) => {
    const start = offset;
    offset += line.length + 1;
    return !COMMENT_LINE.test(line) || kept.some(([from, to]) => start < to && start + line.length > from);
  });
  const stripped = lines.join('\n');
  if (shape(parseAst(stripped)) !== shape(ast)) {
    throw new Error('Removing the comments changed the program');
  }
  return stripped;
}
