import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  boot, restart, advance, cleanupAll, set, delivered, titles, posts, warnings, infoLines, allLogs, logsOf, logText, serve, answeringAtStart,
  DIAGNOSTICS, PERIPHERALS, TOUCH, UPTIME, warning, MINUTE, HOUR, TARGETS, URL, HEADER, PREFIX, STORAGE, NAME
} from './helpers.js';
import { assertContract, assertNoPanelResave } from '../support/contract.js';
import { PROFILES } from '../support/macro-harness.js';

afterEach(cleanupAll);

const GRACE = { targets: TARGETS.targets };
const state = (mock) => mock.getStore(STORAGE)[NAME].state;
const outbox = (mock) => mock.getStore(STORAGE)[NAME].outbox ?? [];
const saves = (mock) => mock.commandsOf('macros macro save').filter((command) => command.args?.Name === STORAGE).length;

// --- The startup grace -----------------------------------------------------------------------------------------------------

test('startup grace: what is wrong at the start is stored as a baseline and alerted once when the grace is over', async () => {
  const run = await boot({ overrides: GRACE, status: { [DIAGNOSTICS]: [warning('already there')] } });
  assert.deepEqual(Object.keys(state(run.mock).issues), ['diagnostics:Test|Warning|already there'], 'stored at once');
  await advance(run, 170000);
  assert.deepEqual(delivered(run.mock), [], 'no alert in the first 180 seconds');
  await advance(run, 10000);
  assert.deepEqual(titles(run.mock), ['Diagnostics Warning: already there']);
  await advance(run, 3 * HOUR);
  assert.equal(delivered(run.mock).length, 1, 'once');
  assert.ok(infoLines(run.mock).some((line) => line.includes('opened (startup grace')));
});

test('startup grace: an issue that is over before the grace ends is never alerted, nor its end', async () => {
  const run = await boot({ overrides: GRACE });
  set(run, DIAGNOSTICS, [warning('short')]);
  await advance(run, 50000);
  set(run, DIAGNOSTICS, []);
  await advance(run, 10 * MINUTE);
  assert.deepEqual(delivered(run.mock), []);
});

test('startup grace: the grace of the check counts as well, the later of the two decides', async () => {
  const run = await boot({ overrides: GRACE });
  //away since 5 s after the start: 60 s of grace are over at 65 s, the startup grace at 180 s
  set(run, PERIPHERALS, [{ ...TOUCH, Status: 'Disconnected' }]);
  await advance(run, 100000);
  assert.deepEqual(delivered(run.mock), []);
  await advance(run, 80000);
  assert.equal(delivered(run.mock).length, 1);
  cleanupAll();
  //away since 170 s: its own grace ends at 230 s
  const late = await boot({ overrides: GRACE });
  await advance(late, 165000);
  set(late, PERIPHERALS, [{ ...TOUCH, Status: 'Disconnected' }]);
  await advance(late, 50000);
  assert.deepEqual(delivered(late.mock), []);
  await advance(late, 20000);
  assert.equal(delivered(late.mock).length, 1);
});

test('startup grace: the end of an issue that was alerted before the restart is sent after the grace', async () => {
  const first = await boot({ status: { [DIAGNOSTICS]: [warning('old')] } });
  assert.equal(delivered(first.mock).length, 1);
  const second = await restart(first, { overrides: GRACE, status: { [DIAGNOSTICS]: [] } });
  await advance(second, 100000);
  assert.deepEqual(delivered(second.mock), []);
  await advance(second, 90000);
  assert.deepEqual(titles(second.mock), ['Diagnostics resolved: old']);
});

test('startup grace: startupGraceSeconds: 0 alerts at once', async () => {
  const run = await boot({ status: { [DIAGNOSTICS]: [warning('now')] } });
  assert.equal(delivered(run.mock).length, 1);
});

// --- Open issues over a restart ------------------------------------------------------------------------------------------------

