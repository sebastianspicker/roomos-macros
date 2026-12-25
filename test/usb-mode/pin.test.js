import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  boot, cleanup, until, quiesce, settle, click, usbState, storedBoot, replaceIn, alertTitles, clock, enter, hasCommand,
  pressEnable, prompts, storageWith, storedUsbRoom55, wrongEntries,
  DISABLE, ALERT, PROMPT, LOCKED, PIN_LINE
} from './harness.js';

after(cleanup);

const T = { timeout: 30000 };
const FAILED = 'Wrong PIN, try again';
const INVALID_CONFIG = 'PIN not set up correctly';

// pin: the JavaScript source of the configured PIN
async function pinBoot(pin = "'1234'") {
  const mock = await boot({
    ...storedBoot(false),
    edit: replaceIn(PIN_LINE, `pinProtection: { enabled: true, pin: ${pin}, promptDuration: 30 },`)
  });
  await settle(mock);
  return mock;
}

const promptTitles = (mock) => prompts(mock).map((c) => c.args.Title);

test('a wrong PIN asks again, the right one enables USB mode and shows the unlocked prompt', T, async () => {
  const mock = await pinBoot();
  await pressEnable(mock);
  assert.deepEqual(promptTitles(mock), ['Enter PIN']);
  assert.equal(prompts(mock)[0].args.InputType, 'PIN');
  assert.equal(prompts(mock)[0].args.Duration, 30);
  await wrongEntries(mock, 1);
  assert.deepEqual(promptTitles(mock), ['Enter PIN', FAILED]);
  assert.equal(usbState(mock), false);

  enter(mock, '1234');
  await until(() => usbState(mock) === true, { message: 'USB mode on' });
  await quiesce(mock);
  assert.ok(mock.commandsOf(PROMPT).some((c) => c.args?.Title === 'Laptop mode unlocked'), 'unlocked prompt');
});

test('five wrong entries lock Enable with an alert, the lockout has no digits and no prompt', T, async () => {
  const mock = await pinBoot();
  await pressEnable(mock);
  await wrongEntries(mock, 4);
  assert.equal(prompts(mock).length, 5, 'the first prompt and four more after wrong entries');
  assert.equal(alertTitles(mock).length, 0);
  await wrongEntries(mock, 1);
  assert.deepEqual(alertTitles(mock), [LOCKED], 'lockout alert instead of a prompt');
  assert.equal(prompts(mock).length, 5, 'no prompt');
  assert.doesNotMatch(mock.commandsOf(ALERT)[0].args.Text, /\d/, 'no digits in the alert');

  await pressEnable(mock);
  assert.deepEqual(alertTitles(mock), [LOCKED, LOCKED], 'Enable shows the lockout alert');
  assert.equal(prompts(mock).length, 5, 'no prompt while locked');

  // Even the right PIN does not count during the lockout
  enter(mock, '1234');
  await quiesce(mock);
  assert.deepEqual(alertTitles(mock), [LOCKED, LOCKED, LOCKED]);
  assert.equal(usbState(mock), false);
});

test('the lockout ends after 60 s', T, async () => {
  const mock = await pinBoot();
  await pressEnable(mock);
  await wrongEntries(mock, 5);
  clock.advance(59000);
  await pressEnable(mock);
  assert.deepEqual(alertTitles(mock), [LOCKED, LOCKED], 'still locked after 59 s');
  clock.advance(2000);
  await pressEnable(mock);
  assert.equal(prompts(mock).length, 6, 'prompt again after 61 s');
  enter(mock, '1234');
  await until(() => usbState(mock) === true, { message: 'USB mode on after the lockout' });
});

test('every further lockout doubles up to 15 minutes', T, async () => {
  const mock = await pinBoot();
  await pressEnable(mock);
  for (const seconds of [60, 120, 240, 480, 900, 900]) {
    const alerts = alertTitles(mock).length;
    await wrongEntries(mock, 5);
    assert.equal(alertTitles(mock).length, alerts + 1, `locked for ${seconds} s`);

    clock.advance(seconds * 1000 - 1000);
    const promptCount = prompts(mock).length;
    await pressEnable(mock);
    assert.equal(prompts(mock).length, promptCount, `still locked 1 s before ${seconds} s`);
    clock.advance(2000);
    await pressEnable(mock);
    assert.equal(prompts(mock).length, promptCount + 1, `unlocked after ${seconds} s`);
  }
});

