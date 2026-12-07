import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  boot, restart, advance, cleanupAll, tap, setLanguage, pageOpened, languageSets, panelCloses, logsOf, logText, storageWith, entryOf,
  STORAGE, PAGE, PREFIX, LANG, NAME, widget, LIST
} from './helpers.js';
import { assertContract } from '../support/contract.js';
import { configVariant } from '../support/variant.js';

afterEach(cleanupAll);

const STANDBY = 'Standby State';
const CALLS = 'SystemUnit State NumberOfActiveCalls';
const MINUTE = 60000;
const stored = (mock) => {
  const value = entryOf(mock).defaultLanguage;
  return typeof value === 'string' ? value : value?.language;
};
const messages = (mock, level) => logsOf(mock, level).map((entry) => entry.args[0]?.Message ?? logText(entry));
const infos = (mock, text) => messages(mock, 'info').filter((line) => line.includes(text));
const none = { onStandby: false, onHalfwake: false, onCallEnd: false, afterMinutes: 0 };

test("'auto' captures the language of the first start once and keeps it after a restart", async () => {
  const run = await boot();
  assert.equal(stored(run.mock), 'English');
  const { capturedAt } = entryOf(run.mock).defaultLanguage;
  assert.equal(typeof capturedAt, 'number');
  assert.ok(capturedAt >= run.clock.now - 5000 && capturedAt <= run.clock.now, 'the time of the capture is stored');
  await setLanguage(run, 'German');
  const again = await restart(run);
  assert.equal(stored(again.mock), 'English', 'the stored default is not overwritten');
  assert.equal(again.mock.dumpConfig()[LANG], 'German');
  again.mock.setStatus(STANDBY, 'Standby');
  await advance(again);
  assert.deepEqual(languageSets(again.mock), ['English']);
  assertContract(again.mock, { prefix: PREFIX });
});

test('an explicit default wins and nothing is stored', async () => {
  const run = await boot({ overrides: { defaultLanguage: 'German' } });
  assert.equal(stored(run.mock), undefined);
  await setLanguage(run, 'Spanish');
  run.mock.setStatus(STANDBY, 'Standby');
  await advance(run);
  assert.deepEqual(languageSets(run.mock), ['German']);
});

test('an explicit default that the device does not support switches reverting off with a warning', async () => {
  const run = await boot({ overrides: { defaultLanguage: 'Klingon' } });
  await setLanguage(run, 'German');
  run.mock.setStatus(STANDBY, 'Standby');
  await advance(run);
  assert.deepEqual(languageSets(run.mock), []);
  assert.ok(logsOf(run.mock, 'warn').some((entry) => JSON.stringify(entry.args).includes('Klingon')));
});

test('standby reverts to the default; a revert never closes a panel', async () => {
  const run = await boot();
  pageOpened(run.mock, PAGE);
  await tap(run, 'German');
  const closes = panelCloses(run.mock).length;
  pageOpened(run.mock, PAGE);
  run.mock.setStatus(STANDBY, 'Standby');
  await advance(run);
  assert.deepEqual(languageSets(run.mock), ['German', 'English']);
  assert.equal(run.mock.widgets.get(LIST), 'English');
  assert.equal(panelCloses(run.mock).length, closes);
  assertContract(run.mock, { prefix: PREFIX });
});

test('no revert when the language already is the default', async () => {
  const run = await boot();
  run.mock.setStatus(STANDBY, 'Standby');
  await advance(run);
  run.mock.setStatus(STANDBY, 'Off');
  await advance(run);
  run.mock.setStatus(STANDBY, 'Standby');
  await advance(run);
  assert.deepEqual(languageSets(run.mock), []);
});

