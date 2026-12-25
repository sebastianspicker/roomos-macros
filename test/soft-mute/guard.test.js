import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { boot, advance, cleanupAll, PRIVACY, STORAGE, NAME } from './helpers.js';
import { panelClicked, promptResponse, message } from '../support/macro-harness.js';
import { assertContract } from '../support/contract.js';
import { envelope, answering } from '../support/bus.js';

afterEach(cleanupAll);

const MIC = 'Audio Microphones Mute';
const CALLS = 'SystemUnit State NumberOfActiveCalls';
const STANDBY = 'Standby State';
const EVENT = 'Audio Input Connectors Microphone';
const BASE = { enabled: true, onlyInCall: true, levelThreshold: 30, holdSeconds: 2, cooldownSeconds: 30, connectors: 'auto', offerUnmute: true };
const GUARD = BASE;
const guardWith = (changes) => ({ ...BASE, ...changes });
const DOCS = { 'Command Audio VuMeter Start': {} };
const stored = { Soft_Mute_Storage: `var memory = ${JSON.stringify({ Soft_Mute: { guardMeters: { ids: [1, 2] } } })}` };
const CONNECTORS = { 'Audio Input Connectors Microphone 1 ConnectionStatus': 'Connected', 'Audio Input Connectors Microphone 2 ConnectionStatus': 'Connected' };

const USB = (active) => envelope('usb-mode/state', { active }, 'USB_Mode_Version_2');

// What answers the query for usb-mode/state: false / true = USB mode answers { active }, undefined = nobody answers
const usbResponder = (active) => answering(active === undefined ? {} : { 'usb-mode/state': { active } }, { from: 'USB_Mode_Version_2' });
const queries = (mock) => mock.recordsOf('message send').filter((r) => r.args.Text.includes('$query'));

// usb: false (answers inactive, the default), true (answers active) or 'none' (no answer; the macro gives up after about 8 seconds)
const bootGuard = async (extra = {}, { guard = GUARD, status = {}, settings = {}, usb = false } = {}) => {
  const run = await boot({
    settings: { muteGuard: guard, ...settings }, docs: DOCS, status: { ...CONNECTORS, ...status }, extraCommands: usbResponder(usb === 'none' ? undefined : usb), ...extra
  });
  if (usb === 'none') await advance(run, 9000);
  return run;
};
const mutedInCall = (extra = {}) => bootGuard(extra, { status: { [CALLS]: '1', [MIC]: 'On' } });
const starts = (mock) => mock.commandsOf('audio vumeter start').map((c) => c.args);
const stops = (mock) => mock.commandsOf('audio vumeter stop').map((c) => c.args);
const prompts = (mock) => mock.commandsOf('userinterface message prompt display');
const alerts = (mock) => mock.commandsOf('userinterface message alert display');
const clears = (mock) => mock.commandsOf('userinterface message prompt clear');
const connector = (id) => ({ ConnectorType: 'Microphone', ConnectorId: id });

// Emits a level every 200 ms for the given time
async function speak(run, ms, level = 45, id = '1') {
  for (let t = 0; t < ms; t += 200) {
    run.mock.emit(EVENT, { id, VuMeter: String(level) });
    await advance(run, 200);
  }
}

test('default configuration: no VuMeter command, no bus, no call-start mute', async () => {
  const run = await boot({ status: { [CALLS]: '1', [MIC]: 'On' } });
  run.mock.emit(EVENT, { id: '1', VuMeter: '60' });
  await advance(run, 5000);
  run.mock.setStatus(CALLS, '0');
  await advance(run);
  run.mock.setStatus(CALLS, '1');
  await advance(run, 5000);
  assert.equal(run.mock.commandsOf('audio vumeter start').length + run.mock.commandsOf('audio vumeter stop').length, 0);
  assert.equal(run.mock.recordsOf('message send').length, 0);
  assert.equal(prompts(run.mock).length + alerts(run.mock).length, 0);
  assert.equal(run.mock.commandsOf('audio microphones mute').length, 0);
});

test('enabled: meters start on the microphone connectors while muted in a call', async () => {
  const run = await mutedInCall();
  assert.deepEqual(starts(run.mock), [connector(1), connector(2)]);
  assertContract(run.mock, { prefix: 'prjMUTE_' });
});

