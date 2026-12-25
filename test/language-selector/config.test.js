import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { boot, advance, cleanupAll, tap, logsOf, logText, saves, panelName, listOf, docsWith, languageSets, PANEL, PREFIX, LANG } from './helpers.js';
import { PROFILES } from '../support/macro-harness.js';
import { assertContract } from '../support/contract.js';

afterEach(cleanupAll);

const MINUTE = 60000;
const none = { onStandby: false, onHalfwake: false, onCallEnd: false, afterMinutes: 0 };
const xmlOf = (run) => run.mock.panelXml.get(PANEL);
const warnings = (run) => logsOf(run.mock, 'warn').map(logText);

test('an invalid location falls back to HomeScreen with a warning; Hidden is valid', async () => {
  const bad = await boot({ overrides: { location: 'Nowhere' } });
  assert.ok(xmlOf(bad).includes('<Location>HomeScreen</Location>'));
  assert.equal(warnings(bad).filter((line) => line.includes('location')).length, 1);
  assertContract(bad.mock, { prefix: PREFIX, allowLogs: ['location'] });
  await cleanupAll();

  const hidden = await boot({ overrides: { location: 'Hidden' } });
  assert.ok(xmlOf(hidden).includes('<Location>Hidden</Location>'));
  assertContract(hidden.mock, { prefix: PREFIX });
});

test('an invalid icon falls back to Language with a warning', async () => {
  for (const icon of ['bad icon!', 42, '']) {
    const run = await boot({ overrides: { icon } });
    assert.ok(xmlOf(run).includes('<Icon>Language</Icon>'), `icon ${JSON.stringify(icon)}`);
    assert.equal(warnings(run).filter((line) => line.includes('icon')).length, 1);
    await cleanupAll();
  }
  const valid = await boot({ overrides: { icon: 'Info' } });
  assert.ok(xmlOf(valid).includes('<Icon>Info</Icon>'));
});

test('a revert that is not an object switches reverting off with a warning', async () => {
  const run = await boot({ overrides: { revert: 'standby' } });
  assert.ok(warnings(run).some((line) => line.includes('revert must be an object')));
  await tap(run, 'German');
  run.mock.setStatus('Standby State', 'Standby');
  await advance(run, 30 * MINUTE);
  assert.deepEqual(languageSets(run.mock), ['German']);
});

test('afterMinutes that is not a positive number switches the timer off', async () => {
  for (const afterMinutes of ['abc', -5, 0, null]) {
    const run = await boot({ overrides: { revert: { ...none, afterMinutes } } });
    await tap(run, 'German');
    await advance(run, 60 * MINUTE);
    assert.deepEqual(languageSets(run.mock), ['German'], `afterMinutes ${JSON.stringify(afterMinutes)}`);
    assert.equal(logsOf(run.mock, 'warn').length, 0);
    await cleanupAll();
  }
});

test('afterMinutes above 10080 is limited to 10080 with a warning', async () => {
  const run = await boot({ overrides: { revert: { ...none, afterMinutes: 20000 } } });
  assert.ok(warnings(run).some((line) => line.includes('limited to 10080')));
  await tap(run, 'German');
  await advance(run, 10079 * MINUTE);
  assert.deepEqual(languageSets(run.mock), ['German']);
  await advance(run, 2 * MINUTE);
  assert.deepEqual(languageSets(run.mock), ['German', 'English']);
});

test('texts overrides replace single texts and keep the others', async () => {
  const run = await boot({ overrides: { texts: { en: { panelName: 'Languages' }, de: { panelName: 'Sprachen' } }, confirm: true } });
  assert.equal(panelName(run.mock), 'Languages');
  await tap(run, 'German');
  const prompt = run.mock.ui.find((entry) => entry.kind === 'prompt display').args;
  assert.equal(prompt.Title, 'Change language');
  await cleanupAll();

  const german = await boot({ overrides: { texts: { de: { panelName: 'Sprachen' } } }, config: { [LANG]: 'German' } });
  assert.equal(panelName(german.mock), 'Sprachen');
});

test("language: 'de' forces German texts on an English UI and the panel is not saved again when the UI language changes", async () => {
  const run = await boot({ overrides: { language: 'de' } });
  assert.equal(panelName(run.mock), 'Sprache / Language');
  run.mock.setConfig(LANG, 'German');
  await advance(run);
  run.mock.setConfig(LANG, 'English');
  await advance(run);
  assert.equal(saves(run.mock).length, 1);
  assert.equal(panelName(run.mock), 'Sprache / Language');
});

test("language: 'en' forces English texts on a German UI", async () => {
  const run = await boot({ overrides: { language: 'en' }, config: { [LANG]: 'German' } });
  assert.equal(panelName(run.mock), 'Language / Sprache');
});

// Values of NATIVE_NAMES that the approximate device profiles do not list (the real list is longer); each is checked against docs below
const KNOWN_EXTRA = ['Arabic', 'Czech', 'EnglishUK', 'FrenchCanadian', 'Hebrew', 'Hungarian', 'SpanishLatin'];

test('every native name belongs to a value of UserInterface Language in the room55 profile, or is listed as known extra', async () => {
  const { NATIVE_NAMES } = await import('../../macros/language-selector/languages.js');
  const space = PROFILES.room55().docs['Configuration UserInterface Language'].ValueSpace.Value;
  const keys = Object.keys(NATIVE_NAMES);
  assert.deepEqual(keys.filter((key) => !space.includes(key) && !KNOWN_EXTRA.includes(key)), [], 'typo in the table, or a value to add to KNOWN_EXTRA');
  assert.deepEqual(KNOWN_EXTRA.filter((key) => space.includes(key) || !keys.includes(key)), [], 'KNOWN_EXTRA must be in the table and not in the profile');
  assert.deepEqual(space.filter((value) => !keys.includes(value)), [], 'a value of the profile without a native name');
  for (const key of keys) {
    assert.ok(typeof NATIVE_NAMES[key] === 'string' && NATIVE_NAMES[key] !== '', `${key} has a native name`);
  }
});

test('with a value space that lists all native names, every one of them is offered with its name', async () => {
  const { NATIVE_NAMES } = await import('../../macros/language-selector/languages.js');
  const keys = Object.keys(NATIVE_NAMES);
  const run = await boot({ overrides: { languages: keys }, docs: docsWith(...keys) });
  assert.deepEqual(listOf(run.mock), keys.map((key) => ({ key, name: NATIVE_NAMES[key] })));
  assert.equal(logsOf(run.mock, 'warn').length, 0);
  assert.ok(xmlOf(run).includes('columns=2'));
});
