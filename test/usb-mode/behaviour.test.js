import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  boot, cleanup, until, quiesce, settle, click, hasCommand, usbState, usbStore, storageWith, room55StoredDefaults,
  timers, assertNoUnexpectedLogs, storedBoot, usbConfig, replaceIn, bootEnabled, alertTitles,
  ENABLE, DISABLE, ALERT, ALERT_CLEAR, PANEL_UPDATE, PANEL_SAVE, PRESENTING
} from './harness.js';
import { parseStoreContent } from '../../scripts/simulator/xapiMock.js';

after(cleanup);

const T = { timeout: 30000 };
const MISSING_SOURCE = 'No HDMI signal';

const missingSourceAlerts = (mock) => mock.commandsOf(ALERT).filter((c) => c.args?.Title === MISSING_SOURCE);

test('Disable tapped while enable is still running leaves no presentation running', T, async () => {
  const mock = await boot(storedBoot(false));
  await settle(mock);

  let tapped = false;
  const push = mock.commands.push.bind(mock.commands);
  mock.commands.push = (...entries) => {
    for (const c of entries) {
      if (!tapped && c.key === PANEL_UPDATE && c.args?.PanelId === DISABLE && c.args?.Visibility === 'Auto') {
        tapped = true;
        setImmediate(() => click(mock, DISABLE));
      }
    }
    return push(...entries);
  };

  click(mock, ENABLE);
  await until(() => tapped, { message: 'Disable tapped during enable' });
  await quiesce(mock);

  assert.equal(mock.presentationActive, false, 'presentation stopped');
  assert.equal(usbState(mock), false, 'USB mode off');
  assert.equal(mock.getConfig('Video Monitors'), 'Single');
});

test('reboot while USB mode was on and no presentation is running ends USB mode', T, async () => {
  const mock = await boot({
    ...storedBoot(true),
    config: { 'Video Monitors': 'Dual', 'Audio Output Line 1 OutputType': 'Microphone', 'UserInterface Features HideAll': 'True' }
  });
  await until(() => usbState(mock) === false, { message: 'stored state false' });
  await quiesce(mock);
  assert.equal(mock.getConfig('Video Monitors'), 'Single');
  assert.equal(mock.getConfig('Audio Output Line 1 OutputType'), 'LocalOutput');
  assert.equal(mock.getConfig('UserInterface Features HideAll'), 'False', 'UI visible again');
  assert.ok(!mock.commandsOf('video selfview set').some((c) => c.args?.FullscreenMode === 'On'), 'self-view not re-applied');
  assert.ok(!hasCommand(mock, 'conference donotdisturb activate'), 'DND not re-applied');
});

test('USB mode is stored as on before enabling changes anything', T, async () => {
  const mock = await boot(storedBoot(false));
  await settle(mock);
  const firstChanges = [];
  const push = mock.configLog.push.bind(mock.configLog);
  mock.configLog.push = (...entries) => {
    for (const e of entries) {
      if (['UserInterface Features HideAll', 'Video Monitors'].includes(e.path) && firstChanges.length < 2) {
        firstChanges.push({ path: e.path, storedOn: usbState(mock) });
      }
    }
    return push(...entries);
  };
  click(mock, ENABLE);
  await until(() => usbState(mock) === true, { message: 'USB mode on' });
  await quiesce(mock);
  assert.equal(firstChanges.length, 2, 'HideAll and Video Monitors changed');
  for (const change of firstChanges) {
    assert.equal(change.storedOn, true, `stored as on before ${change.path} changed`);
  }
});

test('Enable tapped while Disable is still running stays enabled', T, async () => {
  const mock = await bootEnabled();
  let tapped = false;
  const push = mock.commands.push.bind(mock.commands);
  mock.commands.push = (...entries) => {
    for (const c of entries) {
      if (!tapped && c.key === PANEL_UPDATE && c.args?.PanelId === ENABLE && c.args?.Visibility === 'Auto') {
        tapped = true;
        setImmediate(() => click(mock, ENABLE));
      }
    }
    return push(...entries);
  };

  click(mock, DISABLE);
  await until(() => tapped, { message: 'Enable tapped during disable' });
  await quiesce(mock);
  assert.equal(usbState(mock), true, 'USB mode on');
  assert.equal(mock.presentationActive, true, 'presentation running');
  assert.equal(mock.getConfig('Video Monitors'), 'Dual');
});

