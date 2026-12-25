import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { boot, restart, advance, cleanupAll, press, xmlOf, alerts, logs, W, PREFIX } from './helpers.js';
import { widget, textInput } from '../support/macro-harness.js';
import { assertContract } from '../support/contract.js';

afterEach(cleanupAll);

const CALLS = 'SystemUnit State NumberOfActiveCalls';
const SHARING = 'Conference Presentation LocalInstance';

const pressEnd = async (run) => {
  widget(run.mock, W.sceneEnd, 'clicked', '');
  await advance(run, 500);
};
const MINUTE = 60000;

const LECTURE = {
  id: 'lecture', name: { en: 'Lecture', de: 'Vorlesung' }, volume: 60, doNotDisturb: true,
  presentation: { connector: 2, sendToRemote: true }, shareReminderMinutes: 2, endButton: true
};
const OTHER = { id: 'other', name: { en: 'Other' }, volume: 40 };
//A lecture that does not share by itself, so the reminder is the only thing that happens
const QUIET = { id: 'quiet', name: { en: 'Quiet' }, volume: 30, shareReminderMinutes: 2, endButton: true };

const requests = (mock) => mock.recordsOf('message send').map((r) => JSON.parse(r.args.Text)).filter((m) => m.topic === 'room-reset/request');

// --- Validation ---------------------------------------------------------------------------------------------------------
test('wrong lecture keys are dropped with a warning, the scene stays', async () => {
  const bad = {
    id: 'a', name: { en: 'A' }, volume: 30, presentation: { connector: 9 }, shareReminderMinutes: 31, endButton: 'yes'
  };
  const more = { id: 'b', name: { en: 'B' }, volume: 30, presentation: { connector: 2, sendToRemote: 'yes' }, shareReminderMinutes: 1.5 };
  const third = { id: 'c', name: { en: 'C' }, volume: 30, presentation: { connector: '2' }, shareReminderMinutes: -1 };
  const fourth = { id: 'd', name: { en: 'D' }, volume: 30, presentation: { connector: 0 } };
  const run = await boot({ overrides: { scenes: [bad, more, third, fourth] } });
  assert.equal(logs(run.mock, 'warn').length, 3 + 2 + 2 + 1);
  assert.equal(xmlOf(run.mock).includes(W.sceneEnd), false, 'endButton was dropped, so there is no End button');
  for (const id of ['a', 'b', 'c', 'd']) await press(run, id);
  assert.equal(run.mock.commandsOf('presentation start').length, 0);
  assert.equal(run.mock.commandsOf('audio volume set').length, 4);
  assertContract(run.mock, { prefix: PREFIX, allowLogs: ['warn: '] });
});

test('a scene with only reminder or End button has no setting and is skipped', async () => {
  const run = await boot({ overrides: { scenes: [{ id: 'x', name: { en: 'X' }, endButton: true, shareReminderMinutes: 2 }, OTHER] } });
  const xml = xmlOf(run.mock);
  assert.equal(xml.includes('<Key>x</Key>'), false);
  assert.equal(xml.includes(W.sceneEnd), false);
  assert.equal(logs(run.mock, 'warn').length, 1);
  assertContract(run.mock, { prefix: PREFIX, allowLogs: ['warn: '] });
});

// --- Presentation -------------------------------------------------------------------------------------------------------
test('a scene starts the presentation of its connector, to the far end by default', async () => {
  const scenes = [
    { id: 'p1', name: { en: 'P1' }, presentation: { connector: 2 } },
    { id: 'p2', name: { en: 'P2' }, presentation: { connector: 3, sendToRemote: true } },
    { id: 'p3', name: { en: 'P3' }, presentation: { connector: 4, sendToRemote: false } }
  ];
  const run = await boot({ overrides: { scenes } });
  for (const id of ['p1', 'p2', 'p3']) await press(run, id);
  assert.deepEqual(run.mock.commandsOf('presentation start').map((c) => c.args), [
    { ConnectorId: 2, SendingMode: 'LocalRemote' },
    { ConnectorId: 3, SendingMode: 'LocalRemote' },
    { ConnectorId: 4, SendingMode: 'LocalOnly' }
  ]);
  assert.equal(alerts(run.mock).length, 0);
});

