import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  boot, cleanupAll, WITH_BYPASS, advance, calls, setCalls, outgoing, incoming, disconnects, rejects, alerts, warnings, errors, allLogs, logsOf, messageOf, PREFIX
} from './helpers.js';
import { assertContract } from '../support/contract.js';

afterEach(cleanupAll);

const infoLines = (mock) => logsOf(mock, 'info').map(messageOf);

test('without an allow list the guard does nothing: one warning, no hang-up, no panel', async () => {
  const run = await boot({ overrides: { allow: [] } });
  await calls(run, [outgoing('1', 'sip:anyone@evil.example')]);
  await advance(run, 10000);
  assert.deepEqual(disconnects(run.mock), []);
  assert.equal(alerts(run.mock).length, 0);
  assert.equal(run.mock.panelXml.size, 0);
  assert.deepEqual(warnings(run.mock), ['There is no allow list, Call_Guard does nothing']);
  assertContract(run.mock, { prefix: PREFIX, allowLogs: [/There is no allow list/] });
});

test('an allow list with only invalid entries fails closed: all calls are blocked except alwaysAllow, the bypass is installed', async () => {
  const run = await boot({ overrides: { allow: ['zoomcrc'], ...WITH_BYPASS } });
  await calls(run, [outgoing('1', 'x@zoomcrc.com'), outgoing('2', '112')]);
  assert.deepEqual(disconnects(run.mock), [{ CallId: 1 }]);
  assert.equal(errors(run.mock).filter((line) => /Every entry of allow is invalid/.test(line)).length, 1);
  assert.ok(run.mock.panelXml.size > 0);
});

for (const allow of ['zoomcrc.com', null]) {
  test(`a mistyped allow (${JSON.stringify(allow)}) fails closed: calls are hung up, emergency calls go through, an error is logged`, async () => {
    const run = await boot({ overrides: { allow } });
    await calls(run, [outgoing('1', 'x@zoomcrc.com'), outgoing('2', '112')]);
    assert.deepEqual(disconnects(run.mock), [{ CallId: 1 }]);
    assert.equal(errors(run.mock).filter((line) => /Every entry of allow is invalid/.test(line)).length, 1);
    assert.ok(!warnings(run.mock).includes('There is no allow list, Call_Guard does nothing'));
  });
}

test('an address with an @ after ; or ? is not allowed: the call is hung up', async () => {
  const run = await boot();
  await calls(run, [outgoing('1', 'zoomcrc.com;a@evil.com'), outgoing('2', '112;a@evil.com')]);
  assert.deepEqual(disconnects(run.mock).map((d) => d.CallId), [1, 2]);
});

test('an outgoing call to a destination that is not allowed is hung up and the room gets an alert with the host', async () => {
  const run = await boot();
  await calls(run, [outgoing('7', 'sip:Someone@Evil.example:5060')]);
  assert.deepEqual(disconnects(run.mock), [{ CallId: 7 }]);
  assert.equal(alerts(run.mock).length, 1);
  assert.equal(alerts(run.mock)[0].Title, 'Call not allowed');
  assert.equal(alerts(run.mock)[0].Text, 'Calls to evil.example are not allowed here. The call was ended. Need it? Ask AV/IT support.');
  assert.ok(infoLines(run.mock).includes('Call blocked'));
  //decided once
  await calls(run, [outgoing('7', 'sip:Someone@Evil.example:5060', { Status: 'Ringing' })]);
  await advance(run, 10000);
  assert.equal(disconnects(run.mock).length, 1);
  assert.equal(alerts(run.mock).length, 1);
  assertContract(run.mock, { prefix: PREFIX });
});

test('the alert for a number names no destination, and it is in German on a German device', async () => {
  const run = await boot({ overrides: { language: 'de' } });
  await calls(run, [outgoing('1', '+4915112345678')]);
  assert.deepEqual(disconnects(run.mock), [{ CallId: 1 }]);
  assert.equal(alerts(run.mock)[0].Title, 'Anruf nicht erlaubt');
  assert.equal(alerts(run.mock)[0].Text, 'Dieser Anruf ist hier nicht erlaubt und wurde beendet. Bei Bedarf: Medientechnik fragen.');
  assert.ok(!JSON.stringify(alerts(run.mock)).includes('4915112345678'));
});