test('an alerted issue is stored, and a restart neither alerts it again nor forgets it', async () => {
  const first = await boot({ status: { [DIAGNOSTICS]: [warning('persistent')] } });
  assert.equal(delivered(first.mock).length, 1);
  assert.equal(state(first.mock).issues['diagnostics:Test|Warning|persistent'].alerted, true);
  const second = await restart(first);
  await advance(second, 3 * HOUR);
  assert.deepEqual(delivered(second.mock), [], 'no new alert, not even after the cooldown');
  assert.equal(Object.keys(state(second.mock).issues).length, 1);
  assert.ok(infoLines(second.mock).some((line) => line.includes('1 open issue(s) from before the restart')));
  //it is still tracked: its end is alerted
  set(second, DIAGNOSTICS, []);
  await advance(second, 5000);
  assert.deepEqual(titles(second.mock), ['Diagnostics resolved: persistent']);
  assert.deepEqual(state(second.mock).issues, {});
});

test('an issue that waited for its grace over a restart is alerted at its original time', async () => {
  const first = await boot();
  set(first, PERIPHERALS, [{ ...TOUCH, Status: 'Disconnected' }]);
  await advance(first, 30000);
  assert.deepEqual(delivered(first.mock), []);
  const second = await restart(first);
  await advance(second, 20000);
  assert.deepEqual(delivered(second.mock), [], '50 seconds since the start of the problem');
  await advance(second, 15000);
  assert.deepEqual(titles(second.mock), ['TouchPanel not connected: Cisco Touch 10'], 'alerted 60 seconds after it began, not 60 after the restart');
});

test('the issues of a check that is switched off are dropped without an alert', async () => {
  const first = await boot({ status: { [DIAGNOSTICS]: [warning('x')] } });
  assert.equal(Object.keys(state(first.mock).issues).length, 1);
  const second = await restart(first, { overrides: { ...TARGETS, diagnostics: { enabled: false } } });
  await advance(second, 5000);
  assert.deepEqual(delivered(second.mock), []);
  assert.deepEqual(state(second.mock).issues, {});
});

test('the cooldown is kept over a restart', async () => {
  const first = await boot({ status: { [DIAGNOSTICS]: [warning('flapping')] } });
  set(first, DIAGNOSTICS, []);
  await advance(first, 5000);
  assert.equal(delivered(first.mock).length, 2);
  const second = await restart(first, { status: { [DIAGNOSTICS]: [warning('flapping')] } });
  await advance(second, 30 * MINUTE);
  assert.deepEqual(delivered(second.mock), [], 'alerted 30 minutes ago');
  await advance(second, 31 * MINUTE);
  assert.equal(delivered(second.mock).length, 1);
});

// --- Alerts that cannot be delivered ---------------------------------------------------------------------------------------------

test('HttpClient off: one hint at the start, the alert is queued and logged, and sent when the connection works', async () => {
  const run = await boot({ config: { 'HttpClient Mode': 'Off' } });
  assert.equal(warnings(run.mock).filter((line) => line.includes('HttpClient Mode is "Off"')).length, 1);
  set(run, DIAGNOSTICS, [warning('during the outage')]);
  await advance(run, 30000);
  assert.deepEqual(delivered(run.mock), []);
  assert.equal(outbox(run.mock).length, 1);
  assert.ok(infoLines(run.mock).some((line) => line.includes('is queued, it is sent when the connection works')));
  run.mock.setConfig('HttpClient Mode', 'On');
  await advance(run, 6 * MINUTE);
  assert.deepEqual(titles(run.mock), ['Diagnostics Warning: during the outage']);
  assert.equal(outbox(run.mock).length, 0);
  assert.equal(warnings(run.mock).filter((line) => line.includes('HttpClient Mode is "Off"')).length, 1);
});

test('a failing endpoint: alerts pile up in the outbox, the tries stay few, and everything is sent in order later', async () => {
  const run = await boot();
  run.mock.endpoint.up = false;
  set(run, DIAGNOSTICS, [warning('one')]);
  await advance(run, 30000);
  const tries = posts(run.mock).length;
  assert.equal(tries, 3);
  set(run, DIAGNOSTICS, [warning('one'), warning('two'), warning('three')]);
  await advance(run, 2 * MINUTE);
  assert.equal(posts(run.mock).length, tries, 'no attempt before the retry');
  assert.equal(outbox(run.mock).length, 3);
  run.mock.endpoint.up = true;
  await advance(run, 6 * MINUTE);
  assert.deepEqual(titles(run.mock), ['Diagnostics Warning: one', 'Diagnostics Warning: two', 'Diagnostics Warning: three']);
  assertContract(run.mock, { prefix: PREFIX, allowLogs: [/failed|gave up|stay in the outbox/] });
});

