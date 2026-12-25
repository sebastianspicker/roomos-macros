//The mute button and what follows the microphone: the live mute state, button updates, calls and standby
import xapi from 'xapi';
import { attempt, sleep, withTimeout, configNode } from '../shared/xapi.js';
import { runCommand, showAlert as showAlertOn } from '../shared/common.js';
import { installPanel } from '../shared/panel.js';
import { emitAll, listen } from '../shared/listen.js';
import { config } from './config.js';
import { PANEL_MUTE, REMUTE_WATCH_MS, UNMUTE_LOOKBACK_MS, COMMAND_TIMEOUT_MS } from './constants.js';
import { PANEL_ORDER } from '../shared/panelOrder.js';

//An action button whose name and colour follow describe() -> { name, color }.
//refresh() updates the button with Panel Update; calls are serialised and only the latest state is sent.
//When Panel Update is rejected (older builds), the button is saved again through installPanel.
//Before install() has finished, refresh() only marks the button dirty; the update follows the install
export function createButton({ kit, id, icon, order, describe, storage, log }) {
  let dirty = false;
  let installed = false;
  let running;
  let retry;
  let warned = false;

  function xml() {
    const { name, color } = describe();
    return kit.panel({ id, name, color, location: config.location, icon, order });
  }

  function save() {
    return installPanel({ id, xml: xml(), storage, log });
  }

  async function install() {
    try {
      return await save();
    } finally {
      installed = true;
      if (dirty && !running) {
        running = drain();
      }
    }
  }

  async function update() {
    const { name, color } = describe();
    try {
      await withTimeout(xapi.Command.UserInterface.Extensions.Panel.Update({ PanelId: id, Name: name, Color: color }),
        COMMAND_TIMEOUT_MS, `Panel Update ${id}`);
      return;
    } catch (e) {
      if (!warned) {
        warned = true;
        log.warn({ 'Error': e, 'Message': `Panel Update of "${id}" failed, the panel is saved again instead`, 'Associated_Function': 'update()' });
      }
    }
    await save();
  }

  async function drain() {
    try {
      while (dirty) {
        dirty = false;
        await update();
      }
    } catch (e) {
      log.error({ 'Error': e, 'Message': `Updating the button "${id}" failed`, 'Associated_Function': 'drain()' });
    } finally {
      running = undefined;
      //A change that came in while the failing update ran gets one more try
      if (dirty && retry === undefined) {
        retry = setTimeout(() => {
          retry = undefined;
          if (dirty && !running) {
            running = drain();
          }
        }, 1000);
      }
    }
  }

  function refresh() {
    dirty = true;
    if (!installed) {
      return Promise.resolve();
    }
    if (!running) {
      running = drain();
    }
    return running;
  }

  return { install, refresh };
}

