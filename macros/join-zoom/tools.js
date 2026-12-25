//The Zoom controls: the DTMF panel while a Zoom call is connected, and clearing the call history after it
import xapi from 'xapi';
import { attempt, sleep, withTimeout } from '../shared/xapi.js';
import { installPanel, removePanel, listPanelIds } from '../shared/panel.js';
import { config } from './config.js';
import {
  PANEL_TOOLS, TOOLS, TOOL_PAGES, toolWidgetId, SOFTEN_GAP_MS, COMMAND_TIMEOUT_MS, FB, END_MEETING_SECONDS
} from './constants.js';
import { PANEL_ORDER } from '../shared/panelOrder.js';

const PAGE_TEXTS = { host: 'toolsPageHost', general: 'toolsPageGeneral', video: 'toolsPageVideo' };

export function createTools({ join, rules, dialer, history, kit, widgets, storage, i18n, log }) {
  const t = i18n.t;
  //Connected calls of a Zoom domain: call id -> { host }; the buttons act on the call that connected last
  const zoomCalls = new Map();
  let current;
  //The open question before the meeting ends: { call, code }
  let asked;
  //Installing and removing the panel run one at a time
  let chain = Promise.resolve();

  //*****[Panel]**************************/
  function toolWidget(tool) {
    const id = toolWidgetId(tool.name);
    if (tool.icon) {
      return kit.iconButton({ id, icon: tool.icon, size: tool.size });
    }
    if (tool.label) {
      return kit.text({ id, text: t(tool.label), size: tool.size, align: 'center' });
    }
    return kit.button({ id, text: t(tool.text), size: tool.size });
  }

  //Neighbours with the same row key share a row
  function rowsOf(tools) {
    const groups = [];
    for (const tool of tools) {
      const last = groups[groups.length - 1];
      if (tool.row !== undefined && last && last.row === tool.row) {
        last.tools.push(tool);
      } else {
        groups.push({ row: tool.row, tools: [tool] });
      }
    }
    return groups.map((group) => kit.row({ widgets: group.tools.map(toolWidget) }));
  }

  function buildXml(host) {
    const role = host ? 'host' : 'participant';
    const shown = TOOLS.filter((tool) => tool.only === undefined || tool.only === role);
    const pages = Object.keys(PAGE_TEXTS).map((page) => {
      const tools = shown.filter((tool) => tool.page === page);
      return tools.length === 0 ? '' : kit.page({ id: TOOL_PAGES[page], name: t(PAGE_TEXTS[page]), rows: rowsOf(tools) });
    });
    return kit.panel({ id: PANEL_TOOLS, name: t('toolsPanelName'), location: 'CallControls', icon: 'Sliders', order: PANEL_ORDER.ZOOM_TOOLS, pages });
  }

  function queue(task, what) {
    chain = chain.then(task).catch((e) => {
      log.error({ 'Error': e, 'Message': `${what} failed`, 'Associated_Function': 'createTools()' });
    });
    return chain;
  }

  function show() {
    return queue(async () => {
      const entry = zoomCalls.get(current);
      if (!entry) {
        return;
      }
      const result = await installPanel({ id: PANEL_TOOLS, xml: buildXml(entry.host), storage, log });
      if (result.saved) {
        widgets.reset();
      }
    }, 'Saving the panel of the Zoom controls');
  }

  function hide() {
    return queue(async () => {
      if (zoomCalls.size === 0 && await removePanel(PANEL_TOOLS)) {
        widgets.reset();
      }
    }, 'Removing the panel of the Zoom controls');
  }

  //*****[DTMF]***************************/
  //ASSUMPTION, to verify on a device: Audio Sound Play { Sound: 'KeyTone' } exists, Status Audio Volume is the volume (0 to 100) as a number
  //or text and Audio Volume Set { Level } takes a whole number from 0 to 100
  const playKeyTone = () => attempt('playKeyTone()', 'Playing the key tone', () => withTimeout(
    xapi.Command.Audio.Sound.Play({ Sound: 'KeyTone' }), COMMAND_TIMEOUT_MS, 'Audio Sound Play'));

  //Lowers the volume to config.softenVolume (when that is lower than the volume now) and gives back what to restore
  async function lowerVolume() {
    const volume = Number(await withTimeout(xapi.Status.Audio.Volume.get(), COMMAND_TIMEOUT_MS, 'Status Audio Volume'));
    if (!Number.isFinite(volume) || config.softenVolume >= volume) {
      return undefined;
    }
    await sleep(SOFTEN_GAP_MS);
    await withTimeout(xapi.Command.Audio.Volume.Set({ Level: config.softenVolume }), COMMAND_TIMEOUT_MS, 'Audio Volume Set');
    await sleep(SOFTEN_GAP_MS);
    return { restore: volume };
  }

  async function restoreVolume(context) {
    if (context && context.restore !== undefined) {
      await sleep(SOFTEN_GAP_MS);
      await withTimeout(xapi.Command.Audio.Volume.Set({ Level: context.restore }), COMMAND_TIMEOUT_MS, 'Audio Volume Set');
    }
  }

  //Sends '*' + code to the call that connected last, as config.dtmfFeedback says
  function sendCode(code) {
    if (current === undefined) {
      return Promise.resolve(false);
    }
    const sequence = `*${code}`;
    switch (config.dtmfFeedback) {
      case 'On':
        return join.sendDtmf(current, sequence);
      case 'Tone':
        return join.sendDtmf(current, sequence, { feedback: 'Silent', before: playKeyTone });
      case 'Soften':
        return join.sendDtmf(current, sequence, { before: lowerVolume, after: restoreVolume });
      default:
        return join.sendDtmf(current, sequence, { feedback: 'Silent' });
    }
  }

  //Ending the meeting for everybody cannot be undone, so it is asked for; the first option keeps the meeting
  async function askEnd(code) {
    const call = current;
    if (call === undefined) {
      return;
    }
    const shown = await attempt('askEnd()', 'Asking before the meeting ends', () => withTimeout(xapi.Command.UserInterface.Message.Prompt.Display({
      Title: t('endMeetingTitle'),
      Text: t('endMeetingText'),
      FeedbackId: FB.endMeeting,
      Duration: END_MEETING_SECONDS,
      'Option.1': t('endMeetingKeep'),
      'Option.2': t('endMeetingEnd')
    }), COMMAND_TIMEOUT_MS, 'Prompt Display').then(() => true));
    asked = shown ? { call, code } : undefined;
  }

  function onChoice(feedbackId, optionId) {
    if (feedbackId !== FB.endMeeting) {
      return undefined;
    }
    const question = asked;
    asked = undefined;
    //Only for the call that was asked about
    return question && String(optionId) === '2' && question.call === current ? sendCode(question.code) : undefined;
  }

  //*****[Calls]**************************/
  function onConnected(call) {
    //The newest entry of the history now: the entry of this call is written after the call ended
    const before = config.clearCallHistory ? history.newest() : undefined;
    zoomCalls.set(call.callId, { host: dialer.isHostCall(call.callId) || rules.hasHostKeyForm(call.remoteNumber), before, address: call.remoteNumber });
    current = call.callId;
    log.info(`A Zoom call connected as ${zoomCalls.get(call.callId).host ? 'host' : 'participant'}`);
    if (config.dtmfTools) {
      show();
    }
  }

  function onDisconnected(call) {
    const ended = zoomCalls.get(call.callId);
    zoomCalls.delete(call.callId);
    if (current === call.callId) {
      current = [...zoomCalls.keys()].pop();
    }
    if (config.dtmfTools) {
      //Another Zoom call may still run, perhaps in another role: the panel is built for it
      if (zoomCalls.size === 0) {
        hide();
      } else {
        show();
      }
    }
    if (config.clearCallHistory) {
      Promise.resolve(ended && ended.before).then((before) => history.clear(before, ended ? ended.address : call.remoteNumber));
    }
  }

  async function start() {
    for (const tool of TOOLS) {
      if (tool.code !== undefined) {
        widgets.on(toolWidgetId(tool.name), (event) => {
          if (event.Type !== 'released') {
            return undefined;
          }
          return tool.confirm ? askEnd(tool.code) : sendCode(tool.code);
        });
      }
    }
    join.watchCalls({ match: (number, callId) => rules.isZoom(number) || dialer.isOwnCall(callId), onConnected, onDisconnected });
    await join.refresh();
    await chain;
    //A panel from an earlier run (the macro restarted during a call that is over now) has no call behind it
    if (zoomCalls.size === 0 && (await listPanelIds()).includes(PANEL_TOOLS)) {
      await hide();
    }
  }

  return { start, onChoice };
}