test('the presentation comes after Do Not Disturb and before standby', async () => {
  const scene = { id: 's', name: { en: 'S' }, standby: 'halfwake', doNotDisturb: true, presentation: { connector: 2 }, volume: 20 };
  const run = await boot({ overrides: { scenes: [scene] } });
  const from = run.mock.commands.length;
  await press(run, 's');
  const order = ['audio volume set', 'conference donotdisturb activate', 'presentation start', 'standby halfwake'];
  assert.deepEqual(run.mock.commands.slice(from).map((c) => c.key).filter((key) => order.includes(key)), order);
});

test('a presentation that cannot start is listed in the alert', async () => {
  const run = await boot({ overrides: { scenes: [{ id: 's', name: { en: 'S' }, presentation: { connector: 2 }, volume: 20 }] } });
  run.mock.failCommand('presentation start');
  await press(run, 's');
  assert.equal(run.mock.commandsOf('audio volume set').length, 1);
  assert.equal(alerts(run.mock).length, 1);
  assert.match(alerts(run.mock)[0].args.Text, /Presentation/);
});

// --- Share reminder -----------------------------------------------------------------------------------------------------
test('reminder: one alert after the time, only while a call runs and nobody shares', async () => {
  const run = await boot({ overrides: { scenes: [QUIET] }, status: { [CALLS]: '1' } });
  await press(run, 'quiet');
  await advance(run, 2 * MINUTE - 1000);
  assert.equal(alerts(run.mock).length, 0, 'not before the time');
  await advance(run, 1000);
  assert.equal(alerts(run.mock).length, 1);
  assert.equal(alerts(run.mock)[0].args.Title, 'Nobody is sharing');
  assert.equal(alerts(run.mock)[0].args.Text, 'Share your screen so the remote side sees it.');
  await advance(run, 30 * MINUTE);
  assert.equal(alerts(run.mock).length, 1, 'never more than once per application');
  await press(run, 'quiet');
  await advance(run, 2 * MINUTE + 1000);
  assert.equal(alerts(run.mock).length, 2, 'a new application starts a new reminder');
  assertContract(run.mock, { prefix: PREFIX });
});

test('reminder: German texts', async () => {
  const run = await boot({ overrides: { scenes: [QUIET] }, status: { [CALLS]: '1' }, config: { 'UserInterface Language': 'German' } });
  await press(run, 'quiet');
  await advance(run, 3 * MINUTE);
  assert.equal(alerts(run.mock)[0].args.Title, 'Niemand teilt den Bildschirm');
});

test('reminder: no alert without a call', async () => {
  const run = await boot({ overrides: { scenes: [QUIET] }, status: { [CALLS]: '0' } });
  await press(run, 'quiet');
  await advance(run, 5 * MINUTE);
  assert.equal(alerts(run.mock).length, 0);
});

test('reminder: shareReminderMinutes 0 is off', async () => {
  const run = await boot({ overrides: { scenes: [{ ...QUIET, shareReminderMinutes: 0 }] }, status: { [CALLS]: '1' } });
  await press(run, 'quiet');
  await advance(run, 40 * MINUTE);
  assert.equal(alerts(run.mock).length, 0);
});

test('reminder: cancelled when somebody shares', async () => {
  const run = await boot({ overrides: { scenes: [QUIET] }, status: { [CALLS]: '1' } });
  await press(run, 'quiet');
  await advance(run, MINUTE);
  run.mock.setStatus(SHARING, [{ id: '1', Source: '2' }]);
  await advance(run, 500);
  run.mock.setStatus(SHARING, []);
  await advance(run, 5 * MINUTE);
  assert.equal(alerts(run.mock).length, 0);
});

test('reminder: no alert when somebody shares at the time', async () => {
  const run = await boot({ overrides: { scenes: [QUIET] }, status: { [CALLS]: '1', [SHARING]: [{ id: '1', Source: '2' }] } });
  await press(run, 'quiet');
  await advance(run, 5 * MINUTE);
  assert.equal(alerts(run.mock).length, 0);
});

test('reminder: the presentation of the scene itself needs no reminder', async () => {
  const run = await boot({ overrides: { scenes: [LECTURE] }, status: { [CALLS]: '1' } });
  await press(run, 'lecture');
  await advance(run, 5 * MINUTE);
  assert.equal(alerts(run.mock).length, 0);
});

