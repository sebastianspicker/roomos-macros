//What a hybrid lecture needs on top of a scene: the share reminder and the End button
import { TOPICS } from '../shared/bus.js';
import { ALERT_SECONDS } from './constants.js';
import * as commands from './commands.js';
import { sceneName } from './scenes.js';

//isBusy(): whether a scene is being applied or waits for its PIN; highlightedId(): the scene the page Scenes highlights.
//Both are asked when the End button is pressed (the runner and the ui are created after the lecture)
export function createLecture({ scenes, snapshot, i18n, bus, log, isBusy, highlightedId }) {
  const t = i18n.t;
  const endScenes = scenes.filter((scene) => scene.endButton === true);
  //The scene that the End button ends: the last applied scene, if it has endButton
  let endScene;
  //The scene was ended already, or another scene without an End button was applied after it: the highlight must not end it (again)
  let ended = false;
  let reminderTimer;
  let ending = false;

  function cancelReminder() {
    clearTimeout(reminderTimer);
    reminderTimer = undefined;
  }

  //One alert per application of a scene, and only while a call runs and the far end sees no presentation
  function remind(scene) {
    reminderTimer = undefined;
    const snap = snapshot();
    if (!(snap.calls > 0) || snap.presentingRemote !== false) {
      log.debug({ 'Message': `Scene "${scene.id}": no share reminder (no call, or somebody shares)`, 'Associated_Function': 'remind()' });
      return;
    }
    commands.showAlert(t('reminderTitle'), t('reminderText'), ALERT_SECONDS);
  }

  //A scene was applied: the previous reminder is void, a new one starts when the scene asks for it
  function onApplied(scene) {
    cancelReminder();
    endScene = scene.endButton === true ? scene : undefined;
    ended = endScene === undefined;
    if (scene.shareReminderMinutes > 0) {
      reminderTimer = setTimeout(() => remind(scene), scene.shareReminderMinutes * 60000);
    }
  }

  //The key of a status of live.js: the call ended or somebody shares, so there is nothing to remind of
  function onLive(key) {
    if (reminderTimer === undefined) {
      return;
    }
    const snap = snapshot();
    if ((key === 'calls' && snap.calls === 0) || (key === 'presentation' && snap.presentingRemote === true)) {
      cancelReminder();
    }
  }

  //The scene to end: the last applied one, else (after a restart of the macro) the highlighted one, if it has endButton
  function sceneToEnd() {
    if (endScene !== undefined) {
      return endScene;
    }
    if (ended) {
      return undefined;
    }
    const id = highlightedId();
    return endScenes.find((scene) => scene.id === id);
  }

  //The End button is not behind the PIN: ending must always be possible. While a scene is being applied or waits for its PIN
  //it only asks to wait
  async function end() {
    if (ending) {
      return;
    }
    ending = true;
    try {
      if (isBusy()) {
        log.info('The End button was pressed while a scene is being applied or waits for its PIN, it is ignored');
        await commands.showAlert(t('endBusyTitle'), t('endBusyText'), ALERT_SECONDS);
        return;
      }
      const scene = sceneToEnd();
      if (scene === undefined) {
        log.info('The End button was pressed, but no scene with an End button is active');
        await commands.showAlert(t('endNoneTitle'), t('endNoneText'), ALERT_SECONDS);
        return;
      }
      const snap = snapshot();
      //A presentation whose state is unknown is stopped as well
      let stopped = true;
      if (snap.presenting !== false) {
        stopped = await commands.stopPresentation();
      }
      let dndOff = true;
      if (scene.doNotDisturb === true && snap.dnd !== false) {
        dndOff = await commands.setDoNotDisturb(false);
      }
      if (!stopped || !dndOff) {
        //The scene stays active, so the End button can be pressed again
        log.warn({ 'Message': `Scene "${scene.id}" could not be ended completely, the End button can be pressed again`, 'Associated_Function': 'end()' });
        await commands.showAlert(t('endFailTitle'), t('endFailText'), ALERT_SECONDS);
        return;
      }
      cancelReminder();
      endScene = undefined;
      ended = true;
      const name = sceneName(scene, i18n.lang());
      if (await bus.publish(TOPICS.ROOM_RESET_REQUEST, { reason: 'scene-end' })) {
        log.info(`Scene "${scene.id}" was ended, a reset of the room is requested`);
        await commands.showAlert(t('endDoneTitle', { name }), t('endDoneText'), ALERT_SECONDS);
      } else {
        log.warn({ 'Message': `Scene "${scene.id}" was ended, but the request for a reset of the room could not be sent`, 'Associated_Function': 'end()' });
        await commands.showAlert(t('endDoneTitle', { name }), t('endNoResetText'), ALERT_SECONDS);
      }
    } finally {
      ending = false;
    }
  }

  //The text of the End button: with the name of the scene when only one scene has an End button
  function endLabel() {
    return endScenes.length === 1 ? t('endButton', { name: sceneName(endScenes[0], i18n.lang()) }) : t('endButtonGeneric');
  }

  return { enabled: endScenes.length > 0, onApplied, onLive, end, endLabel };
}
