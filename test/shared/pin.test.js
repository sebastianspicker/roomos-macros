import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { boot, restart, settle, cleanupAll, MACRO, STORAGE_MACRO } from './helpers.js';
import { textInput } from '../support/macro-harness.js';

const { createStorage } = await import('../../macros/shared/storage.js');
const { createPinGate, PIN_TEXTS } = await import('../../macros/shared/pin.js');
const { createI18n } = await import('../../macros/shared/i18n.js');

// the storage logs every write with console.debug
console.debug = () => { };

afterEach(cleanupAll);

const FEEDBACK = 'pg_pin';
const CLEAR = 'UserInterface Message TextInput Clear';
const t = (key, vars) => (vars ? `${key} ${JSON.stringify(vars)}` : key);

const quietLog = () => {
  const entries = [];
  return { entries, debug() { }, info() { }, warn: (e) => entries.push(e), error: (e) => entries.push(e) };
};

async function storageOf() {
  const storage = createStorage({ storageMacro: STORAGE_MACRO, template: 'var memory = {}', localScript: MACRO });
  await storage.memoryInit();
  return storage;
}

const prompts = (mock) => mock.ui.filter(u => u.kind === 'textinput display').map(u => u.args);
const alerts = (mock) => mock.ui.filter(u => u.kind === 'alert display').map(u => u.args);

// Starts a request and waits until the prompt (or the answer) is there
async function ask(gate, mock, options) {
  const result = gate.request(options);
  await settle(mock);
  return result;
}

async function submit(mock, text) {
  textInput(mock, FEEDBACK, text);
  await settle(mock);
}

test('the right PIN opens the gate and the prompt has the TextInput fields', async () => {
  const { mock } = await boot();
  const gate = createPinGate({ feedbackId: FEEDBACK, pin: '1234', t, log: quietLog() });
  const result = ask(gate, mock);
  await settle(mock);
  assert.deepEqual(prompts(mock), [{
    Title: 'pinTitle',
    Text: 'pinText',
    Placeholder: 'pinPlaceholder',
    SubmitText: 'pinSubmit',
    FeedbackId: FEEDBACK,
    InputType: 'PIN',
    KeyboardState: 'Open'
  }]);
  await submit(mock, '1234');
  assert.equal(await result, true);
  assert.equal(prompts(mock).length, 1);
  assert.deepEqual(mock.unhandled, []);
});

test('a response with another FeedbackId is ignored', async () => {
  const { mock } = await boot();
  const gate = createPinGate({ feedbackId: FEEDBACK, pin: '1234', t, log: quietLog() });
  let done;
  const result = gate.request().then((r) => { done = r; return r; });
  await settle(mock);
  textInput(mock, 'other_feedback', '1234');
  textInput(mock, FEEDBACK + '2', '1234');
  await settle(mock);
  assert.equal(done, undefined);
  await submit(mock, '1234');
  assert.equal(await result, true);
});

test('a wrong PIN asks again with the fail title', async () => {
  const { mock } = await boot();
  const gate = createPinGate({ feedbackId: FEEDBACK, pin: '1234', t, log: quietLog() });
  const result = ask(gate, mock);
  await settle(mock);
  await submit(mock, '0000');
  await submit(mock, 'abcd');
  assert.deepEqual(prompts(mock).map(p => p.Title), ['pinTitle', 'pinFailTitle', 'pinFailTitle']);
  assert.equal(alerts(mock).length, 0);
  await submit(mock, '1234');
  assert.equal(await result, true);
});