test('an alert that waits for delivery is sent after a restart of the macro', async () => {
  const first = await boot();
  first.mock.endpoint.up = false;
  set(first, DIAGNOSTICS, [warning('kept')]);
  await advance(first, 30000);
  assert.equal(outbox(first.mock).length, 1);
  const second = await restart(first);
  await advance(second, 30000);
  assert.deepEqual(titles(second.mock), ['Diagnostics Warning: kept']);
  assert.equal(outbox(second.mock).length, 0);
});

test('an endpoint that refuses for good (HTTP 404) is a warning in the log, not a loop', async () => {
  const run = await boot();
  run.mock.http.respond(URL, { fail: 404, Body: 'nothing here' });
  set(run, DIAGNOSTICS, [warning('refused')]);
  await advance(run, 30000);
  assert.equal(posts(run.mock).length, 1);
  assert.ok(warnings(run.mock).some((line) => line.includes('could not be delivered')));
  await advance(run, 3 * HOUR);
  assert.equal(posts(run.mock).length, 1);
});

// --- Without a target --------------------------------------------------------------------------------------------------------

test('without a target the checks run, the alerts are logged, and one warning says why', async () => {
  const run = await boot({ overrides: { startupGraceSeconds: 0 } });
  const missing = warnings(run.mock).filter((line) => line.includes('No notification target is configured, alerts are only written to the log'));
  assert.equal(missing.length, 1);
  assert.equal(warnings(run.mock).length, 1, 'the only warning');
  set(run, DIAGNOSTICS, [warning('nobody hears this')]);
  await advance(run, 5000);
  assert.ok(warnings(run.mock).some((line) => line.includes('Alert "diagnostics:Test|Warning|nobody hears this": Diagnostics Warning: nobody hears this (no target, logged only)')));
  set(run, DIAGNOSTICS, []);
  await advance(run, 5000);
  assert.ok(infoLines(run.mock).some((line) => line.includes('(resolved): Diagnostics resolved: nobody hears this (no target, logged only)')));
  assert.equal(run.mock.http.requests.length, 0);
  assert.equal(warnings(run.mock).filter((line) => line.includes('No notification target')).length, 1, 'once');
  assertContract(run.mock, { prefix: PREFIX, allowLogs: [/No notification target is configured/, /logged only/] });
});

test('the default configuration has no target: a quiet device gives one warning and no request, no panel', async () => {
  const run = await boot({ overrides: {} });
  assert.equal(warnings(run.mock).length, 1);
  assert.equal(run.mock.http.requests.length, 0);
  assert.equal(run.mock.panelXml.size, 0);
  assert.ok(infoLines(run.mock).some((line) => line.includes('Health_Monitor is watching: diagnostics, peripherals')));
});

test('without a target the restart check logs too', async () => {
  const first = await boot({ overrides: { startupGraceSeconds: 0 }, status: { [UPTIME]: '90000' } });
  const second = await restart(first, { status: { [UPTIME]: '40' } });
  await advance(second, 5000);
  assert.ok(warnings(second.mock).some((line) => line.includes('Device restarted (no target, logged only)')));
});

// --- Secrets ---------------------------------------------------------------------------------------------------------------------

test('the URL and the headers are never logged, neither for a delivered nor for a failing or queued alert', async () => {
  const run = await boot({ config: { 'HttpClient Mode': 'Off' } });
  serve(run.mock, URL, () => new Error(`connect to ${URL} failed, header ${HEADER}`));
  set(run, DIAGNOSTICS, [warning('first')]);
  await advance(run, 30000);
  await advance(run, 12 * MINUTE);
  run.mock.endpoint.up = true;
  run.mock.http.rules.shift();
  await advance(run, 12 * MINUTE);
  run.mock.http.respond(URL, { fail: 401, Body: HEADER });
  set(run, DIAGNOSTICS, [warning('first'), warning('second')]);
  await advance(run, 30000);
  const text = allLogs(run.mock);
  for (const secret of [URL, '/services/T000', 'SECRET-PATH-TOKEN', HEADER, 'SECRET-HEADER-TOKEN']) assert.equal(text.includes(secret), false, `the log shows "${secret}"`);
  assert.match(text, /hooks\.example\.test/, 'the redacted address is shown');
  const store = JSON.stringify(run.mock.getStore(STORAGE));
  for (const secret of [URL, 'SECRET-PATH-TOKEN', HEADER]) assert.equal(store.includes(secret), false, `the storage holds "${secret}"`);
});

