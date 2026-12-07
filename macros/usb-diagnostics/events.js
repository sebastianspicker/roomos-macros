//Events and status changes of the test: bounded by config.maxEventsPerKind and config.eventMinutes
import xapi from 'xapi';
import { createEvents, errorText } from '../shared/probe.js';
import { config } from './config.js';
import { probe, log } from './context.js';

//type: 'event' or 'status'; word: the word in front of the time in the line
const WATCHES = [
  { kind: 'PresentationPreviewStarted', type: 'event', path: 'PresentationPreviewStarted', word: 'Event' },
  { kind: 'PresentationPreviewStopped', type: 'event', path: 'PresentationPreviewStopped', word: 'Event' },
  { kind: 'Panel Clicked', type: 'event', path: 'UserInterface Extensions Panel Clicked', word: 'Event' },
  { kind: 'Standby State', type: 'status', path: 'Standby State', word: 'Status' },
  { kind: 'Video Input Connector', type: 'status', path: 'Video Input Connector', word: 'Status' },
  { kind: 'Audio Microphones Mute', type: 'status', path: 'Audio Microphones Mute', word: 'Status' },
  { kind: 'Conference DoNotDisturb', type: 'status', path: 'Conference DoNotDisturb', word: 'Status' },
  { kind: 'Video Selfview', type: 'status', path: 'Video Selfview', word: 'Status' }
];

export function watchEvents() {
  const events = createEvents(probe, { maxPerKind: config.maxEventsPerKind });
  for (const entry of WATCHES) {
    try {
      events.watch(entry, handler => (entry.type === 'status' ? xapi.status.on(entry.path, handler) : xapi.event.on(entry.path, handler)));
    } catch (e) {
      log(`${entry.word} ${entry.kind}`, `<unavailable: ${errorText(e)}>`);
    }
  }
  log('Events', 'watching presentation, panel, standby, input, mute, DND and selfview changes');
  events.endAfter(config.eventMinutes);
}