test('halfwake reverts only with onHalfwake; standby not with onStandby: false', async () => {
  const off = await boot();
  await tap(off, 'German');
  off.mock.setStatus(STANDBY, 'Halfwake');
  await advance(off);
  assert.deepEqual(languageSets(off.mock), ['German']);
  await cleanupAll();

  const on = await boot({ overrides: { revert: { onStandby: false, onHalfwake: true } } });
  await tap(on, 'German');
  on.mock.setStatus(STANDBY, 'Standby');
  await advance(on);
  assert.deepEqual(languageSets(on.mock), ['German'], 'standby is off');
  on.mock.setStatus(STANDBY, 'Halfwake');
  await advance(on);
  assert.deepEqual(languageSets(on.mock), ['German', 'English']);
});

test('onCallEnd reverts when the last call ends, not when it starts', async () => {
  const run = await boot({ overrides: { revert: { ...none, onCallEnd: true } } });
  await tap(run, 'German');
  run.mock.setStatus(CALLS, '1');
  await advance(run);
  assert.deepEqual(languageSets(run.mock), ['German']);
  run.mock.setStatus(CALLS, '2');
  run.mock.setStatus(CALLS, '1');
  await advance(run);
  assert.deepEqual(languageSets(run.mock), ['German']);
  run.mock.setStatus(CALLS, '0');
  await advance(run);
  assert.deepEqual(languageSets(run.mock), ['German', 'English']);
});

test('afterMinutes reverts N minutes after the last selection; a new selection restarts the time', async () => {
  const run = await boot({ overrides: { revert: { ...none, afterMinutes: 5 } } });
  await tap(run, 'German');
  await advance(run, 3 * MINUTE);
  await tap(run, 'German');
  await advance(run, 3 * MINUTE);
  assert.deepEqual(languageSets(run.mock), ['German', 'German']);
  await advance(run, 2 * MINUTE);
  assert.deepEqual(languageSets(run.mock), ['German', 'German', 'English']);
  await advance(run, 20 * MINUTE);
  assert.equal(languageSets(run.mock).length, 3, 'the revert happens once');
});

test('afterMinutes: a language changed elsewhere does not start the time', async () => {
  const run = await boot({ overrides: { revert: { ...none, afterMinutes: 5 } } });
  await setLanguage(run, 'German');
  await advance(run, 30 * MINUTE);
  assert.deepEqual(languageSets(run.mock), []);
});

test('afterMinutes is postponed while a call is active and done at the end of the call', async () => {
  const run = await boot({ overrides: { revert: { ...none, afterMinutes: 5 } } });
  await tap(run, 'German');
  run.mock.setStatus(CALLS, '1');
  await advance(run);
  await advance(run, 10 * MINUTE);
  assert.deepEqual(languageSets(run.mock), ['German'], 'postponed during the call');
  run.mock.setStatus(CALLS, '0');
  await advance(run);
  assert.deepEqual(languageSets(run.mock), ['German', 'English']);
  assertContract(run.mock, { prefix: PREFIX });
});

test('a revert by standby cancels the pending afterMinutes revert', async () => {
  const run = await boot({ overrides: { revert: { ...none, onStandby: true, afterMinutes: 5 } } });
  await tap(run, 'German');
  run.mock.setStatus(STANDBY, 'Standby');
  await advance(run);
  assert.deepEqual(languageSets(run.mock), ['German', 'English']);
  // somebody else switches to German; a timer that was not cancelled would revert it
  await setLanguage(run, 'German');
  await advance(run, 6 * MINUTE);
  assert.deepEqual(languageSets(run.mock), ['German', 'English']);
  assert.equal(run.mock.getConfig(LANG), 'German');
  assert.equal(entryOf(run.mock).revertAt, null, 'the stored deadline is cleared');
});

test('a revert trigger with nothing to revert leaves the afterMinutes timer alone', async () => {
  const run = await boot({ overrides: { defaultLanguage: 'German', revert: { ...none, onStandby: true, afterMinutes: 5 } } });
  await tap(run, 'German');
  run.mock.setStatus(STANDBY, 'Standby');
  await advance(run);
  assert.deepEqual(languageSets(run.mock), ['German'], 'German already is the default');
  await setLanguage(run, 'English');
  await advance(run, 6 * MINUTE);
  assert.deepEqual(languageSets(run.mock), ['German', 'German'], 'the timer of the selection still ran');
  assert.equal(run.mock.getConfig(LANG), 'German');
});

