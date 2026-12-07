import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
// Importing the simulator loader registers the hook that resolves 'xapi' to the mock;
// the shared module is imported dynamically afterwards, so the hook is already active when it is resolved
import '../../scripts/simulator/loader.js';
import { createMock } from '../../scripts/simulator/xapiMock.js';

const { normalize, readPath, stepValue, middleOf } = await import('../../macros/shared/valueSpace.js');

const INT = { type: 'Integer', min: 0, max: 20 };
const WIDE = { type: 'Integer', min: -50, max: 50 };
const LIST = { type: 'Literal', values: ['Low', 'Medium', 'High'] };

let mock;
beforeEach(() => {
  mock = createMock({ config: { 'Test Level': '7', 'Test Mode': 'Auto' } });
  globalThis.__xapi = mock;
});

test('normalize keeps a number for an Integer space and a text otherwise, undefined for no value', () => {
  assert.equal(normalize(INT, '12'), 12);
  assert.equal(normalize(INT, 3), 3);
  assert.equal(normalize(INT, 'abc'), undefined);
  assert.equal(normalize(LIST, 'High'), 'High');
  assert.equal(normalize(LIST, 5), '5');
  assert.equal(normalize(undefined, 'On'), 'On');
  for (const empty of [undefined, null, '', '  ']) {
    assert.equal(normalize(INT, empty), undefined);
    assert.equal(normalize(LIST, empty), undefined);
  }
});

test('stepValue: an Integer span up to 40 steps by 1, a wider one by a twentieth (rounded up), both clamped', () => {
  assert.equal(stepValue(INT, 7, 1), 8);
  assert.equal(stepValue(INT, 7, -1), 6);
  assert.equal(stepValue(INT, 20, 1), 20);
  assert.equal(stepValue(INT, 0, -1), 0);
  assert.equal(stepValue({ type: 'Integer', min: 0, max: 40 }, 10, 1), 11);
  assert.equal(stepValue(WIDE, 0, 1), 5);
  assert.equal(stepValue(WIDE, 48, 1), 50);
  assert.equal(stepValue({ type: 'Integer', min: 0, max: 41 }, 0, 1), 3);
  assert.equal(stepValue(INT, undefined, 1), undefined);
  assert.equal(stepValue(INT, '7', 1), undefined);
});

test('stepValue: a Literal goes to the neighbour, clamped at both ends; an unknown value has no step', () => {
  assert.equal(stepValue(LIST, 'Low', 1), 'Medium');
  assert.equal(stepValue(LIST, 'Medium', -1), 'Low');
  assert.equal(stepValue(LIST, 'High', 1), 'High');
  assert.equal(stepValue(LIST, 'Low', -1), 'Low');
  assert.equal(stepValue(LIST, 'Other', 1), undefined);
});

test('middleOf is the rounded middle of an Integer space', () => {
  assert.equal(middleOf(INT), 10);
  assert.equal(middleOf(WIDE), 0);
  assert.equal(middleOf({ type: 'Integer', min: 0, max: 3 }), 2);
});

test('readPath reads the configuration, or calls read() instead when it is given', async () => {
  assert.equal(await readPath('Test Level', 1000), '7');
  let calls = 0;
  assert.equal(await readPath('status:Volume', 1000, () => { calls++; return Promise.resolve('42'); }), '42');
  assert.equal(calls, 1);
  assert.equal(mock.activity, 1, 'only the configuration read reached the device');
});

test('readPath rejects when the read fails', async () => {
  mock.failConfigGet('Test Level', new Error('gone'));
  await assert.rejects(readPath('Test Level', 1000), /gone/);
  await assert.rejects(readPath('x', 1000, () => { throw new Error('bad'); }), /bad/);
});
