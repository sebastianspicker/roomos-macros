import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { boot, advance, shown, updatesOf, savesOf, warnings, cleanupAll, MUTE } from './helpers.js';
import { panelClicked } from '../support/macro-harness.js';
import { assertContract } from '../support/contract.js';

afterEach(cleanupAll);

const MUTED = { name: 'Microphone off', color: '#d43b52' };
const UNMUTED = { name: 'Microphone on', color: '#148579' };

test('the button starts with the live state: unmuted', async () => {
  const { mock } = await boot();
  const xml = mock.panelXml.get(MUTE);
  assert.match(xml, /<Name>Microphone on<\/Name>/);
  assert.match(xml, /<Color>#148579<\/Color>/);
  assert.match(xml, /<Location>HomeScreen<\/Location>/);
  assert.deepEqual(shown(mock, MUTE), UNMUTED);
  assertContract(mock, { prefix: 'prjMUTE_' });
});

test('the button starts with the live state: muted', async () => {
  const { mock } = await boot({ status: { 'Audio Microphones Mute': 'On' } });
  const xml = mock.panelXml.get(MUTE);
  assert.match(xml, /<Name>Microphone off<\/Name>/);
  assert.match(xml, /<Color>#d43b52<\/Color>/);
  assert.deepEqual(shown(mock, MUTE), MUTED);
});

test('a click sends ToggleMute, a click on another panel does nothing', async () => {
  const run = await boot();
  panelClicked(run.mock, 'panel_1');
  panelClicked(run.mock, 'prjMUTE_button2');
  await advance(run);
  assert.equal(run.mock.commandsOf('audio microphones togglemute').length, 0);
  panelClicked(run.mock, MUTE);
  await advance(run);
  assert.equal(run.mock.commandsOf('audio microphones togglemute').length, 1);
  assert.equal(run.mock.getStatus('Audio Microphones Mute'), 'On');
  assert.deepEqual(shown(run.mock, MUTE), MUTED);
  panelClicked(run.mock, MUTE);
  await advance(run);
  assert.deepEqual(shown(run.mock, MUTE), UNMUTED);
  assertContract(run.mock, { prefix: 'prjMUTE_' });
});

test('a status change updates the button from the event value, without a get', async () => {
  const run = await boot();
  const activity = run.mock.activity;
  const commands = run.mock.commands.length;
  run.mock.setStatus('Audio Microphones Mute', 'On');
  await advance(run);
  const sent = run.mock.commands.slice(commands);
  assert.deepEqual(sent.map((c) => c.key), ['userinterface extensions panel update']);
  assert.deepEqual(sent[0].args, { PanelId: MUTE, Name: 'Microphone off', Color: '#d43b52' });
  assert.equal(run.mock.activity - activity, sent.length, 'only commands, no get');
});

test('rapid changes end with the latest state, updates are one at a time', async () => {
  const run = await boot();
  const hold = run.mock.hold('userinterface extensions panel update');
  const before = updatesOf(run.mock, MUTE).length;
  run.mock.setStatus('Audio Microphones Mute', 'On');
  await advance(run);
  for (const value of ['Off', 'On', 'Off']) {
    run.mock.setStatus('Audio Microphones Mute', value);
    await advance(run);
  }
  assert.equal(hold.arrivals, 1, 'the next update waits for the first');
  hold.release();
  await advance(run);
  const updates = updatesOf(run.mock, MUTE).slice(before);
  assert.equal(updates.length, 2);
  assert.deepEqual({ name: updates[1].Name, color: updates[1].Color }, UNMUTED);
});

test('German names from the device language, and a live language change re-renders', async () => {
  const run = await boot({ config: { 'UserInterface Language': 'German' } });
  assert.deepEqual(shown(run.mock, MUTE), { name: 'Mikrofon an', color: '#148579' });
  run.mock.setStatus('Audio Microphones Mute', 'On');
  await advance(run);
  assert.equal(shown(run.mock, MUTE).name, 'Mikrofon aus');
  run.mock.setConfig('UserInterface Language', 'English');
  await advance(run);
  assert.equal(shown(run.mock, MUTE).name, 'Microphone off');
});

test('a fixed language ignores the device language', async () => {
  const { mock } = await boot({ settings: { language: 'de' } });
  assert.equal(shown(mock, MUTE).name, 'Mikrofon an');
});

test('Panel Update failing falls back to saving the panel, with one warning', async () => {
  const run = await boot();
  run.mock.failCommand('userinterface extensions panel update', new Error('Unknown parameter Name'));
  const saves = savesOf(run.mock, MUTE).length;
  run.mock.setStatus('Audio Microphones Mute', 'On');
  await advance(run);
  run.mock.setStatus('Audio Microphones Mute', 'Off');
  await advance(run);
  assert.equal(savesOf(run.mock, MUTE).length, saves + 2);
  assert.match(run.mock.panelXml.get(MUTE), /<Name>Microphone on<\/Name>/);
  const warned = warnings(run.mock).filter((l) => JSON.stringify(l.args).includes('Panel Update'));
  assert.equal(warned.length, 1);
  assert.deepEqual(run.mock.unhandled, []);
});

test('InCallOnly gives one warning and changes no configuration', async () => {
  const run = await boot({ config: { 'Audio Microphones Mute Enabled': 'InCallOnly' } });
  const warned = warnings(run.mock).filter((l) => JSON.stringify(l.args).includes('InCallOnly'));
  assert.equal(warned.length, 1);
  assert.match(JSON.stringify(warned[0].args), /Mute Enabled: True/);
  assert.deepEqual(run.mock.configLog, []);
  assert.equal(warnings(run.mock).length, 1);
});

test('Mute Enabled: True gives no warning', async () => {
  const run = await boot({ config: { 'Audio Microphones Mute Enabled': 'True' } });
  assertContract(run.mock, { prefix: 'prjMUTE_' });
});

test('a failing ToggleMute shows an alert', async () => {
  const run = await boot();
  run.mock.failCommand('audio microphones togglemute', new Error('Muting is not allowed'));
  panelClicked(run.mock, MUTE);
  await advance(run);
  assert.equal(run.mock.ui.filter((u) => u.kind === 'alert display').length, 1);
  assert.deepEqual(run.mock.unhandled, []);
});

test('a text override from the configuration', async () => {
  const { mock } = await boot({ settings: { texts: { en: { unmuted: 'Mic on' }, de: {} } } });
  assert.equal(shown(mock, MUTE).name, 'Mic on');
});

test('an invalid colour falls back to the default with a warning', async () => {
  const run = await boot({ settings: { colors: { muted: 'red', unmuted: '#148579' } } });
  run.mock.setStatus('Audio Microphones Mute', 'On');
  await advance(run);
  assert.equal(shown(run.mock, MUTE).color, '#d43b52');
  assert.equal(warnings(run.mock).length, 1);
});

test('location HomeScreenAndCallControls reaches the panel XML', async () => {
  const { mock } = await boot({ settings: { location: 'HomeScreenAndCallControls' } });
  assert.match(mock.panelXml.get(MUTE), /<Location>HomeScreenAndCallControls<\/Location>/);
  assertContract(mock, { prefix: 'prjMUTE_' });
});

test('an invalid location falls back to HomeScreen with a warning', async () => {
  const { mock } = await boot({ settings: { location: 'Nowhere' } });
  assert.match(mock.panelXml.get(MUTE), /<Location>HomeScreen<\/Location>/);
  const warned = warnings(mock);
  assert.equal(warned.length, 1);
  assert.match(JSON.stringify(warned[0].args), /Nowhere/);
});

test('InCallOnly: a click outside calls shows an alert instead of ToggleMute, in a call it toggles', async () => {
  const run = await boot({ config: { 'Audio Microphones Mute Enabled': 'InCallOnly' } });
  panelClicked(run.mock, MUTE);
  await advance(run);
  assert.equal(run.mock.commandsOf('audio microphones togglemute').length, 0);
  const alerts = run.mock.ui.filter((u) => u.kind === 'alert display');
  assert.equal(alerts.length, 1);
  assert.match(JSON.stringify(alerts[0]), /Muting outside calls is disabled on this device/);
  run.mock.setStatus('SystemUnit State NumberOfActiveCalls', '1');
  await advance(run);
  panelClicked(run.mock, MUTE);
  await advance(run);
  assert.equal(run.mock.commandsOf('audio microphones togglemute').length, 1);
  assert.equal(run.mock.ui.filter((u) => u.kind === 'alert display').length, 1);
});

test('a mute event while the panel is still being installed causes no Panel Update and ends with the right state', async () => {
  let saves = 0;
  const extraCommands = {
    //the microphones are muted while the first Panel Save is still running
    'userinterface extensions panel save': async (args, body, api) => {
      if (++saves === 1) {
        api.status.set('Audio Microphones Mute', 'On');
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      const result = await api.builtin('userinterface extensions panel save', args, body);
      api.mock.panelXml.set(args.PanelId, String(body ?? ''));
      return result;
    }
  };
  const run = await boot({ extraCommands });
  assert.ok(saves >= 1);
  assert.equal(warnings(run.mock).length, 0);
  assert.deepEqual(shown(run.mock, MUTE), MUTED);
  assert.deepEqual(run.mock.unhandled, []);
});

test('a failed update is tried once more when the state changed meanwhile', async () => {
  const run = await boot();
  run.mock.failCommand('userinterface extensions panel update', new Error('no'), { times: 1 });
  const hold = run.mock.hold('userinterface extensions panel save');
  run.mock.setStatus('Audio Microphones Mute', 'On');
  await advance(run);
  assert.equal(hold.arrivals, 1, 'the failing update falls back to a save');
  run.mock.setStatus('Audio Microphones Mute', 'Off');
  await advance(run);
  hold.release();
  await advance(run, 2000);
  assert.deepEqual(shown(run.mock, MUTE), UNMUTED);
});