test('Enable pressed twice starts USB mode once', T, async () => {
  const mock = await boot(storedBoot(false));
  await settle(mock);
  click(mock, ENABLE);
  click(mock, ENABLE);
  await until(() => usbState(mock) === true, { message: 'USB mode on' });
  await quiesce(mock);
  assert.equal(mock.commandsOf('presentation start').length, 1);
});

test('a failed presentation restart after the grace period ends USB mode with an alert', T, async () => {
  const mock = await bootEnabled();
  mock.setStatus('Video Input Connector 2 SignalState', 'OK');
  mock.failCommand('presentation start');
  mock.stopPresentation('noSignal');
  await until(() => usbState(mock) === false, { message: 'USB mode off' });
  await until(() => missingSourceAlerts(mock).length === 1, { message: 'missing source alert' });
});

test('macro restart while USB mode is on and a presentation is running keeps USB mode', T, async () => {
  const mock = await boot({
    ...storedBoot(true),
    config: usbConfig,
    status: PRESENTING
  });
  await settle(mock);
  assert.equal(usbState(mock), true);
  assert.ok(
    mock.commandsOf('video selfview set').some((c) => c.args?.FullscreenMode === 'On'),
    'self-view fullscreen applied again'
  );
  assert.ok(hasCommand(mock, 'conference donotdisturb activate'), 'DND activated again');
  assert.ok(hasCommand(mock, 'audio microphones unmute'), 'microphones unmuted again');
  assertNoUnexpectedLogs(mock);
});

test('a macro restart with a running presentation but a changed configuration ends USB mode', T, async () => {
  const mock = await boot({ ...storedBoot(true), status: PRESENTING });
  await until(() => usbState(mock) === false, { message: 'USB mode off' });
  await quiesce(mock);
  assert.ok(!mock.commandsOf('conference donotdisturb activate').length);
});

test('HDMI dropout that comes back within the grace period keeps USB mode on', T, async () => {
  const mock = await bootEnabled();
  mock.emit('PresentationPreviewStopped', { Cause: 'noSignal', LocalSource: '2' });
  mock.emit('PresentationPreviewStarted', { LocalSource: '2' });
  await quiesce(mock);
  assert.equal(usbState(mock), true);
  assert.equal(missingSourceAlerts(mock).length, 0, 'no alert');
});

test('HDMI signal back when the grace period ends restarts the presentation', T, async () => {
  const mock = await bootEnabled();
  mock.setStatus('Video Input Connector 2 SignalState', 'OK');
  const mark = mock.commands.length;
  mock.stopPresentation('noSignal');
  await until(
    () => mock.commands.slice(mark).some((c) => c.key === 'presentation start' && Number(c.args?.ConnectorId) === 2),
    { message: 'Presentation Start on connector 2' }
  );
  await quiesce(mock);
  assert.equal(usbState(mock), true);
  assert.equal(missingSourceAlerts(mock).length, 0, 'no alert');
});

// The grace period is a chain of sourceLossGracePeriod timers of 1000 ms (10 by default)
const graceStarted = (mock) => mock.logs.some((l) => l.level === 'warn' && JSON.stringify(l.args).includes('HDMI signal lost'));

test('HDMI signal still missing when the grace period ends ends USB mode with an alert', T, async () => {
  const mock = await bootEnabled();
  const mark = timers.mark();
  mock.stopPresentation('noSignal');
  await until(() => usbState(mock) === false, { message: 'USB mode off' });
  await until(() => missingSourceAlerts(mock).length === 1, { message: 'missing source alert' });
  assert.ok(graceStarted(mock), 'grace period started');
  assert.equal(timers.count(1000, mark), 10, 'ten ticks of 1000 ms requested');
  assert.equal(missingSourceAlerts(mock)[0].args.Duration, 20, 'alert duration from the configuration');
});

test('sourceLossGracePeriod 0 ends USB mode at once', T, async () => {
  const mock = await bootEnabled({ edit: replaceIn('sourceLossGracePeriod: 10,', 'sourceLossGracePeriod: 0,') });
  const mark = timers.mark();
  mock.stopPresentation('noSignal');
  await until(() => usbState(mock) === false, { message: 'USB mode off' });
  await until(() => missingSourceAlerts(mock).length === 1, { message: 'missing source alert' });
  assert.ok(!graceStarted(mock), 'no grace period');
  assert.equal(timers.count(1000, mark), 0, 'no tick requested');
});

