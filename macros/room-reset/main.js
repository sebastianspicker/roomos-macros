//Entry point: puts the room back to its defaults after a call, at standby, at the end of a booking, when the room is empty or on a button
import { config } from './config.js';
import { createStorage } from '../shared/storage.js';
import { createI18n } from '../shared/i18n.js';
import { createLogger } from '../shared/log.js';
import { createPanelKit } from '../shared/panel.js';
import { createWidgets } from '../shared/widgets.js';
import { createBus } from '../shared/bus.js';
import { texts } from './texts.js';
import { macroName, STORAGE_MACRO, STORAGE_TEMPLATE, PREFIX } from './constants.js';
import { checkConfig } from './validate.js';
import { createPeers } from '../shared/peers.js';
import { createActions } from './actions.js';
import { createReset } from './reset.js';
import { createTriggers } from './triggers.js';
import { createBookings } from './bookings.js';
import { createButton } from './button.js';
import { createRequests } from './requests.js';

const log = createLogger(macroName);

//One part that fails to start must not stop the others
async function step(what, task) {
  try {
    await task();
  } catch (e) {
    log.error({ 'Error': e, 'Message': `${what} failed to start, the rest keeps working`, 'Associated_Function': 'step()' });
  }
}

async function init() {
  checkConfig(log);
  const storage = createStorage({ storageMacro: STORAGE_MACRO, template: STORAGE_TEMPLATE, localScript: macroName, logValues: false });
  try {
    await storage.memoryInit();
  } catch (e) {
    log.error({ 'Error': e, 'Message': `${STORAGE_MACRO} is not available, the button is saved on every start`, 'Associated_Function': 'init()' });
  }
  const bus = createBus({ from: macroName, log });
  bus.start();
  const peers = createPeers({ bus, log, watchUsb: () => config.skipDuringUsbMode, watchPrivacy: () => config.skipDuringPrivacy });
  const reset = createReset({ run: createActions({ log }).run, blocked: peers.blocked, publish: bus.publish, storage, log });

  if (config.triggers.button) {
    const i18n = createI18n({ texts, overrides: config.texts, language: config.language });
    //Without the device language the texts are English
    await step('The language', () => i18n.init());
    const widgets = createWidgets({ log });
    widgets.start();
    await step('The button', () => createButton({ reset, widgets, kit: createPanelKit(PREFIX), storage, i18n, log }).start());
  } else {
    //Only removes the button of an earlier configuration
    await step('The button', () => createButton({ reset, kit: createPanelKit(PREFIX), storage, log }).start());
  }
  peers.onClear(() => reset.resume());
  //The first query is answered (or not) before the first trigger can ask for a reset
  await step('The state of USB mode and privacy', () => peers.start());
  await step('The triggers', () => createTriggers({ reset, log }).start());
  if (config.triggers.request) {
    await step('The request trigger', () => createRequests({ bus, reset, log }).start());
  }
  if (config.triggers.bookingEnded) {
    await step('The booking trigger', () => createBookings({ reset, log }).start());
  }
}

init().catch((e) => log.error({ 'Error': e, 'Message': 'Room_Reset stopped working (fail-safe), the room is left as it is', 'Associated_Function': 'init()' }));
