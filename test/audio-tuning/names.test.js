import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { boot, cleanupAll, pagesOf, PIN } from './helpers.js';
import { KEYS } from '../../macros/audio-tuning/catalogue.js';

afterEach(cleanupAll);

// Row names are composed ('Microphone 2: Level'); together they must stay within the 30 characters of a name (test/collection/texts.test.js)
const NAME_LIMIT = 30;
const EQ_KEYS = ['MicEqualizerMode', 'MicEqualizerId', 'LineEqualizerMode', 'LineEqualizerId'];

for (const profile of ['room55', 'deskPro', 'boardPro', 'codecProDualPtz']) {
  test(`${profile}: every composed row name is at most ${NAME_LIMIT} characters in English and German`, async () => {
    const tooLong = [];
    // all settings, then the equalizer rows alone (a page shows at most 20 rows)
    for (const settings of [KEYS, EQ_KEYS]) {
      for (const language of ['English', 'German']) {
        const run = await boot({ profile, overrides: { settings, pin: PIN, eqEditor: { equalizerId: 1, sections: [1, 2, 3] } }, config: { 'UserInterface Language': language } });
        for (const { rows } of pagesOf(run.mock)) {
          tooLong.push(...rows.filter((row) => [...row].length > NAME_LIMIT).map((row) => `${language}: ${row}`));
        }
        cleanupAll();
      }
    }
    assert.deepEqual(tooLong, []);
  });
}