test('reminder: cancelled when the call ends', async () => {
  const run = await boot({ overrides: { scenes: [QUIET] }, status: { [CALLS]: '1' } });
  await press(run, 'quiet');
  await advance(run, MINUTE);
  run.mock.setStatus(CALLS, '0');
  await advance(run, 500);
  run.mock.setStatus(CALLS, '1');
  await advance(run, 5 * MINUTE);
  assert.equal(alerts(run.mock).length, 0);
});

test('reminder: cancelled when the scene changes', async () => {
  const run = await boot({ overrides: { scenes: [QUIET, OTHER] }, status: { [CALLS]: '1' } });
  await press(run, 'quiet');
  await advance(run, MINUTE);
  await press(run, 'other');
  await advance(run, 5 * MINUTE);
  assert.equal(alerts(run.mock).length, 0);
});

test('reminder: cancelled by the End button', async () => {
  const run = await boot({ overrides: { scenes: [QUIET] }, status: { [CALLS]: '1' } });
  await press(run, 'quiet');
  await advance(run, MINUTE);
  await pressEnd(run);
  const before = alerts(run.mock).length;
  await advance(run, 5 * MINUTE);
  assert.equal(alerts(run.mock).length, before, 'only the alert of the End button');
  assert.ok(!alerts(run.mock).some((a) => a.args.Title === 'Nobody is sharing'));
});

// --- End button ---------------------------------------------------------------------------------------------------------
test('the End button is on the page Scenes with the name of the only scene that has one', async () => {
  const run = await boot({ overrides: { scenes: [LECTURE, OTHER] } });
  const xml = xmlOf(run.mock);
  assert.ok(xml.includes(`<WidgetId>${W.sceneEnd}</WidgetId>`));
  assert.match(xml, /<Name>End Lecture<\/Name>/);
  assertContract(run.mock, { prefix: PREFIX });
});

test('the End button is called Beenden in German, and generic when several scenes have one', async () => {
  const german = await boot({ overrides: { scenes: [LECTURE] }, config: { 'UserInterface Language': 'German' } });
  assert.match(xmlOf(german.mock), /<Name>Vorlesung beenden<\/Name>/);
  await cleanupAll();
  const two = await boot({ overrides: { scenes: [LECTURE, QUIET] } });
  assert.match(xmlOf(two.mock), /<Name>End scene<\/Name>/);
});

test('without a scene that has endButton there is no End button', async () => {
  const run = await boot({ overrides: { scenes: [OTHER] } });
  assert.equal(xmlOf(run.mock).includes(W.sceneEnd), false);
});

test('End: stops the presentation, ends Do Not Disturb, asks Room_Reset for a reset and shows an alert', async () => {
  const run = await boot({ overrides: { scenes: [LECTURE] } });
  await press(run, 'lecture');
  assert.equal(run.mock.getStatus('Conference DoNotDisturb'), 'Active');
  assert.equal(run.mock.presentationActive, true);
  assert.equal(requests(run.mock).length, 0);
  const alertsBefore = alerts(run.mock).length;
  await pressEnd(run);
  assert.equal(run.mock.commandsOf('presentation stop').length, 1);
  assert.equal(run.mock.commandsOf('conference donotdisturb deactivate').length, 1);
  assert.equal(run.mock.presentationActive, false);
  assert.deepEqual(requests(run.mock), [{ v: 1, from: 'Room_Control', topic: 'room-reset/request', data: { reason: 'scene-end' } }]);
  assert.equal(alerts(run.mock).length, alertsBefore + 1);
  assert.equal(alerts(run.mock).at(-1).args.Title, 'Ended: Lecture');
  assertContract(run.mock, { prefix: PREFIX });
});

test('End: Do Not Disturb is only ended when the scene turned it on', async () => {
  const scene = { id: 'q', name: { en: 'Q' }, volume: 30, endButton: true };
  const run = await boot({ overrides: { scenes: [scene] } });
  await press(run, 'q');
  await pressEnd(run);
  assert.equal(run.mock.commandsOf('conference donotdisturb deactivate').length, 0);
  assert.equal(requests(run.mock).length, 1);
});

