//Looks: the ones of the administrator (config.looks, checked against the settings of the device when they are applied) and the
//entries of a saved user look. A key is a setting key of the panel: 'DefaultVolume', 'MicLevel.2', 'NoiseRemoval', ...
import { valueProblem, prepareLooks as prepare } from '../shared/looks.js';

//The looks of the administrator: [{ name: { en, de }, values, i }]; a look without a name or values is skipped with a warning
export const prepareLooks = (list, log) => prepare(list, log, (look, warn, i) => ({ values: look.values, i }));

//The entries [{ key, value }] of values that the settings can use; problem(text) is told about every other key
export function entriesOf(settings, values, problem = () => {}) {
  const entries = [];
  for (const key of Object.keys(values)) {
    const setting = settings.find((entry) => entry.key === key);
    const why = setting ? valueProblem(setting, values[key]) : 'is not a setting of this device';
    if (why) {
      problem(`${key} ${why}`);
    } else {
      entries.push({ key, value: values[key] });
    }
  }
  return entries;
}
