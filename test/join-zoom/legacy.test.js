import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { boot, restart, cleanupAll, tap, choose, W, FB, entryOf, widgetValue, logs, logDump } from './helpers.js';
import { OFF } from './flow.js';

// helpers.js comes first: it registers the loader that maps 'xapi' to the mock
const { decodeBase64, readLegacyRoom } = await import('../../macros/join-zoom/legacy.js');
const { LEGACY_KEYS, LEGACY_PANEL_IDS, LEGACY_SCRIPT_NAME } = await import('../../macros/join-zoom/constants.js');

afterEach(cleanupAll);

const b64 = (text) => Buffer.from(text, 'latin1').toString('base64');
const PERSONAL = { ...OFF, personal: { enabled: true } };
const JOIN_WEBEX = 'UserInterface Features Call JoinWebex';

function legacyStorage({ script = LEGACY_SCRIPT_NAME, meetingId = '98765432101', passcode = '424242', hostKey = '13579246' } = {}) {
  const info = {};
  if (meetingId !== undefined) info[LEGACY_KEYS.meetingId] = b64(meetingId);
  if (passcode !== undefined) info[LEGACY_KEYS.passcode] = b64(passcode);
  if (hostKey !== undefined) info[LEGACY_KEYS.hostKey] = b64(hostKey);
  return `var memory = ${JSON.stringify({ './_$Info': 'Memory storage', [script]: { [LEGACY_KEYS.info]: info } }, null, 4)}`;
}
const saves = (mock, name) => mock.commandsOf('macros macro save').filter((c) => c.args?.Name === name);

//*****[Pure]***************************/
test('the keys of the legacy entry are the base64 of PMIInfo, MeetingId, Passcode and HostKey', () => {
  assert.deepEqual(LEGACY_KEYS, { info: b64('PMIInfo'), meetingId: b64('MeetingId'), passcode: b64('Passcode'), hostKey: b64('HostKey') });
  assert.equal(LEGACY_KEYS.info, 'UE1JSW5mbw==');
});

test('decodeBase64 decodes like atob and refuses what is no base64', () => {
  for (const text of ['', 'a', 'ab', 'abc', '98765432101', 'Zoom: ä'.replace('ä', 'a'), 'PMIInfo']) {
    assert.equal(decodeBase64(b64(text)), text, text);
  }
  assert.equal(decodeBase64('UE1JSW5mbw'), 'PMIInfo', 'padding is optional');
  assert.equal(decodeBase64('not base64!'), undefined);
  assert.equal(decodeBase64('A'), undefined);
  assert.equal(decodeBase64('ab=c'), undefined);
  assert.equal(decodeBase64(undefined), undefined);
  assert.equal(decodeBase64(42), undefined);
  assert.equal(decodeBase64(null), undefined);
});

test('readLegacyRoom reads the fields of the entry of the script, base64 decoded', () => {
  const store = { [LEGACY_SCRIPT_NAME]: { [LEGACY_KEYS.info]: {
    [LEGACY_KEYS.meetingId]: b64('98765432101'), [LEGACY_KEYS.passcode]: b64('424242'), [LEGACY_KEYS.hostKey]: b64('13579246')
  } } };
  assert.deepEqual(readLegacyRoom(store, LEGACY_SCRIPT_NAME), { meetingId: '98765432101', passcode: '424242', hostKey: '13579246' });
  assert.equal(readLegacyRoom(store, 'Other_Name'), undefined);
});

test('readLegacyRoom: missing and broken parts give empty fields or undefined', () => {
  assert.equal(readLegacyRoom(undefined, 'x'), undefined);
  assert.equal(readLegacyRoom([], 'x'), undefined);
  assert.equal(readLegacyRoom({ x: 'text' }, 'x'), undefined);
  assert.equal(readLegacyRoom({ x: {} }, 'x'), undefined);
  assert.equal(readLegacyRoom({ x: { [LEGACY_KEYS.info]: 'text' } }, 'x'), undefined);
  assert.deepEqual(readLegacyRoom({ x: { [LEGACY_KEYS.info]: {} } }, 'x'), { meetingId: '', passcode: '', hostKey: '' });
  assert.deepEqual(readLegacyRoom({ x: { [LEGACY_KEYS.info]: { [LEGACY_KEYS.meetingId]: '***', [LEGACY_KEYS.passcode]: 7 } } }, 'x'),
    { meetingId: '', passcode: '', hostKey: '' });
  //a script name like a property of Object must not find an inherited value
  assert.equal(readLegacyRoom({}, 'constructor'), undefined);
  assert.equal(readLegacyRoom({}, '__proto__'), undefined);
});