test('End without an applied scene with endButton: a short alert and nothing else', async () => {
  const run = await boot({ overrides: { scenes: [LECTURE, OTHER] } });
  await pressEnd(run);
  assert.equal(alerts(run.mock).length, 1);
  assert.equal(alerts(run.mock)[0].args.Title, 'Nothing to end');
  assert.equal(requests(run.mock).length, 0);
  assert.equal(run.mock.commandsOf('presentation stop').length, 0);
  //a scene without endButton applied after the lecture takes the End button away
  await press(run, 'lecture');
  await press(run, 'other');
  await pressEnd(run);
  assert.equal(requests(run.mock).length, 0);
  assert.equal(alerts(run.mock).at(-1).args.Title, 'Nothing to end');
});

test('End twice: the second press ends nothing', async () => {
  const run = await boot({ overrides: { scenes: [LECTURE] } });
  await press(run, 'lecture');
  await pressEnd(run);
  await pressEnd(run);
  assert.equal(requests(run.mock).length, 1);
  assert.equal(alerts(run.mock).at(-1).args.Title, 'Nothing to end');
});

test('End needs no PIN', async () => {
  const run = await boot({ overrides: { scenes: [LECTURE], scenesPin: '4711' } });
  await press(run, 'lecture');
  textInput(run.mock, 'prjRC_pin', '4711');
  await advance(run, 1000);
  const prompts = () => run.mock.ui.filter((u) => u.kind === 'textinput display').length;
  const before = prompts();
  await pressEnd(run);
  assert.equal(prompts(), before, 'no PIN prompt');
  assert.equal(requests(run.mock).length, 1);
});

test('End after a restart of the macros ends the highlighted scene', async () => {
  const first = await boot({ overrides: { scenes: [LECTURE, OTHER] } });
  await press(first, 'lecture');
  assert.equal(first.mock.getStatus('Conference DoNotDisturb'), 'Active');
  const run = await restart(first);
  assert.equal(run.mock.widgets.get(W.scenes), 'lecture', 'the lecture state is live');
  await pressEnd(run);
  assert.equal(run.mock.commandsOf('presentation stop').length, 1);
  assert.equal(run.mock.commandsOf('conference donotdisturb deactivate').length, 1);
  assert.equal(requests(run.mock).length, 1);
  assert.equal(alerts(run.mock).at(-1).args.Title, 'Ended: Lecture');
  //not a second time
  await pressEnd(run);
  assert.equal(requests(run.mock).length, 1);
  assert.equal(alerts(run.mock).at(-1).args.Title, 'Nothing to end');
});

test('End after a restart: a highlighted scene without endButton is not ended', async () => {
  const first = await boot({ overrides: { scenes: [LECTURE, OTHER] } });
  await press(first, 'other');
  const run = await restart(first);
  await pressEnd(run);
  assert.equal(requests(run.mock).length, 0);
  assert.equal(alerts(run.mock).at(-1).args.Title, 'Nothing to end');
});

test('End after a restart: a scene without Do Not Disturb is ended once, not again by the highlight', async () => {
  const first = await boot({ overrides: { scenes: [QUIET] } });
  await press(first, 'quiet');
  const run = await restart(first);
  await pressEnd(run);
  await pressEnd(run);
  assert.equal(requests(run.mock).length, 1);
  //applying the scene again makes it endable again
  await press(run, 'quiet');
  await pressEnd(run);
  assert.equal(requests(run.mock).length, 2);
});

test('End while a scene waits for its PIN: "Please wait", nothing else', async () => {
  const run = await boot({ overrides: { scenes: [LECTURE], scenesPin: '4711' } });
  await press(run, 'lecture');
  assert.equal(run.mock.ui.filter((u) => u.kind === 'textinput display').length, 1);
  await pressEnd(run);
  assert.equal(alerts(run.mock).length, 1);
  assert.equal(alerts(run.mock)[0].args.Title, 'Please wait');
  assert.equal(requests(run.mock).length, 0);
  assert.equal(run.mock.commandsOf('presentation stop').length, 0);
  //the PIN is entered, the scene is applied, and then End works
  textInput(run.mock, 'prjRC_pin', '4711');
  await advance(run, 1000);
  await pressEnd(run);
  assert.equal(requests(run.mock).length, 1);
});

