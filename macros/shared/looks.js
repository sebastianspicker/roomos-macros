//The pure helpers of the looks of Image_Tuning and Audio_Tuning
import { isPlainObject } from './xapi.js';

//Why the value cannot be used for the setting (a text), undefined when it can.
//A level is a number of the range or a value of the list, or 'Auto' when the setting has a Mode; a toggle is 'On' or 'Off'
export function valueProblem(setting, value) {
  const { space } = setting;
  if (setting.kind === 'toggle') {
    return (value === 'On' || value === 'Off') && space.values.includes(value) ? undefined : "must be 'On' or 'Off'";
  }
  if (value === 'Auto' && setting.modePath) {
    return undefined;
  }
  if (space.type === 'Integer') {
    return Number.isInteger(value) && value >= space.min && value <= space.max ? undefined
      : `must be a whole number from ${space.min} to ${space.max}${setting.modePath ? " or 'Auto'" : ''}`;
  }
  return typeof value === 'string' && space.values.includes(value) ? undefined
    : `must be one of ${space.values.map((entry) => `'${entry}'`).join(', ')}${setting.modePath ? " or 'Auto'" : ''}`;
}

const textOf = (value) => (typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined);

//A name as a text or { en, de } -> { en, de }, undefined when there is none
export function nameOf(name) {
  if (textOf(name)) {
    return { en: textOf(name), de: textOf(name) };
  }
  if (isPlainObject(name) && (textOf(name.en) || textOf(name.de))) {
    return { en: textOf(name.en) || textOf(name.de), de: textOf(name.de) || textOf(name.en) };
  }
  return undefined;
}

//The looks of the administrator: [{ name: { en, de }, ...extend(look, warn, i) }]; a look without a name or values is skipped with a warning
export function prepareLooks(list, log, extend) {
  const looks = [];
  list.forEach((look, i) => {
    const warn = (message) => log.warn({ 'Message': `looks[${i}]: ${message}`, 'Associated_Function': 'prepareLooks()' });
    const name = isPlainObject(look) ? nameOf(look.name) : undefined;
    if (!name || !isPlainObject(look.values)) {
      warn('a look needs a name (a text or { en, de }) and values (an object), it is skipped');
      return;
    }
    looks.push({ name, ...extend(look, warn, i) });
  });
  return looks;
}
