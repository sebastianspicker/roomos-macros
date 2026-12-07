import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  boot, restart, advance, cleanupAll, set, delivered, titles, warnings, infoLines, PERIPHERALS, TOUCH, NAVIGATOR, CAMERA, MINUTE, TARGETS, PREFIX, STORAGE, NAME
} from './helpers.js';
import { assertContract } from '../support/contract.js';

afterEach(cleanupAll);

const state = (mock) => mock.getStore(STORAGE)[NAME].state;
const touch = (n, status = 'Connected') => ({ ID: `touch-${n}`, Type: 'TouchPanel', Name: `Panel ${n}`, Status: status });

const INPUT = { connector: 2, name: 'INOGENI', expect: 'Connected' };
const INPUTS = { ...TARGETS, inputs: { list: [INPUT] } };
const CONNECTED = 'Video Input Connector 2 Connected';
const SIP = 'SIP Registration 1 Status';
const WEBEX = 'Webex Status';
const HOUR_MS = 60 * MINUTE;

// --- peripherals ---------------------------------------------------------------------------------------------------------

test('peripherals: a touch panel that is away for more than 60 seconds is alerted, and again when it is back', async () => {
  const run = await boot();
  set(run, PERIPHERALS, [{ ...TOUCH, Status: 'Disconnected' }]);
  await advance(run, 59000);
  assert.deepEqual(delivered(run.mock), [], 'not within the grace');
  await advance(run, 2000);
  assert.deepEqual(titles(run.mock), ['TouchPanel not connected: Cisco Touch 10']);
  assert.equal(delivered(run.mock)[0].text, 'Cisco Touch 10 (TouchPanel) reports "Disconnected" instead of "Connected".');
  assert.equal(delivered(run.mock)[0].fields.Check, 'peripherals');
  await advance(run, 10 * MINUTE);
  assert.equal(delivered(run.mock).length, 1, 'once');
  set(run, PERIPHERALS, [TOUCH]);
  await advance(run, 5000);
  assert.deepEqual(titles(run.mock).slice(1), ['TouchPanel connected again: Cisco Touch 10']);
  assertContract(run.mock, { prefix: PREFIX });
});

test('peripherals: a device that is back within the grace is never alerted', async () => {
  const run = await boot();
  set(run, PERIPHERALS, [{ ...TOUCH, Status: 'Disconnected' }]);
  await advance(run, 30000);
  set(run, PERIPHERALS, [TOUCH]);
  await advance(run, 5 * MINUTE);
  assert.deepEqual(delivered(run.mock), []);
});

test('peripherals: a device that disappears from the list counts as away, a Navigator as well', async () => {
  const run = await boot({ status: { [PERIPHERALS]: [TOUCH, NAVIGATOR] } });
  set(run, PERIPHERALS, [TOUCH]);
  await advance(run, 61000);
  assert.deepEqual(titles(run.mock), ['Navigator not connected: Cisco Room Navigator']);
  assert.match(delivered(run.mock)[0].text, /reports "not listed"/);
  set(run, PERIPHERALS, [TOUCH, NAVIGATOR]);
  await advance(run, 5000);
  assert.equal(titles(run.mock).at(-1), 'Navigator connected again: Cisco Room Navigator');
});

test('peripherals: other types are not watched, and a device that was never connected is not alerted', async () => {
  const run = await boot();
  set(run, PERIPHERALS, [TOUCH, { ...CAMERA, Status: 'Disconnected' }, { ...NAVIGATOR, Status: 'Disconnected' }]);
  await advance(run, 10 * MINUTE);
  assert.deepEqual(delivered(run.mock), []);
});

test('peripherals: types and graceSeconds are configurable, ignoreIds drops a device that was removed on purpose', async () => {
  const run = await boot({
    overrides: { ...TARGETS, peripherals: { types: ['Camera'], graceSeconds: 10 } }, status: { [PERIPHERALS]: [TOUCH, CAMERA] }
  });
  set(run, PERIPHERALS, [{ ...TOUCH, Status: 'Disconnected' }, { ...CAMERA, Status: 'Disconnected' }]);
  await advance(run, 11000);
  assert.deepEqual(titles(run.mock), ['Camera not connected: Camera']);
  cleanupAll();
  const ignoring = await boot({ overrides: { ...TARGETS, peripherals: { ignoreIds: ['touch-1'] } } });
  set(ignoring, PERIPHERALS, []);
  await advance(ignoring, 10 * MINUTE);
  assert.deepEqual(delivered(ignoring.mock), []);
});

test('peripherals: the devices that were connected are remembered over a restart', async () => {
  const first = await boot();
  const second = await restart(first, { status: { [PERIPHERALS]: [] } });
  await advance(second, 61000);
  assert.deepEqual(titles(second.mock), ['TouchPanel not connected: Cisco Touch 10']);
  assert.match(delivered(second.mock)[0].text, /not listed/);
});

