//Preflight of the configuration block of a macro (used by scripts/deploy/engine.js): the block is evaluated by a LITERAL-ONLY evaluator
//over the syntax tree (code that comes from a device is never executed), written as plain `const name = <JSON>;` declarations in
//place of the default block of the repository's own dist bundle, and that bundle is booted in the offline simulator (scripts/simulator/). The warnings and
//errors it logs at start are the checkConfig() findings of the macro. Nothing is sent anywhere and nothing is written
//to disk
import { parseAst } from 'rollup/parseAst';
import { findBlock, parseBlock, topLevelObjects, onlyObjects } from '../configBlock.js';
import { oneLine, plural, jsonText } from './text.js';

const START_MS = 5000;

class NotLiteral extends Error {}

//Preflight messages come from the macros and can quote configured values: quoted text becomes "<n chars>", URLs <url>,
//every run of digits <digits>
export const redactMessage = text => String(text).replace(/"[^"]*"|'[^']*'|`[^`]*`|\b[a-z][a-z0-9+.-]*:\/\/\S+|\d+/gi, match =>
  (/^["'`]/.test(match) ? `"<${match.length - 2} chars>"` : /^\d/.test(match) ? '<digits>' : '<url>'));

//object/array expressions, string/number/boolean/null literals, unary minus/plus on numbers and template literals without
//expressions; anything else throws NotLiteral
function evaluate(node) {
  switch (node?.type) {
    case 'Literal':
      if (node.regex || typeof node.value === 'bigint' || (typeof node.value === 'number' && !Number.isFinite(node.value))) {
        throw new NotLiteral();
      }
      if (['string', 'number', 'boolean'].includes(typeof node.value) || node.value === null) {
        return node.value;
      }
      throw new NotLiteral();
    case 'UnaryExpression':
      if ((node.operator === '-' || node.operator === '+') && node.argument.type === 'Literal' && Number.isFinite(node.argument.value)) {
        return node.operator === '-' ? -node.argument.value : node.argument.value;
      }
      throw new NotLiteral();
    case 'TemplateLiteral':
      if (node.expressions.length === 0 && node.quasis.length === 1 && typeof node.quasis[0].value.cooked === 'string') {
        return node.quasis[0].value.cooked;
      }
      throw new NotLiteral();
    case 'ArrayExpression':
      return node.elements.map(element => {
        if (element === null || element.type === 'SpreadElement') {
          throw new NotLiteral();
        }
        return evaluate(element);
      });
    case 'ObjectExpression': {
      const result = {};
      for (const property of node.properties) {
        if (property.type !== 'Property' || property.computed || property.kind !== 'init' || property.method) {
          throw new NotLiteral();
        }
        let key;
        if (property.key.type === 'Identifier') {
          key = property.key.name;
        } else if (property.key.type === 'Literal' && ['string', 'number'].includes(typeof property.key.value)) {
          key = String(property.key.value);
        } else {
          throw new NotLiteral();
        }
        if (key === '__proto__') {
          throw new NotLiteral();
        }
        result[key] = evaluate(property.value);
      }
      return result;
    }
    default:
      throw new NotLiteral();
  }
}

//The top-level `const x = { ... }` objects of a block as declarations text: { text } or { reason } when the block is not
//made of literals only (the reason never quotes the block)
export function literalDeclarations(block, allowedNames) {
  let ast;
  try {
    ast = parseBlock(block);
  } catch (error) {
    return { reason: error.message };
  }
  //The generated declarations would leave such a statement out, so the check would say nothing about the real file
  if (!onlyObjects(ast)) {
    return { reason: 'the block has more than `const name = { ... }` declarations' };
  }
  const declarations = [];
  for (const { name, init } of topLevelObjects(ast)) {
    //Only the objects the repository's own block declares are written: a name that a device adds is not generated
    if (!allowedNames || allowedNames.has(name)) {
      try {
        declarations.push(`const ${name} = ${jsonText(evaluate(init))};`);
      } catch (error) {
        if (error instanceof NotLiteral) {
          return { reason: `a value in the ${name} object is not a plain literal` };
        }
        throw error;
      }
    }
  }
  return declarations.length ? { text: declarations.join('\n') } : { reason: 'the block has no object to check' };
}

//Names of the top-level `const x = { ... }` objects of a block (the one of the repository, so no size pre-scan)
function objectNames(block) {
  return new Set(topLevelObjects(parseAst(block)).map(object => object.name));
}

//Boots code (a copy of dist/<name>.js with the generated declarations) in the mock and returns what it logged at start:
//{ warnings: [text], errors: [text] }. The texts are raw: the caller makes them one safe line
async function runPreflight({ name, code, profile }) {
  const simulator = await import('../simulator/run.js');
  try {
    const found = { warnings: [], errors: [] };
    try {
      const { mock, clock } = await simulator.bootMacro({ name, source: code, profile });
      await mock.loaded;
      await clock.advance(START_MS);
      for (const { level, args } of mock.logs) {
        if (level === 'warn' || level === 'error') {
          const first = args[0];
          const message = typeof first === 'string' ? first : first?.Message;
          (level === 'error' ? found.errors : found.warnings).push(typeof message === 'string' ? message : `a ${level} without a message`);
        }
      }
      if (mock.unhandled.length) {
        found.errors.push('an error was not handled at start');
      }
    } catch (error) {
      found.errors.push(`the macro did not start in the test mock (${error?.name ?? 'Error'})`);
    }
    found.warnings = [...new Set(found.warnings)];
    found.errors = [...new Set(found.errors)];
    return found;
  } finally {
    simulator.cleanupAll();
  }
}

//Checks the configuration block that will be sent without running it (see the top of this file); the result is in entry.preflight
export async function preflightEntry(entry, options) {
  const { name } = entry;
  const block = findBlock(entry.content);
  const fresh = findBlock(entry.dist);
  if (!block || !fresh) {
    return;
  }
  try {
    const literal = literalDeclarations(block.body, objectNames(fresh.body));
    if (literal.reason) {
      entry.preflight = 'not checkable';
      entry.warnings.push(`preflight: the configuration of ${name} cannot be checked (${literal.reason}); it is never executed`);
      blockNotCheckable(entry, options);
      return;
    }
    //The repository's own bundle with the generated declarations in place of its default block
    const code = entry.dist.slice(0, fresh.bodyStart) + literal.text + '\n' + entry.dist.slice(fresh.bodyEnd);
    const found = await runPreflight({ name, code, profile: options.profile ?? 'room55' });
    const parts = [];
    if (found.errors.length) {
      parts.push(plural(found.errors.length, 'error'));
    }
    if (found.warnings.length) {
      parts.push(plural(found.warnings.length, 'warning'));
    }
    entry.preflight = parts.length ? parts.join(', ') : 'ok';
    const redacted = text => oneLine(redactMessage(text));
    entry.redacted = found.errors.length + found.warnings.length > 0;
    for (const text of found.errors) {
      entry.warnings.push(`preflight error in ${name}: ${redacted(text)}`);
    }
    for (const text of found.warnings) {
      entry.warnings.push(`preflight warning in ${name}: ${redacted(text)}`);
    }
    if (options.strict && found.errors.length) {
      Object.assign(entry, { action: 'blocked', reason: `preflight found ${plural(found.errors.length, 'error')} (--strict): ${found.errors.map(redacted).join('; ')}` });
    }
  } catch (error) {
    entry.preflight = 'not checkable';
    entry.warnings.push(`preflight: ${name} could not be checked (${oneLine(error?.message ?? 'error')})`);
    blockNotCheckable(entry, options);
  }
}

//--strict: a configuration that the preflight cannot check is not sent
function blockNotCheckable(entry, options) {
  if (options.strict) {
    Object.assign(entry, { action: 'blocked', reason: 'the configuration cannot be checked by the preflight (--strict)' });
  }
}
