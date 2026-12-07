//A wrong value in the configuration falls back to the default with a warning instead of breaking the macro
import { config } from './config.js';
import { isPlainObject } from '../shared/xapi.js';
import { checkTargets } from '../shared/delivery.js';
import { configWarn, warnUnknownKeys, checkFlags, checkNumbers, checkLanguageAndTexts } from '../shared/validate.js';
import {
  DEFAULT_CATEGORIES, MAX_CATEGORIES, MAX_CATEGORY_LENGTH, MAX_COOLDOWN_SECONDS, MAX_PER_HOUR, MIN_FLOW_SECONDS, MAX_FLOW_SECONDS
} from './constants.js';

const KEYS = [
  'targets', 'allowHttp', 'categories', 'askDescription', 'askContact', 'cooldownSeconds', 'maxPerHour', 'flowTimeoutSeconds', 'language', 'texts'
];

const validLabel = (value) => typeof value === 'string' && value.trim() !== '' && value.length <= MAX_CATEGORY_LENGTH;

//A category from the configuration -> { en, de }, or undefined when it is not valid
function toCategory(entry) {
  if (validLabel(entry)) {
    return { en: entry.trim(), de: entry.trim() };
  }
  if (isPlainObject(entry) && validLabel(entry.en) && (entry.de === undefined || validLabel(entry.de))) {
    return { en: entry.en.trim(), de: (entry.de === undefined ? entry.en : entry.de).trim() };
  }
  return undefined;
}

export function checkConfig(log) {
  const warn = configWarn(log);

  warnUnknownKeys(config, KEYS, warn, 'Help_Button');
  checkTargets(config, log);

  const categories = Array.isArray(config.categories) ? config.categories.map(toCategory) : [];
  if (categories.length === 0 || categories.includes(undefined)) {
    warn(`categories must be a list of 1 to ${MAX_CATEGORIES} texts (1 to ${MAX_CATEGORY_LENGTH} characters) or { en, de }, ${categories.length === 0 ? 'the defaults are' : 'the invalid ones are left out and the rest is'} used`);
  }
  config.categories = categories.filter(Boolean);
  if (config.categories.length === 0) {
    config.categories = DEFAULT_CATEGORIES.map((category) => ({ ...category }));
  }
  if (config.categories.length > MAX_CATEGORIES) {
    warn(`categories may have at most ${MAX_CATEGORIES} entries, the first ${MAX_CATEGORIES} are used`);
    config.categories = config.categories.slice(0, MAX_CATEGORIES);
  }

  checkFlags(config, [['askDescription', true], ['askContact', false]], warn);
  checkNumbers(config, [
    ['cooldownSeconds', 120, 0, MAX_COOLDOWN_SECONDS],
    ['maxPerHour', 6, 1, MAX_PER_HOUR],
    ['flowTimeoutSeconds', 300, MIN_FLOW_SECONDS, MAX_FLOW_SECONDS]
  ], warn);
  checkLanguageAndTexts(config, warn);
}

