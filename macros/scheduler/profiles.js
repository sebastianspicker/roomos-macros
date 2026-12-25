//Timed configuration profiles. At the start every profile is checked against the device (the paths exist, the values are in
//their value space); a profile that is not valid is left out. A profile writes only the values that differ and never touches
//a path of the denylist
import { configNode, withTimeout } from '../shared/xapi.js';
import { createCapabilities } from '../shared/capabilities.js';
import { config } from './config.js';
import { COMMAND_TIMEOUT_MS, RETRY_MS } from './constants.js';
import { createRetrier } from './retry.js';
import { isDenied } from './validate.js';

//True when the value space is known and the value is not in it
function outsideSpace(space, value) {
  if (space === undefined) {
    return false;
  }
  if (space.type === 'Literal') {
    return !space.values.includes(String(value));
  }
  const number = Number(value);
  return typeof value === 'boolean' || String(value).trim() === '' || !Number.isInteger(number) || number < space.min || number > space.max;
}

//The settings USB mode changes for its session: a profile that sets one of them waits while USB mode is active, also with
//onlyWhenIdle: false or idle.noUsbMode: false
const USB_MODE_PATH = /^(UserInterface Features HideAll|Video Monitors|Video Output Connector|Audio Output (Line|HDMI))\b/i;

export function createProfiles({ idle, peers, scheduler, record, caps = createCapabilities(), log }) {
  //The settings of a profile that the device does not reject, or undefined (with the warning) when the profile is not valid
  async function checkDevice(profile) {
    for (const path of Object.keys(profile.set)) {
      const probe = await caps.probeConfig(path);
      if (!probe.value && probe.definitive) {
        log.warn({ 'Message': `profile "${profile.name}" is ignored: Configuration ${path} does not exist on this device`, 'Associated_Function': 'checkDevice()' });
        return false;
      }
      if (outsideSpace(await caps.valueSpace(path), profile.set[path])) {
        log.warn({ 'Message': `profile "${profile.name}" is ignored: the value for ${path} is outside the values the device accepts`, 'Associated_Function': 'checkDevice()' });
        return false;
      }
    }
    return true;
  }

  async function currentValue(path) {
    try {
      return await withTimeout(configNode(path).get(), COMMAND_TIMEOUT_MS, `Configuration ${path}`);
    } catch {
      return undefined;
    }
  }

  //Path (lower case) -> the number of the last profile that set it. A profile that waited for an idle room must not put back what a later
  //one set meanwhile; a later one that is still waiting (or was skipped) holds nothing back
  const owner = new Map();
  let sequence = 0;
  let applying = Promise.resolve();
  const pathKey = (path) => path.trim().replace(/\s+/g, ' ').toLowerCase();

  //turn: the number of this run of the profile. Writes the values that differ; resolves the number of values changed. A value that cannot be written is logged by its path
  async function apply(profile, turn) {
    let changed = 0;
    let failed = 0;
    let replaced = 0;
    for (const path of Object.keys(profile.set)) {
      if ((owner.get(pathKey(path)) || 0) > turn) {
        replaced++;
        continue;
      }
      owner.set(pathKey(path), turn);
      //Checked again right before the write
      if (isDenied(path)) {
        log.error({ 'Message': `Configuration ${path} is refused, a profile may not change it`, 'Associated_Function': 'apply()' });
        failed++;
        continue;
      }
      const value = profile.set[path];
      const current = await currentValue(path);
      if (current !== undefined && String(current) === String(value)) {
        continue;
      }
      try {
        await withTimeout(configNode(path).set(value), COMMAND_TIMEOUT_MS, `Configuration ${path}`);
        changed++;
      } catch (e) {
        failed++;
        log.warn({ 'Error': e, 'Message': `Configuration ${path} could not be set`, 'Associated_Function': 'apply()' });
      }
    }
    return { changed, failed, replaced };
  }

  async function run(profile, turn) {
    if (profile.onlyWhenIdle) {
      const reason = await idle.check();
      if (reason !== undefined) {
        return reason;
      }
    }
    if (peers && Object.keys(profile.set).some((path) => USB_MODE_PATH.test(path))) {
      //Asked again right before: a message that said it is off may not have come from the USB mode macro
      await peers.refresh();
      if (peers.usbModeActive()) {
        return 'USB mode is active and the profile changes a setting of USB mode';
      }
    }
    //One profile after the other: a write that is under way must not land after the one of a later profile
    const applied = applying.then(() => apply(profile, turn));
    applying = applied.catch(() => {});
    const { changed, failed, replaced } = await applied;
    const notes = `${failed > 0 ? `, ${failed} failed` : ''}${replaced > 0 ? `, ${replaced} left to a later profile` : ''}`;
    log.info(`Profile "${profile.name}" applied: ${changed} value(s) changed${notes}`);
    await record(`profile ${profile.name}`, `${changed} changed${notes}`);
    return undefined;
  }

  async function start() {
    for (const profile of config.profiles) {
      if (!await checkDevice(profile)) {
        continue;
      }
      const job = `profile ${profile.name}`;
      const retrier = createRetrier({ scheduler, intervalMs: RETRY_MS, log });
      scheduler.atTime({
        name: job,
        time: profile.at,
        days: profile.days,
        fn: () => {
          const turn = ++sequence;
          return retrier.run({
            name: job,
            tries: Math.floor(profile.maxDelayMinutes * 60000 / RETRY_MS),
            attempt: () => run(profile, turn),
            giveUp: (reason) => {
              log.info(`Profile "${profile.name}" skipped: ${reason}`);
              return record(job, `skipped: ${reason}`);
            }
          });
        }
      });
    }
  }

  return { start };
}
