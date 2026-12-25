import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  boot, restart, cleanupAll, advance, answerHide, press, pressWithPin, enterPin, cancelPin, setValues, pinPrompts, alerts, configSets, allLogs, xmlOf, MINUTE, W, PIN
} from './helpers.js';

afterEach(cleanupAll);

// What a change would leave behind (the PIN prompt is not a change)
const effects = (mock) => JSON.stringify({
  config: mock.configLog.length,
  records: mock.records.length,
  alerts: alerts(mock).length,
  ui: mock.ui.filter((u) => !(u.kind === 'textinput display' && u.args?.FeedbackId === 'prjSP_pin')).length
});

// [widget, event type, value, what the widget shows on the device afterwards if the change was refused (toggles and sliders)]
const ACTIONS = [
  [W.ultrasound, 'changed', 'off', 'on'],
  [W.hideAll, 'changed', 'on', 'off'],
  [W.halfwake, 'changed', 'on', 'off'],
  [W.shareAudio, 'changed', 'off', 'off'],
  [W.keepWebData, 'changed', 'off', 'off'],
  [W.debugging, 'changed', 'on', 'off'],
  [W.usbc, 'changed', '255', '128'],
  [W.stStart, 'clicked', ''],
  [W.stStop, 'clicked', ''],
  [W.fgPreset, 'released', 'bottomLeft', undefined],
  [W.fgScale, 'changed', '255', '100'],
  [W.fgX, 'changed', '255', '128'],
  [W.fgY, 'changed', '255', '128'],
  [W.fgOpacity, 'changed', '10', '255'],
  [W.webOpen, 'clicked', ''],
  [W.webRecent, 'clicked', ''],
  [W.webClear, 'clicked', '']
];

for (const [id, type, value, shown] of ACTIONS) {
  test(`${id}: nothing is applied without the PIN, a cancelled PIN shows the device value again`, async () => {
    const run = await boot({ profile: 'deskPro' });
    const before = effects(run.mock);
    const sets = setValues(run.mock, id).length;
    await press(run, id, type, value);
    //The finger leaves the slider while the prompt is open
    if (/^\d+$/.test(value)) await press(run, id, 'released', value);
    assert.equal(pinPrompts(run.mock).length, 1, 'the PIN is asked first');
    assert.equal(effects(run.mock), before, 'nothing happens while the prompt is open');
    await cancelPin(run);
    await advance(run, 2500);
    assert.equal(effects(run.mock), before, 'a cancelled PIN applies nothing');
    if (shown !== undefined) {
      const after = setValues(run.mock, id);
      assert.ok(after.length > sets, 'the widget is written to again');
      assert.equal(after.at(-1).args.Value, shown);
    }
  });

  test(`${id}: a wrong PIN applies nothing, the right PIN applies the change`, async () => {
    const run = await boot({ profile: 'deskPro' });
    const before = effects(run.mock);
    await press(run, id, type, value);
    await enterPin(run, '0000');
    assert.equal(effects(run.mock), before);
    await enterPin(run, PIN);
    await advance(run, 500);
    assert.notEqual(effects(run.mock), before, 'the change is applied after the right PIN');
  });
}

test('the unlock window: no second prompt within unlockMinutes, a prompt after it', async () => {
  const run = await boot({ overrides: { unlockMinutes: 3 } });
  await pressWithPin(run, W.halfwake, 'changed', 'on');
  assert.equal(pinPrompts(run.mock).length, 1);
  assert.equal(configSets(run.mock, 'Standby Halfwake Mode').length, 1);
  await advance(run, 2 * MINUTE);
  await press(run, W.halfwake, 'changed', 'off');
  assert.equal(pinPrompts(run.mock).length, 1, 'still unlocked');
  assert.deepEqual(configSets(run.mock, 'Standby Halfwake Mode').map((c) => c.value), ['Manual', 'Auto']);
  await advance(run, 2 * MINUTE);
  await press(run, W.halfwake, 'changed', 'on');
  assert.equal(pinPrompts(run.mock).length, 2, 'the window of 3 minutes is over');
  assert.equal(configSets(run.mock, 'Standby Halfwake Mode').length, 2);
});

const OPENED = 'UserInterface Extensions Event PageOpened';
const CLOSED = 'UserInterface Extensions Event PageClosed';

