import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  boot, cleanup, until, quiesce, settle, click, usbState, storedBoot, bootEnabled, alertTitles, timers, clock, hasCommand,
  storageWith, storedUsbRoom55,
  ENABLE, DISABLE, ALERT, PRESENTING
} from './harness.js';

after(cleanup);

// The grace period is a chain of timers of 1000 ms. Here they are held: timers.step() fires one tick and waits until
// the macro is quiet again, so the events of a test fall between two exact ticks.
const T = { timeout: 30000 };
const MISSING = 'No HDMI Input Detected';
const MISSING_SOURCE = ['No HDMI Input Detected', 'Kein HDMI-Signal erkannt'];
const SIGNAL_2 = 'Video Input Connector 2 SignalState';
const missingAlerts = (mock, mark = 0) => alertTitles(mock, mark).filter((title) => title === MISSING);
const starts = (mock, mark = 0) => mock.commands.slice(mark).filter((c) => c.key === 'presentation start');
const stops = (mock, mark = 0) => mock.commands.slice(mark).filter((c) => c.key === 'presentation stop');

const windowOpen = () => until(() => timers.waiting() === 1, { message: 'a held tick is waiting' });

async function tick(mock, count = 1) {
  for (let i = 0; i < count; i++) {
    assert.equal(await timers.step(mock), true, `tick ${i + 1} was waiting`);
  }
}

// USB mode on, the presentation running, 1000 ms timers held, then the signal drops
async function lostSignal(options = {}) {
  const mock = await bootEnabled(options);
  mock.setStatus(SIGNAL_2, 'NoSignal');
  timers.hold(1000);
  const marks = { commands: mock.commands.length, timers: timers.mark() };
  mock.stopPresentation('noSignal');
  await windowOpen(mock);
  return { mock, marks };
}

test('Presentation Start rejected at enable: USB mode waits 10 ticks, then ends with the alert', T, async () => {
  const mock = await boot(storedBoot(false));
  await settle(mock);
  mock.failCommand('presentation start');
  timers.hold(1000);
  const mark = timers.mark();
  click(mock, ENABLE);
  await until(() => usbState(mock) === true, { message: 'USB mode on' });
  await windowOpen(mock);

  await tick(mock, 9);
  assert.equal(usbState(mock), true, 'USB mode waits');
  assert.equal(missingAlerts(mock).length, 0);
  assert.equal(timers.waiting(), 1);
  await tick(mock);
  await until(() => usbState(mock) === false, { message: 'USB mode off after the last tick' });
  await until(() => missingAlerts(mock).length === 1, { message: 'missing source alert' });
  assert.equal(timers.count(1000, mark), 10, 'ten ticks of 1000 ms');
  assert.equal(starts(mock).length, 1, 'only the rejected start');
});

test('noSignal right after the presentation was started at enable: grace period, then the alert', T, async () => {
  const mock = await boot(storedBoot(false));
  await settle(mock);
  mock.setStatus(SIGNAL_2, 'NoSignal');
  timers.hold(1000);
  const mark = timers.mark();
  click(mock, ENABLE);
  await until(() => usbState(mock) === true, { message: 'USB mode on' });
  await windowOpen(mock);
  assert.equal(starts(mock).length, 1);

  await tick(mock, 9);
  assert.equal(usbState(mock), true);
  assert.equal(missingAlerts(mock).length, 0);
  await tick(mock);
  await until(() => missingAlerts(mock).length === 1, { message: 'missing source alert' });
  assert.equal(usbState(mock), false);
  assert.equal(timers.count(1000, mark), 10, 'the window was not armed twice');
  assert.equal(starts(mock).length, 1, 'no start without a signal');
});

test('the signal coming back at tick 3 restarts the presentation at once', T, async () => {
  const { mock, marks } = await lostSignal();
  await tick(mock, 2);
  assert.equal(starts(mock, marks.commands).length, 0, 'no start without a signal');
  mock.setStatus(SIGNAL_2, 'OK');
  await tick(mock);
  const restarted = starts(mock, marks.commands);
  assert.equal(restarted.length, 1);
  assert.equal(Number(restarted[0].args.ConnectorId), 2);
  assert.equal(mock.presentationActive, true);
  assert.equal(timers.waiting(), 0, 'the window ended');
  assert.equal(await timers.step(mock), false, 'no further tick');
  assert.equal(timers.count(1000, marks.timers), 4, 'three ticks plus the one requested before the Started event cancelled it');
  assert.equal(usbState(mock), true);
  assert.equal(missingAlerts(mock).length, 0);
});