test('five wrong PINs lock the gate, the lockout doubles up to the maximum', async () => {
  const { mock, clock } = await boot();
  const gate = createPinGate({ feedbackId: FEEDBACK, pin: '1234', t, log: quietLog(), maxLockoutMs: 200000 });

  async function wrongRound() {
    const result = gate.request();
    await settle(mock);
    for (let i = 0; i < 5; i++) await submit(mock, '9999');
    return result;
  }

  assert.equal(await wrongRound(), false);
  assert.equal(prompts(mock).length, 5);
  assert.equal(alerts(mock).length, 1);
  assert.equal(alerts(mock)[0].Title, 'pinLockedTitle');
  assert.equal(alerts(mock)[0].Text, 'pinLockedText {"time":"1 min"}');

  // locked: no prompt, an alert, false; the right PIN does not matter
  assert.equal(await ask(gate, mock), false);
  assert.equal(prompts(mock).length, 5);
  assert.equal(alerts(mock).length, 2);
  textInput(mock, FEEDBACK, '1234');
  await settle(mock);

  await clock.advance(59999);
  assert.equal(await ask(gate, mock), false);
  assert.equal(prompts(mock).length, 5);
  await clock.advance(1);

  // second lockout: 120 s
  assert.equal(await wrongRound(), false);
  assert.equal(alerts(mock).at(-1).Text, 'pinLockedText {"time":"2 min"}');
  await clock.advance(119999);
  assert.equal(await ask(gate, mock), false);
  await clock.advance(1);

  // third lockout would be 240 s, the maximum is 200 s
  assert.equal(await wrongRound(), false);
  const lockedCount = alerts(mock).length;
  await clock.advance(199999);
  assert.equal(await ask(gate, mock), false);
  assert.equal(alerts(mock).length, lockedCount + 1);
  await clock.advance(1);

  // after the lockout the PIN works and resets the counters
  const result = ask(gate, mock);
  await settle(mock);
  await submit(mock, '1234');
  assert.equal(await result, true);
  // the counters were reset: the next lockout is the first one again
  assert.equal(await wrongRound(), false);
  assert.equal(alerts(mock).at(-1).Text, 'pinLockedText {"time":"1 min"}');
  assert.deepEqual(mock.unhandled, []);
});

test('the failures count over several requests until a right PIN', async () => {
  const { mock, clock } = await boot();
  const gate = createPinGate({ feedbackId: FEEDBACK, pin: '1234', t, log: quietLog(), maxAttempts: 3 });
  for (let i = 0; i < 2; i++) {
    const result = ask(gate, mock);
    await settle(mock);
    await submit(mock, '1111');
    textInput(mock, 'x', 'noise');
    // the user cancels (a Clear right after an answer would be taken for the echo of that answer)
    await clock.advance(600);
    mock.emit(CLEAR, { FeedbackId: FEEDBACK });
    assert.equal(await result, false);
    await settle(mock);
  }
  // 2 failures so far: the third one locks
  const result = ask(gate, mock);
  await settle(mock);
  await submit(mock, '1111');
  assert.equal(await result, false);
  assert.equal(alerts(mock).length, 1);
});

test('unlockWindowMs: no prompt within the window, lock() ends it', async () => {
  const { mock, clock } = await boot();
  const gate = createPinGate({ feedbackId: FEEDBACK, pin: '1234', t, log: quietLog(), unlockWindowMs: 5000 });
  const first = ask(gate, mock);
  await settle(mock);
  await submit(mock, '1234');
  assert.equal(await first, true);

  await clock.advance(4999);
  assert.equal(await gate.request(), true);
  assert.equal(prompts(mock).length, 1);

  gate.lock();
  const again = ask(gate, mock);
  await settle(mock);
  assert.equal(prompts(mock).length, 2);
  await submit(mock, '1234');
  assert.equal(await again, true);

  await clock.advance(5000);
  const expired = ask(gate, mock);
  await settle(mock);
  assert.equal(prompts(mock).length, 3);
  await submit(mock, '1234');
  assert.equal(await expired, true);
});

test('without an unlock window every request asks', async () => {
  const { mock } = await boot();
  const gate = createPinGate({ feedbackId: FEEDBACK, pin: '1234', t, log: quietLog() });
  for (let i = 1; i <= 2; i++) {
    const result = ask(gate, mock);
    await settle(mock);
    await submit(mock, '1234');
    assert.equal(await result, true);
    assert.equal(prompts(mock).length, i);
  }
});