test('destinations on the list are not touched: domain, subdomain, leading-dot subdomain, number, prefix', async () => {
  const run = await boot();
  const allowed = ['sip:a@zoomcrc.com', 'b@x.zoomcrc.com', 'c@room.uni.example', '+4930123456', '+493419999', 'tel:+49 341 55'];
  await calls(run, allowed.map((number, index) => outgoing(String(index + 1), number)));
  await advance(run, 10000);
  assert.deepEqual(disconnects(run.mock), []);
  assert.equal(alerts(run.mock).length, 0);
  assert.equal(infoLines(run.mock).filter((line) => line === 'Call allowed').length, allowed.length);
  assertContract(run.mock, { prefix: PREFIX });
});

test('near misses are blocked: the bare domain of a leading-dot entry, a longer number, a look-alike host', async () => {
  const run = await boot();
  await calls(run, [outgoing('1', 'u@uni.example'), outgoing('2', '+49301234567'), outgoing('3', 'u@zoomcrc.com.evil.example'), outgoing('4', '+4930')]);
  assert.deepEqual(disconnects(run.mock).map((d) => d.CallId), [1, 2, 3, 4]);
});

test('emergency numbers are never blocked, also with the list not naming them; the list can be extended with numbers', async () => {
  const run = await boot();
  await calls(run, [outgoing('1', '112'), outgoing('2', '110'), outgoing('3', '911'), outgoing('4', 'tel:112'), outgoing('5', '112@evil.example'), outgoing('6', '1.1.2')]);
  assert.deepEqual(disconnects(run.mock).map((d) => d.CallId), [3, 5, 6]);
  const extended = await boot({ overrides: { alwaysAllow: ['911', 'sos.example', 'prefix:11'] } });
  await calls(extended, [outgoing('1', '911'), outgoing('2', '112'), outgoing('3', 'x@sos.example')]);
  assert.deepEqual(disconnects(extended.mock).map((d) => d.CallId), [3]);
  assert.equal(warnings(extended.mock).filter((line) => line.includes('only exact numbers')).length, 2);
});

test('a late number: the call waits, the decision is made when the number shows up', async () => {
  const run = await boot();
  await calls(run, [outgoing('1', '')]);
  await advance(run, 1000);
  assert.deepEqual(disconnects(run.mock), []);
  await calls(run, [outgoing('1', 'x@evil.example', { Status: 'Ringing' })]);
  assert.deepEqual(disconnects(run.mock), [{ CallId: 1 }]);
  await advance(run, 10000);
  assert.equal(disconnects(run.mock).length, 1, 'the wait timer does not decide again');

  const second = await boot();
  await calls(second, [outgoing('1', '')]);
  await calls(second, [outgoing('1', 'x@zoomcrc.com')]);
  await advance(second, 10000);
  assert.deepEqual(disconnects(second.mock), []);
  assert.equal(alerts(second.mock).length, 0);
});

test('the CallbackNumber is used when the RemoteNumber stays empty', async () => {
  const run = await boot();
  await calls(run, [{ id: '1', Direction: 'Outgoing', Status: 'Dialling', RemoteNumber: '', CallbackNumber: 'sip:x@evil.example' }]);
  assert.deepEqual(disconnects(run.mock), [{ CallId: 1 }]);
});

test('unknownAction disconnect (opt-in): a call without a number is hung up after numberWaitMs, or when it connects', async () => {
  const run = await boot({ overrides: { numberWaitMs: 2000, unknownAction: 'disconnect' } });
  await calls(run, [outgoing('1', '')]);
  await advance(run, 1500);
  assert.deepEqual(disconnects(run.mock), []);
  await advance(run, 700);
  assert.deepEqual(disconnects(run.mock), [{ CallId: 1 }]);
  assert.equal(alerts(run.mock).at(-1).Text, 'The destination of this call could not be checked. The call was ended.');

  await calls(run, [outgoing('1', ''), outgoing('2', '', { Status: 'Connected' })]);
  assert.deepEqual(disconnects(run.mock), [{ CallId: 1 }, { CallId: 2 }], 'at once when connected');
});

test('unknownAction allow is the default: a call without a number is left alone, with a warning for each call', async () => {
  const run = await boot();
  await calls(run, [outgoing('1', ''), outgoing('2', '', { Status: 'Connected' })]);
  await advance(run, 6000);
  assert.deepEqual(disconnects(run.mock), []);
  assert.equal(alerts(run.mock).length, 0);
  assert.equal(warnings(run.mock).filter((line) => line.includes('Call allowed: its destination was not reported')).length, 2);
  assertContract(run.mock, { prefix: PREFIX, allowLogs: [/was not reported in time/] });
});

