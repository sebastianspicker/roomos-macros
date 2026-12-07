// contractChecks, assertContract and assertNoPanelResave of test/support/contract.js; forbiddenApis of the same file
import { test, afterEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { forbiddenApis, contractChecks, assertContract, assertNoPanelResave } from './contract.js';
import { restartMacro, cleanupAll } from './macro-harness.js';
import { bootFixture as boot, fixtureSource, FIXTURE_PANEL as PANEL } from './fixture.js';

afterEach(cleanupAll);
after(cleanupAll);


test('forbiddenApis finds APIs missing on RoomOS and ignores comments and strings', () => {
  const code = [
    'const a = Object.hasOwn(x, "y");',
    '// structuredClone(x) in a comment',
    'const s = "list.at(0) in a string";',
    'const b = list.at(0) + text.replaceAll("a", "b");',
    'const ok = Object.hasOwnProperty.call(x, "y") + MyWeakRef;',
    '/* Promise.any(\n x) */',
    'const c = new WeakRef(x), d = [].toSorted();'
  ].join('\n');
  const found = forbiddenApis(code).map(({ api, line }) => `${api}@${line}`).sort();
  assert.deepEqual(found, ['.at(@4', '.replaceAll(@4', '.toSorted(@8', 'Object.hasOwn@1', 'WeakRef@8'].sort());
});

test('assertNoPanelResave detects a panel saved again with the same XML', async () => {
  const source = `await xapi.Command.UserInterface.Extensions.Panel.Save({ PanelId: 'fx_panel' }, ${JSON.stringify(PANEL)});`;
  const first = await boot(source);
  const second = await restartMacro(first, { source: fixtureSource(source) });
  assert.throws(() => assertNoPanelResave(first.mock, second.mock), /saved again/);
});

// --- Contract helpers --------------------------------------------------------------------------------------------------
test('contract: clean macro passes, problems are listed', async () => {
  const clean = await boot(`
    await xapi.Command.UserInterface.Extensions.Panel.Save({ PanelId: 'fx_panel' }, ${JSON.stringify(PANEL.replace('fx_w1', 'fx_widget'))});
    await xapi.Command.UserInterface.Extensions.Widget.SetValue({ WidgetId: 'fx_widget', Value: '1' });
  `);
  assertContract(clean.mock, { prefix: 'fx_' });
  assert.match(contractChecks(clean.mock, { prefix: 'other_' }).join('\n'), /PanelId fx_panel does not start with other_/);

  const bad = await boot(`
    await xapi.Command.UserInterface.Extensions.Panel.Save({ PanelId: 'fx_panel' }, ${JSON.stringify(PANEL)});
    await xapi.Command.UserInterface.Extensions.Widget.SetValue({ WidgetId: 'fx_w1', Value: '1' });
    await xapi.Command.UserInterface.Extensions.Widget.SetValue({ WidgetId: 'fx_missing', Value: '1' }).catch(() => {});
    console.warn('careful');
    console.error('allowed one');
  `);
  const problems = contractChecks(bad.mock, { prefix: 'fx_', allowLogs: [/allowed/] });
  assert.equal(problems.length, 2, problems.join('\n'));
  assert.match(problems.join('\n'), /fx_missing is not in any saved panel/);
  assert.match(problems.join('\n'), /unexpected log: warn: careful/);
  assert.throws(() => assertContract(bad.mock, { prefix: 'fx_' }), /contract violations/);
});
