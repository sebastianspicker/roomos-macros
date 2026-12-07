//Entry point: warns the people in the room before the current booking ends
import { config } from './config.js';
import { createI18n } from '../shared/i18n.js';
import { createLogger } from '../shared/log.js';
import { createBookings } from '../shared/bookings.js';
import { texts } from './texts.js';
import { macroName } from './constants.js';
import { checkConfig } from './validate.js';
import { createConditions } from './conditions.js';
import { createDisplay } from './display.js';
import { createWarnings } from './warnings.js';

const log = createLogger(macroName);

async function init() {
  checkConfig(log);
  const i18n = createI18n({ texts, overrides: config.texts, language: config.language });
  //Without the device language the texts are English
  try {
    await i18n.init();
  } catch (e) {
    log.error({ 'Error': e, 'Message': 'The language failed to start, the texts are English', 'Associated_Function': 'init()' });
  }
  const display = createDisplay({ i18n, log });
  display.start();
  const warnings = createWarnings({ conditions: createConditions({ log }), display, i18n, log });
  await createBookings({
    log,
    onChange: warnings.update,
    //Two days, so a booking that starts after midnight is known at the end of the one before
    days: 2,
    noCalendarMessage: 'Bookings List does not work on this device (no calendar?), Meeting_End_Warning does nothing'
  }).start();
}

init().catch((e) => log.error({ 'Error': e, 'Message': 'Meeting_End_Warning stopped working', 'Associated_Function': 'init()' }));
