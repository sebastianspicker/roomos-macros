import { test } from 'node:test';
import assert from 'node:assert/strict';
import './helpers.js';

const {
  configWarn, isWhole, flagRule, wholeRule, checkGroup, warnUnknownKeys, checkFlags, checkNumbers, checkOneOf, checkIcon, checkLanguageAndTexts
} = await import('../../macros/shared/validate.js');
const { checkPanelPin, PIN_REGEX } = await import('../../macros/shared/pin.js');

//A log that records the entries per level
function recorder() {
  const entries = [];
  const log = {};
  for (const level of ['warn', 'error']) {
    log[level] = (entry) => entries.push({ level, ...entry });
  }
  return { log, entries };
}

test('configWarn logs a warning of the given function', () => {
  const { log, entries } = recorder();
  configWarn(log)('a message');
  configWarn(log, 'other()')('b message');
  assert.deepEqual(entries, [
    { level: 'warn', Message: 'a message', Associated_Function: 'checkConfig()' },
    { level: 'warn', Message: 'b message', Associated_Function: 'other()' }
  ]);
});

test('isWhole and the rules accept whole numbers in range only', () => {
  assert.equal(isWhole(5, 5, 10), true);
  assert.equal(isWhole(10, 5, 10), true);
  for (const bad of [4, 11, 5.5, '6', null, undefined, NaN]) {
    assert.equal(isWhole(bad, 5, 10), false, String(bad));
  }
  const [inRange, text] = wholeRule(1, 9);
  assert.equal(inRange(9), true);
  assert.equal(inRange(10), false);
  assert.equal(text, 'a whole number from 1 to 9');
  assert.equal(flagRule[0](false), true);
  assert.equal(flagRule[0](0), false);
  assert.equal(flagRule[1], 'true or false');
});

test('checkGroup warns about a missing group, unknown keys and wrong values, and copies list and object fallbacks', () => {
  const { log, entries } = recorder();
  const warn = configWarn(log);
  const table = {
    on: { fallback: true, rule: flagRule },
    count: { fallback: 3, rule: wholeRule(1, 5) },
    list: { fallback: ['a'], rule: [Array.isArray, 'a list'] },
    box: { fallback: { x: 1 }, rule: [(value) => value !== null && typeof value === 'object', 'an object'] }
  };
  const config = { group: { on: 'yes', count: 9, extra: 1 } };
  checkGroup(config, 'group', table, { warn, macro: 'Demo' });
  assert.deepEqual(entries.map((entry) => entry.Message), [
    'group.extra is not an option of Demo, it is ignored',
    'group.on must be true or false, true is used',
    'group.count must be a whole number from 1 to 5, 3 is used'
  ]);
  assert.deepEqual(config.group, { on: true, count: 3, extra: 1, list: ['a'], box: { x: 1 } });
  assert.notEqual(config.group.list, table.list.fallback);
  assert.notEqual(config.group.box, table.box.fallback);

  entries.length = 0;
  const missing = {};
  checkGroup(missing, 'group', table, { warn, macro: 'Demo' });
  assert.deepEqual(entries.map((entry) => entry.Message), ['group must be an object, the defaults are used']);
  assert.equal(missing.group.on, true);
});

test('warnUnknownKeys names the key and the macro', () => {
  const { log, entries } = recorder();
  warnUnknownKeys({ a: 1, b: 2, c: 3 }, ['a', 'c'], configWarn(log), 'Demo');
  assert.deepEqual(entries.map((entry) => entry.Message), ['b is not an option of Demo, it is ignored']);
});

test('checkFlags and checkNumbers replace a wrong or missing value and warn', () => {
  const { log, entries } = recorder();
  const warn = configWarn(log);
  const config = { a: 'x', b: true, n: 99, m: 3 };
  checkFlags(config, [['a', false], ['b', false], ['missing', true]], warn);
  checkNumbers(config, [['n', 5, 1, 10], ['m', 5, 1, 10], ['none', 7, 0, 9]], warn);
  assert.deepEqual(config, { a: false, b: true, n: 5, m: 3, missing: true, none: 7 });
  assert.deepEqual(entries.map((entry) => entry.Message), [
    'a must be true or false, false is used',
    'missing must be true or false, true is used',
    'n must be a whole number from 1 to 10, 5 is used',
    'none must be a whole number from 0 to 9, 7 is used'
  ]);
});