test('sourceLossGracePeriod 3 requests three ticks', T, async () => {
  const mock = await bootEnabled({ edit: replaceIn('sourceLossGracePeriod: 10,', 'sourceLossGracePeriod: 3,') });
  const mark = timers.mark();
  mock.stopPresentation('noSignal');
  await until(() => missingSourceAlerts(mock).length === 1, { message: 'missing source alert' });
  assert.equal(timers.count(1000, mark), 3);
});

test('only the HDMI status coming back, without a Started event, restarts the presentation and keeps USB mode', T, async () => {
  const mock = await bootEnabled();
  mock.suppressPresentationStarted = true;
  mock.setStatus('Video Input Connector 2 SignalState', 'OK');
  const mark = mock.commands.length;
  mock.stopPresentation('noSignal');
  await until(
    () => mock.commands.slice(mark).some((c) => c.key === 'presentation start' && Number(c.args?.ConnectorId) === 2),
    { message: 'Presentation Start on connector 2' }
  );
  await quiesce(mock);
  assert.equal(mock.presentationActive, true, 'presentation running again');
  assert.equal(usbState(mock), true, 'USB mode on');
  assert.equal(missingSourceAlerts(mock).length, 0, 'no alert');
  assert.equal(mock.commands.slice(mark).filter((c) => c.key === 'presentation start').length, 1, 'started once');
});

test('a presentation stopped on purpose ends USB mode without the missing source alert', T, async () => {
  const mock = await bootEnabled();
  mock.stopPresentation('userRequested');
  await until(() => usbState(mock) === false, { message: 'USB mode off' });
  await quiesce(mock);
  assert.equal(missingSourceAlerts(mock).length, 0, 'no alert');
});

test('first time setup starts no presentation and leaves the macro ready', T, async () => {
  const mock = await boot();
  await until(() => hasCommand(mock, ALERT_CLEAR), { message: 'setup alert cleared' });
  await quiesce(mock);
  assert.ok(!hasCommand(mock, 'presentation start'), 'no presentation start');
  assert.equal(mock.presentationActive, false, 'no presentation running');

  click(mock, ENABLE);
  await until(() => usbState(mock) === true, { message: 'Enable works after setup' });
});

test('first time setup does not stop a presentation that was running before', T, async () => {
  const mock = await boot({ status: { 'Conference Presentation LocalInstance': [{ Source: '3' }] } });
  await until(() => hasCommand(mock, ALERT_CLEAR), { message: 'setup alert cleared' });
  await quiesce(mock);
  assert.ok(!hasCommand(mock, 'presentation stop'), 'no presentation stop');
});

test('first-time setup on Room 55', T, async () => {
  const mock = await boot();
  await until(() => hasCommand(mock, 'userinterface message alert clear'), { message: 'setup alert cleared' });
  await quiesce(mock);
  assert.ok(!hasCommand(mock, 'macros runtime restart'), 'no runtime restart');

  const usb = usbStore(mock);
  assert.deepEqual(usb.usbMode_Status, { state: false, fts: false });
  assert.deepEqual(usb.usbMode_Defaults.info, { platform: 'Room 55', compatibilityLevel: 'room55' });
  assert.deepEqual(usb.usbMode_Defaults.defaults.saved_Defaults.audioOut_1, { mode: 'Off', outputType: 'LocalOutput' });

  assert.ok(mock.configLog.some((e) => e.path === 'Video Monitors' && e.value === 'Dual'), 'Video Monitors set to Dual');
  assert.ok(
    mock.configLog.some((e) => e.path === 'Audio Output Line 1 OutputType' && e.value === 'Microphone'),
    'Line 1 OutputType set to Microphone'
  );
  assert.equal(mock.getConfig('Video Monitors'), 'Single');
  assert.equal(mock.getConfig('Audio Output Line 1 Mode'), 'Off');
  assert.equal(mock.getConfig('Audio Output Line 1 OutputType'), 'LocalOutput');
  assertNoUnexpectedLogs(mock, ['First Time Setup Initiated', 'First Time Setup Complete']);
});

