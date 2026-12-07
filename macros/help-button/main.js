//Entry point: a Help button on the home screen that sends a request (category, description, contact) to a webhook
import { config } from './config.js';
import { createStorage } from '../shared/storage.js';
import { createI18n } from '../shared/i18n.js';
import { createLogger } from '../shared/log.js';
import { createPanelKit } from '../shared/panel.js';
import { createWidgets } from '../shared/widgets.js';
import { createBus } from '../shared/bus.js';
import { texts } from './texts.js';
import { macroName, STORAGE_MACRO, STORAGE_TEMPLATE, PREFIX, OUTBOX_TTL_MS } from './constants.js';
import { checkConfig } from './validate.js';
import { createDelivery } from '../shared/delivery.js';
import { createLimit } from './limit.js';
import { createFlow } from './flow.js';
import { createButton } from './button.js';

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
  //logValues: false keeps what the storage holds (the descriptions of waiting requests) out of the log
  const storage = createStorage({ storageMacro: STORAGE_MACRO, template: STORAGE_TEMPLATE, localScript: macroName, logValues: false });
  try {
    await storage.memoryInit();
  } catch (e) {
    log.error({ 'Error': e, 'Message': `${STORAGE_MACRO} is not available, nothing is kept across a restart`, 'Associated_Function': 'init()' });
  }
  const i18n = createI18n({ texts, overrides: config.texts, language: config.language });
  //Without the device language the texts are English
  await step('The language', () => i18n.init());
  const widgets = createWidgets({ log });
  widgets.start();
  const bus = createBus({ from: macroName, log });
  bus.start();
  const delivery = createDelivery({ config, storage, log, ttlMs: OUTBOX_TTL_MS });
  const limit = createLimit({ storage, log });
  await step('The limit', () => limit.load());
  const flow = createFlow({ delivery, limit, bus, i18n, log });

  await step('The button', () => createButton({ delivery, flow, widgets, kit: createPanelKit(PREFIX), storage, i18n, log }).start());
  await step('The delivery', () => delivery.start());
}

init().catch((e) => log.error({ 'Error': e, 'Message': 'Help_Button stopped working (fail-safe), no request is sent', 'Associated_Function': 'init()' }));