test('enabled: no meters when unmuted, or muted outside a call (onlyInCall), but outside calls with onlyInCall false', async () => {
  const unmuted = await bootGuard({}, { status: { [CALLS]: '1' } });
  assert.equal(starts(unmuted.mock).length, 0);
  await cleanupAll();
  const outside = await bootGuard({}, { status: { [MIC]: 'On' } });
  assert.equal(starts(outside.mock).length, 0);
  await cleanupAll();
  const anywhere = await bootGuard({}, { guard: guardWith({ onlyInCall: false, connectors: [2] }), status: { [MIC]: 'On' } });
  assert.deepEqual(starts(anywhere.mock), [connector(2)]);
});

test('meters start when the microphones are muted in a call and stop when unmuted', async () => {
  const run = await bootGuard({}, { status: { [CALLS]: '1' } });
  run.mock.setStatus(MIC, 'On');
  await advance(run);
  assert.equal(starts(run.mock).length, 2);
  run.mock.setStatus(MIC, 'Off');
  await advance(run);
  assert.deepEqual(stops(run.mock), [connector(1), connector(2)]);
  assertContract(run.mock, { prefix: 'prjMUTE_' });
});

test('sustained level: a prompt with the Unmute option', async () => {
  const run = await mutedInCall();
  await speak(run, 1000);
  assert.equal(prompts(run.mock).length, 0, 'not before the hold time');
  await speak(run, 1600);
  assert.equal(prompts(run.mock).length, 1);
  const args = prompts(run.mock)[0].args;
  assert.equal(args.Text, 'Your microphone is muted');
  assert.equal(args['Option.1'], 'Stay muted');
  assert.equal(args['Option.2'], 'Unmute');
  assert.equal(args.FeedbackId, 'prjMUTE_guard');
  assert.equal(alerts(run.mock).length, 0);
  assertContract(run.mock, { prefix: 'prjMUTE_' });
});

test('German texts', async () => {
  const run = await mutedInCall({ config: { 'UserInterface Language': 'German' } });
  await speak(run, 2600);
  const args = prompts(run.mock)[0].args;
  assert.equal(args.Text, 'Ihr Mikrofon ist stummgeschaltet');
  assert.equal(args['Option.1'], 'Stumm bleiben');
  assert.equal(args['Option.2'], 'Stummschaltung aufheben');
});

test('a short spike does not show anything, nor does a level below the threshold', async () => {
  const run = await mutedInCall();
  await speak(run, 1000);
  await speak(run, 400, 10);
  await speak(run, 1000);
  await speak(run, 5000, 29);
  assert.equal(prompts(run.mock).length + alerts(run.mock).length, 0);
});

test('events with a gap restart the hold time', async () => {
  const run = await mutedInCall();
  await speak(run, 1000);
  await advance(run, 4000);
  await speak(run, 1000);
  assert.equal(prompts(run.mock).length, 0);
});

test('cooldown: at most one message per cooldownSeconds', async () => {
  const run = await mutedInCall();
  await speak(run, 2600);
  assert.equal(prompts(run.mock).length, 1);
  await speak(run, 10000);
  assert.equal(prompts(run.mock).length, 1);
  await speak(run, 20000);
  assert.equal(prompts(run.mock).length, 2);
});

test('offerUnmute false: an alert instead of the prompt', async () => {
  const run = await bootGuard({}, { guard: guardWith({ offerUnmute: false }), status: { [CALLS]: '1', [MIC]: 'On' } });
  await speak(run, 2600);
  assert.equal(prompts(run.mock).length, 0);
  assert.equal(alerts(run.mock).length, 1);
  assert.equal(alerts(run.mock)[0].args.Text, 'Your microphone is muted');
});

test('choosing Unmute unmutes and stops the meters; another prompt is not answered', async () => {
  const run = await mutedInCall();
  await speak(run, 2600);
  promptResponse(run.mock, 'other', '1');
  await advance(run);
  assert.equal(run.mock.commandsOf('audio microphones unmute').length, 0);
  promptResponse(run.mock, 'prjMUTE_guard', '2');
  await advance(run);
  assert.equal(run.mock.getStatus(MIC), 'Off');
  assert.equal(run.mock.commandsOf('audio microphones unmute').length, 1);
  assert.equal(stops(run.mock).length, 2);
  assertContract(run.mock, { prefix: 'prjMUTE_' });
});