export function createMute({ widgets, kit, storage, i18n, log }) {
  const state = { muted: false, calls: 0, standby: undefined };
  let inCallOnly = false;
  let remuteTimer;
  //When the microphones were last unmuted while a call was running
  let unmutedInCallAt;
  //When the last call ended, and when the mute button of this macro was used
  let callEndedAt = -Infinity;
  let toggledAt = -Infinity;
  const muteListeners = [];
  const callListeners = [];
  //True while waking must not mute (USB mode is active: the room microphones are the laptop's and HideAll hides the button)
  let wakeMuteBlocked = () => false;

  const button = createButton({
    kit,
    id: PANEL_MUTE,
    icon: 'Microphone',
    order: PANEL_ORDER.MUTE,
    storage,
    log,
    describe: () => (state.muted
      ? { name: i18n.t('muted'), color: config.colors.muted }
      : { name: i18n.t('unmuted'), color: config.colors.unmuted })
  });

  function showAlert(text) {
    return showAlertOn(i18n.t('alertTitle'), text, 10, 'showAlert()');
  }

  //Both resolve true when the command worked
  function mute() {
    return runCommand('Muting the microphones', () => xapi.Command.Audio.Microphones.Mute(), { context: 'mute()', label: 'Audio Microphones Mute' });
  }

  function unmute() {
    return runCommand('Unmuting the microphones', () => xapi.Command.Audio.Microphones.Unmute(), { context: 'unmute()', label: 'Audio Microphones Unmute' });
  }

  async function toggle() {
    if (inCallOnly && state.calls === 0) {
      await showAlert(i18n.t('inCallOnlyText'));
      return;
    }
    toggledAt = Date.now();
    try {
      await withTimeout(xapi.Command.Audio.Microphones.ToggleMute(), COMMAND_TIMEOUT_MS, 'Audio Microphones ToggleMute');
    } catch (e) {
      log.warn({ 'Error': e, 'Message': 'Audio Microphones ToggleMute failed', 'Associated_Function': 'toggle()' });
      await showAlert(i18n.t('muteFailedText'));
    }
  }

  function stopRemuteWatch() {
    clearTimeout(remuteTimer);
    remuteTimer = undefined;
  }

  function onMute(value) {
    const muted = value === 'On';
    const unmuted = state.muted && !muted;
    state.muted = muted;
    if (unmuted && state.calls > 0) {
      unmutedInCallAt = Date.now();
    }
    //The device unmuted after the call that ended muted: mute once more
    if (remuteTimer !== undefined && !muted && unmuted) {
      stopRemuteWatch();
      log.info('The device unmuted after the call, the microphones are muted again');
      mute();
    }
    button.refresh();
    emitAll(muteListeners, [muted, unmuted], log, 'A mute listener failed', 'onMute()');
  }

  function onCalls(value) {
    const calls = Number(value) || 0;
    const ended = state.calls > 0 && calls === 0;
    const previous = state.calls;
    state.calls = calls;
    if (ended) {
      callEndedAt = Date.now();
    }
    emitAll(callListeners, [calls, previous], log, 'A call listener failed', 'onCalls()');
    if (!config.keepMutedAfterCall) {
      return;
    }
    if (calls > 0) {
      stopRemuteWatch();
      return;
    }
    if (!ended) {
      return;
    }
    //The device unmutes before or after the counter drops, so a recent unmute counts as ending muted
    const endedMuted = state.muted || (unmutedInCallAt !== undefined && Date.now() - unmutedInCallAt <= UNMUTE_LOOKBACK_MS);
    unmutedInCallAt = undefined;
    stopRemuteWatch();
    if (!endedMuted) {
      return;
    }
    if (state.muted) {
      remuteTimer = setTimeout(stopRemuteWatch, REMUTE_WATCH_MS);
    } else {
      log.info('The call ended muted and the device had unmuted already, the microphones are muted again');
      mute();
    }
  }

  function onStandby(value) {
    const previous = state.standby;
    state.standby = value;
    if (config.muteOnWake && value === 'Off' && (previous === 'Standby' || previous === 'Halfwake')) {
      if (wakeMuteBlocked()) {
        log.info('The device woke up during USB mode, the microphones are not muted');
        return;
      }
      mute();
    }
  }

  //Whether an unmute that just happened came from the end of a call (Conference MicUnmuteOnDisconnect) and not from a person. The
  //device may unmute before or after the number of calls drops, so an unmute during a call waits for a moment
  async function unmutedByCallEnd() {
    if (Date.now() - toggledAt <= UNMUTE_LOOKBACK_MS) {
      return false;
    }
    if (state.calls > 0) {
      await sleep(UNMUTE_LOOKBACK_MS);
    }
    return state.calls === 0 && Date.now() - callEndedAt <= REMUTE_WATCH_MS + UNMUTE_LOOKBACK_MS;
  }

  async function checkAvailability() {
    try {
      const value = await withTimeout(configNode('Audio Microphones Mute Enabled').get(), COMMAND_TIMEOUT_MS, 'Audio Microphones Mute Enabled');
      if (value === 'InCallOnly') {
        inCallOnly = true;
        log.warn({
          'Message': 'Muting outside calls is disabled on this device (Audio Microphones Mute Enabled: InCallOnly), so the button does nothing outside calls. '
            + 'xConfiguration Audio Microphones Mute Enabled: True enables it'
        });
      }
    } catch (e) {
      log.debug({ 'Error': e, 'Message': 'Audio Microphones Mute Enabled cannot be read', 'Associated_Function': 'checkAvailability()' });
    }
  }

  async function start() {
    //The listener comes first; an event that arrives while the initial value is read is newer and wins
    let eventSeen = false;
    listen(xapi.Status, ['Audio', 'Microphones', 'Mute'], (value) => {
      eventSeen = true;
      onMute(value);
    }, log);
    const initial = await attempt('start()', 'Reading Status Audio Microphones Mute', () => withTimeout(xapi.Status.Audio.Microphones.Mute.get(), COMMAND_TIMEOUT_MS, 'Status Audio Microphones Mute'));
    if (!eventSeen && initial !== undefined) {
      state.muted = initial === 'On';
    }
    //The call counter is also needed for the InCallOnly alert
    let callsSeen = false;
    listen(xapi.Status, ['SystemUnit', 'State', 'NumberOfActiveCalls'], (value) => {
      callsSeen = true;
      onCalls(value);
    }, log);
    const calls = await attempt('start()', 'Reading the number of calls', () => xapi.Status.SystemUnit.State.NumberOfActiveCalls.get());
    if (!callsSeen && calls !== undefined) {
      state.calls = Number(calls) || 0;
    }
    if (config.muteOnWake) {
      let standbySeen = false;
      listen(xapi.Status, ['Standby', 'State'], (value) => {
        standbySeen = true;
        onStandby(value);
      }, log);
      const standby = await attempt('start()', 'Reading Status Standby State', () => xapi.Status.Standby.State.get());
      if (!standbySeen) {
        state.standby = standby;
      }
    }
    await checkAvailability();

    widgets.onPanel(PANEL_MUTE, () => toggle());
    i18n.onChange(() => button.refresh());
    await button.install();
    //A Panel Update shows the live state even when the saved panel is older
    button.refresh();
  }

  //handler(muted, unmuted) runs on every mute event; unmuted is true when the microphones were muted before
  const onMuteChange = (handler) => { muteListeners.push(handler); };

  //handler(calls, previous) runs on every change of the number of active calls
  const onCallsChange = (handler) => { callListeners.push(handler); };

  const blockWakeMuteWhen = (fn) => { wakeMuteBlocked = fn; };
  return { start, mute, unmute, showAlert, unmutedByCallEnd, onMuteChange, onCallsChange, blockWakeMuteWhen, getCalls: () => state.calls, isMuted: () => state.muted, isInCallOnly: () => inCallOnly };
}
