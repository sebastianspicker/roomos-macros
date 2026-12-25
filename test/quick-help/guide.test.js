import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { boot, advance, cleanupAll, click, widget, xmlOf, topic, logsOf, logText, webDisplays, webClears, WEB, PREFIX } from './helpers.js';
import fs from 'node:fs';
import path from 'node:path';
import { assertContract } from '../support/contract.js';
import { variantCode } from '../support/variant.js';
import { makeTempDir, removeTempDir } from '../support/tmp.js';

afterEach(cleanupAll);

const URL = 'https://intranet.example.com/guide?a=1&b=2';
const withGuide = (extra = {}) => ({ builtInTopics: false, topics: [topic('doc', { url: URL })], ...extra });

test('the guide button appears with web view support and a valid https URL; a tap sends WebView Display with that URL', async () => {
  const run = await boot({ overrides: withGuide(), ...WEB });
  assert.match(xmlOf(run.mock), /<WidgetId>prjQH_guide_doc<\/WidgetId><Name>Open web page<\/Name>/);
  assert.match(xmlOf(run.mock), /<WidgetId>prjQH_close_doc<\/WidgetId><Name>Close web page<\/Name>/);
  await click(run, 'prjQH_guide_doc');
  assert.deepEqual(webDisplays(run.mock).map((e) => e.args), [{ Url: URL }]);
  assert.equal(logsOf(run.mock, 'warn').length, 0);
  assertContract(run.mock, { prefix: PREFIX });
});

test('the close button sends WebView Clear; the target is passed on when configured', async () => {
  const run = await boot({ overrides: withGuide({ webViewTarget: 'OSD' }), ...WEB });
  await click(run, 'prjQH_guide_doc');
  await click(run, 'prjQH_close_doc');
  assert.deepEqual(webDisplays(run.mock).map((e) => e.args), [{ Url: URL, Target: 'OSD' }]);
  assert.deepEqual(webClears(run.mock).map((e) => e.args), [{ Target: 'OSD' }]);
});

test('widget events are matched exactly: other ids and other types do nothing', async () => {
  const run = await boot({ overrides: withGuide(), ...WEB });
  for (const id of ['prjQH_guide_do', 'prjQH_guide_doc2', 'prjQH_guide_', 'guide_doc', 'prjQH_close_x']) widget(run.mock, id, 'clicked');
  widget(run.mock, 'prjQH_guide_doc', 'pressed');
  widget(run.mock, 'prjQH_guide_doc', 'released');
  await advance(run);
  assert.equal(webDisplays(run.mock).length, 0);
  assert.equal(webClears(run.mock).length, 0);
});

test('no Close button when WebView Clear does not exist', async () => {
  const run = await boot({ overrides: withGuide(), docs: { 'Command UserInterface WebView Display': {} }, config: WEB.config });
  assert.match(xmlOf(run.mock), /prjQH_guide_doc/);
  assert.doesNotMatch(xmlOf(run.mock), /prjQH_close_doc/);
});

test('no guide button without the command, with WebEngine Mode Off, or when the command cannot be probed', async () => {
  for (const options of [
    { config: { 'WebEngine Mode': 'On' } },
    { docs: WEB.docs, config: { 'WebEngine Mode': 'Off' } }
  ]) {
    const run = await boot({ overrides: withGuide(), ...options });
    assert.doesNotMatch(xmlOf(run.mock), /prjQH_guide_doc/);
    assert.match(xmlOf(run.mock), /prjQH_page_doc/);
    assert.equal(logsOf(run.mock, 'warn').length, 0);
  }
});

test('a probe that fails (xapi.doc rejects, or xapi.doc is missing) gives no guide button', async () => {
  for (const patch of ['globalThis.__xapi.doc = () => Promise.reject(new Error(\'boom\'));', 'delete globalThis.__xapi.doc;']) {
    const dir = makeTempDir('quick-help');
    try {
      const file = path.join(dir, 'Quick_Help.js');
      fs.writeFileSync(file, `${patch}\n${variantCode('Quick_Help', withGuide())}`);
      const run = await boot({ file, config: WEB.config, docs: WEB.docs });
      assert.doesNotMatch(xmlOf(run.mock), /prjQH_guide_doc/, patch);
      assert.match(xmlOf(run.mock), /prjQH_page_doc/);
      cleanupAll();
    } finally {
      removeTempDir(dir);
    }
  }
});

test('invalid URLs drop the button with a warning; the topic stays', async () => {
  const bad = ['http://example.com/a', 'ftp://example.com', 'https://exa mple.com', 'https://example.com/a b', `https://example.com/${'a'.repeat(500)}`, 'example.com', 42, 'https://'];
  const topics = bad.map((url, i) => topic(`t${i}`, { url }));
  const run = await boot({ overrides: { builtInTopics: false, topics }, ...WEB });
  assert.doesNotMatch(xmlOf(run.mock), /prjQH_guide_/);
  assert.equal((xmlOf(run.mock).match(/<PageId>/g) ?? []).length, 8);
  assert.equal(logsOf(run.mock, 'warn').length, 8);
  assert.match(logText(logsOf(run.mock, 'warn')[0]), /url is not valid/);
});

test('URLs with user information, an empty host or a port without a host are dropped', async () => {
  for (const url of ['https://@', 'https://:80/x', 'https://user:pw@host.example/', 'https://host.example:/x', 'https://host.example:80:81/x', 'https:///path']) {
    const run = await boot({ overrides: { builtInTopics: false, topics: [topic('doc', { url })] }, ...WEB });
    assert.doesNotMatch(xmlOf(run.mock), /prjQH_guide_/, url);
    assert.equal(logsOf(run.mock, 'warn').length, 1, url);
    cleanupAll();
  }
  for (const url of ['https://host.example:8443/x?a=b#c', 'https://HOST.example']) {
    const run = await boot({ overrides: { builtInTopics: false, topics: [topic('doc', { url })] }, ...WEB });
    assert.match(xmlOf(run.mock), /prjQH_guide_doc/, url);
    cleanupAll();
  }
});

test('a URL of exactly 500 characters is accepted', async () => {
  const url = `https://example.com/${'a'.repeat(500 - 20)}`;
  assert.equal(url.length, 500);
  const run = await boot({ overrides: { builtInTopics: false, topics: [topic('doc', { url })] }, ...WEB });
  assert.match(xmlOf(run.mock), /prjQH_guide_doc/);
});

test('a failing WebView Display is a warning, nothing more', async () => {
  const run = await boot({ overrides: withGuide(), ...WEB });
  run.mock.failCommand('userinterface webview display');
  await click(run, 'prjQH_guide_doc');
  assert.equal(logsOf(run.mock, 'warn').length, 1);
  assert.deepEqual(run.mock.unhandled, []);
});

test('the German buttons', async () => {
  const run = await boot({ overrides: withGuide(), config: { ...WEB.config, 'UserInterface Language': 'German' }, docs: WEB.docs });
  assert.match(xmlOf(run.mock), /<Name>Webseite öffnen<\/Name>/);
  assert.match(xmlOf(run.mock), /<Name>Webseite schließen<\/Name>/);
});