test('privacy mode: no hint at all, the meters stop, an answer does not unmute', async () => {
  const run = await bootGuard({}, { status: { [CALLS]: '1', [MIC]: 'On' }, settings: { privacy: { enabled: true } } });
  panelClicked(run.mock, PRIVACY);
  await advance(run);
  assert.equal(run.mock.getStatus(MIC), 'On');
  await speak(run, 2600);
  assert.equal(prompts(run.mock).length + alerts(run.mock).length, 0);
  assert.equal(stops(run.mock).length, 2);
  promptResponse(run.mock, 'prjMUTE_guard', '2');
  await advance(run);
  assert.equal(run.mock.commandsOf('audio microphones unmute').length, 0);
  assert.equal(run.mock.getStatus(MIC), 'On');
});

test('privacy mode turned on after the prompt: the prompt is cleared and the answer does not unmute', async () => {
  const run = await bootGuard({}, { status: { [CALLS]: '1', [MIC]: 'On' }, settings: { privacy: { enabled: true } } });
  await speak(run, 2600);
  assert.equal(prompts(run.mock).length, 1);
  assert.equal(clears(run.mock).length, 0);
  panelClicked(run.mock, PRIVACY);
  await advance(run);
  assert.deepEqual(clears(run.mock).map((c) => c.args), [{ FeedbackId: 'prjMUTE_guard' }]);
  promptResponse(run.mock, 'prjMUTE_guard', '2');
  await advance(run);
  assert.equal(run.mock.commandsOf('audio microphones unmute').length, 0);
  assert.equal(run.mock.getStatus(MIC), 'On');
});

test('the prompt is cleared when the microphones are unmuted elsewhere', async () => {
  const run = await mutedInCall();
  await speak(run, 2600);
  run.mock.setStatus(MIC, 'Off');
  await advance(run);
  assert.equal(clears(run.mock).length, 1);
});

test('meters stop when the call ends', async () => {
  const run = await mutedInCall();
  assert.equal(stops(run.mock).length, 0);
  run.mock.setStatus(CALLS, '0');
  await advance(run);
  assert.equal(stops(run.mock).length, 2);
  await speak(run, 3000);
  assert.equal(prompts(run.mock).length, 0);
});

test('meters stop in standby and start again after it', async () => {
  const run = await mutedInCall();
  run.mock.setStatus(STANDBY, 'Standby');
  await advance(run);
  assert.equal(stops(run.mock).length, 2);
  run.mock.setStatus(STANDBY, 'Off');
  await advance(run);
  assert.equal(starts(run.mock).length, 4);
});

test('USB mode active: no VuMeter Stop is ever sent, the due Stop follows when USB mode is off', async () => {
  const run = await mutedInCall();
  message(run.mock, USB(true));
  await advance(run);
  run.mock.setStatus(MIC, 'Off');
  run.mock.setStatus(CALLS, '0');
  run.mock.setStatus(STANDBY, 'Standby');
  await advance(run, 5000);
  assert.equal(stops(run.mock).length, 0, 'deferred while USB mode is active');
  message(run.mock, USB(false));
  await advance(run);
  assert.deepEqual(stops(run.mock), [connector(1), connector(2)]);
  assert.equal(starts(run.mock).length, 2, 'nothing started again');
  assertContract(run.mock, { prefix: 'prjMUTE_' });
});

test('USB mode active: paused (no messages, no commands), resumes when still muted', async () => {
  const run = await mutedInCall();
  assert.equal(starts(run.mock).length, 2);
  message(run.mock, USB(true));
  await advance(run);
  await speak(run, 5000);
  assert.equal(prompts(run.mock).length + alerts(run.mock).length, 0);
  assert.equal(stops(run.mock).length, 0);
  assert.equal(starts(run.mock).length, 2);
  message(run.mock, USB(false));
  await advance(run, 10000);
  assert.equal(starts(run.mock).length, 2, 'USB mode tears down its meter later: wait');
  await advance(run, 6000);
  assert.equal(stops(run.mock).length, 0);
  assert.equal(starts(run.mock).length, 4, 'meters are started again');
  await speak(run, 2600);
  assert.equal(prompts(run.mock).length, 1);
});

