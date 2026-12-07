import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { boot, restart, cleanupAll, advance, press, pressWithPin, alerts, configSets, logs, allLogs, failGet, failSet, hangDoc, STORAGE_NAME, MINUTE, W } from './helpers.js';

afterEach(cleanupAll);

const PATH = 'WebEngine RemoteDebugging';
const store = (mock) => mock.getStore(STORAGE_NAME).Settings_Pro;
const values = (mock) => configSets(mock, PATH).map((c) => c.value);

test('turning remote debugging on shows a warning alert and logs the end at warn level', async () => {
  const run = await boot();
  const start = run.clock.now;
  await pressWithPin(run, W.debugging, 'changed', 'on');
  assert.deepEqual(values(run.mock), ['On']);
  assert.equal(alerts(run.mock).length, 1);
  assert.match(alerts(run.mock)[0].args.Title, /Remote debugging is on/);
  assert.match(alerts(run.mock)[0].args.Text, /30 minutes/);
  const warn = logs(run.mock, 'warn').map((l) => JSON.stringify(l.args)).find((line) => /switched on/.test(line));
  assert.ok(warn, 'a warn log');
  const until = store(run.mock).remoteDebuggingUntil;
  assert.ok(until >= start + 30 * MINUTE && until < start + 30 * MINUTE + 1000);
  assert.ok(warn.includes(new Date(until).toISOString()), 'the log shows the end time');
});

test('remote debugging switches itself off after the configured minutes', async () => {
  const run = await boot({ overrides: { remoteDebuggingMinutes: 10 } });
  await pressWithPin(run, W.debugging, 'changed', 'on');
  await advance(run, 9 * MINUTE);
  assert.deepEqual(values(run.mock), ['On']);
  await advance(run, 61 * 1000);
  assert.deepEqual(values(run.mock), ['On', 'Off']);
  assert.equal(run.mock.getConfig(PATH), 'Off');
  assert.equal(store(run.mock).remoteDebuggingUntil, 0);
  await advance(run, 100);
  assert.equal(run.mock.widgets.get(W.debugging), 'off');
  assert.ok(logs(run.mock, 'warn').some((l) => /switched off/.test(JSON.stringify(l.args))));
});

test('the default is 30 minutes', async () => {
  const run = await boot();
  await pressWithPin(run, W.debugging, 'changed', 'on');
  await advance(run, 29 * MINUTE);
  assert.deepEqual(values(run.mock), ['On']);
  await advance(run, 2 * MINUTE);
  assert.deepEqual(values(run.mock), ['On', 'Off']);
});

test('after a restart the stored end still switches it off on time', async () => {
  const first = await boot();
  await pressWithPin(first, W.debugging, 'changed', 'on');
  await advance(first, 10 * MINUTE);
  const second = await restart(first);
  assert.equal(second.mock.getConfig(PATH), 'On');
  assert.deepEqual(configSets(second.mock, PATH).map((c) => c.value), []);
  await advance(second, 15 * MINUTE);
  assert.equal(second.mock.getConfig(PATH), 'On', '25 of 30 minutes are over');
  await advance(second, 6 * MINUTE);
  assert.deepEqual(configSets(second.mock, PATH).map((c) => c.value), ['Off']);
  assert.equal(second.mock.getConfig(PATH), 'Off');
});

test('a restart after the stored end switches it off at once', async () => {
  const first = await boot();
  await pressWithPin(first, W.debugging, 'changed', 'on');
  const later = new Date(first.clock.now + 45 * MINUTE).toISOString();
  const second = await restart(first, { now: later });
  assert.deepEqual(configSets(second.mock, PATH).map((c) => c.value), ['Off']);
  assert.equal(second.mock.getConfig(PATH), 'Off');
});

test('remote debugging that is on at the start without a stored end gets one', async () => {
  const run = await boot({ config: { [PATH]: 'On' }, overrides: { remoteDebuggingMinutes: 20 } });
  assert.equal(run.mock.widgets.get(W.debugging), 'on');
  assert.ok(store(run.mock).remoteDebuggingUntil > run.clock.now);
  await advance(run, 21 * MINUTE);
  assert.deepEqual(values(run.mock), ['Off']);
});

test('remote debugging switched on elsewhere (web interface) is switched off as well', async () => {
  const run = await boot({ overrides: { remoteDebuggingMinutes: 5 } });
  run.mock.setConfig(PATH, 'On');
  await advance(run, 4 * MINUTE);
  assert.deepEqual(values(run.mock), []);
  await advance(run, 2 * MINUTE);
  assert.deepEqual(values(run.mock), ['Off']);
});

test('switching it off by hand ends the countdown', async () => {
  const run = await boot();
  await pressWithPin(run, W.debugging, 'changed', 'on');
  await press(run, W.debugging, 'changed', 'off');
  assert.deepEqual(values(run.mock), ['On', 'Off']);
  assert.equal(store(run.mock).remoteDebuggingUntil, 0);
  await advance(run, 60 * MINUTE);
  assert.deepEqual(values(run.mock), ['On', 'Off'], 'no second Off');
});

