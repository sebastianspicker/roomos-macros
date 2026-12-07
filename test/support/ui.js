// What the macro showed (mock.ui: { kind, args }) and saved (panel XML, widget values) in the tests
export const uiOf = (mock, kind) => mock.ui.filter((entry) => entry.kind === kind);

// The displays of a kind, optionally only the ones with this FeedbackId; args: true gives the arguments of each entry
const shown = (mock, kind, { feedbackId, args = false } = {}) => {
  const entries = uiOf(mock, kind).filter((entry) => feedbackId === undefined || entry.args?.FeedbackId === feedbackId);
  return args ? entries.map((entry) => entry.args) : entries;
};
export const alerts = (mock, options) => shown(mock, 'alert display', options);
export const prompts = (mock, options) => shown(mock, 'prompt display', options);
export const inputs = (mock, options) => shown(mock, 'textinput display', options);

// The saved XML of a panel ('' when none)
export const xmlOf = (mock, panelId) => mock.panelXml.get(panelId) ?? '';
export const hasWidget = (mock, id, panelId) => xmlOf(mock, panelId).includes(`<WidgetId>${id}</WidgetId>`);
export const panelName = (mock, panelId) => /<Panel>[\s\S]*?<Name>(.*?)<\/Name>/.exec(xmlOf(mock, panelId))?.[1];

// The Widget SetValue commands for a widget, and the Panel Save commands (of a panel, or of all when panelId is undefined)
export const setValues = (mock, id) => mock.commandsOf('userinterface extensions widget setvalue').filter((c) => c.args?.WidgetId === id);
export const saves = (mock, panelId) => mock.commandsOf('userinterface extensions panel save').filter((c) => panelId === undefined || c.args?.PanelId === panelId);

export const pageOpened = (mock, PageId) => mock.emit('UserInterface Extensions Event PageOpened', { PageId });
export const pageClosed = (mock, PageId) => mock.emit('UserInterface Extensions Event PageClosed', { PageId });
