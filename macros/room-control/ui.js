//The panel: XML, handlers of the widgets and the sync of every widget with the live state of the device
import xapi from 'xapi';
import { installPanel } from '../shared/panel.js';
import { toSlider, fromSlider, throttle, isOn, onOff } from '../shared/widgets.js';
import { config } from './config.js';
import { PANEL_ID, PAGE_CONTROLS, PAGE_SCENES, W, VOLUME_THROTTLE_MS, VOLUME_QUIET_MS, SCENE_SETTLE_MS, INSTALL_RETRY_MS, SELFVIEW_MODES, STANDBY_MODES } from './constants.js';
import * as commands from './commands.js';
import { sceneName, activeSceneId } from './scenes.js';
import { PANEL_ORDER } from '../shared/panelOrder.js';

export function createUi({ kit, widgets, storage, i18n, log, snapshot, refresh, range, supported, updateSupported, scenes, runner, lecture, setSpeakerTrack }) {
  const t = i18n.t;
  const rows = config.rows;
  //Widgets are only written after the panel exists on the device
  let ready = false;
  //What each widget shows as far as this macro knows: a value the user just pressed is already on the widget and needs no echo
  const known = new Map();
  let volumeTouchedAt = -Infinity;
  let volumeTimer;
  //A Set of the slider failed: the slider shows what was pressed, so the device is asked once the user has let go
  let volumeFailed = false;
  let lastSceneId;
  //A page of this panel is open: the panel is not saved then (saving closes it), a request waits until the page is closed
  let ownPageOpen = false;
  let panelDirty = false;
  let installing = Promise.resolve();
  let installTimer;
  //While a scene is applied (or waits for its PIN) its status changes must not unhighlight it
  let applyingId;
  //After a scene was applied late status events must not unhighlight it until it is checked again
  let settleTimer;

  //*****[XML]****************************/
  function buildXml() {
    const pages = [];
    const controls = [];
    if (rows.volume) {
      controls.push(kit.row({ name: t('rowVolume'), widgets: [kit.slider({ id: W.volume, size: 3 }), kit.text({ id: W.volumeText, text: '--', size: 1, align: 'center' })] }));
    }
    if (rows.selfview) {
      controls.push(kit.row({
        name: t('rowSelfview'),
        widgets: [kit.groupButton({
          id: W.selfview,
          options: [{ key: 'off', name: t('selfviewOff') }, { key: 'pip', name: t('selfviewPip') }, { key: 'fullscreen', name: t('selfviewFullscreen') }]
        })]
      }));
    }
    if (rows.standby) {
      controls.push(kit.row({
        name: t('rowSystem'),
        widgets: [kit.groupButton({
          id: W.standby,
          options: [{ key: 'awake', name: t('standbyAwake') }, { key: 'halfwake', name: t('standbyHalfwake') }, { key: 'standby', name: t('standbyStandby') }]
        })]
      }));
    }
    if (rows.speakerTrack && supported.speakerTrack) {
      controls.push(kit.row({ name: t('rowSpeakerTrack'), widgets: [kit.toggle({ id: W.speakerTrack })] }));
    }
    if (controls.length > 0) {
      pages.push(kit.page({ id: PAGE_CONTROLS, name: t('pageControls'), rows: controls }));
    }
    if (scenes.length > 0) {
      const lang = i18n.lang();
      const sceneRows = [kit.row({
        name: t('rowScenes'),
        widgets: [kit.groupButton({ id: W.scenes, columns: 1, options: scenes.map((scene) => ({ key: scene.id, name: sceneName(scene, lang) })) })]
      })];
      //A widget cannot be hidden, so the button is there whenever a scene has endButton (without an applied scene it only shows an alert)
      if (lecture.enabled) {
        sceneRows.push(kit.row({ widgets: [kit.button({ id: W.sceneEnd, text: lecture.endLabel(), size: 4 })] }));
      }
      pages.push(kit.page({ id: PAGE_SCENES, name: t('pageScenes'), rows: sceneRows }));
    }
    return kit.panel({ id: PANEL_ID, name: t('panelName'), location: config.location, icon: config.icon, order: PANEL_ORDER.ROOM, pages });
  }

  //*****[Sync]***************************/
  //Writes a value to a widget unless the widget shows it already
  async function show(id, value) {
    const text = String(value);
    if (!ready || known.get(id) === text) {
      return;
    }
    known.set(id, text);
    if (!await widgets.set(id, text)) {
      known.delete(id);
    }
  }

  async function hide(id) {
    if (!ready || known.get(id) === '') {
      return;
    }
    known.set(id, '');
    if (!await widgets.unset(id)) {
      known.delete(id);
    }
  }

  const draggingVolume = () => Date.now() - volumeTouchedAt < VOLUME_QUIET_MS;

  //The user touched the slider: no feedback for a while; when the window ends the slider shows the device again.
  //The margin keeps the write behind the guard of the widgets (which also lasts VOLUME_QUIET_MS after the last event)
  function touchVolume() {
    volumeTouchedAt = Date.now();
    clearTimeout(volumeTimer);
    volumeTimer = setTimeout(endVolumeQuiet, VOLUME_QUIET_MS + 100);
  }

  async function endVolumeQuiet() {
    volumeTimer = undefined;
    if (volumeFailed) {
      volumeFailed = false;
      await refresh('volume');
    }
    //The latest status of the device is in the snapshot, also the ones that were dropped during the window
    syncVolume();
  }

  function syncVolume() {
    const { volume } = snapshot();
    //While the user drags, the feedback of the device is older than the finger
    if (!rows.volume || volume === undefined || draggingVolume()) {
      return;
    }
    show(W.volume, toSlider(volume, range.min, range.max));
    show(W.volumeText, volume);
  }

  function syncSelfview() {
    const { selfview } = snapshot();
    if (rows.selfview && selfview !== undefined) {
      show(W.selfview, selfview);
    }
  }

  function syncStandby() {
    const { standby } = snapshot();
    if (rows.standby && standby !== undefined) {
      show(W.standby, standby);
    }
  }

  function syncSpeakerTrack() {
    const { speakerTrack } = snapshot();
    if (rows.speakerTrack && supported.speakerTrack && speakerTrack !== undefined) {
      show(W.speakerTrack, onOff(speakerTrack));
    }
  }

  //The id of the scene that matches the live state (the one the page Scenes highlights), or undefined
  function currentSceneId() {
    const snap = snapshot();
    //A scene skips its SpeakerTrack step when it is not available, so it is not compared either
    if (!supported.speakerTrack) {
      snap.speakerTrack = undefined;
    }
    return activeSceneId(scenes, snap, range, lastSceneId);
  }

  function syncActive() {
    if (scenes.length === 0) {
      return;
    }
    const id = currentSceneId();
    if (id === undefined) {
      hide(W.scenes);
    } else {
      show(W.scenes, id);
    }
  }

  function syncAll() {
    syncVolume();
    syncSelfview();
    syncStandby();
    syncSpeakerTrack();
    syncActive();
  }

  //The key of a status of live.js
  function onLive(key) {
    if (key === 'volume') {
      syncVolume();
    } else if (key === 'selfviewMode' || key === 'selfviewFullscreen') {
      syncSelfview();
    } else if (key === 'standby') {
      syncStandby();
    } else if (key === 'speakerTrack') {
      syncSpeakerTrack();
    } else if (key === 'speakerTrackAvailability' && updateSupported()) {
      //The row comes or goes: render the panel again, install it and sync
      rebuild();
      return;
    }
    lecture.onLive(key);
    //Every status that a scene compares can change which scene is active
    if (applyingId === undefined && settleTimer === undefined) {
      syncActive();
    }
  }

  //*****[Handlers]***********************/
  const sendVolume = throttle((level) => {
    commands.setVolume(level).then((ok) => {
      if (!ok) {
        volumeFailed = true;
        //Within the quiet window the end of the window does it
        if (volumeTimer === undefined) {
          endVolumeQuiet();
        }
      }
    });
  }, VOLUME_THROTTLE_MS);

  //A command that failed: the widget shows what was pressed, so show the real state again
  function resyncAfter(id, result, sync) {
    return result.then((ok) => {
      if (!ok) {
        known.delete(id);
        sync();
      }
    });
  }

  function registerHandlers() {
    if (rows.volume) {
      widgets.on(W.volume, (event) => {
        if (event.Type === 'released') {
          touchVolume();
          return;
        }
        if (event.Type !== 'changed' || !/^\d+$/.test(String(event.Value))) {
          return;
        }
        touchVolume();
        //The slider shows what the finger sent, whatever the device reported before
        known.set(W.volume, String(Number(event.Value)));
        const level = fromSlider(event.Value, range.min, range.max);
        show(W.volumeText, level);
        sendVolume(level);
      });
    }
    if (rows.selfview) {
      widgets.on(W.selfview, (event) => {
        if (event.Type !== 'released' || !SELFVIEW_MODES.includes(event.Value)) {
          return;
        }
        known.set(W.selfview, event.Value);
        resyncAfter(W.selfview, commands.setSelfview(event.Value), syncSelfview);
      });
    }
    if (rows.standby) {
      widgets.on(W.standby, (event) => {
        if (event.Type !== 'released' || !STANDBY_MODES.includes(event.Value)) {
          return;
        }
        known.set(W.standby, event.Value);
        resyncAfter(W.standby, commands.setStandby(event.Value), syncStandby);
      });
    }
    if (rows.speakerTrack) {
      widgets.on(W.speakerTrack, (event) => {
        if (event.Type !== 'changed' || !supported.speakerTrack) {
          return;
        }
        known.set(W.speakerTrack, onOff(isOn(event.Value)));
        resyncAfter(W.speakerTrack, setSpeakerTrack(isOn(event.Value)), syncSpeakerTrack);
      });
    }
    if (lecture.enabled) {
      widgets.on(W.sceneEnd, (event) => (event.Type === 'clicked' ? lecture.end() : undefined));
    }
    if (scenes.length > 0) {
      widgets.on(W.scenes, async (event) => {
        const id = event.Value;
        if (event.Type !== 'released' || !scenes.some((scene) => scene.id === id)) {
          return;
        }
        //No queue: a tap while a scene is applied or waits for its PIN is ignored and the widget shows the running scene again
        if (applyingId !== undefined || runner.isBusy()) {
          log.info(`Scene "${id}" was tapped while a scene is being applied or waits for its PIN, it is ignored`);
          if (applyingId !== undefined && applyingId !== id) {
            known.delete(W.scenes);
            show(W.scenes, applyingId);
          }
          return;
        }
        known.set(W.scenes, id);
        clearTimeout(settleTimer);
        settleTimer = undefined;
        applyingId = id;
        let applied = false;
        try {
          ({ applied } = await runner.apply(id));
        } finally {
          applyingId = undefined;
        }
        known.delete(W.scenes);
        if (applied) {
          //The applied scene is highlighted at once; the live state is compared again when late status events are in
          lastSceneId = id;
          show(W.scenes, id);
          settleTimer = setTimeout(() => {
            settleTimer = undefined;
            syncActive();
          }, SCENE_SETTLE_MS);
        } else {
          //Refused PIN: the highlight before the tap
          syncActive();
        }
      });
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
      known.clear();
    }
    if (!result.ok) {
      log.warn({ 'Message': `The panel could not be installed, trying again in ${INSTALL_RETRY_MS / 1000} s`, 'Associated_Function': 'install()' });
      clearTimeout(installTimer);
      installTimer = setTimeout(() => { installTimer = undefined; rebuild(); }, INSTALL_RETRY_MS);
      return;
    }
    ready = ready || result.ok;
    syncAll();
  }

  //One install at a time (language changes can come quickly).
  //While a page of this panel is open the panel is never saved: the request waits until the page is closed or another page opens
  function rebuild() {
    if (ownPageOpen) {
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
    if (panelDirty && !ownPageOpen) {
      rebuild();
    }
  }

  const isOwnPage = (id) => id === PAGE_CONTROLS || id === PAGE_SCENES;

  function watchPages() {
    try {
      xapi.Event.UserInterface.Extensions.Event.PageOpened.on((event) => {
        ownPageOpen = Boolean(event) && isOwnPage(event.PageId);
        flushDirty();
      });
      xapi.Event.UserInterface.Extensions.Event.PageClosed.on((event) => {
        if (event && isOwnPage(event.PageId)) {
          ownPageOpen = false;
          flushDirty();
        }
      });
    } catch (e) {
      log.warn({ 'Error': e, 'Message': 'Cannot watch the pages of the panel', 'Associated_Function': 'watchPages()' });
    }
  }

  return { registerHandlers, watchPages, rebuild, onLive, currentSceneId };
}
