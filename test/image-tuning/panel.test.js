import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  boot, restart, bootWithPrelude, cleanupAll, toggle, click, spin, open, writes, shown, saves, xmlOf, hasWidget, rowNames, warnings, errors,
  pageClosed, advance, setValues, panelClicked, pageOpened, W, P, PANEL, PAGE_IMAGE, PAGE_LOOKS, PREFIX, userApply
} from './helpers.js';
import { assertContract } from '../support/contract.js';

afterEach(cleanupAll);

test('the panel is saved only when its XML changes', async () => {
  const first = await boot();
  assert.equal(saves(first.mock, PANEL).length, 1);
  const second = await restart(first);
  assert.equal(saves(second.mock, PANEL).length, 0);
  assert.equal(shown(second.mock, W.brightness), '1');
  const third = await restart(second, { overrides: { settings: ['Gamma'] } });
  assert.equal(saves(third.mock, PANEL).length, 1);
  assert.deepEqual(rowNames(third.mock).slice(0, 1), ['Gamma']);
});

test('German texts, and a language change while a page is open saves the panel after it is closed', async () => {
  const run = await boot({ config: { 'UserInterface Language': 'German' } });
  assert.deepEqual(rowNames(run.mock), ['Helligkeit', 'Weißabgleich', 'Gamma', 'Gegenlichtausgleich', 'Speicher 1', 'Speicher 2', 'Speicher 3', 'Ursprüngliche Werte']);
  assert.match(xmlOf(run.mock), /<Name>Bild<\/Name>/);
  assert.match(xmlOf(run.mock), /<Name>Eigene Werte<\/Name>/);
  await open(run, PAGE_IMAGE);
  await run.mock.config.set('UserInterface Language', 'English');
  await advance(run, 100);
  assert.equal(saves(run.mock, PANEL).length, 1, 'not while the page is open');
  pageClosed(run.mock, PAGE_IMAGE);
  await advance(run, 1100);
  assert.equal(saves(run.mock, PANEL).length, 2);
  assert.match(xmlOf(run.mock), /<Name>Brightness<\/Name>/);
  assert.equal(shown(run.mock, W.brightness), '1', 'the values are sent again after the save');
  assertContract(run.mock, { prefix: PREFIX });
});

test('configuration: wrong values fall back to the defaults with a warning', async () => {
  const { mock } = await boot({
    overrides: {
      location: 'Nowhere', icon: 'no icon!', settings: ['Gamma', 'Sharpness', 'Gamma', 'Backlight'], cameras: ['x', 1.5], paths: { Focus: 'Cameras Camera {n} Focus', Gamma: 'bad;path' },
      looks: 'none', userLooks: 9, resetOnStandby: 'yes', language: 'fr', texts: 'none', extra: 1
    }
  });
  assert.deepEqual(warnings(mock), [
    'extra is not an option of Image_Tuning, it is ignored',
    "location \"Nowhere\" is not valid, 'ControlPanel' is used",
    "icon \"no icon!\" is not valid, 'Lightbulb' is used",
    'settings: "Sharpness" is not a setting of Image_Tuning, it is ignored',
    'cameras: "x" is not a camera id, it is ignored',
    'cameras: 1.5 is not a camera id, it is ignored',
    'paths.Focus is not a setting of Image_Tuning, it is ignored',
    "paths.Gamma must be a configuration path such as 'Cameras Camera {n} Gamma Level', the path is found on the device",
    'looks must be a list, no looks of the administrator are offered',
    'userLooks must be a whole number from 0 to 6, 3 is used',
    'resetOnStandby must be true or false, true is used',
    "language \"fr\" is not valid, 'auto' is used",
    'texts must be an object, the default texts are used'
  ]);
  assert.deepEqual(rowNames(mock), ['Gamma', 'Backlight compensation', 'Memory 1', 'Memory 2', 'Memory 3', 'Original values']);
  assert.match(xmlOf(mock), /<Location>ControlPanel<\/Location>/);
  assert.deepEqual(errors(mock), []);
});

