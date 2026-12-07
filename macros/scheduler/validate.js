//A wrong value in the configuration falls back to the default with a warning instead of breaking the macro.
//A standby entry or a profile that is not valid is left out with a warning
import { config } from './config.js';
import { isPlainObject } from '../shared/xapi.js';
import { configWarn, checkGroup } from '../shared/validate.js';
import { parseTime, nextOccurrence } from '../shared/schedule.js';
import {
  DENYLIST, MAX_RETRY_MINUTES, MAX_UPTIME_HOURS, MAX_DELAY_MINUTES, MAX_NAME_LENGTH, MAX_ENTRIES
} from './constants.js';

const flag = [(value) => typeof value === 'boolean', 'true or false'];
const whole = (min, max) => (value) => Number.isInteger(value) && value >= min && value <= max;
const time = [(value) => parseTime(value) !== null, "a time like '02:00'"];
//schedule.js accepts 'daily', 'weekdays' and a list of 0-6; nextOccurrence answers null for anything else
const days = [(value) => nextOccurrence(new Date(), '00:00', value) !== null, "'daily', 'weekdays' or a list of day numbers (0 = Sunday to 6)"];

const REBOOT = {
  enabled: { fallback: false, rule: flag },
  from: { fallback: '02:00', rule: time },
  to: { fallback: '04:00', rule: time },
  days: { fallback: 'daily', rule: days },
  retryMinutes: { fallback: 15, rule: [whole(1, MAX_RETRY_MINUTES), `a whole number from 1 to ${MAX_RETRY_MINUTES}`] },
  minUptimeHours: { fallback: 20, rule: [whole(0, MAX_UPTIME_HOURS), `a whole number from 0 to ${MAX_UPTIME_HOURS}`] }
};

const IDLE = {
  noCall: { fallback: true, rule: flag },
  noPresentation: { fallback: true, rule: flag },
  noPeople: { fallback: true, rule: flag },
  noUsbMode: { fallback: true, rule: flag },
  noPrivacy: { fallback: true, rule: flag }
};

//Configuration paths are words (and index numbers) separated by one space
const PATH_REGEX = /^[A-Za-z][A-Za-z0-9]*(?: [A-Za-z0-9]+)*$/;

//True when the path starts with one of the words of the denylist (not case sensitive)
export function isDenied(path) {
  const words = String(path).trim().split(/\s+/).map((word) => word.toLowerCase());
  return DENYLIST.some((entry) => entry.split(' ').every((word, index) => words[index] === word.toLowerCase()));
}

