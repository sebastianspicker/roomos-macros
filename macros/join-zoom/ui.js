//The panel "Join Zoom": XML, widget handlers and sync with the form ('prompts': a button that starts the questions)
import xapi from 'xapi';
import { installPanel } from '../shared/panel.js';
import { listen } from '../shared/listen.js';
import { config } from './config.js';
import { PANEL_JOIN, PAGE_JOIN, PAGE_PERSONAL, OWN_PAGES, W, ROLE_PARTICIPANT, ROLE_HOST } from './constants.js';
import { maskSecret } from './rules.js';
import { PANEL_ORDER } from '../shared/panelOrder.js';

export function createUi({ kit, widgets, storage, i18n, log, form, personal }) {
  const t = i18n.t;
  const prompting = () => config.style === 'prompts';
  const personalOn = () => config.personal.enabled === true;
  //Widgets are only written after the panel exists on the device
  let ready = false;
  let installing = Promise.resolve();
  //true while a page of this panel is the open one; the panel is not saved then (saving can close the page on the device)
  let ownPageOpen = false;
  let dirty = false;

  //*****[XML]****************************/
  function buildXml() {
    const pages = [];
    if (!prompting()) {
      const digits = config.meetingIdDigits;
      pages.push(kit.page({
        id: PAGE_JOIN,
        name: t('pageJoin'),
        rows: [
          kit.row({
            name: t('rowMeetingId'),
            widgets: [kit.text({ id: W.meetingId, text: t('meetingIdEmpty', digits), size: 3, align: 'left' }), kit.button({ id: W.meetingIdEnter, text: t('enter'), size: 1 })]
          }),
          kit.row({
            name: t('rowPasscode'),
            widgets: [kit.text({ id: W.passcode, text: t('passcodeEmpty'), size: 3, align: 'left' }), kit.button({ id: W.passcodeEnter, text: t('enter'), size: 1 })]
          }),
          kit.row({
            name: t('rowRole'),
            widgets: [kit.groupButton({ id: W.role, options: [{ key: ROLE_PARTICIPANT, name: t('roleParticipant') }, { key: ROLE_HOST, name: t('roleHost') }] })]
          }),
          kit.row({ name: t('rowHostKey'), widgets: [kit.text({ id: W.hostKey, text: t('hostKeyEmpty'), size: 4, align: 'center' })] }),
          kit.row({ widgets: [kit.button({ id: W.connect, text: t('connect'), size: 4 })] })
        ]
      }));
      if (personalOn()) {
        pages.push(kit.page({
          id: PAGE_PERSONAL,
          name: t('pagePersonal'),
          rows: [
            kit.row({ name: t('rowPersonalStart'), widgets: [kit.button({ id: W.personalStart, text: t('personalStart'), size: 4 })] }),
            kit.row({
              name: t('rowPersonalStatus'),
              widgets: [kit.text({ id: W.personalInfo, text: t('personalInfo', personal.emptyInfo()), size: 4, fontSize: 'small', align: 'center' })]
            }),
            kit.row({
              name: t('rowPersonalUpdate'),
              widgets: [kit.button({ id: W.storeMeetingId, text: t('storeMeetingId'), size: 2 }), kit.button({ id: W.storePasscode, text: t('storePasscode'), size: 2 })]
            }),
            kit.row({
              widgets: [kit.button({ id: W.storeHostKey, text: t('storeHostKey'), size: 2 }), kit.button({ id: W.personalClear, text: t('personalClear'), size: 2 })]
            })
          ]
        }));
      }
    }
    return kit.panel({ id: PANEL_JOIN, name: t('panelName'), location: config.location, icon: config.icon, order: PANEL_ORDER.JOIN_ZOOM, pages });
  }

  //*****[Sync]***************************/
  //Writes the form to the widgets; a value the widget shows already is not sent again
  async function sync() {
    if (!ready || prompting()) {
      return;
    }
    const data = form.get();
    await Promise.all([
      widgets.set(W.meetingId, data.meetingId === '' ? t('meetingIdEmpty', config.meetingIdDigits) : t('meetingIdValue', { id: data.meetingId })),
      widgets.set(W.passcode, data.passcode === '' ? t('passcodeEmpty') : t('passcodeValue', { value: maskSecret(data.passcode) })),
      widgets.set(W.hostKey, data.hostKey === '' ? t('hostKeyEmpty') : t('hostKeyValue', { value: maskSecret(data.hostKey) })),
      widgets.set(W.role, data.role),
      personalOn() ? widgets.set(W.personalInfo, t('personalInfo', personal.info())) : undefined
    ]);
  }

  const syncSoon = () => {
    sync().catch((e) => log.error({ 'Error': e, 'Message': 'Updating the widgets failed', 'Associated_Function': 'sync()' }));
  };

  //*****[Install]************************/
  //Saves the panel when it changed (or is missing); a saved panel has lost its widget values, so everything is written again
  async function install() {
    const result = await installPanel({ id: PANEL_JOIN, xml: buildXml(), storage, log });
    if (result.saved) {
      widgets.reset();
    }
    ready = result.ok;
    await sync();
  }

  function rebuild() {
    if (ownPageOpen) {
      dirty = true;
      return Promise.resolve();
    }
    dirty = false;
    installing = installing.then(install).catch((e) => {
      log.error({ 'Error': e, 'Message': 'Saving the panel failed', 'Associated_Function': 'rebuild()' });
    });
    return installing;
  }

  //*****[Handlers]***********************/
  const released = (handler) => (event) => (event.Type === 'released' ? handler(event) : undefined);

  function registerHandlers() {
    widgets.onPanel(PANEL_JOIN, () => (prompting() ? form.start() : syncSoon()));
    widgets.on(W.meetingIdEnter, released(() => form.askMeetingId()));
    widgets.on(W.passcodeEnter, released(() => form.askPasscode()));
    widgets.on(W.role, released((event) => form.setRole(event.Value)));
    widgets.on(W.connect, released(() => form.connect()));
    widgets.on(W.storeMeetingId, released(() => (personalOn() ? personal.store('meetingId') : undefined)));
    widgets.on(W.storePasscode, released(() => (personalOn() ? personal.store('passcode') : undefined)));
    widgets.on(W.storeHostKey, released(() => (personalOn() ? personal.store('hostKey') : undefined)));
    widgets.on(W.personalStart, released(() => (personalOn() ? personal.startRoom() : undefined)));
    widgets.on(W.personalClear, released(() => (personalOn() ? personal.clear() : undefined)));
  }

  //An unknown path must never stop the start
  const listenEvent = (path, handler) => listen(xapi.Event, path, handler, log);

  async function start() {
    //ASSUMPTION, to verify on a device: Event UserInterface Extensions Event PageOpened and PageClosed have { PageId } of the page
    //(PageOpened also for a page of another panel), and the panel is not saved while a page of it is open
    //The widgets show the form when a page of the panel opens (the device may have dropped their values)
    listenEvent(['UserInterface', 'Extensions', 'Event', 'PageOpened'], (event) => {
      ownPageOpen = Boolean(event) && OWN_PAGES.includes(event.PageId);
      if (ownPageOpen) {
        syncSoon();
      } else if (dirty) {
        rebuild();
      }
    });
    listenEvent(['UserInterface', 'Extensions', 'Event', 'PageClosed'], (event) => {
      if (event && OWN_PAGES.includes(event.PageId)) {
        ownPageOpen = false;
        if (dirty) {
          rebuild();
        }
      }
    });
    i18n.onChange(() => rebuild());
    await rebuild();
  }

  return { registerHandlers, start, sync: syncSoon };
}