//*****[Migration]**********************/
test('the personal room is copied from Memory_Storage once', async () => {
  const content = legacyStorage();
  const run = await boot({ overrides: PERSONAL, macros: { Memory_Storage: content } });
  assert.deepEqual(entryOf(run.mock).personal, { meetingId: '98765432101', passcode: '424242', hostKey: '13579246' });
  assert.equal(entryOf(run.mock).migrated, 'legacy');
  assert.equal(widgetValue(run.mock, W.personalInfo), 'Meeting ID: 98765432101 · Passcode: set · Host key: set');
});

test('Memory_Storage is never written', async () => {
  const content = legacyStorage();
  const run = await boot({ overrides: PERSONAL, macros: { Memory_Storage: content } });
  assert.equal(run.mock.macros.get('Memory_Storage'), content);
  assert.deepEqual(saves(run.mock, 'Memory_Storage'), []);
  const second = await restart(run);
  assert.equal(second.mock.macros.get('Memory_Storage'), content);
  assert.deepEqual(saves(second.mock, 'Memory_Storage'), []);
});

test('the marker "migrated" prevents a second copy, also after the room was cleared', async () => {
  const run = await boot({ overrides: PERSONAL, macros: { Memory_Storage: legacyStorage() } });
  await tap(run, W.personalClear);
  await choose(run, FB.personalClear, '2');
  assert.equal(entryOf(run.mock).personal, null);
  const second = await restart(run);
  assert.equal(entryOf(second.mock).personal, null);
  assert.equal(widgetValue(second.mock, W.personalInfo), 'Meeting ID: not set · Passcode: not set · Host key: not set');
});

test('a personal room that exists is not overwritten, the marker is set', async () => {
  const run = await boot({ overrides: PERSONAL });
  await tap(run, W.storeMeetingId);
  run.mock.emit('UserInterface Message TextInput Response', { FeedbackId: 'prjZOOM_fb_p_meetingid', Text: '55555' });
  await run.clock.advance(0);
  assert.equal(entryOf(run.mock).personal.meetingId, '55555');
  //the first start could not read Memory_Storage (missing), so it set no marker and looks again
  assert.equal(entryOf(run.mock).migrated, undefined);
  run.mock.macros.set('Memory_Storage', legacyStorage());
  const second = await restart(run);
  assert.equal(entryOf(second.mock).personal.meetingId, '55555');
  assert.equal(entryOf(second.mock).migrated, 'existing');
});

test('legacyScriptName overrides the key', async () => {
  const content = legacyStorage({ script: 'My_Zoom_Main' });
  const other = await boot({ overrides: PERSONAL, macros: { Memory_Storage: content } });
  assert.equal(entryOf(other.mock).personal, undefined, 'the shipped name does not find it');
  await cleanupAll();
  const run = await boot({ overrides: { ...PERSONAL, legacyScriptName: 'My_Zoom_Main' }, macros: { Memory_Storage: content } });
  assert.equal(entryOf(run.mock).personal.meetingId, '98765432101');
});

test('invalid legacy values are dropped', async () => {
  const run = await boot({
    overrides: PERSONAL, macros: { Memory_Storage: legacyStorage({ passcode: 'abc', hostKey: '123' }) }
  });
  assert.deepEqual(entryOf(run.mock).personal, { meetingId: '98765432101', passcode: '', hostKey: '' });
});

test('an invalid legacy meeting ID migrates nothing, the marker "none" keeps Memory_Storage from being read again', async () => {
  const run = await boot({ overrides: PERSONAL, macros: { Memory_Storage: legacyStorage({ meetingId: '12' }) } });
  assert.equal(entryOf(run.mock).personal, undefined);
  assert.equal(entryOf(run.mock).migrated, 'none');
  const reads = (mock) => mock.commandsOf('macros macro get').filter((c) => c.args?.Name === 'Memory_Storage').length;
  assert.equal(reads(run.mock), 1);
  const second = await restart(run);
  assert.equal(reads(second.mock), 0);
  assert.equal(entryOf(second.mock).personal, undefined);
});

test('a Memory_Storage that cannot be read sets no marker, the next start copies the room', async () => {
  const run = await boot({ overrides: PERSONAL });
  assert.equal(entryOf(run.mock).migrated, undefined);
  run.mock.macros.set('Memory_Storage', legacyStorage());
  const second = await restart(run);
  assert.equal(entryOf(second.mock).personal.meetingId, '98765432101');
  assert.equal(entryOf(second.mock).migrated, 'legacy');
});

test('no Memory_Storage and no entry of the script are no errors', async () => {
  const none = await boot({ overrides: PERSONAL });
  assert.equal(entryOf(none.mock).personal, undefined);
  assert.equal(logs(none.mock, 'error').length, 0);
  await cleanupAll();
  const other = await boot({ overrides: PERSONAL, macros: { Memory_Storage: 'var memory = {}' } });
  assert.equal(entryOf(other.mock).personal, undefined);
  assert.equal(logs(other.mock, 'error').length, 0);
});

