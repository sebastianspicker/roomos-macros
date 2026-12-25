// The buttons of the whole collection side by side, as a lecturer sees them: every icon exists, no two buttons of the home screen
// look alike, the order is the one of macros/shared/panelOrder.js, white is readable on every colour, and the guide of Quick_Help
// names the buttons as they are.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { bootReady, cleanupAll } from '../support/macro-harness.js';
import { variantCode } from '../support/variant.js';
import { MACROS } from '../../scripts/collection.js';
import { PANEL_ORDER } from '../../macros/shared/panelOrder.js';

const LANGS = { en: 'English', de: 'German' };
// The icons that the RoomOS API lists (UserInterface Extensions Panel Update, RoomOS 11.28), and Sliders, which is not in that list
// but which Cisco's own samples use
const ICONS = ['Briefing', 'Camera', 'Concierge', 'Disc', 'Handset', 'Help', 'Helpdesk', 'Home', 'Hvac', 'Info', 'Input', 'Language', 'Laptop',
  'Lightbulb', 'Media', 'Microphone', 'Power', 'Proximity', 'Record', 'Spark', 'Tv', 'Webex', 'Sliders'];
const USB = ['prjUSB_widget_disabled', 'prjUSB_widget_enabled'];   // only one of the two is visible

const target = { targets: [{ type: 'webhook', url: 'https://example.com/hook', headers: {} }] };
// The settings that make a macro show its button
const OPTIONS = {
  Soft_Mute: { privacy: { enabled: true } }, Room_Reset: { triggers: { button: true } }, Help_Button: target,
  Call_Guard: { allow: ['example.com'], bypass: { pin: '4711' } }, Settings_Pro: { pin: '4711' }, Macro_Manager: { pin: '4711' }
};
// Collection_Probe shows its panel only for a test on the device
const WITH_PANELS = MACROS.filter(({ name }) => !['Collection_Probe', 'USB_Mode_Diagnostics'].includes(name));

const panels = { en: [], de: [] };
const guide = {};   // the XML of the guide when every macro and button is there

before(async () => {
  for (const [lang, language] of Object.entries(LANGS)) {
    for (const { name } of WITH_PANELS) {
      const source = OPTIONS[name] ? variantCode(name, OPTIONS[name]) : undefined;
      const { mock } = await bootReady({ name, source, profile: 'room55', config: { 'UserInterface Language': language } });
      for (const [id, xml] of mock.panelXml) {
        const head = xml.replace(/<Page>[\s\S]*<\/Page>/, '');
        const field = (tag) => new RegExp(`<${tag}>([^<]*)</${tag}>`).exec(head)?.[1];
        panels[lang].push({ macro: name, id, name: field('Name'), icon: field('Icon'), color: field('Color'), order: Number(field('Order')), location: field('Location') });
      }
      cleanupAll();
    }
    const { mock } = await bootReady({
      name: 'Quick_Help', profile: 'room55', config: { 'UserInterface Language': language },
      macros: Object.fromEntries(MACROS.filter(({ name }) => name !== 'Quick_Help').map(({ name }) => [name, '/* */'])),
      panels: panels[lang].map((panel) => ({ PanelId: panel.id, Name: panel.name }))
    });
    guide[lang] = mock.panelXml.get('prjQH_panel');
    cleanupAll();
  }
});
after(cleanupAll);

const onHome = (panel) => panel.location.startsWith('HomeScreen');
// The buttons that can be on the screen at the same time: the two of USB mode count as one
const together = (list) => list.filter((panel) => panel.id !== USB[1]);

test('every macro with a button is covered, and every button has a place, an order and an icon that exists', () => {
  assert.equal(panels.en.length, 17, panels.en.map((panel) => panel.id).join(', '));
  for (const panel of [...panels.en, ...panels.de]) {
    assert.ok(ICONS.includes(panel.icon), `${panel.id}: ${panel.icon}`);
    assert.ok(Object.values(PANEL_ORDER).includes(panel.order), `${panel.id}: order ${panel.order}`);
    assert.ok(panel.location, `${panel.id} has a location`);
  }
});

for (const lang of Object.keys(LANGS)) {
  test(`home screen (${lang}): no icon, name or place is used twice`, () => {
    const home = together(panels[lang].filter(onHome));
    for (const field of ['icon', 'name', 'order']) {
      const seen = home.map((panel) => panel[field]);
      assert.deepEqual(seen.filter((value, i) => seen.indexOf(value) !== i), [], `${field}: ${seen.join(', ')}`);
    }
    const names = together(panels[lang]).map((panel) => panel.name);
    assert.equal(new Set(names).size, names.length, 'no name twice anywhere');
  });
}

test('what a lecturer needs comes first, what AV/IT support needs sits in the control panel', () => {
  const home = together(panels.en.filter(onHome)).sort((a, b) => a.order - b.order).map((panel) => panel.macro);
  assert.deepEqual(home.slice(0, 5), ['USB_Mode_Version_2', 'Join_Zoom', 'SIP_Join', 'Soft_Mute', 'Soft_Mute']);
  assert.deepEqual(panels.en.filter((panel) => panel.location === 'ControlPanel').map((panel) => panel.macro).sort(),
    ['Audio_Tuning', 'Image_Tuning', 'Macro_Manager', 'Settings_Pro']);
});

test('white is readable on every button colour (4.5:1)', () => {
  const channel = (hex) => {
    const value = parseInt(hex, 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  const colored = panels.en.filter((panel) => panel.color);
  assert.equal(colored.length, 4, 'colour shows a state only: USB mode, microphone, privacy');
  for (const { id, color } of colored) {
    const [r, g, b] = [1, 3, 5].map((i) => channel(color.slice(i, i + 2)));
    const contrast = 1.05 / (0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05);
    assert.ok(contrast >= 4.5, `${id}: ${color} has ${contrast.toFixed(2)}:1`);
  }
});

test('the guide of Quick_Help names the buttons as they are', () => {
  // The one button of the device itself
  const device = { en: 'Share', de: 'Teilen' };
  for (const lang of Object.keys(LANGS)) {
    const named = [...guide[lang].matchAll(/&apos;(.+?)&apos;|'([^'<]+)'/g)].map((match) => match[1] ?? match[2]);
    assert.ok(named.length >= 6, `${named.length} buttons named`);
    const names = [device[lang], ...panels[lang].map((panel) => panel.name)];
    assert.deepEqual(named.filter((name) => !names.includes(name)), []);
  }
});