test('closing the prompt resolves false and does not count as a wrong PIN', async () => {
  const { mock, clock } = await boot();
  const gate = createPinGate({ feedbackId: FEEDBACK, pin: '1234', t, log: quietLog(), maxAttempts: 2 });
  const result = ask(gate, mock);
  await settle(mock);
  mock.emit(CLEAR, { FeedbackId: 'other' });
  await settle(mock);
  // a Clear within 500 ms after the Display would be taken for an echo
  await clock.advance(600);
  mock.emit(CLEAR, { FeedbackId: FEEDBACK });
  assert.equal(await result, false);
  assert.equal(alerts(mock).length, 0);

  // a late answer after the cancel is ignored
  await submit(mock, '1234');
  const next = ask(gate, mock);
  await settle(mock);
  await submit(mock, '0000');
  assert.equal(prompts(mock).length, 3);
  await submit(mock, '1234');
  assert.equal(await next, true);
});

test('a Clear right after an answer belongs to that prompt, a later one cancels the next', async () => {
  const { mock, clock } = await boot();
  const gate = createPinGate({ feedbackId: FEEDBACK, pin: '1234', t, log: quietLog() });
  let done;
  const result = gate.request().then((r) => { done = r; return r; });
  await settle(mock);
  await submit(mock, '0000');
  mock.emit(CLEAR, { FeedbackId: FEEDBACK });
  await settle(mock);
  assert.equal(done, undefined);
  await clock.advance(600);
  mock.emit(CLEAR, { FeedbackId: FEEDBACK });
  assert.equal(await result, false);
});

test('two requests at the same time share one prompt', async () => {
  const { mock } = await boot();
  const gate = createPinGate({ feedbackId: FEEDBACK, pin: '1234', t, log: quietLog() });
  const a = gate.request();
  const b = gate.request();
  await settle(mock);
  assert.equal(prompts(mock).length, 1);
  await submit(mock, '1234');
  assert.deepEqual([await a, await b], [true, true]);
});

test('an invalid configured PIN never opens the gate', async () => {
  const { mock } = await boot();
  const log = quietLog();
  for (const pin of ['123', '123456789', 'abcd', '12 34', '', undefined, '1234x']) {
    const gate = createPinGate({ feedbackId: FEEDBACK, pin, t, log });
    assert.equal(await ask(gate, mock), false, String(pin));
  }
  assert.equal(prompts(mock).length, 0);
  assert.equal(alerts(mock).length, 7);
  assert.equal(alerts(mock)[0].Title, 'pinConfigInvalidTitle');
  assert.equal(alerts(mock)[0].Text, 'pinConfigInvalidText');
  textInput(mock, FEEDBACK, '123');
  await settle(mock);
  assert.equal(log.entries.length, 7);
  // 4 to 8 digits are valid, also as a number
  const gate = createPinGate({ feedbackId: FEEDBACK, pin: 12345678, t, log });
  const result = ask(gate, mock);
  await settle(mock);
  await submit(mock, '12345678');
  assert.equal(await result, true);
});

test('a failing prompt resolves false', async () => {
  const { mock } = await boot();
  mock.failCommand('userinterface message textinput display', new Error('busy'));
  const original = console.warn;
  console.warn = () => { };
  try {
    const gate = createPinGate({ feedbackId: FEEDBACK, pin: '1234', t, log: quietLog() });
    assert.equal(await ask(gate, mock), false);
  } finally {
    console.warn = original;
  }
  assert.deepEqual(mock.unhandled, []);
});

