//The panel: XML, the sync of every widget with the list of macros, and the handlers. EVERY handler asks the PIN gate first; the
//device is only read after the PIN. Switching is staged: a toggle records the wish, "Apply changes" does it after a question
import xapi from 'xapi';
import { installPanel } from '../shared/panel.js';
import { isOn, onOff } from '../shared/widgets.js';
import { listen, guarded } from '../shared/listen.js';
import { byName } from '../shared/macros.js';
import { config } from './config.js';
import {
  macroName, deviceName, PANEL_ID, PAGES, W, macroWidgetId, sizeWidgetId, APPLY_FEEDBACK_ID, KEY_ROWS, ALERT_SECONDS, PROMPT_SECONDS, INSTALL_RETRY_MS, TAB_SWITCH_MS
} from './constants.js';
import {
  switchable, safeName, listMacros, readMacros, summarize, formatKb, runtimeStatus, setMacroActive, restartRuntime, showAlert, runCommand
} from './device.js';
import { PANEL_ORDER } from '../shared/panelOrder.js';

//What a data widget shows when there is nothing (yet) to show
const NEUTRAL = '–';

const OWN_PAGES = Object.keys(PAGES).map((key) => PAGES[key]);

export function createUi({ kit, widgets, gate, storage, i18n, log }) {
  const t = i18n.t;
  //Widgets are only written after the panel exists on the device
  let ready = false;
  //rows: the rows of the panel that is on the device ([{ name, toggle }], the index is the number in the widget ids);
  //wantedRows: the rows the next save of the panel is built from
  let rows = [];
  let wantedRows = [];
  //The last reading of the device (after the PIN): { macros, byName, hidden, runtime, summary }
  let current;
  //name -> 'True' | 'False': the changes that wait for "Apply changes"
  const pending = new Map();
  let refreshing;
  //The pages of this macro that are open; the panel is not saved meanwhile (saving can close it). lockTimer: a page was closed
  //and the panel locks unless another page of it opens (switching pages closes one and opens the next, in either order)
  const openPages = new Set();
  let lockTimer;
  let panelDirty = false;
  let installing = Promise.resolve();
  let installRetry;
  //The question "apply the changes?" is open / ran out
  let applyOpen = false;
  let applyStale = false;
  let applyTimer;
  let applying = false;
  //What the question showed: name -> 'True' | 'False'. Only a wish that is still the same is carried out
  let applySnapshot;
  //A panel is being saved: toggle events are ignored meanwhile (the index may belong to another macro afterwards)
  let installBusy = false;
  //Counts lock() calls: a reading that started before a lock() is dropped
  let lockGen = 0;

  const alertText = (text) => showAlert(t('alertTitle'), text, ALERT_SECONDS);
  const canSwitch = (name) => name !== deviceName && switchable(name, { self: macroName, protectedMacros: config.protectedMacros });

  //*****[XML]****************************/
  function buildXml(target) {
    const textRow = (name, id, size = 3) => kit.row({ name: t(name), widgets: [kit.text({ id, text: NEUTRAL, size })] });
    const overview = [
      textRow('rowRuntime', W.runtime),
      textRow('rowCount', W.count),
      textRow('rowUsage', W.usage),
      textRow('rowStatus', W.warning),
      textRow('rowPending', W.pending),
      textRow('rowNotice', W.notice),
      kit.row({ widgets: [kit.button({ id: W.refresh, text: t('buttonRefresh'), size: 2 }), kit.button({ id: W.apply, text: t('buttonApply'), size: 2 })] })
    ];
    const macroRows = target.length === 0
      ? [kit.row({ widgets: [kit.text({ id: W.hint, text: t('noRowsText'), size: 4 })] })]
      : target.map((row, i) => kit.row({
        name: safeName(row.name),
        widgets: [kit.text({ id: sizeWidgetId(i), text: NEUTRAL, size: row.toggle ? 3 : 4 }), row.toggle && kit.toggle({ id: macroWidgetId(i) })]
      }));
    return kit.panel({
      id: PANEL_ID,
      name: t('panelName'),
      location: config.location,
      icon: config.icon,
      order: PANEL_ORDER.MACROS,
      pages: [kit.page({ id: PAGES.overview, name: t('pageOverview'), rows: overview }), kit.page({ id: PAGES.macros, name: t('pageMacros'), rows: macroRows })]
    });
  }

  //*****[Sync]***************************/
  const show = (id, value) => (ready ? widgets.set(id, value) : Promise.resolve(false));

  //What a toggle shows: the wish if there is one, else the state of the device
  const wanted = (name) => {
    const entry = current && current.byName.get(name);
    return pending.has(name) ? pending.get(name) : entry && entry.active;
  };

  //The list of the device differs from the panel on the screen; the panel is saved when it is closed
  const listChanged = () => JSON.stringify(wantedRows) !== JSON.stringify(rows);

  function syncPending() {
    const count = pending.size;
    show(W.pending, count === 0 ? t('pendingNone') : count === 1 ? t('pendingOne') : t('pendingMany', { count }));
  }

  function syncRow(index) {
    const row = rows[index];
    const entry = current && current.byName.get(row.name);
    //The macro is not in the list any more: nothing to show, the toggle is ignored
    if (!entry) {
      show(sizeWidgetId(index), NEUTRAL);
      if (row.toggle) {
        widgets.unset(macroWidgetId(index));
      }
      return;
    }
    const size = (entry.version ? `${entry.version} · ` : '') + (entry.bytes !== undefined ? `${formatKb(entry.bytes, i18n.lang())} KB` : t('unknown'));
    let state = '';
    if (!row.toggle) {
      state = `, ${entry.active === undefined ? t('unknown') : t(entry.active === 'True' ? 'stateOn' : 'stateOff')}`;
    }
    show(sizeWidgetId(index), size + state);
    if (row.toggle) {
      const value = wanted(row.name);
      if (value === undefined) {
        widgets.unset(macroWidgetId(index));
      } else {
        show(macroWidgetId(index), onOff(value === 'True'));
      }
    }
  }

  function syncAll() {
    if (!ready || !current) {
      return;
    }
    const lang = i18n.lang();
    const { summary, macros } = current;
    const params = { used: formatKb(summary.totalBytes, lang), limit: config.storageLimitKb, percent: Math.floor(summary.percent) };
    const active = macros.filter((macro) => macro.active === 'True').length;
    const unknown = macros.filter((macro) => macro.active === undefined).length;
    show(W.runtime, current.runtime || t('unknown'));
    show(W.count, t('countText', { active, total: macros.length }) + (unknown > 0 ? t('countUnknownText', { unknown }) : '') + (current.hidden > 0 ? t('hiddenText', { hidden: current.hidden }) : ''));
    show(W.usage, t(summary.unknown > 0 ? 'usageAtLeastText' : 'usageText', params));
    show(W.warning, summary.warn ? t('usageWarnText', { percent: params.percent, warn: config.warnPercent }) : t('usageOkText'));
    show(W.notice, listChanged() ? t('listChangedText') : NEUTRAL);
    syncPending();
    rows.forEach((row, index) => syncRow(index));
  }

  //*****[Reading]************************/
  //A wish only exists for a macro that has a toggle on the panel the user sees (a row of rows), is still in the list, can be
  //switched and has a known state; it is dropped when it is in the wished state already
  function prunePending() {
    if (!current) {
      return;
    }
    const toggled = new Set(rows.filter((row) => row.toggle).map((row) => row.name));
    for (const [name, value] of [...pending]) {
      const entry = current.byName.get(name);
      if (!toggled.has(name) || !entry || !canSwitch(name) || entry.active === undefined || entry.active === value) {
        pending.delete(name);
      }
    }
  }

  async function storeRows(next) {
    try {
      await storage.write(KEY_ROWS, next);
    } catch (e) {
      log.error({ 'Error': e, 'Message': 'The rows of the panel cannot be remembered', 'Associated_Function': 'storeRows()' });
    }
  }

  //Resolves true when the device was read. The panel on the screen keeps its rows (and so the index to name map); a changed list
  //is saved when no page of the panel is open
  async function readDevice() {
    const gen = lockGen;
    const macros = await readMacros();
    if (!macros) {
      if (gen === lockGen) {
        await alertText(t('readFailedText'));
      }
      return false;
    }
    const runtime = await runtimeStatus();
    //The panel was locked meanwhile: nothing of this reading is shown
    if (gen !== lockGen) {
      return false;
    }
    //The macros that can be switched come first, then the protected ones (listed without a toggle), then the storage macros
    //and this macro, so that maxRows leaves those out first
    const rank = (name) => (canSwitch(name) ? 0 : config.protectedMacros.includes(name) ? 1 : 2);
    macros.sort((a, b) => (rank(a.name) - rank(b.name)) || byName(a, b));
    const shown = macros.slice(0, config.maxRows);
    const hidden = macros.length - shown.length;
    if (hidden > 0) {
      const names = macros.slice(config.maxRows).map((macro) => safeName(macro.name));
      log.info({ 'Message': `${hidden} macro(s) are not rows of the panel (maxRows is ${config.maxRows}): ${names.slice(0, 10).join(', ')}${names.length > 10 ? ` and ${names.length - 10} more` : ''}`, 'Associated_Function': 'readDevice()' });
    }
    current = {
      macros,
      byName: new Map(macros.map((macro) => [macro.name, macro])),
      hidden,
      runtime,
      summary: summarize(macros, { limitKb: config.storageLimitKb, warnPercent: config.warnPercent })
    };
    const next = shown.map((macro) => ({ name: macro.name, toggle: canSwitch(macro.name) && macro.active !== undefined }));
    if (JSON.stringify(next) !== JSON.stringify(wantedRows)) {
      wantedRows = next;
      await storeRows(next);
      //Saving a panel can close it: it is saved when every page of it is closed
      panelDirty = true;
    }
    prunePending();
    syncAll();
    flushDirty();
    return true;
  }

  //One reading at a time; a call during a reading gets the same one
  function refresh() {
    if (!refreshing) {
      const run = readDevice().finally(() => {
        if (refreshing === run) {
          refreshing = undefined;
        }
      });
      refreshing = run;
    }
    return refreshing;
  }

  //The panel was opened: the PIN first, then the device is read
  async function onOpened() {
    if (!await gate.request()) {
      return;
    }
    if (openPages.size === 0 && lockTimer === undefined) {
      return;
    }
    await refresh();
  }

  //The wishes are dropped only when the new reading worked
  async function onRefresh() {
    if (!await gate.request()) {
      return;
    }
    if (await refresh()) {
      pending.clear();
      syncAll();
    }
  }

  //*****[Staging and applying]***********/
  function onMacroToggle(index) {
    widgets.on(macroWidgetId(index), async (event) => {
      if (event.Type !== 'changed') {
        return;
      }
      //A forged or old id: no row, no toggle in the row, or a macro that cannot be switched. Not while the panel is being saved
      const row = rows[index];
      if (installBusy || !row || !row.toggle || !canSwitch(row.name)) {
        return;
      }
      const name = row.name;
      const on = isOn(event.Value);
      const allowed = await gate.request();
      //The PIN was cancelled when the panel was opened, so nothing was read yet
      if (allowed && !current) {
        await refresh();
      }
      //The panel was saved again meanwhile: the index may belong to another macro now
      if (installBusy || !rows[index] || rows[index].name !== name) {
        return;
      }
      const entry = current && current.byName.get(name);
      if (!allowed || !entry || entry.active === undefined) {
        syncRow(index);
        return;
      }
      const desired = on ? 'True' : 'False';
      if (entry.active === desired) {
        pending.delete(name);
      } else {
        pending.set(name, desired);
      }
      syncRow(index);
      syncPending();
    });
  }

  //The names of the changes, at most 5
  function describeChanges(snapshot) {
    const entries = [...snapshot];
    const names = entries.slice(0, 5).map(([name, value]) => `${safeName(name)}: ${t(value === 'True' ? 'stateOn' : 'stateOff')}`).join(', ');
    return names + (entries.length > 5 ? t('applyMoreText', { more: entries.length - 5 }) : '');
  }

  async function askApply() {
    const snapshot = new Map(pending);
    const shown = await runCommand('Prompt Display', () => xapi.Command.UserInterface.Message.Prompt.Display({
      Title: t('applyTitle'),
      Text: t('applyText', { count: snapshot.size, names: describeChanges(snapshot) }),
      FeedbackId: APPLY_FEEDBACK_ID,
      'Option.1': t('cancelOption'),
      'Option.2': t('applyOption'),
      Duration: PROMPT_SECONDS
    }));
    if (shown) {
      applySnapshot = snapshot;
      applyOpen = true;
      applyStale = false;
      clearTimeout(applyTimer);
      applyTimer = setTimeout(() => {
        applyOpen = false;
        applyStale = true;
        applySnapshot = undefined;
      }, PROMPT_SECONDS * 1000);
    }
  }

  //The list is read again first: only a wish that the question showed and that is still the same, for a macro that is still there,
  //still switchable and not in the wished state, is carried out
  async function applyChanges(snapshot) {
    if (applying) {
      return;
    }
    applying = true;
    const gen = lockGen;
    try {
      const fresh = await listMacros();
      if (!fresh) {
        await alertText(t('readFailedText'));
        return;
      }
      const state = new Map(fresh.map((macro) => [macro.name, macro.active]));
      const todo = [];
      for (const [name, value] of snapshot) {
        if (pending.get(name) !== value) {
          log.info({ 'Message': `"${safeName(name)}" is skipped: the wish changed after the question was shown`, 'Associated_Function': 'applyChanges()' });
        } else if (state.has(name) && canSwitch(name) && state.get(name) !== undefined && state.get(name) !== value) {
          todo.push([name, value]);
        } else {
          log.info({ 'Message': `"${safeName(name)}" is skipped: it is gone, cannot be switched or is in the wished state already`, 'Associated_Function': 'applyChanges()' });
          pending.delete(name);
        }
      }
      if (todo.length === 0) {
        syncPending();
        await alertText(t('nothingToApplyText'));
        return;
      }
      let succeeded = 0;
      const failed = [];
      for (const [name, value] of todo) {
        const ok = await setMacroActive(name, value === 'True');
        log.info({ 'Message': `${value === 'True' ? 'Activate' : 'Deactivate'} "${safeName(name)}": ${ok ? 'done' : 'failed'}`, 'Associated_Function': 'applyChanges()' });
        if (ok) {
          succeeded++;
          pending.delete(name);
        } else {
          failed.push(safeName(name));
        }
      }
      syncPending();
      if (succeeded === 0) {
        await alertText(t('nothingChangedText'));
        return;
      }
      if (failed.length > 0) {
        await alertText(t('partlyFailedText', { names: failed.slice(0, 3).join(', ') + (failed.length > 3 ? t('applyMoreText', { more: failed.length - 3 }) : '') }));
      }
      //This restarts every macro, this one included
      log.info({ 'Message': `${succeeded} change(s) made, restarting the macro runtime`, 'Associated_Function': 'applyChanges()' });
      if (!await restartRuntime()) {
        await alertText(t('restartFailedText'));
        //The macros run on in their old state, the list shows what was switched. A panel that was locked meanwhile stays empty
        if (gen === lockGen) {
          await refresh();
        }
      }
    } finally {
      applying = false;
    }
  }

  //Asking to apply needs a fresh PIN entry; the answer to the question uses the unlock window
  async function onApply() {
    if (!await gate.request({ fresh: true })) {
      return;
    }
    if (pending.size === 0) {
      await alertText(t('nothingToApplyText'));
      return;
    }
    await askApply();
  }

  //Only the answer to the question that this macro asked counts, and the gate is asked again before anything is changed
  async function onPromptResponse(event) {
    if (!event || event.FeedbackId !== APPLY_FEEDBACK_ID) {
      return;
    }
    if (!applyOpen) {
      if (applyStale) {
        applyStale = false;
        await alertText(t('inputExpiredText'));
      }
      return;
    }
    const snapshot = applySnapshot;
    applyOpen = false;
    applySnapshot = undefined;
    clearTimeout(applyTimer);
    if (String(event.OptionId) !== '2' || !snapshot || !await gate.request()) {
      return;
    }
    await applyChanges(snapshot);
  }

  //*****[Lock and events]****************/
  //Shows nothing of the data any more: the values of the last reading are gone. The row names stay in the saved panel
  function resetWidgets() {
    for (const id of [W.runtime, W.count, W.usage, W.warning, W.notice, W.pending]) {
      show(id, NEUTRAL);
    }
    rows.forEach((row, index) => {
      show(sizeWidgetId(index), NEUTRAL);
      if (row.toggle && ready) {
        widgets.unset(macroWidgetId(index));
      }
    });
  }

  function lock(reason) {
    gate.lock();
    lockGen++;
    //A reading that started before the lock must not be joined by the next opening: it would answer false
    refreshing = undefined;
    current = undefined;
    resetWidgets();
    if (applyOpen) {
      runCommand('Prompt Clear', () => xapi.Command.UserInterface.Message.Prompt.Clear({ FeedbackId: APPLY_FEEDBACK_ID }));
    }
    applyStale = applyStale || applyOpen;
    applyOpen = false;
    applySnapshot = undefined;
    clearTimeout(applyTimer);
    log.debug({ 'Message': `The panel is locked (${reason})`, 'Associated_Function': 'lock()' });
  }

  //A page of the panel was closed. With no other page of it open the panel locks after TAB_SWITCH_MS, unless a page of it opens
  //first (the events of a switch come in either order: closed then opened, or opened then closed)
  function pagesClosed() {
    if (openPages.size > 0) {
      return;
    }
    clearTimeout(lockTimer);
    lockTimer = setTimeout(() => {
      lockTimer = undefined;
      if (openPages.size === 0) {
        lock('page closed');
        flushDirty();
      }
    }, TAB_SWITCH_MS);
  }

  //A page of the panel is open, or was closed a moment ago (the user may be switching pages)
  const ownPageOpen = () => openPages.size > 0 || lockTimer !== undefined;

  //The listeners and the widget handlers; before the panel exists
  function registerHandlers() {
    widgets.on(W.refresh, (event) => (event.Type === 'clicked' ? onRefresh() : undefined));
    widgets.on(W.apply, (event) => (event.Type === 'clicked' ? onApply() : undefined));
    for (let index = 0; index < config.maxRows; index++) {
      onMacroToggle(index);
    }
    listen(xapi.Event, ['UserInterface', 'Message', 'Prompt', 'Response'], guarded(log, 'Prompt Response', onPromptResponse), log);
    listen(xapi.Event, ['UserInterface', 'Extensions', 'Event', 'PageOpened'], guarded(log, 'PageOpened', (event) => {
      if (event && OWN_PAGES.includes(event.PageId)) {
        //Opening the panel (no page of it was open): the PIN, then the device is read. Another page of the panel: the user is
        //switching pages, nothing is read again
        const fresh = openPages.size === 0 && lockTimer === undefined;
        openPages.add(event.PageId);
        clearTimeout(lockTimer);
        lockTimer = undefined;
        if (fresh) {
          return onOpened();
        }
      } else if (openPages.size > 0) {
        //A page of another macro opened, so ours is gone even if its PageClosed got lost
        openPages.clear();
        pagesClosed();
      }
      return undefined;
    }), log);
    listen(xapi.Event, ['UserInterface', 'Extensions', 'Event', 'PageClosed'], guarded(log, 'PageClosed', (event) => {
      if (event && OWN_PAGES.includes(event.PageId)) {
        openPages.delete(event.PageId);
        pagesClosed();
      }
    }), log);
    listen(xapi.Status, ['Standby', 'State'], guarded(log, 'Standby State', (value) => {
      if (value !== 'Off') {
        lock('standby');
      }
    }), log);
  }

  //*****[Install]************************/
  //The rows the panel was saved with last time, so a restart builds the same XML and saves nothing. No content, only names
  async function loadRows() {
    try {
      const stored = await storage.read(KEY_ROWS);
      const names = new Set();
      if (Array.isArray(stored) && stored.length <= config.maxRows && stored.every((row) => {
        const valid = row && typeof row.name === 'string' && row.name !== '' && typeof row.toggle === 'boolean' && !names.has(row.name);
        names.add(row && row.name);
        return valid;
      })) {
        wantedRows = stored.map((row) => ({ name: row.name, toggle: row.toggle }));
      }
    } catch (e) {
      if (!e || e.code !== 'NOT_FOUND') {
        log.error({ 'Error': e, 'Message': 'The remembered rows cannot be read', 'Associated_Function': 'loadRows()' });
      }
    }
  }

  //Saves the panel when it changed (or is missing); a saved panel has lost its widget values, so everything is written again.
  //A panel that could not be saved is not shown as ready: nothing is written to its widgets and it is tried again later
  async function installNow() {
    installBusy = true;
    try {
      await installPanelNow();
    } finally {
      installBusy = false;
    }
    //A toggle that was ignored meanwhile shows the state again
    syncAll();
  }

  async function installPanelNow() {
    const target = wantedRows;
    const result = await installPanel({ id: PANEL_ID, xml: buildXml(target), storage, log });
    if (!result.ok) {
      log.warn({ 'Message': `The panel could not be saved, trying again in ${INSTALL_RETRY_MS / 1000} s`, 'Associated_Function': 'installNow()' });
      ready = false;
      rows = [];
      clearTimeout(installRetry);
      installRetry = setTimeout(() => {
        installRetry = undefined;
        install();
      }, INSTALL_RETRY_MS);
      return;
    }
    if (result.saved) {
      widgets.reset();
    }
    rows = target;
    ready = true;
    prunePending();
  }

  function queueInstall() {
    installing = installing.then(installNow).catch((e) => {
      log.error({ 'Error': e, 'Message': 'Saving the panel failed', 'Associated_Function': 'install()' });
    });
    return installing;
  }

  //Not while a page of the panel is open (saving can close it); it is done when the panel is closed
  function install() {
    clearTimeout(installRetry);
    installRetry = undefined;
    if (ownPageOpen()) {
      panelDirty = true;
      return Promise.resolve();
    }
    panelDirty = false;
    return queueInstall();
  }

  function flushDirty() {
    if (panelDirty && !ownPageOpen()) {
      install();
    }
  }

  return { registerHandlers, loadRows, install, lock };
}
