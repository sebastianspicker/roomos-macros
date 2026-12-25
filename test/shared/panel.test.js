import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { boot, restart, settle, cleanupAll, MACRO, STORAGE_MACRO } from './helpers.js';

const { createStorage } = await import('../../macros/shared/storage.js');
const panelModule = await import('../../macros/shared/panel.js');
const { hashText } = await import('../../macros/shared/hash.js');
const { createPanelKit, installPanel, listPanelIds, removePanel } = panelModule;

// the storage logs every write with console.debug
console.debug = () => { };

afterEach(cleanupAll);

const kit = createPanelKit('tst_');
const first = (xml, tagName) => new RegExp(`<${tagName}>([\\s\\S]*?)</${tagName}>`).exec(xml)?.[1];

function demoXml(extra = '') {
  const hideNever = false;
  return kit.panel({
    id: 'tst_panel',
    name: `Demo & <Co>${extra}`,
    location: 'HomeScreenAndCallControls',
    color: '#335A9A',
    order: 3,
    pages: [kit.page({
      id: 'tst_page',
      name: 'Main',
      hideRowNames: true,
      rows: [
        kit.row({ name: 'Buttons', widgets: [kit.button({ id: 'tst_go', text: 'Go & stop' }), kit.iconButton({ id: 'tst_power', icon: 'power' })] }),
        hideNever && kit.row({ name: 'Never', widgets: [kit.toggle({ id: 'tst_never' })] }),
        kit.row({ name: 'Mode', widgets: [kit.groupButton({ id: 'tst_mode', options: [{ key: 'a', name: 'A<1>' }, { key: 'b', name: 'B' }], columns: 2 })] }),
        kit.row({ widgets: [kit.toggle({ id: 'tst_on' }), false, kit.spinner({ id: 'tst_spin' })] }),
        kit.row({ widgets: [false, undefined] }),
        kit.row({ widgets: [kit.slider({ id: 'tst_vol' }), kit.text({ id: 'tst_label', text: 'Level <ok>', fontSize: 'small', align: 'center' }), kit.dpad({ id: 'tst_pad' })] })
      ]
    })]
  });
}

test('panel XML has the structure of RoomOS 11 extensions', () => {
  const xml = demoXml();
  assert.match(xml, /^<Extensions><Version>1\.11<\/Version><Panel>.*<\/Panel><\/Extensions>$/);
  assert.equal(first(xml, 'Version'), '1.11');
  assert.equal(first(xml, 'Location'), 'HomeScreenAndCallControls');
  assert.equal(first(xml, 'PanelId'), 'tst_panel');
  assert.equal(first(xml, 'Origin'), 'local');
  assert.equal(first(xml, 'Order'), '3');
  assert.equal(first(xml, 'Color'), '#335A9A');
  assert.equal(first(xml, 'Icon'), 'Info');
  assert.equal(first(xml, 'ActivityType'), 'Custom');
  // the first Name is the one of the panel, and it is escaped
  assert.equal(first(xml, 'Name'), 'Demo &amp; &lt;Co&gt;');
  assert.equal(first(xml, 'PageId'), 'tst_page');
  assert.equal(first(xml, 'Options'), 'size=2');
  assert.match(xml, /<PageId>tst_page<\/PageId><Options>hideRowNames=1<\/Options><\/Page>/);
  assert.match(xml, /<Name>Go &amp; stop<\/Name>/);
  assert.match(xml, /<Name>Level &lt;ok&gt;<\/Name>/);
  assert.equal(xml.includes('<Co>'), false);
});

test('falsy rows and widgets are skipped, an empty row is left out', () => {
  const xml = demoXml();
  assert.equal((xml.match(/<Row>/g) || []).length, 4);
  assert.equal(xml.includes('tst_never'), false);
  assert.deepEqual([...xml.matchAll(/<WidgetId>(.*?)<\/WidgetId>/g)].map(m => m[1]),
    ['tst_go', 'tst_power', 'tst_mode', 'tst_on', 'tst_spin', 'tst_vol', 'tst_label', 'tst_pad']);
});

