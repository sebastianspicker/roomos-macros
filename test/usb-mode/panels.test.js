import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  boot, cleanup, until, quiesce, settle, storedBoot, storedUsbRoom55, storageWith, usbConfig, replaceIn, assertNoUnexpectedLogs,
  panelUpdates, savedDefaults, disable, enable,
  ENABLE, DISABLE, PANEL_SAVE, PANEL_UPDATE, PRESENTING, PROMPT, ZOOM
} from './harness.js';

after(cleanup);

const T = { timeout: 30000 };
const SECOND = { PanelId: 'panel_b', Name: 'Room controls', Visibility: 'Auto' };
const saves = (mock, panelId) => mock.commandsOf(PANEL_SAVE).filter((c) => c.args?.PanelId === panelId);

// ---- hideCustomPanels.inUsbMode 'all' ----

test('all: every other panel (the Join Zoom panel included) is hidden in USB mode and shown again afterwards', T, async () => {
  const mock = await boot({ ...storedBoot(false), panels: [ZOOM, SECOND] });
  await settle(mock);
  assert.equal(mock.panelVisibility('join_zoom'), 'Auto');

  await enable(mock);
  assert.equal(mock.panelVisibility('join_zoom'), 'Hidden');
  assert.equal(mock.panelVisibility('panel_b'), 'Hidden');
  assert.equal(mock.panelVisibility(ENABLE), 'Hidden', 'own Enable button hidden');
  assert.equal(mock.panelVisibility(DISABLE), 'Auto', 'own Disable button visible');
  assert.deepEqual(savedDefaults(mock).hiddenPanels, ['join_zoom', 'panel_b'], 'the hidden panels are part of the saved defaults');

  await disable(mock);
  assert.equal(mock.panelVisibility('join_zoom'), 'Auto');
  assert.equal(mock.panelVisibility('panel_b'), 'Auto');
  assert.equal(mock.panelVisibility(ENABLE), 'Auto');
  assert.equal(mock.panelVisibility(DISABLE), 'Hidden');
  assertNoUnexpectedLogs(mock);
});

test('all: panels that were already hidden are not touched', T, async () => {
  const mock = await boot({ ...storedBoot(false), panels: [ZOOM, { PanelId: 'hidden_by_admin', Name: 'Secret', Visibility: 'Hidden' }] });
  await settle(mock);
  await enable(mock);
  assert.deepEqual(savedDefaults(mock).hiddenPanels, ['join_zoom']);
  await disable(mock);
  assert.deepEqual(panelUpdates(mock, 'hidden_by_admin'), [], 'never updated');
  assert.equal(mock.panelVisibility('hidden_by_admin'), 'Hidden');
  assert.equal(mock.panelVisibility('join_zoom'), 'Auto');
});

test('all: no other panels means nothing is saved as hidden', T, async () => {
  const mock = await boot(storedBoot(false));
  await settle(mock);
  await enable(mock);
  assert.equal(savedDefaults(mock).hiddenPanels, undefined);
});

test('all: a failing Extensions List hides nothing and USB mode still works', T, async () => {
  const mock = await boot({ ...storedBoot(false), panels: [ZOOM], prepare: (m) => m.failCommand('userinterface extensions list') });
  await settle(mock);
  await enable(mock);
  assert.equal(mock.panelVisibility('join_zoom'), 'Auto');
  assert.deepEqual(panelUpdates(mock, 'join_zoom'), []);
  assert.equal(savedDefaults(mock).hiddenPanels, undefined);
  assert.equal(saves(mock, ENABLE).length, 1, 'without the list the panels are saved as before');
  assert.equal(saves(mock, DISABLE).length, 1);
  await disable(mock);
  assert.equal(mock.getConfig('Video Monitors'), 'Single');
});

test('all: after a macro restart in USB mode the other panels are hidden again and restored by Disable', T, async () => {
  const usb = storedUsbRoom55(true);
  usb.usbMode_Defaults.defaults.saved_Defaults.hiddenPanels = ['join_zoom'];
  const mock = await boot({
    macros: { USB_Mode_Storage: storageWith({ usb }) },
    config: usbConfig,
    status: PRESENTING,
    panels: [{ ...ZOOM, Visibility: 'Hidden' }]
  });
  await settle(mock);
  assert.equal(mock.panelVisibility('join_zoom'), 'Hidden');
  assert.ok(panelUpdates(mock, 'join_zoom').includes('Hidden'), 'hidden again by the recovered UI');
  await disable(mock);
  assert.equal(mock.panelVisibility('join_zoom'), 'Auto');
});

