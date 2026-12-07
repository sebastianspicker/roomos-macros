//Entry point: asks for an anonymous rating of the audio and video quality after a call and sends it to a webhook
import xapi from 'xapi';
import { config } from './config.js';
import { createStorage } from '../shared/storage.js';
import { createI18n } from '../shared/i18n.js';
import { createLogger } from '../shared/log.js';
import { createBus } from '../shared/bus.js';
import { createDelivery } from '../shared/delivery.js';
import { listen, guarded } from '../shared/listen.js';
import { texts } from './texts.js';
import { macroName, STORAGE_MACRO, STORAGE_TEMPLATE, OUTBOX_TTL_MS } from './constants.js';
import { checkConfig } from './validate.js';
import { createCalls } from './calls.js';
import { createPeers } from './peers.js';
import { createAsk } from './ask.js';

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
  //logValues: false keeps what the storage holds (the answers that wait for delivery) out of the log
  const storage = createStorage({ storageMacro: STORAGE_MACRO, template: STORAGE_TEMPLATE, localScript: macroName, logValues: false });
  try {
    await storage.memoryInit();
  } catch (e) {
    log.error({ 'Error': e, 'Message': `${STORAGE_MACRO} is not available, nothing is kept across a restart`, 'Associated_Function': 'init()' });
  }
  const i18n = createI18n({ texts, overrides: config.texts, language: config.language });
  //Without the device language the texts are English
  await step('The language', () => i18n.init());
  const bus = createBus({ from: macroName, log });
  bus.start();
  const delivery = createDelivery({ config, storage, log, ttlMs: OUTBOX_TTL_MS });
  if (!delivery.configured) {
    log.warn({ 'Message': 'No notification target is configured, no question is asked', 'Associated_Function': 'init()' });
    return;
  }
  const calls = createCalls({ log });
  const peers = createPeers({ bus, log });
  const ask = createAsk({ calls, peers, delivery, storage, i18n, log });
  await step('The cooldown', () => ask.load());

  calls.onLastEnded(() => ask.schedule());
  calls.onStarted(() => ask.cancel());
  //ASSUMPTION, to verify on a device: Event UserInterface Message Prompt Response has { FeedbackId, OptionId } (the number of the option),
  //and Prompt Cleared has { FeedbackId } and comes when the user dismisses the prompt (or when its Duration is over)
  listen(xapi.Event, ['UserInterface', 'Message', 'Prompt', 'Response'], guarded(log, 'Handling an answer', ask.onResponse), log);
  listen(xapi.Event, ['UserInterface', 'Message', 'Prompt', 'Cleared'], guarded(log, 'Handling a dismissed question', ask.onCleared), log);
  //The state of USB mode and privacy is known before the first call can end
  await step('The state of USB mode and privacy', () => peers.start());
  await step('The calls', () => calls.start());
  await step('The delivery', () => delivery.start());
}

init().catch((e) => log.error({ 'Error': e, 'Message': 'Call_Feedback stopped working (fail-safe), no question is asked', 'Associated_Function': 'init()' }));
