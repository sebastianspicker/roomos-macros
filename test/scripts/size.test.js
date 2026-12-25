// The size report (npm run size): the current tree is within the budgets, a fake input over a budget fails
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sizeReport, main } from '../../scripts/size.js';
import { BUNDLE_BUDGET_KB, COLLECTION_BUDGET_KB } from '../../scripts/collection.js';

const modules = (...sizes) => sizes.map((bytes, index) => ({ id: `macros/m${index}.js`, bytes }));

test('size report: within the budgets it is ok and lists the five largest modules', () => {
  const report = sizeReport({ macros: [{ name: 'A', bytes: 100 * 1024, modules: modules(1, 7000, 3, 9000, 5, 2000, 8000) }] });
  assert.equal(report.ok, true);
  assert.equal(report.total, 100 * 1024);
  assert.equal(report.lines.filter(line => /^ {4}/.test(line)).length, 5);
  assert.match(report.lines[1], /9\.0 KB|8\.8 KB/);
  assert.equal(report.lines.at(-1), `Total dist: 100.0 KB of ${COLLECTION_BUDGET_KB} KB`);
});

test('size report: a macro over its budget or a total over its budget fails', () => {
  const over = sizeReport({ macros: [{ name: 'Big', bytes: BUNDLE_BUDGET_KB * 1024 + 1, modules: modules(10) }] });
  assert.equal(over.ok, false);
  assert.equal(over.problems[0], `Big is ${BUNDLE_BUDGET_KB}.0 KB, over the budget of ${BUNDLE_BUDGET_KB} KB`);
  assert.match(over.lines[0], /OVER BUDGET/);
  const many = Array.from({ length: 15 }, (_, index) => ({ name: `M${index}`, bytes: 120 * 1024, modules: [] }));
  const total = sizeReport({ macros: many });
  assert.equal(total.ok, false);
  assert.equal(total.problems.join('\n'), `dist is 1800.0 KB in total, over the budget of ${COLLECTION_BUDGET_KB} KB`);
});

test('size report: the current tree passes', async () => {
  const lines = [];
  const errors = [];
  assert.equal(await main(line => lines.push(line), line => errors.push(line)), 0, errors.join('\n'));
  assert.match(lines.at(-1), /^Total dist: /);
});