test('widget types and options', () => {
  const widget = (xml) => ({ type: first(xml, 'Type'), options: first(xml, 'Options') });
  assert.deepEqual(widget(kit.button({ id: 'tst_a', text: 'x', size: 4 })), { type: 'Button', options: 'size=4' });
  assert.deepEqual(widget(kit.iconButton({ id: 'tst_a', icon: 'power' })), { type: 'Button', options: 'size=1;icon=power' });
  assert.deepEqual(widget(kit.toggle({ id: 'tst_a' })), { type: 'ToggleButton', options: 'size=1' });
  assert.deepEqual(widget(kit.slider({ id: 'tst_a' })), { type: 'Slider', options: 'size=4' });
  assert.deepEqual(widget(kit.spinner({ id: 'tst_a' })), { type: 'Spinner', options: 'size=2;style=horizontal' });
  assert.deepEqual(widget(kit.spinner({ id: 'tst_a', style: 'vertical' })), { type: 'Spinner', options: 'size=2;style=vertical' });
  assert.deepEqual(widget(kit.dpad({ id: 'tst_a' })), { type: 'DirectionalPad', options: 'size=3' });
  assert.deepEqual(widget(kit.text({ id: 'tst_a', text: 't', fontSize: 'small', align: 'right' })), { type: 'Text', options: 'size=4;fontSize=small;align=right' });
});

test('a group button has a ValueSpace with Key and Name', () => {
  const xml = kit.groupButton({ id: 'tst_mode', options: [{ key: 'a', name: 'A<1>' }, { key: 'b', name: 'B' }], columns: 2 });
  assert.equal(first(xml, 'Type'), 'GroupButton');
  assert.equal(first(xml, 'Options'), 'size=4;columns=2');
  assert.equal(first(xml, 'ValueSpace'), '<Value><Key>a</Key><Name>A&lt;1&gt;</Name></Value><Value><Key>b</Key><Name>B</Name></Value>');
});

test('a panel without pages is an action button, the location is checked', () => {
  const xml = kit.panel({ id: 'tst_btn', name: 'Press' });
  assert.equal(xml.includes('<Page>'), false);
  assert.equal(first(xml, 'Location'), 'HomeScreen');
  assert.equal(xml.includes('<Order>'), false);
  assert.equal(xml.includes('<Color>'), false);
  for (const location of ['HomeScreen', 'HomeScreenAndCallControls', 'CallControls', 'ControlPanel', 'Hidden']) {
    assert.equal(first(kit.panel({ id: 'tst_btn', name: 'x', location }), 'Location'), location);
  }
  assert.throws(() => kit.panel({ id: 'tst_btn', name: 'x', location: 'Nowhere' }), /location/);
});

test('ids must start with the prefix and use only safe characters', () => {
  assert.throws(() => kit.button({ id: 'other_go', text: 'x' }), /does not start with "tst_"/);
  assert.throws(() => kit.panel({ id: 'x_panel', name: 'x' }), /tst_/);
  assert.throws(() => kit.page({ id: 'p', name: 'x' }), /tst_/);
  for (const id of ['tst_a b', 'tst_<x>', 'tst_"q"', 'tst_ä', 'tst_a.b', '', undefined]) {
    assert.throws(() => kit.slider({ id }), /Invalid id/, String(id));
  }
  assert.throws(() => createPanelKit('bad prefix'), /Invalid prefix/);
  assert.throws(() => createPanelKit(''), /Invalid prefix/);
});

test('hashText is FNV-1a 32 bit', () => {
  assert.equal(hashText(''), '811c9dc5');
  assert.equal(hashText('a'), 'e40c292c');
  assert.equal(hashText('foobar'), 'bf9cf968');
  assert.notEqual(hashText('<a>'), hashText('<b>'));
});

async function storageOf() {
  const storage = createStorage({ storageMacro: STORAGE_MACRO, template: 'var memory = {}', localScript: MACRO });
  await storage.memoryInit();
  return storage;
}
const saves = (mock) => mock.commandsOf('userinterface extensions panel save');

test('installPanel saves a missing panel once and stores the hash', async () => {
  const { mock } = await boot();
  const storage = await storageOf();
  const xml = demoXml();
  assert.deepEqual(await installPanel({ id: 'tst_panel', xml, storage }), { saved: true, ok: true });
  assert.equal(saves(mock).length, 1);
  assert.equal(mock.panelXml.get('tst_panel'), xml);
  assert.equal(mock.getStore(STORAGE_MACRO)[MACRO]['panelHash.tst_panel'], hashText(xml));
  assert.deepEqual(await installPanel({ id: 'tst_panel', xml, storage }), { saved: false, ok: true });
  assert.equal(saves(mock).length, 1);
  assert.deepEqual(mock.unhandled, []);
});