// --- The configuration -------------------------------------------------------------------------------------------------------------

const mentions = (run, text) => warnings(run.mock).filter((line) => line.includes(text));

test('invalid values fall back to the default with one warning each', async () => {
  const run = await boot({
    overrides: {
      ...TARGETS,
      diagnostics: { enabled: 'yes', minLevel: 'Fatal', notifyResolved: 1 },
      peripherals: { enabled: 0, types: 'TouchPanel', graceSeconds: -1, ignoreIds: [1] },
      inputs: { enabled: 'x', graceSeconds: 1.5, list: 'all' },
      registration: { enabled: null, sip: 'on', webex: 'on', graceSeconds: 86401 },
      reboot: { enabled: 'x', notifyMacroRestart: 'no' },
      heartbeat: { at: '8:30' },
      cooldownMinutes: -5,
      startupGraceSeconds: 5000,
      language: 'fr'
    }
  });
  for (const key of [
    'diagnostics.enabled', 'diagnostics.minLevel', 'diagnostics.notifyResolved', 'peripherals.enabled', 'peripherals.types',
    'peripherals.graceSeconds', 'peripherals.ignoreIds', 'inputs.enabled', 'inputs.graceSeconds', 'inputs.list', 'registration.enabled',
    'registration.sip', 'registration.webex', 'registration.graceSeconds', 'reboot.enabled', 'reboot.notifyMacroRestart', 'heartbeat.at',
    'cooldownMinutes', 'startupGraceSeconds', 'language'
  ]) {
    assert.equal(mentions(run, key).length, 1, `a warning for ${key}`);
  }
  //nothing else is warned about: every warning names one of the options above
  const unrelated = warnings(run.mock).filter((line) => !/^(diagnostics|peripherals|inputs|registration|reboot|heartbeat)\.\w+ must be|^(cooldownMinutes|startupGraceSeconds) must be|^language /.test(line));
  assert.deepEqual(unrelated, []);
  //the defaults are in force: a warning is alerted at once only after the startup grace of 180 s
  set(run, DIAGNOSTICS, [warning('x')]);
  await advance(run, 60000);
  assert.deepEqual(delivered(run.mock), []);
  await advance(run, 130000);
  assert.equal(delivered(run.mock).length, 1);
});

test('groups that are no objects fall back to the defaults, unknown options warn', async () => {
  const run = await boot({ overrides: { ...TARGETS, diagnostics: 'all', peripherals: [1], reboot: { enabled: true, wipe: true }, extra: 1, texts: 'x' } });
  assert.equal(mentions(run, 'diagnostics must be an object').length, 1);
  assert.equal(mentions(run, 'peripherals must be an object').length, 1);
  assert.equal(mentions(run, 'texts must be an object').length, 1);
  assert.equal(mentions(run, 'reboot.wipe is not an option').length, 1);
  assert.equal(mentions(run, 'extra is not an option').length, 1);
  set(run, DIAGNOSTICS, [warning('works')]);
  await advance(run, 5000);
  assert.equal(delivered(run.mock).length, 1);
});

test('inputs.list: entries that are not valid are left out with a warning each', async () => {
  const run = await boot({
    overrides: {
      ...TARGETS,
      inputs: {
        list: [
          { connector: 2, name: 'INOGENI' }, { connector: 'two' }, { name: 'no connector' }, { connector: 3, name: '' },
          { connector: 4, expect: 'Present' }, { connector: 5, graceSeconds: -1 }, { connector: 2, name: 'again' }, 'x', { connector: 6 }
        ]
      }
    },
    status: { 'Video Input Connector 2 Connected': 'True', 'Video Input Connector 6 Connected': 'True' }
  });
  assert.equal(warnings(run.mock).filter((line) => line.startsWith('inputs.list[')).length, 7);
  assert.ok(infoLines(run.mock).some((line) => line.includes('Health_Monitor is watching: diagnostics, peripherals, input')));
});

