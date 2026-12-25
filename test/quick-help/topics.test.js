import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { boot, cleanupAll, pagesOf, pageIds, textsOf, xmlOf, topic, logsOf, logText, withMacros, PANEL, PREFIX, LANG } from './helpers.js';
import { assertContract } from '../support/contract.js';

afterEach(cleanupAll);

const contact = { name: 'Front desk', phone: '+49 123 456', email: 'help@example.com', hours: { en: 'Mon-Fri 8-17', de: 'Mo-Fr 8-17 Uhr' } };

test('the default configuration installs the Laptop / HDMI page; the contact topic is omitted when empty', async () => {
  const run = await boot();
  // the mock has the macro USB_Mode_Version_2 but not its button, so there is no USB page
  assert.deepEqual(pagesOf(run.mock), ['Laptop / HDMI']);
  assert.deepEqual(pageIds(run.mock), ['prjQH_page_laptop']);
  assert.equal(run.mock.panelXml.size, 1);
  assert.match(xmlOf(run.mock), /<Location>HomeScreen<\/Location><Icon>Info<\/Icon><Name>Instructions<\/Name>/);
  assert.equal(logsOf(run.mock, 'warn').length, 0);
  assertContract(run.mock, { prefix: PREFIX });
});

test('built-in topics appear only for installed macros, in a fixed order, one page each', async () => {
  const run = await boot({ ...withMacros('usbmode', 'zoom', 'sip', 'report', 'reset'), macros: { ...withMacros('usbmode', 'zoom', 'sip', 'report', 'reset').macros, Other: '/* */' } });
  assert.deepEqual(pagesOf(run.mock), [
    'Meeting on my laptop', 'Join a Zoom meeting', 'Join a SIP meeting', 'Report a problem', 'After the meeting', 'Laptop / HDMI'
  ]);
  assert.deepEqual(pageIds(run.mock).slice(0, 2), ['prjQH_page_usbmode', 'prjQH_page_zoom']);
  assert.ok(textsOf(run.mock).includes('When you are done, tap \'End laptop mode\'.'));
  assertContract(run.mock, { prefix: PREFIX });

  const few = await boot(withMacros('usbmode', 'zoom'));
  assert.deepEqual(pagesOf(few.mock), ['Meeting on my laptop', 'Join a Zoom meeting', 'Laptop / HDMI']);
});

test('the macro list is read without content', async () => {
  const run = await boot();
  const gets = run.mock.commandsOf('macros macro get');
  // the storage reads its own macro with content; the listing of the names has neither Name nor Content
  assert.ok(gets.some((c) => c.args?.Name === undefined && c.args?.Content === undefined), 'the names are listed');
  assert.ok(gets.every((c) => c.args?.Content === undefined || c.args?.Name === 'Quick_Help_Storage'), 'no other content is read');
});

test('builtInTopics: false and hideTopics leave built-in topics out', async () => {
  const none = await boot({ overrides: { builtInTopics: false, topics: [topic('own')] } });
  assert.deepEqual(pagesOf(none.mock), ['Title own']);
  const hidden = await boot({ overrides: { hideTopics: ['laptop'], contact } });
  assert.deepEqual(pagesOf(hidden.mock), ['Who to call']);
});

test('no topic left: no panel is saved', async () => {
  const run = await boot({ overrides: { hideTopics: ['laptop'] } });
  assert.equal(run.mock.panelXml.size, 0);
  assert.equal(logsOf(run.mock, 'warn').length, 1);
  assert.equal(run.mock.commandsOf('userinterface extensions panel remove').length, 0);
});

test('no topic left: a panel from an earlier start is removed', async () => {
  const run = await boot({ overrides: { hideTopics: ['laptop'] }, panels: [{ PanelId: PANEL, Name: 'Instructions' }] });
  assert.equal(run.mock.commandsOf('userinterface extensions panel save').length, 0);
  assert.deepEqual(run.mock.commandsOf('userinterface extensions panel remove').map((c) => c.args), [{ PanelId: PANEL }]);
  assert.equal(run.mock.panels.has(PANEL), false);
});

test('admin topics add pages; the same id replaces a built-in one in its place', async () => {
  const run = await boot({ overrides: { topics: [topic('printer'), { ...topic('laptop'), lines: { en: ['My laptop line'], de: ['Meine Laptop-Zeile'] } }] } });
  assert.deepEqual(pagesOf(run.mock), ['Title laptop', 'Title printer']);
  assert.deepEqual(textsOf(run.mock), ['My laptop line', 'Line one of printer']);
  assertContract(run.mock, { prefix: PREFIX });
});

test('the contact topic shows only the fields that are filled in', async () => {
  const run = await boot({ overrides: { contact: { name: '', phone: '+49 1', email: '', hours: { en: '', de: '' } } } });
  assert.deepEqual(pagesOf(run.mock), ['Laptop / HDMI', 'Who to call']);
  assert.deepEqual(textsOf(run.mock).slice(-1), ['Phone: +49 1']);
  const full = await boot({ overrides: { contact } });
  assert.deepEqual(textsOf(full.mock).slice(-4), ['Contact: Front desk', 'Phone: +49 123 456', 'E-mail: help@example.com', 'Hours: Mon-Fri 8-17']);
});

