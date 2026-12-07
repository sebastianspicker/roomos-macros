//Section E, added later (Room_Reset, Join_Zoom, Macro_Manager); after sections A to D, so their ids stay as documented
import xapi from 'xapi';
import { ask, askStatus } from './context.js';

const LATE_COMMAND_DOCS = [
  'Presentation Stop',
  'UserInterface WebView Clear',
  'CallHistory Get',
  'CallHistory DeleteEntry',
  'CallHistory DeleteAll',
  'Audio Sound Play'
];

export async function askLate() {
  //NumberOfActiveCalls and NumberOfInProgressCalls (is a call that is dialling or ringing counted?)
  await askStatus('SystemUnit State');
  await ask('doc Status SystemUnit State NumberOfInProgressCalls', () => xapi.doc('Status SystemUnit State NumberOfInProgressCalls'));
  //What Conference Presentation shows with nothing shared (LocalInstance empty?)
  await askStatus('Conference Presentation');
  for (const path of LATE_COMMAND_DOCS) {
    await ask(`doc Command ${path}`, () => xapi.doc(`Command ${path}`));
  }
  //Macro_Manager: the shape of the answer (logged as returned; it holds no macro content)
  await ask('Command Macros Runtime Status', () => xapi.command('Macros Runtime Status'));
}
