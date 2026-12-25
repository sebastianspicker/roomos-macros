//The camera part of the tuning engine (shared/tuningState.js): the Mode next to a Level, black and white, Auto and Backlight
import { createTuningState } from '../shared/tuningState.js';
import { middleOf } from '../shared/valueSpace.js';
import { SATURATION, BACKLIGHT, BASELINE_KEY, BW_KEY, COMMAND_TIMEOUT_MS } from './constants.js';

//cameras: [{ id, settings }] of settings.js (addCamera adds to this list), the rest as in createTuningState (without storage black and white is kept for this run only)
export function createTuning({ cameras, storage, log, onChange, onWriteFailed }) {
  //camera id -> the saturation before black and white was switched on
  const bw = new Map();

  //A level that the camera must use: a Mode that is not Manual is switched to Manual first
  function levelOps(setting, value, valueOf) {
    const ops = [];
    if (setting.modePath && valueOf(setting.modePath) !== 'Manual') {
      ops.push({ path: setting.modePath, value: 'Manual', ahead: setting.path });
    }
    ops.push({ path: setting.path, value });
    return ops;
  }

  const hooks = {
    pathsOf: (setting) => (setting.modePath ? [{ path: setting.modePath, space: setting.modeSpace }, setting] : [setting]),
    levelOps,
    //A look: a toggle as it is, 'Auto' switches the Mode on, any other level is a Manual level
    entryOps(setting, value, valueOf) {
      if (setting.kind === 'toggle') {
        return [{ path: setting.path, value }];
      }
      if (value === 'Auto' && setting.modePath) {
        return [{ path: setting.modePath, value: 'Auto' }];
      }
      return levelOps(setting, value, valueOf);
    },
    //'Auto' when the Mode is Auto
    captureValue: (setting, valueOf) => (setting.modePath && valueOf(setting.modePath) === 'Auto' ? 'Auto' : valueOf(setting.path)),
    //A Manual baseline as Mode Manual, then the Level; an Auto baseline as the Level, then Mode Auto
    resetOps(setting, baselineOf) {
      const level = baselineOf(setting.path);
      const mode = setting.modePath ? baselineOf(setting.modePath) : undefined;
      const levelOp = level === undefined ? [] : [{ path: setting.path, value: level }];
      if (mode === 'Manual') {
        return [{ path: setting.modePath, value: mode, ahead: setting.path }, ...levelOp];
      }
      return mode === undefined ? levelOp : [...levelOp, { path: setting.modePath, value: mode }];
    },
    //While black and white is on (remembered), that saturation is the baseline, not the minimum
    remembered(id, path) {
      const saturation = bwSetting(id);
      return saturation && path === saturation.path && bw.has(id) ? bw.get(id) : undefined;
    },
    //The baseline may need the memory of black and white
    beforeBaseline: () => loadBw(),
    //The saturation changed by hand ends black and white
    onHandChange(id, setting) {
      if (setting.key === SATURATION) {
        forgetBw(id);
      }
    },
    onReset(id, count) {
      if (count > 0) {
        forgetBw(id);
      }
    }
  };

  const state = createTuningState({
    groups: cameras, storage, log, timeoutMs: COMMAND_TIMEOUT_MS, baselineKey: BASELINE_KEY, onChange, onWriteFailed, hooks,
    messages: { standby: (id, count) => `Standby: camera ${id} went back to its baseline (${count} values)`, readFailed: 'Reading the camera failed' }
  });
  const { settingOf, value } = state;

  //*****[Black and white]****************/
  //The saturation setting of a camera when it is an Integer (black and white is its minimum)
  function bwSetting(id) {
    const setting = settingOf(id, SATURATION);
    return setting && setting.space.type === 'Integer' ? setting : undefined;
  }

  const isBw = (id) => {
    const setting = bwSetting(id);
    return Boolean(setting) && value(setting.path) === setting.space.min;
  };

  function storeBw(id, saturation) {
    if (storage) {
      storage.write(`${BW_KEY}.${id}`, saturation).catch((e) => log.warn({ 'Error': e, 'Message': 'The saturation before black and white could not be stored', 'Associated_Function': 'storeBw()' }));
    }
  }

  function forgetBw(id) {
    if (bw.has(id)) {
      bw.delete(id);
      storeBw(id, null);
    }
  }

  function setBw(id, on) {
    const setting = bwSetting(id);
    if (!setting) {
      return;
    }
    const { min } = setting.space;
    const current = value(setting.path);
    if (on) {
      if (current === min) {
        return;
      }
      if (typeof current === 'number') {
        bw.set(id, current);
        storeBw(id, current);
      }
      state.apply(id, levelOps(setting, min, value));
      return;
    }
    if (current !== min) {
      return;
    }
    //The saturation before black and white, else the baseline, else the middle (a minimum would stay black and white)
    const stored = state.baselineOf(id, setting.path);
    let target = bw.has(id) ? bw.get(id) : stored;
    if (typeof target !== 'number' || target === min) {
      target = middleOf(setting.space);
    }
    forgetBw(id);
    state.apply(id, levelOps(setting, target, value));
  }

  async function loadBw(list = cameras) {
    for (const camera of list) {
      const setting = bwSetting(camera.id);
      if (!setting || !storage) {
        continue;
      }
      try {
        const saturation = await storage.read(`${BW_KEY}.${camera.id}`);
        if (Number.isInteger(saturation) && saturation > setting.space.min && saturation <= setting.space.max) {
          bw.set(camera.id, saturation);
        }
      } catch (e) {
        if (!e || e.code !== 'NOT_FOUND') {
          log.warn({ 'Error': e, 'Message': 'The saturation before black and white cannot be read', 'Associated_Function': 'loadBw()' });
        }
      }
    }
  }

  //*****[Changes from the panel]*********/
  function setAuto(id, key, on) {
    const setting = settingOf(id, key);
    if (setting && setting.modePath) {
      state.apply(id, [{ path: setting.modePath, value: on ? 'Auto' : 'Manual' }]);
    }
  }

  //Back to the baseline of the camera. clearBw: the memory of black and white is dropped even when nothing differs.
  //Resolves the number of writes, undefined when the baseline cannot be read
  async function reset(id, { clearBw }) {
    const count = await state.reset(id);
    if (clearBw && count !== undefined) {
      forgetBw(id);
    }
    return count;
  }

  //A camera that was connected after the start
  const addCamera = (camera) => state.addGroup(camera, () => loadBw([camera]));

  return {
    ...state, addCamera, setAuto, setBacklight: (id, on) => state.set(id, BACKLIGHT, on ? 'On' : 'Off'), setBw, isBw,
    hasBw: (id) => Boolean(bwSetting(id)), reset
  };
}