test('peripherals: a device without the status gets one info line', async () => {
  const run = await boot({ status: { [PERIPHERALS]: undefined } });
  assert.equal(infoLines(run.mock).filter((line) => line.includes(`Status ${PERIPHERALS} does not exist`)).length, 1);
  assert.deepEqual(warnings(run.mock), []);
});

// --- inputs --------------------------------------------------------------------------------------------------------------

test('inputs: the default list is empty, nothing is watched', async () => {
  const run = await boot({ status: { [CONNECTED]: 'False' } });
  await advance(run, 10 * MINUTE);
  assert.deepEqual(delivered(run.mock), []);
});

test('inputs: an input that differs for more than 120 seconds is alerted, and again when it is as expected', async () => {
  const run = await boot({ overrides: INPUTS, status: { [CONNECTED]: 'True' } });
  assert.deepEqual(delivered(run.mock), []);
  set(run, CONNECTED, 'False');
  await advance(run, 119000);
  assert.deepEqual(delivered(run.mock), []);
  await advance(run, 2000);
  assert.deepEqual(titles(run.mock), ['Video input not as expected: INOGENI']);
  assert.equal(delivered(run.mock)[0].text, 'Connector 2 (INOGENI) reports "False", expected "Connected".');
  assert.equal(delivered(run.mock)[0].fields.Check, 'input');
  await advance(run, 5 * MINUTE);
  assert.equal(delivered(run.mock).length, 1);
  set(run, CONNECTED, 'True');
  await advance(run, 5000);
  assert.deepEqual(titles(run.mock).slice(1), ['Video input as expected again: INOGENI']);
});

test('inputs: a flicker shorter than the grace sends nothing', async () => {
  const run = await boot({ overrides: INPUTS, status: { [CONNECTED]: 'True' } });
  set(run, CONNECTED, 'False');
  await advance(run, 60000);
  set(run, CONNECTED, 'True');
  await advance(run, 10 * MINUTE);
  assert.deepEqual(delivered(run.mock), []);
});

test('inputs: an input that is wrong at the start is alerted after its grace; expect and graceSeconds can be set per input', async () => {
  const run = await boot({
    overrides: { ...TARGETS, inputs: { graceSeconds: 120, list: [{ connector: 2, name: 'Laptop', expect: 'Disconnected', graceSeconds: 30 }, { connector: 3 }] } },
    status: { [CONNECTED]: 'True', 'Video Input Connector 3 Connected': 'False' }
  });
  await advance(run, 31000);
  assert.deepEqual(titles(run.mock), ['Video input not as expected: Laptop']);
  assert.equal(delivered(run.mock)[0].text, 'Connector 2 (Laptop) reports "True", expected "Disconnected".');
  await advance(run, 100000);
  assert.deepEqual(titles(run.mock), ['Video input not as expected: Laptop', 'Video input not as expected: Input 3']);
});

test('inputs: the value Connected/Disconnected of a software version is understood as well', async () => {
  const run = await boot({ overrides: INPUTS, status: { [CONNECTED]: 'Connected' } });
  await advance(run, 5 * MINUTE);
  assert.deepEqual(delivered(run.mock), []);
  set(run, CONNECTED, 'Disconnected');
  await advance(run, 121000);
  assert.equal(delivered(run.mock).length, 1);
});

test('inputs: a connector the device does not have is skipped with one info line, the others still work', async () => {
  const run = await boot({
    overrides: { ...TARGETS, inputs: { list: [{ connector: 2, name: 'INOGENI' }, { connector: 7, name: 'Nothing' }] } }, status: { [CONNECTED]: 'True' }
  });
  assert.equal(infoLines(run.mock).filter((line) => line.includes('Video Input Connector 7 Connected does not exist')).length, 1);
  assert.deepEqual(warnings(run.mock), []);
  set(run, CONNECTED, 'False');
  await advance(run, 121000);
  assert.equal(delivered(run.mock).length, 1);
});

test('inputs: with the status missing for every input only that check is off', async () => {
  const run = await boot({ overrides: INPUTS });
  assert.equal(infoLines(run.mock).filter((line) => line.includes('Video Input Connector 2 Connected does not exist')).length, 1);
  assert.ok(infoLines(run.mock).some((line) => line.includes('Health_Monitor is watching: diagnostics, peripherals')));
});

// --- registration --------------------------------------------------------------------------------------------------------

test('registration: SIP that was registered and is not for more than 300 seconds is alerted, and again when it registers', async () => {
  const run = await boot({ status: { [SIP]: 'Registered' } });
  set(run, SIP, 'Failed');
  await advance(run, 299000);
  assert.deepEqual(delivered(run.mock), []);
  await advance(run, 2000);
  assert.deepEqual(titles(run.mock), ['SIP registration lost']);
  assert.equal(delivered(run.mock)[0].text, 'The SIP registration status is "Failed" instead of "Registered".');
  assert.equal(delivered(run.mock)[0].severity, 'error');
  set(run, SIP, 'Registered');
  await advance(run, 5000);
  assert.deepEqual(titles(run.mock).slice(1), ['SIP registered again']);
});