test('numberWaitMs defaults to 5000: nothing is decided before', async () => {
  const run = await boot({ overrides: { unknownAction: 'disconnect' } });
  await calls(run, [outgoing('1', '')]);
  await advance(run, 4500);
  assert.deepEqual(disconnects(run.mock), []);
  await advance(run, 1000);
  assert.deepEqual(disconnects(run.mock), [{ CallId: 1 }]);
});

test('the event OutgoingCallIndication arms the wait; a call that never shows up in Status Call is forgotten', async () => {
  const run = await boot({ overrides: { unknownAction: 'disconnect', numberWaitMs: 3000 } });
  run.mock.emit('OutgoingCallIndication', { CallId: '4' });
  await advance(run, 500);
  await calls(run, [{ id: '4', Status: 'Dialling', RemoteNumber: '' }]);
  await advance(run, 2000);
  assert.deepEqual(disconnects(run.mock), []);
  await advance(run, 1500);
  assert.deepEqual(disconnects(run.mock), [{ CallId: 4 }], 'a call that is announced as outgoing needs no Direction');

  const second = await boot({ overrides: { unknownAction: 'disconnect', numberWaitMs: 3000 } });
  second.mock.emit('OutgoingCallIndication', { CallId: '4' });
  await advance(second, 500);
  await calls(second, [{ id: '4', Status: 'Dialling', RemoteNumber: 'x@zoomcrc.com' }]);
  await advance(second, 10000);
  assert.deepEqual(disconnects(second.mock), []);

  const gone = await boot({ overrides: { unknownAction: 'disconnect', numberWaitMs: 3000 } });
  gone.mock.emit('OutgoingCallIndication', { CallId: '5' });
  await advance(gone, 10000);
  assert.deepEqual(disconnects(gone.mock), [], 'nothing to hang up');
});

test('a call without a Direction waits; when it is not incoming by then it is outgoing', async () => {
  const run = await boot();
  await calls(run, [{ id: '1', Status: 'Dialling', RemoteNumber: 'x@evil.example' }]);
  await advance(run, 4000);
  assert.deepEqual(disconnects(run.mock), [], 'still waiting for a direction');
  await advance(run, 1500);
  assert.deepEqual(disconnects(run.mock), [{ CallId: 1 }]);

  const incomingLater = await boot({ overrides: { blockIncoming: true } });
  await calls(incomingLater, [{ id: '1', Status: 'Ringing', RemoteNumber: 'x@evil.example' }]);
  await advance(incomingLater, 2000);
  await calls(incomingLater, [incoming('1', 'x@evil.example')]);
  assert.deepEqual(rejects(incomingLater.mock), [{ CallId: 1 }]);
  assert.deepEqual(disconnects(incomingLater.mock), []);

  const emergency = await boot();
  await calls(emergency, [{ id: '1', Status: 'Dialling', RemoteNumber: '112' }]);
  await advance(emergency, 6000);
  assert.deepEqual(disconnects(emergency.mock), []);
});

test('incoming calls are left alone by default', async () => {
  const run = await boot();
  await calls(run, [incoming('1', 'x@evil.example'), incoming('2', '')]);
  await advance(run, 10000);
  assert.deepEqual(disconnects(run.mock), []);
  assert.deepEqual(rejects(run.mock), []);
});

test('blockIncoming: a ringing call from another remote is rejected, a connected one disconnected, an allowed one left alone', async () => {
  const run = await boot({ overrides: { blockIncoming: true } });
  await calls(run, [incoming('1', 'x@evil.example'), incoming('2', 'y@zoomcrc.com'), incoming('3', '+4915100000', { Status: 'Connected' })]);
  assert.deepEqual(rejects(run.mock), [{ CallId: 1 }]);
  assert.deepEqual(disconnects(run.mock), [{ CallId: 3 }]);
  assert.equal(alerts(run.mock)[0].Text, 'Calls from this caller are not allowed. The call was ended.');
  const unknown = await boot({ overrides: { blockIncoming: true, numberWaitMs: 1000, unknownAction: 'disconnect' } });
  await calls(unknown, [incoming('1', '')]);
  await advance(unknown, 1500);
  assert.deepEqual(rejects(unknown.mock), [{ CallId: 1 }]);
});