test('USB mode active when the microphones get muted: the meters wait for the end of USB mode', async () => {
  const run = await bootGuard({}, { status: { [CALLS]: '1' } });
  message(run.mock, USB(true));
  await advance(run);
  run.mock.setStatus(MIC, 'On');
  await advance(run, 3000);
  assert.equal(starts(run.mock).length, 0);
  message(run.mock, USB(false));
  await advance(run, 16000);
  assert.equal(starts(run.mock).length, 2);
});

test('invalid muteGuard values fall back to the defaults (effective values)', async () => {
  const bad = { enabled: true, levelThreshold: 'loud', holdSeconds: -1, cooldownSeconds: 'x', connectors: 'x' };
  const run = await bootGuard({}, { guard: bad, status: { [CALLS]: '1', [MIC]: 'On' } });
  assert.deepEqual(starts(run.mock), [connector(1), connector(2)], 'connectors: auto');
  assert.equal(run.mock.logs.filter((l) => l.level === 'warn').length, 4);
  await speak(run, 6000, 29);
  assert.equal(prompts(run.mock).length, 0, 'threshold 30');
  await speak(run, 1600, 31);
  assert.equal(prompts(run.mock).length, 0, 'hold time 2 s');
  await speak(run, 1000, 31);
  assert.equal(prompts(run.mock).length, 1);
  await speak(run, 20000, 31);
  assert.equal(prompts(run.mock).length, 1, 'cooldown 30 s');
  await speak(run, 12000, 31);
  assert.equal(prompts(run.mock).length, 2);
});

test('levelThreshold outside 1 to 69 falls back to 30', async () => {
  for (const levelThreshold of [0, 70, 100]) {
    const run = await bootGuard({}, { guard: guardWith({ levelThreshold }), status: { [CALLS]: '1', [MIC]: 'On' } });
    await speak(run, 5000, 25);
    assert.equal(prompts(run.mock).length, 0, `threshold ${levelThreshold}`);
    await speak(run, 2600, 31);
    assert.equal(prompts(run.mock).length, 1);
    await cleanupAll();
  }
});

test('USB mode active at the start: no Start at all until it ends, then after the wait', async () => {
  const run = await bootGuard({}, { usb: true, status: { [CALLS]: '1', [MIC]: 'On' } });
  await advance(run, 5000);
  assert.equal(starts(run.mock).length + stops(run.mock).length, 0);
  message(run.mock, USB(false));
  await advance(run, 10000);
  assert.equal(starts(run.mock).length, 0);
  await advance(run, 6000);
  assert.equal(starts(run.mock).length, 2);
});

test('no answer about USB mode: asked three times, connector 2 is left alone and one warning', async () => {
  const run = await bootGuard({}, { usb: 'none', status: { [CALLS]: '1', [MIC]: 'On' } });
  assert.equal(queries(run.mock).length, 3);
  assert.deepEqual(starts(run.mock), [connector(1)]);
  assert.equal(run.mock.logs.filter((l) => l.level === 'warn').length, 1);
  //USB mode answers later: connector 2 follows (connector 1 is not started again)
  message(run.mock, USB(false));
  await advance(run);
  assert.deepEqual(starts(run.mock), [connector(1), connector(2)]);
});

test('no answer about USB mode: connector 2 is not stopped either, the others are', async () => {
  const run = await bootGuard({}, { usb: 'none', guard: guardWith({ connectors: [1, 2] }), status: { [CALLS]: '1', [MIC]: 'On' } });
  run.mock.setStatus(MIC, 'Off');
  await advance(run);
  assert.deepEqual(stops(run.mock), [connector(1)]);
});

test('USB mode is asked again every 60 seconds while a meter is started', async () => {
  const run = await mutedInCall();
  const before = queries(run.mock).length;
  await advance(run, 61000);
  assert.equal(queries(run.mock).length, before + 1);
  run.mock.setStatus(MIC, 'Off');
  await advance(run, 130000);
  assert.equal(queries(run.mock).length, before + 1, 'not without a meter');
});

