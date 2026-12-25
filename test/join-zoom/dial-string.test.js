import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  boot, cleanupAll, advance, dials, logs, setCalls, connectCall, endCall, hasWidget, tool, TOOLS_PANEL, W, FB, tap, answer
} from './helpers.js';
import { joinPanel, alerts, OFF } from './flow.js';

// helpers.js comes first: it registers the loader that maps 'xapi' to the mock, dial.js imports it
const { zoomDialString, advancedCodes } = await import('../../macros/join-zoom/dial.js');
const { ADVANCED } = await import('../../macros/join-zoom/constants.js');

afterEach(cleanupAll);

const DOMAIN = 'zoomcrc.com';

test('zoomDialString: id[.pass[.opts[.hostkey]]]@domain, empty fields at the end are left out', () => {
  assert.equal(zoomDialString({ meetingId: '123456789', domain: DOMAIN }), '123456789@zoomcrc.com');
  assert.equal(zoomDialString({ meetingId: '123456789', passcode: '42', domain: DOMAIN }), '123456789.42@zoomcrc.com');
  assert.equal(zoomDialString({ meetingId: '123456789', passcode: '42', options: '504', domain: DOMAIN }), '123456789.42.504@zoomcrc.com');
  assert.equal(zoomDialString({ meetingId: '123456789', passcode: '42', options: '504', hostKey: '12345678', domain: DOMAIN }),
    '123456789.42.504.12345678@zoomcrc.com');
});

test('zoomDialString: the fields in the middle stay when a later field has a value', () => {
  assert.equal(zoomDialString({ meetingId: '123456789', hostKey: '12345678', domain: DOMAIN }), '123456789...12345678@zoomcrc.com');
  assert.equal(zoomDialString({ meetingId: '123456789', options: '504', domain: DOMAIN }), '123456789..504@zoomcrc.com');
  assert.equal(zoomDialString({ meetingId: '123456789', passcode: '42', hostKey: '12345678', domain: 'zoom.example.com' }),
    '123456789.42..12345678@zoom.example.com');
});

test('regression of the upstream bug: a host key without options keeps the empty options field', () => {
  assert.equal(zoomDialString({ meetingId: '123456789', passcode: '42', options: '', hostKey: '12345678', domain: DOMAIN }),
    '123456789.42..12345678@zoomcrc.com');
});

test('advancedCodes: every option maps to its code, in the order of the table', () => {
  for (const option of ADVANCED.filter((entry) => !entry.dual)) {
    assert.deepEqual(advancedCodes({ [option.key]: true }, false), { codes: option.code, names: [option.key] }, option.key);
  }
  const all = Object.fromEntries(ADVANCED.filter((entry) => !entry.dual).map((entry) => [entry.key, true]));
  const result = advancedCodes(all, true);
  assert.equal(result.codes, ADVANCED.map((entry) => entry.code).join(''));
  assert.deepEqual(result.names, ADVANCED.map((entry) => entry.key));
  //the order of the object does not matter
  assert.equal(advancedCodes({ suppressReactions: true, cap720p: true, enableMusicMode: true }, false).codes, '100003306508');
});

test('advancedCodes: 308 follows the dual flag only, a key in the selection does not set it', () => {
  assert.equal(advancedCodes({ enableDualStream: true }, false).codes, '');
  assert.equal(advancedCodes({}, true).codes, '308');
  assert.equal(advancedCodes(undefined, false).codes, '');
  assert.equal(advancedCodes({ cap720p: 'yes' }, false).codes, '');
});

test('the default options are 504: the dial string of a participant', async () => {
  const run = await boot({ overrides: OFF });
  await joinPanel(run);
  assert.deepEqual(dials(run.mock), ['123456789.4242.504@zoomcrc.com']);
});

test('the host key follows the options: 123456789.42..12345678 when no option is on', async () => {
  const run = await boot({ overrides: { ...OFF, advancedOptions: { suppressZoomDtmfMenu: false } } });
  await joinPanel(run, { passcode: '42', hostKey: '12345678' });
  assert.deepEqual(dials(run.mock), ['123456789.42..12345678@zoomcrc.com']);
});

test('the options from the configuration are in the dial string, in the order of the table', async () => {
  const run = await boot({ overrides: { ...OFF, advancedOptions: { suppressReactions: true, cap720p: true, aes256Encryption: true } } });
  await joinPanel(run, { hostKey: '12345678' });
  assert.deepEqual(dials(run.mock), ['123456789.4242.100003100009504508.12345678@zoomcrc.com']);
});

