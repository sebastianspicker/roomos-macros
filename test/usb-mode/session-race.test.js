import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  boot, cleanup, until, quiesce, settle, click, usbState, storedBoot, timers, logged, alertTitles,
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

// ---- while the start still checks whether a call runs ----

// The number of calls is read only when release() was called
const heldCalls = () => {
  const gate = { reads: 0 };
  const open = new Promise((resolve) => { gate.release = resolve; });
  gate.prepare = (mock) => {
    const original = mock.Status;
    const count = { get: () => { gate.reads++; return open.then(() => '0'); }, on: () => () => {} };
    mock.Status = new Proxy(original, {
      get: (target, prop) => (prop !== 'SystemUnit' ? target[prop] : new Proxy(target.SystemUnit, {
        get: (unit, name) => (name === 'State' ? { NumberOfActiveCalls: count, NumberOfInProgressCalls: count } : unit[name])
      }))
    });
  };
  return gate;
};

test('USB mode that ends before it has begun leaves the room as it is', T, async () => {
  const gate = heldCalls();
  //changed since the last session, whose defaults are still stored
  const config = { 'Audio Output Line 1 Mode': 'On', 'Audio Output Line 1 OutputType': 'Loudspeaker' };
  const mock = await boot({ ...storedBoot(false), config, prepare: gate.prepare });
  await settle(mock);
  const [sets, mark] = [mock.configLog.length, mock.commands.length];
  click(mock, ENABLE);
  await until(() => gate.reads > 0, { message: 'the calls are read' });
  mock.emit('Standby State', 'Standby');
  await quiesce(mock);
  gate.release();
  await quiesce(mock);
  assert.deepEqual(mock.configLog.slice(sets), []);
  assert.deepEqual(mock.commands.slice(mark).filter((c) => /donotdisturb|selfview|microphones/.test(c.key)), []);
  assert.equal(usbState(mock), false);
  //the next start works as usual
  click(mock, ENABLE);
  await until(() => usbState(mock) === true, { message: 'USB mode on' });
  await quiesce(mock);
});

test('privacy that is switched on while the start still checks refuses it', T, async () => {
  const gate = heldCalls();
  const mock = await boot({ ...storedBoot(false), prepare: gate.prepare });
  await settle(mock);
  click(mock, ENABLE);
  await until(() => gate.reads > 0, { message: 'the calls are read' });
  mock.emit('Message Send', { Text: JSON.stringify({ v: 1, from: 'Soft_Mute', topic: 'privacy/state', data: { active: true } }) });
  await quiesce(mock);
  gate.release();
  await until(() => alertTitles(mock).includes('Privacy is on'), { message: 'privacy alert' });
  await quiesce(mock);
  assert.equal(usbState(mock), false);
  assert.equal(mock.commandsOf('audio microphones unmute').length, 0);
});