test('failures and the lockout survive a restart when storage is given', async () => {
  const run = await boot();
  const logs = quietLog();
  let gate = createPinGate({ feedbackId: FEEDBACK, pin: '1234', t, log: logs, storage: await storageOf() });
  let result = ask(gate, run.mock);
  await settle(run.mock);
  for (let i = 0; i < 3; i++) await submit(run.mock, '0000');
  assert.deepEqual(run.mock.getStore(STORAGE_MACRO)[MACRO].pinState, { failures: 3, lockouts: 0, lockedUntil: 0 });

  // restart in the middle of the attempts: two more wrong PINs lock
  const second = await restart(run);
  gate = createPinGate({ feedbackId: FEEDBACK, pin: '1234', t, log: logs, storage: await storageOf() });
  result = ask(gate, second.mock);
  await settle(second.mock);
  await submit(second.mock, '0000');
  assert.equal(alerts(second.mock).length, 0);
  await submit(second.mock, '0000');
  assert.equal(await result, false);
  assert.equal(alerts(second.mock).length, 1);
  const state = second.mock.getStore(STORAGE_MACRO)[MACRO].pinState;
  assert.deepEqual({ ...state, lockedUntil: state.lockedUntil - second.clock.now }, { failures: 0, lockouts: 1, lockedUntil: 60000 });

  // restart while locked
  const third = await restart(second);
  gate = createPinGate({ feedbackId: FEEDBACK, pin: '1234', t, log: logs, storage: await storageOf() });
  assert.equal(await ask(gate, third.mock), false);
  assert.equal(alerts(third.mock).length, 1);
  assert.equal(prompts(third.mock).length, 0);

  // the lockout ends, the next one is doubled
  await third.clock.advance(60000);
  result = ask(gate, third.mock);
  await settle(third.mock);
  assert.equal(prompts(third.mock).length, 1);
  for (let i = 0; i < 5; i++) await submit(third.mock, '0000');
  assert.equal(await result, false);
  const doubled = third.mock.getStore(STORAGE_MACRO)[MACRO].pinState;
  assert.equal(doubled.lockedUntil - third.clock.now, 120000);
  assert.equal(doubled.lockouts, 2);

  // a right PIN after the lockout clears the stored state
  const fourth = await restart(third);
  await fourth.clock.advance(120000);
  gate = createPinGate({ feedbackId: FEEDBACK, pin: '1234', t, log: logs, storage: await storageOf() });
  result = ask(gate, fourth.mock);
  await settle(fourth.mock);
  await submit(fourth.mock, '1234');
  assert.equal(await result, true);
  assert.deepEqual(fourth.mock.getStore(STORAGE_MACRO)[MACRO].pinState, { failures: 0, lockouts: 0, lockedUntil: 0 });
  // only the two lockouts were logged, no storage problem
  assert.deepEqual(logs.entries.map(e => e.Message), ['Too many wrong PIN entries, locked for 60 seconds', 'Too many wrong PIN entries, locked for 120 seconds']);
  assert.deepEqual(fourth.mock.unhandled, []);
});

test('without storage the lockout is only kept in memory', async () => {
  const run = await boot();
  const gate = createPinGate({ feedbackId: FEEDBACK, pin: '1234', t, log: quietLog() });
  const result = ask(gate, run.mock);
  await settle(run.mock);
  for (let i = 0; i < 5; i++) await submit(run.mock, '0000');
  assert.equal(await result, false);
  assert.equal(await ask(gate, run.mock), false);

  const second = await restart(run);
  const fresh = createPinGate({ feedbackId: FEEDBACK, pin: '1234', t, log: quietLog() });
  const asked = ask(fresh, second.mock);
  await settle(second.mock);
  assert.equal(prompts(second.mock).length, 1);
  await submit(second.mock, '1234');
  assert.equal(await asked, true);
});

const notFound = () => Object.assign(new Error('not found'), { code: 'NOT_FOUND' });

test('a storage that cannot be read locks the gate, the next request reads it again and recovers', async () => {
  const { mock, clock } = await boot();
  const log = quietLog();
  let broken = true;
  const storage = {
    read: () => (broken ? Promise.reject(new Error('broken storage')) : Promise.reject(notFound())),
    write: () => Promise.resolve()
  };
  const gate = createPinGate({ feedbackId: FEEDBACK, pin: '1234', t, log, storage });
  assert.equal(await ask(gate, mock), false);
  assert.equal(prompts(mock).length, 0);
  assert.equal(alerts(mock).length, 1);
  assert.equal(alerts(mock)[0].Text, 'pinLockedText {"time":"1 min"}');
  assert.deepEqual(log.entries.map(e => String(e.Error)), ['Error: broken storage']);
  // still locked when the storage works again, until lockoutMs have passed
  broken = false;
  await clock.advance(30000);
  assert.equal(await ask(gate, mock), false);
  assert.equal(prompts(mock).length, 0);
  await clock.advance(30000);
  const result = ask(gate, mock);
  await settle(mock);
  assert.equal(prompts(mock).length, 1);
  await submit(mock, '1234');
  assert.equal(await result, true);
  assert.deepEqual(mock.unhandled, []);
});

