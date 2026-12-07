// Helpers of the Room_Usage tests: boots dist/Room_Usage.js, optionally with another macro configuration
import { createBooter, cleanupAll } from '../support/macro-harness.js';
import { URL, TARGETS, DEVICE_CONFIG, OK, serve, answeringAtStart, delivered } from '../support/webhook.js';
import { published } from '../support/bus.js';
import { bookingsFrom, MINUTE } from '../support/bookings.js';
import { logText, allLogs, infoTexts, warningTexts } from '../support/logs.js';

export { cleanupAll, URL, TARGETS, DEVICE_CONFIG, delivered, MINUTE, logText, allLogs };
export { infoTexts as infoLines, warningTexts as warnLines };

export const NAME = 'Room_Usage';
export const STORAGE = 'Room_Usage_Storage';

// Local time, like the other tests
export const NOW = '2026-10-21T08:00:00';
const bookings = bookingsFrom(NOW);
export const at = bookings.at;
export const booking = (startMinutes, endMinutes, extra = {}) => bookings.booking(startMinutes, endMinutes, {
  Id: 'SECRET-ID-1', Title: 'SECRET-TITLE', Organizer: { Name: 'SECRET-ORGANIZER' }, ...extra
});

export const PRESENCE = 'RoomAnalytics PeoplePresence';
export const PEOPLE = 'RoomAnalytics PeopleCount Current';
export const NOISE = 'RoomAnalytics AmbientNoise Level A';
export const CALLS = 'SystemUnit State NumberOfActiveCalls';

// The endpoint answers 200 while mock.endpoint.up is true (no check of HttpClient Mode here)
const reachable = (mock) => {
  mock.endpoint ??= { up: true };
  serve(mock, URL, () => (mock.endpoint.up ? OK : new Error(`HttpClient cannot reach ${URL}`)));
};

// overrides: values of the macro configuration (deep-merged); other options go to bootMacro
export const { boot, restart } = createBooter({
  name: NAME,
  variant: (overrides = TARGETS) => overrides,
  defaults: { now: NOW, config: DEVICE_CONFIG, extraCommands: answeringAtStart(reachable) },
  // The device must already answer when the macro starts (a restart sends a stored interval at once)
  restartDefaults: { extraCommands: answeringAtStart(reachable) },
  after: (run) => { run.mock.endpoint ??= { up: true }; }
});

export const advance = (run, ms = 0) => run.clock.advance(ms);
export const set = (run, path, value) => run.mock.setStatus(path, value);

// The fields (the event) of the JSON bodies of the requests that were answered with success
export const events = (mock, type) => delivered(mock).map((body) => body.fields).filter((fields) => fields?.type === type);

// What was published on the bus with this topic
export const busMessages = (mock, topic = 'room/occupied') => published(mock, topic).map((sent) => sent.data);
