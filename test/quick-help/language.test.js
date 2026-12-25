import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { boot, restart, advance, cleanupAll, pagesOf, textsOf, panelName, saves, logsOf, topic, withMacros, LANG, PREFIX } from './helpers.js';
import { pageOpened, pageClosed } from '../support/ui.js';
import { PROFILES } from '../support/macro-harness.js';
import { assertContract, assertNoPanelResave } from '../support/contract.js';

afterEach(cleanupAll);

test('a live language change rebuilds the panel once', async () => {
  const run = await boot({ overrides: { topics: [topic('own')] } });
  assert.equal(saves(run.mock).length, 1);
  assert.equal(panelName(run.mock), 'Instructions');
  assert.deepEqual(pagesOf(run.mock), ['Laptop / HDMI', 'Title own']);
  run.mock.setConfig(LANG, 'German');
  await advance(run, 1000);
  assert.equal(saves(run.mock).length, 2);
  assert.equal(panelName(run.mock), 'Anleitung');
  assert.deepEqual(pagesOf(run.mock), ['Laptop / HDMI', 'Titel own']);
  assert.ok(textsOf(run.mock).includes('Zeile eins von own'));
  run.mock.setConfig(LANG, 'French');
  await advance(run, 1000);
  assert.equal(saves(run.mock).length, 3, 'French is shown in English, so the XML changes back');
  run.mock.setConfig(LANG, 'English');
  await advance(run, 1000);
  assert.equal(saves(run.mock).length, 3, 'English again: same language as before, nothing to save');
  assertContract(run.mock, { prefix: PREFIX });
});

test('a language change while a topic page is open saves nothing until the page closes', async () => {
  const run = await boot({ overrides: { topics: [topic('own')] } });
  assert.equal(saves(run.mock).length, 1);
  pageOpened(run.mock, 'prjQH_page_own');
  run.mock.setConfig(LANG, 'German');
  await advance(run, 1000);
  assert.equal(saves(run.mock).length, 1);
  pageClosed(run.mock, 'prjQH_page_own');
  await advance(run, 1000);
  assert.equal(saves(run.mock).length, 2);
  assert.equal(panelName(run.mock), 'Anleitung');
});

test('a language change that changes no text does not save the panel', async () => {
  const run = await boot({ overrides: { language: 'auto', texts: { de: { panelName: 'Instructions' } }, builtInTopics: false, topics: [{ id: 'same', title: { en: 'Same' }, lines: { en: ['Same line'] } }] } });
  assert.equal(saves(run.mock).length, 1);
  run.mock.setConfig(LANG, 'German');
  await advance(run, 1000);
  assert.equal(saves(run.mock).length, 1);
  assert.equal(logsOf(run.mock, 'warn').length, 0);
});

test('language: de forces German whatever the device says', async () => {
  const run = await boot({ overrides: { language: 'de' } });
  assert.equal(panelName(run.mock), 'Anleitung');
  run.mock.setConfig(LANG, 'English');
  await advance(run, 1000);
  assert.equal(saves(run.mock).length, 1);
});

for (const profile of Object.keys(PROFILES)) {
  test(`a restart does not save the panel again (${profile})`, async () => {
    const first = await boot({ profile, overrides: { contact: { phone: '123' } }, ...withMacros('zoom') });
    assert.equal(saves(first.mock).length, 1);
    assertContract(first.mock, { prefix: PREFIX });
    const second = await restart(first);
    assertContract(second.mock, { prefix: PREFIX });
    assertNoPanelResave(first.mock, second.mock);
    assert.equal(saves(second.mock).length, 0);
  });
}

test('a changed configuration saves the panel again', async () => {
  const first = await boot();
  const second = await boot({ overrides: { contact: { phone: '123' } }, panels: [...first.mock.panels.values()] });
  assert.equal(saves(second.mock).length, 1);
});
