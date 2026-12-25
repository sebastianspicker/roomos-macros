//The panel: XML, the sync of every widget with the device, and the handlers. EVERY handler asks the PIN gate first; a refused
//request applies nothing and shows the value of the device again
import xapi from 'xapi';
import { installPanel } from '../shared/panel.js';
import { listen, guarded } from '../shared/listen.js';
import { toSlider, fromSlider, throttle, isOn, onOff } from '../shared/widgets.js';
import { config } from './config.js';
import {
  PANEL_ID, PAGES, W, URL_FEEDBACK_ID, RECENT_FEEDBACK_ID, HIDE_FEEDBACK_ID, HIDE_SECONDS, CLEAR_ECHO_MS, KEY_ULTRASOUND, KEY_FOREGROUND, ALERT_SECONDS, SLIDER_THROTTLE_MS,
  SLIDER_RESYNC_MS, DRAG_VERDICT_MS, PROMPT_SECONDS, FG_MIN, FG_MAX, FG_SCALE_MIN, FG_DEFAULT, FG_PRESETS, ULTRASOUND_FALLBACK,
  INSTALL_RETRY_MS, TAB_SWITCH_MS
} from './constants.js';
import { runCommand, speakerTrackDiagnostics, setForeground, clearWebData, displayWebView, showAlert } from './device.js';
import { resolveWebInput, readHistory, rememberUrl, clearHistory, shorten, isHttpUrl, logUrl, hostAllowed } from './web.js';
import { PANEL_ORDER } from '../shared/panelOrder.js';

const PRESET_KEYS = Object.keys(FG_PRESETS);
const FG_FIELDS = [['scale', W.fgScale], ['x', W.fgX], ['y', W.fgY], ['opacity', W.fgOpacity]];

