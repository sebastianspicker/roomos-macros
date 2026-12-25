//Entry point: timed housekeeping of the device: a nightly reboot window, standby at fixed times and timed configuration profiles
import { config } from './config.js';
import { createStorage } from '../shared/storage.js';
import { createLogger } from '../shared/log.js';
import { createBus } from '../shared/bus.js';
import { createCapabilities } from '../shared/capabilities.js';
import { createScheduler } from '../shared/schedule.js';
import { macroName, STORAGE_MACRO, STORAGE_TEMPLATE } from './constants.js';
import { checkConfig } from './validate.js';
import { createPeers } from '../shared/peers.js';
import { createStep } from '../shared/listen.js';
import { createIdle } from './idle.js';
import { createRecorder } from './lastRun.js';
import { createReboot } from './reboot.js';
import { createStandby } from './standby.js';
import { createProfiles } from './profiles.js';

const log = createLogger(macroName);

//One part that fails to start must not stop the others
const step = createStep(log);

async function init() {
  checkConfig(log);
  if (!config.reboot.enabled && config.standby.length === 0 && config.profiles.length === 0) {
    log.info('Nothing is scheduled: the reboot is off and there is no standby time or profile. The macro does nothing');
    return;
  }
  const storage = createStorage({ storageMacro: STORAGE_MACRO, template: STORAGE_TEMPLATE, localScript: macroName, logValues: false });
  try {
    await storage.memoryInit();
  } catch (e) {
    log.error({ 'Error': e, 'Message': `${STORAGE_MACRO} is not available, the reboot is not done without it`, 'Associated_Function': 'init()' });
  }
  const bus = createBus({ from: macroName, log });
  bus.start();
  const peers = createPeers({ bus, log, watchUsb: () => config.idle.noUsbMode, watchPrivacy: () => config.idle.noPrivacy });
  //The profiles must not write the settings of USB mode while it is active, whatever idle.noUsbMode says
  const usbPeers = config.idle.noUsbMode ? peers : createPeers({ bus, log, watchUsb: () => true, watchPrivacy: () => false });
  const caps = createCapabilities();
  const idle = createIdle({ peers, caps, log });
  //The first query is answered (or not) before the first job can ask whether the room is idle
  await step('The state of USB mode and privacy', () => Promise.all([peers.start(), usbPeers === peers ? undefined : usbPeers.start()]));
  //Timers: all of them are those of this scheduler
  const scheduler = createScheduler({ log });
  const recorder = createRecorder({ storage, log });
  await step('The record of the last runs', () => recorder.load());
  await step('The standby times', () => createStandby({ idle, scheduler, record: recorder.record, log }).start());
  await step('The profiles', () => createProfiles({ idle, peers: usbPeers, scheduler, record: recorder.record, caps, log }).start());
  if (config.reboot.enabled) {
    await step('The reboot', () => createReboot({ idle, storage, publish: bus.publish, scheduler, record: recorder.record, log }).start());
  }
}

init().catch((e) => log.error({ 'Error': e, 'Message': 'Scheduler stopped working (fail-safe), the device is left as it is', 'Associated_Function': 'init()' }));
