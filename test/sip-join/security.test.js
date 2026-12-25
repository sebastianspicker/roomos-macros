import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { boot, cleanupAll, tap, answer, advance, connectCall, endCall, dials, dtmf, alerts, allLogs, providers, IN_DIAL, DFN, NEVER, setCalls } from './helpers.js';
import { assertContract } from '../support/contract.js';
import { PROFILES, bootReady, restartReady } from '../support/macro-harness.js';

afterEach(cleanupAll);

// Distinctive values, so a scan of the logs finds them wherever they leak
const NUMBER = '97135792468';
const PIN = '8642097';

test('the meeting number is not logged (not even masked), the PIN, the dial string and the DTMF never', async () => {
  const run = await boot({ overrides: providers(DFN, { ...IN_DIAL, numberDigits: { min: 4, max: 12 }, pin: { ...IN_DIAL.pin, digits: { min: 4, max: 10 } } }) });
  //DFNconf: PIN as DTMF
  await tap(run);
  await advance(run, 0);
  run.mock.emit('UserInterface Message Prompt Response', { FeedbackId: run.mock.ui.filter((u) => u.kind === 'prompt display').at(-1).args.FeedbackId, OptionId: '1' });
  await advance(run, 100);
  await answer(run, 'number', NUMBER);
  await answer(run, 'pin', PIN);
  await connectCall(run, `${NUMBER}@conf.dfn.de`);
  await advance(run, 5000);
  await endCall(run);
  //the PIN in the dial string, an invalid entry
  await tap(run);
  run.mock.emit('UserInterface Message Prompt Response', { FeedbackId: run.mock.ui.filter((u) => u.kind === 'prompt display').at(-1).args.FeedbackId, OptionId: '2' });
  await advance(run, 100);
  await answer(run, 'number', `${NUMBER}@evil.com`);
  await answer(run, 'number', NUMBER);
  await answer(run, 'pin', PIN);
  setCalls(run.mock, [{ id: '1', Status: 'Dialling', RemoteNumber: `${NUMBER}*${PIN}@bridge.example.org` }]);
  await advance(run, 100);
  await endCall(run, '1', { CauseType: 'RemoteDisconnect' });

  assert.deepEqual(dials(run.mock), [`${NUMBER}@conf.dfn.de`, `${NUMBER}*${PIN}@bridge.example.org`]);
  assert.deepEqual(dtmf(run.mock).map((d) => d.DTMFString), [`${PIN}#`]);

  const logged = allLogs(run.mock);
  assert.ok(logged.length > 200, 'there is something to scan');
  for (const secret of [NUMBER, PIN, `${PIN}#`, '@conf.dfn.de', 'bridge.example.org']) {
    assert.equal(logged.includes(secret), false, `the log holds ${secret}`);
  }
  //no part of the number: not the number, not its last digits, no run of 3 or more of its digits
  for (let i = 0; i + 3 <= NUMBER.length; i++) {
    assert.equal(logged.includes(NUMBER.slice(i, i + 3)), false, `the log holds a part of the number (${NUMBER.slice(i, i + 3)})`);
  }
  assert.equal(logged.includes('•'.repeat(NUMBER.length - 2)), false, 'no masked number');

  //the screen and the storage never hold the PIN; only Dial and DTMFSend carry the values
  for (const command of run.mock.commands) {
    if (['dial', 'call dtmfsend'].includes(command.key)) continue;
    const text = JSON.stringify(command.args) + JSON.stringify(command.body ?? '');
    assert.equal(text.includes(PIN), false, `${command.path} carries the PIN`);
    assert.equal(text.includes(NUMBER), false, `${command.path} carries the number`);
  }
  assert.equal(JSON.stringify([...run.mock.widgets]).includes(NUMBER), false);
  assert.equal(JSON.stringify(run.mock.getStore('SIP_Join_Storage') ?? {}).includes(NUMBER), false);
});

test('a failing Dial and a failing DTMFSend are logged without the number and the PIN (the code stays)', async () => {
  const run = await boot();
  run.mock.failCommand('dial', Object.assign(new Error(`refused ${NUMBER} with pin ${PIN}`), { code: 'E_DIAL' }), { times: 1 });
  await tap(run);
  await answer(run, 'number', NUMBER);
  await answer(run, 'pin', PIN);
  assert.equal(alerts(run.mock).at(-1).Text, 'The call could not be set up. Check the meeting number and try again.');

  //DFNconf sends the PIN as DTMF; this send fails
  run.mock.failCommand('call dtmfsend', new Error(`cannot send ${PIN}# to ${NUMBER}`));
  await tap(run);
  await answer(run, 'number', NUMBER);
  await answer(run, 'pin', PIN);
  await connectCall(run, `${NUMBER}@conf.dfn.de`);
  await advance(run, 5000);
  assert.ok(dtmf(run.mock).length >= 1, 'a DTMF was tried');

  const logged = allLogs(run.mock);
  for (const secret of [NUMBER, PIN]) {
    assert.equal(logged.includes(secret), false, `the log holds ${secret}`);
  }
  assert.match(logged, /refused ••• with pin •••/);
  assert.match(logged, /cannot send ••• to •••/);
  assert.match(logged, /E_DIAL/);
});

test('an entry cannot change the structure of the dial string', async () => {
  const run = await boot({ overrides: providers(NEVER) });
  const hostile = ['123456@evil.example.com', '123456;evil', '123456 evil', '1234567@', '{number}', '%s123456', '123456\r\nINVITE', '١٢٣٤٥٦', '1234.56'];
  await tap(run);
  for (const text of hostile) await answer(run, 'number', text);
  assert.deepEqual(dials(run.mock), []);
});

test('the contract holds on every device profile, through a join and a restart', async () => {
  for (const profile of Object.keys(PROFILES)) {
    const first = await bootReady({ name: 'SIP_Join', profile });
    await tap(first);
    await answer(first, 'number', '97912345');
    await answer(first, 'pin', '1234');
    await connectCall(first, '97912345@conf.dfn.de');
    await advance(first, 5000);
    await endCall(first);
    assert.deepEqual(dtmf(first.mock).map((d) => d.DTMFString), ['1234#'], profile);
    assertContract(first.mock, { prefix: 'prjSIP_' });
    assert.ok(first.mock.panelXml.size > 0, profile);
    const second = await restartReady(first);
    assertContract(second.mock, { prefix: 'prjSIP_' });
    assert.equal(second.mock.commandsOf('userinterface extensions panel save').length, 0, 'the panel is not saved again');
    cleanupAll();
  }
});
