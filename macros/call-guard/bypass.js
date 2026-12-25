//The bypass: a button that allows every call for a limited time after a fresh PIN. The time is counted in ticks of a timer (a clock
//that is set back cannot make it longer) and kept in memory only, so a restart of the macros ends it
import xapi from 'xapi';
import { attempt, withTimeout } from '../shared/xapi.js';
import { installPanel, removePanel, listPanelIds } from '../shared/panel.js';
import { createPinGate } from '../shared/pin.js';
import { listen, guarded } from '../shared/listen.js';
import { config } from './config.js';
import { PANEL_ID, PIN_FEEDBACK_ID, END_FEEDBACK_ID, COMMAND_TIMEOUT_MS, TICK_MS, LABEL_RETRY_MS, PROMPT_SECONDS } from './constants.js';
import { PANEL_ORDER } from '../shared/panelOrder.js';

//A button of an earlier configuration goes away
export async function removeStalePanel() {
  if ((await listPanelIds()).includes(PANEL_ID)) {
    await removePanel(PANEL_ID);
  }
}

//pin: the valid PIN of the configuration
export function createBypass({ pin, kit, widgets, storage, i18n, log }) {
  const gate = createPinGate({ feedbackId: PIN_FEEDBACK_ID, pin, t: i18n.t, log, storage });
  let active = false;
  let ticks = 0;
  let total = 0;        // the length of the bypass in ms
  let startWall = 0;    // Date.now() at the start and at the last tick: only used to notice a clock that moved
  let lastWall = 0;
  let timer;
  let labelTimer;
  let asking = false;
  let shown;            // the name the button has on the device, undefined when unknown

  const remainingMs = () => total - ticks * TICK_MS;
  //Over when the ticks are used up, when the clock moved forward past the length, or when it was set back by more than a tick
  const isActive = () => active && remainingMs() > 0 && Date.now() - startWall < total && Date.now() >= lastWall - TICK_MS;
  const minutesLeft = () => Math.max(1, Math.ceil(remainingMs() / 60000));

  function save() {
    return installPanel({
      id: PANEL_ID,
      xml: kit.panel({ id: PANEL_ID, name: i18n.t('panelName'), location: config.bypass.location, icon: 'Concierge', order: PANEL_ORDER.CALL_GUARD }),
      storage,
      log
    });
  }

  //ASSUMPTION, to verify on a device: UserInterface Extensions Panel Update takes Name and changes the label of the button
  //without saving the panel again. The name counts as shown only when the command worked; otherwise it is tried again
  async function showLabel(force) {
    const name = isActive() ? i18n.t('panelNameActive', { min: minutesLeft() }) : i18n.t('panelName');
    if (force) {
      shown = undefined;
    }
    if (name === shown) {
      return;
    }
    const done = await attempt('showLabel()', 'Changing the label of the button', () => withTimeout(
      xapi.Command.UserInterface.Extensions.Panel.Update({ PanelId: PANEL_ID, Name: name }), COMMAND_TIMEOUT_MS, 'Panel Update').then(() => true));
    if (done) {
      shown = name;
    } else if (labelTimer === undefined) {
      labelTimer = setTimeout(() => {
        labelTimer = undefined;
        guarded(log, 'Updating the button', () => showLabel(false))();
      }, LABEL_RETRY_MS);
    }
  }

  function end(why) {
    if (!active) {
      return;
    }
    active = false;
    clearTimeout(timer);
    timer = undefined;
    log.info({ 'Message': `The bypass ended: ${why}`, 'Associated_Function': 'end()' });
    showLabel(false);
  }

  function schedule() {
    timer = setTimeout(guarded(log, 'Counting the bypass', tick), TICK_MS);
  }

  function tick() {
    timer = undefined;
    if (!active) {
      return;
    }
    const now = Date.now();
    if (now < lastWall - TICK_MS) {
      end('the clock of the device was set back');
      return;
    }
    lastWall = now;
    ticks++;
    if (!isActive()) {
      end('the time is over');
      return;
    }
    showLabel(false);
    schedule();
  }

  function begin() {
    active = true;
    ticks = 0;
    total = config.bypass.minutes * 60000;
    startWall = Date.now();
    lastWall = startWall;
    log.info({ 'Message': `Every call is allowed for ${config.bypass.minutes} minutes`, 'Associated_Function': 'begin()' });
    clearTimeout(timer);
    showLabel(false);
    schedule();
  }

  //The time left, with a choice to end the bypass now
  function showLeft() {
    return attempt('showLeft()', 'Showing the time left', () => withTimeout(xapi.Command.UserInterface.Message.Prompt.Display({
      Title: i18n.t('panelName'),
      Text: i18n.t('bypassActiveText', { min: minutesLeft() }),
      FeedbackId: END_FEEDBACK_ID,
      'Option.1': i18n.t('close'),
      'Option.2': i18n.t('endNow'),
      Duration: PROMPT_SECONDS
    }), COMMAND_TIMEOUT_MS, 'Prompt Display'));
  }

  async function onTap() {
    if (isActive()) {
      await showLeft();
      return;
    }
    if (asking) {
      //Shows the PIN input again when another prompt took its place; the first request gets the answer
      gate.request({ fresh: true });
      return;
    }
    asking = true;
    try {
      //Always a fresh entry of the PIN
      if (await gate.request({ fresh: true })) {
        begin();
      }
    } finally {
      asking = false;
    }
  }

  //ASSUMPTION, to verify on a device: Event UserInterface Message Prompt Response has { FeedbackId, OptionId } (the number of the option)
  function onPrompt(event) {
    if (event && event.FeedbackId === END_FEEDBACK_ID && String(event.OptionId) === '2') {
      end('ended from the button');
    }
  }

  async function start() {
    widgets.onPanel(PANEL_ID, guarded(log, 'Handling the button', onTap));
    listen(xapi.Event, ['UserInterface', 'Message', 'Prompt', 'Response'], guarded(log, 'Handling the answer', onPrompt), log);
    listen(xapi.Status, ['Standby', 'State'], guarded(log, 'Ending the bypass at standby', (value) => {
      if (value === 'Standby' || value === 'EnteringStandby') {
        gate.lock();
        end('the device went to standby');
      }
    }), log);
    i18n.onChange(() => {
      save().then(() => showLabel(true)).catch((e) => log.error({ 'Error': e, 'Message': 'The button could not be updated after a language change', 'Associated_Function': 'start()' }));
    });
    await save();
    await showLabel(true);
  }

  return { start, isActive };
}
