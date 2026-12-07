import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { boot, bootWithPrelude, cleanupAll, toggle, spin, commands, shown, warnings, entryOf, advance, rowsOf, xmlOf, saves, id, W, PANEL, AUDIO_COMMANDS } from './helpers.js';

afterEach(cleanupAll);

const reject = (message) => () => Promise.reject(new Error(message));

test('a failed noise removal command is logged, the status is read again and shown', async () => {
  const run = await boot({ extraCommands: { ...AUDIO_COMMANDS, 'audio microphones noiseremoval activate': reject('refused') } });
  await toggle(run, id('NoiseRemoval'), true);
  assert.equal(shown(run.mock, id('NoiseRemoval')), 'off');
  assert.equal(shown(run.mock, W.status), 'A value could not be set');
  assert.deepEqual(warnings(run.mock), ['Setting "command:NoiseRemoval" to "On" failed, the value is read again']);
});

test('a failed equalizer update is logged, the band shows its old value and nothing is stored', async () => {
  const run = await boot({
    profile: 'codecProDualPtz', overrides: { eqEditor: { equalizerId: 3, sections: [1, 2, 3] }, settings: ['DefaultVolume'] },
    extraCommands: { ...AUDIO_COMMANDS, 'audio equalizer update': reject('refused') }
  });
  await spin(run, 'EqBass');
  await advance(run, 1000);
  assert.equal(commands(run.mock, 'audio equalizer update').length, 1);
  assert.equal(shown(run.mock, id('EqBass')), '0 dB');
  assert.equal(shown(run.mock, W.status), 'A value could not be set');
  assert.equal(entryOf(run.mock)['eq.bass'], undefined);
});

test('music mode can always be switched off, also outside a call', async () => {
  const run = await boot({ status: { 'Audio Microphones MusicMode': 'On' } });
  assert.equal(shown(run.mock, W.music), 'on');
  await toggle(run, W.music, false);
  assert.equal(commands(run.mock, 'audio microphones musicmode stop').length, 1);
  assert.equal(shown(run.mock, W.music), 'off');
});

// Records every path asked through xapi.doc in globalThis.__docPaths
const RECORD_DOCS = 'const __doc = globalThis.__xapi.doc; globalThis.__docPaths = []; globalThis.__xapi.doc = (path) => { globalThis.__docPaths.push(String(path)); return __doc(path); };';

test('a connector left out by connectors costs no doc call', async () => {
  const run = await bootWithPrelude(RECORD_DOCS, { overrides: { settings: ['MicLevel'], connectors: { Microphone: [3] } } });
  assert.deepEqual(rowsOf(run.mock, 'mics'), ['Microphone 3: Level']);
  assert.deepEqual(globalThis.__docPaths.filter((path) => path.includes('Microphone')), ['Configuration Audio Input Microphone 3 Level']);
});

test('a hanging xapi.doc: discovery stops after 60 seconds with a warning and the macro goes on with what it found', async () => {
  // the path that tells whether xapi.doc answers at all is answered, every other path hangs
  const run = await bootWithPrelude('const __doc = globalThis.__xapi.doc; globalThis.__docPaths = []; globalThis.__docTimes = {}; globalThis.__xapi.doc = (path) => { if (String(path) === "Configuration Audio DefaultVolume") return __doc(path); globalThis.__docPaths.push(String(path)); globalThis.__docTimes[String(path)] = Date.now(); return new Promise(() => {}); };');
  await advance(run, 120000);
  assert.ok(warnings(run.mock).includes('Looking for the audio settings took more than 60 seconds (xapi.doc too slow?), the panel shows what was found so far'), warnings(run.mock).join('\n'));
  assert.equal(warnings(run.mock).length, 1);
  assert.equal(globalThis.__docPaths.some((path) => /Equalizer/.test(path)), false, 'the settings after the deadline are not asked');
  // a connector setting asks its connectors at the same time: 8 doc calls within one 5 s timeout
  const levels = globalThis.__docPaths.filter((path) => /Input Microphone \d Level$/.test(path));
  assert.equal(levels.length, 8);
  assert.equal(new Set(levels.map((path) => globalThis.__docTimes[path])).size, 1, 'asked at the same time');
  assert.match(xmlOf(run.mock), /prjAUD_musicmode/, 'music mode (read from its status) was found before the deadline');
});