test('without personal.enabled nothing is migrated', async () => {
  const run = await boot({ macros: { Memory_Storage: legacyStorage() } });
  assert.equal(entryOf(run.mock).personal, undefined);
  assert.equal(entryOf(run.mock).migrated, undefined);
});

test('the secrets of the legacy room are not logged, the meeting ID not even masked', async () => {
  const run = await boot({ overrides: PERSONAL, macros: { Memory_Storage: legacyStorage() } });
  const text = logDump(run.mock);
  assert.equal(text.includes('424242') || text.includes('13579246') || text.includes('98765432101'), false);
  assert.equal(text.includes('2101') || text.includes('987'), false);
});

//*****[Legacy panels]******************/
const panelsOf = (ids) => ids.map((PanelId) => ({ PanelId, Name: PanelId }));
const mentions = (mock) => logs(mock, 'warn').filter((l) => /legacy suite/.test(JSON.stringify(l.args)));

test('one warning when any panel of the legacy suite exists, nothing is removed by default', async () => {
  const run = await boot({ panels: panelsOf(LEGACY_PANEL_IDS) });
  assert.equal(mentions(run.mock).length, 1);
  for (const id of LEGACY_PANEL_IDS) assert.ok(run.mock.panels.has(id), id);
  assert.equal(run.mock.commandsOf('userinterface extensions panel remove').length, 0);
});

test('one legacy panel is enough for the warning, and no warning without one', async () => {
  const one = await boot({ panels: panelsOf([LEGACY_PANEL_IDS[3]]) });
  assert.equal(mentions(one.mock).length, 1);
  await cleanupAll();
  const none = await boot({ panels: panelsOf(['foreign_panel']) });
  assert.equal(mentions(none.mock).length, 0);
});

test('removeLegacyPanels removes exactly the ids of the legacy suite, a foreign panel stays', async () => {
  const foreign = ['foreign_panel', 'joinZoom~4-1-2', 'jzoomTools~4-1-1', 'prjZOOM_other'];
  const run = await boot({ overrides: { removeLegacyPanels: true }, panels: panelsOf([...LEGACY_PANEL_IDS, ...foreign]) });
  for (const id of LEGACY_PANEL_IDS) assert.equal(run.mock.panels.has(id), false, id);
  for (const id of foreign) assert.ok(run.mock.panels.has(id), id);
  assert.deepEqual(run.mock.commandsOf('userinterface extensions panel remove').map((c) => c.args.PanelId).sort(), [...LEGACY_PANEL_IDS].sort());
  assert.equal(mentions(run.mock).length, 1);
  assert.equal(logs(run.mock, 'error').length, 0);
});

//*****[Join Webex]*********************/
test('joinWebexButton "keep" never writes the setting', async () => {
  const run = await boot({ config: { [JOIN_WEBEX]: 'Auto' } });
  assert.deepEqual(run.mock.configLog.filter((entry) => entry.path === JOIN_WEBEX), []);
  assert.equal(run.mock.commandsOf('userinterface extensions panel remove').length, 0);
});

test('joinWebexButton "Hidden" and "Auto" write the setting only when it differs', async () => {
  const hidden = await boot({ overrides: { joinWebexButton: 'Hidden' }, config: { [JOIN_WEBEX]: 'Auto' } });
  assert.deepEqual(hidden.mock.configLog.filter((entry) => entry.path === JOIN_WEBEX), [{ path: JOIN_WEBEX, value: 'Hidden' }]);
  const again = await restart(hidden);
  assert.deepEqual(again.mock.configLog.filter((entry) => entry.path === JOIN_WEBEX), []);
  await cleanupAll();

  const same = await boot({ overrides: { joinWebexButton: 'Hidden' }, config: { [JOIN_WEBEX]: 'Hidden' } });
  assert.deepEqual(same.mock.configLog.filter((entry) => entry.path === JOIN_WEBEX), []);
  await cleanupAll();

  const auto = await boot({ overrides: { joinWebexButton: 'Auto' }, config: { [JOIN_WEBEX]: 'Hidden' } });
  assert.deepEqual(auto.mock.configLog.filter((entry) => entry.path === JOIN_WEBEX), [{ path: JOIN_WEBEX, value: 'Auto' }]);
  await cleanupAll();

  const autoSame = await boot({ overrides: { joinWebexButton: 'Auto' }, config: { [JOIN_WEBEX]: 'Auto' } });
  assert.deepEqual(autoSame.mock.configLog.filter((entry) => entry.path === JOIN_WEBEX), []);
});