test('closing the page of the panel locks it, one second later', async () => {
  const run = await boot();
  await pressWithPin(run, W.halfwake, 'changed', 'on');
  run.mock.emit(OPENED, { PageId: 'prjSP_page_general' });
  run.mock.emit(CLOSED, { PageId: 'prjSP_page_other' });
  await press(run, W.halfwake, 'changed', 'off');
  assert.equal(pinPrompts(run.mock).length, 1, 'a page of another macro does not lock');
  run.mock.emit(CLOSED, { PageId: 'prjSP_page_general' });
  await advance(run, 900);
  await press(run, W.halfwake, 'changed', 'on');
  assert.equal(pinPrompts(run.mock).length, 1, 'not locked yet: the user may be switching pages');
  await advance(run, 200);
  await press(run, W.halfwake, 'changed', 'off');
  assert.equal(pinPrompts(run.mock).length, 2);
  assert.equal(configSets(run.mock, 'Standby Halfwake Mode').length, 3, 'the fourth change waits for the PIN');
});

for (const [order, events] of [
  ['closed, then opened', [[CLOSED, 'prjSP_page_general'], [OPENED, 'prjSP_page_audio']]],
  ['opened, then closed', [[OPENED, 'prjSP_page_audio'], [CLOSED, 'prjSP_page_general']]]
]) {
  test(`switching between the pages of the panel (${order}) does not lock`, async () => {
    const run = await boot({ profile: 'deskPro' });
    run.mock.emit(OPENED, { PageId: 'prjSP_page_general' });
    await pressWithPin(run, W.halfwake, 'changed', 'on');
    for (const [event, PageId] of events) {
      run.mock.emit(event, { PageId });
      await advance(run, 300);
    }
    await advance(run, 5000);
    await press(run, W.halfwake, 'changed', 'off');
    assert.equal(pinPrompts(run.mock).length, 1, 'no new PIN');
    assert.equal(configSets(run.mock, 'Standby Halfwake Mode').length, 2);
    //leaving the panel for good locks it
    run.mock.emit(CLOSED, { PageId: 'prjSP_page_audio' });
    await advance(run, 1100);
    await press(run, W.halfwake, 'changed', 'on');
    assert.equal(pinPrompts(run.mock).length, 2);
  });
}

test('switching through several pages in a row never locks, closing the last one does', async () => {
  const run = await boot();
  await pressWithPin(run, W.halfwake, 'changed', 'on');
  run.mock.emit(OPENED, { PageId: 'prjSP_page_general' });
  for (const [from, to] of [['general', 'audio'], ['audio', 'web'], ['web', 'general']]) {
    run.mock.emit(CLOSED, { PageId: `prjSP_page_${from}` });
    await advance(run, 700);
    run.mock.emit(OPENED, { PageId: `prjSP_page_${to}` });
    await advance(run, 700);
  }
  await press(run, W.halfwake, 'changed', 'off');
  assert.equal(pinPrompts(run.mock).length, 1);
  run.mock.emit(CLOSED, { PageId: 'prjSP_page_general' });
  await advance(run, 1100);
  await press(run, W.halfwake, 'changed', 'on');
  assert.equal(pinPrompts(run.mock).length, 2);
});

test('a page of another macro that opens while ours was open counts as leaving the panel', async () => {
  const run = await boot();
  run.mock.emit(OPENED, { PageId: 'prjSP_page_general' });
  await pressWithPin(run, W.halfwake, 'changed', 'on');
  run.mock.emit(OPENED, { PageId: 'other_page' });
  await advance(run, 1100);
  await press(run, W.halfwake, 'changed', 'off');
  assert.equal(pinPrompts(run.mock).length, 2);
});

test('the panel is not saved while a page of it is open or was closed a moment ago, and after the lock', async () => {
  const run = await boot({ config: { 'UserInterface Language': 'English' } });
  const saves = () => run.mock.commandsOf('userinterface extensions panel save').length;
  const before = saves();
  run.mock.emit(OPENED, { PageId: 'prjSP_page_web' });
  run.mock.setConfig('UserInterface Language', 'German');
  await advance(run, 3000);
  assert.equal(saves(), before, 'a page is open');
  run.mock.emit(CLOSED, { PageId: 'prjSP_page_web' });
  await advance(run, 500);
  assert.equal(saves(), before, 'the user may be switching pages');
  run.mock.emit(OPENED, { PageId: 'prjSP_page_audio' });
  await advance(run, 3000);
  assert.equal(saves(), before, 'the next page is open');
  run.mock.emit(CLOSED, { PageId: 'prjSP_page_audio' });
  await advance(run, 1100);
  assert.equal(saves(), before + 1, 'saved once the panel is closed');
  assert.match(xmlOf(run.mock), /Technik-Einstellungen/);
});

