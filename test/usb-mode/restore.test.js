import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  boot, cleanup, until, quiesce, settle, click, hasCommand, usbState, usbStore, storageWith, room55StoredDefaults, timers,
  assertNoUnexpectedLogs, storedBoot, usbConfig, bootEnabled, alertTitles, panelUpdates, configSets, savedDefaults, selfviewSets,
  ENABLE, DISABLE, PRESENTING, MACRO_NAME, ALERT, INCOMPLETE, LINE_MODE, LINE_TYPE, replaceIn
} from './harness.js';

after(cleanup);

const T = { timeout: 30000 };
const HDMI_2 = 'Audio Output HDMI 2 Mode';
const OFFSET_2 = 'Video Output Connector 2 Location HorizontalOffset';

// What the macro saves on a Room 55 whose configuration is the default one of the harness
const baseSaved = () => ({
  ...room55StoredDefaults().defaults.saved_Defaults,
  audioOutHdmi_2: { mode: 'On' },
  userInterface_HideAll: 'False',
  doNotDisturb: 'Inactive',
  micMute: 'Off'
});

const storedWith = (saved, status = { state: true, fts: false }) => {
  const defaults = room55StoredDefaults();
  defaults.defaults.saved_Defaults = saved;
  return { macros: { USB_Mode_Storage: storageWith({ usb: { usbMode_Status: status, usbMode_Defaults: defaults } }) } };
};

// The macro restarted while USB mode was on (everything is as USB mode leaves it), then Disable is pressed
async function disableWith(saved, { config, status, prepare, state, holdTimers } = {}) {
  const mock = await boot({
    ...storedWith(saved, state),
    config: { ...usbConfig, ...config },
    status: { ...PRESENTING, ...status },
    prepare,
    holdTimers
  });
  await settle(mock);
  assert.equal(usbState(mock), true, 'USB mode resumed');
  const marks = { commands: mock.commands.length, config: mock.configLog.length, timers: timers.mark() };
  click(mock, DISABLE);
  await until(() => usbState(mock) === false, { message: 'USB mode off' });
  await quiesce(mock);
  return { mock, marks };
}

const originals = {
  'Video Monitors': 'Single', [LINE_MODE]: 'Off', [LINE_TYPE]: 'LocalOutput', [HDMI_2]: 'On',
  'UserInterface Features HideAll': 'False', 'Video Output Connector 2 MonitorRole': 'First', [OFFSET_2]: '0'
};

// ---- restore ----

test('restore: the saved values are applied, nothing is logged as a problem', T, async () => {
  const { mock } = await disableWith(baseSaved());
  for (const [path, value] of Object.entries(originals)) assert.equal(mock.getConfig(path), value, path);
  assert.deepEqual(usbStore(mock).usbMode_Status, { state: false, fts: false });
  assert.equal(alertTitles(mock).length, 0);
  assertNoUnexpectedLogs(mock);
});

test('restore: Video Monitors "Auto" in the stored defaults is never applied', T, async () => {
  const { mock, marks } = await disableWith({ ...baseSaved(), video_Monitors: 'Auto' });
  assert.deepEqual(configSets(mock, 'Video Monitors', marks.config), ['Single'], 'Auto is never set, the Room 55 safe value is');
  assert.equal(mock.getConfig('Video Monitors'), 'Single', 'not left on the USB value Dual');
  assert.deepEqual(usbStore(mock).usbMode_Status, { state: false, fts: false }, 'a skipped value is not a failure');
  assert.ok(mock.logs.some((l) => l.level === 'warn' && JSON.stringify(l.args).includes('is invalid')), 'logged');
  assert.equal(mock.getConfig(LINE_MODE), 'Off', 'the other values are restored');
});

test('restore: objects, wrong types and an offset of 999 are not applied', T, async () => {
  const { mock, marks } = await disableWith({
    ...baseSaved(),
    video_Monitors: { Auto: true },
    audioOut_1: { mode: { On: 1 }, outputType: ['Microphone'] },
    hzOffset_2: '999',
    monitor_Role: { conx_2: 'Everything' }
  });
  assert.deepEqual(configSets(mock, 'Video Monitors', marks.config), ['Single'], 'no valid value for Video Monitors: the Room 55 safe value');
  assert.ok(!mock.configLog.slice(marks.config).some((e) => e.value === '999' || typeof e.value === 'object'), 'nothing invalid applied');
  assert.equal(mock.getConfig(LINE_MODE), 'Off', 'Line 1 Mode falls back to the safe value');
  assert.deepEqual(configSets(mock, LINE_TYPE, marks.config), [], 'Line 1 OutputType skipped');
  assert.deepEqual(configSets(mock, 'Video Output Connector 2 MonitorRole', marks.config).filter((v) => v === 'Everything'), []);
  assert.deepEqual(usbStore(mock).usbMode_Status, { state: false, fts: false });
});

