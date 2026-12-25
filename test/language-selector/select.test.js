import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  boot, restart, advance, cleanupAll, widget, promptResponse, tap, setLanguage, pageOpened, pageClosed, languageSets, panelCloses, prompts, alerts,
  saves, logsOf, logText, panelName, holdConfigSets, failingFirst, LIST, PAGE, PANEL, PREFIX, LANG
} from './helpers.js';
import { assertContract } from '../support/contract.js';

afterEach(cleanupAll);

test('widgets of other macros do nothing (no prefix matching)', async () => {
  const run = await boot();
  for (const id of ['prjLANG_list2', 'language', 'langGerman', 'prjLANG_', 'panel_1_lang']) {
    widget(run.mock, id, 'released', 'German');
    widget(run.mock, id, 'pressed', 'German');
  }
  await advance(run);
  assert.deepEqual(languageSets(run.mock), []);
  assert.deepEqual(panelCloses(run.mock), []);
  assert.equal(logsOf(run.mock, 'warn').length, 0);
  assertContract(run.mock, { prefix: PREFIX });
});

test('an unknown key on the own widget changes nothing (the upstream sample switched to English)', async () => {
  const run = await boot({ config: { [LANG]: 'German' } });
  widget(run.mock, LIST, 'released', 'Klingon');
  widget(run.mock, LIST, 'released', undefined);
  await advance(run);
  assert.deepEqual(languageSets(run.mock), []);
  assert.equal(run.mock.widgets.get(LIST), 'German');
  assert.ok(logsOf(run.mock, 'warn').some((entry) => logText(entry).includes('Klingon')));
});

test('a tap sets the UI language; pressed alone does nothing', async () => {
  const run = await boot();
  widget(run.mock, LIST, 'pressed', 'German');
  await advance(run);
  assert.deepEqual(languageSets(run.mock), []);
  await tap(run, 'German');
  assert.deepEqual(languageSets(run.mock), ['German']);
  assert.equal(run.mock.widgets.get(LIST), 'German');
  assertContract(run.mock, { prefix: PREFIX });
});

test('a failing set shows an alert and keeps the highlight', async () => {
  const run = await boot();
  run.mock.failConfigSet(LANG);
  await tap(run, 'German');
  assert.equal(alerts(run.mock).length, 1);
  assert.ok(alerts(run.mock)[0].args.Text.includes('Deutsch'));
  assert.equal(run.mock.widgets.get(LIST), 'English');
  assert.equal(panelCloses(run.mock).length, 0);
});

test('highlight follows a config change and is unset for a language that is not in the list', async () => {
  const run = await boot();
  assert.equal(run.mock.widgets.get(LIST), 'English');
  await setLanguage(run, 'German');
  assert.equal(run.mock.widgets.get(LIST), 'German');
  await setLanguage(run, 'French');
  assert.equal(run.mock.widgets.has(LIST), false);
  assert.equal(run.mock.commandsOf('userinterface extensions widget unsetvalue').length > 0, true);
  await setLanguage(run, 'English');
  assert.equal(run.mock.widgets.get(LIST), 'English');
  assertContract(run.mock, { prefix: PREFIX });
});

test('a current language that is not in the list starts without a highlight', async () => {
  const run = await boot({ config: { [LANG]: 'French' } });
  assert.equal(run.mock.widgets.has(LIST), false);
});

test('confirm: OK sets the language, Cancel and foreign answers do not', async () => {
  const run = await boot({ overrides: { confirm: true } });
  await tap(run, 'German');
  assert.deepEqual(languageSets(run.mock), []);
  assert.equal(prompts(run.mock).length, 1);
  const prompt = prompts(run.mock)[0].args;
  assert.equal(prompt.FeedbackId, 'prjLANG_confirm_German');
  assert.ok(prompt.Text.includes('Deutsch'));
  assert.equal(prompt['Option.1'], 'OK');
  assert.equal(prompt['Option.2'], 'Cancel');

  promptResponse(run.mock, 'someone_else', '1');
  await advance(run);
  assert.deepEqual(languageSets(run.mock), [], 'a prompt of another macro is ignored');

  promptResponse(run.mock, 'prjLANG_confirm_German', '2');
  await advance(run);
  assert.deepEqual(languageSets(run.mock), [], 'cancel');
  assert.equal(run.mock.widgets.get(LIST), 'English');

  promptResponse(run.mock, 'prjLANG_confirm_German', '1');
  await advance(run);
  assert.deepEqual(languageSets(run.mock), [], 'an answer without a question does nothing');

  await tap(run, 'German');
  promptResponse(run.mock, 'prjLANG_confirm_German', '1');
  await advance(run);
  assert.deepEqual(languageSets(run.mock), ['German']);
  assert.equal(run.mock.widgets.get(LIST), 'German');
  promptResponse(run.mock, 'prjLANG_confirm_German', '1');
  await advance(run);
  assert.deepEqual(languageSets(run.mock), ['German'], 'one answer, one change');
  assertContract(run.mock, { prefix: PREFIX });
});