test('texts can be overridden, per language', async () => {
  const texts = { en: { diagTitle: 'Problem: {description}' }, de: { diagTitle: 'Problem (DE): {description}' } };
  const run = await boot({ overrides: { ...TARGETS, texts } });
  set(run, DIAGNOSTICS, [warning('x')]);
  await advance(run, 5000);
  assert.equal(delivered(run.mock)[0].title, 'Problem: x');
  cleanupAll();
  const german = await boot({ overrides: { ...TARGETS, texts }, config: { 'UserInterface Language': 'German' } });
  set(german, DIAGNOSTICS, [warning('x')]);
  await advance(german, 5000);
  assert.equal(delivered(german.mock)[0].title, 'Problem (DE): x');
  assert.equal(delivered(german.mock)[0].text, 'x (Typ: Test)');
});

test('the texts of the alerts are German on a German device', async () => {
  const run = await boot({ config: { 'UserInterface Language': 'German' }, status: { 'SIP Registration 1 Status': 'Registered' } });
  set(run, 'SIP Registration 1 Status', 'Failed');
  await advance(run, 301000);
  assert.equal(delivered(run.mock)[0].title, 'SIP-Registrierung verloren');
  assert.equal(delivered(run.mock)[0].text, 'Der SIP-Registrierungsstatus ist "Failed" statt "Registered".');
});

test('the macro has no panel and no widget', async () => {
  const run = await boot({ status: { [DIAGNOSTICS]: [warning('x')] } });
  assert.equal(run.mock.panelXml.size, 0);
  assert.equal(run.mock.commandsOf('userinterface extensions panel save').length, 0);
  assert.equal(logsOf(run.mock, 'error').length, 0);
  for (const command of ['userinterface extensions widget setvalue', 'userinterface extensions panel update', 'userinterface message alert display', 'userinterface message prompt display']) {
    assert.equal(run.mock.commandsOf(command).length, 0, command);
  }
  assert.deepEqual(run.mock.panels.size, 0);
});

for (const profile of Object.keys(PROFILES)) {
  test(`${profile}: the macro with a target and an open issue keeps the contract, also after a restart`, async () => {
    const first = await boot({ profile, status: { [DIAGNOSTICS]: [warning('open')] } });
    assertContract(first.mock, { prefix: PREFIX });
    assert.equal(delivered(first.mock).length, 1);
    const second = await restart(first);
    await advance(second, 10 * MINUTE);
    assertContract(second.mock, { prefix: PREFIX });
    assertNoPanelResave(first.mock, second.mock);
    assert.equal(delivered(second.mock).length, 0);
  });
}

test('an issue that starts in the future (the clock was set back) is still alerted after its grace', async () => {
  const first = await boot();
  set(first, PERIPHERALS, [{ ...TOUCH, Status: 'Disconnected' }]);
  await advance(first, 5000);
  const store = first.mock.getStore(STORAGE);
  const issues = store[NAME].state.issues;
  const [key] = Object.keys(issues);
  assert.ok(key, 'the issue is open');
  issues[key].since += 10 * 24 * HOUR;
  first.mock.macros.set(STORAGE, `var memory = ${JSON.stringify(store)}`);
  const second = await restart(first);
  await advance(second, 70000);
  assert.equal(delivered(second.mock).length, 1);
});

test('a flapping issue does not queue unbounded writes: one is in flight and one is pending', async () => {
  const run = await boot();
  const before = saves(run.mock);
  const hold = run.mock.hold('macros macro save');
  for (let i = 0; i < 30; i++) {
    set(run, DIAGNOSTICS, [warning('flapping')]);
    await advance(run, 100);
    set(run, DIAGNOSTICS, []);
    await advance(run, 100);
  }
  assert.ok(hold.arrivals <= 1, `${hold.arrivals} writes in flight`);
  hold.release();
  await advance(run, 5000);
  assert.ok(saves(run.mock) - before <= 8, `${saves(run.mock) - before} writes for 60 changes`);
  //the last state is the one that was stored
  assert.deepEqual(state(run.mock).issues, {});
});