test('restore: a saved HideAll that is not True or False falls back to False', T, async () => {
  const { mock } = await disableWith({ ...baseSaved(), userInterface_HideAll: 'Maybe' });
  assert.equal(mock.getConfig('UserInterface Features HideAll'), 'False');
});

test('restore: defaults that themselves describe USB mode never leave the microphones on the line output', T, async () => {
  const tampered = {
    ...baseSaved(), userInterface_HideAll: 'True', video_Monitors: 'Dual', audioOut_1: { mode: 'On', outputType: 'Microphone' }, audioOutHdmi_2: { mode: 'Off' }
  };
  const { mock } = await disableWith(tampered);
  assert.equal(mock.getConfig('UserInterface Features HideAll'), 'False', 'room UI visible');
  assert.equal(mock.getConfig(LINE_MODE), 'Off', 'microphones off the line output');
});

test('restore: a HideAll of True that was the original is restored as it was', T, async () => {
  const { mock } = await disableWith({ ...baseSaved(), userInterface_HideAll: 'True' });
  assert.equal(mock.getConfig('UserInterface Features HideAll'), 'True');
});

test('restore: a failing set is retried once after 1 s and then counts as restored', T, async () => {
  const { mock, marks } = await disableWith(baseSaved(), {
    prepare: (m) => m.failConfigSet(LINE_TYPE, new Error('busy'), { times: 1 })
  });
  assert.equal(mock.getConfig(LINE_TYPE), 'LocalOutput');
  assert.ok(timers.count(1000, marks.timers) >= 1, 'a wait of 1 s before the retry');
  assert.deepEqual(configSets(mock, LINE_TYPE, marks.config), ['LocalOutput'], 'only the failed setting was repeated');
  assert.deepEqual(usbStore(mock).usbMode_Status, { state: false, fts: false });
  assert.equal(alertTitles(mock, marks.commands).length, 0);
});

test('restore: a set that still fails after the retry marks the restore incomplete and alerts', T, async () => {
  const { mock, marks } = await disableWith(baseSaved(), {
    prepare: (m) => m.failConfigSet(LINE_TYPE, new Error('busy')),
    holdTimers: 30000
  });
  assert.deepEqual(usbStore(mock).usbMode_Status, { state: false, fts: false, restoreIncomplete: true });
  assert.deepEqual(alertTitles(mock, marks.commands), [INCOMPLETE]);
  assert.ok(mock.logs.some((l) => l.level === 'error' && JSON.stringify(l.args).includes('Restoring failed for these settings')), 'error logged');
  assert.equal(mock.getConfig(LINE_MODE), 'Off', 'the other settings are restored');
  assert.equal(mock.getConfig('UserInterface Features HideAll'), 'False');
  assert.equal(panelUpdates(mock, ENABLE, marks.commands).at(-1), 'Auto', 'Enable visible');
  assert.equal(panelUpdates(mock, DISABLE, marks.commands).at(-1), 'Hidden');
});

test('restore: without stored defaults the copy kept in memory is used', T, async () => {
  const mock = await bootEnabled();
  const store = mock.getStore();
  delete store[MACRO_NAME].usbMode_Defaults;
  mock.macros.set('USB_Mode_Storage', `var memory = ${JSON.stringify(store)}`);
  click(mock, DISABLE);
  await until(() => usbState(mock) === false, { message: 'USB mode off' });
  await quiesce(mock);
  for (const [path, value] of Object.entries(originals)) assert.equal(mock.getConfig(path), value, path);
  assert.deepEqual(usbStore(mock).usbMode_Status, { state: false, fts: false }, 'a complete restore');
});

test('restore: without any defaults the safe values are applied and the restore is incomplete', T, async () => {
  const mock = await boot({
    macros: { USB_Mode_Storage: storageWith({ usb: { usbMode_Status: { state: true, fts: false } } }) },
    config: usbConfig,
    status: { ...PRESENTING, 'Video Selfview Mode': 'On', 'Video Selfview FullscreenMode': 'On' },
    holdTimers: 30000
  });
  await settle(mock);
  const mark = mock.commands.length;
  click(mock, DISABLE);
  await until(() => usbState(mock) === false, { message: 'USB mode off' });
  await quiesce(mock);
  assert.equal(mock.getConfig('UserInterface Features HideAll'), 'False');
  assert.equal(mock.getConfig(LINE_MODE), 'Off');
  assert.equal(mock.getConfig(HDMI_2), 'On');
  assert.deepEqual(selfviewSets(mock).at(-1), { Mode: 'Off', FullscreenMode: 'Off' });
  assert.deepEqual(alertTitles(mock, mark), [INCOMPLETE]);
  assert.equal(usbStore(mock).usbMode_Status.restoreIncomplete, true);
  assert.equal(mock.getStatus('Conference DoNotDisturb'), 'Inactive');
  assert.equal(timers.waiting(), 0, 'no retry without saved defaults');
});

