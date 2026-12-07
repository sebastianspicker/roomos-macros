//A wrong value in the configuration falls back to the default with a warning instead of breaking the macro
import { config } from './config.js';
import { checkTargets } from '../shared/delivery.js';
import { configWarn, warnUnknownKeys, checkFlags, checkNumbers, checkLanguageAndTexts } from '../shared/validate.js';

const KEYS = [
  'targets', 'allowHttp', 'minCallMinutes', 'cooldownMinutes', 'askAfterSeconds', 'promptSeconds', 'askProblem', 'thanks', 'language', 'texts'
];

export function checkConfig(log) {
  const warn = configWarn(log);

  warnUnknownKeys(config, KEYS, warn, 'Call_Feedback');
  checkTargets(config, log);

  checkFlags(config, [['askProblem', true], ['thanks', true]], warn);
  checkNumbers(config, [
    ['minCallMinutes', 5, 0, 1440],
    ['cooldownMinutes', 60, 0, 10080],
    ['askAfterSeconds', 2, 0, 60],
    ['promptSeconds', 45, 10, 300]
  ], warn);
  checkLanguageAndTexts(config, warn);
}