for (const state of ['Standby', 'Halfwake', 'EnteringStandby']) {
  test(`standby (${state}) locks the panel`, async () => {
    const run = await boot();
    await pressWithPin(run, W.halfwake, 'changed', 'on');
    run.mock.setStatus('Standby State', state);
    await advance(run, 100);
    await press(run, W.halfwake, 'changed', 'off');
    assert.equal(pinPrompts(run.mock).length, 2);
    assert.equal(configSets(run.mock, 'Standby Halfwake Mode').length, 1);
  });
}

test('closing the panel also forgets an open web address question', async () => {
  const run = await boot();
  await pressWithPin(run, W.webOpen, 'clicked', '');
  run.mock.emit(CLOSED, { PageId: 'prjSP_page_web' });
  await advance(run, 1100);
  const before = run.mock.commandsOf('userinterface webview display').length;
  run.mock.emit('UserInterface Message TextInput Response', { FeedbackId: 'prjSP_url', Text: 'example.com' });
  await advance(run, 200);
  assert.equal(run.mock.commandsOf('userinterface webview display').length, before);
  assert.match(alerts(run.mock).at(-1).args.Text, /The input expired/, 'the late answer gets an alert');
});

test('locking while the PIN prompt is open cancels the prompt and a late PIN opens nothing', async () => {
  const run = await boot();
  run.mock.emit(OPENED, { PageId: 'prjSP_page_general' });
  await press(run, W.halfwake, 'changed', 'on');
  assert.equal(pinPrompts(run.mock).length, 1);
  run.mock.emit(CLOSED, { PageId: 'prjSP_page_general' });
  await advance(run, 1100);
  assert.equal(run.mock.ui.filter((u) => u.kind === 'textinput clear').length, 1, 'the prompt is taken down');
  await enterPin(run);
  assert.equal(configSets(run.mock, 'Standby Halfwake Mode').length, 0);
  await press(run, W.halfwake, 'changed', 'on');
  assert.equal(pinPrompts(run.mock).length, 2, 'the late PIN did not unlock');
});

//*****[A fresh PIN for the risky actions]*****/
const HIDE = 'UserInterface Features HideAll';
const DEBUG = 'WebEngine RemoteDebugging';

for (const [label, id, type, value] of [
  ['remote debugging on', W.debugging, 'changed', 'on'],
  ['hide all on', W.hideAll, 'changed', 'on'],
  ['clear web data', W.webClear, 'clicked', '']
]) {
  test(`${label} asks for the PIN even inside the unlock window; a wrong or cancelled PIN applies nothing`, async () => {
    const run = await boot();
    await pressWithPin(run, W.halfwake, 'changed', 'on');
    assert.equal(pinPrompts(run.mock).length, 1);
    //a normal toggle is free inside the window
    await press(run, W.shareAudio, 'changed', 'off');
    assert.equal(pinPrompts(run.mock).length, 1);
    await press(run, id, type, value);
    assert.equal(pinPrompts(run.mock).length, 2, 'asked again');
    await enterPin(run, '0000');
    await cancelPin(run);
    await advance(run, 2500);
    assert.equal(run.mock.configLog.filter((c) => c.path === HIDE || c.path === DEBUG).length, 0);
    assert.equal(run.mock.recordsOf('webengine deletestorage').length, 0);
  });

  test(`${label}: the right fresh PIN applies it and opens the window again`, async () => {
    const run = await boot();
    await pressWithPin(run, W.halfwake, 'changed', 'on');
    await pressWithPin(run, id, type, value);
    if (id === W.hideAll) await answerHide(run);
    assert.equal(pinPrompts(run.mock).length, 2);
    assert.ok(configSets(run.mock, HIDE).length + configSets(run.mock, DEBUG).length + run.mock.recordsOf('webengine deletestorage').length === 1);
    //the plain toggle is free after the fresh entry
    await press(run, W.shareAudio, 'changed', 'off');
    assert.equal(pinPrompts(run.mock).length, 2);
  });
}