test('a storage that fails again on the next request keeps the gate locked', async () => {
  const { mock, clock } = await boot();
  let reads = 0;
  const storage = { read: () => { reads++; return Promise.reject(new Error('broken storage')); }, write: () => Promise.resolve() };
  const gate = createPinGate({ feedbackId: FEEDBACK, pin: '1234', t, log: quietLog(), storage });
  assert.equal(await ask(gate, mock), false);
  await clock.advance(60000);
  assert.equal(await ask(gate, mock), false);
  assert.equal(reads, 2);
  assert.equal(prompts(mock).length, 0);
});

test('a failure that cannot be stored locks the gate at once', async () => {
  const { mock } = await boot();
  const log = quietLog();
  const storage = { read: () => Promise.reject(notFound()), write: () => Promise.reject(new Error('write broke')) };
  const gate = createPinGate({ feedbackId: FEEDBACK, pin: '1234', t, log, storage });
  const result = ask(gate, mock);
  await settle(mock);
  await submit(mock, '0000');
  assert.equal(await result, false);
  assert.equal(alerts(mock).length, 1);
  assert.equal(prompts(mock).length, 1);
  assert.equal(await ask(gate, mock), false);
  assert.equal(prompts(mock).length, 1);
  assert.equal(alerts(mock).length, 2);
  assert.ok(log.entries.some(e => String(e.Error) === 'Error: write broke'));
  assert.deepEqual(mock.unhandled, []);
});

test('a PIN without storage logs a warning when the gate is created', async () => {
  await boot();
  const log = quietLog();
  createPinGate({ feedbackId: FEEDBACK, pin: '1234', t, log });
  assert.equal(log.entries.length, 1);
  assert.equal(log.entries[0].Associated_Function, 'createPinGate()');
  createPinGate({ feedbackId: FEEDBACK, pin: '1234', t, log, storage: { read: () => Promise.reject(notFound()), write: () => Promise.resolve() } });
  assert.equal(log.entries.length, 1);
});

test('a stored lockedUntil far in the future is clamped to maxLockoutMs', async () => {
  const { mock, clock } = await boot();
  const storage = {
    read: () => Promise.resolve({ failures: 0, lockouts: 4, lockedUntil: clock.now + 1e12 }),
    write: () => Promise.resolve()
  };
  const gate = createPinGate({ feedbackId: FEEDBACK, pin: '1234', t, log: quietLog(), storage, maxLockoutMs: 900000 });
  assert.equal(await ask(gate, mock), false);
  assert.equal(alerts(mock)[0].Text, 'pinLockedText {"time":"15 min"}');
  await clock.advance(899000);
  assert.equal(await ask(gate, mock), false);
  await clock.advance(1000);
  const result = ask(gate, mock);
  await settle(mock);
  assert.equal(prompts(mock).length, 1);
  await submit(mock, '1234');
  assert.equal(await result, true);
});

test('a clock that steps back does not extend the unlock window', async () => {
  const { mock, clock } = await boot();
  const gate = createPinGate({ feedbackId: FEEDBACK, pin: '1234', t, log: quietLog(), unlockWindowMs: 60000 });
  let result = ask(gate, mock);
  await settle(mock);
  await submit(mock, '1234');
  assert.equal(await result, true);
  assert.equal(await gate.request(), true);
  await clock.advance(59000);
  assert.equal(await gate.request(), true);
  assert.equal(prompts(mock).length, 1);
  await clock.set('2026-10-21T06:00:00');
  result = ask(gate, mock);
  await settle(mock);
  assert.equal(prompts(mock).length, 2);
  await submit(mock, '1234');
  assert.equal(await result, true);
});

