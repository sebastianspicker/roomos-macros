//Privacy mode: mutes the microphones, optionally the video and optionally activates Do Not Disturb.
//Only what privacy changed itself is undone when it ends; that is kept in the storage, so a restart still knows
import xapi from 'xapi';
import { attempt, withTimeout, isPlainObject, createTransitionQueue, sleep } from '../shared/xapi.js';
import { removePanel, listPanelIds } from '../shared/panel.js';
import { createBus, TOPICS } from '../shared/bus.js';
import { emitAll, listen } from '../shared/listen.js';
import { config } from './config.js';
import { macroName, PANEL_PRIVACY, PRIVACY_KEY, COMMAND_TIMEOUT_MS, REMUTE_PAUSES_MS, UNDO_PAUSES_MS } from './constants.js';
import { createButton } from './mute.js';
import { PANEL_ORDER } from '../shared/panelOrder.js';

const NONE = { active: false, mic: false, video: false, dnd: false };
//Do Not Disturb has no end of its own while privacy is on (1440 minutes is the longest the device allows, so it is renewed)
const DND_TIMEOUT_MINUTES = 1440;
//ASSUMPTION, to verify on a device: Conference DoNotDisturb Activate while it is active starts its Timeout again
const DND_RENEW_MS = 23 * 3600000;