test('checkOneOf warns with the value and sets the fallback', () => {
  const { log, entries } = recorder();
  const warn = configWarn(log);
  const config = { place: 'Nowhere', fine: 'Away' };
  checkOneOf(config, 'place', ['Home', 'Away'], 'Home', warn);
  checkOneOf(config, 'fine', ['Home', 'Away'], 'Home', warn);
  checkOneOf(config, 'third', ['Home', 'Away'], 'Away', warn);
  assert.deepEqual(config, { place: 'Home', fine: 'Away', third: 'Away' });
  assert.deepEqual(entries.map((entry) => entry.Message), [
    'place "Nowhere" is not valid, \'Home\' is used',
    'third "undefined" is not valid, \'Away\' is used'
  ]);
});

test('checkIcon allows letters, digits, _ and - only', () => {
  const { log, entries } = recorder();
  const warn = configWarn(log);
  const config = { icon: 'A.b' };
  checkIcon(config, 'Camera', warn);
  assert.equal(config.icon, 'Camera');
  const plain = { icon: 'Camera_2-b' };
  checkIcon(plain, 'Camera', warn);
  assert.equal(plain.icon, 'Camera_2-b');
  const notText = { icon: 5 };
  checkIcon(notText, 'Camera', warn);
  assert.equal(notText.icon, 'Camera');
  assert.deepEqual(entries.map((entry) => entry.Message), [
    'icon "A.b" is not valid, \'Camera\' is used',
    'icon "5" is not valid, \'Camera\' is used'
  ]);
});

test('checkLanguageAndTexts checks the language and the texts', () => {
  const { log, entries } = recorder();
  const warn = configWarn(log);
  const full = { language: 'fr', texts: 'x' };
  checkLanguageAndTexts(full, warn);
  assert.deepEqual(full, { language: 'auto', texts: { en: {}, de: {} } });
  const valid = { language: 'de', texts: { en: {}, de: {} } };
  checkLanguageAndTexts(valid, warn);
  assert.deepEqual(valid, { language: 'de', texts: { en: {}, de: {} } });
  const languageWrong = { language: 'xx', texts: { en: {} } };
  checkLanguageAndTexts(languageWrong, warn);
  assert.deepEqual(languageWrong, { language: 'auto', texts: { en: {} } });
  assert.deepEqual(entries.map((entry) => entry.Message), [
    'language "fr" is not valid, \'auto\' is used',
    'texts must be an object, the default texts are used',
    'language "xx" is not valid, \'auto\' is used'
  ]);
});

test('checkPanelPin accepts 4 to 8 digits as text and logs nothing', () => {
  const { log, entries } = recorder();
  assert.equal(checkPanelPin('1234', log), true);
  assert.equal(checkPanelPin('12345678', log), true);
  assert.equal(entries.length, 0);
  assert.equal(PIN_REGEX.test('123'), false);
});

test('checkPanelPin warns for no PIN, errors for a bad one, and never logs the value', () => {
  const { log, entries } = recorder();
  for (const missing of ['', undefined]) {
    assert.equal(checkPanelPin(missing, log), false);
  }
  for (const bad of ['123', '123456789', 1234, 'abcd']) {
    assert.equal(checkPanelPin(bad, log), false);
  }
  assert.deepEqual(entries.map((entry) => entry.level), ['warn', 'warn', 'error', 'error', 'error', 'error']);
  assert.match(entries[0].Message, /^No PIN is set/);
  assert.match(entries[2].Message, /^The PIN is not valid/);
  for (const entry of entries) {
    assert.equal(entry.Associated_Function, 'checkConfig()');
    assert.doesNotMatch(entry.Message, /123|abcd/);
  }
});
