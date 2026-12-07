import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../../scripts/simulator/loader.js';
import { createMock } from '../../scripts/simulator/xapiMock.js';
import { captureConsole } from './helpers.js';

const { createStepFlow } = await import('../../macros/shared/stepFlow.js');

const log = { info() {}, warn() {}, error() {} };

test('a late display failure of an earlier flow does not stop the current flow', async () => {
  globalThis.__xapi = createMock({});
  let stops = 0;
  const flow = createStepFlow({ ids: { prompt: 'p', code: 'c' }, what: 'test', timeoutMs: () => 60000, onStop: () => { stops++; }, log });
  flow.begin();
  flow.enter('prompt');
  let fail;
  const old = flow.show(flow.idOf('prompt'), () => new Promise((resolve, reject) => { fail = reject; }));
  // The user taps again: a new flow shows its prompt
  flow.begin();
  flow.enter('prompt');
  const stopsBefore = stops;
  const console = captureConsole();
  try {
    fail(new Error('Display failed'));
    await old;
  } finally {
    console.restore();
  }
  assert.equal(flow.step, 'prompt');
  assert.equal(stops, stopsBefore);
  flow.stop();
});

test('a display failure of the current step stops the flow', async () => {
  globalThis.__xapi = createMock({});
  const flow = createStepFlow({ ids: { prompt: 'p' }, what: 'test', timeoutMs: () => 60000, onStop() {}, log });
  flow.begin();
  flow.enter('prompt');
  const console = captureConsole();
  try {
    await flow.show(flow.idOf('prompt'), () => Promise.reject(new Error('Display failed')));
  } finally {
    console.restore();
  }
  assert.equal(flow.step, 'idle');
});