test('enable and disable USB mode on Room 55', T, async () => {
  const mock = await boot(storedBoot(false));
  await settle(mock);

  click(mock, 'prjUSB_widget_disabled');
  await until(() => usbState(mock) === true, { message: 'stored state true' });
  // The state is stored before enabling changes anything, so wait for enabling to finish
  await quiesce(mock);
  assert.equal(mock.getConfig('Video Monitors'), 'Dual');
  assert.equal(mock.getConfig('Audio Output Line 1 OutputType'), 'Microphone');
  assert.equal(mock.getConfig('UserInterface Features HideAll'), 'True');
  assert.ok(
    mock.commandsOf('video selfview set').some((c) => c.args?.FullscreenMode === 'On' && c.args?.OnMonitorRole === 'Second'),
    'selfview fullscreen on second monitor'
  );
  assert.ok(hasCommand(mock, 'conference donotdisturb activate'), 'DND activated');
  assert.ok(hasCommand(mock, 'presentation start'), 'presentation started');

  click(mock, 'prjUSB_widget_enabled');
  await until(() => usbState(mock) === false, { message: 'stored state false' });
  assert.equal(mock.getConfig('Video Monitors'), 'Single');
  assert.equal(mock.getConfig('Audio Output Line 1 Mode'), 'Off');
  assert.equal(mock.getConfig('Audio Output Line 1 OutputType'), 'LocalOutput');
  assert.equal(mock.getConfig('UserInterface Features HideAll'), 'False');
  assert.ok(hasCommand(mock, 'presentation stop'), 'presentation stopped');
  assert.ok(hasCommand(mock, 'conference donotdisturb deactivate'), 'DND deactivated');
  assertNoUnexpectedLogs(mock);
});

// USB_Mode_Storage operations while enabling: the stored status is checked for restoreIncomplete, then the defaults and
// USB mode on are written, each by a read, a save and a read back
test('enabling reads the status, then writes the defaults and the status with a read back each', T, async () => {
  const mock = await boot(storedBoot(false));
  await settle(mock);
  const mark = mock.commands.length;
  click(mock, ENABLE);
  await until(() => usbState(mock) === true, { message: 'USB mode on' });
  await quiesce(mock);
  const storage = mock.commands.slice(mark).filter((c) => c.key === 'macros macro get' || c.key === 'macros macro save')
    .filter((c) => c.args?.Name === 'USB_Mode_Storage');
  const saves = storage.filter((c) => c.key === 'macros macro save');
  assert.deepEqual(
    storage.map((c) => c.key === 'macros macro save' ? 'save' : 'read'),
    ['read', 'read', 'save', 'read', 'read', 'save', 'read'],
    'status read, defaults write (read, save, read back), status write (read, save, read back)'
  );
  assert.equal(saves.length, 2);
  const first = usbStore({ getStore: () => parseStoreContent(saves[0].body) });
  assert.ok(first.usbMode_Defaults.defaults.saved_Defaults, 'defaults saved first');
  assert.deepEqual(first.usbMode_Status, { state: false, fts: false }, 'status not yet changed by the first save');
  const second = usbStore({ getStore: () => parseStoreContent(saves[1].body) });
  assert.deepEqual(second.usbMode_Status, { state: true, fts: false }, 'USB mode on stored second');
  assert.deepEqual(second.usbMode_Defaults, first.usbMode_Defaults, 'defaults kept by the second write');
  assert.deepEqual(usbStore(mock).usbMode_Status, { state: true, fts: false }, 'read back result');
});

test('HideAll from the configuration is restored when USB mode ends', T, async () => {
  const mock = await bootEnabled({ config: { 'UserInterface Features HideAll': 'True' } });
  assert.equal(mock.getStore().USB_Mode_Version_2.usbMode_Defaults.defaults.saved_Defaults.userInterface_HideAll, 'True');
  click(mock, DISABLE);
  await until(() => usbState(mock) === false, { message: 'USB mode off' });
  await quiesce(mock);
  assert.equal(mock.getConfig('UserInterface Features HideAll'), 'True');
});

