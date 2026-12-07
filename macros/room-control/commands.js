//The xAPI commands of Room_Control. Each resolves true when the command worked; a failure is logged and resolves false
import xapi from 'xapi';
import { withTimeout } from '../shared/xapi.js';
import { createCameraCommands } from '../shared/camera.js';
import { config } from './config.js';
import { COMMAND_TIMEOUT_MS } from './constants.js';

const shared = createCameraCommands('Room_Control', COMMAND_TIMEOUT_MS);
const { run } = shared;
export const { activatePreset, listPresets, setSpeakerTrack, showAlert } = shared;

export const setVolume = (level) => run('Audio Volume Set', () => xapi.Command.Audio.Volume.Set({ Level: level }));

//mode: 'off' | 'pip' | 'fullscreen'
export const setSelfview = (mode) => run('Video Selfview Set', () => xapi.Command.Video.Selfview.Set({
  Mode: mode === 'off' ? 'Off' : 'On',
  FullscreenMode: mode === 'fullscreen' ? 'On' : 'Off'
}));

//mode: 'awake' | 'halfwake' | 'standby'
export function setStandby(mode) {
  if (mode === 'awake') {
    return run('Standby Deactivate', () => xapi.Command.Standby.Deactivate());
  }
  if (mode === 'halfwake') {
    return run('Standby Halfwake', () => xapi.Command.Standby.Halfwake());
  }
  return run('Standby Activate', () => xapi.Command.Standby.Activate());
}

//Do Not Disturb ends by itself after config.doNotDisturbMinutes
export const setDoNotDisturb = (on) => (on
  ? run('Conference DoNotDisturb Activate', () => xapi.Command.Conference.DoNotDisturb.Activate({ Timeout: config.doNotDisturbMinutes }))
  : run('Conference DoNotDisturb Deactivate', () => xapi.Command.Conference.DoNotDisturb.Deactivate()));

//Starts the presentation of a connector. sendToRemote: also to the far end of a call, else on this screen only
//ASSUMPTION, to verify on a device: Presentation Start takes SendingMode 'LocalRemote' (local and remote) and 'LocalOnly'
export const startPresentation = (connector, sendToRemote) => run('Presentation Start', () => xapi.Command.Presentation.Start({
  ConnectorId: connector,
  SendingMode: sendToRemote ? 'LocalRemote' : 'LocalOnly'
}));

export const stopPresentation = () => run('Presentation Stop', () => xapi.Command.Presentation.Stop());

//Resolves true when Status Standby State is 'Off' (now or within timeoutMs), else false
export function waitUntilAwake(timeoutMs) {
  return new Promise((resolve) => {
    let done = false;
    let off;
    const finish = (awake) => {
      if (done) {
        return;
      }
      done = true;
      clearTimeout(timer);
      if (typeof off === 'function') {
        off();
      }
      resolve(awake);
    };
    const timer = setTimeout(() => finish(false), timeoutMs);
    try {
      off = xapi.Status.Standby.State.on((value) => {
        if (value === 'Off') {
          finish(true);
        }
      });
      if (done && typeof off === 'function') {
        off();
      }
      withTimeout(xapi.Status.Standby.State.get(), COMMAND_TIMEOUT_MS, 'Status Standby State').then((value) => {
        if (value === 'Off') {
          finish(true);
        }
      }, () => { });
    } catch {
      finish(false);
    }
  });
}
