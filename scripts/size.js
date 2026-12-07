//Size report of the bundled macros (npm run size): per macro the bundle size against the budget of one macro and the five largest
//modules in it, and the total against the budget of the whole collection. Exit 1 when a macro or the total is over its budget.
//The bundles are built in memory the way scripts/build.js builds them (nothing is written)
import path from 'node:path';
import { MACROS, BUNDLE_BUDGET_KB, COLLECTION_BUDGET_KB } from './collection.js';
import { bundle } from './bundle.js';
import { root } from './paths.js';
import { kb } from './format.js';
import { isMain } from './cli.js';

const TOP_MODULES = 5;

//Pure: macros is [{ name, bytes, modules: [{ id, bytes }] }]
//Returns { ok, lines, problems, total }
export function sizeReport({ macros, bundleBudgetKb = BUNDLE_BUDGET_KB, totalBudgetKb = COLLECTION_BUDGET_KB }) {
  const lines = [];
  const problems = [];
  const width = Math.max(0, ...macros.map(macro => macro.name.length));
  for (const macro of macros) {
    const over = macro.bytes > bundleBudgetKb * 1024;
    lines.push(`${macro.name.padEnd(width)}  ${kb(macro.bytes).padStart(9)} of ${bundleBudgetKb} KB (${((macro.bytes / (bundleBudgetKb * 1024)) * 100).toFixed(0)}%)${over ? '  OVER BUDGET' : ''}`);
    if (over) {
      problems.push(`${macro.name} is ${kb(macro.bytes)}, over the budget of ${bundleBudgetKb} KB`);
    }
    const largest = [...macro.modules].sort((a, b) => b.bytes - a.bytes || a.id.localeCompare(b.id)).slice(0, TOP_MODULES);
    for (const module of largest) {
      lines.push(`    ${kb(module.bytes).padStart(9)}  ${module.id}`);
    }
  }
  const total = macros.reduce((sum, file) => sum + file.bytes, 0);
  const totalOver = total > totalBudgetKb * 1024;
  lines.push(`Total dist: ${kb(total)} of ${totalBudgetKb} KB${totalOver ? '  OVER BUDGET' : ''}`);
  if (totalOver) {
    problems.push(`dist is ${kb(total)} in total, over the budget of ${totalBudgetKb} KB`);
  }
  return { ok: problems.length === 0, lines, problems, total };
}

async function measure({ name, entry, banner, treeshake }) {
  const { code, modules: rendered } = await bundle({ entry, banner, treeshake });
  const modules = Object.entries(rendered)
    .map(([id, module]) => ({ id: path.relative(root, id).split(path.sep).join('/'), bytes: module.renderedLength }))
    .filter(module => module.bytes > 0);
  return { name, bytes: Buffer.byteLength(code, 'utf8'), modules };
}

export async function main(out = line => process.stdout.write(`${line}\n`), err = line => process.stderr.write(`${line}\n`)) {
  const macros = [];
  for (const macro of MACROS) {
    macros.push(await measure(macro));
  }
  const report = sizeReport({ macros });
  report.lines.forEach(out);
  if (!report.ok) {
    err(`Over budget:\n${report.problems.map(problem => `  ${problem}`).join('\n')}`);
    return 1;
  }
  return 0;
}

if (isMain(import.meta.url)) {
  process.exitCode = await main();
}