test('lastAlert keeps only the alerts of the last cooldown, and at most 200', async () => {
  const run = await boot({ overrides: { ...TARGETS, cooldownMinutes: 10080 } });
  for (let i = 0; i < 230; i++) {
    set(run, DIAGNOSTICS, [warning(`problem ${i}`)]);
    await advance(run, 500);
    set(run, DIAGNOSTICS, []);
    await advance(run, 500);
  }
  assert.ok(delivered(run.mock).length >= 460, 'every problem and its end were alerted');
  assert.equal(Object.keys(state(run.mock).lastAlert).length, 200);
  assert.ok(Object.keys(state(run.mock).lastAlert).includes('diagnostics:Test|Warning|problem 229'), 'the newest are kept');
  assert.ok(!Object.keys(state(run.mock).lastAlert).includes('diagnostics:Test|Warning|problem 0'));
});

test('alerts older than the cooldown are forgotten when the state is stored', async () => {
  const run = await boot();
  set(run, DIAGNOSTICS, [warning('old')]);
  await advance(run, 5000);
  assert.deepEqual(Object.keys(state(run.mock).lastAlert), ['diagnostics:Test|Warning|old']);
  await advance(run, 2 * HOUR);
  set(run, DIAGNOSTICS, [warning('old'), warning('new')]);
  await advance(run, 5000);
  assert.deepEqual(Object.keys(state(run.mock).lastAlert), ['diagnostics:Test|Warning|new']);
});

const HELD_GRACE = { ...TARGETS, startupGraceSeconds: 180 };

test('a restart of the device found during the startup grace is kept over a restart of the macros and sent once', async () => {
  const first = await boot({ status: { [UPTIME]: '90000' } });
  const second = await restart(first, { overrides: HELD_GRACE, status: { [UPTIME]: '45' } });
  await advance(second, 60000);
  assert.deepEqual(delivered(second.mock), [], 'held in the grace');
  assert.equal(state(second.mock).held.length, 1);
  assert.equal(state(second.mock).lastAlert.reboot, undefined, 'not alerted yet');
  //the macros restart in the grace: the held alert survives
  const third = await restart(second, { status: { [UPTIME]: '120' } });
  assert.equal(state(third.mock).held.length, 1);
  await advance(third, 170000);
  assert.deepEqual(delivered(third.mock), []);
  await advance(third, 20000);
  assert.deepEqual(titles(third.mock), ['Device restarted']);
  assert.deepEqual(state(third.mock).held, []);
  assert.ok(state(third.mock).lastAlert.reboot);
  await advance(third, 3 * HOUR);
  assert.equal(delivered(third.mock).length, 1, 'once');
  assert.equal(delivered(second.mock).length, 0);
});

test('the end of an issue that was held back by the startup grace also survives a restart', async () => {
  const first = await boot({ status: { [DIAGNOSTICS]: [warning('old')] } });
  assert.equal(delivered(first.mock).length, 1);
  const second = await restart(first, { overrides: HELD_GRACE, status: { [DIAGNOSTICS]: [] } });
  assert.equal(state(second.mock).held.length, 1);
  const third = await restart(second, { status: { [DIAGNOSTICS]: [] } });
  await advance(third, 200000);
  assert.deepEqual(titles(third.mock), ['Diagnostics resolved: old']);
});

test('two restarts of the device in the grace are held once', async () => {
  const first = await boot({ overrides: HELD_GRACE, status: { [UPTIME]: '90000' } });
  const second = await restart(first, { status: { [UPTIME]: '30' } });
  const third = await restart(second, { status: { [UPTIME]: '10' } });
  assert.equal(state(third.mock).held.length, 1);
  await advance(third, 200000);
  assert.equal(delivered(third.mock).length, 1);
});

const THREE = ['one', 'two', 'three'];

test('a restart while a burst of alerts waits for a hanging endpoint loses none of them (a repeat is allowed)', async () => {
  const run = await boot();
  run.mock.http.respond(URL, { hold: true });
  set(run, DIAGNOSTICS, THREE.map((text) => warning(text)));
  await advance(run, 1000);
  assert.equal(outbox(run.mock).length, 1, 'alert 1 is queued, the others wait behind it');
  assert.deepEqual(Object.values(state(run.mock).issues).map((issue) => issue.alerted), [false, false, false]);
  assert.deepEqual(state(run.mock).lastAlert, {}, 'no cooldown is stored before the alert is sent');
  const second = await restart(run);
  await advance(second, 60000);
  assert.deepEqual([...new Set(titles(second.mock))].sort(), THREE.map((text) => `Diagnostics Warning: ${text}`).sort());
  assert.deepEqual(Object.values(state(second.mock).issues).map((issue) => issue.alerted), [true, true, true]);
  assert.ok(!JSON.stringify(state(second.mock)).includes('firing'));
});

