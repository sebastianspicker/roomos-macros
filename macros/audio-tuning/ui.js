//The panel: XML, the handlers of the widgets (risky rows ask for the PIN), music mode and the sync of every widget with the values
import xapi from 'xapi';
import { installPanel } from '../shared/panel.js';
import { onOff } from '../shared/widgets.js';
import { listen } from '../shared/listen.js';
import { runCommand } from '../shared/common.js';
import { withTimeout, hasOwn } from '../shared/xapi.js';
import { config } from './config.js';
import {
  PANEL_ID, PAGES, PAGE_LOOKS, W, GROUP, MUSIC_MODE, MAX_ROWS, COMMAND_TIMEOUT_MS, TAB_SWITCH_MS, INSTALL_RETRY_MS, pageId, widgetId, adminLookId, userApplyId, userSaveId
} from './constants.js';
import { entriesOf } from './looks.js';
import { nameOf } from '../shared/looks.js';
import { PANEL_ORDER } from '../shared/panelOrder.js';

const MUSIC = 'Audio Microphones MusicMode';
const MUSIC_ROW = { key: MUSIC_MODE, base: MUSIC_MODE, kind: 'toggle', page: 'mics' };
const OWN_PAGES = PAGES.map(pageId).concat(PAGE_LOOKS);
const readStatus = (path) => withTimeout(Promise.resolve().then(() => xapi.status.get(path)), COMMAND_TIMEOUT_MS, `Status ${path}`);

