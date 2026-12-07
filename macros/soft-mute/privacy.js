//Privacy mode: mutes the microphones, optionally the video and optionally activates Do Not Disturb.
//Only what privacy changed itself is undone when it ends; that is kept in the storage, so a restart still knows
import xapi from 'xapi';
import { attempt, withTimeout, isPlainObject, createTransitionQueue } from '../shared/xapi.js';
import { removePanel, listPanelIds } from '../shared/panel.js';
import { createBus, TOPICS } from '../shared/bus.js';
import { emitAll, listen } from '../shared/listen.js';
import { config } from './config.js';
import { macroName, PANEL_PRIVACY, PRIVACY_KEY, COMMAND_TIMEOUT_MS } from './constants.js';
import { createButton } from './mute.js';

const NONE = { active: false, mic: false, video: false, dnd: false };
//Do Not Disturb has no end of its own while privacy is on (1440 minutes is the longest the device allows, so it is renewed)
const DND_TIMEOUT_MINUTES = 1440;
//ASSUMPTION, to verify on a device: Conference DoNotDisturb Activate while it is active starts its Timeout again
const DND_RENEW_MS = 23 * 3600000;

export function createPrivacy({ widgets, kit, storage, i18n, mute, log }) {
  let state = { ...NONE };
  const queue = createTransitionQueue({ timeoutMs: 60000, logDetails: { 'Macro': macroName } });
  const bus = createBus({ from: macroName, log });
  const changeListeners = [];
  //turnOff unmuted the microphones but a later step failed: the unmute event that follows is not the user's (privacy stays on)
  let ownUnmute = false;

  const button = createButton({
    kit,
    id: PANEL_PRIVACY,
    icon: 'Camera',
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

  async function turnOn() {
    if (state.active) {
      return true;
    }
    //An unreadable status counts as not set: the mute is sent
    const video = config.privacy.muteVideo === true
      && await attempt('turnOn()', 'Reading Status Video Input MainVideoMute', () => xapi.Status.Video.Input.MainVideoMute.get()) !== 'On';
    const dnd = config.privacy.doNotDisturb === true
      && await attempt('turnOn()', 'Reading Status Conference DoNotDisturb', () => xapi.Status.Conference.DoNotDisturb.get()) !== 'Active';
    //What will be changed is stored first, so a restart in between still undoes it
    state = { active: true, mic: !mute.isMuted(), video, dnd };
    await save();
    let ok = true;
    if (state.mic && !await mute.mute()) {
      state.mic = false;
      ok = false;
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

  async function turnOff(retiring = false) {
    if (!state.active) {
      return true;
    }
    ownUnmute = false;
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
      //Privacy stays active with what is left, so the next tap tries again
      ownUnmute = state.mic && !failed.mic;
      state = { active: true, ...failed };
      await save();
      return false;
    }
    state = { ...NONE };
    await changed(retiring);
    return ok;
  }

  //Re-applies what privacy owns and the device no longer shows (a restart in the middle of turnOn, a Do Not Disturb that ran out)
  async function reassert() {
    if (!state.active) {
      return;
    }
    if (state.mic && !mute.isMuted()) {
      await mute.mute();
    }
    if (state.video && await attempt('reassert()', 'Reading Status Video Input MainVideoMute', () => xapi.Status.Video.Input.MainVideoMute.get()) !== 'On') {
      await run('Video Input MainVideo Mute', () => xapi.Command.Video.Input.MainVideo.Mute());
    }
    if (state.dnd && await attempt('reassert()', 'Reading Status Conference DoNotDisturb', () => xapi.Status.Conference.DoNotDisturb.get()) !== 'Active') {
      await run('Conference DoNotDisturb Activate', () => xapi.Command.Conference.DoNotDisturb.Activate({ Timeout: DND_TIMEOUT_MINUTES }));
    }
  }

  //The microphones were unmuted by someone (the mute button, the touch panel, ...): privacy ends,
  //the video and Do Not Disturb that privacy set are undone
  async function endByUnmute() {
    if (ownUnmute) {
      ownUnmute = false;
      return;
    }
    if (!state.active || mute.isMuted()) {
      return;
    }
    log.info('The microphones were unmuted, privacy mode ends');
    state.mic = false;
    if (!await turnOff()) {
      await mute.showAlert(i18n.t('privacyFailedText'));
    }
  }

  //Video or Do Not Disturb was changed from outside: privacy does not touch it again, the rest stays on
  async function forget(flag) {
    if (state.active && state[flag]) {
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

  async function toggle() {
    let ok = false;
    await queue.queueTransition('privacy toggle', async () => {
      ok = state.active ? await turnOff() : await turnOn();
    });
    if (!ok) {
      await mute.showAlert(i18n.t('privacyFailedText'));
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
    if (state.active) {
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
