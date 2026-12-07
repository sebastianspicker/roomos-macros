//Grace period for a lost HDMI signal and what happens when it does not come back
import xapi from 'xapi';
import { config } from './config.js';
import { state } from './state.js';
import { currentPresentationSource, stopUsbMode, setUsbSelfview } from './usbMode.js';
import { showMissingSourceAlert } from './ui.js';
import { sleep, attempt, configNode, queueTransition, withTimeout } from './xapiUtils.js';

//*****[Source loss]***********************************/
//A short HDMI dropout (the laptop switching between mirror and extend, a loose adapter) should not end USB mode mid-meeting.
//The grace period is a chain of one second ticks; each tick restarts the presentation as soon as the signal is back
const TICK_MS = 1000;
const START_RETRY_TICKS = 3;  // a Presentation Start is sent at most once in this many ticks

const CALL_TIMEOUT_MS = 10000;  // an xAPI call of a tick that does not answer counts as no presentation / no signal
const ENABLE_CHECK_TICK_MS = 1500;  // a presentation that was started is checked after two of these (3 s)
const ENABLE_CHECK_TICKS = 2;

let lossWindow;  // { session, source, ticks, tick, lastStart, timer }

//True when a grace period was running
export function cancelSourceLossCheck() {
  if (lossWindow === undefined) {
    return false;
  }
  clearTimeout(lossWindow.timer);
  lossWindow = undefined;
  return true;
}

//The presentation is back after a dropout: the camera image is set again after it. Queued, so a Disable in between wins
export function restoreSelfviewAfterDropout(session = state.usbSession) {
  queueTransition('Setting the camera image again', async () => {
    if (state.usbActive && state.usbSession === session) {
      await setUsbSelfview();
    }
  });
}

export function handleSourceLoss(source) {
  const session = state.usbSession;
  //A further noSignal stop in the same session keeps the running deadline
  if (lossWindow !== undefined && lossWindow.session === session) {
    return;
  }
  cancelSourceLossCheck();
  const ticks = Math.floor(Number(config.sourceLossGracePeriod) || 0);
  if (ticks <= 0) {
    endUsbModeForMissingSource();
    return;
  }
  console.warn({ 'Message': `HDMI signal lost, USB mode ends unless it comes back within ${ticks} seconds`, 'Source': source });
  lossWindow = { session, source, ticks, tick: 0, lastStart: -Infinity, timer: undefined };
  scheduleTick(lossWindow);
}

function scheduleTick(loss) {
  loss.timer = setTimeout(() => {
    sourceLossTick(loss).catch((e) => {
      console.error({ 'Error': e, 'Message': 'Checking the HDMI signal failed', 'Associated_Function': 'sourceLossTick()' });
      if (lossWindow === loss) {
        lossWindow = undefined;
        if (state.usbActive && state.usbSession === loss.session) {
          endUsbModeForMissingSource();
        }
      }
    });
  }, TICK_MS);
}

//A call that fails or does not answer in time resolves undefined, so a hung call can never keep the window open
function bounded(description, task) {
  return attempt('sourceLossTick()', description, () => withTimeout(task(), CALL_TIMEOUT_MS, description));
}

//0 when no local presentation is running or it cannot be read in time
async function presentationSource() {
  const source = await bounded('Reading the presentation source', currentPresentationSource);
  return Number(source) || 0;
}

//Each xAPI call can take a moment, so every step first checks that USB mode was not disabled (or disabled and
//enabled again) and that the window was not cancelled by a started presentation
async function sourceLossTick(loss) {
  const current = () => lossWindow === loss && state.usbActive && state.usbSession === loss.session;
  const finish = () => {
    if (lossWindow === loss) {
      lossWindow = undefined;
    }
  };
  if (!current()) {
    finish();
    return;
  }
  loss.tick++;
  if (await presentationSource() !== 0) {
    console.log('HDMI presentation is back, USB mode continues');
    finish();
    restoreSelfviewAfterDropout(loss.session);
    return;
  }
  const connector = Number(loss.source) || Number(await bounded('Reading "Video Presentation DefaultSource"', () => configNode('Video Presentation DefaultSource').get()));
  const signal = connector
    ? await bounded(`Reading Video Input Connector ${connector} SignalState`,
      () => xapi.Status.Video.Input.Connector[connector].SignalState.get())
    : undefined;
  if (!current()) {
    finish();
    return;
  }
  let started = false;
  if (signal === 'OK' && loss.tick - loss.lastStart > START_RETRY_TICKS) {
    loss.lastStart = loss.tick;
    console.log(`HDMI signal is back on connector ${connector}, restarting the presentation`);
    started = await bounded('Presentation Start', () => xapi.Command.Presentation.Start({ ConnectorId: connector }).then(() => true));
    if (!current()) {
      finish();
      return;
    }
  }
  if (loss.tick < loss.ticks) {
    scheduleTick(loss);
    return;
  }
  //Last tick: a presentation started just now counts as back
  if (started && await presentationSource() !== 0) {
    console.log('HDMI presentation is back, USB mode continues');
    finish();
    restoreSelfviewAfterDropout(loss.session);
    return;
  }
  if (current()) {
    finish();
    endUsbModeForMissingSource();
  }
}

export function endUsbModeForMissingSource() {
  if (!state.usbActive) {
    return;
  }
  stopUsbMode();
  showMissingSourceAlert();
}

//A presentation stopped on purpose (e.g. from the web interface or another macro) ends USB mode without the
//missing source alert, unless a presentation is running again a second later. A stop whose source has no signal
//(the device may name another Cause than noSignal for it) gets the grace period of a dropout
export function checkStoppedPresentation(source) {
  const session = state.usbSession;
  queueTransition('Checking the stopped presentation', async () => {
    await sleep(1000);
    if (!state.usbActive || state.usbSession !== session) {
      return;
    }
    if (Number(await currentPresentationSource()) !== 0) {
      console.log('A presentation is running again, USB mode continues');
      return;
    }
    const connector = Number(source) || 0;
    const signal = connector
      ? await bounded(`Reading Video Input Connector ${connector} SignalState`, () => xapi.Status.Video.Input.Connector[connector].SignalState.get())
      : undefined;
    if (signal !== undefined && signal !== 'OK' && state.usbActive && state.usbSession === session) {
      handleSourceLoss(connector);
      return;
    }
    //Not awaited: it is queued after this check
    stopUsbMode();
  });
}

//USB mode was enabled and Presentation Start resolved. A device that never reports PresentationPreviewStopped
//(the share failed quietly) would otherwise stay in USB mode with nothing on the screen
export async function checkPresentationAfterEnable() {
  const session = state.usbSession;
  const current = () => state.usbActive && state.usbSession === session;
  try {
    for (let tick = 0; tick < ENABLE_CHECK_TICKS; tick++) {
      await sleep(ENABLE_CHECK_TICK_MS);
    }
    if (!current() || await presentationSource() !== 0 || !current()) {
      return;
    }
    const connector = Number(await bounded('Reading "Video Presentation DefaultSource"', () => configNode('Video Presentation DefaultSource').get()));
    if (current()) {
      console.warn({ 'Message': 'No presentation is running after USB mode was enabled', 'Source': connector });
      handleSourceLoss(connector || undefined);
    }
  } catch (e) {
    console.error({ 'Error': e, 'Message': 'Checking the started presentation failed', 'Associated_Function': 'checkPresentationAfterEnable()' });
  }
}