test('defaults saved by older versions restore HideAll to False', T, async () => {
  const usb = { usbMode_Status: { state: true, fts: false }, usbMode_Defaults: room55StoredDefaults() };
  assert.equal(usb.usbMode_Defaults.defaults.saved_Defaults.userInterface_HideAll, undefined);
  const mock = await boot({
    macros: { USB_Mode_Storage: storageWith({ usb }) },
    config: usbConfig,
    status: PRESENTING
  });
  await settle(mock);
  assert.equal(mock.getConfig('UserInterface Features HideAll'), 'True', 'USB UI recovered');
  click(mock, DISABLE);
  await until(() => usbState(mock) === false, { message: 'USB mode off' });
  await quiesce(mock);
  assert.equal(mock.getConfig('UserInterface Features HideAll'), 'False');
});

for (const value of ['Off', 'Halfwake']) {
  test(`standby state "${value}" does nothing while USB mode is on`, T, async () => {
    const mock = await bootEnabled();
    const mark = mock.commands.length;
    mock.emit('Standby State', value);
    await quiesce(mock);
    assert.equal(mock.commands.length, mark, 'no command');
    assert.equal(usbState(mock), true);
    assert.equal(mock.presentationActive, true);
  });
}

test('standby ends USB mode and stops nothing else', T, async () => {
  const mock = await bootEnabled();
  mock.emit('Standby State', 'Standby');
  await until(() => usbState(mock) === false, { message: 'USB mode off' });
  await quiesce(mock);
  assert.equal(mock.getConfig('UserInterface Features HideAll'), 'False');
  assert.equal(mock.presentationActive, true, 'the presentation is not stopped by standby');
});

test('screenShareMode auto shares the input that is already live', T, async () => {
  const mock = await boot({
    ...storedBoot(false),
    status: { 'Conference Presentation LocalInstance': [{ Source: '3' }] },
    edit: replaceIn("screenShareMode: 'standard',", "screenShareMode: 'auto',")
  });
  await settle(mock);
  click(mock, ENABLE);
  await until(
    () => mock.commandsOf('presentation start').some((c) => String(c.args?.ConnectorId) === '3'),
    { message: 'Presentation Start on connector 3' }
  );
});

test('continuousShare true: Disable keeps the presentation running', T, async () => {
  const mock = await bootEnabled({ edit: replaceIn('continuousShare: false', 'continuousShare: true') });
  assert.equal(mock.presentationActive, true);
  const mark = mock.commands.length;
  click(mock, DISABLE);
  await until(() => usbState(mock) === false, { message: 'USB mode off' });
  await quiesce(mock);
  assert.equal(mock.presentationActive, true, 'presentation still running');
  assert.ok(!mock.commands.slice(mark).some((c) => c.key === 'presentation stop'), 'no Presentation Stop');
  assert.equal(mock.getConfig('Video Monitors'), 'Single');
  assertNoUnexpectedLogs(mock);

  // Enabling again with the presentation running works
  click(mock, ENABLE);
  await until(() => usbState(mock) === true, { message: 'USB mode on again' });
});

test('continuousShare false (default): Disable stops the presentation', T, async () => {
  const mock = await bootEnabled();
  click(mock, DISABLE);
  await until(() => usbState(mock) === false, { message: 'USB mode off' });
  await quiesce(mock);
  assert.equal(mock.presentationActive, false);
});

test('screenShareMode auto without a live presentation shares the default source', T, async () => {
  const mock = await bootEnabled({ edit: replaceIn("screenShareMode: 'standard',", "screenShareMode: 'auto',") });
  const start = mock.commandsOf('presentation start');
  assert.equal(start.length, 1);
  assert.equal(start[0].args, undefined);
});

test('hideCustomPanels.inUsbMode hides the panel while USB mode is on', T, async () => {
  const mock = await boot({
    ...storedBoot(false),
    edit: replaceIn("inUsbMode: 'all',", "inUsbMode: ['panel_x'],")
  });
  await settle(mock);
  const visibility = (mark) => mock.commands.slice(mark)
    .filter((c) => c.key === PANEL_UPDATE && c.args?.PanelId === 'panel_x')
    .map((c) => c.args.Visibility);

  let mark = mock.commands.length;
  click(mock, ENABLE);
  await until(() => usbState(mock) === true, { message: 'USB mode on' });
  await quiesce(mock);
  assert.deepEqual(visibility(mark), ['Hidden']);

  mark = mock.commands.length;
  click(mock, DISABLE);
  await until(() => usbState(mock) === false, { message: 'USB mode off' });
  await quiesce(mock);
  assert.deepEqual(visibility(mark), ['Auto']);
});

