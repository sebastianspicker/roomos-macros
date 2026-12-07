//Entry point: registers the event handlers and starts the macro
import xapi from 'xapi';
import { config } from './config.js';
import { PANEL_ENABLE, PANEL_DISABLE, PIN_FEEDBACK_ID } from './constants.js';
import { state } from './state.js';
import { init, failSafe, onNativePassthroughChange } from './lifecycle.js';
import { handleSourceLoss, cancelSourceLossCheck, checkStoppedPresentation, checkPresentationAfterEnable, restoreSelfviewAfterDropout } from './sourceLoss.js';
import { showMonitorsAutoAlert, updateLanguage } from './ui.js';
import { requestUsbMode, submitPin, stopUsbMode } from './usbMode.js';
import { getConfig } from './xapiUtils.js';

//enabling: the promise of startUsbMode(), or undefined when USB mode was not started.
//When the presentation could not be started, USB mode waits for the HDMI signal like after a dropout.
//When it was started, a moment later it is checked that it is running, so a device that never reports
//PresentationPreviewStopped still gets the grace period and the alert
function watchEnabling(enabling) {
  if (!enabling) {
    return;
  }
  enabling.then((shared) => {
    if (shared === false && state.usbActive) {
      handleSourceLoss();
    } else if (shared === true) {
      checkPresentationAfterEnable();
    }
  });
}

//*****[Events]***********************************/
xapi.Event.UserInterface.Extensions.Panel.Clicked.on(async (event) => {
  if (!state.ready) {
    return;
  }
  switch (event.PanelId) {
    case PANEL_ENABLE:
      if (await getConfig('Video Monitors', 'Panel Clicked') === 'Auto') {
        showMonitorsAutoAlert();
      } else {
        watchEnabling(requestUsbMode());
      }
      break;
    case PANEL_DISABLE:
      stopUsbMode({ stopPresentation: !config.continuousShare });
      break;
    default:
      break;
  }
});

xapi.Event.UserInterface.Message.TextInput.Response.on((event) => {
  if (event.FeedbackId !== PIN_FEEDBACK_ID || !state.ready) {
    return;
  }
  watchEnabling(submitPin(event.Text));
});

xapi.Status.Standby.State.on((value) => {
  if (value === 'Standby' && state.ready) {
    stopUsbMode();
  }
});

xapi.Event.PresentationPreviewStarted.on((event) => {
  state.activeSource = event.LocalSource;
  //Back after a dropout: the camera image is set again after the share
  if (cancelSourceLossCheck() && state.usbActive) {
    restoreSelfviewAfterDropout();
  }
  console.debug({ 'Message': 'Local presentation started', 'Source': event.LocalSource });
});

xapi.Event.PresentationPreviewStopped.on((event) => {
  if (state.firstTimeSetup) {
    return;
  }
  const source = event.LocalSource || state.activeSource;
  state.activeSource = 0;
  console.debug({
    'Message': event.Cause === 'noSignal'
      ? 'Local presentation stopped. USB Mode requires a source to be shared on screen for use.'
      : 'Local presentation stopped',
    'Cause': event.Cause
  });
  if (Date.now() < state.ownStopUntil) {
    state.ownStopUntil = 0;
    return;
  }
  //Only a stop while USB mode is on matters; pressing "Disable USB Mode" turns it off before stopping the presentation
  if (!state.ready || !state.usbActive) {
    return;
  }
  if (event.Cause === 'noSignal') {
    handleSourceLoss(source);
  } else {
    checkStoppedPresentation(source);
  }
});

//An unknown path must never stop init()
try {
  xapi.Config.Video.Output.HDMI.Passthrough.Allowed.on(onNativePassthroughChange);
} catch (e) {
  console.debug({ 'Message': 'Video Output HDMI Passthrough Allowed cannot be watched', 'Error': e });
}

xapi.Config.UserInterface.Language.on(() => {
  if (config.language !== 'auto') {
    return;
  }
  if (!state.ready) {
    //Applied by recoverUi() once the macro is ready
    state.languagePending = true;
    return;
  }
  updateLanguage();
});

init().catch((e) => failSafe('init', e));
