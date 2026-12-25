//Mute_Guard: tells the user "Your microphone is muted" when somebody speaks while the microphones are muted,
//and mutes when a call becomes connected (muteOnCallStart). The microphone level comes from Audio VuMeter.
//USB mode starts and stops Audio VuMeter itself (ConnectorId 2): while it is active this guard sends nothing,
//above all no Stop (a Stop that is due waits until USB mode is off), and it starts its meters again afterwards.
//While the state of USB mode is not known (no answer on the bus) connector 2 is left alone
import xapi from 'xapi';
import { attempt, withTimeout, isPlainObject, sleep, createTransitionQueue } from '../shared/xapi.js';
import { showAlert as showAlertOn, isNoEntry } from '../shared/common.js';
import { createBus, TOPICS } from '../shared/bus.js';
import { createCapabilities } from '../shared/capabilities.js';
import { listen, guarded } from '../shared/listen.js';
import { config } from './config.js';
import {
  macroName, COMMAND_TIMEOUT_MS, GUARD_FEEDBACK_ID, GUARD_PROMPT_SECONDS, GUARD_ALERT_SECONDS, GUARD_GAP_MS,
  USB_CONNECTOR_ID, USB_MACRO_NAME, USB_QUERY_TRIES, USB_QUERY_RETRY_MS, USB_REQUERY_MS, USB_RESUME_DELAY_MS, WATCHDOG_MS, GUARD_STORE_KEY
} from './constants.js';