test('two calls at once are decided one by one', async () => {
  const run = await boot();
  await calls(run, [outgoing('1', 'x@zoomcrc.com'), outgoing('2', 'x@evil.example')]);
  assert.deepEqual(disconnects(run.mock), [{ CallId: 2 }]);
  //the second call is still listed: the first stays alone, a third is new
  await calls(run, [outgoing('1', 'x@zoomcrc.com', { Status: 'Connected' }), outgoing('2', 'x@evil.example'), outgoing('3', 'y@evil2.example')]);
  assert.deepEqual(disconnects(run.mock), [{ CallId: 2 }, { CallId: 3 }]);
});

test('a call that is already running at the start is checked', async () => {
  const run = await boot({ status: { Call: [{ id: '5', Direction: 'Outgoing', Status: 'Connected', RemoteNumber: 'x@evil.example' }] } });
  assert.deepEqual(disconnects(run.mock), [{ CallId: 5 }]);
  const ok = await boot({ status: { Call: [{ id: '5', Direction: 'Outgoing', Status: 'Connected', RemoteNumber: 'x@zoomcrc.com' }] } });
  assert.deepEqual(disconnects(ok.mock), []);
});

test('Zoom X: a running call shown as @lej.zmeu.us is hung up at the start with only zoomcrc.com, kept with the documented zmeu.us entry', async () => {
  const status = { Call: [{ id: '5', Direction: 'Outgoing', Status: 'Connected', RemoteNumber: '123456789@lej.zmeu.us' }] };
  const zoomOnly = await boot({ overrides: { allow: ['zoomcrc.com'] }, status });
  assert.deepEqual(disconnects(zoomOnly.mock), [{ CallId: 5 }]);
  const documented = await boot({ overrides: { allow: ['zoomcrc.com', 'zmeu.us'] }, status });
  assert.deepEqual(disconnects(documented.mock), []);
});

test('a call that is gone is forgotten: the same id is decided again', async () => {
  const run = await boot();
  await calls(run, [outgoing('1', 'x@zoomcrc.com')]);
  await calls(run, []);
  await calls(run, [outgoing('1', 'x@evil.example')]);
  assert.deepEqual(disconnects(run.mock), [{ CallId: 1 }]);
  setCalls(run.mock, []);
  run.mock.emit('CallDisconnect', { CallId: '1' });
  await advance(run, 100);
  await calls(run, [outgoing('1', 'x@evil.example')]);
  assert.equal(disconnects(run.mock).length, 2);
});

test('a hang-up that fails is tried 3 times with 1 s and 2 s pauses, the error comes after the last attempt, the next update tries again', async () => {
  const run = await boot();
  run.mock.failCommand('call disconnect', new Error('Call Disconnect failed'));
  await calls(run, [outgoing('1', 'x@evil.example')]);
  assert.equal(run.mock.commandsOf('call disconnect').length, 1);
  await advance(run, 800);
  assert.equal(run.mock.commandsOf('call disconnect').length, 1);
  await advance(run, 200);
  assert.equal(run.mock.commandsOf('call disconnect').length, 2);
  assert.deepEqual(errors(run.mock), [], 'no error before the last attempt');
  await advance(run, 2100);
  assert.equal(run.mock.commandsOf('call disconnect').length, 3);
  assert.equal(errors(run.mock).filter((line) => line.includes('could not be ended')).length, 1);
  assert.equal(alerts(run.mock).length, 0, 'no alert while the call goes on');
  await advance(run, 10000);
  assert.equal(run.mock.commandsOf('call disconnect').length, 3);
  //the call is still listed: the next update starts another round, which works now
  run.mock.clearFailures();
  await calls(run, [outgoing('1', 'x@evil.example', { Status: 'Ringing' })]);
  assert.equal(run.mock.commandsOf('call disconnect').length, 4);
  assert.equal(alerts(run.mock).length, 1);
  await calls(run, [outgoing('1', 'x@evil.example', { Status: 'Connected' })]);
  assert.equal(run.mock.commandsOf('call disconnect').length, 4, 'not again once it was accepted');
});

