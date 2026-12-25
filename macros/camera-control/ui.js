//The panel: XML, handlers of the widgets and the sync of every widget with the state of the device
import { installPanel } from '../shared/panel.js';
import { toSlider, fromSlider, throttle, isOn, onOff } from '../shared/widgets.js';
import { hasOwn } from '../shared/xapi.js';
import { config } from './config.js';
import { PANEL_ID, PAGE_PRESETS, PAGE_CONTROL, W, COMPOSITE, SPEED_KEY, ALERT_SECONDS, SPEED_STORE_MS, INSTALL_RETRY_MS } from './constants.js';
import * as commands from './commands.js';
import { readCameras, signature } from './cameras.js';
import { createMotion } from './motion.js';
import { PANEL_ORDER } from '../shared/panelOrder.js';

const PAD = ['up', 'down', 'left', 'right'];

export function createUi({ kit, widgets, storage, i18n, log, snapshot, refresh, supported, updateSupported, tracking, cameras: initialCameras, speed: initialSpeed }) {
  const t = i18n.t;
  let cameras = initialCameras || [];
  //The last read of the cameras failed: they are read again when a page of the panel opens
  let camerasReadFailed = initialCameras === undefined;
  //[{ id, name }] of the presets the page shows (at most config.maxPresets)
  let presets = [];
  let presetsCut = 0;
  //The preset that was activated last; the device has no status for it, so it stays until the camera is moved by hand
  let activePreset;
  //The camera or COMPOSITE that was selected last; the D-pad uses it while the main video source is not a camera
  let lastTarget;
  //The macro switched to the composite (or the device reports both cameras) and no other source was reported since: a report of
  //only one camera of the pair then still counts as the composite
  let compositeSticky = false;
  //A source switch or a preset activation is running: taps on the selector and the presets are ignored
  let busy = false;
  //true while a page of this panel is the open one; the panel is not saved then (saving can close the page on the device)
  let ownPageOpen = false;
  let panelDirty = false;
  let speed = initialSpeed;
  let storedSpeed = initialSpeed;
  //Widgets are only written after the panel exists on the device
  let ready = false;
  //What each widget shows as far as this macro knows: a value the user just pressed is already on the widget and needs no echo
  const known = new Map();
  let installing = Promise.resolve();
  let installTimer;

  const canMove = () => cameras.some((camera) => camera.canMove);
  const canZoom = () => cameras.some((camera) => camera.canZoom);
  const hasControl = () => canMove() || canZoom();
  //The cameras that have a connector (the others cannot be selected)
  const selectable = () => cameras.filter((camera) => camera.connector !== undefined);
  //The cameras of the composite: the two with the lowest ids and different connectors
  const compositeCameras = () => selectable().filter((camera, i, list) => list.findIndex((other) => other.connector === camera.connector) === i).slice(0, 2);
  const compositeOffered = () => config.composite.enabled && compositeCameras().length >= 2;

  //*****[Selection]**********************/
  //The camera (its id), COMPOSITE or undefined (the main video source is not a camera, or unknown) that the main video source shows.
  //Some devices report only one connector of the composite: after the composite was selected that still counts as the composite
  //until another source is reported
  function selection() {
    const connectors = snapshot().mainConnectors;
    if (connectors === undefined) {
      return undefined;
    }
    const found = connectors.map((connector) => (connector === undefined ? undefined : selectable().find((camera) => camera.connector === connector)));
    if (found.length === 0 || found.some((camera) => camera === undefined)) {
      compositeSticky = false;
      return undefined;
    }
    const shown = found.filter((camera, i) => found.indexOf(camera) === i);
    const pair = compositeCameras();
    if (compositeOffered() && shown.length === 2 && pair.every((camera) => shown.includes(camera))) {
      compositeSticky = true;
      return COMPOSITE;
    }
    if (shown.length === 1) {
      if (compositeSticky && compositeOffered() && pair.includes(shown[0])) {
        return COMPOSITE;
      }
      compositeSticky = false;
      return shown[0].id;
    }
    compositeSticky = false;
    return undefined;
  }

  //The ids of the cameras the D-pad (kind 'move') and the zoom (kind 'zoom') move now (only cameras that can)
  function targets(kind = 'move') {
    const current = selection();
    if (current !== undefined) {
      lastTarget = current;
    }
    const key = current !== undefined ? current : lastTarget;
    let chosen = key === COMPOSITE && compositeOffered() ? compositeCameras() : cameras.filter((camera) => camera.id === key);
    if (chosen.length === 0) {
      chosen = selectable().slice(0, 1);
    }
    if (chosen.length === 0) {
      chosen = cameras.slice(0, 1);
    }
    return chosen.filter((camera) => (kind === 'zoom' ? camera.canZoom : camera.canMove)).map((camera) => camera.id);
  }

  //*****[XML]****************************/
  function presetName(preset) {
    const labels = config.presetLabels;
    const label = hasOwn(labels, preset.id) && labels[preset.id] !== null && typeof labels[preset.id] === 'object' ? labels[preset.id][i18n.lang()] : undefined;
    if (typeof label === 'string' && label !== '') {
      return label;
    }
    return preset.name !== '' ? preset.name : t('preset', { id: preset.id });
  }

  function buildXml() {
    const pages = [];
    if (presets.length > 0) {
      pages.push(kit.page({
        id: PAGE_PRESETS,
        name: t('pagePresets'),
        rows: [kit.row({
          name: t('rowPresets'),
          widgets: [kit.groupButton({ id: W.presets, columns: 1, options: presets.map((preset) => ({ key: preset.id, name: presetName(preset) })) })]
        })]
      }));
    }
    if (!hasControl()) {
      //A device whose cameras cannot move (or without a camera) still gets the panel, with a note
      pages.push(kit.page({ id: PAGE_CONTROL, name: t('pageControl'), rows: [kit.row({ widgets: [kit.text({ id: W.info, text: t('noPtz') })] })] }));
    } else {
      const rows = [];
      if (selectable().length > 1) {
        const options = selectable().map((camera) => ({ key: camera.id, name: t('camera', { id: camera.id }) }));
        if (compositeOffered()) {
          options.push({ key: COMPOSITE, name: t('composite') });
        }
        rows.push(kit.row({ name: t('rowCamera'), widgets: [kit.groupButton({ id: W.camera, options })] }));
      }
      if (canMove()) {
        rows.push(kit.row({ name: t('rowMove'), widgets: [kit.dpad({ id: W.dpad })] }));
      }
      if (canZoom()) {
        rows.push(kit.row({ name: t('rowZoom'), widgets: [kit.iconButton({ id: W.zoomOut, icon: 'Minus' }), kit.iconButton({ id: W.zoomIn, icon: 'Plus' })] }));
      }
      rows.push(kit.row({ name: t('rowSpeed'), widgets: [kit.slider({ id: W.speed })] }));
      if (supported.speakerTrack) {
        rows.push(kit.row({ name: t('rowTracking'), widgets: [kit.toggle({ id: W.tracking })] }));
      }
      pages.push(kit.page({ id: PAGE_CONTROL, name: t('pageControl'), rows }));
    }
    return kit.panel({ id: PANEL_ID, name: t('panelName'), location: config.location, icon: config.icon, order: PANEL_ORDER.CAMERA, pages });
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

  function syncCamera() {
    if (selectable().length < 2 || !hasControl()) {
      return;
    }
    const current = selection();
    if (current === undefined) {
      hide(W.camera);
    } else {
      show(W.camera, current);
    }
  }

  function syncPresets() {
    if (presets.length === 0) {
      return;
    }
    if (activePreset === undefined) {
      hide(W.presets);
    } else {
      show(W.presets, activePreset);
    }
  }

  function syncSpeed() {
    if (hasControl()) {
      show(W.speed, toSlider(speed, 1, 15));
    }
  }

  function syncTracking() {
    const { speakerTrack } = snapshot();
    if (hasControl() && supported.speakerTrack && speakerTrack !== undefined) {
      show(W.tracking, onOff(speakerTrack));
    }
  }

  function syncAll() {
    syncCamera();
    syncPresets();
    syncSpeed();
    syncTracking();
  }

  //*****[Install]************************/
  //Saves the panel when it changed (or is missing); a saved panel has lost its widget values, so everything is written again
  async function install() {
    clearTimeout(installTimer);
    installTimer = undefined;
    const xml = buildXml();
    const result = await installPanel({ id: PANEL_ID, xml, storage, log });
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

  //One install at a time (language, camera and preset changes can come quickly).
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

  //*****[Cameras and presets]************/
  let stoppedOnce = false;
  let camerasBusy = false;
  let camerasAgain = false;

  //Once, as soon as the cameras could be read for the first time
  function stopMoving() {
    if (!stoppedOnce && !camerasReadFailed) {
      stoppedOnce = true;
      motion.stopAll(cameras);
    }
  }

  //A camera connected or disconnected: the selector, the connectors and the panel follow
  async function refreshCameras() {
    if (camerasBusy) {
      camerasAgain = true;
      return;
    }
    camerasBusy = true;
    try {
      do {
        camerasAgain = false;
        const next = await readCameras(log);
        camerasReadFailed = next === undefined;
        if (next !== undefined && signature(next) !== signature(cameras)) {
          cameras = next;
          stopMoving();
          await rebuild();
        }
      } while (camerasAgain);
    } finally {
      camerasBusy = false;
    }
  }

  //Reads the presets of the device; the panel is saved again when the list changed (unless rebuildOnChange is false)
  async function readPresets({ rebuildOnChange }) {
    const list = await commands.listPresets();
    if (list === undefined) {
      return;
    }
    const all = list.filter((preset) => preset && preset.PresetId !== undefined)
      .map((preset) => ({ id: String(preset.PresetId), name: preset.Name === undefined || preset.Name === null ? '' : String(preset.Name) }));
    const next = all.slice(0, config.maxPresets);
    if (all.length > next.length) {
      if (presetsCut !== all.length) {
        log.warn({ 'Message': `The device has ${all.length} camera presets, only the first ${next.length} are shown (maxPresets)`, 'Associated_Function': 'refreshPresets()' });
      }
      presetsCut = all.length;
    } else {
      presetsCut = 0;
    }
    if (JSON.stringify(next) === JSON.stringify(presets)) {
      return;
    }
    presets = next;
    if (activePreset !== undefined && !presets.some((preset) => preset.id === activePreset)) {
      activePreset = undefined;
      syncPresets();
    }
    if (rebuildOnChange) {
      await rebuild();
    }
  }

  //One read at a time; a request that arrives while one runs makes it run once more afterwards, so an older read never overwrites a newer one
  let presetsRun;
  let presetsAgain = false;

  function refreshPresets({ rebuildOnChange = true } = {}) {
    if (presetsRun) {
      presetsAgain = true;
      return presetsRun;
    }
    presetsRun = (async () => {
      try {
        await readPresets({ rebuildOnChange });
        while (presetsAgain) {
          presetsAgain = false;
          await readPresets({ rebuildOnChange: true });
        }
      } finally {
        presetsRun = undefined;
        presetsAgain = false;
      }
    })();
    return presetsRun;
  }

  function clearPreset() {
    if (activePreset !== undefined) {
      activePreset = undefined;
      syncPresets();
    }
  }

  //*****[Live]***************************/
  //The key of a state of live.js
  function onLive(key, payload) {
    if (key === 'mainSource') {
      syncCamera();
    } else if (key === 'speakerTrack') {
      syncTracking();
    } else if (key === 'speakerTrackAvailability') {
      if (updateSupported()) {
        //The row comes or goes: render the panel again, install it and sync
        rebuild();
      }
    } else if (key === 'cameras') {
      refreshCameras();
    } else if (key === 'pageOpened') {
      ownPageOpen = payload === PAGE_PRESETS || payload === PAGE_CONTROL;
      if (ownPageOpen) {
        if (camerasReadFailed) {
          refreshCameras().catch((e) => log.error({ 'Error': e, 'Message': 'Reading the cameras again failed', 'Associated_Function': 'pageOpened' }));
        }
        refreshPresets();
      } else {
        flushDirty();
      }
    } else if (key === 'pageClosed') {
      if (payload === PAGE_PRESETS || payload === PAGE_CONTROL) {
        ownPageOpen = false;
        flushDirty();
      }
    } else if (key === 'presetListUpdated') {
      refreshPresets();
    }
  }

  //*****[Handlers]***********************/
  const motion = createMotion({ targets, getSpeed: () => speed, tracking, onManual: clearPreset, log });

  function storeSpeed() {
    if (speed === storedSpeed) {
      return;
    }
    storedSpeed = speed;
    storage.write(SPEED_KEY, speed).catch((e) => log.warn({ 'Error': e, 'Message': 'The speed could not be stored', 'Associated_Function': 'storeSpeed()' }));
  }
  const storeSpeedSoon = throttle(storeSpeed, SPEED_STORE_MS);

  const alert = (text) => commands.showAlert(t('alertTitle'), text, ALERT_SECONDS);

  async function selectCamera(key) {
    let connectors;
    let layout;
    if (key === COMPOSITE && compositeOffered()) {
      connectors = compositeCameras().map((camera) => camera.connector);
      layout = config.composite.layout;
      if (await commands.layoutAllowed(layout) === false) {
        log.warn({ 'Message': `The device does not list the layout "${layout}" for Video Input SetMainVideoSource, the composite is sent without a layout`, 'Associated_Function': 'selectCamera()' });
        layout = undefined;
      }
    } else {
      const camera = selectable().find((entry) => entry.id === key);
      if (!camera) {
        return false;
      }
      connectors = [camera.connector];
    }
    return commands.setMainVideoSource(connectors, layout);
  }

  async function onCamera(event) {
    const key = event.Value;
    const valid = selectable().some((camera) => camera.id === key) || (key === COMPOSITE && compositeOffered());
    if (event.Type !== 'released' || !valid) {
      return;
    }
    if (busy) {
      log.info(`Camera "${key}" was tapped while the camera or a preset is being switched, it is ignored`);
      known.delete(W.camera);
      syncCamera();
      return;
    }
    busy = true;
    known.set(W.camera, key);
    //A device that reports only one connector of the composite must not turn the selector back to that camera
    const wasSticky = compositeSticky;
    compositeSticky = key === COMPOSITE;
    let ok = false;
    try {
      ok = await selectCamera(key);
    } finally {
      busy = false;
    }
    if (ok) {
      lastTarget = key;
      return;
    }
    //The widget shows what was pressed: alert and show the real source again
    compositeSticky = wasSticky;
    known.delete(W.camera);
    alert(t('switchFailed'));
    await refresh('mainSource');
    syncCamera();
  }

  async function onPreset(event) {
    const preset = presets.find((entry) => entry.id === event.Value);
    if (event.Type !== 'released' || !preset) {
      return;
    }
    if (busy) {
      log.info(`Preset "${preset.id}" was tapped while the camera or a preset is being switched, it is ignored`);
      known.delete(W.presets);
      syncPresets();
      return;
    }
    busy = true;
    known.set(W.presets, preset.id);
    let ok = false;
    try {
      //A preset is a manual framing: SpeakerTrack is paused like for a manual move, before the preset moves the camera
      await tracking.beforeMove();
      ok = await commands.activatePreset(preset.id);
    } finally {
      busy = false;
    }
    if (ok) {
      //The list may have changed while the command ran: a preset that is gone has no highlight
      activePreset = presets.some((entry) => entry.id === preset.id) ? preset.id : undefined;
      syncPresets();
      return;
    }
    known.delete(W.presets);
    alert(t('presetFailed', { name: presetName(preset) }));
    syncPresets();
    await refreshPresets();
  }

  function registerHandlers() {
    widgets.on(W.presets, onPreset);
    widgets.on(W.camera, onCamera);
    widgets.on(W.dpad, (event) => {
      if (event.Type === 'pressed') {
        if (event.Value === 'center') {
          return motion.center();
        }
        return PAD.includes(event.Value) ? motion.start(event.Value) : undefined;
      }
      if (event.Type === 'changed' && PAD.includes(event.Value)) {
        return motion.rearm(event.Value);
      }
      if (event.Type === 'released' && PAD.includes(event.Value)) {
        return motion.stop(event.Value);
      }
      return undefined;
    });
    for (const [id, move] of [[W.zoomIn, 'in'], [W.zoomOut, 'out']]) {
      widgets.on(id, (event) => {
        if (event.Type === 'pressed') {
          return motion.start(move);
        }
        if (event.Type === 'changed') {
          return motion.rearm(move);
        }
        return event.Type === 'released' ? motion.stop(move) : undefined;
      });
    }
    widgets.on(W.speed, (event) => {
      if (event.Type === 'released') {
        storeSpeed();
        return;
      }
      if (event.Type !== 'changed' || !/^\d+$/.test(String(event.Value))) {
        return;
      }
      known.set(W.speed, String(Number(event.Value)));
      speed = fromSlider(event.Value, 1, 15);
      storeSpeedSoon();
    });
    widgets.on(W.tracking, async (event) => {
      if (event.Type !== 'changed' || !supported.speakerTrack) {
        return;
      }
      tracking.manualChange();
      known.set(W.tracking, onOff(isOn(event.Value)));
      if (!await commands.setSpeakerTrack(isOn(event.Value))) {
        known.delete(W.tracking);
        await refresh('speakerTrack');
        syncTracking();
      }
    });
  }

  async function start() {
    stopMoving();
    await refreshPresets({ rebuildOnChange: false });
    await rebuild();
  }

  return { registerHandlers, start, rebuild, onLive };
}
