import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  boot, cleanup, until, quiesce, settle, click, usbState, storedBoot, replaceIn, alertTitles, macroFile, hasCommand,
  ENABLE, DISABLE, PANEL_SAVE, PROMPT, ALERT
} from './harness.js';

after(cleanup);

const T = { timeout: 30000 };

test('language "de" forced: German texts although the device is set to English, language changes are ignored', T, async () => {
  const mock = await boot({ ...storedBoot(false), edit: replaceIn("language: 'auto',", "language: 'de',") });
  await settle(mock);
  assert.equal(mock.panels.get(ENABLE).Name, 'Meeting am Laptop');
  assert.equal(mock.panels.get(DISABLE).Name, 'Laptop-Modus beenden');

  click(mock, ENABLE);
  await until(() => usbState(mock) === true, { message: 'USB mode on' });
  await quiesce(mock);
  assert.ok(mock.commandsOf(PROMPT).some((c) => c.args?.Title === 'Ihr Laptop ist verbunden'), 'welcome prompt in German');

  const mark = mock.commands.length;
  mock.setConfig('UserInterface Language', 'French');
  mock.emit('UserInterface Language');
  await quiesce(mock);
  assert.equal(mock.commands.length, mark, 'a language change does nothing');
  assert.equal(mock.commandsOf(PANEL_SAVE).length, 2);
});

test('language "de" forced: the Video Monitors Auto alert is German', T, async () => {
  const mock = await boot({
    ...storedBoot(false),
    config: { 'Video Monitors': 'Auto' },
    edit: replaceIn("language: 'auto',", "language: 'de',")
  });
  await until(() => alertTitles(mock).length === 1, { message: 'alert' });
  assert.deepEqual(alertTitles(mock), ['Laptop-Modus ist abgeschaltet']);
});

test('an unknown configured language falls back to English', T, async () => {
  const mock = await boot({ ...storedBoot(false), config: { 'UserInterface Language': 'German' }, edit: replaceIn("language: 'auto',", "language: 'fr',") });
  await settle(mock);
  assert.equal(mock.panels.get(ENABLE).Name, 'Meeting on my laptop');
});

test('language "auto" follows a German device', T, async () => {
  const mock = await boot({ ...storedBoot(false), config: { 'UserInterface Language': 'German' } });
  await settle(mock);
  assert.equal(mock.panels.get(ENABLE).Name, 'Meeting am Laptop');
});

test('localisation', T, async () => {
  const german = await boot({ config: { 'UserInterface Language': 'German', 'Video Monitors': 'Auto' } });
  await until(() => hasCommand(german, ALERT), { message: 'alert' });
  assert.equal(german.commandsOf(ALERT)[0].args.Title, 'Laptop-Modus ist abgeschaltet');

  const english = await boot({ config: { 'UserInterface Language': 'English', 'Video Monitors': 'Auto' } });
  await until(() => hasCommand(english, ALERT), { message: 'alert' });
  assert.equal(english.commandsOf(ALERT)[0].args.Title, 'Laptop mode is switched off');

  const normal = await boot({ config: { 'UserInterface Language': 'German' } });
  await until(
    () => normal.commandsOf('userinterface extensions panel save').some((c) => c.body?.includes('Meeting am Laptop')),
    { message: 'German panel save body' }
  );
});

// The user editable texts object, evaluated from the macro source
function macroTexts() {
  const src = fs.readFileSync(macroFile(), 'utf8');
  const match = src.match(/const texts = (\{[\s\S]*?\n\});/);
  assert.ok(match, 'texts object found in macro source');
  // eslint-disable-next-line no-new-func -- evaluates the texts object literal cut from the macro source, a repository file, not external input
  return new Function(`return ${match[1]};`)();
}

test('texts: every language has the same keys and fits the 255 character xAPI limit', () => {
  const texts = macroTexts();
  const keys = Object.keys(texts.en).sort();
  for (const [language, entries] of Object.entries(texts)) {
    assert.deepEqual(Object.keys(entries).sort(), keys, `keys of "${language}"`);
    for (const [key, value] of Object.entries(entries)) {
      assert.ok(value.length <= 255, `${language}.${key} is ${value.length} characters`);
    }
  }
});
