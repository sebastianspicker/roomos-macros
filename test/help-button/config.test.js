import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  boot, answerCategory, answerText, restart, advance, cleanupAll, panelClicked, prompts, warnings, request, delivered, TARGETS, PANEL, URL, PREFIX
} from './helpers.js';
import { assertContract, assertNoPanelResave } from '../support/contract.js';
import { PROFILES } from '../support/macro-harness.js';

afterEach(cleanupAll);

const NO_TARGET = /No notification target is configured, the Help button is not shown/;
const mentions = (run, text) => warnings(run.mock).filter((line) => line.includes(text));

test('the default configuration has no target: no panel, one warning', async () => {
  const run = await boot();
  assert.equal(run.mock.panelXml.size, 0);
  assert.equal(run.mock.commandsOf('userinterface extensions panel save').length, 0);
  assert.equal(warnings(run.mock).length, 1);
  assert.match(warnings(run.mock)[0], NO_TARGET);
  assert.equal(run.mock.http.requests.length, 0);
  assertContract(run.mock, { prefix: PREFIX, allowLogs: [NO_TARGET] });
});

test('an empty url or token is the placeholder: no other warning than the missing target', async () => {
  const run = await boot({ overrides: { targets: [{ type: 'webhook', url: '' }, { type: 'webex', token: '' }, { type: 'teams', url: '' }] } });
  assert.deepEqual(warnings(run.mock).length, 1);
  assert.match(warnings(run.mock)[0], NO_TARGET);
});

test('a button of an earlier configuration is removed when there is no target', async () => {
  const run = await boot({ panels: [{ PanelId: PANEL, Name: 'Request help' }] });
  assert.deepEqual(run.mock.commandsOf('userinterface extensions panel remove').map((c) => c.args), [{ PanelId: PANEL }]);
  assert.equal(run.mock.panels.has(PANEL), false);
  cleanupAll();
  const other = await boot({ panels: [{ PanelId: 'prjOTHER_panel', Name: 'Other' }] });
  assert.equal(other.mock.commandsOf('userinterface extensions panel remove').length, 0, 'only its own panel');
});

test('a tap without a target does nothing', async () => {
  const run = await boot();
  panelClicked(run.mock, PANEL);
  await advance(run, 1000);
  assert.equal(prompts(run.mock).length, 0);
});

test('with a target the button is saved: home screen, built-in icon, English and German name', async () => {
  const run = await boot({ overrides: TARGETS });
  const xml = run.mock.panelXml.get(PANEL);
  assert.ok(xml, 'prjHELP_panel saved');
  assert.match(xml, /<PanelId>prjHELP_panel<\/PanelId>/);
  assert.match(xml, /<Location>HomeScreen<\/Location>/);
  assert.match(xml, /<Icon>Helpdesk<\/Icon>/);
  assert.match(xml, /<Name>Request help<\/Name>/);
  assert.deepEqual(warnings(run.mock), []);
  assertContract(run.mock, { prefix: PREFIX });
  cleanupAll();
  const german = await boot({ overrides: TARGETS, config: { 'UserInterface Language': 'German' } });
  assert.match(german.mock.panelXml.get(PANEL), /<Name>Hilfe anfordern<\/Name>/);
});

test('a language change renames the button', async () => {
  const run = await boot({ overrides: TARGETS });
  run.mock.setConfig('UserInterface Language', 'German');
  await advance(run, 1000);
  assert.match(run.mock.panelXml.get(PANEL), /<Name>Hilfe anfordern<\/Name>/);
});

test('texts can be overridden, per language', async () => {
  const texts = { en: { panelName: 'Support', categoryTitle: 'Call support' }, de: { panelName: 'Service' } };
  const run = await boot({ overrides: { ...TARGETS, texts } });
  assert.match(run.mock.panelXml.get(PANEL), /<Name>Support<\/Name>/);
  panelClicked(run.mock, PANEL);
  await advance(run, 100);
  assert.equal(prompts(run.mock)[0].args.Title, 'Call support');
  cleanupAll();
  const german = await boot({ overrides: { ...TARGETS, language: 'de', texts } });
  assert.match(german.mock.panelXml.get(PANEL), /<Name>Service<\/Name>/);
});

test('a restart saves the panel again only when it changed', async () => {
  const first = await boot({ overrides: TARGETS });
  const second = await restart(first);
  assertNoPanelResave(first.mock, second.mock);
  assert.equal(second.mock.commandsOf('userinterface extensions panel save').length, 0);
  assertContract(second.mock, { prefix: PREFIX });
});

for (const profile of Object.keys(PROFILES)) {
  test(`${profile}: the macro with a target keeps the contract, also after a restart`, async () => {
    const first = await boot({ profile, overrides: TARGETS });
    assertContract(first.mock, { prefix: PREFIX });
    await request(first, { description: 'x' });
    assert.equal(delivered(first.mock).length, 1);
    assertContract(first.mock, { prefix: PREFIX });
    const second = await restart(first);
    assertContract(second.mock, { prefix: PREFIX });
    assertNoPanelResave(first.mock, second.mock);
  });
}

// --- Invalid values ----------------------------------------------------------------------------------------------------