test('restore: self-view missing in the defaults gives Off/Off', T, async () => {
  const saved = baseSaved();
  delete saved.selfView;
  const { mock } = await disableWith(saved, { status: { 'Video Selfview Mode': 'On', 'Video Selfview FullscreenMode': 'On' } });
  assert.deepEqual(selfviewSets(mock).at(-1), { Mode: 'Off', FullscreenMode: 'Off' });
  assert.equal(mock.getStatus('Video Selfview FullscreenMode'), 'Off');
});

test('restore: a saved self-view is applied as it was, as the last step', T, async () => {
  const selfView = { mode: 'On', fullscreenMode: 'Off', onMonitorRole: 'First', pipPosition: 'LowerLeft' };
  const { mock, marks } = await disableWith({ ...baseSaved(), selfView });
  assert.deepEqual(selfviewSets(mock).at(-1), { Mode: 'On', FullscreenMode: 'Off', OnMonitorRole: 'First', PIPPosition: 'LowerLeft' });
  const keys = mock.commands.slice(marks.commands).map((c) => c.key);
  const rest = keys.slice(keys.indexOf('video selfview set') + 1);
  assert.deepEqual([...new Set(rest)].sort(), ['macros macro get', 'macros macro save', 'presentation stop'], 'only the status and the Presentation Stop follow');
});

for (const [label, saved, expectDeactivate] of [
  ['Active is kept', { doNotDisturb: 'Active' }, false],
  ['Inactive is deactivated', { doNotDisturb: 'Inactive' }, true],
  ['unknown is deactivated', { doNotDisturb: undefined }, true]
]) {
  test(`restore: Do Not Disturb ${label}`, T, async () => {
    const { mock, marks } = await disableWith({ ...baseSaved(), ...saved }, { status: { 'Conference DoNotDisturb': 'Active' } });
    const deactivated = mock.commands.slice(marks.commands).some((c) => c.key === 'conference donotdisturb deactivate');
    assert.equal(deactivated, expectDeactivate);
    assert.equal(mock.getStatus('Conference DoNotDisturb'), expectDeactivate ? 'Inactive' : 'Active');
  });
}

for (const [label, saved, expectMute] of [
  ['On is muted again', { micMute: 'On' }, true],
  ['Off stays unmuted', { micMute: 'Off' }, false],
  ['unknown stays unmuted', { micMute: undefined }, false]
]) {
  test(`restore: microphone mute ${label}`, T, async () => {
    const { mock, marks } = await disableWith({ ...baseSaved(), ...saved });
    assert.equal(mock.commands.slice(marks.commands).some((c) => c.key === 'audio microphones mute'), expectMute);
    assert.equal(mock.getStatus('Audio Microphones Mute'), expectMute ? 'On' : 'Off');
  });
}

test('Do Not Disturb and microphone mute are saved when USB mode starts, and restored when it ends', T, async () => {
  const mock = await boot({ ...storedBoot(false), status: { 'Conference DoNotDisturb': 'Active', 'Audio Microphones Mute': 'On' } });
  await settle(mock);
  click(mock, ENABLE);
  await until(() => usbState(mock) === true, { message: 'USB mode on' });
  await quiesce(mock);
  assert.equal(savedDefaults(mock).doNotDisturb, 'Active');
  assert.equal(savedDefaults(mock).micMute, 'On');
  const keys = mock.commands.map((c) => c.key);
  const unmute = keys.indexOf('audio microphones unmute');
  assert.ok(unmute > keys.indexOf('conference donotdisturb activate'), 'unmuted after Do Not Disturb');
  assert.ok(unmute < keys.lastIndexOf('video selfview set'), 'unmuted before the self-view, which stays last');
  assert.equal(mock.getStatus('Audio Microphones Mute'), 'Off', 'the room can be heard while USB mode is on');

  click(mock, DISABLE);
  await until(() => usbState(mock) === false, { message: 'USB mode off' });
  await quiesce(mock);
  assert.equal(mock.getStatus('Audio Microphones Mute'), 'On', 'muted as before');
  assert.equal(mock.getStatus('Conference DoNotDisturb'), 'Active', 'Do Not Disturb as before');
  assert.equal(mock.commandsOf('conference donotdisturb deactivate').length, 0);
});

