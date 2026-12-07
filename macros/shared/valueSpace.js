//Values of a value space of xapi.doc (Integer min/max or Literal values): keeping, reading and stepping them
import { configNode, withTimeout } from './xapi.js';
import { clamp } from './widgets.js';

//A value as the macro keeps it: a number for an Integer space, else a text; undefined when there is none
export function normalize(space, value) {
  if (value === undefined || value === null || String(value).trim() === '') {
    return undefined;
  }
  if (space && space.type === 'Integer') {
    const number = Number(value);
    return isFinite(number) ? number : undefined;
  }
  return String(value);
}

//Config <path>, or read() for a setting read elsewhere (a status)
export function readPath(path, timeoutMs, read) {
  return withTimeout(Promise.resolve().then(() => (read ? read() : configNode(path).get())), timeoutMs, read ? path : `Config ${path}`);
}

//The value one step up (direction 1) or down (-1), at most the limit; undefined when the current value is unknown.
//Integer: a step of 1 for a span up to 40, else a twentieth of the span; Literal: the next value of the list
export function stepValue(space, value, direction) {
  if (space.type === 'Integer') {
    if (typeof value !== 'number') {
      return undefined;
    }
    const span = space.max - space.min;
    const step = span <= 40 ? 1 : Math.ceil(span / 20);
    return clamp(value + direction * step, space.min, space.max);
  }
  const at = space.values.indexOf(value);
  return at < 0 ? undefined : space.values[clamp(at + direction, 0, space.values.length - 1)];
}

//The middle of an Integer space
export const middleOf = (space) => Math.round((space.min + space.max) / 2);
