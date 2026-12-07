//Entry point: the read-only Collection_Probe (questions in sections A to G, then the events of the window)
import { config } from './config.js';
import { errorText } from '../shared/probe.js';
import { probe, say } from './context.js';
import { askDocs } from './docs.js';
import { askCameras, askImageTuning, askSettingsPro, askTime, askMeetings, askHealth, askMacros, askPanels } from './reads.js';
import { askEvents, events } from './events.js';
import { askUi, removePanel, removeLeftoverPanel } from './ui.js';
import { askLate } from './late.js';
import { askAssumptions } from './assumptions.js';
import { askRound2 } from './round2.js';

async function run() {
  say(`Start ${new Date().toISOString()} active=${config.active} eventMinutes=${config.eventMinutes} maxEventsPerKind=${config.maxEventsPerKind}`);
  await removeLeftoverPanel();
  await askDocs();
  await askCameras();
  await askImageTuning();
  await askSettingsPro();
  await askTime();
  await askMeetings();
  await askHealth();
  await askMacros();
  await askPanels();
  //The listeners start with askEvents(); the window must end even when a later section throws
  try {
    await askEvents();
    if (config.active === true) {
      await askUi();
    }
    await askLate();
    await askAssumptions();
    await askRound2();
    probe.summary();
  } finally {
    events.endAfter(config.eventMinutes, config.active ? removePanel : undefined);
  }
  say('Done');
}

run().catch(e => say(`Failed: ${errorText(e)}`));
