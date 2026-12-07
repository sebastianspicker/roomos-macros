import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { boot, advance, cleanupAll, resets, warnings, actionKeys, STANDBY, DIRTY, PANEL, MINUTE } from './helpers.js';
import { assertContract } from '../support/contract.js';

afterEach(cleanupAll);

const mentions = (run, text) => warnings(run.mock).filter((line) => line.includes(text));

test('the default configuration starts without a warning and without a panel', async () => {
  const run = await boot();
  assert.deepEqual(warnings(run.mock), []);
  assert.equal(run.mock.panelXml.size, 0);
  assertContract(run.mock, { prefix: 'prjRR_' });
});

test('invalid values fall back to the default with one warning each', async () => {
  const run = await boot({
    overrides: {
      triggers: { callEnded: 'yes', standby: 'Sleep', bookingEnded: 1, idleMinutes: -5, button: 'true' },
      debounceSeconds: 301,
      actions: {
        volume: 101, unmuteMicrophones: 'no', stopPresentation: 1, doNotDisturbOff: null, selfviewOff: 'off', unmuteMainVideo: 0,
        cameraPreset: 0, clearWebViews: 'x', deleteCallHistory: 'true'
      },
      skipDuringUsbMode: 'yes',
      skipDuringPrivacy: 0,
      language: 'fr'
    }
  });
  const lines = warnings(run.mock);
  for (const key of [
    'triggers.callEnded', 'triggers.standby', 'triggers.bookingEnded', 'triggers.idleMinutes', 'triggers.button', 'debounceSeconds',
    'actions.volume', 'actions.unmuteMicrophones', 'actions.stopPresentation', 'actions.doNotDisturbOff', 'actions.selfviewOff',
    'actions.unmuteMainVideo', 'actions.cameraPreset', 'actions.clearWebViews', 'actions.deleteCallHistory',
    'skipDuringUsbMode', 'skipDuringPrivacy', 'language'
  ]) {
    assert.equal(lines.filter((line) => line.includes(key)).length, 1, `a warning for ${key}`);
  }
  assert.equal(lines.length, 18);
  //the defaults are in force: the call end resets, the button is off, the volume is 50
  assert.equal(run.mock.panelXml.size, 0);
  run.mock.setStatus(STANDBY, 'Halfwake');
  run.mock.setStatus('Audio Volume', '80');
  await advance(run, 1000);
  assert.deepEqual(run.mock.commandsOf('audio volume set').map((c) => c.args), [{ Level: 50 }]);
  assertContract(run.mock, { prefix: 'prjRR_', allowLogs: [/must be/, /is not valid/] });
});

test('values that are valid but unusual are accepted without a warning', async () => {
  const run = await boot({
    overrides: { triggers: { idleMinutes: 1440, standby: 'Off' }, debounceSeconds: 0, actions: { volume: null, cameraPreset: 35 } }
  });
  assert.deepEqual(warnings(run.mock), []);
});

test('an unknown option warns and is ignored', async () => {
  const run = await boot({ overrides: { actions: { closeMessages: true, rebootDevice: true }, triggers: { onWake: true }, extra: 1 }, status: DIRTY });
  assert.equal(mentions(run, 'actions.closeMessages').length, 1);
  assert.equal(mentions(run, 'actions.rebootDevice').length, 1);
  assert.equal(mentions(run, 'triggers.onWake').length, 1);
  run.mock.setStatus(STANDBY, 'Halfwake');
  await advance(run, 1000);
  assert.equal(resets(run.mock).length, 1, 'the macro works');
  assert.deepEqual(run.mock.commandsOf('reboot'), []);
  assertContract(run.mock, { prefix: 'prjRR_', allowLogs: [/is not an option/] });
});

test('groups that are no objects fall back to the defaults', async () => {
  const run = await boot({ overrides: { triggers: 'all', actions: [1, 2], texts: 'x' }, status: DIRTY });
  assert.equal(mentions(run, 'triggers must be an object').length, 1);
  assert.equal(mentions(run, 'actions must be an object').length, 1);
  assert.equal(mentions(run, 'texts must be an object').length, 1);
  run.mock.setStatus(STANDBY, 'Halfwake');
  await advance(run, 1000);
  assert.equal(resets(run.mock).length, 1);
  assert.ok(actionKeys(run.mock).includes('audio microphones unmute'));
  assertContract(run.mock, { prefix: 'prjRR_', allowLogs: [/must be an object/, /is not an option/] });
});

test('texts can be overridden, per language', async () => {
  const run = await boot({ overrides: { triggers: { button: true }, texts: { en: { panelName: 'Tidy up' }, de: { panelName: 'Aufräumen' } } } });
  assert.match(run.mock.panelXml.get(PANEL), /<Name>Tidy up<\/Name>/);
  cleanupAll();
  const german = await boot({ overrides: { language: 'de', triggers: { button: true }, texts: { en: { panelName: 'Tidy up' }, de: { panelName: 'Aufräumen' } } } });
  assert.match(german.mock.panelXml.get(PANEL), /<Name>Aufräumen<\/Name>/);
});

test('the macro does nothing at the start: no reset, no command that changes the room', async () => {
  const run = await boot({ status: DIRTY });
  await advance(run, 60 * MINUTE);
  assert.deepEqual(actionKeys(run.mock), []);
  assert.equal(resets(run.mock).length, 0);
});