test('a restart without a Started event: the next tick sees the presentation and ends the window', T, async () => {
  const { mock, marks } = await lostSignal();
  mock.suppressPresentationStarted = true;
  await tick(mock);
  mock.setStatus(SIGNAL_2, 'OK');
  await tick(mock);
  assert.equal(starts(mock, marks.commands).length, 1, 'restarted at tick 2');
  assert.equal(timers.waiting(), 1, 'the window goes on');
  await tick(mock);
  assert.equal(timers.waiting(), 0, 'tick 3 sees the presentation');
  assert.equal(starts(mock, marks.commands).length, 1, 'not started again');
  assert.equal(usbState(mock), true);
  assert.equal(missingAlerts(mock).length, 0);
});

test('a restart at the very last tick without a Started event keeps USB mode', T, async () => {
  const { mock, marks } = await lostSignal();
  mock.suppressPresentationStarted = true;
  await tick(mock, 9);
  mock.setStatus(SIGNAL_2, 'OK');
  await tick(mock);
  assert.equal(starts(mock, marks.commands).length, 1);
  assert.equal(timers.waiting(), 0);
  await quiesce(mock);
  assert.equal(usbState(mock), true);
  assert.equal(missingAlerts(mock).length, 0);
});

test('a failing restart is repeated at most every 3 ticks', T, async () => {
  const { mock, marks } = await lostSignal();
  mock.setStatus(SIGNAL_2, 'OK');
  mock.failCommand('presentation start');
  await tick(mock, 10);
  await until(() => missingAlerts(mock).length === 1, { message: 'missing source alert' });
  assert.equal(starts(mock, marks.commands).length, 3, 'ticks 1, 5 and 9');
  assert.equal(usbState(mock), false);
});

test('the connector of the window is the lost source, or the default source when it is unknown', T, async () => {
  const mock = await boot({ ...storedBoot(false), config: { 'Video Presentation DefaultSource': '3' } });
  await settle(mock);
  mock.failCommand('presentation start', undefined, { times: 1 });
  timers.hold(1000);
  click(mock, ENABLE);
  await until(() => usbState(mock) === true, { message: 'USB mode on' });
  await windowOpen(mock);
  mock.setStatus('Video Input Connector 3 SignalState', 'OK');
  mock.setStatus(SIGNAL_2, 'NoSignal');
  const mark = mock.commands.length;
  await tick(mock);
  assert.deepEqual(starts(mock, mark).map((c) => Number(c.args.ConnectorId)), [3]);
  assert.equal(usbState(mock), true);
});

test('a repeated noSignal stop keeps the deadline of the running window', T, async () => {
  const { mock, marks } = await lostSignal();
  await tick(mock, 2);
  mock.emit('PresentationPreviewStopped', { Cause: 'noSignal', LocalSource: '2' });
  await quiesce(mock);
  mock.emit('PresentationPreviewStopped', { Cause: 'noSignal', LocalSource: '2' });
  await quiesce(mock);
  assert.equal(timers.waiting(), 1, 'still one window');
  assert.equal(timers.count(1000, marks.timers), 3, 'no new window armed (3 = ticks 1 and 2 plus the pending one)');

  await tick(mock, 7);
  assert.equal(usbState(mock), true, 'tick 9 is not the end');
  await tick(mock);
  await until(() => usbState(mock) === false, { message: 'USB mode off at tick 10 counted from the first drop' });
  assert.equal(timers.count(1000, marks.timers), 10);
  assert.equal(missingAlerts(mock).length, 1);
});

