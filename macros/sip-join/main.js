//Entry point: SIP_Join, a button on the home screen that joins a SIP video conference (DFNconf, Pexip, ...) by meeting number and PIN
import { config } from './config.js';
import xapi from 'xapi';
import { createStorage } from '../shared/storage.js';
import { createI18n } from '../shared/i18n.js';
import { createLogger } from '../shared/log.js';
import { createPanelKit } from '../shared/panel.js';
import { createWidgets } from '../shared/widgets.js';
import { createJoin } from '../shared/join.js';
import { withTimeout } from '../shared/xapi.js';
import { texts } from './texts.js';
import { macroName, STORAGE_MACRO, STORAGE_TEMPLATE, PREFIX, COMMAND_TIMEOUT_MS } from './constants.js';
import { checkConfig } from './validate.js';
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

//DFNconf and other bridges do not work over UDP. A setting that cannot be read is no problem (debug only)
async function checkTransport() {
  let transport;
  try {
    transport = await withTimeout(xapi.Config.SIP.DefaultTransport.get(), COMMAND_TIMEOUT_MS, 'Config SIP DefaultTransport');
  } catch (e) {
    log.debug({ 'Error': e, 'Message': 'Config SIP DefaultTransport cannot be read', 'Associated_Function': 'checkTransport()' });
    return;
  }
  if (transport === 'UDP') {
    log.warn({ 'Message': "Config SIP DefaultTransport is 'UDP': DFNconf and most bridges need 'TCP', 'TLS' or 'Auto'", 'Associated_Function': 'checkTransport()' });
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
  const i18n = createI18n({ texts, overrides: config.texts, language: config.language });
  //Without the device language the texts are English
  await step('The language', () => i18n.init());
  const widgets = createWidgets({ log });
  widgets.start();
  const flow = createFlow({ join: createJoin({ log }), i18n, log });

  await step('The button', () => createButton({ flow, widgets, kit: createPanelKit(PREFIX), storage, i18n, log }).start());
  if (config.providers.length > 0) {
    await step('The transport check', () => checkTransport());
  }
}

init().catch((e) => log.error({ 'Error': e, 'Message': 'SIP_Join stopped working (fail-safe), nothing is dialled', 'Associated_Function': 'init()' }));