test('an unanswered prompt times out, is cleared and does not block the next request', async () => {
  const { mock, clock } = await boot();
  const gate = createPinGate({ feedbackId: FEEDBACK, pin: '1234', t, log: quietLog() });
  let done;
  const first = gate.request().then((r) => { done = r; return r; });
  await settle(mock);
  await clock.advance(119999);
  assert.equal(done, undefined);
  await clock.advance(1);
  assert.equal(await first, false);
  assert.deepEqual(mock.ui.filter(u => u.kind === 'textinput clear').map(u => u.args), [{ FeedbackId: FEEDBACK }]);
  const second = ask(gate, mock);
  await settle(mock);
  assert.equal(prompts(mock).length, 2);
  await submit(mock, '1234');
  assert.equal(await second, true);
  // the timer of the answered prompt is gone
  await clock.advance(200000);
  assert.equal(mock.ui.filter(u => u.kind === 'textinput clear').length, 1);
});

test('promptTimeoutMs is an option', async () => {
  const { mock, clock } = await boot();
  const gate = createPinGate({ feedbackId: FEEDBACK, pin: '1234', t, log: quietLog(), promptTimeoutMs: 5000 });
  const result = ask(gate, mock);
  await clock.advance(5000);
  assert.equal(await result, false);
});

test('a Clear right after the gate displayed a prompt is an echo, a later one cancels', async () => {
  const { mock, clock } = await boot();
  const gate = createPinGate({ feedbackId: FEEDBACK, pin: '1234', t, log: quietLog() });
  let done;
  const result = gate.request().then((r) => { done = r; return r; });
  await settle(mock);
  mock.emit(CLEAR, { FeedbackId: FEEDBACK });
  await settle(mock);
  assert.equal(done, undefined);
  await clock.advance(400);
  mock.emit(CLEAR, { FeedbackId: FEEDBACK });
  await settle(mock);
  assert.equal(done, undefined);
  await clock.advance(600);
  mock.emit(CLEAR, { FeedbackId: FEEDBACK });
  assert.equal(await result, false);
});

test('PIN_TEXTS has every key in English and German and merges into i18n', async () => {
  assert.deepEqual(Object.keys(PIN_TEXTS.de).sort(), Object.keys(PIN_TEXTS.en).sort());
  for (const key of ['pinTitle', 'pinText', 'pinPlaceholder', 'pinSubmit', 'pinFailTitle', 'pinLockedTitle', 'pinLockedText', 'pinConfigInvalidTitle', 'pinConfigInvalidText']) {
    assert.ok(PIN_TEXTS.en[key] && PIN_TEXTS.de[key], key);
  }
  const { mock } = await boot({ config: { 'UserInterface Language': 'German' } });
  const i18n = createI18n({ texts: { en: { ...PIN_TEXTS.en }, de: { ...PIN_TEXTS.de } } });
  await i18n.init();
  const gate = createPinGate({ feedbackId: FEEDBACK, pin: '1234', t: i18n.t, log: quietLog() });
  const result = ask(gate, mock);
  await settle(mock);
  assert.equal(prompts(mock)[0].Title, 'PIN eingeben');
  for (let i = 0; i < 5; i++) await submit(mock, '0000');
  assert.equal(await result, false);
  assert.match(alerts(mock)[0].Text, /in 1 min erneut/);
});