export function createGuard({ mute, privacy, storage, i18n, log }) {
  const queue = createTransitionQueue({ timeoutMs: 60000, logDetails: { 'Macro': macroName } });
  const settings = () => config.muteGuard;
  let usbActive = false;
  //Whether a usb-mode/state message was received at all
  let usbKnown = false;
  //Not before this time the meters are started again after USB mode ended (its teardown stops connector 2 later)
  let resumeAt = 0;
  let standby;
  //The connector ids this guard started a meter on and has not stopped (also kept in the storage)
  const started = new Set();
  //Meters of an earlier run that are stopped once (or deferred while USB mode is active)
  let leftover = false;
  //USB mode ran while meters were started: they are started again afterwards
  let stale = false;
  //id -> time the level went above the threshold; reset by a level below it or a gap in the events
  const aboveSince = new Map();
  const lastEvent = new Map();
  //Watchdog: id -> { lastSeen, restarted }
  const watch = new Map();
  const warned = new Set();
  let lastShownAt;
  let promptShown = false;
  let ready = false;
  let sinceQuery = 0;
  let tick;
  let resumeTimer;
  let retryTimer;
  //The started set changed since the last persist()
  let dirty = false;
  let firstLevelLogged = false;
  let badLevelWarned = false;
  let bus;

  const meterArgs = (id) => ({ ConnectorType: 'Microphone', ConnectorId: id });

  //Whether the meters should run now
  function wanted() {
    const guard = settings();
    if (!ready || !guard.enabled || !mute.isMuted() || privacy.isActive()) {
      return false;
    }
    if (guard.onlyInCall && mute.getCalls() === 0) {
      return false;
    }
    return standby === undefined || standby === 'Off';
  }

  async function persist() {
    try {
      await storage.write(GUARD_STORE_KEY, { ids: [...started] });
    } catch (e) {
      log.warn({ 'Error': e, 'Message': 'The started meters cannot be stored', 'Associated_Function': 'persist()' });
    }
  }

  //One write per loop of Starts or Stops, not one per meter
  async function flush() {
    if (dirty) {
      dirty = false;
      await persist();
    }
  }

  async function loadStored() {
    try {
      const stored = await storage.read(GUARD_STORE_KEY);
      if (isPlainObject(stored) && Array.isArray(stored.ids)) {
        for (const id of stored.ids) {
          if (Number.isInteger(id) && id > 0) {
            started.add(id);
          }
        }
      }
    } catch (e) {
      if (!e || e.code !== 'NOT_FOUND') {
        log.warn({ 'Error': e, 'Message': 'The started meters cannot be read', 'Associated_Function': 'loadStored()' });
      }
    }
    leftover = started.size > 0;
  }

  //The microphone connectors of the device as numbers
  async function connectorIds() {
    const guard = settings();
    let ids;
    if (Array.isArray(guard.connectors)) {
      ids = guard.connectors;
    } else {
      //ASSUMPTION, to verify on a device: Status Audio Input Connectors Microphone is a list of { id, ... } (an object keyed by the id is accepted as well)
      const value = await attempt('connectorIds()', 'Reading Status Audio Input Connectors Microphone',
        () => withTimeout(xapi.Status.Audio.Input.Connectors.Microphone.get(), COMMAND_TIMEOUT_MS, 'Status Audio Input Connectors Microphone')
          .catch((e) => { if (isNoEntry(e)) return []; throw e; }));
      if (value === undefined) {
        //The read failed: reconcile tries again
        return undefined;
      }
      ids = [];
      if (Array.isArray(value)) {
        ids = value.map((entry) => (isPlainObject(entry) ? entry.id : undefined));
      } else if (isPlainObject(value)) {
        ids = Object.keys(value);
      }
      ids = ids.map((id) => Number(id)).filter((id) => Number.isInteger(id) && id > 0);
      if (ids.length === 0) {
        log.warn({ 'Message': 'No microphone connector found, set muteGuard.connectors to a list of connector numbers', 'Associated_Function': 'connectorIds()' });
      }
    }
    //Without an answer about USB mode, USB mode may own connector 2: it is left alone
    return usbKnown ? ids : ids.filter((id) => id !== USB_CONNECTOR_ID);
  }

  async function startMeter(id) {
    if (usbActive) {
      stale = true;
      return;
    }
    const ok = await attempt('startMeter()', `Audio VuMeter Start ${id}`, async () => {
      await withTimeout(xapi.Command.Audio.VuMeter.Start(meterArgs(id)), COMMAND_TIMEOUT_MS, 'Audio VuMeter Start');
      return true;
    });
    if (ok) {
      started.add(id);
      watch.set(id, { lastSeen: Date.now(), restarted: false });
      dirty = true;
    }
  }

  //Never sends while USB mode is active (the Stop stays due: the id stays in started) and not on connector 2 while
  //USB mode is unknown. The id leaves started only when the Stop worked
  async function stopMeter(id) {
    if (usbActive || (!usbKnown && id === USB_CONNECTOR_ID)) {
      return;
    }
    const ok = await attempt('stopMeter()', `Audio VuMeter Stop ${id}`, async () => {
      await withTimeout(xapi.Command.Audio.VuMeter.Stop(meterArgs(id)), COMMAND_TIMEOUT_MS, 'Audio VuMeter Stop');
      return true;
    });
    if (ok) {
      started.delete(id);
      watch.delete(id);
      dirty = true;
    }
  }

  function resetDetection() {
    aboveSince.clear();
    lastEvent.clear();
  }

  function clearPrompt() {
    if (!promptShown) {
      return Promise.resolve();
    }
    promptShown = false;
    return attempt('clearPrompt()', 'Clearing the prompt', () => withTimeout(xapi.Command.UserInterface.Message.Prompt.Clear({ FeedbackId: GUARD_FEEDBACK_ID }), COMMAND_TIMEOUT_MS, 'Prompt Clear'));
  }

  async function reconcile() {
    clearTimeout(retryTimer);
    const want = wanted();
    if (!want) {
      resetDetection();
      await clearPrompt();
    }
    if (usbActive) {
      //Whatever USB mode does to the meters, ours have to be started again afterwards
      stale = started.size > 0 || stale;
      return;
    }
    if (leftover) {
      leftover = false;
      for (const id of [...started]) {
        await stopMeter(id);
      }
      await flush();
      stale = started.size > 0 && stale;
    }
    if (!want) {
      for (const id of [...started]) {
        await stopMeter(id);
      }
      await flush();
      //A Stop that was held back or failed leaves a meter that has to be started again
      stale = started.size > 0 && stale;
      return;
    }
    const wait = resumeAt - Date.now();
    if (wait > 0) {
      clearTimeout(resumeTimer);
      resumeTimer = setTimeout(() => { refresh('resume'); }, wait + 50);
      return;
    }
    const ids = await connectorIds();
    if (ids === undefined) {
      retryTimer = setTimeout(() => { refresh('retry'); }, USB_REQUERY_MS);
    } else if (ids.length > 0) {
      const restart = stale;
      stale = false;
      for (const id of ids) {
        if (restart || !started.has(id)) {
          await startMeter(id);
        }
      }
      await flush();
      //No meter is running, so no timer is either: try again
      if (started.size === 0) {
        retryTimer = setTimeout(() => { refresh('retry'); }, USB_REQUERY_MS);
      }
    }
  }

  //The timer runs only while a meter is started
  async function reconcileAndSchedule() {
    try {
      await reconcile();
    } finally {
      schedule();
    }
  }

  //With Mute_Guard switched off only the meters left from an earlier run are stopped, once, at the start
  const refresh = (why) => (settings().enabled ? queue.queueTransition(`mute guard ${why}`, reconcileAndSchedule) : Promise.resolve());

  //Every 2 s while a meter is started: the watchdog; every 60 s: ask USB mode again and retry a failed Stop
  function schedule() {
    if (tick !== undefined || started.size === 0) {
      return;
    }
    tick = setTimeout(() => {
      tick = undefined;
      runTick().catch((e) => log.error({ 'Error': e, 'Message': 'The Mute_Guard timer failed', 'Associated_Function': 'schedule()' }));
    }, 2000);
  }

  async function runTick() {
    sinceQuery += 2000;
    if (started.size === 0) {
      sinceQuery = 0;
      return;
    }
    if (sinceQuery >= USB_REQUERY_MS) {
      sinceQuery = 0;
      bus.query(TOPICS.USB_MODE).catch(() => undefined);
      refresh('timer');
    }
    if (!usbActive && resumeAt <= Date.now()) {
      const now = Date.now();
      for (const [id, entry] of [...watch]) {
        if (!started.has(id) || now - entry.lastSeen < WATCHDOG_MS) {
          continue;
        }
        entry.lastSeen = now;
        if (!entry.restarted) {
          entry.restarted = true;
          log.info(`No level from microphone connector ${id} for ${WATCHDOG_MS / 1000} s, the meter is started again`);
          //ASSUMPTION, to verify on a device: Audio VuMeter Start while a meter of the same connector runs is accepted
          await attempt('runTick()', `Audio VuMeter Start ${id}`, () => withTimeout(xapi.Command.Audio.VuMeter.Start(meterArgs(id)), COMMAND_TIMEOUT_MS, 'Audio VuMeter Start'));
        } else if (!warned.has(id)) {
          warned.add(id);
          log.warn({ 'Message': `No level events from microphone connector ${id} although its meter was started twice. The event path may differ on this device, see the device test in the README of Soft_Mute`, 'Associated_Function': 'runTick()' });
        }
      }
    }
    schedule();
  }

  function prompt() {
    promptShown = true;
    return attempt('prompt()', 'Showing the prompt', () => withTimeout(xapi.Command.UserInterface.Message.Prompt.Display({
      Title: i18n.t('alertTitle'),
      Text: i18n.t('guardText'),
      FeedbackId: GUARD_FEEDBACK_ID,
      'Option.1': i18n.t('guardStay'),
      'Option.2': i18n.t('guardUnmute'),
      Duration: GUARD_PROMPT_SECONDS
    }), COMMAND_TIMEOUT_MS, 'Prompt Display'));
  }

  function alert() {
    return showAlertOn(i18n.t('alertTitle'), i18n.t('guardText'), GUARD_ALERT_SECONDS, 'alert()');
  }

  //In privacy mode the muting is deliberate: no hint at all
  function notify() {
    const guard = settings();
    const now = Date.now();
    if (privacy.isActive() || (lastShownAt !== undefined && now - lastShownAt < guard.cooldownSeconds * 1000)) {
      return;
    }
    lastShownAt = now;
    resetDetection();
    if (guard.offerUnmute) {
      prompt();
    } else {
      alert();
    }
  }

  //ASSUMPTION, to verify on a device: after Audio VuMeter Start, Event Audio Input Connectors Microphone delivers
  //{ id, VuMeter } (LevelA and LevelMicrophone are accepted as well) with the level as a number 0 to 70 (text), one event per interval and connector
  function onLevel(event) {
    if (!isPlainObject(event)) {
      return;
    }
    if (!firstLevelLogged) {
      firstLevelLogged = true;
      log.info({ 'Message': 'First microphone level event (fields as received)', 'Event': JSON.stringify(event) });
    }
    if (usbActive || started.size === 0) {
      return;
    }
    const id = Number(event.id);
    if (!started.has(id)) {
      return;
    }
    const entry = watch.get(id);
    if (entry) {
      entry.lastSeen = Date.now();
      entry.restarted = false;
    }
    const level = Number([event.VuMeter, event.LevelA, event.LevelMicrophone].find((value) => value !== undefined));
    if (!isFinite(level)) {
      if (!badLevelWarned) {
        badLevelWarned = true;
        log.warn({ 'Message': `A microphone level event has no usable level: ${JSON.stringify(event)}`, 'Associated_Function': 'onLevel()' });
      }
      return;
    }
    const guard = settings();
    const now = Date.now();
    const previous = lastEvent.get(id);
    lastEvent.set(id, now);
    if (level < guard.levelThreshold || (previous !== undefined && now - previous > GUARD_GAP_MS)) {
      aboveSince.delete(id);
    }
    if (level < guard.levelThreshold) {
      return;
    }
    if (!aboveSince.has(id)) {
      aboveSince.set(id, now);
    }
    if (now - aboveSince.get(id) >= guard.holdSeconds * 1000 && wanted()) {
      notify();
    }
  }

  //ASSUMPTION, to verify on a device: Event UserInterface Message Prompt Response has { FeedbackId, OptionId } (the number of the option)
  async function onPromptResponse(event) {
    if (!event || event.FeedbackId !== GUARD_FEEDBACK_ID || String(event.OptionId) !== '2') {
      return;
    }
    promptShown = false;
    //Never unmute while the privacy mode is on, and only what is still muted
    if (privacy.isActive() || !mute.isMuted()) {
      return;
    }
    await mute.unmute();
  }

  function onUsb(data) {
    if (!isPlainObject(data) || typeof data.active !== 'boolean') {
      return;
    }
    const changed = !usbKnown || data.active !== usbActive;
    if (usbActive && !data.active) {
      resumeAt = Date.now() + USB_RESUME_DELAY_MS;
    }
    usbKnown = true;
    usbActive = data.active;
    if (changed) {
      log.info(usbActive ? 'USB mode is active, Mute_Guard pauses' : 'USB mode is not active, Mute_Guard continues');
      refresh('usb mode');
      //Mute_Guard is off: a Stop that waited for USB mode (connector 2) is sent now
      if (leftoverWaiting && !usbActive && started.size > 0) {
        queue.queueTransition('mute guard leftover meters', stopStored)
          .catch((e) => log.error({ 'Error': e, 'Message': 'Stopping the leftover meters failed', 'Associated_Function': 'onUsb()' }));
      }
    }
  }

  function watchCallStart() {
    mute.onCallsChange((calls, previous) => {
      //ASSUMPTION, to verify on a device: SystemUnit State NumberOfActiveCalls counts connected calls only, so it rises when the call connects
      if (config.muteOnCallStart && previous === 0 && calls > 0 && !usbActive && !mute.isMuted()) {
        log.info('A call connected, the microphones are muted');
        mute.mute();
      }
    });
  }

  //True only when the macro list was read and holds no macro named USB_Mode_Version_2; an unreadable list says nothing
  async function usbMacroMissing() {
    //ASSUMPTION, to verify on a device: Macros Macro Get without arguments answers { Macro: [{ Name }] } (names only) for all macros
    const answer = await attempt('usbMacroMissing()', 'Reading the macro list', () => withTimeout(xapi.Command.Macros.Macro.Get(), COMMAND_TIMEOUT_MS, 'Macros Macro Get'));
    if (!isPlainObject(answer) || !Array.isArray(answer.Macro)) {
      return false;
    }
    return !answer.Macro.some((entry) => isPlainObject(entry) && entry.Name === USB_MACRO_NAME);
  }

  //The state of USB mode: asked up to 3 times (the bus answers a topic once per second); no answer: connector 2 is left alone
  async function learnUsbState() {
    bus = createBus({ from: macroName, log });
    bus.subscribe(TOPICS.USB_MODE, onUsb);
    bus.start();
    for (let i = 0; i < USB_QUERY_TRIES && !usbKnown; i++) {
      if (i > 0) {
        await sleep(USB_QUERY_RETRY_MS);
      }
      await bus.query(TOPICS.USB_MODE);
    }
    if (!usbKnown && await usbMacroMissing()) {
      usbKnown = true;
      log.info(`No macro named ${USB_MACRO_NAME} exists, USB mode counts as not active`);
    }
    if (!usbKnown) {
      log.warn({ 'Message': 'USB mode did not answer on the bus: Mute_Guard leaves microphone connector 2 alone until it does', 'Associated_Function': 'learnUsbState()' });
    }
  }

  async function startGuard() {
    const caps = createCapabilities();
    if (!await caps.hasCommand('Audio VuMeter Start')) {
      log.warn({ 'Message': 'Audio VuMeter Start is not available on this device, Mute_Guard is switched off', 'Associated_Function': 'startGuard()' });
      return;
    }
    await loadStored();
    mute.onMuteChange(() => { refresh('mute'); });
    mute.onCallsChange(() => { refresh('calls'); });
    privacy.onChange(() => {
      if (privacy.isActive()) {
        clearPrompt();
      }
      refresh('privacy');
    });
    let standbySeen = false;
    listen(xapi.Status, ['Standby', 'State'], (value) => {
      standbySeen = true;
      standby = value;
      refresh('standby');
    }, log);
    const initial = await attempt('startGuard()', 'Reading Status Standby State', () => withTimeout(xapi.Status.Standby.State.get(), COMMAND_TIMEOUT_MS, 'Status Standby State'));
    if (!standbySeen) {
      standby = initial;
    }
    listen(xapi.Event, ['Audio', 'Input', 'Connectors', 'Microphone'], guarded(log, 'Handling a microphone level', onLevel), log);
    listen(xapi.Event, ['UserInterface', 'Message', 'Prompt', 'Response'], guarded(log, 'Handling the Unmute option', onPromptResponse), log);
    ready = true;
    await refresh('start');
  }

  //Mute_Guard is off and a Stop of the start waits for USB mode: onUsb() sends it
  let leftoverWaiting = false;

  //Mute_Guard is off but an earlier run left meters in the storage: they are stopped (a Stop that has to wait for USB mode stays stored)
  async function stopStored() {
    const caps = createCapabilities();
    if (!await caps.hasCommand('Audio VuMeter Start')) {
      return;
    }
    log.info('Mute_Guard is switched off, the meters left over from an earlier run are stopped');
    for (const id of [...started]) {
      await stopMeter(id);
    }
    await flush();
  }

  async function start() {
    watchCallStart();
    mute.blockWakeMuteWhen(() => usbActive);
    const guardOn = settings().enabled;
    if (!guardOn) {
      await loadStored();
    }
    const leftoverOff = !guardOn && started.size > 0;
    if (!guardOn && !config.muteOnCallStart && !config.muteOnWake && !leftoverOff) {
      return;
    }
    await learnUsbState();
    if (guardOn) {
      await startGuard();
    } else if (leftoverOff) {
      await stopStored();
      leftoverWaiting = true;
    }
  }

  return { start };
}