// ---- Room 55 HDMI 2 audio ----

for (const original of ['On', 'Off']) {
  test(`Room 55: HDMI 2 audio "${original}" is saved, Off in USB mode and restored`, T, async () => {
    const mock = await boot({ ...storedBoot(false), config: { [HDMI_2]: original } });
    await settle(mock);
    click(mock, ENABLE);
    await until(() => usbState(mock) === true, { message: 'USB mode on' });
    await quiesce(mock);
    assert.deepEqual(savedDefaults(mock).audioOutHdmi_2, { mode: original }, 'saved');
    assert.equal(mock.getConfig(HDMI_2), 'Off', 'no HDMI 2 audio while USB mode is on');

    click(mock, DISABLE);
    await until(() => usbState(mock) === false, { message: 'USB mode off' });
    await quiesce(mock);
    assert.equal(mock.getConfig(HDMI_2), original, 'restored');
    assertNoUnexpectedLogs(mock);
  });
}

// A device without the path cannot read it and refuses to set it (the mock alone would create it on a set)
const withoutHdmi2 = { config: { [HDMI_2]: undefined }, prepare: (m) => m.failConfigSet(HDMI_2, new Error('No match on address expression')) };

test('Room 55 without the HDMI 2 audio setting: nothing saved, the failed set is only logged', T, async () => {
  const mock = await boot({ ...storedBoot(false), ...withoutHdmi2 });
  await settle(mock);
  click(mock, ENABLE);
  await until(() => usbState(mock) === true, { message: 'USB mode on' });
  await quiesce(mock);
  assert.equal(savedDefaults(mock).audioOutHdmi_2, undefined);
  assert.equal(mock.getConfig(LINE_MODE), 'On', 'the rest of USB mode is applied');

  click(mock, DISABLE);
  await until(() => usbState(mock) === false, { message: 'USB mode off' });
  await quiesce(mock);
  assert.deepEqual(usbStore(mock).usbMode_Status, { state: false, fts: false }, 'complete restore');
  assert.equal(alertTitles(mock).length, 0);
  assert.ok(!mock.logs.some((l) => JSON.stringify(l.args).includes('HDMI 2 Mode\\" to \\"On')), 'no fallback is tried for a setting the device lacks');
});

test('Room 55 without the HDMI 2 audio setting: the first time setup completes and every session ends without a restore alert', T, async () => {
  const mock = await boot(withoutHdmi2);
  await until(() => usbStore(mock).usbMode_Status?.fts === false, { message: 'first time setup finished' });
  await quiesce(mock);
  assert.deepEqual(usbStore(mock).usbMode_Status, { state: false, fts: false }, 'setup stored as complete');
  assert.deepEqual(alertTitles(mock).filter((title) => !/Setting up/.test(title)), [], 'no restore or admin alert');
  for (let session = 1; session <= 2; session++) {
    click(mock, ENABLE);
    await until(() => usbState(mock) === true, { message: `USB mode on, session ${session}` });
    await quiesce(mock);
    click(mock, DISABLE);
    await until(() => usbState(mock) === false, { message: `USB mode off, session ${session}` });
    await quiesce(mock);
    assert.deepEqual(usbStore(mock).usbMode_Status, { state: false, fts: false }, `complete restore, session ${session}`);
  }
  assert.deepEqual(alertTitles(mock).filter((title) => !/Setting up/.test(title)), [], 'no alert after the sessions');
  assert.equal(mock.getConfig(LINE_MODE), 'Off', 'microphones off the line output');
});

// ---- saveDefaults guard ----

const asLeftByUsbMode = { config: usbConfig };

test('guard: the room looks like USB mode and defaults are stored: they are kept', T, async () => {
  const mock = await boot({ ...storedBoot(false), ...asLeftByUsbMode });
  await settle(mock);
  const before = usbStore(mock).usbMode_Defaults;
  click(mock, ENABLE);
  await until(() => usbState(mock) === true, { message: 'USB mode on' });
  await quiesce(mock);
  assert.deepEqual(usbStore(mock).usbMode_Defaults, before, 'stored defaults not overwritten with USB mode values');
  assert.ok(mock.logs.some((l) => l.level === 'warn' && JSON.stringify(l.args).includes('the stored defaults are kept')), 'logged');

  click(mock, DISABLE);
  await until(() => usbState(mock) === false, { message: 'USB mode off' });
  await quiesce(mock);
  assert.equal(mock.getConfig('Video Monitors'), 'Single');
  assert.equal(mock.getConfig(LINE_TYPE), 'LocalOutput');
  assert.equal(mock.getConfig(LINE_MODE), 'Off');
  assert.equal(mock.getConfig('UserInterface Features HideAll'), 'False');
});

