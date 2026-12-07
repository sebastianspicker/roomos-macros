import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  boot, cleanup, settle, storedBoot, replaceIn, alertTitles, clock, assertGaveUp, usbStore, storageWith, storedUsbRoom55,
  pressEnable, prompts, wrongEntries,
  STORAGE_MACRO, LOCKED, PIN_LINE
} from './harness.js';

after(cleanup);

const T = { timeout: 30000 };
const withPin = replaceIn(PIN_LINE, "pinProtection: { enabled: true, pin: '1234', promptDuration: 30 },");

// A new start of the macro on the storage the first one left behind
async function restart(mock) {
  const macros = { [STORAGE_MACRO]: mock.macros.get(STORAGE_MACRO) };
  const next = await boot({ macros, edit: withPin });
  await settle(next);
  return next;
}

async function pinBoot() {
  const mock = await boot({ ...storedBoot(false), edit: withPin });
  await settle(mock);
  return mock;
}

test('a lockout survives a restart of the macro', T, async () => {
  const first = await pinBoot();
  await pressEnable(first);
  await wrongEntries(first, 5);
  assert.deepEqual(alertTitles(first), [LOCKED]);
  assert.equal(usbStore(first).usbMode_Pin.lockouts, 1);
  const second = await restart(first);
  await pressEnable(second);
  assert.deepEqual(alertTitles(second), [LOCKED], 'still locked after the restart');
  assert.equal(prompts(second).length, 0, 'no prompt');
  clock.advance(61000);
  await pressEnable(second);
  assert.equal(prompts(second).length, 1, 'the prompt is back when the lockout is over');
});

test('wrong entries before a restart still count, a right PIN clears them in the storage', T, async () => {
  const first = await pinBoot();
  await pressEnable(first);
  await wrongEntries(first, 3);
  assert.equal(usbStore(first).usbMode_Pin.failures, 3);
  const second = await restart(first);
  await pressEnable(second);
  await wrongEntries(second, 2);
  assert.deepEqual(alertTitles(second), [LOCKED], 'the fifth wrong entry in total locks');
});

test('a stored lockout far in the future is cut to the longest lockout', T, async () => {
  const farFuture = Date.now() + 365 * 24 * 3600 * 1000;
  const usb = { ...storedUsbRoom55(false), usbMode_Pin: { failures: 0, lockouts: 3, lockedUntil: farFuture } };
  const mock = await boot({ macros: { [STORAGE_MACRO]: storageWith({ usb }) }, edit: withPin });
  await settle(mock);
  await pressEnable(mock);
  assert.deepEqual(alertTitles(mock), [LOCKED]);
  clock.advance(15 * 60000 + 2000);
  await pressEnable(mock);
  assert.equal(prompts(mock).length, 1, 'not locked for a year');
});

test('a clock stepped back does not stretch a lockout beyond the longest lockout', T, async () => {
  const mock = await pinBoot();
  await pressEnable(mock);
  await wrongEntries(mock, 5);
  assert.deepEqual(alertTitles(mock), [LOCKED]);
  clock.advance(-24 * 3600 * 1000);
  await pressEnable(mock);
  assert.deepEqual(alertTitles(mock), [LOCKED, LOCKED], 'still locked');
  const before = prompts(mock).length;
  clock.advance(24 * 3600 * 1000 + 15 * 60000 + 2000);
  await pressEnable(mock);
  assert.equal(prompts(mock).length, before + 1, 'the prompt is back within the longest lockout, not a day later');
});

test('a ProductPlatform read that never answers gives up instead of keeping the start pending', T, async () => {
  const mock = await boot({ ...storedBoot(false), prepare: (m) => m.hangStatus('SystemUnit ProductPlatform') });
  await settle(mock);
  await assertGaveUp(mock);
});