//*****[fresh, lock() cancels a prompt, no re-reads during a read failure]*****/
test('request({ fresh: true }) asks again inside the unlock window, a right entry refreshes the window', async () => {
  const { mock, clock } = await boot();
  const gate = createPinGate({ feedbackId: FEEDBACK, pin: '1234', t, log: quietLog(), unlockWindowMs: 5000 });
  const first = ask(gate, mock);
  await settle(mock);
  await submit(mock, '1234');
  assert.equal(await first, true);
  assert.equal(await gate.request(), true, 'the plain request is free inside the window');
  assert.equal(prompts(mock).length, 1);

  await clock.advance(4000);
  const fresh = ask(gate, mock, { fresh: true });
  await settle(mock);
  assert.equal(prompts(mock).length, 2, 'fresh asks inside the window');
  await submit(mock, '0000');
  assert.equal(prompts(mock).length, 3, 'a wrong entry asks again');
  await submit(mock, '1234');
  assert.equal(await fresh, true);

  //the entry refreshed the window: 4 s later it is still open, 5 s later it is not
  await clock.advance(4000);
  assert.equal(await gate.request(), true);
  assert.equal(prompts(mock).length, 3);
  await clock.advance(1000);
  const plain = ask(gate, mock);
  await settle(mock);
  assert.equal(prompts(mock).length, 4);
  await submit(mock, '1234');
  assert.equal(await plain, true);
});

test('a fresh request that is cancelled or wrong does not open the window and a fresh request without a window asks once', async () => {
  const { mock, clock } = await boot();
  const gate = createPinGate({ feedbackId: FEEDBACK, pin: '1234', t, log: quietLog(), unlockWindowMs: 5000 });
  const cancelled = ask(gate, mock, { fresh: true });
  await clock.advance(600);
  mock.emit(CLEAR, { FeedbackId: FEEDBACK });
  assert.equal(await cancelled, false);
  const plain = ask(gate, mock);
  await settle(mock);
  assert.equal(prompts(mock).length, 2, 'no window was opened');
  await submit(mock, '1234');
  assert.equal(await plain, true);
});

test('a fresh request while a plain request is being asked takes the same entry, while a plain request that was free needs its own', async () => {
  const { mock } = await boot();
  const gate = createPinGate({ feedbackId: FEEDBACK, pin: '1234', t, log: quietLog(), unlockWindowMs: 5000 });
  const plain = gate.request();
  const fresh = gate.request({ fresh: true });
  await settle(mock);
  assert.equal(prompts(mock).length, 1, 'one prompt for both');
  await submit(mock, '1234');
  assert.deepEqual([await plain, await fresh], [true, true]);
  assert.equal(prompts(mock).length, 1);
});

test('lock() cancels a pending prompt: the request resolves false, the prompt is cleared and a late answer is ignored', async () => {
  const { mock } = await boot();
  const gate = createPinGate({ feedbackId: FEEDBACK, pin: '1234', t, log: quietLog(), unlockWindowMs: 60000 });
  const result = ask(gate, mock);
  await settle(mock);
  assert.equal(prompts(mock).length, 1);
  gate.lock();
  assert.equal(await result, false);
  await settle(mock);
  assert.deepEqual(mock.ui.filter(u => u.kind === 'textinput clear').map(u => u.args), [{ FeedbackId: FEEDBACK }]);
  //the answer to the old prompt opens nothing
  await submit(mock, '1234');
  const next = ask(gate, mock);
  await settle(mock);
  assert.equal(prompts(mock).length, 2, 'no unlock window: the next request asks');
  await submit(mock, '1234');
  assert.equal(await next, true);
  assert.deepEqual(mock.unhandled, []);
});

test('lock() without a prompt sends no Clear', async () => {
  const { mock } = await boot();
  const gate = createPinGate({ feedbackId: FEEDBACK, pin: '1234', t, log: quietLog() });
  gate.lock();
  await settle(mock);
  assert.equal(mock.ui.filter(u => u.kind === 'textinput clear').length, 0);
});

test('a right entry that is being stored when lock() is called never sets the unlock window', async () => {
  const { mock } = await boot();
  let release;
  let slow = false;
  const gated = new Promise((resolve) => { release = resolve; });
  const storage = {
    read: () => Promise.reject(notFound()),
    write: () => (slow ? gated : Promise.resolve())
  };
  const gate = createPinGate({ feedbackId: FEEDBACK, pin: '1234', t, log: quietLog(), storage, unlockWindowMs: 60000 });
  const result = ask(gate, mock);
  await settle(mock);
  await submit(mock, '0000');
  assert.equal(prompts(mock).length, 2);
  slow = true;
  textInput(mock, FEEDBACK, '1234');
  await settle(mock);
  gate.lock();
  release();
  assert.equal(await result, false);
  await settle(mock);
  slow = false;
  const next = ask(gate, mock);
  await settle(mock);
  assert.equal(prompts(mock).length, 3, 'the entry from before the lock opened no window');
  await submit(mock, '1234');
  assert.equal(await next, true);
});