test('guard: the room looks like USB mode and no defaults are stored: safe values are saved', T, async () => {
  const mock = await boot({
    macros: { USB_Mode_Storage: storageWith({ usb: { usbMode_Status: { state: false, fts: false } } }) },
    ...asLeftByUsbMode
  });
  await settle(mock);
  click(mock, ENABLE);
  await until(() => usbState(mock) === true, { message: 'USB mode on' });
  await quiesce(mock);
  const saved = savedDefaults(mock);
  assert.equal(saved.userInterface_HideAll, 'False', 'HideAll safe value');
  assert.equal(saved.audioOut_1.mode, 'Off', 'Line 1 Mode safe value');
  assert.equal(saved.video_Monitors, 'Single', 'Video Monitors: the Room 55 safe value, not the USB value Dual');
  assert.equal(saved.audioOut_1.outputType, usbConfig['Audio Output Line 1 OutputType'], 'the other values are the live ones');
  assert.ok(mock.logs.some((l) => l.level === 'warn' && JSON.stringify(l.args).includes('saving safe values')), 'logged');

  click(mock, DISABLE);
  await until(() => usbState(mock) === false, { message: 'USB mode off' });
  await quiesce(mock);
  assert.equal(mock.getConfig('UserInterface Features HideAll'), 'False', 'the UI is back');
  assert.equal(mock.getConfig(LINE_MODE), 'Off', 'microphones off the line output');
});

test('guard: after an incomplete restore the stored defaults are kept', T, async () => {
  const mock = await boot({
    ...storedWith(baseSaved(), { state: false, fts: false, restoreIncomplete: true }),
    // Not USB mode, but not the original either
    config: { 'Video Monitors': 'Dual', [OFFSET_2]: '1' }
  });
  await settle(mock);
  const before = usbStore(mock).usbMode_Defaults;
  click(mock, ENABLE);
  await until(() => usbState(mock) === true, { message: 'USB mode on' });
  await quiesce(mock);
  assert.deepEqual(usbStore(mock).usbMode_Defaults, before, 'the originals are not replaced by the live values');
  assert.deepEqual(usbStore(mock).usbMode_Status, { state: true, fts: false }, 'the flag is cleared');
});

test('guard: after an incomplete restore without stored defaults the safe values are saved', T, async () => {
  const mock = await boot({
    macros: { USB_Mode_Storage: storageWith({ usb: { usbMode_Status: { state: false, fts: false, restoreIncomplete: true } } }) },
    config: { 'UserInterface Features HideAll': 'True', [LINE_MODE]: 'On' }
  });
  await settle(mock);
  click(mock, ENABLE);
  await until(() => usbState(mock) === true, { message: 'USB mode on' });
  await quiesce(mock);
  assert.equal(savedDefaults(mock).userInterface_HideAll, 'False');
  assert.equal(savedDefaults(mock).audioOut_1.mode, 'Off');
});

test('guard: a normal room saves its live values', T, async () => {
  const mock = await boot({ ...storedBoot(false), config: { 'Video Monitors': 'Dual', [LINE_MODE]: 'On', 'UserInterface Features HideAll': 'True' } });
  await settle(mock);
  click(mock, ENABLE);
  await until(() => usbState(mock) === true, { message: 'USB mode on' });
  await quiesce(mock);
  assert.equal(savedDefaults(mock).video_Monitors, 'Dual');
  assert.equal(savedDefaults(mock).audioOut_1.mode, 'On');
  assert.equal(savedDefaults(mock).userInterface_HideAll, 'True');
  assert.ok(!hasCommand(mock, 'macros runtime restart'));
});

// ---- an incomplete restore is tried again at the next start ----

const INCOMPLETE_STATUS = { state: false, fts: false, restoreIncomplete: true };

for (const [label, config, expected] of [
  ['the room still looks like USB mode', usbConfig, originals],
  ['the microphones are still on the line output', { [LINE_MODE]: 'On', [LINE_TYPE]: 'Microphone' }, { [LINE_MODE]: 'Off', [LINE_TYPE]: 'LocalOutput' }]
]) {
  test(`recoverUi: after an incomplete restore, ${label}: the restore is tried again`, T, async () => {
    const mock = await boot({ ...storedWith(baseSaved(), INCOMPLETE_STATUS), config });
    await settle(mock);
    for (const [path, value] of Object.entries(expected)) assert.equal(mock.getConfig(path), value, path);
    assert.deepEqual(usbStore(mock).usbMode_Status, { state: false, fts: false }, 'the flag is cleared by the restore');
    assert.deepEqual(alertTitles(mock), [], 'a complete restore shows no alert');
    assert.equal(mock.panelVisibility(ENABLE), 'Auto', 'Enable visible');
  });
}