//settings: of discovery.js; tuning: the engine (shared/tuningState.js); music: music mode is offered; gate: the PIN gate (undefined
//without risky settings); looks: the prepared looks of the administrator; userLooks: the slots; hidden(setting): the row is left out
export function createUi({ kit, widgets, storage, i18n, log, settings, tuning, music, gate, looks, userLooks, hidden }) {
  const t = i18n.t;
  //Widgets are only written after the panel exists on the device
  let ready = false;
  //The pages of this panel that are open; the panel is not saved meanwhile (saving can close the page on the device). lockTimer: a page
  //was closed and the PIN gate locks unless another page of the panel opens (switching pages closes one and opens the next, in either order)
  const openPages = new Set();
  let lockTimer;
  let panelDirty = false;
  let installing = Promise.resolve();
  let installTimer;
  let reading = Promise.resolve();
  let readQueued = false;
  let musicState;
  //The rows of the saved panel, and the pages whose cut rows were warned about
  let shown = [];
  const warned = [];

  const settingOf = (key) => settings.find((setting) => setting.key === key);
  const nameIn = (name) => name[i18n.lang()] || name.en;
  const status = (text) => (ready ? widgets.set(W.status, text) : Promise.resolve(false));

  //'Microphone 2: Level', or the name of config.connectorNames
  function rowName(setting) {
    const text = t(`row${setting.base}`);
    if (!setting.connector) {
      return text;
    }
    const own = hasOwn(config.connectorNames, `${setting.connector}.${setting.n}`) ? nameOf(config.connectorNames[`${setting.connector}.${setting.n}`]) : undefined;
    return `${own ? nameIn(own) : t(`conn${setting.connector}`, { connector: setting.n })}: ${text}`;
  }

  //The rows of a page: the bands of the equalizer editor first, then the order of config.settings; at most MAX_ROWS
  function rowsOf(page) {
    const rows = settings.filter((setting) => setting.page === page && !config.settings.includes(setting.base));
    for (const base of config.settings) {
      if (base === MUSIC_MODE) {
        rows.push(...(music && page === 'mics' ? [MUSIC_ROW] : []));
      } else {
        rows.push(...settings.filter((setting) => setting.base === base && setting.page === page && !hidden(setting)));
      }
    }
    if (rows.length > MAX_ROWS && !warned.includes(page)) {
      warned.push(page);
      log.warn({ 'Message': `The page ${page} has ${rows.length} rows, only the first ${MAX_ROWS} are shown (fewer settings or connectors in the configuration)`, 'Associated_Function': 'rowsOf()' });
    }
    return rows.slice(0, MAX_ROWS);
  }

  //*****[XML]****************************/
  function buildXml() {
    shown = [];
    const pages = [];
    for (const page of PAGES) {
      const rows = rowsOf(page);
      shown.push(...rows);
      if (rows.length > 0) {
        //A risky row has a text '(PIN)' in front of its widget
        const xmlRows = rows.map((row) => kit.row({
          name: rowName(row),
          widgets: [
            row.risky ? kit.text({ id: `${widgetId(row.key)}_pin`, text: t('pinHint'), size: 1, align: 'right' }) : '',
            row.kind === 'toggle' ? kit.toggle({ id: row.key === MUSIC_MODE ? W.musicMode : widgetId(row.key) }) : kit.spinner({ id: widgetId(row.key) })
          ]
        }));
        pages.push(kit.page({ id: pageId(page), name: t(`page${page[0].toUpperCase()}${page.slice(1)}`), rows: xmlRows }));
      }
    }
    const lookRows = looks.map((look, i) => kit.row({ name: nameIn(look.name), widgets: [kit.button({ id: adminLookId(i + 1), text: t('apply') })] }));
    for (let slot = 1; slot <= userLooks.slots; slot++) {
      lookRows.push(kit.row({
        name: t('look', { n: slot }),
        widgets: [kit.button({ id: userApplyId(slot), text: t('apply') }), kit.button({ id: userSaveId(slot), text: t('save') })]
      }));
    }
    lookRows.push(kit.row({ name: t('rowReset'), widgets: [kit.button({ id: W.reset, text: t('reset') })] }));
    lookRows.push(kit.row({ widgets: [kit.text({ id: W.status, size: 4, align: 'center' })] }));
    pages.push(kit.page({ id: PAGE_LOOKS, name: t('pageLooks'), rows: lookRows }));
    return kit.panel({ id: PANEL_ID, name: t('panelName'), location: config.location, icon: config.icon, order: PANEL_ORDER.AUDIO, pages });
  }

  //*****[Sync]***************************/
  //Every widget of the saved panel shows its value: a level with its unit ('14 dB'), a choice as the device names it, a toggle on or off
  function sync() {
    if (!ready) {
      return;
    }
    for (const row of shown) {
      if (row.key === MUSIC_MODE) {
        widgets.set(W.musicMode, onOff(musicState === 'On'));
        continue;
      }
      const value = tuning.value(row.path);
      const id = widgetId(row.key);
      if (row.kind === 'toggle') {
        widgets.set(id, onOff(value === 'On'));
      } else if (value === undefined) {
        widgets.unset(id);
      } else {
        widgets.set(id, row.unit ? `${value} dB` : String(value));
      }
    }
  }

  //*****[Install]************************/
  //Saves the panel when it changed (or is missing); a saved panel has lost its widget values, so everything is written again
  async function install() {
    clearTimeout(installTimer);
    installTimer = undefined;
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

  async function readMusic() {
    if (music) {
      try {
        musicState = String(await readStatus(MUSIC));
      } catch (e) {
        log.warn({ 'Error': e, 'Message': `${MUSIC} cannot be read`, 'Associated_Function': 'readMusic()' });
      }
    }
  }

  //Reads the values again (the panel was opened: someone may have changed them elsewhere); one read at a time
  function refresh() {
    //A refresh asked for while one waits to start is the same read (a click on the panel button is followed by PageOpened)
    if (readQueued) {
      return reading;
    }
    readQueued = true;
    reading = reading.then(() => { readQueued = false; return tuning.readGroup(GROUP); }).then(readMusic).then(sync).catch((e) => {
      log.error({ 'Error': e, 'Message': 'Reading the values again failed', 'Associated_Function': 'refresh()' });
    });
    return reading;
  }

  //*****[Changes]************************/
  //A change of a risky setting needs the PIN (or the unlock window); without it the widget shows the real value again
  async function change(setting, fn) {
    if (!setting.risky || await gate.request()) {
      fn();
    }
    sync();
  }

  //ASSUMPTION, to verify on a device: music mode only works in a call (Audio Microphones MusicMode Start outside a call does nothing or fails), so
  //outside a call (SystemUnit State NumberOfActiveCalls 0) switching it on writes nothing; switching it off always sends Stop
  async function setMusic(on) {
    let calls;
    if (on) {
      try {
        calls = Number(await readStatus('SystemUnit State NumberOfActiveCalls'));
      } catch (e) {
        log.warn({ 'Error': e, 'Message': 'The number of calls cannot be read', 'Associated_Function': 'setMusic()' });
      }
    }
    if (calls === 0) {
      status(t('statusCallOnly'));
    } else if (!await runCommand(`${MUSIC} ${on ? 'Start' : 'Stop'}`, () => xapi.command(`${MUSIC} ${on ? 'Start' : 'Stop'}`), { context: 'setMusic()' })) {
      status(t('statusSetFailed'));
    }
    await readMusic();
    sync();
  }

  //entries: what the look has for this device. A look that would change a risky setting asks for the PIN once and is applied whole or
  //not at all; without such a change the risky entries are left out, so a risky value that changes after the check is never written without the PIN
  async function applyLook(all, name) {
    //A row that is hidden now (noise removal while its mode is Disabled) is not switched either
    const entries = all.filter(({ key }) => !hidden(settingOf(key)));
    if (entries.length === 0) {
      status(t('statusUnavailable'));
      return;
    }
    await tuning.readGroup(GROUP);
    const isRisky = ({ key }) => settingOf(key).risky;
    const needed = entries.some((entry) => isRisky(entry) && tuning.value(settingOf(entry.key).path) !== entry.value);
    if (needed && !await gate.request()) {
      sync();
      return;
    }
    await tuning.applyEntries(GROUP, needed ? entries : entries.filter((entry) => !isRisky(entry)));
    status(t('statusApplied', { name }));
  }

  const applyAdmin = (look) => applyLook(entriesOf(settings, look.values, (problem) => log.warn({ 'Message': `looks[${look.i}]: ${problem}, it is skipped`, 'Associated_Function': 'applyAdmin()' })), nameIn(look.name));

  function applyUser(slot) {
    const values = userLooks.get(slot);
    if (!values) {
      status(t('statusEmpty', { n: slot }));
      return undefined;
    }
    return applyLook(entriesOf(settings, values), t('look', { n: slot }));
  }

  async function saveUser(slot) {
    await tuning.readGroup(GROUP);
    const values = tuning.capture(GROUP);
    for (const setting of settings.filter(hidden)) {
      delete values[setting.key];
    }
    const ok = await userLooks.save(slot, values);
    status(t(ok ? 'statusSaved' : 'statusSaveFailed', { n: slot }));
  }

  //Back to the values of the first start (no PIN: it only restores what the device had)
  async function reset() {
    const count = await tuning.reset(GROUP);
    status(t(count === undefined ? 'statusResetFailed' : 'statusReset'));
  }

  //*****[Handlers]***********************/
  //A toggle sends 'changed' with 'on' or 'off'; a button of a page counts with Type 'clicked'
  const onToggle = (fn) => (event) => (event.Type === 'changed' && (event.Value === 'on' || event.Value === 'off') ? fn(event.Value === 'on') : undefined);
  const onButton = (fn) => (event) => (event.Type === 'clicked' ? fn() : undefined);

  //Every handler belongs to exactly one WidgetId. The handlers of every setting are registered, also of a row that is hidden now
  function registerHandlers() {
    for (const setting of settings) {
      if (setting.kind === 'toggle') {
        widgets.on(widgetId(setting.key), onToggle((on) => change(setting, () => tuning.set(GROUP, setting.key, on ? 'On' : 'Off'))));
      } else {
        widgets.on(widgetId(setting.key), (event) => {
          //A press of a Spinner sends Type 'clicked' with Value 'increment' or 'decrement' (as in Image_Tuning)
          if (event.Type === 'clicked' && (event.Value === 'increment' || event.Value === 'decrement')) {
            return change(setting, () => tuning.step(GROUP, setting.key, event.Value === 'increment' ? 1 : -1));
          }
          return undefined;
        });
      }
    }
    if (music) {
      widgets.on(W.musicMode, onToggle(setMusic));
    }
    looks.forEach((look, i) => widgets.on(adminLookId(i + 1), onButton(() => applyAdmin(look))));
    for (let slot = 1; slot <= userLooks.slots; slot++) {
      widgets.on(userApplyId(slot), onButton(() => applyUser(slot)));
      widgets.on(userSaveId(slot), onButton(() => saveUser(slot)));
    }
    widgets.on(W.reset, onButton(reset));
    widgets.onPanel(PANEL_ID, () => refresh());
  }

  //*****[Lock]***************************/
  //The PIN gate locks when the panel is left or the device goes to standby: the unlock window ends and an open PIN prompt is cancelled
  //(its press is not applied, a late PIN is ignored)
  function lock() {
    if (gate) {
      gate.lock();
    }
  }

  //A page of the panel was closed. With no other page of it open the gate locks after TAB_SWITCH_MS, unless a page of it opens first
  function pagesClosed() {
    if (openPages.size > 0) {
      return;
    }
    clearTimeout(lockTimer);
    lockTimer = setTimeout(() => {
      lockTimer = undefined;
      if (openPages.size === 0) {
        lock();
        flushDirty();
      }
    }, TAB_SWITCH_MS);
  }

  //A page of the panel is open, or was closed a moment ago (the user may be switching pages)
  const ownPageOpen = () => openPages.size > 0 || lockTimer !== undefined;

  //The page listeners (PageOpened reads the values again), the lock on standby, music mode, then the panel
  async function start() {
    listen(xapi.Event, ['UserInterface', 'Extensions', 'Event', 'PageOpened'], (event) => {
      if (OWN_PAGES.includes(event && event.PageId)) {
        openPages.add(event.PageId);
        clearTimeout(lockTimer);
        lockTimer = undefined;
        refresh();
      } else if (openPages.size > 0) {
        //A page of another macro opened, so ours is gone even if its PageClosed got lost
        openPages.clear();
        pagesClosed();
      } else {
        flushDirty();
      }
    }, log);
    listen(xapi.Event, ['UserInterface', 'Extensions', 'Event', 'PageClosed'], (event) => {
      if (OWN_PAGES.includes(event && event.PageId)) {
        openPages.delete(event.PageId);
        pagesClosed();
      }
    }, log);
    listen(xapi.Status, ['Standby', 'State'], (value) => {
      if (value !== 'Off') {
        lock();
      }
    }, log);
    if (music) {
      //Music mode ends with the call
      listen(xapi.Status, ['Audio', 'Microphones', 'MusicMode'], (value) => {
        musicState = String(value);
        sync();
      }, log);
      await readMusic();
    }
    await rebuild();
  }

  return { registerHandlers, start, rebuild, sync, writeFailed: () => status(t('statusSetFailed')) };
}