// ---- the macro's own panels ----

test('savePanels: panels that exist with the right name are not saved again', T, async () => {
  const mock = await boot({
    ...storedBoot(false),
    panels: [{ PanelId: ENABLE, Name: 'Meeting on my laptop' }, { PanelId: DISABLE, Name: 'End laptop mode' }]
  });
  await settle(mock);
  assert.equal(mock.commandsOf(PANEL_SAVE).length, 0);
  assert.ok(mock.commandsOf('userinterface extensions list').length >= 1, 'the list was read');
});

test('savePanels: only a panel with a different name or a missing panel is saved', T, async () => {
  const mock = await boot({ ...storedBoot(false), panels: [{ PanelId: ENABLE, Name: 'Meeting on my laptop' }, { PanelId: DISABLE, Name: 'Old name' }] });
  await settle(mock);
  assert.equal(saves(mock, ENABLE).length, 0);
  assert.equal(saves(mock, DISABLE).length, 1);
  assert.equal(mock.panels.get(DISABLE).Name, 'End laptop mode');

  const missing = await boot({ ...storedBoot(false), panels: [{ PanelId: ENABLE, Name: 'Meeting on my laptop' }] });
  await settle(missing);
  assert.equal(saves(missing, ENABLE).length, 0);
  assert.equal(saves(missing, DISABLE).length, 1);
});

test('savePanels: a saved panel keeps the visibility set by Panel Update', T, async () => {
  const mock = await boot(storedBoot(false));
  await settle(mock);
  assert.equal(mock.panelVisibility(ENABLE), 'Auto');
  assert.equal(mock.panelVisibility(DISABLE), 'Hidden');
  mock.config.set('UserInterface Language', 'German');
  mock.emit('UserInterface Language');
  await until(() => mock.panels.get(ENABLE)?.Name === 'Meeting am Laptop', { message: 'German names saved' });
  await quiesce(mock);
  assert.equal(mock.panels.get(DISABLE).Name, 'Laptop-Modus beenden');
  assert.equal(mock.panelVisibility(ENABLE), 'Auto');
  assert.equal(mock.panelVisibility(DISABLE), 'Hidden');
});

test('a language change in USB mode renames the panels and leaves the USB UI as it is', T, async () => {
  const mock = await boot({ ...storedBoot(false), panels: [ZOOM] });
  await settle(mock);
  await enable(mock);
  const configMark = mock.configLog.length;
  mock.setConfig('UserInterface Language', 'German');
  mock.emit('UserInterface Language');
  await until(() => mock.panels.get(DISABLE)?.Name === 'Laptop-Modus beenden', { message: 'German names saved' });
  await quiesce(mock);
  assert.deepEqual(mock.configLog.slice(configMark), [], 'no configuration change, HideAll is not touched');
  assert.equal(mock.panelVisibility(ENABLE), 'Hidden');
  assert.equal(mock.panelVisibility(DISABLE), 'Auto');
  assert.equal(mock.panelVisibility('join_zoom'), 'Hidden');
});

test('a language change before the macro is ready is applied when it becomes ready', T, async () => {
  let hold;
  const mock = await boot({ ...storedBoot(false), prepare: (m) => { hold = m.hold('userinterface extensions list'); } });
  await until(() => hold.arrivals >= 1, { message: 'the macro waits for the panel list' });
  mock.config.set('UserInterface Language', 'German');
  mock.emit('UserInterface Language');
  await quiesce(mock);
  assert.equal(mock.commandsOf(PANEL_SAVE).length, 0, 'nothing saved while not ready');
  hold.release();
  await until(() => mock.panels.get(ENABLE)?.Name === 'Meeting am Laptop' && mock.panels.get(DISABLE)?.Name === 'Laptop-Modus beenden', { message: 'German names saved' });
  await quiesce(mock);

  const bodies = mock.commandsOf(PANEL_SAVE).map((c) => c.body);
  assert.ok(bodies[0].includes('Meeting on my laptop'), 'saved in the detected language first');
  assert.ok(bodies.at(-1).includes('Laptop-Modus beenden'), 'then in the new language');
  assert.equal(mock.panelVisibility(ENABLE), 'Auto');
  assert.equal(mock.panelVisibility(DISABLE), 'Hidden');

  await enable(mock);
  assert.ok(mock.commandsOf(PROMPT).some((c) => c.args?.Title === 'Ihr Laptop ist verbunden'), 'texts are German');
});

