//A wrong value in the configuration falls back to the default with a warning instead of breaking the macro
import { config } from './config.js';
import { configWarn, warnUnknownKeys, checkGroup, checkLanguageAndTexts, flagRule as flag, wholeRule as whole } from '../shared/validate.js';
import { checkTargets } from '../shared/delivery.js';

const KEYS = ['targets', 'allowHttp', 'intervalMinutes', 'metrics', 'noShow', 'publishOccupied', 'language', 'texts'];

const GROUPS = {
  metrics: {
    presence: { fallback: true, rule: flag },
    peopleCount: { fallback: true, rule: flag },
    minPeople: { fallback: 0, rule: whole(0, 10) },
    ambientNoise: { fallback: true, rule: flag },
    inCall: { fallback: true, rule: flag },
    booked: { fallback: true, rule: flag }
  },
  noShow: {
    enabled: { fallback: false, rule: flag },
    afterMinutes: { fallback: 10, rule: whole(1, 120) }
  }
};

export function checkConfig(log) {
  const warn = configWarn(log);

  warnUnknownKeys(config, KEYS, warn, 'Room_Usage');
  checkTargets(config, log);
  for (const name of Object.keys(GROUPS)) {
    checkGroup(config, name, GROUPS[name], { warn, macro: 'Room_Usage' });
  }
  //A divisor of 60: the interval boundaries stay on the clock when the UTC offset changes by an hour (daylight saving)
  const INTERVALS = [5, 10, 12, 15, 20, 30, 60];
  if (!INTERVALS.includes(config.intervalMinutes)) {
    warn(`intervalMinutes must be one of ${INTERVALS.join(', ')}, 15 is used`);
    config.intervalMinutes = 15;
  }
  if (typeof config.publishOccupied !== 'boolean') {
    warn('publishOccupied must be true or false, true is used');
    config.publishOccupied = true;
  }
  checkLanguageAndTexts(config, warn);
}
