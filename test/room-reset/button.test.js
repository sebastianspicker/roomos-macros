import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  boot, restart, advance, cleanupAll, resets, infoLines, panelClicked, promptResponse, fromPeer, PANEL, FEEDBACK, CALLS, DIRTY, actionKeys
} from './helpers.js';
import { assertContract, assertNoPanelResave } from '../support/contract.js';
import { PROFILES } from '../support/macro-harness.js';
import { errors } from '../support/logs.js';

afterEach(cleanupAll);

const BUTTON = { triggers: { button: true } };
const prompts = (mock) => mock.ui.filter((entry) => entry.kind === 'prompt display');

test('without triggers.button there is no panel', async () => {
  const run = await boot();
  assert.equal(run.mock.panelXml.size, 0);
  assert.equal(run.mock.commandsOf('userinterface extensions panel save').length, 0);
});

test('without triggers.button no widget or panel listener is registered', async () => {
  const run = await boot({
    extraCommands: {
      'macros macro get': (args, body, api) => {
        for (const path of ['UserInterface Extensions Widget Action', 'UserInterface Extensions Panel Clicked']) api.mock.failRegistration(path);
        return api.builtin('macros macro get', args, body);
      }
    }
  });
  assert.deepEqual(errors(run.mock), []);
});

test('triggers.button saves a home screen button with a built-in icon and German and English names', async () => {
  const run = await boot({ overrides: BUTTON });
  const xml = run.mock.panelXml.get(PANEL);
  assert.ok(xml, 'prjRR_panel saved');
  assert.match(xml, /<PanelId>prjRR_panel<\/PanelId>/);
  assert.match(xml, /<Location>HomeScreen<\/Location>/);
  assert.match(xml, /<Icon>Home<\/Icon>/);
  assert.match(xml, /<Name>Reset room<\/Name>/);
  assertContract(run.mock, { prefix: 'prjRR_' });
  cleanupAll();
  const german = await boot({ overrides: BUTTON, config: { 'UserInterface Language': 'German' } });
  assert.match(german.mock.panelXml.get(PANEL), /<Name>Raum zurücksetzen<\/Name>/);
});

test('a button of an earlier configuration is removed when triggers.button is off', async () => {
  const run = await boot({ panels: [{ PanelId: PANEL, Name: 'Reset room' }] });
  assert.deepEqual(run.mock.commandsOf('userinterface extensions panel remove').map((c) => c.args), [{ PanelId: PANEL }]);
  assert.equal(run.mock.panels.has(PANEL), false);
  cleanupAll();
  const other = await boot({ panels: [{ PanelId: 'prjOTHER_panel', Name: 'Other' }] });
  assert.equal(other.mock.commandsOf('userinterface extensions panel remove').length, 0, 'only its own panel');
  assert.equal(other.mock.panels.has('prjOTHER_panel'), true);
});

test('a click asks for a confirmation with Reset and Cancel, nothing happens before the answer', async () => {
  const run = await boot({ overrides: BUTTON, status: DIRTY });
  panelClicked(run.mock, PANEL);
  await advance(run);
  const [prompt] = prompts(run.mock);
  assert.equal(prompt.args.FeedbackId, FEEDBACK);
  assert.equal(prompt.args['Option.1'], 'Cancel');
  assert.equal(prompt.args['Option.2'], 'Reset');
  assert.equal(prompts(run.mock).length, 1);
  await advance(run, 60000);
  assert.deepEqual(actionKeys(run.mock), []);
  assert.equal(resets(run.mock).length, 0);
});

test('a click on another panel does not ask', async () => {
  const run = await boot({ overrides: BUTTON });
  panelClicked(run.mock, 'prjRR_panel2');
  panelClicked(run.mock, 'prjOTHER_panel');
  await advance(run);
  assert.equal(prompts(run.mock).length, 0);
});

test('Reset runs the reset at once, without the debounce', async () => {
  const run = await boot({ overrides: { ...BUTTON, debounceSeconds: 300 }, status: DIRTY });
  promptResponse(run.mock, FEEDBACK, '2');
  await advance(run, 100);
  assert.deepEqual(resets(run.mock).map((m) => m.data.trigger), ['button']);
  assert.equal(run.mock.getStatus('Audio Microphones Mute'), 'Off');
  //a second press right after: the button is not held back by the debounce either
  promptResponse(run.mock, FEEDBACK, '2');
  await advance(run, 100);
  assert.equal(resets(run.mock).length, 2);
});

test('Cancel and other answers do nothing', async () => {
  const run = await boot({ overrides: BUTTON, status: DIRTY });
  promptResponse(run.mock, FEEDBACK, '1');
  promptResponse(run.mock, 'prjRR_fb_confirm2', '2');
  promptResponse(run.mock, 'other_feedback', '2');
  promptResponse(run.mock, FEEDBACK, '3');
  await advance(run, 1000);
  assert.equal(resets(run.mock).length, 0);
  assert.deepEqual(actionKeys(run.mock), []);
});

test('Reset in a call does nothing', async () => {
  const run = await boot({ overrides: BUTTON, status: { ...DIRTY, [CALLS]: '1' } });
  promptResponse(run.mock, FEEDBACK, '2');
  await advance(run, 1000);
  assert.equal(resets(run.mock).length, 0);
  assert.match(infoLines(run.mock).join('\n'), /Room reset \(button\) skipped: a call is running/);
});

test('Reset during USB mode does nothing', async () => {
  const run = await boot({ overrides: BUTTON, status: DIRTY });
  fromPeer(run.mock, 'usb-mode/state', { active: true });
  await advance(run);
  promptResponse(run.mock, FEEDBACK, '2');
  await advance(run, 1000);
  assert.equal(resets(run.mock).length, 0);
});

test('a restart saves the panel again only when it changed', async () => {
  const first = await boot({ overrides: BUTTON });
  const second = await restart(first);
  assertNoPanelResave(first.mock, second.mock);
  assert.equal(second.mock.commandsOf('userinterface extensions panel save').length, 0);
  assertContract(second.mock, { prefix: 'prjRR_' });
});

for (const profile of Object.keys(PROFILES)) {
  test(`${profile}: the macro with the button keeps the contract, also after a restart`, async () => {
    const first = await boot({ profile, overrides: BUTTON });
    assertContract(first.mock, { prefix: 'prjRR_' });
    const second = await restart(first);
    assertContract(second.mock, { prefix: 'prjRR_' });
    assertNoPanelResave(first.mock, second.mock);
  });
}

test('the button says how the reset ended; the other triggers stay silent', async () => {
  const alertTexts = (mock) => mock.ui.filter((entry) => entry.kind === 'alert display').map((entry) => entry.args.Text);
  const run = await boot({ overrides: BUTTON, status: DIRTY });
  promptResponse(run.mock, FEEDBACK, '2');
  await advance(run, 1000);
  assert.equal(resets(run.mock).length, 1);
  assert.deepEqual(alertTexts(run.mock), ['The room has been reset.']);
  cleanupAll();

  const partly = await boot({ overrides: BUTTON, status: DIRTY });
  partly.mock.failCommand('video selfview set');
  promptResponse(partly.mock, FEEDBACK, '2');
  await advance(partly, 1000);
  assert.deepEqual(alertTexts(partly.mock), ['Some settings could not be reset. Please call AV/IT support.']);
  cleanupAll();

  const standby = await boot({ overrides: BUTTON, status: DIRTY });
  standby.mock.setStatus('Standby State', 'Halfwake');
  await advance(standby, 1000);
  assert.equal(resets(standby.mock).length, 1);
  assert.deepEqual(alertTexts(standby.mock), []);
});