const THREE = { languages: ['German', 'English', 'French'], confirm: true };

test('confirm: the answer to an older prompt is ignored, only the open question counts', async () => {
  const run = await boot({ overrides: THREE });
  await tap(run, 'German');
  await tap(run, 'French');
  assert.equal(prompts(run.mock).length, 2);
  assert.equal(prompts(run.mock)[1].args.FeedbackId, 'prjLANG_confirm_French');
  promptResponse(run.mock, 'prjLANG_confirm_German', '1');
  promptResponse(run.mock, 'prjLANG_confirm', '1');
  await advance(run);
  assert.deepEqual(languageSets(run.mock), []);
  promptResponse(run.mock, 'prjLANG_confirm_French', '1');
  await advance(run);
  assert.deepEqual(languageSets(run.mock), ['French']);
  assertContract(run.mock, { prefix: PREFIX });
});

test('confirm: the prompt expires after 30 s (plus 5 s) and a late answer changes nothing', async () => {
  const run = await boot({ overrides: THREE });
  await tap(run, 'German');
  await advance(run, 34000);
  promptResponse(run.mock, 'prjLANG_confirm_German', '1');
  await advance(run);
  assert.deepEqual(languageSets(run.mock), ['German'], 'within the time');
  await tap(run, 'French');
  await advance(run, 36000);
  promptResponse(run.mock, 'prjLANG_confirm_French', '1');
  await advance(run);
  assert.deepEqual(languageSets(run.mock), ['German'], 'after the time');
  assert.equal(prompts(run.mock)[1].args.Duration, 30);
});

test('confirm: a revert while the prompt is open means a later OK does nothing', async () => {
  const run = await boot({ overrides: THREE });
  await tap(run, 'German');
  run.mock.setStatus('Standby State', 'Standby');
  await advance(run);
  promptResponse(run.mock, 'prjLANG_confirm_German', '1');
  await advance(run);
  assert.deepEqual(languageSets(run.mock), []);
});

test('confirm: a question that was not shown is not open, and the answer to the old one is ignored', async () => {
  const run = await boot({ overrides: THREE });
  await tap(run, 'German');
  run.mock.failCommand('userinterface message prompt display', undefined, { times: 1 });
  await tap(run, 'French');
  assert.deepEqual(languageSets(run.mock), []);
  promptResponse(run.mock, 'prjLANG_confirm_German', '1');
  promptResponse(run.mock, 'prjLANG_confirm_French', '1');
  await advance(run);
  assert.deepEqual(languageSets(run.mock), [], 'the question for French was never shown, the one for German is old');
  assertContract(run.mock, { prefix: PREFIX, allowLogs: ['Showing the confirmation'] });
});

test('rapid taps: only the last one applies', async () => {
  const run = await boot({ overrides: { languages: ['German', 'English', 'French'] } });
  widget(run.mock, LIST, 'released', 'German');
  widget(run.mock, LIST, 'released', 'French');
  widget(run.mock, LIST, 'released', 'German');
  await advance(run);
  assert.deepEqual(languageSets(run.mock), ['German']);
  assert.equal(run.mock.widgets.get(LIST), 'German');
});

test('a tap that is held back does not overwrite a later revert: they run one after the other', async () => {
  const run = await boot({
    config: { [LANG]: 'German' },
    overrides: { languages: ['German', 'English', 'French'], defaultLanguage: 'English' }
  });
  const hold = holdConfigSets(run.mock, 1);
  widget(run.mock, LIST, 'released', 'French');
  await advance(run);
  run.mock.setStatus('Standby State', 'Standby');
  await advance(run, 5000);
  assert.deepEqual(languageSets(run.mock), [], 'the set of the tap is still on its way');
  hold.release();
  await advance(run, 5000);
  assert.deepEqual(languageSets(run.mock), ['French', 'English']);
  assert.equal(run.mock.getConfig(LANG), 'English');
  assert.equal(run.mock.widgets.get(LIST), 'English');
  assertContract(run.mock, { prefix: PREFIX });
});