test('registration: SIP that was never registered is not alerted', async () => {
  const run = await boot({ status: { [SIP]: 'Inactive' } });
  await advance(run, HOUR_MS);
  assert.deepEqual(delivered(run.mock), []);
});

test('registration: SIP that was registered before a restart is still watched after it', async () => {
  const first = await boot({ status: { [SIP]: 'Registered' } });
  const second = await restart(first, { status: { [SIP]: 'Deregister' } });
  await advance(second, 301000);
  assert.deepEqual(titles(second.mock), ['SIP registration lost']);
});

test('registration: the status path of a device without SIP is skipped with one info line', async () => {
  const run = await boot();
  assert.equal(infoLines(run.mock).filter((line) => line.includes('SIP Registration 1 Status does not exist')).length, 1);
  assert.equal(infoLines(run.mock).filter((line) => line.includes('Webex Status does not exist')).length, 1);
  assert.deepEqual(warnings(run.mock), []);
});

test('registration: the path Status SIP Registration Status is used when the indexed one is missing', async () => {
  const run = await boot({ status: { 'SIP Registration Status': 'Registered' } });
  set(run, 'SIP Registration Status', 'Failed');
  await advance(run, 301000);
  assert.deepEqual(titles(run.mock), ['SIP registration lost']);
});

test('registration: Webex is watched the same way, and sip: false / webex: false switch a check off', async () => {
  const run = await boot({ status: { [WEBEX]: 'Registered', [SIP]: 'Registered' }, overrides: { ...TARGETS, registration: { sip: false } } });
  set(run, SIP, 'Failed');
  set(run, WEBEX, 'Unregistered');
  await advance(run, 301000);
  assert.deepEqual(titles(run.mock), ['Webex registration lost']);
  set(run, WEBEX, 'Registered');
  await advance(run, 5000);
  assert.equal(titles(run.mock).at(-1), 'Webex registered again');
  cleanupAll();
  const off = await boot({ status: { [WEBEX]: 'Registered' }, overrides: { ...TARGETS, registration: { webex: false } } });
  set(off, WEBEX, 'Unregistered');
  await advance(off, HOUR_MS);
  assert.deepEqual(delivered(off.mock), []);
});

test('registration: graceSeconds sets the grace', async () => {
  const run = await boot({ status: { [SIP]: 'Registered' }, overrides: { ...TARGETS, registration: { graceSeconds: 20 } } });
  set(run, SIP, 'Failed');
  await advance(run, 21000);
  assert.equal(delivered(run.mock).length, 1);
});

test('a peripheral list that became empty is read as empty, the missing device is alerted', async () => {
  const run = await boot({ emptyListRejects: true });
  set(run, PERIPHERALS, []);
  await advance(run, 70000);
  assert.equal(delivered(run.mock).length, 1);
  assert.equal(delivered(run.mock)[0].fields.Check, 'peripherals');
  assert.deepEqual(warnings(run.mock), []);
});

test('a type that is not watched any more is forgotten: its devices are not reported as missing', async () => {
  const first = await boot();
  assert.ok(first.mock.getStore(STORAGE)[NAME].peripherals['touch-1']);
  const second = await restart(first, { overrides: { ...TARGETS, peripherals: { types: ['Navigator'] } } });
  await advance(second, 10 * MINUTE);
  assert.deepEqual(delivered(second.mock), []);
  assert.deepEqual(second.mock.getStore(STORAGE)[NAME].peripherals, {});
});

test('known devices are limited to 50, and long names and types are cut to 100 characters', async () => {
  const devices = Array.from({ length: 60 }, (_, i) => touch(i));
  devices[0] = { ...devices[0], Name: 'N'.repeat(300), Type: 'TouchPanel' };
  const run = await boot({ status: { [PERIPHERALS]: devices } });
  const known = run.mock.getStore(STORAGE)[NAME].peripherals;
  assert.equal(Object.keys(known).length, 50);
  assert.equal(known['touch-0'].name.length, 100);
});

test('the key of a device with a very long ID is cut, and two long IDs with the same beginning stay apart', async () => {
  const id = (end) => `${'x'.repeat(250)}${end}`;
  const run = await boot({ status: { [PERIPHERALS]: [{ ...TOUCH, ID: id('A') }, { ...TOUCH, ID: id('B') }] } });
  set(run, PERIPHERALS, [{ ...TOUCH, ID: id('A'), Status: 'Disconnected' }, { ...TOUCH, ID: id('B'), Status: 'Disconnected' }]);
  await advance(run, 61000);
  const keys = Object.keys(state(run.mock).issues);
  assert.equal(keys.length, 2);
  assert.ok(keys.every((key) => key.length <= 200));
  assert.equal(delivered(run.mock).length, 2);
});
