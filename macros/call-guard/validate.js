//A wrong value in the configuration falls back to the default with a warning instead of breaking the macro;
//an entry of a list that is not valid is dropped with a warning
import { config } from './config.js';
import { isPlainObject } from '../shared/xapi.js';
import { PIN_REGEX } from '../shared/pin.js';
import { configWarn } from '../shared/validate.js';
import { LOCATIONS, MAX_ENTRIES, UNKNOWN_ACTIONS, DEFAULT_ALWAYS_ALLOW } from './constants.js';
import { parseEntry } from './rules.js';

//Returns { allow, alwaysAllow, bypassPin }: the parsed lists and the PIN of the bypass ('' when there is no usable one)
export function checkConfig(log) {
  const warn = configWarn(log);

  function checkList(name, fallback, numbersOnly) {
    if (!Array.isArray(config[name])) {
      warn(`${name} must be a list of texts, ${JSON.stringify(fallback)} is used`);
      config[name] = fallback.slice();
    }
    const list = [];
    config[name].forEach((value, index) => {
      //An emergency number without quotes, such as 112, must not be lost
      const entry = name === 'alwaysAllow' && Number.isSafeInteger(value) && value >= 0 ? String(value) : value;
      const parsed = parseEntry(entry);
      if (parsed.problem) {
        warn(`${name}[${index}] is ignored: ${parsed.problem}`);
      } else if (numbersOnly && parsed.kind !== 'number') {
        warn(`${name}[${index}] is ignored: only exact numbers are allowed here`);
      } else if (list.length >= MAX_ENTRIES) {
        warn(`${name}[${index}] is ignored: at most ${MAX_ENTRIES} entries are used`);
      } else {
        list.push(parsed);
      }
    });
    return list;
  }

  const allow = checkList('allow', [], false);
  let alwaysAllow = checkList('alwaysAllow', DEFAULT_ALWAYS_ALLOW, true);
  if (alwaysAllow.length === 0 && config.alwaysAllow.length > 0) {
    //Emergency calls must not depend on a typo; only an empty list means none
    log.error({ 'Message': `Every entry of alwaysAllow is invalid, ${DEFAULT_ALWAYS_ALLOW.join(' and ')} are used`, 'Associated_Function': 'checkConfig()' });
  }
  if (config.alwaysAllow.length > 0) {
    //Another number is added to them: it must not switch them off
    const defaults = DEFAULT_ALWAYS_ALLOW.map((entry) => parseEntry(entry));
    alwaysAllow = [...defaults, ...alwaysAllow.filter((entry) => !defaults.some((known) => known.value === entry.value))];
  }
  if (typeof config.blockIncoming !== 'boolean') {
    warn('blockIncoming must be true or false, false is used');
    config.blockIncoming = false;
  }
  if (!Number.isInteger(config.numberWaitMs) || config.numberWaitMs < 500 || config.numberWaitMs > 30000) {
    warn('numberWaitMs must be a whole number from 500 to 30000, 5000 is used');
    config.numberWaitMs = 5000;
  }
  if (!UNKNOWN_ACTIONS.includes(config.unknownAction)) {
    warn("unknownAction must be 'disconnect' or 'allow', 'allow' is used");
    config.unknownAction = 'allow';
  }
  if (!isPlainObject(config.bypass)) {
    warn('bypass must be an object, the defaults are used');
    config.bypass = {};
  }
  const bypass = config.bypass;
  if (!Number.isInteger(bypass.minutes) || bypass.minutes < 1 || bypass.minutes > 60) {
    if (bypass.minutes !== undefined) {
      warn('bypass.minutes must be a whole number from 1 to 60, 10 is used');
    }
    bypass.minutes = 10;
  }
  if (!LOCATIONS.includes(bypass.location)) {
    if (bypass.location !== undefined) {
      warn(`bypass.location "${bypass.location}" is not valid, 'HomeScreenAndCallControls' is used`);
    }
    bypass.location = 'HomeScreenAndCallControls';
  }
  //The value of the PIN is never logged
  let bypassPin = '';
  if (typeof bypass.pin === 'string' && PIN_REGEX.test(bypass.pin)) {
    bypassPin = bypass.pin;
  } else if (bypass.pin !== '' && bypass.pin !== undefined) {
    log.error({ 'Message': 'bypass.pin is not valid (4 to 8 digits as text), so there is no bypass button', 'Associated_Function': 'checkConfig()' });
  }
  return { allow, alwaysAllow, bypassPin };
}