test('installPanel does not save again after a restart, but when the XML changed', async () => {
  const run = await boot();
  const xml = demoXml();
  await installPanel({ id: 'tst_panel', xml, storage: await storageOf() });

  const again = await restart(run);
  assert.deepEqual(await installPanel({ id: 'tst_panel', xml, storage: await storageOf() }), { saved: false, ok: true });
  assert.equal(saves(again.mock).length, 0);

  const changed = demoXml(' 2');
  assert.deepEqual(await installPanel({ id: 'tst_panel', xml: changed, storage: await storageOf() }), { saved: true, ok: true });
  assert.equal(saves(again.mock).length, 1);
  assert.equal(again.mock.panelXml.get('tst_panel'), changed);

  const third = await restart(again);
  assert.deepEqual(await installPanel({ id: 'tst_panel', xml: changed, storage: await storageOf() }), { saved: false, ok: true });
  assert.equal(saves(third.mock).length, 0);
});

test('installPanel saves an existing panel again when the stored hash cannot be read', async () => {
  const { mock } = await boot();
  const xml = demoXml();
  await installPanel({ id: 'tst_panel', xml, storage: await storageOf() });
  assert.equal(saves(mock).length, 1);
  const storage = { read: () => Promise.reject(Object.assign(new Error('storage unreadable'), { code: 'STORAGE_ERROR' })), write: () => Promise.resolve() };
  const log = { warn() { }, error() { }, info() { }, debug() { } };
  assert.deepEqual(await installPanel({ id: 'tst_panel', xml, storage, log }), { saved: true, ok: true });
  assert.equal(saves(mock).length, 2);
  //a panel that is missing is saved anyway
  await removePanel('tst_panel');
  assert.deepEqual(await installPanel({ id: 'tst_panel', xml, storage, log }), { saved: true, ok: true });
});

test('installPanel saves again when the panel was removed', async () => {
  const { mock } = await boot();
  const storage = await storageOf();
  const xml = demoXml();
  await installPanel({ id: 'tst_panel', xml, storage });
  assert.equal(await removePanel('tst_panel'), true);
  assert.equal(mock.panels.has('tst_panel'), false);
  assert.deepEqual(await installPanel({ id: 'tst_panel', xml, storage }), { saved: true, ok: true });
  assert.equal(saves(mock).length, 2);
});

test('installPanel without storage saves only a missing panel', async () => {
  const { mock } = await boot();
  assert.deepEqual(await installPanel({ id: 'tst_panel', xml: demoXml() }), { saved: true, ok: true });
  assert.deepEqual(await installPanel({ id: 'tst_panel', xml: demoXml(' 2') }), { saved: false, ok: true });
  assert.equal(saves(mock).length, 1);
});

test('installPanel treats a failing storage as an unknown hash (the panel is saved every time) and logs a failing write', async () => {
  const { mock } = await boot();
  const logs = [];
  const log = { debug() { }, info() { }, warn() { }, error: (e) => logs.push(e) };
  const storage = { read: () => Promise.reject(new Error('read broke')), write: () => Promise.reject(new Error('write broke')) };
  assert.deepEqual(await installPanel({ id: 'tst_panel', xml: demoXml(), storage, log }), { saved: true, ok: true });
  assert.deepEqual(await installPanel({ id: 'tst_panel', xml: demoXml(), storage, log }), { saved: true, ok: true });
  assert.equal(saves(mock).length, 2);
  assert.equal(logs.length, 2);
  assert.match(logs[0].Message, /hash of the panel/);
  assert.match(String(logs[0].Error), /write broke/);
});

test('installPanel reports a failing save without throwing', async () => {
  const { mock } = await boot();
  const logs = [];
  const log = { debug() { }, info() { }, warn() { }, error: (e) => logs.push(e) };
  mock.failCommand('userinterface extensions panel save', new Error('no space'));
  const storage = await storageOf();
  assert.deepEqual(await installPanel({ id: 'tst_panel', xml: demoXml(), storage, log }), { saved: false, ok: false });
  assert.equal(logs.length, 1);
  assert.equal(mock.getStore(STORAGE_MACRO)[MACRO]?.['panelHash.tst_panel'], undefined);
});

test('removePanel: a failure resolves false', async () => {
  const { mock } = await boot();
  await installPanel({ id: 'tst_panel', xml: demoXml() });
  const original = console.warn;
  console.warn = () => { };
  try {
    mock.failCommand('userinterface extensions panel remove', new Error('no'));
    assert.equal(await removePanel('tst_panel'), false);
  } finally {
    console.warn = original;
  }
  await settle(mock);
  assert.deepEqual(mock.unhandled, []);
});

