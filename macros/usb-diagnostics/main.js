//Entry point: read-only checks for the device test of USB Mode (configuration, status, macros, storage keys, panels, then events)
import { config } from './config.js';
import { scrub, errorText } from '../shared/probe.js';
import { log } from './context.js';
import { readConfig, readStatus, listMacros, readRuntime, describeStorage, readPanels, readSignal } from './reads.js';
import { check } from './checks.js';
import { watchEvents } from './events.js';

async function run() {
  log('Start', new Date().toISOString());
  log('Settings', { eventMinutes: config.eventMinutes, maxEventsPerKind: config.maxEventsPerKind });
  log('import.meta.url', scrub((typeof import.meta !== 'undefined' && import.meta.url) || '<undefined>'));
  const configValues = await readConfig();
  const status = await readStatus();
  const macros = await listMacros();
  await readRuntime();
  const storage = await describeStorage(macros);
  await readPanels();
  const source = configValues['Video Presentation DefaultSource'];
  const signal = await readSignal(source.value);
  check({ config: configValues, status, signal, macros, storage });
  watchEvents();
}

run().catch(e => log('Failed', errorText(e)));
