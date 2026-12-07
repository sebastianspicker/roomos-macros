//Entry point: room usage figures (aggregates, no names) to a webhook, a no-show notice for bookings nobody attends, and room/occupied on the bus
import { config } from './config.js';
import { createStorage } from '../shared/storage.js';
import { createI18n } from '../shared/i18n.js';
import { createLogger } from '../shared/log.js';
import { createCapabilities } from '../shared/capabilities.js';
import { createDelivery } from '../shared/delivery.js';
import { collectDeviceInfo } from '../shared/notify.js';
import { createBus } from '../shared/bus.js';
import { createBookings } from '../shared/bookings.js';
import { createScheduler } from '../shared/schedule.js';
import { texts } from './texts.js';
import { macroName, STORAGE_MACRO, STORAGE_TEMPLATE, OUTBOX_TTL_MS, SAMPLE_MS } from './constants.js';
import { checkConfig } from './validate.js';
import { createSensors } from './sensors.js';
import { createTracker } from './tracker.js';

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
  //logValues: false keeps what the storage holds (the figures that wait for delivery) out of the log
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
    log.warn({ 'Message': 'No notification target is configured, the figures are only written to the log', 'Associated_Function': 'init()' });
  }
  await step('The delivery', () => delivery.start());
  //Only the name and the product identify the device in a message: no IP address, no serial number
  const info = await step('The device info', () => collectDeviceInfo(), {});
  const device = {};
  for (const key of ['name', 'productId']) {
    if (info[key] !== undefined) {
      device[key] = info[key];
    }
  }

  const caps = createCapabilities();
  const m = config.metrics;
  const needed = {
    presence: m.presence || config.noShow.enabled || config.publishOccupied,
    people: m.peopleCount || config.noShow.enabled || config.publishOccupied,
    noise: m.ambientNoise,
    calls: m.inCall || config.noShow.enabled || config.publishOccupied
  };
  const bus = config.publishOccupied ? createBus({ from: macroName, log }) : undefined;
  let bookings;
  const sensors = createSensors({ needed, caps, log, onEvent: (name, value) => tracker.onEvent(name, value) });
  const tracker = createTracker({ storage, delivery, i18n, sensors, bus, device, refreshBookings: () => (bookings ? bookings.refresh() : undefined), log });
  //A stored state that cannot be used starts a new interval
  await step('The stored state', () => tracker.load());
  await step('The status events', () => sensors.watch());
  if (m.booked || config.noShow.enabled) {
    bookings = createBookings({
      log,
      onChange: (found) => tracker.setBookings(found.bookings),
      noCalendarMessage: 'Bookings List does not work on this device (no calendar?), bookedMinutes and the no-show notice are not available'
    });
    await step('The bookings', () => bookings.start());
  }
  await step('The first sample', () => tracker.tick());
  createScheduler({ log }).every({ name: 'sample', ms: SAMPLE_MS, fn: () => tracker.tick() });
  log.info(`Room_Usage is sampling every minute, a set of figures every ${config.intervalMinutes} minutes`);
}

init().catch((e) => log.error({ 'Error': e, 'Message': 'Room_Usage stopped working (fail-safe), nothing is measured', 'Associated_Function': 'init()' }));