test('watchdog: no level event for 10 s starts the meter again once, then one warning naming the connector', async () => {
  const run = await bootGuard({}, { guard: guardWith({ connectors: [1] }), status: { [CALLS]: '1', [MIC]: 'On' } });
  assert.equal(starts(run.mock).length, 1);
  await advance(run, 12000);
  assert.equal(starts(run.mock).length, 2);
  assert.equal(run.mock.logs.filter((l) => l.level === 'warn').length, 0);
  await advance(run, 12000);
  assert.equal(starts(run.mock).length, 2);
  const warns = run.mock.logs.filter((l) => l.level === 'warn');
  assert.equal(warns.length, 1);
  assert.match(JSON.stringify(warns[0].args), /connector 1.*README/);
  await advance(run, 60000);
  assert.equal(run.mock.logs.filter((l) => l.level === 'warn').length, 1, 'one warning only');
});

test('watchdog: a meter that delivers levels is left alone; the first event is logged once', async () => {
  const run = await mutedInCall();
  for (let t = 0; t < 25000; t += 200) {
    run.mock.emit(EVENT, { id: '1', VuMeter: '5' });
    run.mock.emit(EVENT, { id: '2', VuMeter: '5' });
    await advance(run, 200);
  }
  assert.equal(starts(run.mock).length, 2);
  const infos = run.mock.logs.filter((l) => l.level === 'info' && JSON.stringify(l.args).includes('First microphone level event'));
  assert.equal(infos.length, 1);
});

test('a level event without a number: one warning', async () => {
  const run = await mutedInCall();
  run.mock.emit(EVENT, { id: '1', Other: 'x' });
  run.mock.emit(EVENT, { id: '1', VuMeter: 'loud' });
  await advance(run);
  assert.equal(run.mock.logs.filter((l) => l.level === 'warn').length, 1);
});

test('a failed Stop stays due and is retried', async () => {
  const run = await mutedInCall();
  run.mock.failCommand('audio vumeter stop', new Error('no'), { times: 2 });
  run.mock.setStatus(MIC, 'Off');
  await advance(run);
  assert.equal(stops(run.mock).length, 2);
  assert.deepEqual(run.mock.getStore(STORAGE).Soft_Mute.guardMeters, { ids: [1, 2] });
  await advance(run, 61000);
  assert.equal(stops(run.mock).length, 4, 'both again on the next reconcile');
  assert.deepEqual(run.mock.getStore(STORAGE).Soft_Mute.guardMeters, { ids: [] });
});

test('the started meters are stored once per loop, not once per meter', async () => {
  const run = await bootGuard({}, { status: { [CALLS]: '1' } });
  const saves = () => run.mock.commandsOf('macros macro save').length;
  const before = saves();
  run.mock.setStatus(MIC, 'On');
  await advance(run);
  assert.equal(saves() - before, 1, 'one save after the Starts');
  run.mock.setStatus(MIC, 'Off');
  await advance(run);
  assert.equal(saves() - before, 2, 'one save after the Stops');
});

test('a Start that failed on every connector is retried after 60 s', async () => {
  const run = await bootGuard({}, { status: { [CALLS]: '1' } });
  run.mock.failCommand('audio vumeter start', new Error('no'), { times: 2 });
  run.mock.setStatus(MIC, 'On');
  await advance(run);
  assert.equal(starts(run.mock).length, 2);
  await advance(run, 61000);
  assert.equal(starts(run.mock).length, 4, 'both again after 60 s');
  assert.deepEqual(run.mock.getStore(STORAGE).Soft_Mute.guardMeters, { ids: [1, 2] });
});

test('a device without microphone connectors is not retried: one warning, no Start', async () => {
  const run = await bootGuard({}, { status: { [CALLS]: '1' } });
  run.mock.setStatus('Audio Input Connectors Microphone', []);
  run.mock.setStatus(MIC, 'On');
  await advance(run);
  await advance(run, 130000);
  assert.equal(starts(run.mock).length, 0);
  assert.equal(run.mock.logs.filter((entry) => JSON.stringify(entry).includes('No microphone connector found')).length, 1);
});

test('a connector list that cannot be read is read again after 60 s', async () => {
  const run = await bootGuard({}, { status: { [CALLS]: '1' } });
  run.mock.failStatus('Audio Input Connectors Microphone', new Error('timeout'));
  run.mock.setStatus(MIC, 'On');
  await advance(run);
  assert.equal(starts(run.mock).length, 0);
  run.mock.clearFailures();
  await advance(run, 61000);
  assert.equal(starts(run.mock).length, 2, 'both meters start after the second read');
});