test('a started presentation cancels the window', T, async () => {
  const { mock, marks } = await lostSignal();
  await tick(mock, 2);
  mock.emit('PresentationPreviewStarted', { LocalSource: '2' });
  assert.equal(timers.waiting(), 0, 'the pending tick was cancelled');
  assert.equal(await timers.step(mock), false);
  await quiesce(mock);
  assert.equal(usbState(mock), true);
  assert.equal(missingAlerts(mock).length, 0);
  assert.equal(timers.count(1000, marks.timers), 3);

  // A later drop starts a new window with the full time
  mock.emit('PresentationPreviewStopped', { Cause: 'noSignal', LocalSource: '2' });
  await windowOpen(mock);
  assert.equal(timers.count(1000, marks.timers), 4);
});

test('session guard: Disable and Enable inside the window leave the old window with nothing to do', T, async () => {
  const { mock } = await lostSignal();
  await tick(mock);
  click(mock, DISABLE);
  await until(() => usbState(mock) === false, { message: 'USB mode off' });
  await quiesce(mock);
  assert.equal(timers.waiting(), 1, 'the old window is still pending');

  // Enabled again; the presentation then disappears without any event, so only a stale window could react to it
  mock.suppressPresentationStarted = true;
  mock.setStatus(SIGNAL_2, 'OK');
  click(mock, ENABLE);
  await until(() => usbState(mock) === true, { message: 'USB mode on again' });
  await quiesce(mock);
  assert.equal(timers.waiting(), 1, 'the old window is still pending');
  mock.presentationActive = false;
  mock.presentationSource = undefined;
  mock.setStatus('Conference Presentation LocalInstance', []);
  const mark = mock.commands.length;
  const timersMark = timers.mark();

  await tick(mock);
  assert.equal(timers.waiting(), 0, 'the old window ended');
  assert.equal(timers.count(1000, timersMark), 0, 'no further tick');
  assert.equal(starts(mock, mark).length, 0, 'the old window did not start a presentation');
  assert.equal(missingAlerts(mock).length, 0, 'no alert');
  assert.equal(usbState(mock), true, 'the new session is untouched');
});

test('a window ends silently when USB mode was disabled meanwhile', T, async () => {
  const { mock } = await lostSignal();
  await tick(mock);
  click(mock, DISABLE);
  await until(() => usbState(mock) === false, { message: 'USB mode off' });
  await quiesce(mock);
  await tick(mock);
  assert.equal(timers.waiting(), 0);
  assert.equal(missingAlerts(mock).length, 0);
});

// ---- other stop causes ----

test('a stop for another cause with the presentation back a second later keeps USB mode', T, async () => {
  const mock = await bootEnabled();
  timers.hold(1000);
  const mark = mock.commands.length;
  mock.emit('PresentationPreviewStopped', { Cause: 'userRequested', LocalSource: '2' });
  await windowOpen(mock);
  assert.equal(mock.presentationActive, true, 'a presentation is running');
  await tick(mock);
  await quiesce(mock);
  assert.equal(usbState(mock), true);
  assert.equal(missingAlerts(mock).length, 0);
  assert.equal(stops(mock, mark).length, 0, 'USB mode was not ended');
});

test('a stop for another cause without a presentation a second later ends USB mode, without the alert', T, async () => {
  const mock = await bootEnabled();
  timers.hold(1000);
  mock.stopPresentation('userRequested');
  await windowOpen(mock);
  await quiesce(mock);
  assert.equal(usbState(mock), true, 'USB mode ends only after the check');
  await tick(mock);
  await until(() => usbState(mock) === false, { message: 'USB mode off after the check' });
  await quiesce(mock);
  assert.equal(missingAlerts(mock).length, 0);
  assert.equal(mock.getConfig('Video Monitors'), 'Single', 'defaults restored');
});

test('a stop for another cause while its source has no signal gets the grace period and the alert', T, async () => {
  // The device may name a lost signal with another Cause than noSignal
  const mock = await bootEnabled();
  mock.setStatus(SIGNAL_2, 'NoSignal');
  timers.hold(1000);
  const mark = timers.mark();
  mock.stopPresentation('sourceLost');
  await windowOpen(mock);
  await tick(mock);
  await windowOpen(mock);
  assert.equal(usbState(mock), true, 'USB mode waits for the signal');
  await tick(mock, 9);
  assert.equal(usbState(mock), true);
  await tick(mock);
  await until(() => usbState(mock) === false, { message: 'USB mode off after the grace period' });
  await until(() => missingAlerts(mock).length === 1, { message: 'missing source alert' });
  assert.equal(timers.count(1000, mark), 11, 'the check of the stop plus ten ticks');
});