test('a wrong entry that is being stored when lock() is called does not show a new prompt', async () => {
  const { mock } = await boot();
  let release;
  const gated = new Promise((resolve) => { release = resolve; });
  const storage = { read: () => Promise.reject(notFound()), write: () => gated };
  const gate = createPinGate({ feedbackId: FEEDBACK, pin: '1234', t, log: quietLog(), storage });
  const result = ask(gate, mock);
  await settle(mock);
  textInput(mock, FEEDBACK, '0000');
  await settle(mock);
  gate.lock();
  release();
  assert.equal(await result, false);
  await settle(mock);
  assert.equal(prompts(mock).length, 1, 'no prompt after the lock');
});

test('a lock() while the state is being read ends the request without a prompt', async () => {
  const { mock } = await boot();
  let release;
  const gated = new Promise((resolve) => { release = resolve; });
  const storage = { read: () => gated, write: () => Promise.resolve() };
  const gate = createPinGate({ feedbackId: FEEDBACK, pin: '1234', t, log: quietLog(), storage });
  const result = gate.request();
  await settle(mock);
  gate.lock();
  release(undefined);
  assert.equal(await result, false);
  await settle(mock);
  assert.equal(prompts(mock).length, 0);
});

test('while a read failure is in effect the storage is not read again, however often the gate is asked', async () => {
  const { mock, clock } = await boot();
  let reads = 0;
  const storage = { read: () => { reads++; return Promise.reject(new Error('broken storage')); }, write: () => Promise.resolve() };
  const gate = createPinGate({ feedbackId: FEEDBACK, pin: '1234', t, log: quietLog(), storage });
  for (let i = 0; i < 4; i++) {
    assert.equal(await ask(gate, mock), false);
    await clock.advance(10000);
  }
  assert.equal(reads, 1, 'one read in the first 40 s');
  assert.equal(alerts(mock).length, 4, 'every request shows the lockout');
  await clock.advance(20000);
  assert.equal(await ask(gate, mock), false);
  assert.equal(reads, 2, 'the failure is over: the storage is read again');
});

test('a prompt that is gone is shown again when the gate is asked again, a double tap shows it once', async () => {
  const { mock, clock } = await boot();
  const gate = createPinGate({ feedbackId: FEEDBACK, pin: '1234', t, log: quietLog() });
  const first = ask(gate, mock);
  await settle(mock);
  await clock.advance(300);
  const double = ask(gate, mock);
  await settle(mock);
  assert.equal(prompts(mock).length, 1);
  await clock.advance(5000);
  const again = ask(gate, mock, { fresh: true });
  await settle(mock);
  assert.equal(prompts(mock).length, 2);
  //the prompt has its full time again
  await clock.advance(119000);
  await submit(mock, '1234');
  assert.deepEqual(await Promise.all([first, double, again]), [true, true, true]);
});

test('a lockout that was set while the clock was ahead lasts no longer than the longest one', async () => {
  const { mock, clock } = await boot();
  const gate = createPinGate({ feedbackId: FEEDBACK, pin: '1234', t, log: quietLog(), lockoutMs: 60000, maxLockoutMs: 900000 });
  await clock.set(clock.now + 30 * 86400000);
  ask(gate, mock);
  await settle(mock);
  for (let i = 0; i < 5; i++) await submit(mock, '9999');
  await clock.set(clock.now - 30 * 86400000);
  assert.equal(await ask(gate, mock), false, 'still locked');
  await clock.advance(901000);
  const later = ask(gate, mock);
  await settle(mock);
  await submit(mock, '1234');
  assert.equal(await later, true);
});
