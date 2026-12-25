//Panels, alerts and prompts shown on the device
import xapi from 'xapi';
import { config, texts } from './config.js';
import { PANEL_ENABLE, PANEL_DISABLE, PIN_FEEDBACK_ID, WELCOME_FEEDBACK_ID } from './constants.js';
import { state } from './state.js';
import { t, detectLanguage } from './i18n.js';
import { attempt, escapeXml, isPlainObject, queueTransition } from './xapiUtils.js';
import { PANEL_ORDER } from '../shared/panelOrder.js';

//*****[UI]**********************************************************/
//Only one of the two buttons is visible, so they share the first place of the home screen
const panelFields = (name, color) => ({ Order: String(PANEL_ORDER.USB_MODE), Location: 'HomeScreen', Icon: 'Laptop', Color: color, Name: name });

export function panelXml(fields) {
  return `<Extensions>
          <Version>1.11</Version>
          <Panel>
            <Order>${fields.Order}</Order>
            <Origin>local</Origin>
            <Location>${fields.Location}</Location>
            <Icon>${fields.Icon}</Icon>
            <Color>${fields.Color}</Color>
            <Name>${escapeXml(fields.Name)}</Name>
            <ActivityType>Custom</ActivityType>
          </Panel>
        </Extensions>`;
}

//Every 'Panel' entry of UserInterface Extensions List; undefined when the list could not be read
export async function listPanels() {
  const list = await attempt('listPanels()', 'UserInterface Extensions List', () => xapi.Command.UserInterface.Extensions.List());
  if (list === undefined) {
    return undefined;
  }
  const panels = [];
  const collect = (node) => {
    if (node === null || typeof node !== 'object') {
      return;
    }
    for (const key of Object.keys(node)) {
      if (key === 'Panel') {
        panels.push(...[].concat(node[key]).filter(panel => isPlainObject(panel) && panel.PanelId !== undefined));
      } else {
        collect(node[key]);
      }
    }
  };
  collect(list);
  return panels;
}

//The other custom panels that are visible now, hidden while USB mode is on when hideCustomPanels.inUsbMode is 'all'
export async function listOtherPanels() {
  const panels = await listPanels() || [];
  return panels
    .filter(panel => panel.PanelId !== PANEL_ENABLE && panel.PanelId !== PANEL_DISABLE && panel.Visibility !== 'Hidden')
    .map(panel => String(panel.PanelId));
}

//ASSUMPTION, to verify on a device: UserInterface Extensions List gives Order, Location, Icon, Color and Name of a panel. A field that
//is not in the list counts as unchanged
const sameField = (listed, wanted) => listed === undefined || String(listed).toLowerCase() === wanted.toLowerCase();

//Checked on every start, so a new language, name, icon, colour or place reaches a room that has the buttons already; unchanged panels
//are not saved again. White on both colours has a contrast of at least 5:1
export async function savePanels() {
  const panels = await listPanels();
  for (const [panelId, key, color] of [[PANEL_ENABLE, 'panelEnable', '#335A9A'], [PANEL_DISABLE, 'panelDisable', '#B45309']]) {
    const fields = panelFields(t(key), color);
    const existing = panels && panels.find(panel => panel.PanelId === panelId);
    if (existing && Object.keys(fields).every(field => sameField(existing[field], fields[field]))) {
      continue;
    }
    await attempt('savePanels()', 'Saving panel', () => xapi.Command.UserInterface.Extensions.Panel.Save({ PanelId: panelId }, panelXml(fields)));
  }
}

export function setPanelVisibility(panelId, visibility) {
  return attempt('setPanelVisibility()', `Panel "${panelId}" visibility`,
    () => xapi.Command.UserInterface.Extensions.Panel.Update({ PanelId: panelId, Visibility: visibility }));
}

export function setHideAll(on) {
  return attempt('setHideAll()', 'UserInterface Features HideAll', () => xapi.Config.UserInterface.Features.HideAll.set(on ? 'True' : 'False'));
}