test('a stop for another cause while its source still has a signal ends USB mode at once, without the grace period', T, async () => {
  const mock = await bootEnabled();
  mock.setStatus(SIGNAL_2, 'OK');
  timers.hold(1000);
  const mark = timers.mark();
  mock.stopPresentation('userRequested');
  await windowOpen(mock);
  await tick(mock);
  await until(() => usbState(mock) === false, { message: 'USB mode off after the check' });
  await quiesce(mock);
  assert.equal(missingAlerts(mock).length, 0);
  assert.equal(timers.count(1000, mark), 1, 'only the check of the stop, no grace period');
});

test('a stop for another cause whose signal comes back in the grace period keeps USB mode', T, async () => {
  const mock = await bootEnabled();
  mock.setStatus(SIGNAL_2, 'NoSignal');
  timers.hold(1000);
  const mark = mock.commands.length;
  mock.stopPresentation('sourceLost');
  await windowOpen(mock);
  await tick(mock);
  await windowOpen(mock);
  mock.setStatus(SIGNAL_2, 'OK');
  await tick(mock);
  await quiesce(mock);
  assert.equal(starts(mock, mark).length, 1, 'restarted');
  assert.equal(usbState(mock), true);
  assert.equal(missingAlerts(mock).length, 0);
});

test('the presentation back after a dropout: the camera image is set again after the restart', T, async () => {
  const { mock, marks } = await lostSignal();
  mock.setStatus(SIGNAL_2, 'OK');
  await tick(mock);
  await quiesce(mock);
  const after = mock.commands.slice(marks.commands);
  const startAt = after.findIndex((c) => c.key === 'presentation start');
  const selfviewAt = after.findIndex((c, i) => i > startAt && c.key === 'video selfview set');
  assert.ok(startAt >= 0, 'restarted');
  assert.ok(selfviewAt > startAt, 'the camera image is set after the restart');
  assert.deepEqual(after[selfviewAt].args, { Mode: 'On', FullscreenMode: 'On', OnMonitorRole: 'Second' });
  assert.equal(usbState(mock), true);
});

test('the presentation back without a Started event: the tick that sees it sets the camera image again', T, async () => {
  const { mock, marks } = await lostSignal();
  mock.suppressPresentationStarted = true;
  mock.setStatus(SIGNAL_2, 'OK');
  await tick(mock);
  await tick(mock);
  await quiesce(mock);
  const after = mock.commands.slice(marks.commands);
  const startAt = after.findIndex((c) => c.key === 'presentation start');
  assert.ok(after.some((c, i) => i > startAt && c.key === 'video selfview set'), 'set again after the restart');
});

test('a Disable inside the grace period wins: the camera image is not set again afterwards', T, async () => {
  const { mock } = await lostSignal();
  click(mock, DISABLE);
  await until(() => usbState(mock) === false, { message: 'USB mode off' });
  await quiesce(mock);
  mock.setStatus(SIGNAL_2, 'OK');
  mock.emit('PresentationPreviewStarted', { LocalSource: '2' });
  await quiesce(mock);
  const last = mock.commands.filter((c) => c.key === 'video selfview set').at(-1);
  assert.equal(last.args.Mode, 'Off', 'the restored selfview is the last one');
});

test('the check of a stopped presentation ignores a newer session', T, async () => {
  const mock = await bootEnabled();
  timers.hold(1000);
  mock.stopPresentation('userRequested');
  await windowOpen(mock);
  // The check waits in the transition queue; Disable and Enable queue up behind it
  click(mock, DISABLE);
  click(mock, ENABLE);
  await quiesce(mock);
  await tick(mock);
  await until(() => usbState(mock) === true, { message: 'USB mode on again' });
  await quiesce(mock);
  assert.equal(usbState(mock), true);
  assert.equal(mock.getConfig('Video Monitors'), 'Dual');
});

