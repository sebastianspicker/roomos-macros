import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { boot, restart, advance, cleanupAll, setValues, xmlOf, W, PREFIX, PANEL, STORAGE_NAME } from './helpers.js';
import { PROFILES } from '../support/macro-harness.js';
import { assertContract, assertNoPanelResave } from '../support/contract.js';

afterEach(cleanupAll);

const LIVE = { 'Audio Volume': '30', 'Video Selfview Mode': 'On', 'Standby State': 'Halfwake', 'Cameras SpeakerTrack Status': 'Active' };

test('a restart does not save the panel again and writes every widget again', async () => {
  const first = await boot({ status: LIVE });
  assert.equal(first.mock.commandsOf('userinterface extensions panel save').length, 1);
  const second = await restart(first);
  assertNoPanelResave(first.mock, second.mock);
  assert.equal(second.mock.commandsOf('userinterface extensions panel save').length, 0);
  for (const id of [W.volume, W.volumeText, W.selfview, W.standby, W.speakerTrack]) {
    assert.equal(setValues(second.mock, id).length, 1, `${id} is synced after the restart`);
  }
  assert.equal(second.mock.widgets.get(W.volume), '77');
  assertContract(second.mock, { prefix: PREFIX });
});

test('a restart after a change of the configuration saves the panel and writes the widgets again', async () => {
  const first = await boot({ status: LIVE });
  const second = await restart(first, { file: (await boot({ overrides: { icon: 'Home' } })).file });
  assert.equal(second.mock.commandsOf('userinterface extensions panel save').length, 1);
  assert.match(xmlOf(second.mock), /<Icon>Home<\/Icon>/);
  assert.equal(setValues(second.mock, W.volume).length, 1);
  assertContract(second.mock, { prefix: PREFIX });
});

test('the storage macro is created once, the panel hash is kept in it', async () => {
  const first = await boot();
  assert.ok(first.mock.macros.has(STORAGE_NAME));
  assert.ok(first.mock.getStore(STORAGE_NAME).Room_Control[`panelHash.${PANEL}`]);
});

for (const profile of Object.keys(PROFILES)) {
  test(`contract on ${profile}: default configuration and a variant with PIN and all rows`, async () => {
    const plain = await boot({ profile });
    assertContract(plain.mock, { prefix: PREFIX });
    const full = await boot({
      profile,
      overrides: { scenesPin: '2468', location: 'HomeScreenAndCallControls', rows: { volume: true, selfview: true, standby: true, speakerTrack: true } }
    });
    await advance(full, 5000);
    assertContract(full.mock, { prefix: PREFIX });
    const again = await restart(full);
    assertNoPanelResave(full.mock, again.mock);
    assertContract(again.mock, { prefix: PREFIX });
  });
}
