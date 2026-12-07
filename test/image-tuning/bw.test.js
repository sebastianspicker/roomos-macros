import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { boot, restart, cleanupAll, spin, toggle, click, open, writes, shown, entryOf, hasWidget, W, P } from './helpers.js';

afterEach(cleanupAll);

test('black and white on keeps the saturation and writes the minimum, off writes it back and drops it', async () => {
  const run = await boot({ profile: 'deskPro' });
  await toggle(run, W.bw, true);
  assert.deepEqual(writes(run.mock), [[P.saturation, -20]]);
  assert.equal(entryOf(run.mock)['bw.1'], 0);
  assert.equal(shown(run.mock, W.bw), 'on');
  assert.equal(shown(run.mock, W.saturation), '-20');
  await toggle(run, W.bw, false);
  assert.deepEqual(writes(run.mock), [[P.saturation, -20], [P.saturation, 0]]);
  assert.equal(entryOf(run.mock)['bw.1'], null);
  assert.equal(shown(run.mock, W.bw), 'off');
});

test('the saturation before black and white survives a restart', async () => {
  const first = await boot({ profile: 'deskPro', config: { [P.saturation]: 7 } });
  await toggle(first, W.bw, true);
  const second = await restart(first);
  assert.equal(shown(second.mock, W.bw), 'on');
  await toggle(second, W.bw, false);
  assert.deepEqual(writes(second.mock), [[P.saturation, 7]]);
});

test('the saturation spinner ends black and white and drops the stored value', async () => {
  const run = await boot({ profile: 'deskPro' });
  await toggle(run, W.bw, true);
  await spin(run, W.saturation);
  assert.deepEqual(writes(run.mock), [[P.saturation, -20], [P.saturation, -19]]);
  assert.equal(entryOf(run.mock)['bw.1'], null);
  assert.equal(shown(run.mock, W.bw), 'off');
});

test('black and white off without a stored value uses the baseline, else the middle of the range', async () => {
  const run = await boot({ profile: 'deskPro', config: { [P.saturation]: 12 } });
  run.mock.setConfig(P.saturation, -20);
  await open(run);
  assert.equal(shown(run.mock, W.bw), 'on');
  await toggle(run, W.bw, false);
  assert.deepEqual(writes(run.mock), [[P.saturation, 12]]);

  const grey = await boot({ profile: 'deskPro', config: { [P.saturation]: -20 } });
  assert.equal(shown(grey.mock, W.bw), 'on');
  await toggle(grey, W.bw, false);
  assert.deepEqual(writes(grey.mock), [[P.saturation, 0]], 'the baseline is the minimum, so the middle');
});

test('the reset drops the memory of black and white', async () => {
  const run = await boot({ profile: 'deskPro' });
  await toggle(run, W.bw, true);
  await click(run, W.reset);
  assert.deepEqual(writes(run.mock), [[P.saturation, -20], [P.saturation, 0]]);
  assert.equal(entryOf(run.mock)['bw.1'], null);
  assert.equal(shown(run.mock, W.bw), 'off');
});

test('no black and white row where the saturation is not an Integer or missing (Room 55)', async () => {
  const { mock } = await boot();
  assert.equal(hasWidget(mock, W.bw), false);
});