// ---- the stop of the macro's own Presentation Stop ----

async function disableWithoutStopEvent() {
  const mock = await bootEnabled();
  // The stop never happens, so its event never arrives: the window of the macro's own stop stays open
  mock.failCommand('presentation stop', undefined, { times: 1 });
  click(mock, DISABLE);
  await until(() => usbState(mock) === false, { message: 'USB mode off' });
  await quiesce(mock);
  assert.equal(mock.presentationActive, true);
  click(mock, ENABLE);
  await until(() => usbState(mock) === true, { message: 'USB mode on again' });
  await quiesce(mock);
  return mock;
}

test('own-stop window: a noSignal stop inside it is the macro\'s own and ignored', T, async () => {
  const mock = await disableWithoutStopEvent();
  timers.hold(1000);
  mock.stopPresentation('noSignal');
  await quiesce(mock);
  assert.equal(timers.waiting(), 0, 'no window started');
  assert.equal(usbState(mock), true);
});

test('own-stop window: a noSignal stop after the window expired starts the grace period', T, async () => {
  const mock = await disableWithoutStopEvent();
  clock.advance(6000);
  timers.hold(1000);
  mock.stopPresentation('noSignal');
  await windowOpen(mock);
  assert.equal(usbState(mock), true);
  await tick(mock, 10);
  await until(() => missingAlerts(mock).length === 1, { message: 'missing source alert' });
  assert.equal(usbState(mock), false);
});

// ---- a presentation that was started but is not running 3 s later ----

const noPresentationAfterStart = (m) => m.after('presentation start', (self) => {
  self.presentationActive = false;
  self.presentationSource = undefined;
  self.setStatus('Conference Presentation LocalInstance', []);
});

test('enable whose Presentation Start resolved but no presentation runs (no stop event): grace period, then the alert', T, async () => {
  const mock = await boot({ ...storedBoot(false), prepare: noPresentationAfterStart });
  await settle(mock);
  mock.suppressPresentationStarted = true;
  timers.hold(1000);
  const mark = timers.mark();
  click(mock, ENABLE);
  await until(() => usbState(mock) === true, { message: 'USB mode on' });
  await windowOpen(mock);
  assert.equal(timers.count(1500, mark), 2, 'checked after two ticks of 1500 ms');
  assert.equal(starts(mock).length, 1, 'only the start of the enable');

  await tick(mock, 9);
  assert.equal(usbState(mock), true, 'USB mode waits');
  assert.equal(missingAlerts(mock).length, 0);
  await tick(mock);
  await until(() => usbState(mock) === false, { message: 'USB mode off after the last tick' });
  await until(() => missingAlerts(mock).length === 1, { message: 'missing source alert' });
  assert.equal(timers.count(1000, mark), 10, 'ten ticks of 1000 ms');
});

test('enable with a running presentation: the check finds it and nothing happens', T, async () => {
  const mock = await bootEnabled();
  await quiesce(mock);
  assert.equal(timers.count(1500), 2, 'the check ran');
  assert.equal(timers.count(1000), 0, 'no grace period');
  assert.equal(usbState(mock), true);
  assert.equal(missingAlerts(mock).length, 0);
});

test('the check after the enable does nothing when USB mode was disabled meanwhile', T, async () => {
  const mock = await boot({ ...storedBoot(false), prepare: noPresentationAfterStart });
  await settle(mock);
  mock.suppressPresentationStarted = true;
  timers.hold(1500);
  click(mock, ENABLE);
  await until(() => usbState(mock) === true, { message: 'USB mode on' });
  await until(() => timers.waiting() === 1, { message: 'the check waits' });
  click(mock, DISABLE);
  await until(() => usbState(mock) === false, { message: 'USB mode off' });
  await quiesce(mock);
  const timersMark = timers.mark();
  timers.release();
  await quiesce(mock);
  assert.equal(timers.count(1000, timersMark), 0, 'no grace period');
  assert.equal(missingAlerts(mock).length, 0, 'no alert');
  assert.equal(usbState(mock), false);
});

// ---- xAPI calls of a tick that never answer ----

