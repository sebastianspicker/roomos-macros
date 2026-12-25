//Section D: UI tests, only with config.active = true (a probe panel, a text input and Message Send; nothing else is changed)
import xapi from 'xapi';
import { attempt, failed, show, errorText } from '../shared/probe.js';
import { sleep } from '../shared/xapi.js';
import { say, ask } from './context.js';
import { events } from './events.js';

const PANEL_ID = 'prjPROBE_panel';
//A message that starts like the one that was sent (without the characters a device may drop) is the probe's own
const startOf = (text) => text.replace(/[^ -~]/g, '').slice(0, 24);
const MESSAGE_LENGTHS = [255, 256, 1024, 4096, 8192];

const PANEL_XML = '<Extensions><Version>1.11</Version><Panel><Order>99</Order><PanelId>prjPROBE_panel</PanelId>'
  + '<Location>HomeScreen</Location><Icon>Info</Icon><Name>Probe</Name><ActivityType>Custom</ActivityType>'
  + '<Page><Name>Probe</Name><Row><Name>Row</Name><Widget><WidgetId>prjPROBE_btn</WidgetId><Name>Probe</Name>'
  + '<Type>Button</Type><Options>size=2</Options></Widget></Row><PageId>prjPROBE_page</PageId><Options/></Page></Panel></Extensions>';

export async function askUi() {
  await ask('Command UserInterface Extensions Panel Save prjPROBE_panel', () => xapi.command('UserInterface Extensions Panel Save', { PanelId: PANEL_ID }, PANEL_XML));
  await ask('Command Panel Update {PanelId, Name, Color}', () => xapi.command('UserInterface Extensions Panel Update', { PanelId: PANEL_ID, Name: 'Probe', Color: '#1170CF' }));
  await ask('Command Panel Update {PanelId, Name}', () => xapi.command('UserInterface Extensions Panel Update', { PanelId: PANEL_ID, Name: 'Probe' }));
  const display = { FeedbackId: 'prjPROBE_ti', Title: 'Probe', Text: 'Type anything (not a real PIN) and confirm' };
  let shown = false;
  await ask('Command TextInput Display with Duration: 10', async () => {
    const result = await xapi.command('UserInterface Message TextInput Display', { ...display, Duration: 10 });
    shown = true;
    return result;
  });
  if (!shown) {
    await ask('Command TextInput Display without Duration (retry)', () => xapi.command('UserInterface Message TextInput Display', display));
  }

  //Subscribed first: which length comes back for each length sent. Other macros send messages too, so every text is kept until the
  //own one is looked for; the text of another macro is never logged
  let texts = [];
  try {
    const off = xapi.event.on('Message Send', event => {
      if (event && typeof event.Text === 'string') {
        texts.push(event.Text);
      }
    });
    events.track(off);
  } catch (e) {
    say(`Message Send listener: <unavailable: ${errorText(e)}>`);
  }
  const send = async (text, compare) => {
    texts = [];
    let resolved = true;
    let error;
    try {
      await xapi.command('Message Send', { Text: text });
    } catch (e) {
      resolved = false;
      error = errorText(e);
    }
    await sleep(1000);
    //The own text may arrive cut or changed: it still begins like the one that was sent
    const own = texts.find((entry) => entry === text) || texts.find((entry) => startOf(entry) === startOf(text));
    const result = { sent: text.length, resolved, error, receivedLength: own === undefined ? null : own.length };
    if (compare) {
      result.unchanged = own === text;
      if (!result.unchanged) {
        result.received = own === undefined ? null : own; //the probe's own test text
      }
    }
    return result;
  };
  for (const length of MESSAGE_LENGTHS) {
    await ask(`Command Message Send with ${length} characters`, () => send('x'.repeat(length), false));
  }
  //The bus sends JSON.stringify of an envelope: quotes, braces, a backslash and non-ASCII text must arrive as sent
  const envelope = JSON.stringify({ v: 1, from: 'Collection_Probe', topic: 'probe/check', data: { text: 'quote " brace { } backslash \\ end' } });
  await ask('Command Message Send with a JSON envelope', () => send(envelope, true));
  await ask('Command Message Send with umlauts', () => send('Grüße: äöü ÄÖÜ ß € …', true));
}

//Called at the start of every run: a probe panel that an earlier run left behind (it was restarted or deactivated before its event
//window ended) is removed. Nothing is logged and nothing is sent when there is none
export async function removeLeftoverPanel() {
  const listed = await attempt(() => xapi.command('UserInterface Extensions List'));
  if (failed(listed) || !JSON.stringify(listed.value).includes(`"${PANEL_ID}"`)) {
    return;
  }
  const result = await attempt(() => xapi.command('UserInterface Extensions Panel Remove', { PanelId: PANEL_ID }));
  say(`Panel Remove ${PANEL_ID} (left by an earlier run): ${failed(result) ? show(result) : 'ok'}`);
}

//Called at the end of the event window
export async function removePanel() {
  const result = await attempt(() => xapi.command('UserInterface Extensions Panel Remove', { PanelId: PANEL_ID }));
  say(`Panel Remove ${PANEL_ID}: ${failed(result) ? show(result) : 'ok'}`);
}
