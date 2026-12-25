//The home screen button "Reset room" with a confirmation prompt. The panel exists only with triggers.button
import xapi from 'xapi';
import { attempt, withTimeout } from '../shared/xapi.js';
import { installPanel, removePanel, listPanelIds } from '../shared/panel.js';
import { config } from './config.js';
import { PANEL_ID, FB_CONFIRM, OPTION_RESET, PROMPT_SECONDS, ALERT_SECONDS, ALERT_TEXTS, COMMAND_TIMEOUT_MS } from './constants.js';
import { listen, guarded } from '../shared/listen.js';
import { PANEL_ORDER } from '../shared/panelOrder.js';

export function createButton({ reset, widgets, kit, storage, i18n, log }) {
  function save() {
    return installPanel({
      id: PANEL_ID,
      xml: kit.panel({ id: PANEL_ID, name: i18n.t('panelName'), location: 'HomeScreen', icon: 'Home', order: PANEL_ORDER.RESET }),
      storage,
      log
    });
  }

  function confirm() {
    return attempt('confirm()', 'Showing the confirmation', () => withTimeout(xapi.Command.UserInterface.Message.Prompt.Display({
      Title: i18n.t('confirmTitle'),
      Text: i18n.t('confirmText'),
      FeedbackId: FB_CONFIRM,
      'Option.1': i18n.t('optionCancel'),
      'Option.2': i18n.t('optionReset'),
      Duration: PROMPT_SECONDS
    }), COMMAND_TIMEOUT_MS, 'Prompt Display'));
  }

  //Tells the user how a confirmed reset ended, or why it did not happen
  function explain(code) {
    return attempt('explain()', 'Showing the alert', () => withTimeout(xapi.Command.UserInterface.Message.Alert.Display({
      Title: i18n.t('alertTitle'),
      Text: i18n.t(ALERT_TEXTS[code] || 'alertStopped'),
      Duration: ALERT_SECONDS
    }), COMMAND_TIMEOUT_MS, 'Alert Display'));
  }

  async function start() {
    if (!config.triggers.button) {
      //A button of an earlier configuration goes away
      if ((await listPanelIds()).includes(PANEL_ID)) {
        await removePanel(PANEL_ID);
      }
      return;
    }
    widgets.onPanel(PANEL_ID, () => confirm());
    //ASSUMPTION, to verify on a device: Event UserInterface Message Prompt Response has { FeedbackId, OptionId } (the number of the option)
    listen(xapi.Event, ['UserInterface', 'Message', 'Prompt', 'Response'], guarded(log, 'Handling the confirmation', (event) => {
      if (event && event.FeedbackId === FB_CONFIRM && String(event.OptionId) === OPTION_RESET) {
        reset.request('button', { immediate: true });
      }
    }), log);
    reset.onRefused((code) => { explain(code); });
    reset.onReset((trigger, result) => {
      if (trigger === 'button') {
        explain(result.failed.length > 0 ? 'partly' : 'done');
      }
    });
    i18n.onChange(() => save());
    await save();
  }

  return { start };
}