test('a slow hang-up of one call delays no other call; alerts are limited to one in 3 seconds', async () => {
  const run = await boot({
    extraCommands: {
      'call disconnect': (args, _body, { mock }) => {
        mock.records.push({ kind: 'call disconnect', args });
        return args.CallId === 1 ? new Promise(() => { }) : {};
      }
    }
  });
  await calls(run, [outgoing('1', 'x@evil.example'), outgoing('2', 'y@evil.example'), outgoing('3', 'z@evil.example')]);
  assert.deepEqual(disconnects(run.mock).map((d) => d.CallId), [1, 2, 3]);
  assert.equal(alerts(run.mock).length, 1, 'one alert for the burst');
  await calls(run, [outgoing('1', 'x@evil.example'), outgoing('4', 'z@evil.example')]);
  assert.equal(alerts(run.mock).length, 1);
  await advance(run, 3500);
  await calls(run, [outgoing('1', 'x@evil.example'), outgoing('5', 'z@evil.example')]);
  assert.equal(alerts(run.mock).length, 2);
});

test('a Status Call that cannot be read decides nothing; the read is retried and the call is decided on real data', async () => {
  const run = await boot({ overrides: { unknownAction: 'disconnect', numberWaitMs: 1000 } });
  run.mock.failStatus('Call', new Error('boom'));
  run.mock.emit('OutgoingCallIndication', { CallId: '9' });
  await advance(run, 20000);
  assert.deepEqual(disconnects(run.mock), [], 'unknownAction is not applied on a failed read');
  assert.deepEqual(alerts(run.mock), []);
  run.mock.clearFailures();
  setCalls(run.mock, [outgoing('9', '')]);
  await advance(run, 3000);
  assert.deepEqual(disconnects(run.mock), [{ CallId: 9 }]);
});

test('invalid options fall back to the default with a warning; invalid list entries are dropped', async () => {
  const run = await boot({
    overrides: { allow: ['zoomcrc.com', 'not valid', 7, 'prefix:1'], alwaysAllow: 'none', blockIncoming: 'yes', numberWaitMs: 5, unknownAction: 'maybe' }
  });
  const lines = warnings(run.mock);
  for (const text of ['allow[1]', 'allow[2]', 'allow[3]', 'alwaysAllow must be', 'blockIncoming must be', 'numberWaitMs must be', 'unknownAction must be']) {
    assert.equal(lines.filter((line) => line.includes(text)).length, 1, text);
  }
  assert.equal(lines.length, 7);
  //the defaults are in force: 112 is allowed, a bad entry allows nothing
  await calls(run, [outgoing('1', '112'), outgoing('2', 'x@zoomcrc.com'), outgoing('3', 'not valid')]);
  assert.deepEqual(disconnects(run.mock), [{ CallId: 3 }]);
  assertContract(run.mock, { prefix: PREFIX, allowLogs: [/is ignored/, /must be/] });
});

test('no log line holds a full number or the user part of an address', async () => {
  const run = await boot({ overrides: { blockIncoming: true } });
  await calls(run, [
    outgoing('1', '+4915112345678'), outgoing('2', 'sip:secretperson@evil.example'), outgoing('3', '+4930123456'), outgoing('4', 'sip:hiddenname@zoomcrc.com'),
    incoming('5', 'tel:+4917699887766')
  ]);
  const text = allLogs(run.mock);
  for (const marker of ['15112345678', 'secretperson', '4930123456', 'hiddenname', '17699887766']) {
    assert.ok(!text.includes(marker), `${marker} is in the log`);
  }
  for (const marker of ['evil.example', 'zoomcrc.com', '5678', '3456', '8766', '+49']) {
    assert.ok(!text.includes(marker), `${marker} is in the log`);
  }
  assert.ok(!/\d{3,}/.test(text.replace(/"timestamp":\d+/g, '')), 'no digit run of a number');
  assert.ok(text.includes('SIP URI') && text.includes('number'), 'the kind is logged');
});

test('a blocked call that was answered meanwhile is disconnected, not rejected again', async () => {
  const run = await boot({ overrides: { blockIncoming: true } });
  await calls(run, [incoming('1', 'x@evil.example')]);
  assert.deepEqual(rejects(run.mock), [{ CallId: 1 }]);
  //the reject was accepted, but the call was answered (AutoAnswer) and is still listed
  await advance(run, 11000);
  await calls(run, [incoming('1', 'x@evil.example', { Status: 'Connected' })]);
  assert.deepEqual(rejects(run.mock), [{ CallId: 1 }], 'no second reject');
  assert.deepEqual(disconnects(run.mock), [{ CallId: 1 }]);
});