test('an unknown advanced option and enableDualStream produce a warning each', async () => {
  const { mock } = await boot({ overrides: { advancedOptions: { enableDualStream: true, madeUpOption: true } } });
  const warnings = logs(mock, 'warn').map((l) => JSON.stringify(l.args));
  assert.equal(warnings.filter((w) => w.includes('madeUpOption')).length, 1);
  assert.equal(warnings.filter((w) => w.includes('enableDualStream')).length, 1);
});

test('an advanced option that is not true or false falls back to its default with a warning', async () => {
  const run = await boot({ overrides: { ...OFF, advancedOptions: { cap720p: 'yes', suppressZoomDtmfMenu: 0 } } });
  assert.equal(logs(run.mock, 'warn').filter((l) => /advancedOptions/.test(JSON.stringify(l.args))).length, 2);
  await joinPanel(run);
  assert.deepEqual(dials(run.mock), ['123456789.4242.504@zoomcrc.com']);
});

test('dualScreen On adds 308', async () => {
  const run = await boot({ overrides: { dualScreen: 'On' } });
  await joinPanel(run);
  assert.deepEqual(dials(run.mock), ['123456789.4242.308504@zoomcrc.com']);
});

test('dualScreen Off does not add 308, also with both outputs connected (upstream set it for Off)', async () => {
  const run = await boot({
    overrides: OFF,
    status: { 'Video Output Connector 1 Connected': 'True', 'Video Output Connector 2 Connected': 'True' }
  });
  await joinPanel(run);
  assert.deepEqual(dials(run.mock), ['123456789.4242.504@zoomcrc.com']);
});

test('dualScreen On, Off and a lower case value are accepted, anything else falls back to Auto with a warning', async () => {
  let run = await boot({ overrides: { dualScreen: 'on' } });
  await joinPanel(run);
  assert.match(dials(run.mock)[0], /\.308504@/);
  assert.equal(logs(run.mock, 'warn').length, 0);
  await cleanupAll();
  run = await boot({ overrides: { dualScreen: 'sometimes' } });
  assert.equal(logs(run.mock, 'warn').filter((l) => /dualScreen/.test(JSON.stringify(l.args))).length, 1);
});

for (const [one, two, expected] of [
  ['True', 'True', '308504'], ['True', 'False', '504'], ['False', 'True', '504'], ['False', 'False', '504']
]) {
  test(`dualScreen Auto: output 1 ${one}, output 2 ${two} gives ${expected}`, async () => {
    const run = await boot({
      overrides: { dualScreen: 'Auto' },
      status: { 'Video Output Connector 1 Connected': one, 'Video Output Connector 2 Connected': two }
    });
    await joinPanel(run);
    assert.deepEqual(dials(run.mock), [`123456789.4242.${expected}@zoomcrc.com`]);
  });
}

test('dualScreen Auto: an output that cannot be read counts as not connected', async () => {
  const run = await boot({ overrides: { dualScreen: 'Auto' }, status: { 'Video Output Connector 1 Connected': 'True' } });
  run.mock.failStatus('Video Output Connector 2 Connected');
  await joinPanel(run);
  assert.deepEqual(dials(run.mock), ['123456789.4242.504@zoomcrc.com']);
});

test('sipDomain: a changed domain is dialled', async () => {
  const run = await boot({ overrides: { ...OFF, sipDomain: 'Zoom.Example.com' } });
  await joinPanel(run);
  assert.deepEqual(dials(run.mock), ['123456789.4242.504@zoom.example.com']);
});

test('sipDomain: a value that is no host name falls back to zoomcrc.com with a warning', async () => {
  for (const bad of ['zoom crc.com', 'a@b.com', '', 'zoom..com', 42]) {
    const run = await boot({ overrides: { ...OFF, sipDomain: bad } });
    assert.equal(logs(run.mock, 'warn').filter((l) => /sipDomain/.test(JSON.stringify(l.args))).length, 1, String(bad));
    await joinPanel(run);
    assert.deepEqual(dials(run.mock), ['123456789.4242.504@zoomcrc.com'], String(bad));
    await cleanupAll();
  }
});