test('invalid targets are ignored with a warning that names the target but shows no value', async () => {
  const run = await boot({
    overrides: {
      targets: [
        { type: 'ftp', url: 'https://x.example.test/SECRET-A' },
        { type: 'webhook', url: 'http://plain.example.test/SECRET-B' },
        { type: 'webhook', url: 'ftp://x.example.test/SECRET-C' },
        { type: 'webhook', url: 'https://ok.example.test/SECRET-D', headers: { A: 1 } },
        { type: 'webex', token: 'SECRET-E' },
        { type: 'teams', url: 7 },
        'hook',
        { type: 'webhook', url: URL, id: {} },
        { type: 'webhook', url: URL }
      ]
    }
  });
  const lines = warnings(run.mock);
  for (const index of [0, 1, 2, 3, 4, 5, 6, 7]) assert.equal(lines.filter((line) => line.startsWith(`targets[${index}] `)).length, 1, `a warning for targets[${index}]`);
  assert.equal(lines.length, 8);
  assert.ok(run.mock.panelXml.get(PANEL), 'the valid target is enough for the button');
  assert.equal(JSON.stringify(run.mock.logs).includes('SECRET'), false);
  assertContract(run.mock, { prefix: PREFIX, allowLogs: [/targets\[/, /HttpClient/] });
});

test('targets that is no list falls back to none; allowHttp that is no boolean to false', async () => {
  const run = await boot({ overrides: { targets: 'https://x.example.test', allowHttp: 'yes' } });
  assert.equal(mentions(run, 'targets must be a list').length, 1);
  assert.equal(mentions(run, 'allowHttp must be true or false').length, 1);
  assert.equal(run.mock.panelXml.size, 0);
});

test('invalid values fall back to the default with one warning each', async () => {
  const run = await boot({
    overrides: {
      ...TARGETS,
      askDescription: 'yes', askContact: 1, cooldownSeconds: -1, maxPerHour: 0, flowTimeoutSeconds: 5, language: 'fr', texts: 'x'
    }
  });
  for (const key of ['askDescription', 'askContact', 'cooldownSeconds', 'maxPerHour', 'flowTimeoutSeconds', 'language', 'texts']) {
    assert.equal(mentions(run, key).length, 1, `a warning for ${key}`);
  }
  assert.equal(warnings(run.mock).length, 7);
  //the defaults are in force: the description is asked, the contact not; the pause is 120 s
  await request(run, { description: 'x' });
  assert.equal(delivered(run.mock).length, 1);
  panelClicked(run.mock, PANEL);
  await advance(run, 100);
  assert.equal(prompts(run.mock).length, 1, 'held back by the pause of 120 s');
  assertContract(run.mock, { prefix: PREFIX, allowLogs: [/must be/, /is not valid/] });
});

test('values that are valid but unusual are accepted without a warning', async () => {
  const run = await boot({ overrides: { ...TARGETS, cooldownSeconds: 0, maxPerHour: 100, flowTimeoutSeconds: 3600 } });
  assert.deepEqual(warnings(run.mock), []);
});

test('an unknown option warns and is ignored', async () => {
  const run = await boot({ overrides: { ...TARGETS, sendScreenshot: true } });
  assert.equal(mentions(run, 'sendScreenshot is not an option').length, 1);
  assert.ok(run.mock.panelXml.get(PANEL));
});

test('categories: texts, { en, de } and the limit of four', async () => {
  const run = await boot({
    overrides: { ...TARGETS, categories: ['Network', { en: 'Printer' }, { en: 'Booking', de: 'Buchung' }, 'Lights', 'Fifth'] }
  });
  assert.equal(mentions(run, 'at most 4 entries').length, 1);
  panelClicked(run.mock, PANEL);
  await advance(run, 100);
  const args = prompts(run.mock)[0].args;
  assert.deepEqual([1, 2, 3, 4, 5].map((n) => args[`Option.${n}`]), ['Network', 'Printer', 'Booking', 'Lights', 'Cancel']);
  cleanupAll();
  const german = await boot({ overrides: { ...TARGETS, categories: [{ en: 'Booking', de: 'Buchung' }, 'Network'] }, config: { 'UserInterface Language': 'German' } });
  panelClicked(german.mock, PANEL);
  await advance(german, 100);
  const options = prompts(german.mock)[0].args;
  assert.deepEqual([1, 2, 3, 4].map((n) => options[`Option.${n}`]), ['Buchung', 'Network', 'Abbrechen', undefined]);
  //Cancel is the last option, and the English text is what is sent
  answerCategory(german.mock, '1');
  await advance(german, 100);
  answerText(german.mock, 'description', '');
  await advance(german, 5000);
  assert.equal(delivered(german.mock)[0].fields.Category, 'Booking');
});

test('invalid categories are left out with one warning, and none left means the defaults', async () => {
  const run = await boot({ overrides: { ...TARGETS, categories: ['Good', '', 5, { de: 'nur Deutsch' }, 'x'.repeat(41)] } });
  assert.equal(mentions(run, 'categories must be').length, 1);
  panelClicked(run.mock, PANEL);
  await advance(run, 100);
  assert.deepEqual([1, 2, 3].map((n) => prompts(run.mock)[0].args[`Option.${n}`]), ['Good', 'Cancel', undefined]);
  cleanupAll();
  const none = await boot({ overrides: { ...TARGETS, categories: [] } });
  assert.equal(mentions(none, 'categories must be').length, 1);
  panelClicked(none.mock, PANEL);
  await advance(none, 100);
  assert.equal(prompts(none.mock)[0].args['Option.1'], 'Audio/video');
  cleanupAll();
  const notList = await boot({ overrides: { ...TARGETS, categories: 'Audio' } });
  assert.equal(mentions(notList, 'categories must be').length, 1);
});