test('a failing set is retried after 60 s and succeeds on the second try', async () => {
  const run = await boot();
  await tap(run, 'German');
  run.mock.failConfigSet(LANG, undefined, { times: 1 });
  run.mock.setStatus(STANDBY, 'Standby');
  await advance(run, 30000);
  assert.deepEqual(languageSets(run.mock), ['German'], 'the first try failed');
  assert.ok(logsOf(run.mock, 'warn').some((entry) => logText(entry).includes('trying again in 60 s')));
  await advance(run, 31000);
  assert.deepEqual(languageSets(run.mock), ['German', 'English']);
  await advance(run, 10 * MINUTE);
  assert.deepEqual(languageSets(run.mock), ['German', 'English'], 'no further try');
  assertContract(run.mock, { prefix: PREFIX, allowLogs: ['UserInterface Language', 'trying again'] });
});

test('a revert gives up after 3 tries; a later trigger starts over', async () => {
  const run = await boot();
  await tap(run, 'German');
  run.mock.failConfigSet(LANG);
  run.mock.setStatus(STANDBY, 'Standby');
  await advance(run, 10 * MINUTE);
  assert.deepEqual(languageSets(run.mock), ['German']);
  assert.equal(logsOf(run.mock, 'warn').filter((entry) => logText(entry).includes('trying again')).length, 2);
  const errors = logsOf(run.mock, 'error').filter((entry) => logText(entry).includes('giving up'));
  assert.equal(errors.length, 1);
  assert.ok(logText(errors[0]).includes('3 times'));
  run.mock.clearFailures();
  run.mock.setStatus(STANDBY, 'Off');
  run.mock.setStatus(STANDBY, 'Standby');
  await advance(run);
  assert.deepEqual(languageSets(run.mock), ['German', 'English'], 'the next trigger starts over');
  assertContract(run.mock, { prefix: PREFIX, allowLogs: ['UserInterface Language', 'trying again', 'giving up'] });
});

test('a new selection drops a revert that waits for its retry', async () => {
  const run = await boot();
  await tap(run, 'German');
  run.mock.failConfigSet(LANG, undefined, { times: 1 });
  run.mock.setStatus(STANDBY, 'Standby');
  await advance(run);
  await tap(run, 'German');
  await advance(run, 10 * MINUTE);
  assert.deepEqual(languageSets(run.mock), ['German', 'German']);
});

test('the afterMinutes deadline survives a restart of the macro', async () => {
  const run = await boot({ overrides: { revert: { ...none, afterMinutes: 5 } } });
  await tap(run, 'German');
  assert.equal(entryOf(run.mock).revertAt, run.clock.now + 5 * MINUTE);
  const again = await restart(run);
  await advance(again, 3 * MINUTE);
  assert.deepEqual(languageSets(again.mock), []);
  await advance(again, 3 * MINUTE);
  assert.deepEqual(languageSets(again.mock), ['English']);
  assert.equal(entryOf(again.mock).revertAt, null);
  await advance(again, 30 * MINUTE);
  assert.deepEqual(languageSets(again.mock), ['English']);
  assertContract(again.mock, { prefix: PREFIX });
});