//The first tick was done by the test, nine ticks are left
async function runOutWindow(mock) {
  await tick(mock, 8);
  assert.equal(usbState(mock), true, 'USB mode waits');
  await tick(mock);
  await until(() => usbState(mock) === false, { message: 'USB mode off after the last tick' });
  await until(() => missingAlerts(mock).length === 1, { message: 'missing source alert' });
}

test('a Presentation Start in a tick that never answers counts as not started, the window still ends', T, async () => {
  const { mock } = await lostSignal();
  mock.setStatus(SIGNAL_2, 'OK');
  const hold = mock.hold('presentation start');
  await tick(mock);
  assert.equal(hold.arrivals, 1, 'the start was sent');
  assert.equal(timers.waiting(), 1, 'the next tick is scheduled');
  await runOutWindow(mock);
  hold.release();
});

test('a presentation read in a tick that never answers counts as no presentation, the window still ends', T, async () => {
  const { mock } = await lostSignal();
  mock.hangStatus('Conference Presentation LocalInstance');
  await tick(mock);
  assert.equal(timers.waiting(), 1, 'the next tick is scheduled');
  await runOutWindow(mock);
});

test('a signal read in a tick that never answers counts as no signal, the window still ends', T, async () => {
  const { mock, marks } = await lostSignal();
  mock.hangStatus(SIGNAL_2);
  await tick(mock);
  assert.equal(timers.waiting(), 1, 'the next tick is scheduled');
  await runOutWindow(mock);
  assert.equal(starts(mock, marks.commands).length, 0, 'no start without a signal');
});

test('presentation stop while USB mode active', T, async () => {
  const mock = await boot(storedBoot(false));
  await settle(mock);
  click(mock, 'prjUSB_widget_disabled');
  await until(() => usbState(mock) === true, { message: 'stored state true' });
  await quiesce(mock);

  mock.stopPresentation('noSignal');
  await until(() => usbState(mock) === false, { message: 'stored state false' });
  await until(
    () => mock.commandsOf(ALERT).some((c) => c.args?.Title === 'No HDMI Input Detected'),
    { message: 'No HDMI Input Detected alert' }
  );
});

// Nothing a stop or a standby does may change the room while USB mode is off, with or without a running presentation
for (const [label, trigger] of [
  ['presentation stop (noSignal)', (mock) => mock.emit('PresentationPreviewStopped', { Cause: 'noSignal', LocalSource: '2' })],
  ['presentation stop (userRequested)', (mock) => mock.emit('PresentationPreviewStopped', { Cause: 'userRequested', LocalSource: '2' })],
  ['standby', (mock) => mock.emit('Standby State', 'Standby')]
]) {
  for (const [variant, status] of [['ready, no presentation', undefined], ['ready, presentation running', PRESENTING]]) {
    test(`${label} while USB mode inactive does nothing (${variant})`, T, async () => {
      const mock = await boot({ ...storedBoot(false), status });
      await settle(mock);
      const configMark = mock.configLog.length;
      const commandMark = mock.commands.length;

      trigger(mock);
      await quiesce(mock);

      assert.equal(mock.configLog.length, configMark, 'no configuration change');
      assert.deepEqual(mock.commands.slice(commandMark).map((c) => c.key), [], 'no xAPI command');
      assert.equal(usbState(mock), false);
    });
  }
}

test('disabling USB mode stops the presentation without the missing source alert', T, async () => {
  const mock = await boot({ macros: { USB_Mode_Storage: storageWith({ usb: storedUsbRoom55(false) }) } });
  await settle(mock);
  click(mock, 'prjUSB_widget_disabled');
  await until(() => usbState(mock) === true, { message: 'USB mode on' });
  await quiesce(mock);

  click(mock, 'prjUSB_widget_enabled');
  await until(() => usbState(mock) === false, { message: 'USB mode off' });
  await quiesce(mock);
  assert.ok(hasCommand(mock, 'presentation stop'), 'presentation stopped');
  assert.ok(!mock.commandsOf(ALERT).some((c) => MISSING_SOURCE.includes(c.args?.Title)), 'no missing source alert');
});
