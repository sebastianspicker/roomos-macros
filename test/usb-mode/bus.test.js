import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  boot, cleanup, until, quiesce, settle, click, usbState, storedBoot, assertNoUnexpectedLogs, alertTitles, ENABLE, DISABLE, MACRO_NAME
} from './harness.js';

after(cleanup);

const T = { timeout: 30000 };
const TOPIC = 'usb-mode/state';

// The USB mode mock accepts Message Send without an event: this boot hook records the messages for this test
// and delivers each as a Message Send event, like the device does.
// mode 'reject': Message Send rejects, 'throw': it throws synchronously
const withMessageSend = (mode = 'ok') => (mock) => {
  const sent = [];
  const configAt = [];
  const original = mock.Command;
  mock.Command = new Proxy(original, {
    get(target, prop, receiver) {
      if (prop === 'Message') {
        return {
          Send: (args) => {
            mock.activity++;
            if (mode === 'throw') throw new Error('Message Send blew up');
            if (mode === 'reject') return Promise.reject(new Error('Message Send rejected'));
            sent.push(JSON.parse(args.Text));
            configAt.push(mock.configLog.length);
            setImmediate(() => mock.emit('Message Send', { Text: args.Text }));
            return Promise.resolve({});
          }
        };
      }
      return Reflect.get(target, prop, receiver);
    }
  });
  mock.sent = sent;
  mock.sentConfigAt = configAt;
};

const states = (mock) => mock.sent.filter((m) => m.topic === TOPIC);

test('starting and stopping USB mode publishes its state as a v1 envelope', T, async () => {
  const mock = await boot({ ...storedBoot(false), prepare: withMessageSend() });
  await settle(mock);
  //the bus starts once in recoverUi() and publishes the state it set (the startBus() at the end of init() has no effect)
  assert.deepEqual(states(mock), [
    { v: 1, from: MACRO_NAME, topic: TOPIC, data: { active: false } }
  ], 'the state is published once at the start');

  click(mock, ENABLE);
  await until(() => usbState(mock) === true, { message: 'USB mode on' });
  await quiesce(mock);
  assert.deepEqual(states(mock).map((m) => m.data), [{ active: false }, { active: true }]);

  click(mock, DISABLE);
  await until(() => usbState(mock) === false, { message: 'USB mode off' });
  await quiesce(mock);
  const messages = states(mock);
  assert.deepEqual(messages.map((m) => m.data), [{ active: false }, { active: true }, { active: false }]);
  assert.deepEqual(messages[2], { v: 1, from: MACRO_NAME, topic: TOPIC, data: { active: false } });
  assertNoUnexpectedLogs(mock);
});

test('a query from another macro for usb-mode/state is answered', T, async () => {
  const mock = await boot({ ...storedBoot(true), status: { 'Conference Presentation LocalInstance': [{ Source: '2' }] }, config: {
    'Video Monitors': 'Dual', 'Audio Output Line 1 Mode': 'On', 'Audio Output Line 1 OutputType': 'Microphone',
    'Audio Output HDMI 2 Mode': 'Off', 'UserInterface Features HideAll': 'True'
  }, prepare: withMessageSend() });
  await settle(mock);
  assert.equal(usbState(mock), true, 'USB mode resumed after the restart');
  const before = states(mock).length;
  assert.deepEqual(states(mock)[before - 1].data, { active: true });

  mock.emit('Message Send', { Text: JSON.stringify({ v: 1, from: 'Room_Reset', topic: '$query', data: { topic: TOPIC } }) });
  await quiesce(mock);
  const after = states(mock);
  assert.equal(after.length, before + 1, 'one answer');
  assert.deepEqual(after[after.length - 1], { v: 1, from: MACRO_NAME, topic: TOPIC, data: { active: true } });
  assert.deepEqual(mock.sent.filter((m) => m.topic === '$query').map((m) => m.data.topic), ['privacy/state'], 'the macro asks only for the privacy state');
});

// ---- failures of the bus never harm USB mode ----

const unhandled = [];
const onUnhandled = (reason) => unhandled.push(reason);
process.on('unhandledRejection', onUnhandled);
after(() => process.off('unhandledRejection', onUnhandled));

