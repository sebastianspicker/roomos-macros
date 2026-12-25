// Helpers of the Scheduler tests: boots dist/Scheduler.js, optionally with another macro configuration
import { createBooter, cleanupAll } from '../support/macro-harness.js';
import { envelope, fromPeer, forged, answering, published } from '../support/bus.js';
import { logsOf, logText, messageOf, warnings, errors, infoLines } from '../support/logs.js';

export { cleanupAll, envelope, fromPeer, forged, answering, published, logsOf, logText, messageOf, warnings, errors, infoLines };

export const NAME = 'Scheduler';
export const PREFIX = 'prjSCH_';
export const STORAGE = 'Scheduler_Storage';
export const CALLS = 'SystemUnit State NumberOfActiveCalls';
export const IN_PROGRESS = 'SystemUnit State NumberOfInProgressCalls';
export const PRESENCE = 'RoomAnalytics PeoplePresence';
export const PRESENTATION = 'Conference Presentation LocalInstance';
export const STANDBY = 'Standby State';
export const UPTIME = 'SystemUnit Uptime';

export const MINUTE = 60000;
export const HOUR = 60 * MINUTE;

// 2026-10-21 is a Wednesday. The default reboot window is 02:00 to 04:00
export const BEFORE_WINDOW = '2026-10-21T01:55:00';
export const REBOOT_ON = { reboot: { enabled: true } };
// A device that has been up for 25 hours
export const UP = { [UPTIME]: '90000' };

// overrides: values of the macro configuration (deep-merged; lists replace); other options go to bootMacro
export const { boot, restart } = createBooter({ name: NAME, defaults: { extraCommands: answering() }, restartDefaults: { extraCommands: answering() } });

export const advance = (run, ms = 0) => run.clock.advance(ms);

// --- The bus ------------------------------------------------------------------------------------------------------------
export const USB = 'usb-mode/state';
export const PRIVACY = 'privacy/state';

// The calls of SystemUnit Boot. The mock only records them: nothing restarts
export const boots = (mock) => mock.recordsOf('systemunit boot');
export const standbyCommands = (mock) => mock.commandsOf('standby activate');
export const storeOf = (mock) => mock.getStore(STORAGE)?.[NAME];

// A Boot that notes what Scheduler_Storage held at that moment (the date must be there before the device restarts)
export function noteStorageAtBoot() {
  const seen = [];
  return {
    seen,
    commands: {
      'systemunit boot': (args, _body, { mock }) => {
        mock.records.push({ kind: 'systemunit boot', args });
        seen.push({ stored: mock.getStore(STORAGE)?.[NAME]?.lastReboot, sent: mock.recordsOf('message send').length });
        return {};
      }
    }
  };
}

// Content of a Scheduler_Storage macro that already holds an entry
export const storageWith = (entry) => `var memory = ${JSON.stringify({ './_$Info': 'Storage of the Scheduler macro, do not edit', [NAME]: entry }, null, 4)}`;
