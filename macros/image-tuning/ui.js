//The panel: XML, the handlers of the widgets and the sync of every widget with the values of the selected camera
import xapi from 'xapi';
import { installPanel } from '../shared/panel.js';
import { onOff } from '../shared/widgets.js';
import { listen } from '../shared/listen.js';
import { config } from './config.js';
import {
  PANEL_ID, PAGE_IMAGE, PAGE_LOOKS, W, BACKLIGHT, INSTALL_RETRY_MS, TAB_SWITCH_MS, spinnerId, autoId, autoTextId, adminLookId, userApplyId, userSaveId
} from './constants.js';
import { userEntries } from './looks.js';
import { PANEL_ORDER } from '../shared/panelOrder.js';

const OWN_PAGES = [PAGE_IMAGE, PAGE_LOOKS];

//cameras: [{ id, settings }]; tuning: tuning.js; looks: the prepared looks of the administrator; userLooks: the slots of the users
export function createUi({ kit, widgets, storage, i18n, log, cameras, tuning, looks, userLooks }) {
  const t = i18n.t;
  let selected = cameras[0].id;
  //Widgets are only written after the panel exists on the device
  let ready = false;
  //The pages of this panel that are open; the panel is not saved meanwhile (saving can close the page on the device).
  //pageTimer: a page was closed a moment ago, the user may be switching pages
  const openPages = new Set();
  let pageTimer;
  let panelDirty = false;
  let installing = Promise.resolve();
  let installTimer;
  let reading = Promise.resolve();
  let readQueued = false;

  //The rows are the same for every camera: a setting that one of the cameras has, in the order of config.settings
  const has = (camera, key) => camera.settings.some((setting) => setting.key === key);
  let keys;
  let levels;
  let withBw;
  let withCameras;
  let modes;
  const withMode = (key) => modes.includes(key);
  function layout() {
    keys = config.settings.filter((key) => cameras.some((camera) => has(camera, key)));
    levels = keys.filter((key) => key !== BACKLIGHT);
    withBw = cameras.some((camera) => tuning.hasBw(camera.id));
    withCameras = cameras.length > 1;
    modes = keys.filter((key) => cameras.some((camera) => camera.settings.some((setting) => setting.key === key && setting.modePath)));
  }
  layout();
  const rowName = (key) => t(`row${key}`);
  const lookName = (look) => look.name[i18n.lang()] || look.name.en;

  //*****[XML]****************************/
  function buildXml() {
    const imageRows = [];
    if (withCameras) {
      const options = [...cameras].sort((a, b) => Number(a.id) - Number(b.id)).map((camera) => ({ key: camera.id, name: t('camera', { id: camera.id }) }));
      imageRows.push(kit.row({ name: t('rowCamera'), widgets: [kit.groupButton({ id: W.camera, options })] }));
    }
    for (const key of keys) {
      if (key === BACKLIGHT) {
        imageRows.push(kit.row({ name: rowName(key), widgets: [kit.toggle({ id: W.backlight })] }));
      } else {
        const widgetsOfRow = [kit.spinner({ id: spinnerId(key) })];
        if (withMode(key)) {
          widgetsOfRow.push(kit.text({ id: autoTextId(key), text: t('auto'), size: 1, align: 'right' }), kit.toggle({ id: autoId(key) }));
        }
        imageRows.push(kit.row({ name: rowName(key), widgets: widgetsOfRow }));
      }
    }
    if (withBw) {
      imageRows.push(kit.row({ name: t('rowBw'), widgets: [kit.toggle({ id: W.bw })] }));
    }
    const lookRows = looks.map((look, i) => kit.row({ name: lookName(look), widgets: [kit.button({ id: adminLookId(i + 1), text: t('apply') })] }));
    for (let slot = 1; slot <= userLooks.slots; slot++) {
      lookRows.push(kit.row({
        name: t('look', { n: slot }),
        widgets: [kit.button({ id: userApplyId(slot), text: t('apply') }), kit.button({ id: userSaveId(slot), text: t('save') })]
      }));
    }
    lookRows.push(kit.row({ name: t('rowReset'), widgets: [kit.button({ id: W.reset, text: t('reset') })] }));
    lookRows.push(kit.row({ widgets: [kit.text({ id: W.status, size: 4, align: 'center' })] }));
    return kit.panel({
      id: PANEL_ID,
      name: t('panelName'),
      location: config.location,
      icon: config.icon,
      order: PANEL_ORDER.IMAGE,
      pages: [kit.page({ id: PAGE_IMAGE, name: t('pageImage'), rows: imageRows }), kit.page({ id: PAGE_LOOKS, name: t('pageLooks'), rows: lookRows })]
    });
  }

  //*****[Sync]***************************/
  const show = (id, value) => (ready ? widgets.set(id, String(value)) : Promise.resolve(false));
  const clear = (id) => (ready ? widgets.unset(id) : Promise.resolve(false));

  //Every widget shows the value of the selected camera; a setting it does not have shows nothing (a toggle off)
  function sync() {
    if (!ready) {
      return;
    }
    if (withCameras) {
      show(W.camera, selected);
    }
    for (const key of levels) {
      const setting = tuning.settingOf(selected, key);
      const value = setting ? tuning.value(setting.path) : undefined;
      if (value === undefined) {
        clear(spinnerId(key));
      } else {
        show(spinnerId(key), value);
      }
      if (withMode(key)) {
        show(autoId(key), onOff(Boolean(setting && setting.modePath) && tuning.value(setting.modePath) === 'Auto'));
      }
    }
    if (keys.includes(BACKLIGHT)) {
      const setting = tuning.settingOf(selected, BACKLIGHT);
      show(W.backlight, onOff(Boolean(setting) && tuning.value(setting.path) === 'On'));
    }
    if (withBw) {
      show(W.bw, onOff(tuning.isBw(selected)));
    }
  }

  const status = (text) => show(W.status, text);

  //*****[Install]************************/
  //Saves the panel when it changed (or is missing); a saved panel has lost its widget values, so everything is written again
  async function install() {
    clearTimeout(installTimer);
    installTimer = undefined;
    //Only now: until the panel is saved, a new camera has no rows whose widgets could be set
    layout();
    const result = await installPanel({ id: PANEL_ID, xml: buildXml(), storage, log });
    if (result.saved) {
      widgets.reset();
    }
    if (!result.ok) {
      log.warn({ 'Message': `The panel could not be installed, trying again in ${INSTALL_RETRY_MS / 1000} s`, 'Associated_Function': 'install()' });
      clearTimeout(installTimer);
      installTimer = setTimeout(() => { installTimer = undefined; rebuild(); }, INSTALL_RETRY_MS);
      return;
    }
    ready = ready || result.ok;
    sync();
  }

  //One install at a time; while a page of this panel is open the panel is never saved: the request waits until the page is
  //closed or another page opens
  const ownPageOpen = () => openPages.size > 0 || pageTimer !== undefined;

  function rebuild() {
    if (ownPageOpen()) {
      panelDirty = true;
      return Promise.resolve();
    }
    panelDirty = false;
    installing = installing.then(install).catch((e) => {
      log.error({ 'Error': e, 'Message': 'Saving the panel failed', 'Associated_Function': 'rebuild()' });
    });
    return installing;
  }

  function flushDirty() {
    if (panelDirty && !ownPageOpen()) {
      rebuild();
    }
  }

  //Reads the values of the selected camera again (the panel was opened: someone may have changed them elsewhere); one read at a time
  function refresh() {
    //A refresh asked for while one waits to start is the same read (a click on the panel button is followed by PageOpened)
    if (readQueued) {
      return reading;
    }
    readQueued = true;
    reading = reading.then(() => { readQueued = false; return tuning.readGroup(selected); }).then(sync).catch((e) => {
      log.error({ 'Error': e, 'Message': 'Reading the values again failed', 'Associated_Function': 'refresh()' });
    });
    return reading;
  }

  //*****[Handlers]***********************/
  //A toggle sends 'changed' with 'on' or 'off'; the widget shows the real state afterwards (also when nothing could be changed)
  const onToggle = (fn) => (event) => {
    if (event.Type === 'changed' && (event.Value === 'on' || event.Value === 'off')) {
      fn(event.Value === 'on');
      sync();
    }
  };
  //A button of a page counts with Type 'clicked' (as in SIP_Join)
  const onButton = (fn) => (event) => (event.Type === 'clicked' ? fn() : undefined);

  async function select(id) {
    selected = id;
    sync();
    await refresh();
  }

  //The actions below keep the camera that was selected at the tap (a selection during a read must not change their camera)
  //entries: what the look has for that camera; a look without any of its settings is not applied
  async function applyLook(id, entries, name) {
    if (entries.length === 0) {
      status(t('statusUnavailable'));
      return;
    }
    await tuning.applyEntries(id, entries);
    status(t('statusApplied', { name }));
  }

  const applyAdmin = (look) => {
    const id = selected;
    return applyLook(id, look.entries[id] || [], lookName(look));
  };

  function applyUser(slot) {
    const id = selected;
    const values = userLooks.get(slot);
    if (!values) {
      status(t('statusEmpty', { n: slot }));
      return undefined;
    }
    return applyLook(id, userEntries(cameras.find((camera) => camera.id === id), values), t('look', { n: slot }));
  }

  async function saveUser(slot) {
    const id = selected;
    await tuning.readGroup(id);
    const ok = await userLooks.save(slot, tuning.capture(id));
    status(t(ok ? 'statusSaved' : 'statusSaveFailed', { n: slot }));
  }

  async function reset() {
    const id = selected;
    const count = await tuning.reset(id, { clearBw: true });
    status(t(count === undefined ? 'statusResetFailed' : 'statusReset'));
  }

  //Every handler belongs to exactly one WidgetId
  function registerHandlers() {
    widgets.on(W.camera, (event) => {
      if (event.Type === 'released' && cameras.some((camera) => camera.id === event.Value)) {
        return select(event.Value);
      }
      return undefined;
    });
    //Also for the settings no camera has now: one that is connected later may have them
    for (const key of config.settings.filter((entry) => entry !== BACKLIGHT)) {
      widgets.on(spinnerId(key), (event) => {
        //ASSUMPTION, to verify on a device: a press of a Spinner sends Widget Action Type 'clicked' with Value 'increment' or 'decrement' (and 'pressed' / 'released' before it)
        if (event.Type === 'clicked' && (event.Value === 'increment' || event.Value === 'decrement')) {
          tuning.step(selected, key, event.Value === 'increment' ? 1 : -1);
          sync();
        }
      });
      widgets.on(autoId(key), onToggle((on) => tuning.setAuto(selected, key, on)));
    }
    if (config.settings.includes(BACKLIGHT)) {
      widgets.on(W.backlight, onToggle((on) => tuning.setBacklight(selected, on)));
    }
    widgets.on(W.bw, onToggle((on) => tuning.setBw(selected, on)));
    looks.forEach((look, i) => widgets.on(adminLookId(i + 1), onButton(() => applyAdmin(look))));
    for (let slot = 1; slot <= userLooks.slots; slot++) {
      widgets.on(userApplyId(slot), onButton(() => applyUser(slot)));
      widgets.on(userSaveId(slot), onButton(() => saveUser(slot)));
    }
    widgets.on(W.reset, onButton(reset));
    widgets.onPanel(PANEL_ID, () => refresh());
  }

  //With no page of the panel open for TAB_SWITCH_MS, a save that waited is done
  function pagesClosed() {
    if (openPages.size > 0) {
      return;
    }
    clearTimeout(pageTimer);
    pageTimer = setTimeout(() => {
      pageTimer = undefined;
      flushDirty();
    }, TAB_SWITCH_MS);
  }

  //The page listeners (PageOpened reads the values again, as Camera_Control reads its presets), then the panel
  async function start() {
    listen(xapi.Event, ['UserInterface', 'Extensions', 'Event', 'PageOpened'], (event) => {
      if (OWN_PAGES.includes(event && event.PageId)) {
        openPages.add(event.PageId);
        clearTimeout(pageTimer);
        pageTimer = undefined;
        refresh();
      } else {
        //A page of another macro opened, so ours is gone even if its PageClosed got lost
        openPages.clear();
        pagesClosed();
      }
    }, log);
    listen(xapi.Event, ['UserInterface', 'Extensions', 'Event', 'PageClosed'], (event) => {
      if (OWN_PAGES.includes(event && event.PageId)) {
        openPages.delete(event.PageId);
        pagesClosed();
      }
    }, log);
    await rebuild();
  }

  return { registerHandlers, start, rebuild, sync: (id) => (id === undefined || id === selected ? sync() : undefined), writeFailed: () => status(t('statusSetFailed')) };
}
