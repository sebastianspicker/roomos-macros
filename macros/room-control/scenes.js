//Scenes: validation of the configuration, matching against the live state and applying
import { isPlainObject } from '../shared/xapi.js';
import { SCENE_ID_REGEX, SELFVIEW_MODES, STANDBY_MODES, ALERT_SECONDS, WAKE_WAIT_MS, MAX_CONNECTOR, MAX_REMINDER_MINUTES } from './constants.js';
import * as commands from './commands.js';

const isBool = (value) => value === true || value === false;

//A text of digits only is a PresetId, any other text is the Name of a camera preset
const isPresetId = (text) => /^\d+$/.test(text.trim());

//The checks of the optional keys of a scene: a key that fails is dropped with a warning
const FIELD_CHECKS = {
  volume: (value) => typeof value === 'number' && isFinite(value),
  selfview: (value) => SELFVIEW_MODES.includes(value),
  standby: (value) => STANDBY_MODES.includes(value),
  speakerTrack: isBool,
  doNotDisturb: isBool,
  cameraPreset: (value) => (typeof value === 'number' && Number.isInteger(value) && value >= 1)
    || (typeof value === 'string' && value.trim() !== '' && (!isPresetId(value) || Number(value.trim()) >= 1)),
  presentation: (value) => isPlainObject(value) && Number.isInteger(value.connector) && value.connector >= 1 && value.connector <= MAX_CONNECTOR
    && (value.sendToRemote === undefined || isBool(value.sendToRemote)),
  shareReminderMinutes: (value) => Number.isInteger(value) && value >= 0 && value <= MAX_REMINDER_MINUTES,
  endButton: isBool
};

//Keys that do not change the device when the scene is applied: a scene with only these has no setting
const EXTRA_KEYS = ['shareReminderMinutes', 'endButton'];

//The scenes of the configuration that are usable: [{ id, name, volume?, selfview?, standby?, speakerTrack?, doNotDisturb?, cameraPreset?, presentation?, shareReminderMinutes?, endButton? }].
//A scene with a wrong or duplicate id, or without any valid setting, is logged and skipped
export function normalizeScenes(list, log) {
  if (list === undefined || list === null || (Array.isArray(list) && list.length === 0)) {
    return [];
  }
  if (!Array.isArray(list)) {
    log.warn({ 'Message': 'scenes must be a list, there are no scenes', 'Associated_Function': 'normalizeScenes()' });
    return [];
  }
  const scenes = [];
  list.forEach((entry, index) => {
    const where = `scenes[${index}]`;
    if (!isPlainObject(entry) || typeof entry.id !== 'string' || !SCENE_ID_REGEX.test(entry.id)) {
      log.warn({ 'Message': `${where} is skipped: id must be 1-32 characters of A-Z, a-z, 0-9, _ and -`, 'Associated_Function': 'normalizeScenes()' });
      return;
    }
    if (scenes.some((scene) => scene.id === entry.id)) {
      log.warn({ 'Message': `${where} is skipped: the id "${entry.id}" is used already`, 'Associated_Function': 'normalizeScenes()' });
      return;
    }
    const scene = { id: entry.id, name: entry.name };
    for (const key of Object.keys(FIELD_CHECKS)) {
      if (entry[key] === undefined) {
        continue;
      }
      if (FIELD_CHECKS[key](entry[key])) {
        scene[key] = entry[key];
      } else {
        log.warn({ 'Message': `${where} ("${entry.id}"): ${key} is not valid and is ignored`, 'Associated_Function': 'normalizeScenes()' });
      }
    }
    if (Object.keys(FIELD_CHECKS).every((key) => EXTRA_KEYS.includes(key) || scene[key] === undefined)) {
      log.warn({ 'Message': `${where} is skipped: "${entry.id}" has no valid setting`, 'Associated_Function': 'normalizeScenes()' });
      return;
    }
    scenes.push(scene);
  });
  return scenes;
}

//name[lang], else name.en, else a text name, else the id
export function sceneName(scene, lang) {
  const name = scene.name;
  if (typeof name === 'string' && name !== '') {
    return name;
  }
  if (isPlainObject(name)) {
    for (const key of [lang, 'en']) {
      if (typeof name[key] === 'string' && name[key] !== '') {
        return name[key];
      }
    }
  }
  return scene.id;
}

export const clampVolume = (value, range) => Math.min(range.max, Math.max(range.min, Math.round(value)));

//Whether all settings of the scene that can be compared equal the live state. cameraPreset is not compared (it cannot be read back),
//and neither is a setting whose live value the device did not report (undefined). A scene with nothing to compare never matches
function matches(scene, snap, range) {
  const pairs = [
    [scene.volume === undefined ? undefined : clampVolume(scene.volume, range), snap.volume],
    [scene.selfview, snap.selfview],
    [scene.standby, snap.standby],
    [scene.speakerTrack, snap.speakerTrack],
    [scene.doNotDisturb, snap.dnd]
  ].filter(([wanted, actual]) => wanted !== undefined && actual !== undefined);
  return pairs.length > 0 && pairs.every(([wanted, actual]) => wanted === actual);
}

//The id of the scene that matches the live state, or undefined. The scene applied last wins when several match
export function activeSceneId(scenes, snap, range, lastId) {
  const last = scenes.find((scene) => scene.id === lastId);
  if (last && matches(last, snap, range)) {
    return last.id;
  }
  const found = scenes.find((scene) => matches(scene, snap, range));
  return found ? found.id : undefined;
}