test('hide all off needs only the normal PIN, remote debugging off needs none', async () => {
  const run = await boot({ config: { [HIDE]: 'True', [DEBUG]: 'On' } });
  await pressWithPin(run, W.halfwake, 'changed', 'on');
  await press(run, W.hideAll, 'changed', 'off');
  assert.equal(pinPrompts(run.mock).length, 1, 'inside the window hide all off is free');
  assert.deepEqual(configSets(run.mock, HIDE).map((c) => c.value), ['False']);
  //locked: debugging off still needs no PIN
  run.mock.setStatus('Standby State', 'Standby');
  await advance(run, 100);
  await press(run, W.debugging, 'changed', 'off');
  assert.equal(pinPrompts(run.mock).length, 1);
  assert.deepEqual(configSets(run.mock, DEBUG).map((c) => c.value), ['Off']);
  //locked: hide all off needs the PIN
  run.mock.setConfig(HIDE, 'True');
  await advance(run, 100);
  await press(run, W.hideAll, 'changed', 'off');
  assert.equal(pinPrompts(run.mock).length, 2);
});

const hidePrompts = (mock) => mock.ui.filter((u) => u.kind === 'prompt display' && u.args.FeedbackId === 'prjSP_hide').map((u) => u.args);

test('hide all on asks first and the question explains how to undo it', async () => {
  const run = await boot();
  await pressWithPin(run, W.hideAll, 'changed', 'on');
  assert.deepEqual(configSets(run.mock, HIDE), [], 'nothing is hidden yet');
  assert.equal(hidePrompts(run.mock).length, 1);
  const [prompt] = hidePrompts(run.mock);
  assert.match(prompt.Text, /UserInterface > Features > HideAll/);
  assert.match(prompt.Text, /xConfiguration UserInterface Features HideAll: False/);
  assert.equal(prompt['Option.1'], 'Cancel');
  assert.equal(prompt['Option.2'], 'Hide all');
  await answerHide(run);
  assert.deepEqual(configSets(run.mock, HIDE).map((c) => c.value), ['True']);
  assert.match(allLogs(run.mock), /Hide all UI was switched on/);
  await answerHide(run);
  assert.equal(configSets(run.mock, HIDE).length, 1, 'an answer counts once');
});

for (const [label, end] of [
  ['cancelled', (run) => answerHide(run, '1')],
  ['dismissed', async (run) => { run.mock.emit('UserInterface Message Prompt Cleared', { FeedbackId: 'prjSP_hide' }); await advance(run, 600); }],
  ['not answered', (run) => advance(run, 60100)],
  ['still open at standby', async (run) => { run.mock.setStatus('Standby State', 'Standby'); await advance(run, 100); }]
]) {
  test(`hide all: a question that is ${label} hides nothing and sets the toggle back, a late answer counts no more`, async () => {
    const run = await boot();
    await pressWithPin(run, W.hideAll, 'changed', 'on');
    await end(run);
    assert.equal(setValues(run.mock, W.hideAll).at(-1).args.Value, 'off');
    await answerHide(run, '2');
    assert.deepEqual(configSets(run.mock, HIDE), []);
  });
}

test('five wrong PINs lock the gate, also after a restart', async () => {
  const first = await boot();
  await press(first, W.halfwake, 'changed', 'on');
  for (let i = 0; i < 5; i++) await enterPin(first, '1111');
  assert.equal(configSets(first.mock, 'Standby Halfwake Mode').length, 0);
  assert.ok(alerts(first.mock).some((a) => /Too many wrong PIN/.test(a.args.Title)));
  const second = await restart(first);
  const alertsBefore = alerts(second.mock).length;
  await press(second, W.halfwake, 'changed', 'on');
  assert.equal(pinPrompts(second.mock).length, 0, 'no prompt while locked');
  assert.equal(alerts(second.mock).length, alertsBefore + 1, 'the lockout alert is shown');
  await enterPin(second, PIN);
  assert.equal(configSets(second.mock, 'Standby Halfwake Mode').length, 0);
  //after the lockout (1 minute) the PIN works again
  await advance(second, 61000);
  await pressWithPin(second, W.halfwake, 'changed', 'on');
  assert.equal(configSets(second.mock, 'Standby Halfwake Mode').length, 1);
});

test('reading never needs the PIN: the widgets show the device without a prompt', async () => {
  const run = await boot({ profile: 'deskPro' });
  assert.equal(pinPrompts(run.mock).length, 0);
  assert.equal(run.mock.widgets.get(W.ultrasound), 'on');
  assert.equal(run.mock.widgets.get(W.hideAll), 'off');
  assert.equal(run.mock.widgets.get(W.usbc), '128');
  assert.equal(run.mock.widgets.get(W.usbcText), '-12 dB');
  assert.ok(!allLogs(run.mock).includes(PIN));
});