test('End while a scene is being applied: "Please wait", nothing else', async () => {
  const run = await boot({ overrides: { scenes: [LECTURE, OTHER] } });
  await press(run, 'lecture');
  const hold = run.mock.hold('audio volume set');
  await press(run, 'other');
  assert.equal(hold.arrivals > 0, true, 'the scene waits for the held command');
  await pressEnd(run);
  assert.equal(alerts(run.mock).at(-1).args.Title, 'Please wait');
  assert.equal(requests(run.mock).length, 0);
  assert.equal(run.mock.commandsOf('presentation stop').length, 0);
  hold.release();
  await advance(run, 1000);
});

test('End pressed twice while the first press waits for a command: the second is ignored', async () => {
  const run = await boot({ overrides: { scenes: [LECTURE] } });
  await press(run, 'lecture');
  const hold = run.mock.hold('presentation stop');
  await pressEnd(run);
  await pressEnd(run);
  assert.equal(requests(run.mock).length, 0, 'the first press waits');
  assert.equal(alerts(run.mock).filter((a) => a.args.Title === 'Nothing to end').length, 0, 'the second press is ignored without an alert');
  hold.release();
  await advance(run, 1000);
  assert.equal(run.mock.commandsOf('presentation stop').length, 1);
  assert.equal(requests(run.mock).length, 1);
  assert.equal(alerts(run.mock).filter((a) => a.args.Title === 'Ended: Lecture').length, 1);
});

test('End: when the request cannot be sent, the log warns and the alert does not claim a reset', async () => {
  const run = await boot({ overrides: { scenes: [LECTURE] } });
  await press(run, 'lecture');
  run.mock.failCommand('message send');
  await pressEnd(run);
  assert.equal(run.mock.commandsOf('presentation stop').length, 1, 'the rest of the End still ran');
  assert.ok(logs(run.mock, 'warn').some((l) => JSON.stringify(l.args).includes('could not be sent')));
  const alert = alerts(run.mock).at(-1).args;
  assert.equal(alert.Title, 'Ended: Lecture');
  assert.equal(alert.Text, 'The room was not reset. Please check it before you leave.');
});

// --- The state of the presentation --------------------------------------------------------------------------------------
//The first read of the presentation answers "No match on address expression" (a device without a local presentation)
const noMatchAtStart = () => {
  let done = false;
  return {
    'macros macro get': (args, body, api) => {
      if (!done) {
        done = true;
        api.mock.failStatus(SHARING, new Error('No match on address expression'));
      }
      return api.builtin('macros macro get', args, body);
    }
  };
};

test('presentation: a first read with "No match on address expression" counts as not sharing', async () => {
  const run = await boot({ overrides: { scenes: [QUIET] }, status: { [CALLS]: '1' }, extraCommands: noMatchAtStart() });
  await press(run, 'quiet');
  await advance(run, 3 * MINUTE);
  assert.equal(alerts(run.mock).length, 1);
  assert.equal(alerts(run.mock)[0].args.Title, 'Nobody is sharing');
});

test('presentation: a first read that answers null counts as not sharing', async () => {
  const run = await boot({ overrides: { scenes: [QUIET] }, status: { [CALLS]: '1', [SHARING]: null } });
  await press(run, 'quiet');
  await advance(run, 3 * MINUTE);
  assert.equal(alerts(run.mock).length, 1);
});

test('presentation: another failure of the first read keeps the state unknown, so no reminder', async () => {
  let done = false;
  const extraCommands = {
    'macros macro get': (args, body, api) => {
      if (!done) {
        done = true;
        api.mock.failStatus(SHARING, new Error('Status failed'));
      }
      return api.builtin('macros macro get', args, body);
    }
  };
  const run = await boot({ overrides: { scenes: [QUIET] }, status: { [CALLS]: '1' }, extraCommands });
  await press(run, 'quiet');
  await advance(run, 3 * MINUTE);
  assert.equal(alerts(run.mock).length, 0);
});

test('presentation: sharing stops and the re-read answers "No match": not sharing, the reminder is not suppressed', async () => {
  const run = await boot({ overrides: { scenes: [QUIET] }, status: { [CALLS]: '1', [SHARING]: [{ id: '1', Source: '2' }] } });
  run.mock.failStatus(SHARING, new Error('No match on address expression'));
  run.mock.emit(SHARING, { id: '1', ghost: true });
  await advance(run, 500);
  await press(run, 'quiet');
  await advance(run, 3 * MINUTE);
  assert.equal(alerts(run.mock).length, 1);
});