test('a Reject that fails falls back to Disconnect', async () => {
  const run = await boot({ overrides: { blockIncoming: true } });
  run.mock.failCommand('call reject', new Error('Call Reject failed'));
  await calls(run, [incoming('1', 'x@evil.example')]);
  assert.equal(run.mock.commandsOf('call reject').length, 1);
  assert.deepEqual(disconnects(run.mock), [{ CallId: 1 }]);
});

test('emergency numbers survive a typo in alwaysAllow', async () => {
  const numbers = await boot({ overrides: { allow: ['zoomcrc.com'], alwaysAllow: [112, 110] } });
  await calls(numbers, [outgoing('1', '112'), outgoing('2', '110'), outgoing('3', '911')]);
  assert.deepEqual(disconnects(numbers.mock), [{ CallId: 3 }]);
  assert.deepEqual(errors(numbers.mock), []);
  cleanupAll();
  const invalid = await boot({ overrides: { allow: ['zoomcrc.com'], alwaysAllow: ['not valid', 1.5] } });
  await calls(invalid, [outgoing('1', '112'), outgoing('2', '110'), outgoing('3', '911')]);
  assert.deepEqual(disconnects(invalid.mock), [{ CallId: 3 }]);
  assert.equal(errors(invalid.mock).filter((line) => /Every entry of alwaysAllow is invalid, 112 and 110 are used/.test(line)).length, 1);
  cleanupAll();
  const none = await boot({ overrides: { allow: ['zoomcrc.com'], alwaysAllow: [] } });
  await calls(none, [outgoing('1', '112')]);
  assert.deepEqual(disconnects(none.mock), [{ CallId: 1 }], 'an empty list means none');
});

test('a call that was allowed because its number was missing is judged when the number shows up', async () => {
  const run = await boot({ overrides: { numberWaitMs: 1000 } });
  await calls(run, [outgoing('1', ''), outgoing('2', '')]);
  await advance(run, 1500);
  assert.deepEqual(disconnects(run.mock), [], 'unknownAction is allow');
  await calls(run, [outgoing('1', 'x@evil.example'), outgoing('2', 'x@zoomcrc.com')]);
  await advance(run, 100);
  assert.deepEqual(disconnects(run.mock).map((d) => d.CallId), [1]);
});

test('a running call whose number shows up only now is never cut off: it can be the emergency centre', async () => {
  const run = await boot({ overrides: { numberWaitMs: 1000 } });
  await calls(run, [outgoing('1', '', { Status: 'Connected' }), outgoing('2', '')]);
  await advance(run, 1500);
  await calls(run, [outgoing('1', '112@pbx.uni.test', { Status: 'Connected' }), outgoing('2', 'psap@pbx.uni.test', { Status: 'Connected' })]);
  await advance(run, 60000);
  assert.deepEqual(disconnects(run.mock), []);
  const lines = warnings(run.mock).filter((line) => /known only now/.test(line));
  assert.equal(lines.length, 2, 'one line per call');
  assert.ok(!JSON.stringify(run.mock.logs).includes('psap'), 'without the number');
});

test('a number that was seen once decides, also when the call connects without it', async () => {
  const run = await boot({ overrides: { numberWaitMs: 5000 } });
  await calls(run, [outgoing('1', 'x@evil.example', { Direction: '' })]);
  await calls(run, [outgoing('1', '', { Status: 'Connected' })]);
  await advance(run, 100);
  assert.deepEqual(disconnects(run.mock).map((d) => d.CallId), [1]);
});

test('a call that was connected and is on hold when its number shows up is not cut off either', async () => {
  const run = await boot();
  await calls(run, [outgoing('1', '', { Status: 'Connected' })]);
  await calls(run, [outgoing('1', '112@pbx.uni.test', { Status: 'OnHold' })]);
  await advance(run, 10000);
  assert.deepEqual(disconnects(run.mock), []);
});

test('112 and 110 stay allowed when alwaysAllow lists another number', async () => {
  const run = await boot({ overrides: { allow: ['zoomcrc.com'], alwaysAllow: ['999'] } });
  await calls(run, [outgoing('1', '112'), outgoing('2', '110'), outgoing('3', '999'), outgoing('4', '911')]);
  assert.deepEqual(disconnects(run.mock).map((d) => d.CallId), [4]);
});