// xapi.doc answers "device busy" while globalThis.__docBusy is set
const BUSY_DOC = 'globalThis.__docBusy = true; const __doc = globalThis.__xapi.doc; globalThis.__xapi.doc = (path) => (globalThis.__docBusy ? Promise.reject(new Error("device busy")) : __doc(path));';

test('xapi.doc fails at the start: the panel of an earlier start stays, a warning is logged, the next try builds the panel', async () => {
  const run = await bootWithPrelude(BUSY_DOC, { panels: [{ PanelId: PANEL, Name: 'Audio' }] });
  assert.deepEqual(warnings(run.mock), ['xapi.doc does not answer, so the audio settings cannot be looked up; the panel of an earlier start is kept, they are looked up again in 5 minutes']);
  assert.ok(run.mock.panels.has(PANEL));
  assert.equal(run.mock.commandsOf('userinterface extensions panel remove').length, 0);
  assert.equal(saves(run.mock).length, 0);
  globalThis.__docBusy = false;
  await advance(run, 5 * 60000);
  assert.equal(saves(run.mock, PANEL).length, 1, 'the normal start goes on');
  assert.deepEqual(rowsOf(run.mock, 'output'), ['Default volume', 'Ring volume']);
  assert.equal(warnings(run.mock).length, 1);
});

test('xapi.doc fails for good: after 12 more tries the macro gives up and the panel stays', async () => {
  const run = await bootWithPrelude(BUSY_DOC, { panels: [{ PanelId: PANEL, Name: 'Audio' }] });
  await advance(run, 13 * 5 * 60000);
  const lines = warnings(run.mock);
  assert.equal(lines.filter((line) => /looked up again/.test(line)).length, 12);
  assert.deepEqual(lines.slice(12), ['xapi.doc still does not answer after 12 tries, Audio_Tuning stops until the next start']);
  assert.ok(run.mock.panels.has(PANEL));
  assert.equal(saves(run.mock).length, 0);
});

test('no xapi.doc: no reduced panel is saved, a warning is logged and the panel of an earlier start stays', async () => {
  const run = await bootWithPrelude('globalThis.__xapi.doc = undefined;', { panels: [{ PanelId: PANEL, Name: 'Audio' }] });
  await advance(run, 60 * 60000);
  assert.deepEqual(warnings(run.mock), ['xapi.doc is not available, so the audio settings cannot be looked up; Audio_Tuning stops until the next start, the panel of an earlier start is kept']);
  assert.ok(run.mock.panels.has(PANEL));
  assert.equal(run.mock.commandsOf('userinterface extensions panel remove').length, 0);
  assert.equal(saves(run.mock).length, 0);
});

test('a xapi.doc that answers nothing: no panel is built or removed, the lookup is tried again', async () => {
  const run = await bootWithPrelude('globalThis.__xapi.doc = () => new Promise(() => {});', { panels: [{ PanelId: PANEL, Name: 'Audio' }] });
  await advance(run, 5 * 60000 + 10000);
  assert.equal(warnings(run.mock).filter((line) => /looked up again/.test(line)).length, 2);
  assert.ok(run.mock.panels.has(PANEL));
  assert.equal(run.mock.commandsOf('userinterface extensions panel remove').length, 0);
  assert.equal(saves(run.mock).length, 0);
});

test('validation: connector numbers with a leading zero and equalizer sections that repeat are rejected', async () => {
  const run = await boot({ overrides: { connectors: { Microphone: ['02'], USBC: [1] }, connectorNames: { 'Microphone.02': 'x', 'OutputHDMI.1': 'Beamer' }, eqEditor: { equalizerId: 1, sections: [1, 1, 2] } } });
  assert.deepEqual(warnings(run.mock), [
    'connectors.Microphone must be a list of connector numbers (1 to 16), every connector that is found is used',
    "connectorNames.Microphone.02 must be named like 'Microphone.2' and be a text or { en, de }, it is ignored",
    'eqEditor must be { equalizerId: 0 to 8, sections: three different numbers from 1 to 6 }, the equalizer editor is off'
  ]);
  assert.ok(rowsOf(run.mock, 'mics').includes('Microphone 2: Level'));
});