test('presentation: an event about one instance reads the whole list again', async () => {
  const run = await boot({ overrides: { scenes: [QUIET] }, status: { [CALLS]: '1' } });
  await press(run, 'quiet');
  //an object for one instance while the list is empty: the event is not trusted, the list is read
  run.mock.emit(SHARING, { id: '1', Source: '2' });
  await advance(run, MINUTE);
  await advance(run, 2 * MINUTE);
  assert.equal(alerts(run.mock).length, 1, 'the list is empty, so nobody shares');
});

test('presentation: a ghost event of a removed instance reads the list, which is empty now', async () => {
  const run = await boot({ overrides: { scenes: [QUIET] }, status: { [CALLS]: '1', [SHARING]: [{ id: '1', Source: '2' }] } });
  run.mock.setStatus(SHARING, []);
  await advance(run, 500);
  run.mock.emit(SHARING, { id: '1', ghost: true });
  await advance(run, 500);
  await press(run, 'quiet');
  await advance(run, 3 * MINUTE);
  assert.equal(alerts(run.mock).length, 1);
});

test('other event types of the End button do nothing', async () => {
  const run = await boot({ overrides: { scenes: [LECTURE] } });
  await press(run, 'lecture');
  widget(run.mock, W.sceneEnd, 'pressed', '');
  widget(run.mock, W.sceneEnd, 'released', '');
  await advance(run, 500);
  assert.equal(requests(run.mock).length, 0);
});

const LECTURE_NO_REMINDER = {
  id: 'lecture', name: { en: 'Lecture', de: 'Vorlesung' }, volume: 60, doNotDisturb: true,
  presentation: { connector: 2, sendToRemote: true }, endButton: true
};

test('End: a failed step shows a failure alert, sends no reset request and can be pressed again', async () => {
  const run = await boot({ overrides: { scenes: [LECTURE_NO_REMINDER] } });
  await press(run, 'lecture');
  run.mock.failCommand('presentation stop');
  const before = alerts(run.mock).length;
  await pressEnd(run);
  assert.equal(requests(run.mock).length, 0, 'no reset request');
  assert.equal(alerts(run.mock).length, before + 1);
  assert.equal(alerts(run.mock).at(-1).args.Title, 'Scene not ended');
  run.mock.clearFailures();
  await pressEnd(run);
  assert.equal(run.mock.commandsOf('presentation stop').length, 2, 'the second press tries again');
  assert.equal(requests(run.mock).length, 1);
  assert.equal(alerts(run.mock).at(-1).args.Title, 'Ended: Lecture');
});

test('End: a failing Do Not Disturb step is treated the same way', async () => {
  const run = await boot({ overrides: { scenes: [LECTURE_NO_REMINDER] } });
  await press(run, 'lecture');
  run.mock.failCommand('conference donotdisturb deactivate');
  await pressEnd(run);
  assert.equal(requests(run.mock).length, 0);
  assert.equal(alerts(run.mock).at(-1).args.Title, 'Scene not ended');
  run.mock.clearFailures();
  await pressEnd(run);
  assert.equal(requests(run.mock).length, 1);
});

test('reminder: a presentation that only the room sees does not count', async () => {
  const local = [{ id: '1', Source: '2', SendingMode: 'LocalOnly' }];
  const run = await boot({ overrides: { scenes: [QUIET] }, status: { [CALLS]: '1', [SHARING]: local } });
  await press(run, 'quiet');
  await advance(run, 3 * MINUTE);
  assert.equal(alerts(run.mock).length, 1);
  await press(run, 'quiet');
  run.mock.setStatus(SHARING, [{ ...local[0], SendingMode: 'LocalRemote' }]);
  await advance(run, 3 * MINUTE);
  assert.equal(alerts(run.mock).length, 1, 'the far end sees it');
});

test('End: a scene that another one without an End button replaced is not ended by the highlight', async () => {
  const run = await boot({ overrides: { scenes: [{ ...QUIET, shareReminderMinutes: 0 }, OTHER] } });
  await press(run, 'quiet');
  await press(run, 'other');
  run.mock.setStatus('Audio Volume', '30');
  await advance(run, 5000);
  await pressEnd(run);
  assert.deepEqual(requests(run.mock), []);
  assert.equal(alerts(run.mock).at(-1).args.Title, 'Nothing to end');
});