export function checkConfig(log) {
  const warn = configWarn(log);

  //The part of an entry (standby or profile) that is the same: at and days. Returns false (with the warning) when one is not valid
  function checkWhen(where, entry) {
    if (!time[0](entry.at)) {
      warn(`${where}.at must be ${time[1]}, the entry is ignored`);
      return false;
    }
    if (entry.days !== undefined && !days[0](entry.days)) {
      warn(`${where}.days must be ${days[1]}, the entry is ignored`);
      return false;
    }
    return true;
  }

  function checkStandby() {
    const list = [];
    config.standby.forEach((entry, index) => {
      const where = `standby[${index}]`;
      if (!isPlainObject(entry)) {
        warn(`${where} must be an object like { at: '19:00', days: 'weekdays' }, it is ignored`);
      } else if (checkWhen(where, entry)) {
        //The last run of a standby entry is kept under its time, so a time may be used once
        if (list.some((other) => other.at === entry.at)) {
          warn(`${where}.at '${entry.at}' is used by an earlier standby entry, the entry is ignored (use days for several days)`);
          return;
        }
        for (const key of Object.keys(entry)) {
          if (key !== 'at' && key !== 'days') {
            warn(`${where}.${key} is not an option of a standby entry, it is ignored`);
          }
        }
        list.push({ at: entry.at, days: entry.days === undefined ? 'daily' : entry.days });
      }
    });
    config.standby = list;
  }

  //The values of a profile are text, numbers or true/false
  const settable = (value) => ['string', 'number', 'boolean'].includes(typeof value);

  function checkProfiles() {
    const list = [];
    config.profiles.forEach((entry, index) => {
      const where = `profiles[${index}]`;
      if (!isPlainObject(entry)) {
        warn(`${where} must be an object like { name: 'Evening', at: '18:00', set: { ... } }, it is ignored`);
        return;
      }
      if (typeof entry.name !== 'string' || entry.name.trim() === '' || entry.name.length > MAX_NAME_LENGTH) {
        warn(`${where}.name must be a text of 1 to ${MAX_NAME_LENGTH} characters, the entry is ignored`);
        return;
      }
      const name = entry.name.trim();
      //The last run of a profile is kept under its name, so a name may be used once
      if (list.some((other) => other.name === name)) {
        warn(`${where}.name "${name}" is used by an earlier profile, the entry is ignored`);
        return;
      }
      if (!checkWhen(`profile "${name}"`, entry)) {
        return;
      }
      if (!isPlainObject(entry.set) || Object.keys(entry.set).length === 0) {
        warn(`profile "${name}": set must be a non-empty object of 'Configuration path': value, the entry is ignored`);
        return;
      }
      const paths = Object.keys(entry.set);
      const denied = paths.filter((path) => isDenied(path));
      if (denied.length > 0) {
        log.error({
          'Message': `profile "${name}" is refused: it sets ${denied.join(', ')}, which a profile may not change (${DENYLIST.join(', ')})`,
          'Associated_Function': 'checkConfig()'
        });
        return;
      }
      const bad = paths.find((path) => !PATH_REGEX.test(path) || !settable(entry.set[path]));
      if (bad !== undefined) {
        warn(`profile "${name}": "${bad}" is not a configuration path with a text, number or true/false value, the entry is ignored`);
        return;
      }
      //The device takes text: true and false are written as 'True' and 'False'
      const set = {};
      for (const path of paths) {
        const value = entry.set[path];
        set[path] = typeof value === 'boolean' ? (value ? 'True' : 'False') : value;
      }
      if (entry.onlyWhenIdle !== undefined && typeof entry.onlyWhenIdle !== 'boolean') {
        warn(`profile "${name}": onlyWhenIdle must be true or false, true is used`);
      }
      if (entry.maxDelayMinutes !== undefined && !whole(0, MAX_DELAY_MINUTES)(entry.maxDelayMinutes)) {
        warn(`profile "${name}": maxDelayMinutes must be a whole number from 0 to ${MAX_DELAY_MINUTES}, 60 is used`);
      }
      list.push({
        name,
        at: entry.at,
        days: entry.days === undefined ? 'daily' : entry.days,
        set,
        onlyWhenIdle: typeof entry.onlyWhenIdle === 'boolean' ? entry.onlyWhenIdle : true,
        maxDelayMinutes: whole(0, MAX_DELAY_MINUTES)(entry.maxDelayMinutes) ? entry.maxDelayMinutes : 60
      });
    });
    config.profiles = list;
  }

  for (const key of Object.keys(config)) {
    if (!['reboot', 'standby', 'profiles', 'idle'].includes(key)) {
      warn(`${key} is not an option of Scheduler, it is ignored`);
    }
  }
  //A reboot with a window that is not valid is switched off, never moved to a default window
  const wasEnabled = isPlainObject(config.reboot) && config.reboot.enabled === true;
  const badWindow = wasEnabled ? ['from', 'to', 'days'].filter((key) => config.reboot[key] !== undefined && !REBOOT[key].rule[0](config.reboot[key])) : [];
  checkGroup(config, 'reboot', REBOOT, { warn, macro: 'Scheduler' });
  if (config.reboot.from === config.reboot.to) {
    badWindow.push('from/to');
    warn(`reboot.from and reboot.to must differ, '${config.reboot.from}' is used for both`);
  }
  if (wasEnabled && badWindow.length > 0) {
    config.reboot.enabled = false;
    log.error({
      'Message': `reboot.${badWindow.join(', reboot.')} is not valid: the reboot is switched off (no default window is used)`,
      'Associated_Function': 'checkConfig()'
    });
  }
  checkGroup(config, 'idle', IDLE, { warn, macro: 'Scheduler' });
  for (const name of ['standby', 'profiles']) {
    if (!Array.isArray(config[name])) {
      warn(`${name} must be a list, it is empty`);
      config[name] = [];
    } else if (config[name].length > MAX_ENTRIES) {
      warn(`${name} may have at most ${MAX_ENTRIES} entries, the first ${MAX_ENTRIES} are used`);
      config[name] = config[name].slice(0, MAX_ENTRIES);
    }
  }
  checkStandby();
  checkProfiles();
}