test('a deadline in the past reverts at the start; a call postpones it to the end of the call', async () => {
  const run = await boot({ overrides: { revert: { ...none, afterMinutes: 5 } } });
  await tap(run, 'German');
  const later = new Date(run.clock.now + 10 * MINUTE).toISOString();
  const again = await restart(run, { now: later });
  assert.deepEqual(languageSets(again.mock), ['English']);
  assert.equal(entryOf(again.mock).revertAt, null);
  await cleanupAll();

  const busy = await boot({ overrides: { revert: { ...none, afterMinutes: 5 } } });
  await tap(busy, 'German');
  busy.mock.setStatus(CALLS, '1');
  const next = await restart(busy, { now: new Date(busy.clock.now + 10 * MINUTE).toISOString() });
  await advance(next, MINUTE);
  assert.deepEqual(languageSets(next.mock), [], 'the call goes on');
  next.mock.setStatus(CALLS, '0');
  await advance(next);
  assert.deepEqual(languageSets(next.mock), ['English']);
});

test('a due deadline is kept and tried again when the language cannot be read at the moment', async () => {
  const run = await boot({ overrides: { revert: { ...none, afterMinutes: 5 } } });
  await tap(run, 'German');
  const again = await restart(run, { now: new Date(run.clock.now + 10 * MINUTE).toISOString(), config: { [LANG]: undefined } });
  assert.deepEqual(languageSets(again.mock), []);
  assert.notEqual(entryOf(again.mock).revertAt, null, 'the deadline is kept');
  again.mock.setConfig(LANG, 'German');
  await advance(again, 61000);
  assert.deepEqual(languageSets(again.mock), ['English']);
  assert.equal(entryOf(again.mock).revertAt, null);
});

test('a deadline that is not a number is ignored', async () => {
  const run = await boot({
    overrides: { revert: { ...none, afterMinutes: 5 } },
    macros: { [STORAGE]: storageWith({ defaultLanguage: { language: 'English', capturedAt: 1 }, revertAt: 'soon' }) },
    config: { [LANG]: 'German' }
  });
  await advance(run, 30 * MINUTE);
  assert.deepEqual(languageSets(run.mock), []);
});

test('the stored default is { language, capturedAt }; the old plain text is read as well and left alone', async () => {
  const run = await boot({ macros: { [STORAGE]: storageWith({ defaultLanguage: 'German' }) } });
  assert.equal(entryOf(run.mock).defaultLanguage, 'German');
  run.mock.setStatus(STANDBY, 'Standby');
  await advance(run);
  assert.deepEqual(languageSets(run.mock), ['German']);
  assert.equal(infos(run.mock, 'The default language is "German"').length, 1);
});

test('a stored default that the device does not support is replaced by the current language, with a warning', async () => {
  const run = await boot({ macros: { [STORAGE]: storageWith({ defaultLanguage: { language: 'Klingon', capturedAt: 1 } }) } });
  assert.equal(stored(run.mock), 'English');
  assert.ok(entryOf(run.mock).defaultLanguage.capturedAt > 1);
  assert.ok(messages(run.mock, 'warn').some((line) => line.includes('"Klingon" is not supported')));
  await setLanguage(run, 'German');
  run.mock.setStatus(STANDBY, 'Standby');
  await advance(run);
  assert.deepEqual(languageSets(run.mock), ['English']);
});

test('the default in use is logged at every start', async () => {
  const run = await boot();
  assert.equal(infos(run.mock, 'The default language is "English"').length, 1);
  const again = await restart(run);
  assert.equal(infos(again.mock, 'The default language is "English"').length, 1);
  await cleanupAll();
  const explicit = await boot({ overrides: { defaultLanguage: 'German' } });
  assert.equal(infos(explicit.mock, 'The default language is "German"').length, 1);
});

test('when the language cannot be read at the first start, the first language event becomes the default', async () => {
  const run = await boot({ config: { [LANG]: undefined } });
  assert.equal(stored(run.mock), undefined, 'nothing is known yet');
  assert.ok(logsOf(run.mock, 'warn').some((entry) => logText(entry).includes('first language event')));
  await setLanguage(run, 'German');
  assert.equal(stored(run.mock), 'German');
  await setLanguage(run, 'English');
  assert.equal(stored(run.mock), 'German', 'only the first event counts');
  run.mock.setStatus(STANDBY, 'Standby');
  await advance(run);
  assert.deepEqual(languageSets(run.mock), ['German']);
  assertContract(run.mock, { prefix: PREFIX, allowLogs: ['UserInterface Language', 'first language event'] });
});

