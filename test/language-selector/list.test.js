import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { boot, restart, cleanupAll, listOf, docsWith, logsOf, logText, saves, panelName, tap, alerts, languageSets, LIST, PANEL, PAGE, PREFIX } from './helpers.js';
import { assertContract } from '../support/contract.js';
import { configVariant } from '../support/variant.js';

afterEach(cleanupAll);

for (const profile of ['room55', 'deskPro']) {
  test(`${profile}: the default list is German and English, in this order, with native names`, async () => {
    const run = await boot({ profile });
    assert.deepEqual(listOf(run.mock), [{ key: 'German', name: 'Deutsch' }, { key: 'English', name: 'English' }]);
    assert.ok(run.mock.panelXml.get(PANEL).includes(`<PanelId>${PANEL}</PanelId>`));
    assert.ok(run.mock.panelXml.get(PANEL).includes(`<PageId>${PAGE}</PageId>`));
    assert.ok(run.mock.panelXml.get(PANEL).includes(`<WidgetId>${LIST}</WidgetId>`));
    assert.ok(run.mock.panelXml.get(PANEL).includes('<Icon>Language</Icon>'));
    assert.ok(run.mock.panelXml.get(PANEL).includes('columns=1'));
    assertContract(run.mock, { prefix: PREFIX });
  });
}

test('the list is filtered by the value space of the device; names are native, unknown values show themselves', async () => {
  const run = await boot({
    overrides: { languages: ['FrenchCanadian', 'Klingon', 'EnglishUK', 'German', 'Esperanto', 'ChineseSimplified', 'PortugueseBrazilian'] },
    docs: docsWith('German', 'EnglishUK', 'FrenchCanadian', 'Esperanto', 'ChineseSimplified', 'PortugueseBrazilian')
  });
  assert.deepEqual(listOf(run.mock), [
    { key: 'FrenchCanadian', name: 'Français (Canada)' },
    { key: 'EnglishUK', name: 'English (UK)' },
    { key: 'German', name: 'Deutsch' },
    { key: 'Esperanto', name: 'Esperanto' },
    { key: 'ChineseSimplified', name: '中文（简体）' },
    { key: 'PortugueseBrazilian', name: 'Português (Brasil)' }
  ]);
  assert.ok(run.mock.panelXml.get(PANEL).includes('columns=2'), 'more than 4 languages use 2 columns');
});

test('a configured language that the device does not support is skipped with one log line', async () => {
  const run = await boot({ overrides: { languages: ['German', 'Klingon', 'English'] } });
  assert.deepEqual(listOf(run.mock).map((l) => l.key), ['German', 'English']);
  const warns = logsOf(run.mock, 'warn').map(logText).filter((text) => text.includes('Klingon'));
  assert.equal(warns.length, 1);
  assert.ok(warns[0].includes('not supported'));
  assertContract(run.mock, { prefix: PREFIX, allowLogs: ['Klingon'] });
});

test('a language listed twice or not a string is skipped', async () => {
  const run = await boot({ overrides: { languages: ['German', 'German', 42, 'English'] } });
  assert.deepEqual(listOf(run.mock).map((l) => l.key), ['German', 'English']);
  assert.equal(logsOf(run.mock, 'warn').length, 2);
});

test('without a value space the list is used as configured; a rejected set shows an alert', async () => {
  const run = await boot({
    overrides: { languages: ['German', 'Klingon', 'English'] },
    docs: { 'Configuration UserInterface Language': undefined }
  });
  assert.deepEqual(listOf(run.mock).map((l) => l.key), ['German', 'Klingon', 'English']);
  await tap(run, 'Klingon');
  assert.equal(alerts(run.mock).length, 1);
  assert.deepEqual(languageSets(run.mock), []);
  assert.equal(run.mock.widgets.get(LIST), 'English', 'the highlight stays on the current language');
});

test('an empty list logs an error and installs no panel', async () => {
  for (const languages of [['Klingon'], []]) {
    const run = await boot({ overrides: { languages } });
    assert.equal(saves(run.mock).length, 0);
    assert.equal(run.mock.panelXml.size, 0);
    assert.ok(logsOf(run.mock, 'error').some((entry) => logText(entry).includes('No language is left')));
    assert.deepEqual(run.mock.unhandled, []);
    await cleanupAll();
  }
});

test('an empty list removes the panel of an earlier start', async () => {
  const first = await boot();
  assert.ok(first.mock.panels.has('prjLANG_panel'));
  const again = await restart(first, { file: configVariant('Language_Selector', { languages: [] }) });
  assert.equal(again.mock.panels.has('prjLANG_panel'), false);
});

test('the panel name follows the UI language', async () => {
  const run = await boot({ config: { 'UserInterface Language': 'German' } });
  assert.equal(panelName(run.mock), 'Sprache / Language');
});

test('the panel name is English on an English UI', async () => {
  const run = await boot();
  assert.equal(panelName(run.mock), 'Language / Sprache');
});