export function createPrivacy({ widgets, kit, storage, i18n, mute, log }) {
  //active: what the button and the bus say. Without it, video and dnd are what a privacy mode that has ended could not undo yet
  let state = { ...NONE };
  let undoTimer;
  const queue = createTransitionQueue({ timeoutMs: 60000, logDetails: { 'Macro': macroName } });
  const bus = createBus({ from: macroName, log });
  const changeListeners = [];

  const button = createButton({
    kit,
    id: PANEL_PRIVACY,
    icon: 'Disc',
    order: PANEL_ORDER.PRIVACY,
    storage,
    log,
    describe: () => (state.active
      ? { name: i18n.t('privacyOn'), color: config.colors.muted }
      : { name: i18n.t('privacyOff'), color: config.colors.unmuted })
  });

  const run = (description, task) => attempt('privacy', description, async () => {
    await withTimeout(task(), COMMAND_TIMEOUT_MS, description);
    return true;
  });

  async function load() {
    try {
      const stored = await storage.read(PRIVACY_KEY);
      if (isPlainObject(stored)) {
        state = { active: stored.active === true, mic: stored.mic === true, video: stored.video === true, dnd: stored.dnd === true };
      }
    } catch (e) {
      //NOT_FOUND is normal on the first start
      if (!e || e.code !== 'NOT_FOUND') {
        log.error({ 'Error': e, 'Message': 'The privacy state cannot be read, privacy is assumed off', 'Associated_Function': 'load()' });
      }
    }
  }

  async function save() {
    try {
      await storage.write(PRIVACY_KEY, { ...state });
    } catch (e) {
      log.error({ 'Error': e, 'Message': 'The privacy state cannot be stored', 'Associated_Function': 'save()' });
    }
  }

  //retiring: privacy was switched off in the configuration, its button is going away and nobody listens on the bus
  async function changed(retiring = false) {
    await save();
    if (!retiring) {
      emitAll(changeListeners, [state.active], log, 'A privacy listener failed', 'changed()');
      button.refresh();
      bus.publish(TOPICS.PRIVACY, { active: state.active });
    }
  }

  //Resolves true, false (a part failed) or 'mic': the microphones cannot be muted, so privacy stays off (the button must not
  //promise it while the room can be heard)
  async function turnOn() {
    if (state.active) {
      return true;
    }
    //An unreadable status counts as not set: the mute is sent
    const left = { ...NONE, video: state.video, dnd: state.dnd };
    const video = left.video || config.privacy.muteVideo === true
      && await attempt('turnOn()', 'Reading Status Video Input MainVideoMute', () => xapi.Status.Video.Input.MainVideoMute.get()) !== 'On';
    const dnd = left.dnd || config.privacy.doNotDisturb === true
      && await attempt('turnOn()', 'Reading Status Conference DoNotDisturb', () => xapi.Status.Conference.DoNotDisturb.get()) !== 'Active';
    //What will be changed is stored first, so a restart in between still undoes it
    state = { active: true, mic: !mute.isMuted(), video, dnd };
    await save();
    let ok = true;
    if (state.mic && !await mute.mute()) {
      state = left;
      await changed();
      return 'mic';
    }
    if (state.video && !await run('Video Input MainVideo Mute', () => xapi.Command.Video.Input.MainVideo.Mute())) {
      state.video = false;
      ok = false;
    }
    if (state.dnd && !await run('Conference DoNotDisturb Activate', () => xapi.Command.Conference.DoNotDisturb.Activate({ Timeout: DND_TIMEOUT_MINUTES }))) {
      state.dnd = false;
      ok = false;
    }
    await changed();
    return ok;
  }

  const owns = () => state.active || state.video || state.dnd;

  //Tries again to undo what is left, a few times; a new privacy mode takes it over
  function planUndo(pauses = UNDO_PAUSES_MS) {
    clearTimeout(undoTimer);
    if (pauses.length === 0) {
      return;
    }
    undoTimer = setTimeout(() => queue.queueTransition('privacy undo', async () => {
      if (!state.active && !await turnOff()) {
        planUndo(pauses.slice(1));
      }
    }), pauses[0]);
  }

  async function turnOff(retiring = false) {
    clearTimeout(undoTimer);
    if (!owns()) {
      return true;
    }
    let ok = true;
    //A part that failed to undo stays owned by privacy
    const failed = { mic: false, video: false, dnd: false };
    if (state.mic && !await mute.unmute()) {
      failed.mic = true;
    }
    if (state.video && !await run('Video Input MainVideo Unmute', () => xapi.Command.Video.Input.MainVideo.Unmute())) {
      failed.video = true;
    }
    if (state.dnd && !await run('Conference DoNotDisturb Deactivate', () => xapi.Command.Conference.DoNotDisturb.Deactivate())) {
      failed.dnd = true;
    }
    ok = !failed.mic && !failed.video && !failed.dnd;
    if (retiring && !ok) {
      //The stored state stays, so the next start tries again
      return false;
    }
    if (!ok) {
      //Privacy only stays on while the microphones are still muted by it. The rest is undone later
      state = { active: failed.mic, ...failed };
      await changed();
      if (!state.active) {
        planUndo();
      }
      return false;
    }
    state = { ...NONE };
    await changed(retiring);
    return ok;
  }

  //A device that is still starting can refuse a command: a few tries before privacy counts as impossible
  async function muteAgain() {
    for (const pause of REMUTE_PAUSES_MS) {
      await sleep(pause);
      if (mute.isMuted() || await mute.mute()) {
        return true;
      }
    }
    return false;
  }

  //Re-applies what privacy owns: what the device no longer shows (a restart in the middle of turnOn) and Do Not Disturb, which runs out.
  //The microphones are muted in every case, also when they were muted before privacy began (state.mic is false then)
  async function reassert() {
    if (!state.active) {
      if (owns()) {
        await turnOff();
      }
      return;
    }
    if (!mute.isMuted() && !await mute.mute() && !await muteAgain()) {
      //The button must not promise privacy while the room can be heard
      state.mic = false;
      const ended = await turnOff();
      await mute.showAlert(i18n.t(ended ? 'privacyNoMicText' : 'privacyFailedText'));
      return;
    }
    if (state.video && await attempt('reassert()', 'Reading Status Video Input MainVideoMute', () => xapi.Status.Video.Input.MainVideoMute.get()) !== 'On') {
      await run('Video Input MainVideo Mute', () => xapi.Command.Video.Input.MainVideo.Mute());
    }
    //Also when it is still active: its Timeout runs from the time before the restart
    if (state.dnd) {
      await run('Conference DoNotDisturb Activate', () => xapi.Command.Conference.DoNotDisturb.Activate({ Timeout: DND_TIMEOUT_MINUTES }));
    }
  }

  //The microphones were unmuted by someone (the mute button, the touch panel, ...): privacy ends,
  //the video and Do Not Disturb that privacy set are undone
  async function endByUnmute() {
    if (!state.active || mute.isMuted()) {
      return;
    }
    if (await mute.unmutedByCallEnd()) {
      if (state.active && !mute.isMuted()) {
        log.info('The device unmuted the microphones at the end of a call, privacy mode mutes them again');
        if (await mute.mute()) {
          return;
        }
      } else {
        return;
      }
    }
    log.info('The microphones were unmuted, privacy mode ends');
    state.mic = false;
    if (!await turnOff()) {
      await mute.showAlert(i18n.t('privacyFailedText'));
    }
  }

  //Video or Do Not Disturb was changed from outside: privacy does not touch it again, the rest stays on
  async function forget(flag) {
    if (state[flag]) {
      state[flag] = false;
      await save();
    }
  }

  //Changes by privacy itself arrive through the same queue, so they are handled after the transition that caused them
  function watch() {
    mute.onMuteChange((_muted, unmuted) => {
      if (unmuted) {
        queue.queueTransition('privacy microphones unmuted', endByUnmute);
      }
    });
    listen(xapi.Status, ['Video', 'Input', 'MainVideoMute'], (value) => {
      if (value === 'Off') {
        queue.queueTransition('privacy video unmuted', () => forget('video'));
      }
    }, log);
    listen(xapi.Status, ['Conference', 'DoNotDisturb'], (value) => {
      if (value === 'Inactive') {
        queue.queueTransition('privacy do not disturb ended', () => forget('dnd'));
      }
    }, log);
  }

  //privacy.endOnStandby: nobody uses the room any more. Halfwake does not count, the device also goes there while people sit in the room;
  //nor does EnteringStandby, somebody can still stop it
  async function endByStandby(value) {
    if (!state.active || value !== 'Standby') {
      return;
    }
    log.info('The device goes into standby, privacy mode ends');
    if (!await turnOff()) {
      log.warn({ 'Message': 'Privacy mode could not be ended completely in standby, the button shows it', 'Associated_Function': 'endByStandby()' });
    }
  }

  async function toggle() {
    let ok = false;
    await queue.queueTransition('privacy toggle', async () => {
      ok = state.active ? await turnOff() : await turnOn();
    });
    if (ok !== true) {
      await mute.showAlert(i18n.t(ok === 'mic' ? 'privacyNoMicText' : 'privacyFailedText'));
    }
  }

  async function start() {
    await load();
    bus.retain(TOPICS.PRIVACY, () => ({ active: state.active }));
    bus.start();
    widgets.onPanel(PANEL_PRIVACY, () => toggle());
    i18n.onChange(() => button.refresh());
    await button.install();
    button.refresh();
    await queue.queueTransition('privacy restart', reassert);
    watch();
    if (config.privacy.endOnStandby === true) {
      const check = (value) => queue.queueTransition('privacy standby', () => endByStandby(value));
      listen(xapi.Status, ['Standby', 'State'], check, log);
      check(await attempt('start()', 'Reading Status Standby State', () => withTimeout(xapi.Status.Standby.State.get(), COMMAND_TIMEOUT_MS, 'Status Standby State')));
    }
    setInterval(() => queue.queueTransition('privacy do not disturb renewed', async () => {
      if (state.active && state.dnd) {
        await run('Conference DoNotDisturb Activate', () => xapi.Command.Conference.DoNotDisturb.Activate({ Timeout: DND_TIMEOUT_MINUTES }));
      }
    }), DND_RENEW_MS);
  }

  //privacy.enabled is false: a privacy mode that is still active from before is ended (only what it changed is undone)
  //and its button is removed, so the room is not left muted with no button to end it
  async function retire() {
    await load();
    if (owns()) {
      log.info('Privacy mode is switched off in the configuration but was still active, it is ended');
      let ok = false;
      await queue.queueTransition('privacy retire', async () => {
        ok = await turnOff(true);
      });
      if (ok) {
        bus.publish(TOPICS.PRIVACY, { active: false });
      } else {
        log.error({ 'Message': 'Privacy mode could not be ended completely, its state is kept and the next start tries again', 'Associated_Function': 'retire()' });
        await mute.showAlert(i18n.t('privacyFailedText'));
      }
    }
    if ((await listPanelIds()).includes(PANEL_PRIVACY)) {
      await removePanel(PANEL_PRIVACY);
    }
  }

  //handler(active) runs whenever privacy was switched on or off
  const onChange = (handler) => { changeListeners.push(handler); };

  return { start, retire, onChange, isActive: () => state.active };
}