test('a set that never answers shows an alert after the timeout and the highlight stays', async () => {
  const run = await boot();
  holdConfigSets(run.mock);
  widget(run.mock, LIST, 'released', 'German');
  await advance(run, 14000);
  assert.equal(alerts(run.mock).length, 0);
  await advance(run, 2000);
  assert.equal(alerts(run.mock).length, 1);
  assert.equal(run.mock.widgets.get(LIST), 'English');
  assertContract(run.mock, { prefix: PREFIX, allowLogs: ['UserInterface Language'] });
});

test("'clicked' and 'changed' events of the list change nothing", async () => {
  const run = await boot();
  for (const type of ['clicked', 'changed', 'pressed']) {
    widget(run.mock, LIST, type, 'German');
  }
  await advance(run);
  assert.deepEqual(languageSets(run.mock), []);
  assert.deepEqual(prompts(run.mock), []);
});

test('without confirm no prompt is shown', async () => {
  const run = await boot();
  await tap(run, 'German');
  assert.equal(prompts(run.mock).length, 0);
});

test('Panel Close is sent only while the own page is open', async () => {
  const run = await boot();
  await tap(run, 'German');
  assert.equal(panelCloses(run.mock).length, 0, 'the own page is not open');

  pageOpened(run.mock, 'panel_1_page');
  await advance(run);
  await tap(run, 'English');
  assert.equal(panelCloses(run.mock).length, 0, 'the open page belongs to another macro');

  pageOpened(run.mock, PAGE);
  await advance(run);
  await tap(run, 'German');
  assert.equal(panelCloses(run.mock).length, 1);
  assert.deepEqual(panelCloses(run.mock)[0].args ?? {}, {});

  await tap(run, 'English');
  assert.equal(panelCloses(run.mock).length, 1, 'closed once, not again');

  pageOpened(run.mock, PAGE);
  pageClosed(run.mock, PAGE);
  await advance(run);
  await tap(run, 'German');
  assert.equal(panelCloses(run.mock).length, 1, 'the own page was closed by the user');

  pageOpened(run.mock, PAGE);
  pageClosed(run.mock, 'panel_1_page');
  await advance(run);
  await tap(run, 'English');
  assert.equal(panelCloses(run.mock).length, 2, 'the closing of a foreign page does not matter');
});

test('closeAfterSelect: false never closes a panel', async () => {
  const run = await boot({ overrides: { closeAfterSelect: false } });
  pageOpened(run.mock, PAGE);
  await advance(run);
  await tap(run, 'German');
  assert.equal(panelCloses(run.mock).length, 0);
});

test('a German UI gives German panel texts; a language change installs the panel again and re-syncs the widget', async () => {
  const run = await boot({ config: { [LANG]: 'German' } });
  assert.equal(panelName(run.mock), 'Sprache / Language');
  assert.equal(run.mock.widgets.get(LIST), 'German');
  assert.equal(saves(run.mock).length, 1);

  await setLanguage(run, 'English');
  assert.equal(panelName(run.mock), 'Language / Sprache');
  assert.equal(saves(run.mock).length, 2);
  assert.equal(run.mock.widgets.get(LIST), 'English');
  // the value was sent after the second save, the save drops the widget values on a device
  const commands = run.mock.commands.map((c) => c.key);
  const lastSave = commands.lastIndexOf('userinterface extensions panel save');
  const lastSet = commands.lastIndexOf('userinterface extensions widget setvalue');
  assert.ok(lastSet > lastSave);

  // English -> French keeps the English texts: the panel is not saved again
  await setLanguage(run, 'French');
  assert.equal(saves(run.mock).length, 2);
  assertContract(run.mock, { prefix: PREFIX });
});


test('closeAfterSelect: false with a German to English switch: the panel is not saved while its page is open', async () => {
  const run = await boot({ config: { [LANG]: 'German' }, overrides: { closeAfterSelect: false } });
  assert.equal(saves(run.mock).length, 1);
  pageOpened(run.mock, PAGE);
  await advance(run);
  await tap(run, 'English');
  assert.deepEqual(languageSets(run.mock), ['English']);
  assert.equal(saves(run.mock).length, 1, 'no Panel Save while the page is open');
  assert.equal(panelName(run.mock), 'Sprache / Language');
  assert.equal(panelCloses(run.mock).length, 0);
  assert.equal(run.mock.widgets.get(LIST), 'English');
  await advance(run, 60000);
  assert.equal(saves(run.mock).length, 1);

  pageClosed(run.mock, PAGE);
  await advance(run);
  assert.equal(saves(run.mock).length, 2, 'one save after the page was closed');
  assert.equal(panelName(run.mock), 'Language / Sprache');
  assert.equal(run.mock.widgets.get(LIST), 'English');
  const commands = run.mock.commands.map((c) => c.key);
  assert.ok(commands.lastIndexOf('userinterface extensions widget setvalue') > commands.lastIndexOf('userinterface extensions panel save'));
  await advance(run, 60000);
  assert.equal(saves(run.mock).length, 2);
  assertContract(run.mock, { prefix: PREFIX });
});

