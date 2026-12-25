//The language panel: the list, the highlight of the current language, the selection (with an optional confirmation)
import xapi from 'xapi';
import { attempt, withTimeout } from '../shared/xapi.js';
import { installPanel } from '../shared/panel.js';
import { config } from './config.js';
import {
  PANEL_ID, PAGE_ID, WIDGET_LIST, CONFIRM_FEEDBACK, CONFIRM_SECONDS, CONFIRM_GRACE_SECONDS, COMMAND_TIMEOUT_MS, INSTALL_RETRY_MS, RESYNC_MS, RESYNC_MAX
} from './constants.js';
import { nativeName, columnsFor, readLanguage, setLanguage } from './languages.js';
import { PANEL_ORDER } from '../shared/panelOrder.js';

//The FeedbackId of the question for one language
const confirmFeedback = (language) => `${CONFIRM_FEEDBACK}_${language}`;

//languages: the list offered; queue: the transition queue shared with the revert (a selection, a revert and a re-install of the
//panel never overlap); onSelected(language) runs after a language was set through the panel;
//onLanguage(value) runs for every UserInterface Language event
export function createSelector({ widgets, kit, storage, i18n, languages, queue, onSelected, onLanguage, log }) {
  //The language of the device. It comes only from the events and from the first read, so an older result can never overwrite a newer event
  let current;
  //true only after the panel was saved, or found on the device with the same XML
  let installed = false;
  //true while the page of this macro is the open one
  let ownPageOpen = false;
  //The panel is saved again as soon as its page is not open; saving it while it is open can close it on the device
  let panelDirty = false;
  let installTimer;
  //The language that waits for the answer of the confirmation, and the timer that forgets it
  let pending;
  let pendingTimer;
  //Every tap takes a number; a selection that is not the newest one when its turn comes is dropped
  let selectionTicket = 0;
  //What the highlight shows, and the retries of a highlight that was skipped
  let shown;
  let resyncTimer;
  let resyncTries = 0;
  //Syncs and installs run one at a time, in the order they were asked for
  let queueTail = Promise.resolve();

  function enqueue(task) {
    queueTail = queueTail.then(task).catch((e) => log.error({ 'Error': e, 'Message': 'Updating the language panel failed', 'Associated_Function': 'enqueue()' }));
    return queueTail;
  }

  function xml() {
    const name = i18n.t('panelName');
    const list = kit.groupButton({
      id: WIDGET_LIST,
      options: languages.map((key) => ({ key, name: nativeName(key) })),
      columns: columnsFor(languages.length)
    });
    return kit.panel({
      id: PANEL_ID,
      name,
      location: config.location,
      icon: config.icon,
      order: PANEL_ORDER.LANGUAGE,
      pages: [kit.page({ id: PAGE_ID, name, rows: [kit.row({ widgets: [list] })] })]
    });
  }

  //The current language is highlighted; a language that is not in the list leaves the list without a highlight.
  //widgets.set skips the value while the user is pressing the button, so it is tried again a little later
  async function showCurrent() {
    let done = true;
    if (current !== undefined && languages.includes(current)) {
      const wanted = current;
      if (await widgets.set(WIDGET_LIST, wanted)) {
        shown = wanted;
      } else {
        done = shown === wanted;
      }
    } else {
      shown = undefined;
      await widgets.unset(WIDGET_LIST);
    }
    clearTimeout(resyncTimer);
    resyncTimer = undefined;
    if (done) {
      resyncTries = 0;
    } else if (resyncTries < RESYNC_MAX) {
      resyncTries++;
      resyncTimer = setTimeout(() => { resyncTimer = undefined; sync(); }, RESYNC_MS);
    }
  }

  //A panel that is not installed gets no widget values
  function sync() {
    return enqueue(async () => {
      if (installed) {
        await showCurrent();
      }
    });
  }

  //Saves the panel when needed (it drops the widget values, so they are sent again); a failure is tried again later
  async function installNow() {
    const panelXml = xml();
    const { saved, ok } = await installPanel({ id: PANEL_ID, xml: panelXml, storage, log });
    if (saved) {
      widgets.reset();
      shown = undefined;
    }
    if (!ok) {
      log.warn({ 'Message': `The panel could not be installed, trying again in ${INSTALL_RETRY_MS / 1000} s`, 'Associated_Function': 'install()' });
      clearTimeout(installTimer);
      installTimer = setTimeout(() => { installTimer = undefined; install(); }, INSTALL_RETRY_MS);
      return;
    }
    clearTimeout(installTimer);
    installTimer = undefined;
    installed = true;
    await showCurrent();
  }

  //While the page of this macro is open the panel is never saved: the request waits until the page is closed or another page opens
  function install() {
    if (ownPageOpen) {
      panelDirty = true;
      return Promise.resolve();
    }
    panelDirty = false;
    return queue.queueTransition('Installing the language panel', () => enqueue(installNow));
  }

  function flushDirty() {
    if (panelDirty && !ownPageOpen) {
      install();
    }
  }

  function clearPending() {
    clearTimeout(pendingTimer);
    pendingTimer = undefined;
    pending = undefined;
  }

  function showAlert(text) {
    return attempt('showAlert()', 'Showing the alert', () => withTimeout(xapi.Command.UserInterface.Message.Alert.Display({
      Title: i18n.t('alertTitle'), Text: text, Duration: 10
    }), COMMAND_TIMEOUT_MS, 'Alert Display'));
  }

  //Closes the panel only while the page of this macro is the open one (Panel Close itself closes whatever panel is open)
  async function closeOwnPanel() {
    if (!ownPageOpen) {
      return;
    }
    ownPageOpen = false;
    await attempt('closeOwnPanel()', 'Closing the language panel', () => withTimeout(xapi.Command.UserInterface.Extensions.Panel.Close(), COMMAND_TIMEOUT_MS, 'Panel Close'));
    flushDirty();
  }

  //Runs in the transition queue; ticket is the number of the tap, a newer tap makes this one obsolete
  async function choose(language, ticket) {
    if (ticket !== selectionTicket) {
      return;
    }
    clearPending();
    if (!await setLanguage(language)) {
      await showAlert(i18n.t('failedText', { language: nativeName(language) }));
      return;
    }
    onSelected(language);
    await sync();
    if (config.closeAfterSelect) {
      await closeOwnPanel();
    }
  }

  async function ask(language) {
    clearPending();
    pending = language;
    pendingTimer = setTimeout(clearPending, (CONFIRM_SECONDS + CONFIRM_GRACE_SECONDS) * 1000);
    const shownPrompt = await attempt('ask()', 'Showing the confirmation', () => withTimeout(xapi.Command.UserInterface.Message.Prompt.Display({
      Title: i18n.t('confirmTitle'),
      Text: i18n.t('confirmText', { language: nativeName(language) }),
      FeedbackId: confirmFeedback(language),
      'Option.1': i18n.t('ok'),
      'Option.2': i18n.t('cancel'),
      Duration: CONFIRM_SECONDS
    }), COMMAND_TIMEOUT_MS, 'Prompt Display').then(() => true));
    if (!shownPrompt && pending === language) {
      clearPending();
    }
  }

  //A GroupButton sends 'pressed' and 'released' with the key as Value; only 'released' counts, so the highlight that follows is not held back
  //by the drag guard of the widgets module while the button is down
  async function onList(event) {
    if (event.Type !== 'released') {
      return;
    }
    try {
      if (!languages.includes(event.Value)) {
        log.warn({ 'Message': `The widget "${WIDGET_LIST}" sent "${event.Value}", which is not in the list. Nothing was changed`, 'Associated_Function': 'onList()' });
      } else {
        const language = event.Value;
        const ticket = ++selectionTicket;
        if (config.confirm) {
          await ask(language);
        } else {
          await queue.queueTransition('Selecting the language', () => choose(language, ticket));
        }
      }
    } finally {
      //The button shows what was tapped; the highlight goes back to the current language
      await sync();
    }
  }

  //Only the answer to the question that is open now counts; an older question, or one that timed out or was cancelled by a revert, does nothing
  function onPrompt(event) {
    if (!event || pending === undefined || event.FeedbackId !== confirmFeedback(pending)) {
      return;
    }
    const language = pending;
    clearPending();
    if (String(event.OptionId) === '1') {
      const ticket = ++selectionTicket;
      queue.queueTransition('Selecting the language', () => choose(language, ticket));
    }
  }

  //Registers a listener; an unknown path must never stop the start
  function listen(root, path, handler) {
    try {
      path.reduce((node, part) => node[part], root).on(handler);
    } catch (e) {
      log.warn({ 'Error': e, 'Message': `Cannot watch ${path.join(' ')}`, 'Associated_Function': 'listen()' });
    }
  }

  //Listeners first, then the language is read; the panel is installed by install()
  async function start() {
    widgets.on(WIDGET_LIST, onList);
    let languageSeen = false;
    listen(xapi.Config, ['UserInterface', 'Language'], (value) => {
      languageSeen = true;
      current = value;
      sync();
      if (onLanguage) {
        onLanguage(value);
      }
    });
    listen(xapi.Event, ['UserInterface', 'Extensions', 'Event', 'PageOpened'], (event) => {
      ownPageOpen = Boolean(event) && event.PageId === PAGE_ID;
      flushDirty();
    });
    listen(xapi.Event, ['UserInterface', 'Extensions', 'Event', 'PageClosed'], (event) => {
      if (event && event.PageId === PAGE_ID) {
        ownPageOpen = false;
        flushDirty();
      }
    });
    if (config.confirm) {
      listen(xapi.Event, ['UserInterface', 'Message', 'Prompt', 'Response'], onPrompt);
    }
    const initial = await readLanguage();
    if (!languageSeen) {
      current = initial;
    }
    i18n.onChange(() => install());
  }

  return { start, install, getCurrent: () => current, cancelPending: clearPending };
}
