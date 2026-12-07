import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  boot, cleanup, until, quiesce, settle, click, usbState, storedBoot, timers, logged,
  ENABLE, DISABLE
} from './harness.js';

after(cleanup);

const T = { timeout: 30000 };
const LIST = 'userinterface extensions list';
const GIVE_UP_TICKS = 240; // 120 s of the transition queue in ticks of 500 ms

// Enable (session 1) hangs in saveDefaults (the panel list has no timeout of its own); the queue gives up after 120 s
async function hungEnable() {
  const mock = await boot(storedBoot(false));
  await settle(mock);
  const hold = mock.hold(LIST);
  timers.hold(500);
  click(mock, ENABLE);
  await until(() => hold.arrivals === 1, { message: 'saveDefaults waits for the panel list' });
  for (let i = 0; i < GIVE_UP_TICKS; i++) await timers.step(mock);
  await until(() => logged(mock, 'error', 'Enabling USB mode failed'), { message: 'the queue gave up' });
  // The transitions that follow run on normal timers; the ticks still held are never fired
  timers.holding = undefined;
  return { mock, hold };
}

test('a late storage failure of an earlier Enable does not switch off the state of the newer one', T, async () => {
  const { mock, hold } = await hungEnable();
  click(mock, DISABLE); // standby or Disable while session 1 hangs
  click(mock, ENABLE); // session 2
  mock.failCommand('macros macro save', new Error('storage down'), { times: 3, match: (args, body) => String(body).includes('usbMode_Defaults') });
  hold.release();
  await until(() => usbState(mock) === true, { message: 'session 2 is on' });
  await quiesce(mock);
  click(mock, DISABLE);
  await until(() => usbState(mock) === false, { message: 'Disable still works' });
});

test('an Enable that the queue gave up on does not apply USB mode when its storage call finishes later', T, async () => {
  const { mock, hold } = await hungEnable();
  click(mock, DISABLE);
  hold.release();
  await quiesce(mock);
  assert.equal(mock.commandsOf('presentation start').length, 0, 'no presentation started');
  assert.equal(mock.getConfig('Video Monitors'), 'Single', 'room configuration untouched');
  assert.equal(usbState(mock), false);
});
