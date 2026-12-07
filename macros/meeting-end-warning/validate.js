//A wrong value in the configuration falls back to the default with a warning instead of breaking the macro
import { config } from './config.js';
import { WHEN_MODES, MAX_WARNINGS, MAX_WARNING_MINUTES, MIN_ALERT_SECONDS, MAX_ALERT_SECONDS } from './constants.js';
import { configWarn, isWhole, checkFlags, checkLanguageAndTexts } from '../shared/validate.js';

const isMinutes = (value) => isWhole(value, 1, MAX_WARNING_MINUTES);

export function checkConfig(log) {
  const warn = configWarn(log);

  const list = config.warnings;
  if (!Array.isArray(list) || list.length > MAX_WARNINGS || !list.every(isMinutes) || new Set(list).size !== list.length) {
    warn(`warnings must be a list of at most ${MAX_WARNINGS} different whole numbers from 1 to ${MAX_WARNING_MINUTES}, [10, 5] is used`);
    config.warnings = [10, 5];
  } else {
    //The longest time first
    config.warnings = [...list].sort((a, b) => b - a);
  }
  if (!WHEN_MODES.includes(config.when)) {
    warn(`when must be 'call', 'callOrPresence' or 'always', 'callOrPresence' is used`);
    config.when = 'callOrPresence';
  }
  if (!Number.isInteger(config.alertSeconds) || config.alertSeconds < MIN_ALERT_SECONDS || config.alertSeconds > MAX_ALERT_SECONDS) {
    warn(`alertSeconds must be a whole number from ${MIN_ALERT_SECONDS} to ${MAX_ALERT_SECONDS}, 20 is used`);
    config.alertSeconds = 20;
  }
  checkFlags(config, [['sound', true], ['mentionNextBooking', true], ['endPrompt', false]], warn);
  checkLanguageAndTexts(config, warn);
}
