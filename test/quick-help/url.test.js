import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { boot, cleanupAll, click, xmlOf, topic, logsOf, logText, webDisplays, webClears, WEB, PREFIX, unescape } from './helpers.js';
import { assertContract } from '../support/contract.js';

const { shortUrl } = await import('../../macros/quick-help/topics.js');

afterEach(cleanupAll);

const URL = 'https://intranet.example.com/guide?a=1&b=2';
const withGuide = (extra = {}, own = {}) => ({ builtInTopics: false, topics: [topic('doc', { url: URL, ...own })], ...extra });
// The text widgets of the saved page, in order
const textWidgets = (mock) => [...xmlOf(mock).matchAll(/<Widget><WidgetId>(prjQH_text_[^<]*)<\/WidgetId><Name>(.*?)<\/Name>/g)].map((m) => [m[1], unescape(m[2])]);

test('shortUrl strips https:// and cuts to 60 characters with …', () => {
  assert.equal(shortUrl('https://example.com/guide'), 'example.com/guide');
  assert.equal(shortUrl('HTTPS://Example.com/x'), 'Example.com/x');
  const exactly60 = `https://${'a'.repeat(60)}`;
  assert.equal(shortUrl(exactly60), 'a'.repeat(60));
  const long = `https://example.com/${'b'.repeat(80)}`;
  assert.equal(shortUrl(long).length, 60);
  assert.equal(shortUrl(long).endsWith('…'), true);
  assert.equal(shortUrl(long), `example.com/${'b'.repeat(47)}…`);
});

test('shortUrl cuts by code points: a character outside the BMP at the cut is not split', () => {
  // 58 letters, then an emoji (2 UTF-16 units) in position 59, then more text: the cut is after 59 characters
  const url = `https://${'a'.repeat(58)}😀${'b'.repeat(20)}`;
  const shown = shortUrl(url);
  assert.equal(shown, `${'a'.repeat(58)}😀…`);
  assert.equal(Array.from(shown).length, 60);
  assert.doesNotMatch(shown, /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/, 'no lone surrogate');
  // the emoji is the 60th character and fits exactly
  assert.equal(shortUrl(`https://${'a'.repeat(59)}😀`), `${'a'.repeat(59)}😀`);
  // the emoji is the 60th of 61: it is cut whole
  assert.equal(shortUrl(`https://${'a'.repeat(59)}😀b`), `${'a'.repeat(59)}…`);
});

test('showUrl (default): the address is the last text line of the page, before the buttons', async () => {
  const run = await boot({ overrides: withGuide(), ...WEB });
  assert.deepEqual(textWidgets(run.mock), [['prjQH_text_doc_1', 'Line one of doc'], ['prjQH_text_doc_url', 'intranet.example.com/guide?a=1&b=2']]);
  const xml = xmlOf(run.mock);
  assert.ok(xml.indexOf('prjQH_text_doc_url') < xml.indexOf('prjQH_guide_doc'));
  assert.equal(xml.includes('https://'), false);
  assert.equal(logsOf(run.mock, 'warn').length, 0);
  assertContract(run.mock, { prefix: PREFIX });
});

test('the address is shown also when the device has no web view, and a long one is cut', async () => {
  const long = `https://example.com/${'c'.repeat(100)}`;
  const run = await boot({ overrides: withGuide({}, { url: long }) });
  assert.doesNotMatch(xmlOf(run.mock), /prjQH_guide_doc/);
  const [, shown] = textWidgets(run.mock).at(-1);
  assert.equal(shown.length, 60);
  assert.equal(shown.endsWith('…'), true);
});

test('showUrl false: no address line; a topic without a url has none either; a wrong value falls back to true', async () => {
  const off = await boot({ overrides: withGuide({ showUrl: false }), ...WEB });
  assert.deepEqual(textWidgets(off.mock).map(([id]) => id), ['prjQH_text_doc_1']);
  assert.match(xmlOf(off.mock), /prjQH_guide_doc/);
  cleanupAll();
  const none = await boot({ overrides: { builtInTopics: false, topics: [topic('doc')] }, ...WEB });
  assert.deepEqual(textWidgets(none.mock).map(([id]) => id), ['prjQH_text_doc_1']);
  cleanupAll();
  const bad = await boot({ overrides: withGuide({ showUrl: 'yes' }), ...WEB });
  assert.ok(logsOf(bad.mock, 'warn').map(logText).some((line) => /showUrl must be true or false/.test(line)));
  assert.equal(textWidgets(bad.mock).length, 2);
});

test('a topic webViewTarget overrides the global one, for Open and Close; \'\' means the device default', async () => {
  const run = await boot({
    overrides: {
      builtInTopics: false,
      webViewTarget: 'OSD',
      topics: [topic('a', { url: URL, webViewTarget: 'Controller' }), topic('b', { url: URL, webViewTarget: '' }), topic('c', { url: URL })]
    },
    ...WEB
  });
  for (const id of ['a', 'b', 'c']) {
    await click(run, `prjQH_guide_${id}`);
    await click(run, `prjQH_close_${id}`);
  }
  assert.deepEqual(webDisplays(run.mock).map((e) => e.args), [{ Url: URL, Target: 'Controller' }, { Url: URL }, { Url: URL, Target: 'OSD' }]);
  assert.deepEqual(webClears(run.mock).map((e) => e.args), [{ Target: 'Controller' }, {}, { Target: 'OSD' }]);
  assert.equal(logsOf(run.mock, 'warn').length, 0);
});

test('an invalid topic webViewTarget is ignored with a warning, the global one is used', async () => {
  const run = await boot({ overrides: withGuide({ webViewTarget: 'OSD' }, { webViewTarget: 'Screen' }), ...WEB });
  const warnings = logsOf(run.mock, 'warn').map(logText);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /Topic \\"doc\\": webViewTarget is not valid/);
  await click(run, 'prjQH_guide_doc');
  assert.deepEqual(webDisplays(run.mock).map((e) => e.args), [{ Url: URL, Target: 'OSD' }]);
});
