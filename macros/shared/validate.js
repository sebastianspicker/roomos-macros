import { isPlainObject, hasOwn } from './xapi.js';

//Shared checks of the configuration block, one export each (a bundle holds only the ones it uses); keep the comments short, they are bundled
const ICON_REGEX = /^[A-Za-z0-9_-]+$/;

export const configWarn = (log, context = 'checkConfig()') => (message) => log.warn({ 'Message': message, 'Associated_Function': context });

export const isWhole = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;

//A rule is [test, text] for "must be <text>"
export const flagRule = [(value) => typeof value === 'boolean', 'true or false'];
export const wholeRule = (min, max) => [(value) => isWhole(value, min, max), `a whole number from ${min} to ${max}`];

//Checks the values of config[name] against its table { key: { fallback, rule } }; unknown keys are warned about and left alone
export function checkGroup(config, name, table, { warn, macro }) {
  if (!isPlainObject(config[name])) {
    warn(`${name} must be an object, the defaults are used`);
    config[name] = {};
  }
  const group = config[name];
  for (const key of Object.keys(group)) {
    if (!hasOwn(table, key)) {
      warn(`${name}.${key} is not an option of ${macro}, it is ignored`);
    }
  }
  for (const key of Object.keys(table)) {
    const { fallback, rule } = table[key];
    if (!rule[0](group[key])) {
      if (group[key] !== undefined) {
        warn(`${name}.${key} must be ${rule[1]}, ${JSON.stringify(fallback)} is used`);
      }
      group[key] = Array.isArray(fallback) ? [...fallback] : isPlainObject(fallback) ? { ...fallback } : fallback;
    }
  }
}

export function warnUnknownKeys(config, keys, warn, macro) {
  for (const key of Object.keys(config)) {
    if (!keys.includes(key)) {
      warn(`${key} is not an option of ${macro}, it is ignored`);
    }
  }
}

//rows: [[key, fallback], ...]
export function checkFlags(config, rows, warn) {
  for (const [key, fallback] of rows) {
    if (typeof config[key] !== 'boolean') {
      warn(`${key} must be true or false, ${fallback} is used`);
      config[key] = fallback;
    }
  }
}

//rows: [[key, fallback, min, max], ...]
export function checkNumbers(config, rows, warn) {
  for (const [key, fallback, min, max] of rows) {
    if (!isWhole(config[key], min, max)) {
      warn(`${key} must be a whole number from ${min} to ${max}, ${fallback} is used`);
      config[key] = fallback;
    }
  }
}

export function checkOneOf(config, key, allowed, fallback, warn) {
  if (!allowed.includes(config[key])) {
    warn(`${key} "${config[key]}" is not valid, '${fallback}' is used`);
    config[key] = fallback;
  }
}

export function checkIcon(config, fallback, warn) {
  if (typeof config.icon !== 'string' || !ICON_REGEX.test(config.icon)) {
    warn(`icon "${config.icon}" is not valid, '${fallback}' is used`);
    config.icon = fallback;
  }
}

export function checkLanguageAndTexts(config, warn) {
  if (!['auto', 'en', 'de'].includes(config.language)) {
    warn(`language "${config.language}" is not valid, 'auto' is used`);
    config.language = 'auto';
  }
  if (!isPlainObject(config.texts)) {
    warn('texts must be an object, the default texts are used');
    config.texts = { en: {}, de: {} };
  }
}
