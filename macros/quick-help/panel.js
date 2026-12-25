//The help panel: one page per topic, rebuilt when the language changes, and the buttons that open a guide web page
import xapi from 'xapi';
import { attempt, withTimeout } from '../shared/xapi.js';
import { listen } from '../shared/listen.js';
import { installPanel, listPanelIds, removePanel } from '../shared/panel.js';
import { config } from './config.js';
import { PANEL_ID, PAGE_PREFIX, GUIDE_PREFIX, CLOSE_PREFIX, TEXT_PREFIX, URL_TEXT_SUFFIX, COMMAND_TIMEOUT_MS, INSTALL_RETRY_MS } from './constants.js';
import { pickText, pickLines, shortUrl } from './topics.js';
import { PANEL_ORDER } from '../shared/panelOrder.js';

//web: { display: true, clear: true } for what the device can do with a web view. The topics are given to start() and setTopics()
export function createHelpPanel({ web, widgets, kit, storage, i18n, log }) {
  let topics = [];
  const registered = new Set();
  let installTimer;
  //A topic page is open: the panel is saved when it closes, since saving can close the page
  let ownPageOpen = false;
  let panelDirty = false;
  //Installs run one at a time, in the order they were asked for
  let tail = Promise.resolve();

  function xml() {
    const pages = topics.map((topic) => {
      const rows = pickLines(topic, i18n.lang()).map((line, index) => kit.row({
        widgets: [kit.text({ id: `${TEXT_PREFIX}${topic.id}_${index + 1}`, text: line })]
      }));
      //The address as the last line of text, so it can be typed on a phone
      if (topic.url && config.showUrl) {
        rows.push(kit.row({ widgets: [kit.text({ id: `${TEXT_PREFIX}${topic.id}${URL_TEXT_SUFFIX}`, text: shortUrl(topic.url) })] }));
      }
      if (topic.url && web.display) {
        const buttons = [kit.button({ id: GUIDE_PREFIX + topic.id, text: i18n.t('openGuide') })];
        if (web.clear) {
          buttons.push(kit.button({ id: CLOSE_PREFIX + topic.id, text: i18n.t('closeGuide') }));
        }
        rows.push(kit.row({ widgets: buttons }));
      }
      return kit.page({ id: PAGE_PREFIX + topic.id, name: pickText(topic.title, i18n.lang()), rows });
    });
    return kit.panel({ id: PANEL_ID, name: i18n.t('panelName'), location: config.location, icon: 'Info', order: PANEL_ORDER.GUIDE, pages });
  }

  //The target of the topic, else the global one ('' is the device default)
  const target = (topic) => {
    const wanted = topic && topic.webViewTarget !== undefined ? topic.webViewTarget : config.webViewTarget;
    return wanted ? { Target: wanted } : {};
  };

  async function installNow() {
    if (topics.length === 0) {
      log.warn({ 'Message': 'No topic is left, so no panel is installed', 'Associated_Function': 'install()' });
      if ((await listPanelIds()).includes(PANEL_ID)) {
        await removePanel(PANEL_ID);
      }
      return;
    }
    const { ok } = await installPanel({ id: PANEL_ID, xml: xml(), storage, log });
    clearTimeout(installTimer);
    installTimer = undefined;
    if (!ok) {
      log.warn({ 'Message': `The panel could not be installed, trying again in ${INSTALL_RETRY_MS / 1000} s`, 'Associated_Function': 'install()' });
      installTimer = setTimeout(() => { installTimer = undefined; install(); }, INSTALL_RETRY_MS);
    }
  }

  function install() {
    if (ownPageOpen) {
      panelDirty = true;
      return Promise.resolve();
    }
    panelDirty = false;
    tail = tail.then(installNow).catch((e) => log.error({ 'Error': e, 'Message': 'Installing the help panel failed', 'Associated_Function': 'install()' }));
    return tail;
  }

  const display = (entry) => attempt('openGuide()', 'Opening the guide', () => withTimeout(
    xapi.Command.UserInterface.WebView.Display({ Url: entry.url, ...target(entry) }), COMMAND_TIMEOUT_MS, 'WebView Display'));

  const clear = (entry) => attempt('closeGuide()', 'Closing the guide', () => withTimeout(
    xapi.Command.UserInterface.WebView.Clear(target(entry)), COMMAND_TIMEOUT_MS, 'WebView Clear'));

  //Widget ids are matched exactly; only a tap ('clicked') counts. The topic is looked up when the button is tapped
  function register(list) {
    for (const topic of list) {
      if (!topic.url || !web.display || registered.has(topic.id)) {
        continue;
      }
      registered.add(topic.id);
      const current = () => topics.find((entry) => entry.id === topic.id) || {};
      widgets.on(GUIDE_PREFIX + topic.id, (event) => (event.Type === 'clicked' && current().url ? display(current()) : undefined));
      if (web.clear) {
        widgets.on(CLOSE_PREFIX + topic.id, (event) => (event.Type === 'clicked' ? clear(current()) : undefined));
      }
    }
  }

  //A new list of topics: the panel is built again and saved only when its XML changed
  function setTopics(list) {
    topics = list;
    register(list);
    return install();
  }

  function flushDirty() {
    if (panelDirty && !ownPageOpen) {
      install();
    }
  }

  function start(list) {
    listen(xapi.Event, ['UserInterface', 'Extensions', 'Event', 'PageOpened'], (event) => {
      ownPageOpen = Boolean(event) && String(event.PageId).startsWith(PAGE_PREFIX);
      flushDirty();
    }, log);
    listen(xapi.Event, ['UserInterface', 'Extensions', 'Event', 'PageClosed'], (event) => {
      if (event && String(event.PageId).startsWith(PAGE_PREFIX)) {
        ownPageOpen = false;
        flushDirty();
      }
    }, log);
    i18n.onChange(() => install());
    return setTopics(list);
  }

  return { start, setTopics };
}