test('a language change before ready is not lost when the macro runs the first time setup', T, async () => {
  let hold;
  const mock = await boot({ prepare: (m) => { hold = m.hold('userinterface extensions list'); } });
  await until(() => hold.arrivals >= 1, { message: 'the macro waits for the panel list' });
  mock.config.set('UserInterface Language', 'German');
  mock.emit('UserInterface Language');
  hold.release();
  await until(() => mock.panels.get(ENABLE)?.Name === 'Meeting am Laptop', { message: 'German names saved' });
});

// ---- hideCustomPanels.inDefaultMode ----

test('inDefaultMode: the panel is hidden while USB mode is off and shown while it is on', T, async () => {
  const mock = await boot({
    ...storedBoot(false),
    panels: [{ PanelId: 'panel_d', Name: 'Default only', Visibility: 'Auto' }],
    edit: replaceIn('inDefaultMode: []', "inDefaultMode: ['panel_d']")
  });
  await settle(mock);
  assert.equal(mock.panelVisibility('panel_d'), 'Hidden', 'hidden in default mode');
  await enable(mock);
  assert.equal(mock.panelVisibility('panel_d'), 'Auto', 'shown in USB mode');
  await disable(mock);
  assert.equal(mock.panelVisibility('panel_d'), 'Hidden', 'hidden again');
});

// ---- escapeXml ----

test('panel names are XML escaped and compared unescaped', T, async () => {
  const mock = await boot({
    ...storedBoot(false),
    edit: replaceIn("panelEnable: 'Meeting on my laptop',", "panelEnable: 'Enable & <Go> </Name>',")
  });
  await settle(mock);
  assert.equal(saves(mock, ENABLE).length, 1);
  assert.ok(saves(mock, ENABLE)[0].body.includes('<Name>Enable &amp; &lt;Go&gt; &lt;/Name&gt;</Name>'), 'escaped in the XML');
  assert.equal(mock.panels.get(ENABLE).Name, 'Enable & <Go> </Name>', 'stored as written');

  // The name on the device equals the text again, so the panel is not saved a second time
  mock.config.set('UserInterface Language', 'English');
  mock.emit('UserInterface Language');
  await quiesce(mock);
  assert.equal(saves(mock, ENABLE).length, 1);
  assert.ok(mock.commandsOf(PANEL_UPDATE).length > 0);
});

test('savePanels: a button with an old colour, icon, place or order is saved again; the same button is not', T, async () => {
  const now = {
    [ENABLE]: { Name: 'Meeting on my laptop', Icon: 'Laptop', Color: '#335A9A', Location: 'HomeScreen', Order: '1' },
    [DISABLE]: { Name: 'End laptop mode', Icon: 'Laptop', Color: '#B45309', Location: 'HomeScreen', Order: '1' }
  };
  const start = async (change) => {
    const mock = await boot({ ...storedBoot(false), panels: [ENABLE, DISABLE].map((PanelId) => ({ PanelId, Visibility: 'Auto', ...now[PanelId], ...change[PanelId] })) });
    await settle(mock);
    return mock;
  };
  const same = await start({});
  assert.equal(same.commandsOf(PANEL_SAVE).length, 0);
  for (const change of [{ Color: '#FFA300' }, { Icon: 'Input' }, { Location: 'ControlPanel' }, { Order: '5' }]) {
    const mock = await start({ [DISABLE]: change });
    assert.equal(saves(mock, ENABLE).length, 0, JSON.stringify(change));
    assert.equal(saves(mock, DISABLE).length, 1, JSON.stringify(change));
    assert.match(saves(mock, DISABLE)[0].body, /<Order>1<\/Order>[\s\S]*<Location>HomeScreen<\/Location>[\s\S]*<Icon>Laptop<\/Icon>[\s\S]*<Color>#B45309<\/Color>/);
  }
});