export function createUi({ kit, widgets, gate, storage, i18n, log, settings, support, debugging, hideAll }) {
  const t = i18n.t;
  //Widgets are only written after the panel exists on the device
  let ready = false;
  //The pages of this macro that are open; the panel is not saved meanwhile (saving can close it). lockTimer: a page was closed
  //and the panel locks unless another page of it opens (switching pages closes one and opens the next, in either order)
  const openPages = new Set();
  let lockTimer;
  let panelDirty = false;
  let installing = Promise.resolve();
  let installRetry;
  //Immersive share has no status: what was last sent (fg) and what the device accepted last (fgApplied). The ranges are those of
  //the documentation of the command, else 0..100 (Scale: 1..100)
  const fgRanges = support.fgRanges || { scale: { min: FG_SCALE_MIN, max: FG_MAX }, x: { min: FG_MIN, max: FG_MAX }, y: { min: FG_MIN, max: FG_MAX }, opacity: { min: FG_MIN, max: FG_MAX } };
  const clampFg = (values) => {
    const next = { ...values };
    for (const [field] of FG_FIELDS) {
      next[field] = Math.min(fgRanges[field].max, Math.max(fgRanges[field].min, Number(next[field])));
    }
    return next;
  };
  let fg = clampFg(FG_DEFAULT);
  let fgApplied = { ...fg };
  let presetShown;
  //Runs while the question before "Hide all" is open
  let hideTimer;
  //Sends that run / slider changes that wait for the PIN / a stored drag that waits for the last send
  let fgInFlight = 0;
  let fgWaiting = 0;
  let fgStoreWanted = false;
  //The question for a web address is open / the list of the recent pages that the open question shows.
  //*Stale: the question was open and ran out (or the panel locked), so a late answer gets an alert
  let urlOpen = false;
  let urlStale = false;
  let urlTimer;
  let recentList;
  let recentStale = false;
  let recentTimer;
  //Per slider: the answer of the PIN gate for the drag that is going on
  const verdicts = new Map();
  const resyncTimers = new Map();

  const alertText = (text) => showAlert(t('alertTitle'), text, ALERT_SECONDS);

  //*****[XML]****************************/
  function buildXml() {
    const toggleRow = (name, id) => kit.row({ name: t(name), widgets: [kit.toggle({ id })] });
    const pages = [];
    const general = [
      support.ultrasound && toggleRow('rowUltrasound', W.ultrasound),
      support.hideAll && toggleRow('rowHideAll', W.hideAll),
      support.halfwake && toggleRow('rowHalfwake', W.halfwake),
      support.speakerTrack && kit.row({
        name: t('rowSpeakerTrack'),
        widgets: [kit.button({ id: W.stStart, text: t('buttonStart'), size: 2 }), kit.button({ id: W.stStop, text: t('buttonStop'), size: 2 })]
      })
    ].filter(Boolean);
    const audio = [
      support.usbc && kit.row({ name: t('rowUsbc'), widgets: [kit.slider({ id: W.usbc, size: 3 }), kit.text({ id: W.usbcText, text: '--', size: 1, align: 'center' })] }),
      support.shareAudio && toggleRow('rowShareAudio', W.shareAudio)
    ].filter(Boolean);
    const immersive = support.foreground ? [
      kit.row({
        name: t('rowPreset'),
        widgets: [kit.groupButton({
          id: W.fgPreset,
          options: [{ key: 'center', name: t('presetCenter') }, { key: 'bottomLeft', name: t('presetBottomLeft') }, { key: 'bottomRight', name: t('presetBottomRight') }]
        })]
      }),
      kit.row({ name: t('rowScale'), widgets: [kit.slider({ id: W.fgScale })] }),
      kit.row({ name: t('rowX'), widgets: [kit.slider({ id: W.fgX })] }),
      kit.row({ name: t('rowY'), widgets: [kit.slider({ id: W.fgY })] }),
      kit.row({ name: t('rowOpacity'), widgets: [kit.slider({ id: W.fgOpacity })] })
    ] : [];
    const web = [
      kit.row({ name: t('rowWeb'), widgets: [kit.button({ id: W.webOpen, text: t('buttonOpen'), size: 2 }), kit.button({ id: W.webRecent, text: t('buttonRecent'), size: 2 })] }),
      support.keepWebData && toggleRow('rowKeepWebData', W.keepWebData),
      support.clearWebData && kit.row({ name: t('rowClearWebData'), widgets: [kit.button({ id: W.webClear, text: t('buttonClear'), size: 3 })] }),
      support.debugging && toggleRow('rowDebugging', W.debugging)
    ].filter(Boolean);
    for (const [id, name, rows] of [[PAGES.general, 'pageGeneral', general], [PAGES.audio, 'pageAudio', audio], [PAGES.immersive, 'pageImmersive', immersive], [PAGES.web, 'pageWeb', web]]) {
      if (rows.length > 0) {
        pages.push(kit.page({ id, name: t(name), rows }));
      }
    }
    return kit.panel({ id: PANEL_ID, name: t('panelName'), location: config.location, icon: config.icon, order: PANEL_ORDER.SETTINGS, pages });
  }

  //*****[Sync]***************************/
  const show = (id, value) => (ready ? widgets.set(id, value) : Promise.resolve(false));

  const dB = (level) => `${Math.round(level)} dB`;

  function syncKey(key) {
    const value = settings.values[key];
    if (!ready || value === undefined) {
      return;
    }
    if (key === 'ultrasound') {
      show(W.ultrasound, onOff(Number(value) > 0));
    } else if (key === 'hideAll') {
      show(W.hideAll, onOff(value === 'True'));
    } else if (key === 'halfwake') {
      show(W.halfwake, onOff(value === 'Manual'));
    } else if (key === 'shareAudio') {
      //Off = the audio is always shared
      show(W.shareAudio, onOff(value === 'Off'));
    } else if (key === 'keepWebData') {
      show(W.keepWebData, onOff(value === 'Off'));
    } else if (key === 'debugging') {
      show(W.debugging, onOff(value === 'On'));
    } else if (key === 'usbc' && support.usbc && isFinite(Number(value))) {
      show(W.usbc, toSlider(Number(value), support.usbc.min, support.usbc.max));
      show(W.usbcText, dB(Number(value)));
    }
  }

  function syncFg() {
    if (!support.foreground) {
      return;
    }
    for (const [field, id] of FG_FIELDS) {
      show(id, toSlider(fg[field], fgRanges[field].min, fgRanges[field].max));
    }
    if (presetShown) {
      show(W.fgPreset, presetShown);
    } else if (ready) {
      widgets.unset(W.fgPreset);
    }
  }

  function syncAll() {
    for (const key of Object.keys(settings.values)) {
      syncKey(key);
    }
    syncFg();
  }

  //The device is read again and the widget shows the result
  async function resyncKey(key) {
    await settings.refresh(key);
    syncKey(key);
  }

  //A slider cannot be written to while it is dragged and for a moment after, so the resync comes later
  function resyncLater(name, task) {
    clearTimeout(resyncTimers.get(name));
    resyncTimers.set(name, setTimeout(() => {
      resyncTimers.delete(name);
      Promise.resolve(task()).catch((e) => log.error({ 'Error': e, 'Message': `Showing "${name}" again failed`, 'Associated_Function': 'resyncLater()' }));
    }, SLIDER_RESYNC_MS));
  }

  //*****[Gate]***************************/
  //The PIN decision of a slider is asked once per drag; the others are asked for the following events as well
  async function sliderAllowed(id) {
    const now = Date.now();
    let entry = verdicts.get(id);
    if (!entry || now - entry.last > DRAG_VERDICT_MS) {
      entry = { last: now, ok: undefined, promise: undefined };
      verdicts.set(id, entry);
    }
    entry.last = now;
    if (entry.ok !== undefined) {
      return entry.ok;
    }
    if (!entry.promise) {
      const own = entry;
      own.promise = gate.request().then((ok) => {
        own.ok = ok;
        return ok;
      });
    }
    return entry.promise;
  }

  //The drag is over: resolves true when the PIN was accepted for it, also when the finger left the slider while the PIN prompt
  //was still open and the PIN was entered afterwards
  async function endDrag(id) {
    const entry = verdicts.get(id);
    verdicts.delete(id);
    if (!entry) {
      return false;
    }
    return entry.ok === undefined && entry.promise ? Boolean(await entry.promise) : entry.ok === true;
  }

  //*****[Toggles and buttons]************/
  //pin(on): 'fresh' asks for the PIN even inside the unlock window, 'none' needs no PIN (only for a change that is fail-safe),
  //anything else uses the unlock window
  function onToggle(id, key, apply, pin = () => 'window') {
    widgets.on(id, async (event) => {
      if (event.Type !== 'changed') {
        return;
      }
      const on = isOn(event.Value);
      const mode = pin(on);
      if (mode !== 'none' && !await gate.request(mode === 'fresh' ? { fresh: true } : undefined)) {
        await resyncKey(key);
        return;
      }
      if (!await apply(on)) {
        await resyncKey(key);
      }
    });
  }

  function onButton(id, action, { fresh = false } = {}) {
    widgets.on(id, async (event) => {
      if (event.Type !== 'clicked') {
        return;
      }
      if (await gate.request(fresh ? { fresh: true } : undefined)) {
        await action();
      }
    });
  }

  async function writeSetting(key, value) {
    if (!await settings.write(key, value)) {
      return false;
    }
    settings.values[key] = String(value);
    return true;
  }

  //Off remembers the level (unless it is 0), On brings it back: the remembered level, else the maximum
  async function setUltrasound(on) {
    const current = Number(await settings.refresh('ultrasound'));
    if (!on) {
      if (current > 0) {
        try {
          await storage.write(KEY_ULTRASOUND, current);
        } catch (e) {
          log.error({ 'Error': e, 'Message': 'The ultrasound level cannot be remembered, it is left on', 'Associated_Function': 'setUltrasound()' });
          return false;
        }
      }
      return writeSetting('ultrasound', 0);
    }
    if (current > 0) {
      return true;
    }
    const range = support.ultrasound.range;
    const min = range ? Math.max(range.min, 1) : 1;
    const max = range ? range.max : ULTRASOUND_FALLBACK;
    let target = max;
    try {
      const stored = Number(await storage.read(KEY_ULTRASOUND));
      if (Number.isInteger(stored) && stored >= min && stored <= max) {
        target = stored;
      }
    } catch (e) {
      if (!e || e.code !== 'NOT_FOUND') {
        log.error({ 'Error': e, 'Message': 'The remembered ultrasound level cannot be read, the maximum is used', 'Associated_Function': 'setUltrasound()' });
      }
    }
    return writeSetting('ultrasound', target);
  }

  //*****[Hide all]***********************/
  //Hiding the user interface takes the way back with it, so it is asked for and the question says how to undo it. The first
  //option cancels. The toggle shows "on" while the question is open and goes back when it is not confirmed
  async function askHideAll() {
    const shown = await runCommand('Prompt Display', () => xapi.Command.UserInterface.Message.Prompt.Display({
      Title: t('hideAllTitle'),
      Text: t(config.restoreUiOnStandby ? 'hideAllStandbyText' : 'hideAllText'),
      FeedbackId: HIDE_FEEDBACK_ID,
      Duration: HIDE_SECONDS,
      'Option.1': t('hideAllCancel'),
      'Option.2': t('hideAllConfirm')
    }));
    if (shown) {
      clearTimeout(hideTimer);
      hideTimer = setTimeout(dropHideAll, HIDE_SECONDS * 1000);
    }
    return shown;
  }

  //The question is over without a yes
  function dropHideAll() {
    if (hideTimer === undefined) {
      return undefined;
    }
    clearTimeout(hideTimer);
    hideTimer = undefined;
    return resyncKey('hideAll');
  }

  async function onHideAllAnswer(optionId) {
    if (hideTimer === undefined) {
      return;
    }
    if (String(optionId) !== '2') {
      await dropHideAll();
      return;
    }
    clearTimeout(hideTimer);
    hideTimer = undefined;
    if (!await writeHideAll(true)) {
      await resyncKey('hideAll');
    }
  }

  function setHideAll(on) {
    if (on) {
      return askHideAll();
    }
    clearTimeout(hideTimer);
    hideTimer = undefined;
    return writeHideAll(false);
  }

  async function writeHideAll(on) {
    if (!await writeSetting('hideAll', on ? 'True' : 'False')) {
      //Nothing changed, so a call that ends later still restores what it switched off
      return false;
    }
    if (hideAll) {
      //The user decided now, so a call that ends later does not switch it again
      await hideAll.userChanged(on);
    }
    if (on) {
      log.warn({ 'Message': 'Hide all UI was switched on', 'Associated_Function': 'writeHideAll()' });
    }
    return true;
  }

  async function setDebugging(on) {
    if (!on) {
      return debugging.disable();
    }
    if (!await debugging.enable()) {
      await alertText(t('debuggingFailedText'));
      return false;
    }
    await showAlert(t('debuggingTitle'), t('debuggingText', { minutes: config.remoteDebuggingMinutes }), ALERT_SECONDS);
    return true;
  }

  async function diagnostics(start) {
    if (!await speakerTrackDiagnostics(start)) {
      await alertText(t('commandFailedText', { what: t('rowSpeakerTrack') }));
    }
  }

  async function onClearWebData() {
    //The history goes with the web data
    await clearHistory(storage, log);
    //The alert comes after the result
    const ok = await clearWebData(support.clearWebDataType);
    if (!ok) {
      log.error({ 'Message': 'Deleting the web data failed', 'Associated_Function': 'onClearWebData()' });
    }
    await alertText(t(ok ? 'clearedText' : 'clearFailedText'));
  }

  //*****[Sliders]************************/
  const sendUsbc = throttle((level) => {
    settings.write('usbc', level).then((ok) => {
      if (ok) {
        settings.values.usbc = String(level);
      } else {
        resyncLater('usbc', () => resyncKey('usbc'));
      }
    });
  }, SLIDER_THROTTLE_MS);

  function onUsbc() {
    widgets.on(W.usbc, async (event) => {
      if (event.Type === 'released') {
        await endDrag(W.usbc);
        resyncLater('usbc', () => resyncKey('usbc'));
        return;
      }
      if (event.Type !== 'changed' || !/^\d+$/.test(String(event.Value))) {
        return;
      }
      if (!await sliderAllowed(W.usbc)) {
        resyncLater('usbc', () => resyncKey('usbc'));
        return;
      }
      const level = fromSlider(event.Value, support.usbc.min, support.usbc.max);
      show(W.usbcText, dB(level));
      sendUsbc(level);
    });
  }

  //Stores what the device accepted, not values that wait for the throttle
  async function storeForeground() {
    try {
      await storage.write(KEY_FOREGROUND, { ...fgApplied });
    } catch (e) {
      log.error({ 'Error': e, 'Message': 'The immersive share values cannot be stored', 'Associated_Function': 'storeForeground()' });
    }
  }

  const sameFg = (a, b) => FG_FIELDS.every(([field]) => a[field] === b[field]);

  //A drag was accepted and ended: stored once nothing waits for the PIN, nothing is on its way and the sliders are not ahead of
  //what was sent
  function storeForegroundWhenSent() {
    if (fgStoreWanted && fgWaiting === 0 && fgInFlight === 0 && sameFg(fg, fgApplied)) {
      fgStoreWanted = false;
      storeForeground();
    }
  }

  const sendForeground = throttle(() => {
    const sent = { ...fg };
    fgInFlight++;
    setForeground(sent).then((ok) => {
      fgInFlight--;
      if (ok) {
        fgApplied = sent;
      } else {
        //There is no status to ask: the sliders go back to what the device accepted last
        fg = { ...fgApplied };
        resyncLater('fg', syncFg);
      }
      storeForegroundWhenSent();
    });
  }, SLIDER_THROTTLE_MS);

  function onForegroundSlider(id, field) {
    widgets.on(id, async (event) => {
      if (event.Type === 'released') {
        if (await endDrag(id)) {
          fgStoreWanted = true;
          storeForegroundWhenSent();
        }
        resyncLater('fg', syncFg);
        return;
      }
      if (event.Type !== 'changed' || !/^\d+$/.test(String(event.Value))) {
        return;
      }
      fgWaiting++;
      let allowed;
      try {
        allowed = await sliderAllowed(id);
      } finally {
        fgWaiting--;
      }
      if (!allowed) {
        resyncLater('fg', syncFg);
        storeForegroundWhenSent();
        return;
      }
      const value = fromSlider(event.Value, fgRanges[field].min, fgRanges[field].max);
      //Only an actual change is sent: the device values are not known, so the others are not sent for a touch
      if (value !== fg[field]) {
        fg[field] = value;
        if (presetShown) {
          presetShown = undefined;
          widgets.unset(W.fgPreset);
        }
        sendForeground();
      }
      storeForegroundWhenSent();
    });
  }

  function onForegroundPreset() {
    widgets.on(W.fgPreset, async (event) => {
      if (event.Type !== 'released' || !PRESET_KEYS.includes(event.Value)) {
        return;
      }
      if (!await gate.request()) {
        syncFg();
        return;
      }
      const next = clampFg({ ...fg, ...FG_PRESETS[event.Value] });
      if (await setForeground(next)) {
        fg = next;
        fgApplied = { ...next };
        presetShown = event.Value;
        await storeForeground();
      } else {
        fg = { ...fgApplied };
      }
      syncFg();
    });
  }

  //*****[Web]****************************/
  async function openUrl(url) {
    //Only scheme and host are logged
    log.info({ 'Message': `Opening ${logUrl(url)}`, 'Associated_Function': 'openUrl()' });
    return displayWebView(url, t('webViewTitle'), log);
  }

  //Opens the page; only an address that was typed (not a search) is remembered, and only its scheme, host and path
  async function showPage(url, remember) {
    if (await openUrl(url)) {
      if (remember) {
        await rememberUrl(storage, log, url);
      }
    } else {
      await alertText(t('openFailedText'));
    }
  }

  async function refuseHost(url) {
    log.warn({ 'Message': `A web address was refused (host not allowed): ${logUrl(url)}`, 'Associated_Function': 'refuseHost()' });
    await showAlert(t('invalidTitle'), t('hostRefusedText'), ALERT_SECONDS);
  }

  async function onWebInput(text) {
    const result = resolveWebInput(text, config.searchUrl);
    if (result.error === 'empty') {
      return;
    }
    if (result.error) {
      log.warn({ 'Message': `A web address was refused (${result.error})`, 'Associated_Function': 'onWebInput()' });
      await showAlert(t('invalidTitle'), t('invalidText'), ALERT_SECONDS);
      return;
    }
    if (!hostAllowed(result.url, config.webAllowedHosts)) {
      await refuseHost(result.url);
      return;
    }
    await showPage(result.url, result.search !== true);
  }

  function closeQuestions() {
    urlStale = urlStale || urlOpen;
    urlOpen = false;
    clearTimeout(urlTimer);
    recentStale = recentStale || recentList !== undefined;
    recentList = undefined;
    clearTimeout(recentTimer);
  }

  //ASSUMED: TextInput Display takes Duration (seconds) like Alert Display and Prompt Display, so the dialog goes away when the
  //macro stops listening for the answer. Without it the dialog stays and a late answer gets the alert "The input expired"
  async function askUrl() {
    const shown = await runCommand('TextInput Display', () => xapi.Command.UserInterface.Message.TextInput.Display({
      Title: t('urlTitle'),
      Text: t('urlText'),
      Placeholder: t('urlPlaceholder'),
      SubmitText: t('urlSubmit'),
      FeedbackId: URL_FEEDBACK_ID,
      InputType: 'SingleLine',
      KeyboardState: 'Open',
      Duration: PROMPT_SECONDS
    }));
    if (shown) {
      urlOpen = true;
      urlStale = false;
      clearTimeout(urlTimer);
      urlTimer = setTimeout(() => {
        urlOpen = false;
        urlStale = true;
      }, PROMPT_SECONDS * 1000);
    }
  }

  async function askRecent() {
    const list = await readHistory(storage, log);
    if (list.length === 0) {
      await alertText(t('recentEmptyText'));
      return;
    }
    const args = {
      Title: t('recentTitle'),
      Text: t('recentText'),
      FeedbackId: RECENT_FEEDBACK_ID,
      Duration: PROMPT_SECONDS
    };
    list.forEach((url, i) => { args[`Option.${i + 1}`] = shorten(url); });
    if (await runCommand('Prompt Display', () => xapi.Command.UserInterface.Message.Prompt.Display(args))) {
      recentList = list;
      recentStale = false;
      clearTimeout(recentTimer);
      recentTimer = setTimeout(() => {
        recentList = undefined;
        recentStale = true;
      }, (PROMPT_SECONDS + 10) * 1000);
    }
  }

  //Only the answer to a question that this macro asked counts, and the gate is asked again before the page opens: free inside the
  //unlock window, a PIN prompt after it
  async function onTextInputResponse(event) {
    if (!event || event.FeedbackId !== URL_FEEDBACK_ID) {
      return;
    }
    if (!urlOpen) {
      if (urlStale) {
        urlStale = false;
        await alertText(t('inputExpiredText'));
      }
      return;
    }
    urlOpen = false;
    clearTimeout(urlTimer);
    if (await gate.request()) {
      await onWebInput(event.Text);
    }
  }

  function onTextInputClear(event) {
    if (event && event.FeedbackId === URL_FEEDBACK_ID) {
      urlOpen = false;
      urlStale = false;
    }
  }

  //The answer may come right after the Cleared event of its prompt, so it is given a moment
  function onPromptCleared(event) {
    if (event && event.FeedbackId === HIDE_FEEDBACK_ID && hideTimer !== undefined) {
      clearTimeout(hideTimer);
      hideTimer = setTimeout(dropHideAll, CLEAR_ECHO_MS);
    }
  }

  async function onPromptResponse(event) {
    if (event && event.FeedbackId === HIDE_FEEDBACK_ID) {
      await onHideAllAnswer(event.OptionId);
      return;
    }
    if (!event || event.FeedbackId !== RECENT_FEEDBACK_ID) {
      return;
    }
    if (!recentList) {
      if (recentStale) {
        recentStale = false;
        await alertText(t('inputExpiredText'));
      }
      return;
    }
    const url = recentList[Number(event.OptionId) - 1];
    recentList = undefined;
    clearTimeout(recentTimer);
    if (!isHttpUrl(url) || !await gate.request()) {
      return;
    }
    if (!hostAllowed(url, config.webAllowedHosts)) {
      await refuseHost(url);
      return;
    }
    await showPage(url, true);
  }

  //*****[Lock and events]****************/
  function lock(reason) {
    gate.lock();
    closeQuestions();
    if (reason === 'standby') {
      dropHideAll();
    }
    log.debug({ 'Message': `The panel is locked (${reason})`, 'Associated_Function': 'lock()' });
  }

  const OWN_PAGES = Object.keys(PAGES).map((key) => PAGES[key]);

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

  //The listeners and the widget handlers; all before the first read of the device
  function registerHandlers() {
    if (support.ultrasound) {
      onToggle(W.ultrasound, 'ultrasound', setUltrasound);
    }
    if (support.hideAll) {
      //Hiding everything can lock the user out of the panel: the PIN is asked again even inside the unlock window
      onToggle(W.hideAll, 'hideAll', setHideAll, (on) => (on ? 'fresh' : 'window'));
    }
    if (support.halfwake) {
      onToggle(W.halfwake, 'halfwake', (on) => writeSetting('halfwake', on ? 'Manual' : 'Auto'));
    }
    if (support.speakerTrack) {
      onButton(W.stStart, () => diagnostics(true));
      onButton(W.stStop, () => diagnostics(false));
    }
    if (support.usbc) {
      onUsbc();
    }
    if (support.shareAudio) {
      //Off = the audio is always shared
      onToggle(W.shareAudio, 'shareAudio', (on) => writeSetting('shareAudio', on ? 'Off' : 'On'));
    }
    if (support.foreground) {
      onForegroundPreset();
      for (const [field, id] of FG_FIELDS) {
        onForegroundSlider(id, field);
      }
    }
    onButton(W.webOpen, askUrl);
    onButton(W.webRecent, askRecent);
    if (support.keepWebData) {
      onToggle(W.keepWebData, 'keepWebData', (on) => writeSetting('keepWebData', on ? 'Off' : 'Daily'));
    }
    if (support.clearWebData) {
      onButton(W.webClear, onClearWebData, { fresh: true });
    }
    if (support.debugging) {
      //Switching it on needs a fresh PIN; switching it off is fail-safe and needs none
      onToggle(W.debugging, 'debugging', setDebugging, (on) => (on ? 'fresh' : 'none'));
    }
    settings.onChange(syncKey);
    listen(xapi.Event, ['UserInterface', 'Message', 'TextInput', 'Response'], guarded(log, 'TextInput Response', onTextInputResponse), log);
    listen(xapi.Event, ['UserInterface', 'Message', 'TextInput', 'Clear'], guarded(log, 'TextInput Clear', onTextInputClear), log);
    listen(xapi.Event, ['UserInterface', 'Message', 'Prompt', 'Response'], guarded(log, 'Prompt Response', onPromptResponse), log);
    listen(xapi.Event, ['UserInterface', 'Message', 'Prompt', 'Cleared'], guarded(log, 'Prompt Cleared', onPromptCleared), log);
    listen(xapi.Event, ['UserInterface', 'Extensions', 'Event', 'PageOpened'], guarded(log, 'PageOpened', (event) => {
      if (event && OWN_PAGES.includes(event.PageId)) {
        //Another page of the panel opened: the user is switching pages, the panel stays unlocked
        openPages.add(event.PageId);
        clearTimeout(lockTimer);
        lockTimer = undefined;
      } else if (openPages.size > 0) {
        //A page of another macro opened, so ours is gone even if its PageClosed got lost
        openPages.clear();
        pagesClosed();
      }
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

  //The values of immersive share are not on the device: the last ones are in the storage
  async function loadForeground() {
    try {
      const stored = await storage.read(KEY_FOREGROUND);
      const next = clampFg(FG_DEFAULT);
      for (const [field] of FG_FIELDS) {
        const value = stored && Number(stored[field]);
        if (Number.isInteger(value) && value >= fgRanges[field].min && value <= fgRanges[field].max) {
          next[field] = value;
        }
      }
      fg = next;
      fgApplied = { ...next };
    } catch (e) {
      if (!e || e.code !== 'NOT_FOUND') {
        log.error({ 'Error': e, 'Message': 'The immersive share values cannot be read, the defaults are used', 'Associated_Function': 'loadForeground()' });
      }
    }
  }

  //*****[Install]************************/
  //Saves the panel when it changed (or is missing); a saved panel has lost its widget values, so everything is written again.
  //A panel that could not be saved is not shown as ready: nothing is written to its widgets and it is tried again later
  async function installNow() {
    const result = await installPanel({ id: PANEL_ID, xml: buildXml(), storage, log });
    if (!result.ok) {
      log.warn({ 'Message': `The panel could not be saved, trying again in ${INSTALL_RETRY_MS / 1000} s`, 'Associated_Function': 'installNow()' });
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
    ready = true;
    syncAll();
  }

  function install() {
    clearTimeout(installRetry);
    installRetry = undefined;
    if (ownPageOpen()) {
      panelDirty = true;
      return Promise.resolve();
    }
    panelDirty = false;
    installing = installing.then(installNow).catch((e) => {
      log.error({ 'Error': e, 'Message': 'Saving the panel failed', 'Associated_Function': 'install()' });
    });
    return installing;
  }

  function flushDirty() {
    if (panelDirty && !ownPageOpen()) {
      install();
    }
  }

  return { registerHandlers, loadForeground, install, lock };
}
