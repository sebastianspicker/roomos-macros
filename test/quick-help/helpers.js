// Helpers of the Quick_Help tests: boots dist/Quick_Help.js, optionally with another macro configuration
import { createBooter, cleanupAll, widget } from '../support/macro-harness.js';
import { xmlOf as panelXml, saves as panelSaves, panelName as nameOf } from '../support/ui.js';
import { logsOf, logText } from '../support/logs.js';

export { cleanupAll, widget, logsOf, logText };

export const NAME = 'Quick_Help';
export const PREFIX = 'prjQH_';
export const PANEL = 'prjQH_panel';
export const STORAGE = 'Quick_Help_Storage';
export const LANG = 'UserInterface Language';

// A device that has the web view: the command is documented and WebEngine is on
export const WEB = { docs: { 'Command UserInterface WebView Display': {}, 'Command UserInterface WebView Clear': {} }, config: { 'WebEngine Mode': 'On' } };

// overrides: values of the macro configuration (deep-merged); other options go to bootMacro
export const { boot, restart } = createBooter({ name: NAME });

export const advance = (run, ms = 0) => run.clock.advance(ms);

export const click = async (run, id) => {
  widget(run.mock, id, 'clicked');
  await advance(run);
};

export const xmlOf = (mock) => panelXml(mock, PANEL);
export const saves = (mock) => panelSaves(mock, PANEL);
export const unescape = (text) => text.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

// The page names (the topic titles) in the saved XML
export const pagesOf = (mock) => [...xmlOf(mock).matchAll(/<Page><Name>(.*?)<\/Name>/g)].map((m) => unescape(m[1]));
export const pageIds = (mock) => [...xmlOf(mock).matchAll(/<PageId>(.*?)<\/PageId>/g)].map((m) => m[1]);
export const textsOf = (mock) => [...xmlOf(mock).matchAll(/<Widget><WidgetId>prjQH_text_[^<]*<\/WidgetId><Name>(.*?)<\/Name>/g)].map((m) => unescape(m[1]));
export const panelName = (mock) => nameOf(mock, PANEL);
export const webDisplays = (mock) => mock.ui.filter((entry) => entry.kind === 'webview display');
export const webClears = (mock) => mock.ui.filter((entry) => entry.kind === 'webview clear');

export const topic = (id, extra = {}) => ({
  id,
  title: { en: `Title ${id}`, de: `Titel ${id}` },
  lines: { en: [`Line one of ${id}`], de: [`Zeile eins von ${id}`] },
  ...extra
});

// The macros of the collection with the id of their button; withMacros('zoom') installs the macro and its button
const COLLECTION = {
  usbmode: ['USB_Mode_Version_2', 'prjUSB_widget_disabled'],
  zoom: ['Join_Zoom', 'prjZOOM_join'],
  sip: ['SIP_Join', 'prjSIP_join'],
  report: ['Help_Button', 'prjHELP_panel'],
  reset: ['Room_Reset', 'prjRR_panel']
};
export const withMacros = (...keys) => ({
  macros: Object.fromEntries(keys.map((key) => [COLLECTION[key][0], '/* macro */'])),
  panels: keys.map((key) => ({ PanelId: COLLECTION[key][1], Name: key }))
});

// Macros Macro Get as a device answers it: the listing has Active; the macros named in `inactive` have 'False'
export const activeFlags = (inactive = []) => ({
  'macros macro get': async (args, body, api) => {
    const answer = await api.builtin('macros macro get', args, body);
    if (args?.Name !== undefined || args?.Content !== undefined) return answer;
    return { Macro: answer.Macro.map((macro) => ({ ...macro, Active: inactive.includes(macro.Name) ? 'False' : 'True' })) };
  }
});