test('a runtime language switch saves the panels in the new language', T, async () => {
  const mock = await boot(storedBoot(false));
  await settle(mock);
  mock.config.set('UserInterface Language', 'German');
  mock.emit('UserInterface Language');
  await until(
    () => mock.commandsOf(PANEL_SAVE).some((c) => c.body?.includes('Meeting am Laptop')),
    { message: 'German panel save body' }
  );
});

test('a failed first time setup clears the alert and leaves the macro not ready', T, async () => {
  const mock = await boot({
    edit: replaceIn("const version = '", "globalThis.__xapi.failCommand('macros macro save');\nconst version = '")
  });
  await until(() => hasCommand(mock, ALERT_CLEAR), { message: 'setup alert cleared' });
  await quiesce(mock);
  assert.ok(!hasCommand(mock, 'macros runtime restart'), 'no runtime restart');

  const mark = mock.commands.length;
  click(mock, ENABLE);
  await quiesce(mock);
  assert.equal(mock.commands.length, mark, 'Enable click does nothing');
});

test('an unsupported platform saves no panels and names native USB support', T, async () => {
  const mock = await boot({ ...storedBoot(false), status: { 'SystemUnit ProductPlatform': 'Desk Pro' } });
  await until(
    () => mock.logs.some((l) => l.level === 'warn' && JSON.stringify(l.args).includes('Natively')),
    { message: 'warning about native USB support' }
  );
  await quiesce(mock);
  assert.ok(!hasCommand(mock, PANEL_SAVE), 'no panel save');
});

// A transition that hangs is given up after 120 s (240 ticks of 500 ms), so the next one can run
test('a hanging transition is given up and the next one runs', T, async () => {
  const mock = await bootEnabled();
  const hold = mock.hold('presentation stop');
  const mark = timers.mark();
  click(mock, DISABLE);
  await until(() => hold.arrivals === 1, { message: 'Presentation Stop is hanging' });
  await until(
    () => mock.logs.some((l) => l.level === 'error' && JSON.stringify(l.args).includes('Disabling USB mode failed')),
    { message: 'the hanging transition was given up' }
  );
  assert.ok(timers.count(500, mark) >= 240, '120 s in ticks of 500 ms (and the 500 ms pauses of the restore)');
  assert.equal(usbState(mock), false);

  click(mock, ENABLE);
  await until(() => usbState(mock) === true, { message: 'Enable runs after the hanging transition' });
  hold.release();
});

//*****[A call is running]*****/
for (const [label, path] of [['active', 'SystemUnit State NumberOfActiveCalls'], ['in progress', 'SystemUnit State NumberOfInProgressCalls']]) {
  test(`Enable during a call that is ${label} changes nothing and says why`, T, async () => {
    const mock = await boot({ ...storedBoot(false), status: { [path]: '1' } });
    await settle(mock);
    const mark = mock.commands.length;
    const sets = mock.configLog.length;
    click(mock, ENABLE);
    await quiesce(mock);
    assert.deepEqual(alertTitles(mock, mark), ['A call is running']);
    assert.equal(mock.configLog.length, sets, 'no configuration change');
    for (const key of ['audio microphones unmute', 'presentation start']) {
      assert.ok(!mock.commands.slice(mark).some((c) => c.key === key), `no ${key}`);
    }
    //a macro that asked during the check got "on" as the answer, so the state is published again
    const states = mock.commands.slice(mark).filter((c) => c.key === 'message send').map((c) => JSON.parse(c.args.Text)).filter((m) => m.topic === 'usb-mode/state');
    assert.deepEqual(states.map((m) => m.data), [{ active: false }]);
    mock.setStatus(path, '0');
    click(mock, ENABLE);
    await until(() => usbState(mock) === true, { message: 'USB mode on after the call' });
    await quiesce(mock);
  });
}

test('the welcome prompt is taken down when USB mode ends while it is on the screen', T, async () => {
  const mock = await bootEnabled();
  const prompt = mock.commandsOf('userinterface message prompt display').at(-1).args;
  assert.equal(prompt.FeedbackId, 'prjUSB_feedback_welcome');
  click(mock, DISABLE);
  await until(() => usbState(mock) === false, { message: 'USB mode off' });
  await quiesce(mock);
  assert.deepEqual(mock.commandsOf('userinterface message prompt clear').map((c) => c.args), [{ FeedbackId: 'prjUSB_feedback_welcome' }]);
});
