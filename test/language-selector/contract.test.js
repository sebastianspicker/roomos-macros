import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { boot, restart, advance, cleanupAll, tap, pageOpened, pageClosed, saves, panelName, PREFIX, PAGE } from './helpers.js';
import { PROFILES } from '../support/macro-harness.js';
import { assertContract, assertNoPanelResave } from '../support/contract.js';

afterEach(cleanupAll);

// The default configuration is covered by test/collection/contract.test.js; this is the variant with the optional features on
const OVERRIDES = {
  languages: ['German', 'English', 'French', 'Spanish', 'Italian', 'Norwegian'],
  location: 'HomeScreenAndCallControls',
  icon: 'Info',
  confirm: true,
  closeAfterSelect: false,
  defaultLanguage: 'German',
  revert: { onStandby: true, onHalfwake: true, onCallEnd: true, afterMinutes: 5 }
};

for (const profile of Object.keys(PROFILES)) {
  test(`the confirm and revert variant keeps the contract on ${profile}; a restart does not save the panel again`, async () => {
    const first = await boot({ overrides: OVERRIDES, profile });
    await tap(first, 'French');
    pageOpened(first.mock, PAGE);
    first.mock.setStatus('Standby State', 'Halfwake');
    await advance(first, 6 * 60000);
    assertContract(first.mock, { prefix: PREFIX });
    assert.equal(first.mock.getConfig('UserInterface Language'), 'German', 'the revert went back to the default');
    // the panel is open, so the new texts wait for the page to close
    assert.equal(panelName(first.mock), 'Language / Sprache');
    pageClosed(first.mock, PAGE);
    await advance(first);
    assert.equal(panelName(first.mock), 'Sprache / Language', 'the saved panel has the texts of the current language');
    assert.ok(first.mock.panelXml.get('prjLANG_panel').includes('Deutsch'));
    assertContract(first.mock, { prefix: PREFIX });

    const second = await restart(first);
    await advance(second, 5000);
    assertContract(second.mock, { prefix: PREFIX });
    assertNoPanelResave(first.mock, second.mock);
    assert.equal(saves(second.mock).length, 0);
  });
}
