//A wrong value in the configuration falls back to the default with a warning instead of breaking the macro
import { config } from './config.js';
import { isPlainObject } from '../shared/xapi.js';
import { parseTime } from '../shared/schedule.js';
import { checkTargets } from '../shared/delivery.js';
import {
  configWarn, flagRule, wholeRule, isWhole, checkGroup, warnUnknownKeys, checkLanguageAndTexts
} from '../shared/validate.js';
import {
  LEVELS, MAX_GRACE_SECONDS, MAX_COOLDOWN_MINUTES, MAX_STARTUP_SECONDS, MAX_INPUTS, PERIPHERAL_TYPES_MAX
} from './constants.js';

const KEYS = [
  'targets', 'allowHttp', 'diagnostics', 'peripherals', 'inputs', 'registration', 'reboot', 'storage', 'heartbeat', 'roomFigures',
  'cooldownMinutes', 'startupGraceSeconds', 'language', 'texts'
];

const flag = flagRule;
const grace = wholeRule(0, MAX_GRACE_SECONDS);
const textList = (max) => [
  (value) => Array.isArray(value) && value.length <= max && value.every((entry) => typeof entry === 'string' && entry.trim() !== ''),
  `a list of at most ${max} texts`
];

//reboot.quietWindow: { from: '', to: '' } (off) or two different times
function quietWindowOk(value) {
  if (!isPlainObject(value)) {
    return false;
  }
  return (value.from === '' && value.to === '') || (parseTime(value.from) !== null && parseTime(value.to) !== null && value.from !== value.to);
}

const GROUPS = {
  diagnostics: {
    enabled: { fallback: true, rule: flag },
    minLevel: { fallback: 'Warning', rule: [(value) => LEVELS.includes(value), LEVELS.map((level) => `'${level}'`).join(', ')] },
    notifyResolved: { fallback: true, rule: flag }
  },
  peripherals: {
    enabled: { fallback: true, rule: flag },
    types: { fallback: ['TouchPanel', 'Navigator'], rule: textList(PERIPHERAL_TYPES_MAX) },
    graceSeconds: { fallback: 60, rule: grace },
    ignoreIds: { fallback: [], rule: textList(50) }
  },
  inputs: {
    enabled: { fallback: true, rule: flag },
    graceSeconds: { fallback: 120, rule: grace },
    list: { fallback: [], rule: [Array.isArray, 'a list'] }
  },
  registration: {
    enabled: { fallback: true, rule: flag },
    sip: { fallback: true, rule: flag },
    webex: { fallback: true, rule: flag },
    graceSeconds: { fallback: 300, rule: grace }
  },
  reboot: {
    enabled: { fallback: true, rule: flag },
    notifyMacroRestart: { fallback: false, rule: flag },
    quietWindow: {
      fallback: { from: '', to: '' },
      rule: [quietWindowOk, "an object { from, to } with two different times like '02:00', or both ''"]
    }
  },
  storage: {
    enabled: { fallback: true, rule: flag },
    limitKb: { fallback: 2048, rule: wholeRule(1, 1048576) },
    warnPercent: { fallback: 80, rule: wholeRule(1, 100) }
  },
  heartbeat: {
    at: { fallback: '', rule: [(value) => value === '' || parseTime(value) !== null, "'' (off) or a time like '08:00'"] },
    versions: { fallback: true, rule: flag }
  },
  roomFigures: {
    enabled: { fallback: true, rule: flag }
  }
};

export function checkConfig(log) {
  const warn = configWarn(log);

  //inputs.list: { connector, name, expect, graceSeconds } -> all four set; an entry that is not valid is left out
  function checkInputs() {
    const list = [];
    config.inputs.list.forEach((item, index) => {
      const where = `inputs.list[${index}]`;
      if (!isPlainObject(item) || !isWhole(item.connector, 1, 99)) {
        warn(`${where} needs a connector (a whole number from 1 to 99), it is ignored`);
      } else if (item.name !== undefined && (typeof item.name !== 'string' || item.name.trim() === '')) {
        warn(`${where}.name must be a text, it is ignored`);
      } else if (item.expect !== undefined && !['Connected', 'Disconnected'].includes(item.expect)) {
        warn(`${where}.expect must be 'Connected' or 'Disconnected', it is ignored`);
      } else if (item.graceSeconds !== undefined && !grace[0](item.graceSeconds)) {
        warn(`${where}.graceSeconds must be ${grace[1]}, it is ignored`);
      } else if (list.some((entry) => entry.connector === item.connector)) {
        warn(`${where} repeats connector ${item.connector}, it is ignored`);
      } else {
        list.push({
          connector: item.connector,
          name: item.name === undefined ? `Input ${item.connector}` : item.name.trim(),
          expect: item.expect === undefined ? 'Connected' : item.expect,
          graceSeconds: item.graceSeconds === undefined ? config.inputs.graceSeconds : item.graceSeconds
        });
      }
    });
    if (list.length > MAX_INPUTS) {
      warn(`inputs.list may have at most ${MAX_INPUTS} entries, the first ${MAX_INPUTS} are used`);
    }
    config.inputs.list = list.slice(0, MAX_INPUTS);
  }

  warnUnknownKeys(config, KEYS, warn, 'Health_Monitor');
  checkTargets(config, log);
  for (const name of Object.keys(GROUPS)) {
    checkGroup(config, name, GROUPS[name], { warn, macro: 'Health_Monitor' });
  }
  checkInputs();
  for (const [key, fallback, max] of [['cooldownMinutes', 60, MAX_COOLDOWN_MINUTES], ['startupGraceSeconds', 180, MAX_STARTUP_SECONDS]]) {
    if (!isWhole(config[key], 0, max)) {
      warn(`${key} must be a whole number from 0 to ${max}, ${fallback} is used`);
      config[key] = fallback;
    }
  }
  checkLanguageAndTexts(config, warn);
}