//setSpeakerTrack(on): resolves true when it worked (it also tells Camera_Control)
export function createSceneRunner({ scenes, range, supported, snapshot, i18n, pinGate, log, onApplied, setSpeakerTrack }) {
  const t = i18n.t;
  //Scenes do not queue: a scene is ignored while another one is applied or waits for its PIN
  let busy = false;

  //Resolves the PresetId of the camera preset of a scene, or undefined (and says why in failures)
  async function resolvePreset(preset, failures) {
    if (typeof preset === 'number') {
      return preset;
    }
    if (isPresetId(preset)) {
      return Number(preset.trim());
    }
    const presets = await commands.listPresets();
    const wanted = preset.trim().toLowerCase();
    const found = (presets || []).find((entry) => String(entry.Name).trim().toLowerCase() === wanted);
    if (!found) {
      log.warn({ 'Message': presets ? `The camera preset "${preset}" does not exist, the step is skipped` : 'The camera presets cannot be read, the step is skipped', 'Associated_Function': 'resolvePreset()' });
      failures.push(t('presetNotFound', { name: preset }));
      return undefined;
    }
    return Number(found.PresetId);
  }

  //Runs the steps in a fixed order; resolves the names of the steps that failed
  async function applySteps(scene) {
    const failures = [];
    const step = async (label, action) => {
      if (!await action()) {
        failures.push(t(label));
      }
    };
    //Wake first, so the other commands reach a device that is awake
    if (scene.standby === 'awake' && snapshot().standby !== 'awake') {
      await step('stepWake', () => commands.setStandby('awake'));
      //The device needs a moment to wake up; the next commands are only sent when it is awake (or after a time out)
      if (failures.length === 0 && !await commands.waitUntilAwake(WAKE_WAIT_MS)) {
        log.info(`Scene "${scene.id}": the device did not report that it is awake within ${WAKE_WAIT_MS / 1000} seconds, the next steps run anyway`);
      }
    }
    //Switched off before the preset (tracking could move the camera away from it), switched on after it
    const track = async () => {
      if (supported.speakerTrack) {
        await step('stepSpeakerTrack', () => setSpeakerTrack(scene.speakerTrack));
      } else {
        log.info(`Scene "${scene.id}": this device has no SpeakerTrack or it is not available, the step is skipped`);
      }
    };
    if (scene.speakerTrack === false) {
      await track();
    }
    if (scene.cameraPreset !== undefined) {
      const presetId = await resolvePreset(scene.cameraPreset, failures);
      if (presetId !== undefined) {
        await step('stepCamera', () => commands.activatePreset(presetId));
      }
    }
    if (scene.volume !== undefined) {
      await step('stepVolume', () => commands.setVolume(clampVolume(scene.volume, range)));
    }
    if (scene.selfview !== undefined) {
      await step('stepSelfview', () => commands.setSelfview(scene.selfview));
    }
    if (scene.speakerTrack === true) {
      await track();
    }
    if (scene.doNotDisturb !== undefined) {
      await step('stepDnd', () => commands.setDoNotDisturb(scene.doNotDisturb));
    }
    if (scene.presentation !== undefined) {
      await step('stepPresentation', () => commands.startPresentation(scene.presentation.connector, scene.presentation.sendToRemote !== false));
    }
    //Standby ends the session, so it comes last
    if (scene.standby === 'halfwake' || scene.standby === 'standby') {
      await step('stepStandby', () => commands.setStandby(scene.standby));
    }
    return failures;
  }

  async function run(scene) {
    if (pinGate && !await pinGate.request()) {
      log.info(`Scene "${scene.id}" was not applied: the PIN was not entered`);
      return { applied: false, failures: [] };
    }
    const failures = await applySteps(scene);
    if (failures.length > 0) {
      log.warn({ 'Message': `Scene "${scene.id}" was applied with failed steps: ${failures.join(', ')}`, 'Associated_Function': 'run()' });
      await commands.showAlert(t('failTitle'), t('failText', { steps: failures.join(', ') }), ALERT_SECONDS);
    }
    if (onApplied) {
      try {
        onApplied(scene);
      } catch (e) {
        log.error({ 'Error': e, 'Message': `The follow-up of scene "${scene.id}" failed`, 'Associated_Function': 'run()' });
      }
    }
    return { applied: true, failures };
  }

  //Resolves { applied, failures }; applied is false for an unknown scene, a refused PIN or while another scene runs (busy: true)
  function apply(id) {
    const scene = scenes.find((entry) => entry.id === id);
    if (!scene) {
      log.warn({ 'Message': `Unknown scene "${id}"`, 'Associated_Function': 'apply()' });
      return Promise.resolve({ applied: false, failures: [] });
    }
    if (busy) {
      log.info(`Scene "${id}" was ignored: another scene is being applied or waits for its PIN`);
      return Promise.resolve({ applied: false, failures: [], busy: true });
    }
    busy = true;
    return run(scene).catch((e) => {
      log.error({ 'Error': e, 'Message': `Scene "${id}" failed`, 'Associated_Function': 'apply()' });
      return { applied: false, failures: [] };
    }).then((result) => {
      busy = false;
      return result;
    });
  }

  return { apply, isBusy: () => busy };
}