//With hideCustomPanels.inUsbMode 'all' the panels hidden for this session are in the saved defaults,
//and runDefaults() shows them again
export async function setPanels(usbMode) {
  const inUsbMode = config.hideCustomPanels.inUsbMode;
  if (inUsbMode === 'all') {
    const saved = state.savedDefaults;
    if (usbMode && saved && Array.isArray(saved.hiddenPanels)) {
      for (const panelId of saved.hiddenPanels) {
        await setPanelVisibility(panelId, 'Hidden');
      }
    }
  } else {
    for (const panelId of [].concat(inUsbMode || [])) {
      await setPanelVisibility(panelId, usbMode ? 'Hidden' : 'Auto');
    }
  }
  for (const panelId of [].concat(config.hideCustomPanels.inDefaultMode || [])) {
    await setPanelVisibility(panelId, usbMode ? 'Auto' : 'Hidden');
  }
  await setPanelVisibility(PANEL_ENABLE, usbMode ? 'Hidden' : 'Auto');
  await setPanelVisibility(PANEL_DISABLE, usbMode ? 'Auto' : 'Hidden');
}

//The panels hidden for this session (hideCustomPanels.inUsbMode 'all') are shown again
export async function showSavedHiddenPanels() {
  const saved = state.savedDefaults;
  if (saved && Array.isArray(saved.hiddenPanels)) {
    for (const panelId of saved.hiddenPanels) {
      await setPanelVisibility(panelId, 'Auto');
    }
  }
}

//HideAll is only set to True here; runDefaults() restores the value it had before USB mode
export async function setUsbUi(usbMode) {
  if (usbMode) {
    await setHideAll(true);
  }
  await setPanels(usbMode);
}

export async function hideUsbPanels() {
  await setPanelVisibility(PANEL_ENABLE, 'Hidden');
  await setPanelVisibility(PANEL_DISABLE, 'Hidden');
}

export function updateLanguage() {
  return queueTransition('Updating UI language', async () => {
    state.language = await detectLanguage();
    await savePanels();
    await setPanels(state.usbActive);
  });
}

export function showAlert(titleKey, textKey, duration) {
  return attempt('showAlert()', `Alert "${titleKey}"`, () => xapi.Command.UserInterface.Message.Alert.Display({
    Title: t(titleKey),
    Text: t(textKey),
    Duration: duration
  }));
}

export function showSetupAlert() {
  showAlert('setupTitle', 'setupText', 60);
}

export function showMonitorsAutoAlert() {
  console.error({ 'Error': texts.en.monitorsAutoTitle, 'Message': texts.en.monitorsAutoText });
  return showAlert('monitorsAutoTitle', 'monitorsAutoText', 30);
}

let welcomeUntil = 0;

export function showWelcomePrompt() {
  if (state.firstTimeSetup || !config.welcomePrompt.enabled) {
    return;
  }
  welcomeUntil = Date.now() + config.welcomePrompt.duration * 1000;
  attempt('showWelcomePrompt()', 'Prompt', () => xapi.Command.UserInterface.Message.Prompt.Display({
    Title: t('welcomeTitle'),
    Text: t('welcomeText'),
    Duration: config.welcomePrompt.duration,
    FeedbackId: WELCOME_FEEDBACK_ID,
    'Option.1': t('welcomeDismiss')
  }));
}

//USB mode ended while its welcome prompt may still be on the screen
export function clearWelcomePrompt() {
  if (Date.now() < welcomeUntil) {
    welcomeUntil = 0;
    attempt('clearWelcomePrompt()', 'Prompt Clear', () => xapi.Command.UserInterface.Message.Prompt.Clear({ FeedbackId: WELCOME_FEEDBACK_ID }));
  }
}

export function showPinPrompt(title) {
  attempt('showPinPrompt()', 'TextInput', () => xapi.Command.UserInterface.Message.TextInput.Display({
    Title: title,
    Text: t('pinText'),
    Placeholder: t('pinPlaceholder'),
    SubmitText: t('pinSubmit'),
    FeedbackId: PIN_FEEDBACK_ID,
    Duration: config.pinProtection.promptDuration,
    InputType: 'PIN'
  }));
}

export function showPinUnlocked() {
  attempt('showPinUnlocked()', 'Prompt', () => xapi.Command.UserInterface.Message.Prompt.Display({
    Title: t('pinUnlockedTitle'),
    Text: t('pinUnlockedText'),
    Duration: 3
  }));
}

export function showMissingSourceAlert() {
  showAlert('missingSourceTitle', 'missingSourceText', config.missingSourcePrompt.duration);
}