test('turning it off elsewhere ends the countdown', async () => {
  const run = await boot();
  await pressWithPin(run, W.debugging, 'changed', 'on');
  run.mock.setConfig(PATH, 'Off');
  await advance(run, 100);
  assert.equal(store(run.mock).remoteDebuggingUntil, 0);
  await advance(run, 60 * MINUTE);
  assert.deepEqual(values(run.mock), ['On']);
});

test('a device that refuses to switch it off is asked again every minute', async () => {
  const run = await boot({ overrides: { remoteDebuggingMinutes: 5 } });
  await pressWithPin(run, W.debugging, 'changed', 'on');
  run.mock.failConfigSet(PATH, new Error('busy'), { times: 2 });
  await advance(run, 5 * MINUTE + 1000);
  assert.equal(run.mock.getConfig(PATH), 'On');
  assert.ok(logs(run.mock, 'error').some((l) => /could not be switched off/.test(JSON.stringify(l.args))));
  await advance(run, 2 * MINUTE + 1000);
  assert.equal(run.mock.getConfig(PATH), 'Off');
});

test('a refused PIN does not switch remote debugging on', async () => {
  const run = await boot();
  await pressWithPin(run, W.debugging, 'changed', 'on', '0000');
  assert.deepEqual(values(run.mock), []);
  assert.equal(store(run.mock).remoteDebuggingUntil, undefined);
  assert.ok(!allLogs(run.mock).includes('0000'));
});

test('a failed switch-on shows an alert and leaves no countdown', async () => {
  const run = await boot();
  run.mock.failConfigSet(PATH);
  await pressWithPin(run, W.debugging, 'changed', 'on');
  assert.equal(alerts(run.mock).length, 1);
  assert.match(alerts(run.mock)[0].args.Text, /could not be switched on/);
  assert.equal(store(run.mock).remoteDebuggingUntil, 0);
  await advance(run, 60 * MINUTE);
  assert.equal(run.mock.getConfig(PATH), 'Off');
});

//*****[Enforcement without the panel, and when the state cannot be read]*****/
const warned = (mock, pattern) => logs(mock, 'warn').some((l) => pattern.test(JSON.stringify(l.args, (_k, v) => (v instanceof Error ? v.message : v))));

test('without a PIN there is no panel, but remote debugging that is on is still switched off after the time', async () => {
  const run = await boot({ overrides: { pin: '', remoteDebuggingMinutes: 10 }, config: { [PATH]: 'On' } });
  assert.equal(run.mock.panelXml.size, 0);
  assert.deepEqual(values(run.mock), []);
  assert.ok(store(run.mock).remoteDebuggingUntil > run.clock.now, 'it has an end');
  await advance(run, 9 * MINUTE);
  assert.deepEqual(values(run.mock), []);
  await advance(run, 2 * MINUTE);
  assert.deepEqual(values(run.mock), ['Off']);
  assert.equal(run.mock.getConfig(PATH), 'Off');
  assert.equal(store(run.mock).remoteDebuggingUntil, 0);
});

test('without a PIN remote debugging that is turned on later (web interface) is switched off as well', async () => {
  const run = await boot({ overrides: { pin: '', remoteDebuggingMinutes: 5 } });
  assert.deepEqual(values(run.mock), []);
  run.mock.setConfig(PATH, 'On');
  await advance(run, 4 * MINUTE);
  assert.deepEqual(values(run.mock), []);
  await advance(run, 2 * MINUTE);
  assert.deepEqual(values(run.mock), ['Off']);
});

test('without a PIN and with remote debugging off nothing is written and nothing is logged as a problem', async () => {
  const run = await boot({ overrides: { pin: '' } });
  await advance(run, 60 * MINUTE);
  assert.deepEqual(values(run.mock), []);
  assert.deepEqual(logs(run.mock, 'error'), []);
});

test('without a PIN a stored end from an earlier start is still honoured', async () => {
  const first = await boot();
  await pressWithPin(first, W.debugging, 'changed', 'on');
  const second = await restart(first, { overrides: { pin: '' }, now: new Date(first.clock.now + 45 * MINUTE).toISOString() });
  assert.deepEqual(configSets(second.mock, PATH).map((c) => c.value), ['Off']);
});

test('remote debugging is limited even when the capability probe found nothing (the probe is not asked first)', async () => {
  const run = await boot({
    prelude: `${hangDoc('/RemoteDebugging/')}${failGet(PATH, 1)}`,
    config: { [PATH]: 'On' },
    overrides: { remoteDebuggingMinutes: 5 }
  });
  await advance(run, 6000);
  assert.ok(!run.mock.allWidgetIds().includes(W.debugging), 'the probe found no row');
  assert.ok(store(run.mock).remoteDebuggingUntil > 0, 'but the end is set');
  await advance(run, 6 * MINUTE);
  assert.deepEqual(values(run.mock), ['Off']);
});