test('option values and the panel icon are checked', () => {
  const bad = ['power;size=9', 'a b', '<x>', '', 'a=b', 'x\n'];
  for (const value of bad) {
    assert.throws(() => kit.iconButton({ id: 'tst_a', icon: value }), /Invalid value/, JSON.stringify(value));
    assert.throws(() => kit.spinner({ id: 'tst_a', style: value }), /Invalid value/, JSON.stringify(value));
    assert.throws(() => kit.text({ id: 'tst_a', text: 'x', align: value }), /Invalid value/, JSON.stringify(value));
    assert.throws(() => kit.text({ id: 'tst_a', text: 'x', fontSize: value }), /Invalid value/, JSON.stringify(value));
    assert.throws(() => kit.groupButton({ id: 'tst_a', columns: value }), /Invalid value/, JSON.stringify(value));
    assert.throws(() => kit.button({ id: 'tst_a', text: 'x', size: value }), /Invalid value/, JSON.stringify(value));
    assert.throws(() => kit.panel({ id: 'tst_p', name: 'x', icon: value }), /Invalid panel icon/, JSON.stringify(value));
  }
  assert.equal(first(kit.iconButton({ id: 'tst_a', icon: 'Info.2#x-y_z' }), 'Options'), 'size=1;icon=Info.2#x-y_z');
  assert.equal(first(kit.text({ id: 'tst_a', text: 'x', size: 3 }), 'Options'), 'size=3');
});

test('text drops the characters that XML 1.0 does not allow', () => {
  const xml = kit.button({ id: 'tst_a', text: 'A\u0000B\u0008C\u000BD\u001FE\tF\nG\rH & <I>' });
  assert.equal(first(xml, 'Name'), 'ABCDE\tF\nG\rH &amp; &lt;I&gt;');
});

test('installPanel and removePanel check the PanelId', async () => {
  const { mock } = await boot();
  const entries = [];
  const log = { debug() { }, info() { }, warn: (e) => entries.push(e), error: (e) => entries.push(e) };
  for (const id of ['bad id', 'a<b', '', undefined, 42]) {
    assert.deepEqual(await installPanel({ id, xml: demoXml(), log }), { saved: false, ok: false });
    assert.equal(await removePanel(id), false);
  }
  assert.equal(mock.commands.length, 0);
  assert.equal(entries.length, 5);
  assert.ok(entries.every(e => e.Associated_Function === 'installPanel()'));
  assert.deepEqual(await installPanel({ id: 'tst_panel', xml: demoXml(), log }), { saved: true, ok: true });
});

test('listPanelIds lists the PanelIds and resolves [] when the list fails', async () => {
  const { mock } = await boot({ panels: [{ PanelId: 'other_panel', Name: 'Other' }] });
  await installPanel({ id: 'tst_panel', xml: demoXml() });
  assert.deepEqual((await listPanelIds()).sort(), ['other_panel', 'tst_panel']);
  mock.failCommand('userinterface extensions list', new Error('no'));
  const original = console.warn;
  console.warn = () => { };
  try {
    assert.deepEqual(await listPanelIds(), []);
  } finally {
    console.warn = original;
  }
  await settle(mock);
  assert.deepEqual(mock.unhandled, []);
});

test('a hash that cannot be stored after the save leaves no old hash behind, so the next start saves the panel', async () => {
  const { mock } = await boot();
  const storage = createStorage({ storageMacro: STORAGE_MACRO, template: 'var memory = {}', localScript: MACRO });
  await installPanel({ id: 'tst_panel', xml: demoXml(), storage });
  let writes = 0;
  const failing = { read: storage.read, write: (key, value) => (++writes > 1 ? Promise.reject(new Error('busy')) : storage.write(key, value)) };
  const logs = { debug() {}, info() {}, warn() {}, error() {} };
  assert.equal((await installPanel({ id: 'tst_panel', xml: demoXml(' new'), storage: failing, log: logs })).saved, true);
  //the first configuration again: the device shows the other panel
  assert.equal((await installPanel({ id: 'tst_panel', xml: demoXml(), storage })).saved, true);
  assert.equal((await installPanel({ id: 'tst_panel', xml: demoXml(), storage })).saved, false);
  assert.ok(mock.panels.has('tst_panel'));
});
