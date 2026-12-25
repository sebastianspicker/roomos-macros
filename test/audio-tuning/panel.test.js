import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { boot, restart, bootWithPrelude, panelClicked, cleanupAll, spin, saves, xmlOf, rowsOf, pagesOf, warnings, errors, shown, advance, pageOpened, pageClosed, id, page, PANEL, PREFIX } from './helpers.js';
import { assertContract, assertNoPanelResave } from '../support/contract.js';

afterEach(cleanupAll);

test('the panel is saved only when its XML changes', async () => {
  const first = await boot();
  assert.equal(saves(first.mock, PANEL).length, 1);
  const second = await restart(first);
  assert.equal(saves(second.mock, PANEL).length, 0);
  assertNoPanelResave(first.mock, second.mock);
  assert.equal(shown(second.mock, id('MicLevel.2')), '14 dB');
  const third = await restart(second, { overrides: { settings: ['RingVolume'] } });
  assert.equal(saves(third.mock, PANEL).length, 1);
  assert.deepEqual(pagesOf(third.mock).map((p) => p.id), [page('output'), page('looks')]);
});

test('German texts, and a language change while a page is open saves the panel after it is closed', async () => {
  const run = await boot({ config: { 'UserInterface Language': 'German' } });
  assert.deepEqual(pagesOf(run.mock).map((p) => p.name), ['Ausgabe', 'Mikrofone', 'Eingänge', 'Eigene Werte']);
  assert.deepEqual(rowsOf(run.mock, 'output'), ['Standardlautstärke', 'Klingeltonlautstärke']);
  assert.deepEqual(rowsOf(run.mock, 'mics').slice(-4), ['Mikrofon 3: Enthallung', 'USB-Mikrofon 1: Pegel', 'Geräuschentfernung', 'Musikmodus']);
  assert.ok(rowsOf(run.mock, 'mics').includes('Mikrofon 2: Rauschfilter'));
  assert.deepEqual(rowsOf(run.mock, 'looks'), ['Speicher 1', 'Speicher 2', 'Speicher 3', 'Ursprüngliche Werte']);
  pageOpened(run.mock, page('mics'));
  await advance(run, 100);
  await run.mock.config.set('UserInterface Language', 'English');
  await advance(run, 100);
  assert.equal(saves(run.mock, PANEL).length, 1, 'not while the page is open');
  pageClosed(run.mock, page('mics'));
  await advance(run, 500);
  assert.equal(saves(run.mock, PANEL).length, 1, 'not within a second of closing (the user may be switching pages)');
  await advance(run, 600);
  assert.equal(saves(run.mock, PANEL).length, 2);
  assert.match(xmlOf(run.mock), /<Name>Microphones<\/Name>/);
  assert.equal(shown(run.mock, id('DefaultVolume')), '50', 'the values are sent again after the save');
  assertContract(run.mock, { prefix: PREFIX });
});

test('at most 20 rows per page: the rest is left out with one warning', async () => {
  const run = await boot({ profile: 'codecProDualPtz', overrides: { eqEditor: { equalizerId: 1, sections: [1, 2, 3] } } });
  assert.equal(rowsOf(run.mock, 'eq').length, 20);
  assert.deepEqual(rowsOf(run.mock, 'eq').slice(0, 3), ['Bass', 'Presence', 'Treble']);
  assert.equal(rowsOf(run.mock, 'eq').includes('Line out 1: EQ number'), false);
  assert.deepEqual(warnings(run.mock), ['The page eq has 21 rows, only the first 20 are shown (fewer settings or connectors in the configuration)']);
  await run.mock.config.set('UserInterface Language', 'German');
  await advance(run, 100);
  assert.equal(warnings(run.mock).length, 1, 'warned once');
});

test('configuration: wrong values fall back to the defaults with a warning', async () => {
  const { mock } = await boot({
    overrides: {
      location: 'Nowhere', icon: 'no icon!', settings: ['DefaultVolume', 'Loudness', 'DefaultVolume', 'MicLevel'], unlockMinutes: 61, maxConnectors: 0,
      connectors: { Microphone: ['x'], Speaker: [1], HDMI: 2 }, connectorNames: { 'Microphone.2': 5, Mic2: 'x' }, eqEditor: { equalizerId: 9 },
      looks: 'none', userLooks: 9, resetOnStandby: 'yes', language: 'fr', texts: 'none', extra: 1
    }
  });
  assert.deepEqual(warnings(mock), [
    'extra is not an option of Audio_Tuning, it is ignored',
    "location \"Nowhere\" is not valid, 'ControlPanel' is used",
    "icon \"no icon!\" is not valid, 'Media' is used",
    'settings: "Loudness" is not a setting of Audio_Tuning, it is ignored',
    'unlockMinutes must be a whole number from 0 to 60, 5 is used',
    'maxConnectors must be a whole number from 1 to 16, 8 is used',
    'userLooks must be a whole number from 0 to 6, 3 is used',
    'connectors.Microphone must be a list of connector numbers (1 to 16), every connector that is found is used',
    'connectors.HDMI must be a list of connector numbers (1 to 16), every connector that is found is used',
    'connectors.Speaker is not a connector type of Audio_Tuning, it is ignored',
    "connectorNames.Microphone.2 must be named like 'Microphone.2' and be a text or { en, de }, it is ignored",
    "connectorNames.Mic2 must be named like 'Microphone.2' and be a text or { en, de }, it is ignored",
    'eqEditor must be { equalizerId: 0 to 8, sections: three different numbers from 1 to 6 }, the equalizer editor is off',
    'looks must be a list, no looks of the administrator are offered',
    'resetOnStandby must be true or false, true is used',
    "language \"fr\" is not valid, 'auto' is used",
    'texts must be an object, the default texts are used'
  ]);
  assert.deepEqual(errors(mock), []);
  assert.match(xmlOf(mock), /<Icon>Media<\/Icon>/);
  assert.deepEqual(rowsOf(mock, 'mics'), ['Microphone 2: Level', 'Microphone 3: Level']);
  assert.deepEqual(rowsOf(mock, 'output'), ['Default volume']);
});

test('an icon and a location of the configuration are used', async () => {
  const { mock } = await boot({ overrides: { icon: 'Microphone', location: 'HomeScreen' } });
  assert.match(xmlOf(mock), /<Icon>Microphone<\/Icon>/);
  assert.match(xmlOf(mock), /<Location>HomeScreen<\/Location>/);
  await spin({ mock, clock: mock.clock }, 'DefaultVolume');
  assert.deepEqual(warnings(mock), []);
});

test('a failed first panel save is tried again after a minute, no widget is written before', async () => {
  const run = await bootWithPrelude("globalThis.__xapi.failCommand('userinterface extensions panel save', undefined, { times: 1 });");
  assert.deepEqual(run.mock.commandsOf('userinterface extensions widget setvalue'), []);
  await advance(run, 60000);
  assert.equal(saves(run.mock, PANEL).length, 2);
  assert.equal(shown(run.mock, id('DefaultVolume')), '50');
});

test('a click on the panel button followed by PageOpened reads once; two opens 10 s apart read twice', async () => {
  const run = await boot();
  run.mock.failConfigGet('Audio DefaultVolume');
  const reads = () => warnings(run.mock).filter((line) => line.includes('"Audio DefaultVolume" cannot be read')).length;
  panelClicked(run.mock, PANEL);
  pageOpened(run.mock, page('output'));
  await advance(run, 100);
  assert.equal(reads(), 1);
  await advance(run, 10000);
  pageOpened(run.mock, page('output'));
  await advance(run, 100);
  assert.equal(reads(), 2);
});