test('a path that the device does not have is left alone and nothing is logged as a problem', async () => {
  const run = await boot({ settings: false });
  assert.deepEqual(logs(run.mock, 'warn'), []);
  assert.deepEqual(logs(run.mock, 'error'), []);
  assert.deepEqual(values(run.mock), []);
});

test('the state cannot be read and an end is stored: it is switched off at once (without calling the countdown over)', async () => {
  const first = await boot();
  await pressWithPin(first, W.debugging, 'changed', 'on');
  const until = store(first.mock).remoteDebuggingUntil;
  const second = await restart(first, { prelude: `${failGet(PATH, 1)}${failSet(PATH, 2)}` });
  assert.ok(warned(second.mock, /cannot be read, it is switched off/));
  assert.deepEqual(values(second.mock), [], 'the first write failed');
  assert.equal(store(second.mock).remoteDebuggingUntil, until, 'the end is kept while the device is not known to be off');
  await advance(second, 61000);
  assert.deepEqual(values(second.mock), [], 'the second write failed too');
  assert.equal(store(second.mock).remoteDebuggingUntil, until);
  await advance(second, 61000);
  assert.deepEqual(values(second.mock), ['Off']);
  assert.equal(second.mock.getConfig(PATH), 'Off');
  assert.equal(store(second.mock).remoteDebuggingUntil, 0, 'known to be off: the end is cleared');
});

test('the state cannot be read, no end is stored: the read is repeated after a minute and then decides', async () => {
  const first = await boot();
  const second = await restart(first, { prelude: failGet(PATH, 1), config: { [PATH]: 'On' }, overrides: { remoteDebuggingMinutes: 5 } });
  assert.ok(warned(second.mock, /cannot be read, trying again in 60 s/));
  assert.deepEqual(values(second.mock), [], 'nothing is switched off blindly');
  assert.equal(store(second.mock).remoteDebuggingUntil, undefined);
  await advance(second, 61000);
  assert.ok(store(second.mock).remoteDebuggingUntil > second.clock.now, 'now it is on and gets an end');
  await advance(second, 5 * MINUTE);
  assert.deepEqual(values(second.mock), ['Off']);
});

test('a state that stays unreadable without an end is switched off blind after the second read, changes are followed', async () => {
  const first = await boot();
  const second = await restart(first, { prelude: failGet(PATH, 2), config: { [PATH]: 'On' }, overrides: { remoteDebuggingMinutes: 5 } });
  await advance(second, 61000);
  assert.ok(warned(second.mock, /still cannot be read, it is switched off/));
  assert.deepEqual(values(second.mock), ['Off']);
  await advance(second, 10 * MINUTE);
  assert.deepEqual(values(second.mock), ['Off']);
  //a change that the device reports is followed
  second.mock.setConfig(PATH, 'On');
  await advance(second, 6 * MINUTE);
  assert.deepEqual(values(second.mock), ['Off', 'Off']);
});

test('a value that is neither On nor Off does not end the countdown', async () => {
  const run = await boot();
  await pressWithPin(run, W.debugging, 'changed', 'on');
  run.mock.setConfig(PATH, 'Unknown');
  await advance(run, 100);
  assert.ok(store(run.mock).remoteDebuggingUntil > 0);
  run.mock.setConfig(PATH, 'On');
  await advance(run, 31 * MINUTE);
  assert.deepEqual(values(run.mock), ['On', 'Off']);
});

test('a failed switch-on of which the state cannot be read keeps the end', async () => {
  const run = await boot();
  run.mock.failConfigSet(PATH, new Error('busy'), { times: 1 });
  run.mock.failConfigGet(PATH, new Error('busy'), { times: 1 });
  await pressWithPin(run, W.debugging, 'changed', 'on');
  assert.match(alerts(run.mock)[0].args.Text, /could not be switched on/);
  assert.ok(store(run.mock).remoteDebuggingUntil > 0, 'it may be on');
  await advance(run, 31 * MINUTE);
  assert.deepEqual(values(run.mock), ['Off']);
  assert.equal(store(run.mock).remoteDebuggingUntil, 0);
});

//*****[A restart never extends the end]*****/
test('a restart keeps the stored end exactly', async () => {
  const first = await boot();
  await pressWithPin(first, W.debugging, 'changed', 'on');
  const until = store(first.mock).remoteDebuggingUntil;
  await advance(first, 10 * MINUTE);
  const second = await restart(first);
  assert.equal(store(second.mock).remoteDebuggingUntil, until);
  const third = await restart(second);
  assert.equal(store(third.mock).remoteDebuggingUntil, until);
});

test('a stored end that is further away than the configured time is cut to now plus that time', async () => {
  const first = await boot({ overrides: { remoteDebuggingMinutes: 60 } });
  await pressWithPin(first, W.debugging, 'changed', 'on');
  const second = await restart(first, { overrides: { remoteDebuggingMinutes: 10 } });
  await advance(second, 9 * MINUTE);
  assert.deepEqual(configSets(second.mock, PATH).map((c) => c.value), []);
  await advance(second, 2 * MINUTE);
  assert.deepEqual(configSets(second.mock, PATH).map((c) => c.value), ['Off']);
});