test('a restart while the held alerts are released to a hanging endpoint loses none of them (a repeat is allowed)', async () => {
  const first = await boot({ status: { [DIAGNOSTICS]: THREE.map((text) => warning(text)) } });
  assert.equal(delivered(first.mock).length, 3);
  const second = await restart(first, { overrides: HELD_GRACE, status: { [DIAGNOSTICS]: [] } });
  assert.equal(state(second.mock).held.length, 3);
  second.mock.http.respond(URL, { hold: true });
  await advance(second, 180000);
  assert.equal(outbox(second.mock).length, 1, 'the first held alert is queued');
  assert.equal(state(second.mock).held.length, 3, 'the held alerts stay stored until they are sent');
  const third = await restart(second, { status: { [DIAGNOSTICS]: [] } });
  await advance(third, 200000);
  assert.deepEqual([...new Set(titles(third.mock))].filter((title) => title.startsWith('Diagnostics')).sort(),
    THREE.map((text) => `Diagnostics resolved: ${text}`).sort());
  assert.deepEqual(state(third.mock).held, []);
});

// The first `count` reads of the storage content fail (at the start: the open issues, the outbox, then the re-read)
const failingReads = (count) => ({
  ...answeringAtStart(),
  'macros macro get': (args, body, api) => {
    if (args?.Name === STORAGE && args.Content === 'True' && count-- > 0) throw new Error('storage busy');
    return api.builtin('macros macro get', args, body);
  }
});

test('a failed read at the start is read again before the first write: the stored issues, held alerts and cooldowns are kept', async () => {
  const first = await boot({ status: { [DIAGNOSTICS]: [warning('old'), warning('gone')] } });
  assert.equal(delivered(first.mock).length, 2);
  const second = await restart(first, { overrides: HELD_GRACE, status: { [DIAGNOSTICS]: [warning('old')] } });
  assert.equal(state(second.mock).held.length, 1, 'the end of "gone" is held');
  const third = await restart(second, { status: { [DIAGNOSTICS]: [warning('old'), warning('new')] }, extraCommands: failingReads(1) });
  assert.ok(warnings(third.mock).some((text) => text.includes('could not be read, they start empty')));
  const stored = state(third.mock);
  assert.ok(stored.lastAlert['diagnostics:Test|Warning|old'], 'the cooldown of the stored alert is kept');
  assert.equal(stored.held.length, 1, 'the held alert is kept');
  assert.ok(stored.issues['diagnostics:Test|Warning|new'], 'the new issue is stored');
  await advance(third, 10 * MINUTE);
  assert.deepEqual(titles(third.mock).filter((title) => title.startsWith('Diagnostics')).sort(), ['Diagnostics Warning: new', 'Diagnostics resolved: gone'],
    'the alerted issue is not alerted again within its cooldown');
});

test('the read again before the first write does not bring back the stored issues of a check that is switched off', async () => {
  const first = await boot({ status: { [DIAGNOSTICS]: [warning('old')], [UPTIME]: '90000' } });
  assert.ok(state(first.mock).issues['diagnostics:Test|Warning|old']);
  const second = await restart(first, { overrides: { ...TARGETS, diagnostics: { enabled: false } }, status: { [UPTIME]: '45' }, extraCommands: failingReads(1) });
  await advance(second, MINUTE);
  assert.ok(warnings(second.mock).some((text) => text.includes('could not be read, they start empty')));
  assert.ok(titles(second.mock).length > 0, 'the restart alert made a write');
  assert.deepEqual(Object.keys(state(second.mock).issues), []);
});

test('a second failed read writes the state of memory and says so', async () => {
  const first = await boot({ status: { [DIAGNOSTICS]: [warning('old')] } });
  const second = await restart(first, { status: { [DIAGNOSTICS]: [warning('old'), warning('new')] }, extraCommands: failingReads(3) });
  assert.ok(warnings(second.mock).some((text) => text.includes('could still not be read')));
  assert.ok(state(second.mock).issues['diagnostics:Test|Warning|new']);
});