test('configuration: an empty settings list uses every setting, a camera that is not connected is skipped', async () => {
  const empty = await boot({ overrides: { settings: [] } });
  assert.deepEqual(warnings(empty.mock), ['settings is empty, all settings are used']);
  assert.ok(hasWidget(empty.mock, W.brightness));
  const missing = await boot({ overrides: { cameras: ['2'] } });
  assert.deepEqual(warnings(missing.mock), ['cameras: camera 2 is not connected, it is skipped', 'No camera is connected, the cameras are looked for again in 5 minutes']);
  assert.equal(saves(missing.mock, PANEL).length, 0);
});

test('without the storage: an error, no user looks, the baseline and black and white for this run only', async () => {
  const run = await bootWithPrelude("globalThis.__xapi.failCommand('macros macro save', new Error('no room'));", { profile: 'deskPro' });
  assert.equal(errors(run.mock).length, 1);
  assert.match(errors(run.mock)[0], /Image_Tuning_Storage is not available/);
  assert.equal(saves(run.mock, PANEL).length, 1);
  assert.equal(hasWidget(run.mock, userApply(1)), false);
  await toggle(run, W.bw, true);
  await toggle(run, W.bw, false);
  assert.deepEqual(writes(run.mock), [[P.saturation, -20], [P.saturation, 0]]);
  await spin(run, W.exposure);
  await click(run, W.reset);
  assert.deepEqual(writes(run.mock).slice(2), [[P.exposure, 1], [P.exposure, 0]]);
  assert.equal(errors(run.mock).length, 1);
});

test('a failed first panel save is tried again after a minute, no widget is written before', async () => {
  const run = await bootWithPrelude("globalThis.__xapi.failCommand('userinterface extensions panel save', undefined, { times: 1 });");
  assert.deepEqual(setValues(run.mock, W.brightness), []);
  await advance(run, 60000);
  assert.equal(saves(run.mock, PANEL).length, 2);
  assert.equal(shown(run.mock, W.brightness), '1');
});

test('a later successful save disarms the retry of a failed one: no extra save after a minute', async () => {
  const run = await bootWithPrelude("globalThis.__xapi.failCommand('userinterface extensions panel save', undefined, { times: 1 });", { config: { 'UserInterface Language': 'German' } });
  await run.mock.config.set('UserInterface Language', 'English');
  await advance(run, 10000);
  assert.equal(saves(run.mock, PANEL).length, 2);
  await advance(run, 60000);
  assert.equal(saves(run.mock, PANEL).length, 2);
});

test('a click on the panel button followed by PageOpened reads once; two opens 10 s apart read twice', async () => {
  const run = await boot();
  run.mock.failConfigGet(P.gamma);
  const reads = () => warnings(run.mock).filter((line) => line.includes(`"${P.gamma}" cannot be read`)).length;
  panelClicked(run.mock, PANEL);
  pageOpened(run.mock, PAGE_IMAGE);
  await advance(run, 100);
  assert.equal(reads(), 1);
  await advance(run, 10000);
  pageOpened(run.mock, PAGE_IMAGE);
  await advance(run, 100);
  assert.equal(reads(), 2);
});

test('switching pages (the next page opens before the old one closes) never saves the panel in between', async () => {
  const run = await boot();
  await open(run, PAGE_IMAGE);
  await run.mock.config.set('UserInterface Language', 'German');
  pageOpened(run.mock, PAGE_LOOKS);
  pageClosed(run.mock, PAGE_IMAGE);
  await advance(run, 5000);
  assert.equal(saves(run.mock, PANEL).length, 1, 'a page is still open');
  pageClosed(run.mock, PAGE_LOOKS);
  await advance(run, 1100);
  assert.equal(saves(run.mock, PANEL).length, 2);
});