for (const mode of ['reject', 'throw']) {
  test(`Message Send ${mode === 'reject' ? 'rejecting' : 'throwing'}: USB mode still enables and disables, a warning is logged, nothing is left unhandled`, T, async () => {
    unhandled.length = 0;
    const mock = await boot({ ...storedBoot(false), prepare: withMessageSend(mode) });
    await settle(mock);
    click(mock, ENABLE);
    await until(() => usbState(mock) === true, { message: 'USB mode on' });
    await quiesce(mock);
    assert.equal(mock.getConfig('Video Monitors'), 'Dual');
    click(mock, DISABLE);
    await until(() => usbState(mock) === false, { message: 'USB mode off' });
    await quiesce(mock);
    assert.equal(mock.getConfig('Video Monitors'), 'Single');
    const warned = mock.logs.filter((l) => l.level === 'warn' && JSON.stringify(l.args).includes('could not be sent'));
    assert.ok(warned.length >= 3, 'every failed message is a warning');
    assert.deepEqual(unhandled, []);
    assertNoUnexpectedLogs(mock, ['could not be sent']);
  });
}

test('a failed saveDefaults publishes true and then false', T, async () => {
  const mock = await boot({ ...storedBoot(false), prepare: withMessageSend() });
  await settle(mock);
  mock.failCommand('macros macro get', new Error('device busy'), { times: 1, match: (args) => args?.Content === 'True' });
  click(mock, ENABLE);
  await until(() => alertTitles(mock).length === 1, { message: 'storage alert' });
  await quiesce(mock);
  assert.deepEqual(states(mock).map((m) => m.data).slice(-2), [{ active: true }, { active: false }]);
  assert.equal(usbState(mock), false);
});

test('init failing: the bus starts anyway, the fail-safe still gets the error and publishes false', T, async () => {
  const mock = await boot({ ...storedBoot(false), prepare: (m) => { withMessageSend()(m); m.failStatus('SystemUnit ProductPlatform'); } });
  await until(() => alertTitles(mock).length === 1, { message: 'admin alert' });
  await quiesce(mock);
  assert.ok(mock.logs.some((l) => l.level === 'error' && JSON.stringify(l.args).includes('(init)')), 'failSafe got the reason');
  assert.deepEqual(states(mock).map((m) => m.data), [{ active: false }, { active: false }], 'the retained state and the one of failSafe');
  mock.emit('Message Send', { Text: JSON.stringify({ v: 1, from: 'Room_Reset', topic: '$query', data: { topic: TOPIC } }) });
  await quiesce(mock);
  assert.equal(states(mock).length, 3, 'queries are answered');
});

test('after a restart with USB mode on, active:true is published before any restore command', T, async () => {
  // No USB configuration is left on the device, so resuming ends USB mode with a restore
  const mock = await boot({ ...storedBoot(true), prepare: withMessageSend() });
  await settle(mock);
  const firstTrue = mock.sent.findIndex((m) => m.topic === TOPIC && m.data.active === true);
  assert.ok(firstTrue >= 0, 'active:true was published');
  assert.equal(mock.sentConfigAt[firstTrue], 0, 'before the first configuration change of the restore');
  assert.ok(mock.configLog.length > 0, 'the restore ran');
  assert.deepEqual(states(mock).at(-1).data, { active: false });
});

test('Enable is refused with an alert while Soft_Mute privacy mode is on, and works once it is off', T, async () => {
  const mock = await boot({ ...storedBoot(false), prepare: withMessageSend() });
  await settle(mock);
  const privacy = (active) => mock.emit('Message Send', { Text: JSON.stringify({ v: 1, from: 'Soft_Mute', topic: 'privacy/state', data: { active } }) });
  privacy(true);
  await settle(mock);
  click(mock, ENABLE);
  await until(() => alertTitles(mock).includes('Privacy Mode Is On'), { message: 'privacy alert' });
  await quiesce(mock);
  assert.equal(usbState(mock), false);
  assert.equal(mock.commandsOf('audio microphones unmute').length, 0, 'nothing of USB mode was applied');
  privacy(false);
  await settle(mock);
  click(mock, ENABLE);
  await until(() => usbState(mock) === true, { message: 'USB mode on' });
});