test('the 21st alert held in the startup grace is dropped with one warning', async () => {
  //20 resolved diagnostics (their limit) and then a restart of the device
  const keys = Array.from({ length: 20 }, (_, i) => `w${i}`);
  const first = await boot({ status: { [DIAGNOSTICS]: keys.map((text) => warning(text)), [UPTIME]: '90000' } });
  const second = await restart(first, { overrides: HELD_GRACE, status: { [DIAGNOSTICS]: [], [UPTIME]: '45' } });
  assert.equal(state(second.mock).held.length, 20);
  assert.ok(!state(second.mock).held.some((item) => item.key === 'reboot'));
  assert.equal(warnings(second.mock).filter((text) => text.includes('alerts held in the startup grace')).length, 1);
});

test('23 hours with the endpoint down give few log lines and one warning per hour, and the end of the outage is one line', async () => {
  const run = await boot();
  run.mock.endpoint.up = false;
  set(run, DIAGNOSTICS, [warning('during the outage')]);
  await advance(run, 23 * HOUR);
  const lines = run.mock.logs.filter((entry) => ['info', 'warn', 'error'].includes(entry.level));
  assert.ok(lines.length <= 45, `${lines.length} lines at info or above`);
  const hourly = lines.map(logText).filter((line) => /message\(s\) waiting since/.test(line));
  assert.ok(hourly.length >= 20 && hourly.length <= 24, `${hourly.length} hourly lines`);
  assert.equal(run.mock.getStore(STORAGE)[NAME].outbox.length, 1);
  run.mock.endpoint.up = true;
  await advance(run, 2 * HOUR);
  assert.equal(run.mock.getStore(STORAGE)[NAME].outbox.length, 0);
  assert.ok(run.mock.logs.some((entry) => entry.level === 'info' && /works again: 1 waiting message/.test(logText(entry))));
});

test('a waiting alert expires after 24 hours', async () => {
  const run = await boot();
  run.mock.endpoint.up = false;
  set(run, DIAGNOSTICS, [warning('too old')]);
  await advance(run, 25 * HOUR);
  assert.equal(run.mock.getStore(STORAGE)[NAME].outbox.length, 0);
  assert.equal(warnings(run.mock).filter((line) => /expired and were dropped/.test(line)).length, 1);
  run.mock.endpoint.up = true;
  await advance(run, 3 * HOUR);
  assert.deepEqual(delivered(run.mock), [], 'it is gone');
});

test('an issue that comes back in the startup grace: neither its end nor its return is alerted', async () => {
  const first = await boot({ status: { [DIAGNOSTICS]: [warning('old')] } });
  assert.equal(delivered(first.mock).length, 1);
  const second = await restart(first, { overrides: HELD_GRACE, status: { [DIAGNOSTICS]: [] } });
  assert.equal(state(second.mock).held.length, 1);
  set(second, DIAGNOSTICS, [warning('old')]);
  await advance(second, 3 * HOUR);
  assert.deepEqual(titles(second.mock), [], 'it was reported before and is still open');
  set(second, DIAGNOSTICS, []);
  await advance(second, 5000);
  assert.deepEqual(titles(second.mock), ['Diagnostics resolved: old']);
});

test('a clock that is set back holds no alert back, neither in the startup grace nor in the cooldown', async () => {
  const grace = await boot({ overrides: HELD_GRACE, status: { [DIAGNOSTICS]: [warning('old')] } });
  await grace.clock.set(new Date(grace.clock.now - 5 * HOUR).toISOString());
  await advance(grace, 200000);
  assert.deepEqual(titles(grace.mock), ['Diagnostics Warning: old']);
  cleanupAll();
  const run = await boot({ overrides: { ...TARGETS, cooldownMinutes: 60 }, status: { [DIAGNOSTICS]: [warning('old')] } });
  set(run, DIAGNOSTICS, []);
  await advance(run, 5000);
  await run.clock.set(new Date(run.clock.now - 5 * HOUR).toISOString());
  set(run, DIAGNOSTICS, [warning('old')]);
  await advance(run, HOUR + MINUTE);
  assert.equal(titles(run.mock).filter((title) => title === 'Diagnostics Warning: old').length, 2);
});
