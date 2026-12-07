//Looks: the ones of the administrator (config.looks, checked against the settings of every camera at the start) and the ones
//the users save on the panel (Image_Tuning_Storage, key looks.u<slot>; the slots are createUserLooks of macros/shared/tuningState.js)
import { valueProblem, prepareLooks as prepare } from '../shared/looks.js';
import { SETTINGS } from './constants.js';

//The entries of values that camera can use: [{ key, value }]; problem(text) is told about every other key
function entriesFor(camera, values, problem) {
  const entries = [];
  for (const key of Object.keys(values)) {
    if (!SETTINGS.includes(key)) {
      continue;
    }
    const setting = camera.settings.find((entry) => entry.key === key);
    const why = setting ? valueProblem(setting, values[key]) : `camera ${camera.id} does not have this setting`;
    if (why) {
      problem(`${key} ${why}`);
    } else {
      entries.push({ key, value: values[key] });
    }
  }
  return entries;
}

//The looks of the administrator: [{ name: { en, de }, entries: { [cameraId]: [{ key, value }] } }]. A look without a name or values
//is skipped, a key that is unknown or whose value does not fit a camera is skipped for that camera; both with a warning, nothing is clamped
export const prepareLooks = (list, cameras, log) => prepare(list, log, (look, warn) => {
  for (const key of Object.keys(look.values)) {
    if (!SETTINGS.includes(key)) {
      warn(`${key} is not a setting of Image_Tuning, it is ignored`);
    }
  }
  const entries = {};
  for (const camera of cameras) {
    entries[camera.id] = entriesFor(camera, look.values, (message) => warn(`${message}, it is skipped`));
  }
  return { entries };
});

//The entries of a saved user look that the camera has (the others are left out without a warning: the look may come from another camera)
export const userEntries = (camera, values) => entriesFor(camera, values, () => {});
