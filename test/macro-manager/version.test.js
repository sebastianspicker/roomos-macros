import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import '../../scripts/simulator/loader.js';
import { boot, cleanupAll, openReady, sizeId, unescapedLogs, MARKER, STORAGE_NAME, advance } from './helpers.js';

afterEach(cleanupAll);

const { readMacros } = await import('../../macros/shared/macros.js');
const device = await import('../../macros/macro-manager/device.js');

const banner = (name, version, rest = '') => `/********************************************************\n${name} ${version}\n\nText\n${rest}`;

// Rows, sorted without regard to case: Fake_A 0, Fake_B 1, Fake_C 2, Macro_Manager 3, Macro_Manager_Storage 4, USB_Mode_Version_2 5
test('a row shows the version in front of the size when the macro has one', async () => {
  const run = await boot({
    macros: {
      Fake_A: banner('Fake_A', '1-2-0', 'a'.repeat(1024 - 80)),
      Fake_B: 'b'.repeat(1536),
      Fake_C: banner('Fake_C', '12-0-3', `/* ${MARKER} */`)
    }
  });
  await openReady(run);
  const { widgets } = run.mock;
  assert.match(widgets.get(sizeId(0)), /^1-2-0 · \d\.\d KB$/);
  assert.equal(widgets.get(sizeId(1)), '1.5 KB', 'no version: as before');
  assert.match(widgets.get(sizeId(2)), /^12-0-3 · 0\.\d KB$/);
  assert.match(widgets.get(sizeId(4)), /^\d+\.\d KB, on$/, 'a storage macro has no banner');
});

test('rows without a toggle show the version, the size and the state', async () => {
  const run = await boot({ macros: { Macro_Manager: banner('Macro_Manager', '1-1-0') } });
  await openReady(run);
  //Row 4: after the switchable macros and the protected USB_Mode_Version_2
  assert.match(run.mock.widgets.get(sizeId(4)), /^1-1-0 · \d+\.\d KB, on$/);
});

test('German: the decimal comma, the version stays', async () => {
  const run = await boot({ config: { 'UserInterface Language': 'German' }, macros: { Fake_B: banner('Fake_B', '2-0-0', 'b'.repeat(1536 - 60)) } });
  await openReady(run);
  assert.match(run.mock.widgets.get(sizeId(1)), /^2-0-0 · 1,\d KB$/);
});

test('a size that cannot be read has no version either, the row says so', async () => {
  const run = await boot({ macros: { Fake_C: banner('Fake_C', '1-0-0') } });
  run.mock.noContent = new Set(['Fake_C']);
  await openReady(run);
  assert.equal(run.mock.widgets.get(sizeId(2)), '?');
});

test('the content never reaches a log: readMacros returns names, sizes, versions and states only', async () => {
  const run = await boot({ macros: { Fake_A: banner('Fake_A', '1-0-0', `/* ${MARKER} */`) } });
  await openReady(run);
  assert.ok(!unescapedLogs(run.mock).includes(MARKER));
  assert.ok(!JSON.stringify([...run.mock.widgets]).includes(MARKER));
  assert.ok(!(run.mock.macros.get(STORAGE_NAME) ?? '').includes(MARKER));
  await advance(run, 100);
  //the shared reader on the same device
  const macros = await readMacros();
  const fake = macros.find((macro) => macro.name === 'Fake_A');
  assert.deepEqual(Object.keys(fake).sort(), ['active', 'bytes', 'name', 'version']);
  assert.equal(fake.version, '1-0-0');
  assert.equal(JSON.stringify(macros).includes(MARKER), false);
});

test('Macro_Manager still exports the helpers that moved to shared/macros.js', () => {
  for (const name of ['safeName', 'listMacros', 'readMacros', 'summarize', 'formatKb']) {
    assert.equal(typeof device[name], 'function', name);
  }
  assert.equal(device.readMacros, readMacros);
});