test('a storage that cannot be read: the current language is used for this run and the storage is not overwritten', async () => {
  const broken = 'this is not a storage';
  const run = await boot({ macros: { [STORAGE]: broken } });
  assert.equal(run.mock.macros.get(STORAGE), broken);
  assert.ok(logsOf(run.mock, 'error').some((entry) => logText(entry).includes('cannot be read from the storage')));
  await tap(run, 'German');
  run.mock.setStatus(STANDBY, 'Standby');
  await advance(run);
  assert.deepEqual(languageSets(run.mock), ['German', 'English']);
});

test('a storage that cannot be read and an unknown language: the first event is used for this run only', async () => {
  const broken = 'this is not a storage';
  const run = await boot({ macros: { [STORAGE]: broken }, config: { [LANG]: undefined } });
  await setLanguage(run, 'German');
  await setLanguage(run, 'English');
  run.mock.setStatus(STANDBY, 'Standby');
  await advance(run);
  assert.deepEqual(languageSets(run.mock), ['German']);
  assert.equal(run.mock.macros.get(STORAGE), broken);
});

test('a storage that cannot be written: the default is used for this run, with an error', async () => {
  const run = await boot({
    macros: { [STORAGE]: storageWith({}) },
    extraCommands: {
      'macros macro save': (args, body, api) => (args?.Name === STORAGE ? Promise.reject(new Error('save down')) : api.builtin('macros macro save', args, body))
    }
  });
  assert.ok(logsOf(run.mock, 'error').some((entry) => logText(entry).includes('could not be stored')));
  await tap(run, 'German');
  run.mock.setStatus(STANDBY, 'Standby');
  await advance(run);
  assert.deepEqual(languageSets(run.mock), ['German', 'English']);
});

test('a failing storage write for the deadline does not stop the timer', async () => {
  const run = await boot({
    overrides: { defaultLanguage: 'English', revert: { ...none, afterMinutes: 5 } },
    macros: { [STORAGE]: storageWith({}) },
    extraCommands: {
      'macros macro save': (args, body, api) => (args?.Name === STORAGE ? Promise.reject(new Error('save down')) : api.builtin('macros macro save', args, body))
    }
  });
  await tap(run, 'German');
  await advance(run, 6 * MINUTE);
  assert.deepEqual(languageSets(run.mock), ['German', 'English']);
  assert.ok(logsOf(run.mock, 'warn').some((entry) => logText(entry).includes('revert deadline could not be stored')));
});

test('widgets of other macros do not start the revert time', async () => {
  const run = await boot({ overrides: { revert: { ...none, afterMinutes: 5 } } });
  await setLanguage(run, 'German');
  widget(run.mock, 'prjLANG_list2', 'released', 'German');
  await advance(run, 30 * MINUTE);
  assert.deepEqual(languageSets(run.mock), []);
});

test('a stored deadline is cleared while afterMinutes is 0, so switching it on later does not revert at once', async () => {
  const first = await boot({ overrides: { revert: { ...none, afterMinutes: 5 } } });
  await tap(first, 'German');
  assert.equal(typeof entryOf(first.mock).revertAt, 'number');
  //afterMinutes switched off: the deadline is cleared at the start
  const off = await restart(first, { file: configVariant(NAME, { revert: { ...none } }) });
  assert.equal(entryOf(off.mock).revertAt, null);
  //switched on again long after the old deadline: nothing reverts at the start
  const on = await restart(off, { file: configVariant(NAME, { revert: { ...none, afterMinutes: 5 } }), now: new Date(off.clock.now + 60 * MINUTE).toISOString() });
  await advance(on, MINUTE);
  assert.deepEqual(languageSets(on.mock), []);
});
