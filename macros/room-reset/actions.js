//The steps of a reset. They run in a fixed order, each through attempt() with a timeout, so one failure does not stop the rest.
//A step is skipped when the device has no such command or status (capability probes) or when nothing needs to be done
import xapi from 'xapi';
import { attempt, withTimeout } from '../shared/xapi.js';
import { isSharing } from '../shared/common.js';
import { createCapabilities } from '../shared/capabilities.js';
import { config } from './config.js';
import { COMMAND_TIMEOUT_MS } from './constants.js';

//ASSUMPTION, to verify on a device (isSharing, shared/common.js): Status Conference Presentation LocalInstance is an empty list when nothing is shared
//and a list (or object) with the instance otherwise

//ASSUMPTION, to verify on a device: Status RoomAnalytics PeoplePresence is 'Yes' while somebody is in the room (it needs RoomAnalytics
//PeoplePresenceDetector: On); anything else, also a status that cannot be read, does not count as somebody
async function someoneIsHere() {
  try {
    return await withTimeout(xapi.Status.RoomAnalytics.PeoplePresence.get(), COMMAND_TIMEOUT_MS, 'Status RoomAnalytics PeoplePresence') === 'Yes';
  } catch {
    return false;
  }
}

//key: the option in config.actions; name: the short name in the log and in the message room-reset/done;
//command/status: what the device must have; needed(value): whether the status asks for the step;
//fallback: whether a command counts when xapi.doc is missing (a command that clears something needs a positive answer);
//enabled(): an extra condition on top of the option (the options with a value); keepFor(trigger): resolves true when this trigger must
//leave it alone
const STEPS = [
  {
    key: 'stopPresentation', name: 'presentation', command: 'Presentation Stop',
    status: 'Conference Presentation LocalInstance', needed: isSharing,
    //ASSUMPTION, to verify on a device: Presentation Stop without arguments stops every local presentation
    call: () => xapi.Command.Presentation.Stop(),
    //A guest call that ends must not take the slides away from a lecture that goes on in the room
    keepFor: (trigger) => (trigger === 'callEnded' || trigger === 'bookingEnded') && someoneIsHere()
  },
  {
    key: 'selfviewOff', name: 'selfview', command: 'Video Selfview Set',
    status: 'Video Selfview Mode', needed: (value) => value === 'On',
    call: () => xapi.Command.Video.Selfview.Set({ Mode: 'Off' })
  },
  {
    key: 'unmuteMainVideo', name: 'video', command: 'Video Input MainVideo Unmute',
    status: 'Video Input MainVideoMute', needed: (value) => value === 'On',
    call: () => xapi.Command.Video.Input.MainVideo.Unmute()
  },
  {
    key: 'cameraPreset', name: 'camera', command: 'Camera Preset Activate',
    //There is no cheap way to see whether the camera is at the preset: it is activated every time
    call: () => xapi.Command.Camera.Preset.Activate({ PresetId: config.actions.cameraPreset }),
    enabled: () => config.actions.cameraPreset !== null
  },
  {
    key: 'volume', name: 'volume', command: 'Audio Volume Set',
    status: 'Audio Volume', needed: (value) => Number(value) !== config.actions.volume,
    call: () => xapi.Command.Audio.Volume.Set({ Level: config.actions.volume }),
    enabled: () => config.actions.volume !== null
  },
  {
    key: 'unmuteMicrophones', name: 'mics', command: 'Audio Microphones Unmute',
    status: 'Audio Microphones Mute', needed: (value) => value === 'On',
    call: () => xapi.Command.Audio.Microphones.Unmute()
  },
  {
    key: 'doNotDisturbOff', name: 'dnd', command: 'Conference DoNotDisturb Deactivate',
    status: 'Conference DoNotDisturb', needed: (value) => value === 'Active',
    call: () => xapi.Command.Conference.DoNotDisturb.Deactivate()
  },
  {
    key: 'clearWebViews', name: 'webviews', command: 'UserInterface WebView Clear', fallback: false,
    //ASSUMPTION, to verify on a device: UserInterface WebView Clear exists, needs no argument and clears the web views
    call: () => xapi.Command.UserInterface.WebView.Clear()
  },
  {
    key: 'deleteCallHistory', name: 'history', command: 'CallHistory DeleteAll', fallback: false,
    //ASSUMPTION, to verify on a device: CallHistory DeleteAll needs no argument and deletes the whole history
    call: () => xapi.Command.CallHistory.DeleteAll()
  }
];

//The step is on when its option is true, or when it is an option with a value that is set
const isOn = (step) => (step.enabled !== undefined ? step.enabled() : config.actions[step.key] === true);

export function createActions({ log }) {
  const caps = createCapabilities();

  //A probe that is not definitive (a timeout) does not block the step: a failing command is only logged
  const usable = (probe) => probe.then((result) => result.value || !result.definitive, () => true);

  //'done', 'skipped', 'kept' (skipped because of keepFor) or 'failed'
  async function perform(step, trigger) {
    if (!await usable(caps.probeCommand(step.command, { fallback: step.fallback !== false }))) {
      return 'skipped';
    }
    if (step.status) {
      if (!await usable(caps.probeStatus(step.status))) {
        return 'skipped';
      }
      const value = await attempt('perform()', `Reading Status ${step.status}`, () => withTimeout(xapi.status.get(step.status), COMMAND_TIMEOUT_MS, `Status ${step.status}`));
      if (value === undefined || !step.needed(value)) {
        return 'skipped';
      }
    }
    if (step.keepFor && await step.keepFor(trigger)) {
      log.info(`The step "${step.name}" is left out: somebody is in the room (${trigger})`);
      return 'kept';
    }
    const ok = await attempt('perform()', step.command, async () => {
      await withTimeout(Promise.resolve().then(step.call), COMMAND_TIMEOUT_MS, step.command);
      return true;
    });
    return ok ? 'done' : 'failed';
  }

  //Resolves { done, skipped, failed, kept }: the names of the steps by outcome. A step that is switched off is in none of them; kept: some
  //step was left out because of the trigger, another trigger would run it
  //proceed() is asked before each step; when it resolves false the remaining steps are not run
  //trigger: what started the reset
  async function run({ trigger, proceed = () => Promise.resolve(true) } = {}) {
    const result = { done: [], skipped: [], failed: [], kept: false };
    for (const step of STEPS) {
      if (!isOn(step)) {
        continue;
      }
      if (!await proceed()) {
        break;
      }
      try {
        const outcome = await perform(step, trigger);
        result.kept = result.kept || outcome === 'kept';
        result[outcome === 'kept' ? 'skipped' : outcome].push(step.name);
      } catch (e) {
        log.error({ 'Error': e, 'Message': `The step "${step.name}" failed`, 'Associated_Function': 'run()' });
        result.failed.push(step.name);
      }
    }
    return result;
  }

  return { run };
}
