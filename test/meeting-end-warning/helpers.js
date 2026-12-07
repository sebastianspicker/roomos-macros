// Helpers of the Meeting_End_Warning tests: boots dist/Meeting_End_Warning.js, optionally with another macro configuration
import { createBooter, cleanupAll, promptResponse } from '../support/macro-harness.js';
import { alerts as alertsOf, prompts as promptsOf } from '../support/ui.js';
import { logsOf, logText, warningTexts } from '../support/logs.js';
import { bookingsFrom, MINUTE } from '../support/bookings.js';

export { cleanupAll, promptResponse, logsOf, logText, MINUTE };
export { warningTexts as warnings };

export const NAME = 'Meeting_End_Warning';
export const PREFIX = 'prjMEW_';
export const FEEDBACK = 'prjMEW_fb_end';
export const CALLS = 'SystemUnit State NumberOfActiveCalls';
export const PRESENCE = 'RoomAnalytics PeoplePresence';
export const PRESENTATION = 'Conference Presentation LocalInstance';
// Local time, so the HH:MM in the texts does not depend on the time zone of the machine
export const NOW = '2026-10-21T13:00:00';
const bookings = bookingsFrom(NOW);
export const at = bookings.at;
export const booking = (startMinutes, endMinutes, Id = 'b', Title = 'Secret title') => bookings.booking(startMinutes, endMinutes, { Id, Title });

// Audio Sound Play is not a command of the mock
const SOUND = { 'audio sound play': (args, _body, { mock }) => { mock.records.push({ kind: 'audio sound play', args }); return {}; } };

// overrides: values of the macro configuration (deep-merged); other options go to bootMacro
export const { boot, restart } = createBooter({ name: NAME, defaults: { now: NOW, extraCommands: SOUND }, restartDefaults: { extraCommands: SOUND } });

export const advance = (run, ms = 0) => run.clock.advance(ms);

export const alerts = (mock) => alertsOf(mock, { args: true });
export const prompts = (mock) => promptsOf(mock, { args: true });
export const sounds = (mock) => mock.recordsOf('audio sound play');
export const disconnects = (mock) => mock.recordsOf('call disconnect');
