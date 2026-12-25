//The home screen button "Help" and the events of the request. The panel exists only when a notification target is configured
import xapi from 'xapi';
import { installPanel, removePanel, listPanelIds } from '../shared/panel.js';
import { PANEL_ID } from './constants.js';
import { listen, guarded } from '../shared/listen.js';
import { PANEL_ORDER } from '../shared/panelOrder.js';

export function createButton({ delivery, flow, widgets, kit, storage, i18n, log }) {
  function save() {
    return installPanel({
      id: PANEL_ID,
      xml: kit.panel({ id: PANEL_ID, name: i18n.t('panelName'), location: 'HomeScreen', icon: 'Helpdesk', order: PANEL_ORDER.HELP }),
      storage,
      log
    });
  }

  async function start() {
    if (!delivery.configured) {
      log.warn({ 'Message': 'No notification target is configured, the Help button is not shown', 'Associated_Function': 'start()' });
      //A button of an earlier configuration goes away
      if ((await listPanelIds()).includes(PANEL_ID)) {
        await removePanel(PANEL_ID);
      }
      return;
    }
    widgets.onPanel(PANEL_ID, () => flow.start());
    //ASSUMPTION, to verify on a device: Event UserInterface Message Prompt Response has { FeedbackId, OptionId } (the number of the option),
    //TextInput Response has { FeedbackId, Text }, and Prompt Cleared / TextInput Clear have { FeedbackId } and come when the user dismisses it
    listen(xapi.Event, ['UserInterface', 'Message', 'Prompt', 'Response'], guarded(log, 'Handling the category', flow.onPrompt), log);
    listen(xapi.Event, ['UserInterface', 'Message', 'TextInput', 'Response'], guarded(log, 'Handling an input', flow.onInput), log);
    listen(xapi.Event, ['UserInterface', 'Message', 'Prompt', 'Cleared'], guarded(log, 'Handling a dismissed prompt', flow.onCleared), log);
    listen(xapi.Event, ['UserInterface', 'Message', 'TextInput', 'Clear'], guarded(log, 'Handling a dismissed input', flow.onCleared), log);
    i18n.onChange(() => save());
    await save();
  }

  return { start };
}
