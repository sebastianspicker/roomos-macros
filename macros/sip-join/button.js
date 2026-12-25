//The home screen button and the events of the flow. The panel exists only when at least one provider is valid
import xapi from 'xapi';
import { installPanel, removePanel, listPanelIds } from '../shared/panel.js';
import { listen, guarded } from '../shared/listen.js';
import { config } from './config.js';
import { PANEL_ID, PAGE_ID, FAVOURITE_PREFIX, OTHER_WIDGET } from './constants.js';
import { PANEL_ORDER } from '../shared/panelOrder.js';

export function createButton({ flow, widgets, kit, storage, i18n, log }) {
  //Without favourites the panel is an action button; with them it opens a page: one button for each favourite and one for any other number.
  //The XML holds the names of the favourites, never their numbers
  function pages() {
    if (config.favourites.length === 0) {
      return [];
    }
    const t = i18n.t;
    const lang = i18n.lang();
    //Every button has the whole width of a row (size 4), so each favourite has a row of its own; only the first row has a name
    //ASSUMPTION, to verify on a device: a row holds at most 4 columns, so a row with one size-4 button is valid
    const rows = config.favourites.map((favourite, index) => kit.row({
      name: index === 0 ? t('rowFavourites') : undefined,
      widgets: [kit.button({ id: `${FAVOURITE_PREFIX}${favourite.id}`, text: favourite.name[lang], size: 4 })]
    }));
    rows.push(kit.row({ name: t('rowOther'), widgets: [kit.button({ id: OTHER_WIDGET, text: t('otherNumber'), size: 4 })] }));
    return [kit.page({ id: PAGE_ID, name: t('panelName'), rows })];
  }

  function save() {
    return installPanel({
      id: PANEL_ID,
      xml: kit.panel({ id: PANEL_ID, name: i18n.t('panelName'), location: config.location, icon: config.icon, order: PANEL_ORDER.SIP_JOIN, pages: pages() }),
      storage,
      log
    });
  }

  async function start() {
    if (config.providers.length === 0) {
      //A button of an earlier configuration goes away
      if ((await listPanelIds()).includes(PANEL_ID)) {
        await removePanel(PANEL_ID);
      }
      return;
    }
    if (config.favourites.length === 0) {
      widgets.onPanel(PANEL_ID, () => flow.start());
    } else {
      //ASSUMPTION, to verify on a device: the buttons of a panel page send Widget Action { WidgetId, Type: 'clicked' } and the page stays open under the prompt
      for (const favourite of config.favourites) {
        widgets.on(`${FAVOURITE_PREFIX}${favourite.id}`, (event) => (event.Type === 'clicked' ? flow.startFavourite(favourite) : undefined));
      }
      widgets.on(OTHER_WIDGET, (event) => (event.Type === 'clicked' ? flow.start() : undefined));
    }
    //ASSUMPTION, to verify on a device: Event UserInterface Message Prompt Response has { FeedbackId, OptionId } (the number of the option),
    //TextInput Response has { FeedbackId, Text }, and Prompt Cleared / TextInput Clear have { FeedbackId } and come when the user dismisses it
    listen(xapi.Event, ['UserInterface', 'Message', 'Prompt', 'Response'], guarded(log, 'Handling the provider', flow.onPrompt), log);
    listen(xapi.Event, ['UserInterface', 'Message', 'TextInput', 'Response'], guarded(log, 'Handling an input', flow.onInput), log);
    listen(xapi.Event, ['UserInterface', 'Message', 'Prompt', 'Cleared'], guarded(log, 'Handling a dismissed prompt', flow.onCleared), log);
    listen(xapi.Event, ['UserInterface', 'Message', 'TextInput', 'Clear'], guarded(log, 'Handling a dismissed input', flow.onCleared), log);
    //The flow is dropped at standby or halfwake and when the last call ends
    listen(xapi.Status, ['Standby', 'State'], guarded(log, 'Dropping the join at standby', (value) => {
      return value === 'Standby' || value === 'Halfwake' || value === 'EnteringStandby' ? flow.reset() : undefined;
    }), log);
    let calls = 0;
    listen(xapi.Status, ['SystemUnit', 'State', 'NumberOfActiveCalls'], guarded(log, 'Dropping the join after a call', (value) => {
      const next = Number(value) || 0;
      const ended = calls > 0 && next === 0;
      calls = next;
      return ended ? flow.reset() : undefined;
    }), log);
    i18n.onChange(() => save());
    await save();
  }

  return { start };
}