test('a right PIN resets the failures and the lockout duration', T, async () => {
  const mock = await pinBoot();
  await pressEnable(mock);
  await wrongEntries(mock, 3);
  enter(mock, '1234');
  await until(() => usbState(mock) === true, { message: 'USB mode on' });
  await quiesce(mock);
  click(mock, DISABLE);
  await until(() => usbState(mock) === false, { message: 'USB mode off' });
  await quiesce(mock);

  await pressEnable(mock);
  await wrongEntries(mock, 4);
  assert.ok(!alertTitles(mock).includes(LOCKED), 'four wrong entries after a success do not lock');
  await wrongEntries(mock, 1);
  assert.equal(alertTitles(mock).filter((title) => title === LOCKED).length, 1, 'the fifth does');

  // First lockout: 60 s. A second lockout would be 120 s, unless a success resets the count in between
  clock.advance(61000);
  await wrongEntries(mock, 5);
  clock.advance(121000);
  enter(mock, '1234');
  await until(() => usbState(mock) === true, { message: 'USB mode on again' });
  await quiesce(mock);
  click(mock, DISABLE);
  await until(() => usbState(mock) === false, { message: 'USB mode off' });
  await quiesce(mock);

  const alerts = alertTitles(mock).length;
  await wrongEntries(mock, 5);
  assert.equal(alertTitles(mock).length, alerts + 1);
  clock.advance(61000);
  const promptCount = prompts(mock).length;
  await pressEnable(mock);
  assert.equal(prompts(mock).length, promptCount + 1, 'back to 60 s after a success');
});

for (const [label, text] of [['letters', 'abcd'], ['too short', '123'], ['too long', '123456789'], ['empty', ''], ['spaces', '12 34'], ['arabic-indic digits', '١٢٣٤']]) {
  test(`a PIN in the wrong format (${label}) counts as a wrong entry`, T, async () => {
    const mock = await pinBoot();
    await pressEnable(mock);
    enter(mock, text);
    await quiesce(mock);
    assert.deepEqual(promptTitles(mock), ['Enter PIN', FAILED]);
    assert.equal(usbState(mock), false);
    await wrongEntries(mock, 4, text);
    assert.equal(alertTitles(mock).filter((title) => title === LOCKED).length, 1, 'locked after five');
  });
}

test('a response with another FeedbackId is ignored', T, async () => {
  const mock = await pinBoot();
  await pressEnable(mock);
  const mark = mock.commands.length;
  enter(mock, '1234', 'someone_elses_feedback');
  await quiesce(mock);
  assert.equal(mock.commands.length, mark);
  assert.equal(usbState(mock), false);
});

test('a PIN with leading zeros as a string works, the same PIN as a number is reported as invalid', T, async () => {
  const mock = await pinBoot("'0123'");
  await pressEnable(mock);
  enter(mock, '123');
  await quiesce(mock);
  assert.equal(usbState(mock), false, '123 is not 0123');
  enter(mock, '0123');
  await until(() => usbState(mock) === true, { message: 'USB mode on with 0123' });

  const numeric = await pinBoot('123');
  await pressEnable(numeric);
  assert.deepEqual(alertTitles(numeric), [INVALID_CONFIG], 'a numeric PIN lost its leading zeros');
  assert.equal(prompts(numeric).length, 0);
});

for (const pin of ["'abc'", "'123'", "'123456789'", "'12 34'", "''", '12']) {
  test(`an invalid configured PIN (${pin}) shows an alert instead of the prompt`, T, async () => {
    const mock = await pinBoot(pin);
    assert.ok(mock.logs.some((l) => l.level === 'error' && JSON.stringify(l.args).includes('failed the regex check')), 'reported in the log');
    await pressEnable(mock);
    assert.deepEqual(alertTitles(mock), [INVALID_CONFIG]);
    assert.equal(mock.commandsOf(ALERT)[0].args.Duration, 10);
    assert.equal(prompts(mock).length, 0, 'no prompt');
    assert.equal(usbState(mock), false);
  });
}

test('a configured PIN of 8 digits works and the PIN is never shown', T, async () => {
  const mock = await pinBoot("'12345678'");
  await pressEnable(mock);
  enter(mock, '12345678');
  await until(() => usbState(mock) === true, { message: 'USB mode on' });
  await quiesce(mock);
  const shown = JSON.stringify(mock.commands.filter((c) => c.key.startsWith('userinterface message')));
  assert.ok(!shown.includes('12345678'));
});

test('a numeric pin in the configuration still unlocks', T, async () => {
  const from = "pinProtection: { enabled: false, pin: '0000', promptDuration: 30 },";
  const mock = await boot({
    macros: { USB_Mode_Storage: storageWith({ usb: storedUsbRoom55(false) }) },
    edit: (src) => {
      assert.ok(src.includes(from));
      return src.replace(from, 'pinProtection: { enabled: true, pin: 1234, promptDuration: 30 },');
    }
  });
  await settle(mock);
  click(mock, 'prjUSB_widget_disabled');
  await until(() => hasCommand(mock, 'userinterface message textinput display'), { message: 'pin prompt' });
  mock.emit('UserInterface Message TextInput Response', { FeedbackId: 'prjUSB_feedback_pin', Text: '1234' });
  await until(() => usbState(mock) === true, { message: 'USB mode on' });
});

test('the example PIN of the configuration is warned about, another PIN is not', T, async () => {
  const warned = (mock) => mock.logs.some((l) => l.level === 'warn' && JSON.stringify(l.args).includes('still the example'));
  assert.equal(warned(await pinBoot("'0000'")), true);
  assert.equal(warned(await pinBoot("'4711'")), false);
});
