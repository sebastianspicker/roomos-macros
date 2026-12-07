//What Camera_Control and Room_Control share: the SpeakerTrack check and the camera commands
import xapi from 'xapi';
import { attempt, withTimeout } from './xapi.js';
import { runCommand, showAlert } from './common.js';

//SpeakerTrack is usable when the device says it is available; only when that cannot be read, when the command exists
export function createSupported(caps, snapshot) {
  const supported = { speakerTrack: false };
  let commandExists = false;
  //Resolves true when speakerTrack changed
  function update() {
    const available = snapshot().speakerTrackAvailable;
    const next = available === undefined ? commandExists : available;
    const changed = next !== supported.speakerTrack;
    supported.speakerTrack = next;
    return changed;
  }
  async function init() {
    if (snapshot().speakerTrackAvailable === undefined) {
      commandExists = await caps.hasCommand('Cameras SpeakerTrack Activate', { fallback: false });
    }
    update();
  }
  return { supported, init, update };
}

//Commands that resolve true when they worked; a failure is logged under context and resolves false
export function createCameraCommands(context, timeoutMs) {
  const run = (description, task) => runCommand(description, task, { context, timeoutMs });
  return {
    run,
    //The presets of the panel carry the id as text, so it is made a number
    activatePreset: (presetId) => run('Camera Preset Activate', () => xapi.Command.Camera.Preset.Activate({ PresetId: Number(presetId) })),
    //The camera presets as [{ PresetId, Name }]; undefined when the list cannot be read
    listPresets: () => attempt(context, 'Camera Preset List', async () => {
      const answer = await withTimeout(xapi.Command.Camera.Preset.List(), timeoutMs, 'Camera Preset List');
      return [].concat((answer && answer.Preset) || []);
    }),
    setSpeakerTrack: (on) => (on
      ? run('Cameras SpeakerTrack Activate', () => xapi.Command.Cameras.SpeakerTrack.Activate())
      : run('Cameras SpeakerTrack Deactivate', () => xapi.Command.Cameras.SpeakerTrack.Deactivate())),
    showAlert: (title, text, seconds) => showAlert(title, text, seconds, context, 'Alert Display')
  };
}
