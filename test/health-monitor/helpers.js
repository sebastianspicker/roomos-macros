// Helpers of the Health_Monitor tests: boots dist/Health_Monitor.js, optionally with another macro configuration
import { createBooter, cleanupAll } from '../support/macro-harness.js';
import { URL, HEADER, DEVICE_CONFIG, targets, serve, accept, answeringAtStart, posts, delivered } from '../support/webhook.js';
import { logsOf, logText, messageOf, warnings, infoLines, allLogs } from '../support/logs.js';

export { cleanupAll, URL, HEADER, DEVICE_CONFIG, serve, accept, answeringAtStart, posts, delivered };
export { logsOf, logText, messageOf, warnings, infoLines, allLogs };

export const NAME = 'Health_Monitor';
export const PREFIX = 'prjHM_';
export const STORAGE = 'Health_Monitor_Storage';

// The default for most tests: a target, and no startup grace (the grace has tests of its own)
export const TARGETS = targets({ startupGraceSeconds: 0 });

// Status the profiles do not have
export const BASE_STATUS = { 'SystemUnit Uptime': '4000' };

export const MINUTE = 60000;
export const HOUR = 60 * MINUTE;

// overrides: values of the macro configuration (deep-merged); other options go to bootMacro. A restart takes the configuration of
// the first start unless it has other overrides
export const { boot, restart } = createBooter({
  name: NAME,
  variant: (overrides = TARGETS) => overrides,
  defaults: { config: DEVICE_CONFIG, status: BASE_STATUS, extraCommands: answeringAtStart() },
  restartDefaults: { extraCommands: answeringAtStart() },
  after: (run) => accept(run.mock)
});

export const advance = (run, ms = 0) => run.clock.advance(ms);
export const set = (run, path, value) => run.mock.setStatus(path, value);

// --- What was sent --------------------------------------------------------------------------------------------------------
export const titles = (mock) => delivered(mock).map((body) => body.title);

// Status of the profiles and the ones the tests add
export const DIAGNOSTICS = 'Diagnostics Message';
export const PERIPHERALS = 'Peripherals ConnectedDevice';
export const UPTIME = 'SystemUnit Uptime';
export const TOUCH = { ID: 'touch-1', Type: 'TouchPanel', Name: 'Cisco Touch 10', Status: 'Connected' };
export const NAVIGATOR = { ID: 'nav-1', Type: 'Navigator', Name: 'Cisco Room Navigator', Status: 'Connected' };
export const CAMERA = { ID: 'cam-1', Type: 'Camera', Name: 'Camera', Status: 'Connected' };
export const warning = (description, extra = {}) => ({ Level: 'Warning', Type: 'Test', Description: description, ...extra });