test('the Start retry ends once the microphones are unmuted', async () => {
  const run = await bootGuard({}, { status: { [CALLS]: '1' } });
  run.mock.failCommand('audio vumeter start', new Error('no'));
  run.mock.setStatus(MIC, 'On');
  await advance(run);
  assert.equal(starts(run.mock).length, 2);
  run.mock.setStatus(MIC, 'Off');
  await advance(run);
  await advance(run, 130000);
  assert.equal(starts(run.mock).length, 2);
});

test('started meters are stored; a restart stops leftovers', async () => {
  const run = await mutedInCall();
  assert.deepEqual(run.mock.getStore(STORAGE).Soft_Mute.guardMeters, { ids: [1, 2] });
  run.mock.setStatus(CALLS, '0');
  run.mock.setStatus(MIC, 'On');
  await advance(run);
  assert.equal(stops(run.mock).length, 2);
  await cleanupAll();
});

test('a restart finds leftovers in the storage: stopped once, or deferred while USB mode is active', async () => {
  const stored = { Soft_Mute_Storage: `var memory = ${JSON.stringify({ Soft_Mute: { guardMeters: { ids: [1, 2] } } })}` };
  const idle = { [CALLS]: '0', [MIC]: 'On' };
  const first = await boot({ settings: { muteGuard: GUARD }, docs: DOCS, status: { ...CONNECTORS, ...idle }, macros: stored, extraCommands: usbResponder(false) });
  assert.deepEqual(stops(first.mock), [connector(1), connector(2)], 'stopped at the start');
  assert.deepEqual(first.mock.getStore(STORAGE).Soft_Mute.guardMeters, { ids: [] });
  await cleanupAll();
  const usb = await boot({ settings: { muteGuard: GUARD }, docs: DOCS, status: { ...CONNECTORS, ...idle }, macros: stored, extraCommands: usbResponder(true) });
  assert.equal(stops(usb.mock).length, 0, 'deferred while USB mode is active');
  message(usb.mock, USB(false));
  await advance(usb, 16000);
  assert.deepEqual(stops(usb.mock), [connector(1), connector(2)]);
});

test('muteOnCallStart: mutes when a call connects, not when already muted, not for a call that runs at the start', async () => {
  const run = await boot({ settings: { muteOnCallStart: true }, status: { [CALLS]: '1' } });
  assert.equal(run.mock.commandsOf('audio microphones mute').length, 0);
  run.mock.setStatus(CALLS, '0');
  await advance(run);
  run.mock.setStatus(CALLS, '1');
  await advance(run);
  assert.equal(run.mock.commandsOf('audio microphones mute').length, 1);
  assert.equal(run.mock.getStatus(MIC), 'On');
  //a second call joins: no new command
  run.mock.setStatus(CALLS, '2');
  await advance(run);
  assert.equal(run.mock.commandsOf('audio microphones mute').length, 1);
  //already muted (for example by the privacy mode) when the call connects
  run.mock.setStatus(CALLS, '0');
  await advance(run);
  run.mock.setStatus(MIC, 'On');
  run.mock.setStatus(CALLS, '1');
  await advance(run);
  assert.equal(run.mock.commandsOf('audio microphones mute').length, 1);
  assertContract(run.mock, { prefix: 'prjMUTE_' });
});

test('muteOnCallStart with Mute_Guard: the meters start after the call-start mute', async () => {
  const run = await bootGuard({}, { settings: { muteOnCallStart: true } });
  assert.equal(starts(run.mock).length, 0);
  run.mock.setStatus(CALLS, '1');
  await advance(run);
  assert.equal(run.mock.getStatus(MIC), 'On');
  assert.equal(starts(run.mock).length, 2);
});

test('muteOnCallStart is skipped while USB mode is active', async () => {
  const run = await boot({ settings: { muteOnCallStart: true }, extraCommands: usbResponder(true) });
  assert.equal(queries(run.mock).length, 1);
  run.mock.setStatus(CALLS, '1');
  await advance(run);
  assert.equal(run.mock.commandsOf('audio microphones mute').length, 0);
  run.mock.setStatus(CALLS, '0');
  message(run.mock, USB(false));
  await advance(run);
  run.mock.setStatus(CALLS, '1');
  await advance(run);
  assert.equal(run.mock.commandsOf('audio microphones mute').length, 1);
});

