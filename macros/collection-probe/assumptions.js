//Section F: what the assumptions noted in macros/ still assume after sections A to E (docs/collection-probe.md, table "Assumption to Q-id").
//Last, so the ids of A to E stay as documented. Only reads: documentation, status, configuration and CallHistory Get (the answer is
//logged as a shape, never its values). Nothing here changes the device.
import xapi from 'xapi';
import { shape, pick } from '../shared/probe.js';
import { ask, askConfig, askStatus, askEach, status } from './context.js';

//Commands of which only the documentation is read (the commands themselves are never sent)
const DOC_COMMANDS = ['Standby Activate', 'SystemUnit Boot'];
const DOC_COMMANDS_LATE = ['UserInterface WebView Display', 'Audio Volume Set', 'Macros Macro Activate', 'Macros Macro Deactivate'];

export async function askAssumptions() {
  //Scheduler: 'Standby' in standby, 'Halfwake' or 'Off' otherwise
  await askStatus('Standby State');
  for (const path of DOC_COMMANDS) {
    await ask(`doc Command ${path}`, () => xapi.doc(`Command ${path}`));
  }
  //Join engine: the list of calls (one object for a single call) and its fields; the status is missing without a call
  await ask('Status Call (shape)', async () => shape(await status('Call')));
  //Bookings: the events the regular look is backed up with
  await askEach('doc Event Bookings Updated|Start|End', ['Event Bookings Updated', 'Event Bookings Start', 'Event Bookings End'], path => xapi.doc(path));
  //Join_Zoom, Quick_Help: the history entry of the latest call (shape only: the number is never logged)
  await ask('Command CallHistory Get {Limit: 1} (shape)', async () => shape(await xapi.command('CallHistory Get', { Limit: 1 })));
  for (const path of DOC_COMMANDS_LATE) {
    await ask(`doc Command ${path}`, () => xapi.doc(`Command ${path}`));
  }
  //Quick_Help: the web view needs WebEngine Mode not Off
  await askConfig('WebEngine Mode');
  //Join_Zoom (dual screen), Health_Monitor (inputs that differ): 'True' / 'False' or 'Connected' / 'Disconnected'
  await ask('Status Video Output Connector (id, Connected)', async () => pick(await status('Video Output Connector'), ['id', 'Connected']));
  await ask('Status Video Input Connector (id, Connected, SignalState)', async () => pick(await status('Video Input Connector'), ['id', 'Connected', 'SignalState']));
  //Join_Zoom: the volume as a number or text
  await askStatus('Audio Volume');
}