test('German texts when the device speaks German; the text of the other language is the fallback', async () => {
  const run = await boot({
    config: { [LANG]: 'German' },
    overrides: { contact, topics: [{ id: 'onlyen', title: { en: 'Only English' }, lines: { en: ['English line'] } }] }
  });
  assert.deepEqual(pagesOf(run.mock), ['Laptop / HDMI', 'Wen anrufen', 'Only English']);
  assert.ok(textsOf(run.mock).includes('Ansprechpartner: Front desk'));
  assert.ok(textsOf(run.mock).includes('Erreichbar: Mo-Fr 8-17 Uhr'));
  assert.ok(textsOf(run.mock).includes('English line'));
  assert.match(xmlOf(run.mock), /<Name>Anleitung<\/Name>/);
});

test('texts can be overridden', async () => {
  const run = await boot({ overrides: { texts: { en: { panelName: 'Room help' } } } });
  assert.match(xmlOf(run.mock), /<Name>Room help<\/Name>/);
});

test('invalid ids and incomplete topics are skipped with a warning; the others stay', async () => {
  const run = await boot({
    overrides: {
      topics: [
        topic('Bad-Id'), topic('x'.repeat(21)), topic('good'), topic('good'), 'text',
        { id: 'notitle', lines: { en: ['a'] } }, { id: 'nolines', title: { en: 'T' }, lines: { en: [], de: [] } }
      ]
    }
  });
  assert.deepEqual(pagesOf(run.mock), ['Laptop / HDMI', 'Title good']);
  const warns = logsOf(run.mock, 'warn').map(logText).join('\n');
  for (const part of ['Bad-Id', 'xxxxxxxxxxxxxxxxxxxxx', 'used twice', 'must be an object', 'no title', 'no lines']) assert.match(warns, new RegExp(part));
  assert.equal(logsOf(run.mock, 'warn').length, 6);
});

test('more than 8 topics: the rest is skipped; built-in topics make room for own ones', async () => {
  const many = Array.from({ length: 10 }, (_v, i) => topic(`t${i}`));
  const run = await boot({ overrides: { topics: many } });
  assert.deepEqual(pageIds(run.mock), many.slice(0, 8).map((t) => `prjQH_page_${t.id}`));
  assert.match(logsOf(run.mock, 'warn').map(logText).join('\n'), /more than 8/);

  const mixed = await boot({ overrides: { topics: many.slice(0, 7) }, ...withMacros('usbmode', 'zoom') });
  assert.equal(pageIds(mixed.mock).length, 8);
  assert.equal(pageIds(mixed.mock)[0], 'prjQH_page_usbmode');
  assert.match(logsOf(mixed.mock, 'warn').map(logText).join('\n'), /only the first 1 built-in/);
});

test('too many or too long lines are cut, with one warning per topic', async () => {
  const lines = Array.from({ length: 10 }, (_v, i) => (i === 0 ? 'x'.repeat(250) : `Line ${i}`));
  const run = await boot({ overrides: { builtInTopics: false, topics: [{ id: 'long', title: { en: 'Long' }, lines: { en: lines } }] } });
  const texts = textsOf(run.mock);
  assert.equal(texts.length, 8);
  assert.equal(texts[0].length, 200);
  assert.equal(logsOf(run.mock, 'warn').length, 1);
});

test('text from the administrator is escaped in the XML', async () => {
  const run = await boot({ overrides: { builtInTopics: false, topics: [{ id: 'esc', title: { en: 'A <b> & C' }, lines: { en: ['x < y & z > w'] } }] } });
  assert.ok(xmlOf(run.mock).includes('<Name>A &lt;b&gt; &amp; C</Name>'));
  assert.ok(xmlOf(run.mock).includes('x &lt; y &amp; z &gt; w'));
  assert.deepEqual(pagesOf(run.mock), ['A <b> & C']);
  assert.deepEqual(textsOf(run.mock), ['x < y & z > w']);
});

test('invalid configuration values fall back with a warning', async () => {
  const run = await boot({ overrides: { location: 'Nowhere', builtInTopics: 'yes', hideTopics: 'laptop', topics: {}, webViewTarget: 'Moon', language: 'fr', texts: 'x' } });
  assert.equal(logsOf(run.mock, 'warn').length, 7);
  assert.deepEqual(pagesOf(run.mock), ['Laptop / HDMI']);
  assert.match(xmlOf(run.mock), /<Location>HomeScreen<\/Location>/);
});

test('the location can be changed', async () => {
  const run = await boot({ overrides: { location: 'ControlPanel' } });
  assert.match(xmlOf(run.mock), /<Location>ControlPanel<\/Location>/);
  assert.equal(PANEL, 'prjQH_panel');
});

test('an own topic that replaces a built-in one is not cut when the topics do not fit', async () => {
  const own = [{ ...topic('zoom'), title: { en: 'Our Zoom', de: 'Unser Zoom' } }, ...Array.from({ length: 7 }, (_v, i) => topic(`t${i}`))];
  const run = await boot({ overrides: { topics: own }, ...withMacros('usbmode', 'zoom') });
  assert.deepEqual(pageIds(run.mock).sort(), own.map((t) => `prjQH_page_${t.id}`).sort());
});