test('the standby value read at the start is used, and a newer event wins', async () => {
  const run = await bootGuard({}, { status: { [CALLS]: '1', [MIC]: 'On', [STANDBY]: 'Standby' } });
  assert.equal(starts(run.mock).length, 0, 'standby at the start');
  run.mock.setStatus(STANDBY, 'Off');
  await advance(run);
  assert.equal(starts(run.mock).length, 2);
});

// The list of macros (a call without Name) as the test wants it; a call with a Name is answered as usual
const macroList = (list) => ({
  ...usbResponder(undefined),
  'macros macro get': async (args, body, api) => {
    const real = await api.builtin('macros macro get', args, body);
    return args?.Name === undefined ? list(real) : real;
  }
});

test('no answer about USB mode and no USB_Mode_Version_2 macro: USB mode counts as not active, connector 2 is metered', async () => {
  const extraCommands = macroList((real) => ({ Macro: real.Macro.filter((entry) => entry.Name !== 'USB_Mode_Version_2') }));
  const run = await bootGuard({ extraCommands }, { usb: 'none', status: { [CALLS]: '1', [MIC]: 'On' } });
  assert.deepEqual(starts(run.mock), [connector(1), connector(2)]);
  assert.equal(run.mock.logs.filter((l) => l.level === 'warn').length, 0);
  assert.equal(run.mock.logs.filter((l) => l.level === 'info' && JSON.stringify(l.args).includes('USB_Mode_Version_2')).length, 1);
  assertContract(run.mock, { prefix: 'prjMUTE_' });
});

test('no answer about USB mode and the macro list cannot be read: stays fail-closed', async () => {
  const extraCommands = macroList(() => Promise.reject(new Error('no list')));
  const run = await bootGuard({ extraCommands }, { usb: 'none', status: { [CALLS]: '1', [MIC]: 'On' } });
  assert.deepEqual(starts(run.mock), [connector(1)]);
  assert.ok(run.mock.logs.some((l) => l.level === 'warn' && JSON.stringify(l.args).includes('did not answer')));
});

test('no answer about USB mode and USB_Mode_Version_2 exists: stays fail-closed', async () => {
  const extraCommands = macroList((real) => {
    assert.ok(real.Macro.some((entry) => entry.Name === 'USB_Mode_Version_2'));
    return real;
  });
  const run = await bootGuard({ extraCommands }, { usb: 'none', status: { [CALLS]: '1', [MIC]: 'On' } });
  assert.deepEqual(starts(run.mock), [connector(1)]);
});

test('Mute_Guard switched off: meters left in the storage are stopped and the key is emptied', async () => {
  const run = await boot({ docs: DOCS, macros: stored, extraCommands: usbResponder(false) });
  assert.deepEqual(stops(run.mock), [connector(1), connector(2)]);
  assert.deepEqual(run.mock.getStore(STORAGE)[NAME].guardMeters, { ids: [] });
});

test('Mute_Guard switched off: connector 2 is left alone while USB mode does not answer, and stays stored', async () => {
  const run = await boot({ docs: DOCS, macros: stored, extraCommands: usbResponder(undefined) });
  await advance(run, 9000);
  assert.deepEqual(stops(run.mock), [connector(1)]);
  assert.deepEqual(run.mock.getStore(STORAGE)[NAME].guardMeters, { ids: [2] });
});

test('Mute_Guard switched off: connector 2 is stopped once USB mode reports that it is off', async () => {
  const run = await boot({ docs: DOCS, macros: stored, extraCommands: usbResponder(undefined) });
  await advance(run, 9000);
  assert.deepEqual(stops(run.mock), [connector(1)]);
  run.mock.emit('Message Send', { Text: USB(false) });
  await advance(run);
  assert.deepEqual(stops(run.mock), [connector(1), connector(2)]);
  assert.deepEqual(run.mock.getStore(STORAGE)[NAME].guardMeters, { ids: [] });
});

test('Mute_Guard switched off: nothing is stored, nothing is sent', async () => {
  const run = await boot({ docs: DOCS });
  assert.equal(stops(run.mock).length, 0);
  assert.equal(run.mock.recordsOf('message send').length, 0);
});
