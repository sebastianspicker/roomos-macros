//Entry point: watches the device (diagnostics, peripherals, video inputs, registration, restarts) and sends alerts to a webhook
import { config } from './config.js';
import { createStorage } from '../shared/storage.js';
import { createI18n } from '../shared/i18n.js';
import { createLogger } from '../shared/log.js';
import { createCapabilities } from '../shared/capabilities.js';
import { texts } from './texts.js';
import { macroName, STORAGE_MACRO, STORAGE_TEMPLATE, OUTBOX_TTL_MS } from './constants.js';
import { checkConfig } from './validate.js';
import { createDelivery } from '../shared/delivery.js';
import { createIssues } from './issues.js';
import { startDiagnostics } from './diagnostics.js';
import { startPeripherals } from './peripherals.js';
import { startInputs } from './inputs.js';
import { startRegistration } from './registration.js';
import { startReboot } from './reboot.js';
import { createUsage } from './usage.js';
import { startHeartbeat } from './heartbeat.js';

const log = createLogger(macroName);

//One part that fails to start must not stop the others
async function step(what, task, fallback) {
  try {
    return await task();
  } catch (e) {
    log.error({ 'Error': e, 'Message': `${what} failed to start, the rest keeps working`, 'Associated_Function': 'step()' });
    return fallback;
  }
}

async function init() {
  checkConfig(log);
  //logValues: false keeps what the storage holds (the alerts that wait for delivery) out of the log
  const storage = createStorage({ storageMacro: STORAGE_MACRO, template: STORAGE_TEMPLATE, localScript: macroName, logValues: false });
  try {
    await storage.memoryInit();
  } catch (e) {
    log.error({ 'Error': e, 'Message': `${STORAGE_MACRO} is not available, nothing is kept across a restart`, 'Associated_Function': 'init()' });
  }
  const i18n = createI18n({ texts, overrides: config.texts, language: config.language });
  //Without the device language the texts are English
  await step('The language', () => i18n.init());
  const delivery = createDelivery({ config, storage, log, ttlMs: OUTBOX_TTL_MS });
  if (!delivery.configured) {
    log.warn({ 'Message': 'No notification target is configured, alerts are only written to the log', 'Associated_Function': 'init()' });
  }
  const issues = createIssues({ storage, delivery, i18n, log });
  await step('The open issues', () => issues.load());
  await step('The delivery', () => delivery.start());

  const caps = createCapabilities();
  const usage = createUsage({ issues, i18n, log });
  const kinds = [];
  const checks = [
    [config.diagnostics.enabled, 'The diagnostics check', () => startDiagnostics({ issues, caps, log })],
    [config.peripherals.enabled, 'The peripherals check', () => startPeripherals({ issues, caps, storage, log })],
    [config.inputs.enabled && config.inputs.list.length > 0, 'The input check', () => startInputs({ issues, caps, log })],
    [config.registration.enabled, 'The registration check', () => startRegistration({ issues, caps, storage, log })],
    [config.storage.enabled, 'The storage check', () => usage.start()]
  ];
  for (const [enabled, what, start] of checks) {
    if (enabled) {
      kinds.push(...await step(what, start, []));
    }
  }
  //Open issues of a check that does not run any more would never be closed
  issues.keepKinds(kinds);
  if (config.reboot.enabled) {
    await step('The restart check', () => startReboot({ issues, caps, storage, log }));
  }
  await step('The summary', () => startHeartbeat({ issues, delivery, caps, usage, i18n, log }));
  issues.begin();
  log.info(`Health_Monitor is watching: ${kinds.join(', ') || 'nothing'}`);
}

init().catch((e) => log.error({ 'Error': e, 'Message': 'Health_Monitor stopped working (fail-safe), nothing is watched', 'Associated_Function': 'init()' }));
