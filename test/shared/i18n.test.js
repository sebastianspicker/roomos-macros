import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { boot, settle, cleanupAll } from './helpers.js';

const { createI18n } = await import('../../macros/shared/i18n.js');

afterEach(cleanupAll);

const texts = {
  en: { hello: 'Hello {name}', only: 'Only English', two: '{a} and {a} and {b}' },
  de: { hello: 'Hallo {name}' }
};

test('the language follows UserInterface Language at runtime', async () => {
  const { mock } = await boot();
  const i18n = createI18n({ texts });
  const changes = [];
  i18n.onChange(lang => changes.push(lang));
  assert.equal(await i18n.init(), 'en');
  assert.equal(i18n.t('hello', { name: 'Ann' }), 'Hello Ann');

  mock.setConfig('UserInterface Language', 'German');
  await settle(mock);
  assert.equal(i18n.lang(), 'de');
  assert.equal(i18n.t('hello', { name: 'Ann' }), 'Hallo Ann');
  assert.deepEqual(changes, ['de']);

  mock.setConfig('UserInterface Language', 'French');
  await settle(mock);
  assert.equal(i18n.lang(), 'en');
  assert.deepEqual(changes, ['de', 'en']);
  assert.deepEqual(mock.unhandled, []);
});

test('init reads a German device at once and a fixed language ignores the device', async () => {
  const { mock } = await boot({ config: { 'UserInterface Language': 'German' } });
  const auto = createI18n({ texts });
  assert.equal(await auto.init(), 'de');
  const fixed = createI18n({ texts, language: 'en' });
  const changes = [];
  fixed.onChange(lang => changes.push(lang));
  assert.equal(await fixed.init(), 'en');
  mock.setConfig('UserInterface Language', 'English');
  mock.setConfig('UserInterface Language', 'German');
  await settle(mock);
  assert.equal(fixed.lang(), 'en');
  assert.deepEqual(changes, []);
  assert.equal(createI18n({ texts, language: 'de' }).lang(), 'de');
});

test('t: overrides win, then the language, then English, then the key', async () => {
  await boot({ config: { 'UserInterface Language': 'German' } });
  const i18n = createI18n({ texts, overrides: { de: { hello: 'Moin {name}' }, en: { only: 'Overridden' } } });
  await i18n.init();
  assert.equal(i18n.t('hello', { name: 'Ann' }), 'Moin Ann');
  // the English override is not used while the language is German; the English text is
  assert.equal(i18n.t('only'), 'Only English');
  assert.equal(i18n.t('missing'), 'missing');
  assert.equal(i18n.t('constructor'), 'constructor');
  const plain = createI18n({ texts });
  await plain.init();
  assert.equal(plain.t('only'), 'Only English');
});

test('t replaces every placeholder and leaves unknown ones', () => {
  const i18n = createI18n({ texts, language: 'en' });
  assert.equal(i18n.t('two', { a: 1, b: 'x' }), '1 and 1 and x');
  assert.equal(i18n.t('two', { a: 1 }), '1 and 1 and {b}');
  assert.equal(i18n.t('two'), '{a} and {a} and {b}');
});

test('time is HH:MM and the date follows the language', () => {
  const en = createI18n({ texts, language: 'en' });
  const de = createI18n({ texts, language: 'de' });
  const date = new Date(2026, 2, 4, 7, 5);
  assert.equal(en.formatTime(date), '07:05');
  assert.equal(de.formatTime(date), '07:05');
  assert.equal(en.formatTime(new Date(2026, 2, 4, 23, 59)), '23:59');
  assert.equal(en.formatDate(date), '2026-03-04');
  assert.equal(de.formatDate(date), '04.03.2026');
  assert.equal(de.formatDate(date.getTime()), '04.03.2026');
  assert.equal(en.formatDate(new Date('nope')), '');
  assert.equal(en.formatTime('nope'), '');
});

test('a failing language listener does not stop the others', async () => {
  const { mock } = await boot();
  const i18n = createI18n({ texts });
  const seen = [];
  i18n.onChange(() => { throw new Error('listener'); });
  i18n.onChange(lang => seen.push(lang));
  await i18n.init();
  const original = console.error;
  console.error = () => { };
  try {
    mock.setConfig('UserInterface Language', 'German');
    await settle(mock);
  } finally {
    console.error = original;
  }
  assert.deepEqual(seen, ['de']);
});

test('a language read that never answers ends in English after 15 seconds', async () => {
  const { mock, clock } = await boot({ config: { 'UserInterface Language': 'German' } });
  mock.hangConfigGet('UserInterface Language');
  const warn = console.warn;
  console.warn = () => { };
  try {
    let language;
    createI18n({ texts }).init().then((lang) => { language = lang; });
    await clock.advance(14000);
    assert.equal(language, undefined, 'still waiting');
    await clock.advance(1500);
    assert.equal(language, 'en');
  } finally {
    console.warn = warn;
  }
});