test('recoverUi: after an incomplete restore a restore that fails again keeps the flag and alerts', T, async () => {
  const mock = await boot({
    ...storedWith(baseSaved(), INCOMPLETE_STATUS),
    config: usbConfig,
    prepare: (m) => m.failConfigSet(LINE_TYPE, new Error('busy'))
  });
  await settle(mock);
  assert.deepEqual(usbStore(mock).usbMode_Status, INCOMPLETE_STATUS);
  assert.deepEqual(alertTitles(mock), [INCOMPLETE]);
});

test('recoverUi: after an incomplete restore without stored defaults the safe values are applied', T, async () => {
  const mock = await boot({
    macros: { USB_Mode_Storage: storageWith({ usb: { usbMode_Status: INCOMPLETE_STATUS } }) },
    config: usbConfig
  });
  await settle(mock);
  assert.equal(mock.getConfig('UserInterface Features HideAll'), 'False');
  assert.equal(mock.getConfig(LINE_MODE), 'Off');
  assert.deepEqual(alertTitles(mock), [INCOMPLETE]);
});

test('recoverUi: after an incomplete restore in a room that is not in USB mode nothing is restored', T, async () => {
  const mock = await boot({ ...storedWith(baseSaved(), INCOMPLETE_STATUS), config: { 'Video Monitors': 'Dual' } });
  await settle(mock);
  assert.equal(mock.configLog.filter((e) => e.path !== OFFSET_2 && !e.path.includes('MonitorRole')).length, 0, 'only the avatar correction sets values');
  assert.deepEqual(usbStore(mock).usbMode_Status, INCOMPLETE_STATUS, 'status unchanged');
  assert.deepEqual(alertTitles(mock), []);
});

// ---- Disable when the restore throws ----

test('stopUsbMode: when the restore throws, HideAll is only reset if the original was not True', T, async () => {
  for (const [original, expected] of [['True', 'True'], ['False', 'False']]) {
    const mock = await bootEnabled({ config: { 'UserInterface Features HideAll': original } });
    assert.equal(mock.getConfig('UserInterface Features HideAll'), 'True', 'USB mode hides the room UI');
    // The status written at the end of the restore cannot be stored: runDefaults() throws
    mock.failCommand('macros macro save', new Error('disk full'), {
      match: (args, body) => JSON.stringify(JSON.parse(body.slice(body.indexOf('{')))[MACRO_NAME]?.usbMode_Status) === '{"state":false,"fts":false}'
    });
    const mark = mock.configLog.length;
    click(mock, DISABLE);
    await until(() => panelUpdates(mock, ENABLE).at(-1) === 'Auto', { message: 'Enable visible again' });
    await quiesce(mock);
    assert.equal(mock.getConfig('UserInterface Features HideAll'), expected, `original ${original}`);
    assert.equal(configSets(mock, 'UserInterface Features HideAll', mark).includes('False'), original !== 'True', 'HideAll is only reset when the original was not True');
  }
});

// ---- defaults saved by 2-4-0 ----

test('restore: a missing HDMI 2 audio setting (defaults of 2-4-0) restores On on the Room 55', T, async () => {
  const saved = baseSaved();
  delete saved.audioOutHdmi_2;
  const { mock } = await disableWith(saved);
  assert.equal(mock.getConfig(HDMI_2), 'On');
  assert.deepEqual(usbStore(mock).usbMode_Status, { state: false, fts: false }, 'a complete restore');
});

test('restore: an invalid HDMI 2 audio setting is not replaced by the fallback for a missing one', T, async () => {
  const { mock } = await disableWith({ ...baseSaved(), audioOutHdmi_2: { mode: 'maybe' } });
  assert.equal(mock.getConfig(HDMI_2), 'Off', 'skipped, like before');
});

test('restore: a saved HDMI 2 audio setting of Off is restored as it was', T, async () => {
  const { mock } = await disableWith({ ...baseSaved(), audioOutHdmi_2: { mode: 'Off' } });
  assert.equal(mock.getConfig(HDMI_2), 'Off');
});

