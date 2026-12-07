//Section C: passive events (only listeners; the lines are bounded by config.maxEventsPerKind and config.eventMinutes)
import xapi from 'xapi';
import { createEvents } from '../shared/probe.js';
import { config } from './config.js';
import { probe, ask, keysOf } from './context.js';

export const events = createEvents(probe, { maxPerKind: config.maxEventsPerKind });

const fieldsOf = (value, keys) => Object.fromEntries(keys.map(key => [key, value ? value[key] : undefined]));

//kind: label of the log line; type: 'event' or 'status'; format: what is logged of the payload
const WATCHES = [
  { kind: 'PageOpened', type: 'event', path: 'UserInterface Extensions Event PageOpened', format: v => v },
  { kind: 'PageClosed', type: 'event', path: 'UserInterface Extensions Event PageClosed', format: v => v },
  { kind: 'Panel Clicked', type: 'event', path: 'UserInterface Extensions Panel Clicked', format: v => v },
  { kind: 'Panel Open', type: 'event', path: 'UserInterface Extensions Panel Open', format: v => v },
  { kind: 'Panel Close', type: 'event', path: 'UserInterface Extensions Panel Close', format: v => v },
  { kind: 'Widget Action', type: 'event', path: 'UserInterface Extensions Widget Action', format: v => v },
  //The Text can be a PIN: only the field names and the length are logged
  {
    kind: 'TextInput Response', type: 'event', path: 'UserInterface Message TextInput Response',
    format: v => ({ fields: keysOf(v), textLength: v && typeof v.Text === 'string' ? v.Text.length : null })
  },
  { kind: 'TextInput Clear', type: 'event', path: 'UserInterface Message TextInput Clear', format: v => v },
  { kind: 'Prompt Response', type: 'event', path: 'UserInterface Message Prompt Response', format: v => v },
  { kind: 'Prompt Cleared', type: 'event', path: 'UserInterface Message Prompt Cleared', format: v => v },
  { kind: 'Alert Cleared', type: 'event', path: 'UserInterface Message Alert Cleared', format: v => v },
  { kind: 'Camera PresetListUpdated', type: 'event', path: 'Camera PresetListUpdated', format: v => v },
  {
    kind: 'Message Send', type: 'event', path: 'Message Send',
    format: v => ({
      fields: keysOf(v),
      textLength: v && typeof v.Text === 'string' ? v.Text.length : null,
      startsWithBrace: Boolean(v && typeof v.Text === 'string' && v.Text.startsWith('{'))
    })
  },
  { kind: 'Bookings', type: 'event', path: 'Bookings', format: v => ({ fields: keysOf(v) }) },
  { kind: 'CallDisconnect', type: 'event', path: 'CallDisconnect', format: v => fieldsOf(v, ['CauseType', 'CauseValue']) },
  { kind: 'Standby State', type: 'status', path: 'Standby State', format: v => v },
  { kind: 'Audio Microphones Mute', type: 'status', path: 'Audio Microphones Mute', format: v => v },
  { kind: 'Video Input MainVideoSource', type: 'status', path: 'Video Input MainVideoSource', format: v => v }
];

//A path the device does not know is logged unavailable and the rest goes on
export async function askEvents() {
  for (const entry of WATCHES) {
    await ask(`listen to ${entry.type} ${entry.path}`, () => {
      events.watch(entry, handler => (entry.type === 'status' ? xapi.status.on(entry.path, handler) : xapi.event.on(entry.path, handler)));
      return 'listening';
    });
  }
}
