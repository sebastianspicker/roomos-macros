//A wrong value in the configuration falls back to the default with a warning instead of breaking the macro
import { config } from './config.js';
import { configWarn, checkGroup, checkLanguageAndTexts } from '../shared/validate.js';
import { STANDBY_MODES, MAX_DEBOUNCE_SECONDS, MAX_IDLE_MINUTES, MAX_PRESET } from './constants.js';

const flag = [(value) => typeof value === 'boolean', 'true or false'];
const whole = (min, max) => (value) => Number.isInteger(value) && value >= min && value <= max;

const TRIGGERS = {
  callEnded: { fallback: true, rule: flag },
  standby: { fallback: 'Halfwake', rule: [(value) => STANDBY_MODES.includes(value), "'Halfwake', 'Standby' or 'Off'"] },
  bookingEnded: { fallback: false, rule: flag },
  idleMinutes: { fallback: 0, rule: [whole(0, MAX_IDLE_MINUTES), `a whole number from 0 to ${MAX_IDLE_MINUTES}`] },
  button: { fallback: false, rule: flag },
  request: { fallback: true, rule: flag }
};

const ACTIONS = {
  volume: { fallback: 50, rule: [(value) => value === null || whole(0, 100)(value), 'a whole number from 0 to 100 or null'] },
  unmuteMicrophones: { fallback: true, rule: flag },
  stopPresentation: { fallback: true, rule: flag },
  doNotDisturbOff: { fallback: true, rule: flag },
  selfviewOff: { fallback: true, rule: flag },
  unmuteMainVideo: { fallback: true, rule: flag },
  cameraPreset: { fallback: null, rule: [(value) => value === null || whole(1, MAX_PRESET)(value), `a preset number from 1 to ${MAX_PRESET} or null`] },
  clearWebViews: { fallback: true, rule: flag },
  deleteCallHistory: { fallback: false, rule: flag }
};

export function checkConfig(log) {
  const warn = configWarn(log);

  checkGroup(config, 'triggers', TRIGGERS, { warn, macro: 'Room_Reset' });
  checkGroup(config, 'actions', ACTIONS, { warn, macro: 'Room_Reset' });
  if (!whole(0, MAX_DEBOUNCE_SECONDS)(config.debounceSeconds)) {
    warn(`debounceSeconds must be a whole number from 0 to ${MAX_DEBOUNCE_SECONDS}, 10 is used`);
    config.debounceSeconds = 10;
  }
  for (const key of ['skipDuringUsbMode', 'skipDuringPrivacy']) {
    if (typeof config[key] !== 'boolean') {
      warn(`${key} must be true or false, true is used`);
      config[key] = true;
    }
  }
  checkLanguageAndTexts(config, warn);
}