test('a language change with the own page open: several changes give one save, and another page that opens triggers it as well', async () => {
  const run = await boot({ config: { [LANG]: 'German' } });
  pageOpened(run.mock, PAGE);
  await setLanguage(run, 'English');
  await setLanguage(run, 'German');
  await setLanguage(run, 'English');
  assert.equal(saves(run.mock).length, 1);
  pageOpened(run.mock, 'panel_1_page');
  await advance(run);
  assert.equal(saves(run.mock).length, 2);
  assert.equal(panelName(run.mock), 'Language / Sprache');
});

test('closeAfterSelect: true with a language switch closes the panel and saves it afterwards', async () => {
  const run = await boot({ config: { [LANG]: 'German' } });
  pageOpened(run.mock, PAGE);
  await advance(run);
  await tap(run, 'English');
  assert.equal(panelCloses(run.mock).length, 1);
  assert.equal(saves(run.mock).length, 2);
  const commands = run.mock.commands.map((c) => c.key);
  assert.ok(commands.lastIndexOf('userinterface extensions panel save') > commands.lastIndexOf('userinterface extensions panel close'));
});

test('a failed install is tried again after 60 s; no widget value is sent for a panel that is not installed', async () => {
  const run = await boot({ extraCommands: failingFirst('userinterface extensions panel save'), overrides: { languages: ['English', 'French'] } });
  assert.equal(saves(run.mock).length, 1);
  assert.equal(run.mock.panelXml.has(PANEL), false);
  assert.ok(logsOf(run.mock, 'warn').some((entry) => logText(entry).includes('could not be installed')));
  await setLanguage(run, 'French');
  await advance(run, 30000);
  assert.equal(run.mock.commandsOf('userinterface extensions widget setvalue').length, 0);
  assert.equal(run.mock.commandsOf('userinterface extensions widget unsetvalue').length, 0);
  await advance(run, 31000);
  assert.equal(saves(run.mock).length, 2);
  assert.equal(run.mock.widgets.get(LIST), 'French');
  await advance(run, 5 * 60000);
  assert.equal(saves(run.mock).length, 2, 'no further tries');
  assertContract(run.mock, { prefix: PREFIX, allowLogs: ['Saving the panel', 'could not be installed'] });
});

test('a panel that is on the device with the same XML counts as installed, also when the panel list cannot be read', async () => {
  const first = await boot();
  const extraCommands = { 'userinterface extensions list': () => { throw new Error('list is down'); } };
  const again = await restart(first, { extraCommands });
  assert.equal(saves(again.mock).length, 0);
  assert.equal(again.mock.widgets.get(LIST), 'English');
  assert.ok(logsOf(again.mock, 'warn').some((entry) => logText(entry).includes('panel list cannot be read')));
  await advance(again, 5 * 60000);
  assert.equal(saves(again.mock).length, 0);
  assertContract(again.mock, { prefix: PREFIX, allowLogs: ['panel list cannot be read', 'Reading the UI extensions'] });
});

test('storage that cannot be created: a panel that differs from the device copy is saved again', async () => {
  const first = await boot();
  const again = await restart(first, { extraCommands: failingFirst('macros macro save', Infinity), overrides: { icon: 'Info' } });
  assert.equal(saves(again.mock).length, 1);
});

test('the panel list cannot be read at the first start: the panel is saved', async () => {
  const run = await boot({ extraCommands: { 'userinterface extensions list': () => { throw new Error('list is down'); } } });
  assert.equal(saves(run.mock).length, 1);
  assert.equal(run.mock.widgets.get(LIST), 'English');
  assertContract(run.mock, { prefix: PREFIX, allowLogs: ['panel list cannot be read'] });
});

test('a highlight that was skipped while the button is pressed is set again later', async () => {
  const run = await boot();
  const setvalues = () => run.mock.commandsOf('userinterface extensions widget setvalue').length;
  widget(run.mock, LIST, 'pressed', 'English');
  await advance(run);
  const before = setvalues();
  await setLanguage(run, 'German');
  assert.equal(setvalues(), before, 'skipped while the button is down');
  await advance(run, 6000);
  assert.equal(setvalues(), before, 'still down');
  await advance(run, 8000);
  assert.equal(setvalues(), before + 1);
  assert.equal(run.mock.widgets.get(LIST), 'German');
  const after = setvalues();
  await advance(run, 60000);
  assert.equal(setvalues(), after, 'no more tries once the value is set');
});