test('without saved defaults, disabling applies the safe restore and marks it incomplete', T, async () => {
  const mock = await boot({
    macros: { USB_Mode_Storage: storageWith({ usb: { usbMode_Status: { state: true, fts: false } } }) },
    config: usbConfig,
    status: PRESENTING
  });
  await settle(mock);
  assert.equal(usbState(mock), true, 'USB mode resumed');

  const mark = mock.commands.length;
  click(mock, 'prjUSB_widget_enabled');
  await until(() => usbState(mock) === false, { message: 'USB mode off' });
  await quiesce(mock);
  assert.deepEqual(usbStore(mock).usbMode_Status, { state: false, fts: false, restoreIncomplete: true });
  assert.equal(mock.getConfig('UserInterface Features HideAll'), 'False', 'room UI visible');
  assert.equal(mock.getConfig('Audio Output Line 1 Mode'), 'Off', 'microphones off the line output');
  assert.equal(mock.getConfig('Audio Output HDMI 2 Mode'), 'On', 'HDMI 2 audio back on');
  assert.equal(mock.commandsOf('video selfview set').at(-1).args.FullscreenMode, 'Off', 'self-view fullscreen off');
  assert.ok(mock.commandsOf(ALERT).some((c) => c.args?.Title === 'Settings not fully restored'), 'restore incomplete alert');
  // The UI is back after this single Disable: Enable visible, Disable hidden, nothing left to press
  assert.equal(panelUpdates(mock, 'prjUSB_widget_disabled', mark).at(-1), 'Auto', 'Enable button visible');
  assert.equal(panelUpdates(mock, 'prjUSB_widget_enabled', mark).at(-1), 'Hidden', 'Disable button hidden');
  assert.equal(mock.panelVisibility('prjUSB_widget_disabled'), 'Auto');
  assert.equal(mock.panelVisibility('prjUSB_widget_enabled'), 'Hidden');

  const after = mock.commands.length;
  click(mock, 'prjUSB_widget_enabled');
  await quiesce(mock);
  assert.equal(mock.commands.length, after, 'a second Disable is not needed and does nothing');
});

// ---- one more restore 30 s after an incomplete one ----

// Disable pressed with the 30 s timer held; the restore of LINE_TYPE fails twice (the set and its retry after 1 s)
async function incompleteStop(saved = baseSaved()) {
  const mock = await boot({
    ...storedWith(saved),
    config: usbConfig,
    status: PRESENTING,
    holdTimers: 30000,
    prepare: (m) => m.failConfigSet(LINE_TYPE, new Error('busy'), { times: 2 })
  });
  await settle(mock);
  click(mock, DISABLE);
  await until(() => usbStore(mock).usbMode_Status?.restoreIncomplete === true, { message: 'restore incomplete' });
  await quiesce(mock);
  assert.equal(timers.waiting(), 1, 'the retry waits');
  return mock;
}

test('restore: a setting that failed twice is restored 30 s later, alone, and the incomplete flag is cleared', T, async () => {
  const mock = await incompleteStop({ ...baseSaved(), micMute: 'On' });
  assert.equal(mock.getConfig(LINE_TYPE), 'Microphone', 'still on the USB value');
  const sets = mock.configLog.length;
  const selfviews = selfviewSets(mock).length;
  const mutes = mock.commandsOf('audio microphones mute').length;
  assert.equal(await timers.step(mock), true);
  assert.equal(mock.getConfig(LINE_TYPE), 'LocalOutput');
  assert.deepEqual(mock.configLog.slice(sets).map(({ path }) => path), [LINE_TYPE], 'only the failed setting is sent');
  assert.equal(selfviewSets(mock).length, selfviews, 'no second Selfview Set');
  assert.equal(mock.commandsOf('audio microphones mute').length, mutes, 'no second microphone Mute');
  assert.deepEqual(usbStore(mock).usbMode_Status, { state: false, fts: false });
  assert.equal(timers.waiting(), 0, 'only once');
});

test('restore: a new Enable within the 30 s cancels the retry', T, async () => {
  const mock = await incompleteStop();
  click(mock, ENABLE);
  await until(() => usbState(mock) === true, { message: 'USB mode on again' });
  await quiesce(mock);
  const sets = mock.configLog.length;
  assert.equal(await timers.step(mock), true);
  assert.equal(configSets(mock, LINE_TYPE, sets).length, 0, 'the retry restored nothing');
  assert.equal(usbState(mock), true, 'USB mode stays on');
});