test('extraDomains count as Zoom for the Zoom Tools but are never dialled', async () => {
  const run = await boot({ overrides: { ...OFF, extraDomains: ['lej.zmeu.us', 'ZMEU.us'] } });
  await joinPanel(run);
  assert.ok(dials(run.mock).every((number) => number.endsWith('@zoomcrc.com')));
  await endCall(run);
  await connectCall(run, '123456789.4242.504@lej.zmeu.us', '2');
  assert.ok(run.mock.panels.has(TOOLS_PANEL), 'Zoom Tools for a call that Zoom X redirected to lej.zmeu.us');
  await endCall(run, '2');
  assert.equal(run.mock.panels.has(TOOLS_PANEL), false);
  await connectCall(run, '123456789.4242.504@zmeu.us', '3');
  assert.ok(run.mock.panels.has(TOOLS_PANEL));
});

test('extraDomains: a value that is no host name is left out with a warning', async () => {
  const run = await boot({ overrides: { extraDomains: ['lej.zmeu.us', 'not a domain'] } });
  assert.equal(logs(run.mock, 'warn').filter((l) => /extraDomains/.test(JSON.stringify(l.args))).length, 1);
  await connectCall(run, '1@lej.zmeu.us');
  assert.ok(run.mock.panels.has(TOOLS_PANEL));
  await endCall(run);
  await connectCall(run, '1@not a domain', '2');
  assert.equal(run.mock.panels.has(TOOLS_PANEL), false);
});

test('without extraDomains a call to another domain is not a Zoom call', async () => {
  const run = await boot();
  await connectCall(run, '123456789.4242.504@lej.zmeu.us');
  assert.equal(run.mock.panels.has(TOOLS_PANEL), false);
});

test('a dial whose connection was ended by the user before it connected shows no alert', async () => {
  const run = await boot({ overrides: OFF });
  await joinPanel(run);
  setCalls(run.mock, [{ id: '1', Status: 'Dialling', RemoteNumber: '123456789.4242.504@zoomcrc.com' }]);
  await advance(run);
  setCalls(run.mock, []);
  run.mock.emit('CallDisconnect', { CallId: '1', CauseType: 'LocalDisconnect' });
  await advance(run);
  assert.equal(alerts(run.mock).length, 0);
});

test('a dial that ends with another cause before it connected shows the alert', async () => {
  const run = await boot({ overrides: OFF });
  await joinPanel(run);
  setCalls(run.mock, [{ id: '1', Status: 'Dialling', RemoteNumber: '123456789.4242.504@zoomcrc.com' }]);
  await advance(run);
  setCalls(run.mock, []);
  run.mock.emit('CallDisconnect', { CallId: '1', CauseType: 'RemoteDisconnect' });
  await advance(run);
  assert.equal(alerts(run.mock).length, 1);
  assert.match(alerts(run.mock)[0].Text, /could not be called/);
});

test('a call that does not connect within two minutes shows the alert and frees the next dial', async () => {
  const run = await boot({ overrides: OFF });
  await joinPanel(run);
  setCalls(run.mock, [{ id: '1', Status: 'Dialling', RemoteNumber: '123456789.4242.504@zoomcrc.com' }]);
  await advance(run, 119000);
  assert.equal(alerts(run.mock).length, 0);
  await advance(run, 1000);
  assert.equal(alerts(run.mock).length, 1);
  await endCall(run);
  await joinPanel(run, { id: '987654321' });
  assert.equal(dials(run.mock).length, 2);
});

test('a host call that connects while the dial is answered gets the host page', async () => {
  const run = await boot({
    overrides: OFF,
    extraCommands: {
      dial: (args, _body, api) => {
        api.mock.records.push({ kind: 'dial', args });
        api.status.set('Call', [{ id: '1', Status: 'Connected', CallType: 'Video', RemoteNumber: '123456789@zoomcrc.com' }]);
        return { CallId: 1 };
      }
    }
  });
  //the device shows the call without the host key: the number alone does not tell the host
  await tap(run, W.meetingIdEnter);
  await answer(run, FB.meetingId, '123456789');
  await tap(run, W.passcodeEnter);
  await answer(run, FB.passcode, '4242');
  await tap(run, W.role, 'host');
  await answer(run, FB.hostKey, '12345678');
  await tap(run, W.connect);
  assert.deepEqual(dials(run.mock), ['123456789.4242.504.12345678@zoomcrc.com']);
  await advance(run);
  assert.ok(run.mock.panels.has(TOOLS_PANEL));
  assert.ok(hasWidget(run.mock, tool('ToggleRecord'), TOOLS_PANEL), 'host page');
});