test('a setting that was changed after an incomplete restore is kept, only what USB mode left behind comes from the stored defaults', T, async () => {
  const mock = await boot({
    ...storedWith(baseSaved(), INCOMPLETE_STATUS),
    //the HDMI 2 audio is still off from USB mode; since then somebody chose the loudspeaker for the line output
    config: { 'Audio Output HDMI 2 Mode': 'Off', [LINE_MODE]: 'On', [LINE_TYPE]: 'Loudspeaker', 'Video Monitors': 'Single' }
  });
  await settle(mock);
  click(mock, ENABLE);
  await until(() => usbState(mock) === true, { message: 'USB mode on' });
  await quiesce(mock);
  click(mock, DISABLE);
  await until(() => usbState(mock) === false, { message: 'USB mode off' });
  await quiesce(mock);
  assert.equal(mock.getConfig(LINE_TYPE), 'Loudspeaker');
  assert.equal(mock.getConfig('Audio Output HDMI 2 Mode'), 'On');
});

test('outside USB mode the start does not touch the role and the offset of output 2 of a room with two screens', T, async () => {
  const roles = { 'Video Output Connector 2 MonitorRole': 'Auto', [OFFSET_2]: '-1' };
  const mock = await boot({ ...storedBoot(false), config: { 'Video Monitors': 'Dual', ...roles } });
  await settle(mock);
  assert.deepEqual(mock.configLog.filter((entry) => entry.path in roles), []);
});

test('what USB mode left behind after an incomplete restore never becomes the default: HideAll, the capture resolution, the safe values', T, async () => {
  const RESOLUTION = 'Video Output Connector 2 Resolution';
  const HIDE = 'UserInterface Features HideAll';
  const saved = { ...baseSaved(), audioOut_1: { mode: 'On', outputType: 'Loudspeaker' }, outputResolution_capture: '3840_2160_30', outputResolution_connector: 2 };
  const mock = await boot({
    ...storedWith(saved, INCOMPLETE_STATUS),
    edit: replaceIn("captureOutputResolution: ''", "captureOutputResolution: '1920_1080_60'"),
    //the line output has the safe value, hidden UI and resolution are those of USB mode
    config: { [HIDE]: 'True', [RESOLUTION]: '1920_1080_60', [LINE_MODE]: 'Off', [LINE_TYPE]: 'Loudspeaker', [HDMI_2]: 'On', 'Video Monitors': 'Single' }
  });
  await settle(mock);
  click(mock, ENABLE);
  await until(() => usbState(mock) === true, { message: 'USB mode on' });
  await quiesce(mock);
  click(mock, DISABLE);
  await until(() => usbState(mock) === false, { message: 'USB mode off' });
  await quiesce(mock);
  assert.deepEqual([HIDE, RESOLUTION, LINE_MODE, LINE_TYPE].map((path) => mock.getConfig(path)), ['False', '3840_2160_30', 'On', 'Loudspeaker']);
});

test('Video Monitors Auto after an incomplete restore: a room that is not set for USB mode any more is left alone', T, async () => {
  const mock = await boot({
    ...storedWith(baseSaved(), INCOMPLETE_STATUS),
    config: { 'Video Monitors': 'Auto', [LINE_MODE]: 'On', [LINE_TYPE]: 'Loudspeaker' }
  });
  await quiesce(mock);
  assert.deepEqual([LINE_MODE, LINE_TYPE].map((path) => mock.getConfig(path)), ['On', 'Loudspeaker']);
});

test('a start that ends before it changed anything does not cancel the retry of the restore', T, async () => {
  const mock = await boot({ ...storedWith(baseSaved()), config: usbConfig, status: PRESENTING });
  await settle(mock);
  timers.hold(30000);
  mock.failConfigSet(LINE_MODE, undefined, { times: 2 });
  click(mock, DISABLE);
  await until(() => timers.waiting() === 1, { message: 'the retry is planned' });
  await quiesce(mock);
  assert.equal(mock.getConfig(LINE_MODE), 'On');
  mock.setStatus('SystemUnit State NumberOfActiveCalls', '1');
  click(mock, ENABLE);
  await quiesce(mock);
  assert.ok(alertTitles(mock).includes('A call is running'));
  await timers.step(mock);
  assert.equal(mock.getConfig(LINE_MODE), 'Off');
  assert.deepEqual(usbStore(mock).usbMode_Status, { state: false, fts: false });
});

test('Video Monitors Auto after an incomplete restore: a user interface that is still hidden is shown again', T, async () => {
  const HIDE = 'UserInterface Features HideAll';
  const mock = await boot({ ...storedWith(baseSaved(), INCOMPLETE_STATUS), config: { 'Video Monitors': 'Auto', [HIDE]: 'True' } });
  await quiesce(mock);
  assert.equal(mock.getConfig(HIDE), 'False');
});
