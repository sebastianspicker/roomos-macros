//Status Peripherals ConnectedDevice: a touch panel or Navigator that was connected and is not any more is an issue until it is back.
//Which devices were connected is kept in the storage, so a device that is gone (and no longer listed) is still noticed after a restart
import { isPlainObject } from '../shared/xapi.js';
import { sameType } from '../shared/common.js';
import { config } from './config.js';
import { KNOWN_KEY, MAX_KNOWN_DEVICES, MAX_NAME_LENGTH } from './constants.js';
import { capKey } from './keys.js';
import { readStatus, serial, follow, shown } from './watch.js';

const PATH = 'Peripherals ConnectedDevice';

//ASSUMPTION, to verify on a device: Status Peripherals ConnectedDevice is a list of { ID, Type, Name, Status } with Type 'TouchPanel'
//or 'Navigator' and Status 'Connected' for a device that works; a removed entry can show up as { ghost: true }


export async function startPeripherals({ issues, caps, storage, log }) {
  //Only a definite "missing" switches the check off, not a lookup that failed
  const probe = await caps.probeStatus(PATH);
  if (!probe.value && probe.definitive) {
    log.info(`Status ${PATH} does not exist on this device, the peripherals check is off`);
    return [];
  }
  //ID -> { type, name } of the devices that were connected
  let known = {};
  try {
    const stored = await storage.read(KNOWN_KEY);
    known = Object.fromEntries(Object.entries(isPlainObject(stored) ? stored : {})
      .filter(([, device]) => isPlainObject(device) && typeof device.type === 'string' && typeof device.name === 'string'));
  } catch (e) {
    if (!e || e.code !== 'NOT_FOUND') {
      log.warn({ 'Error': e, 'Message': 'The connected devices could not be read, they start empty', 'Associated_Function': 'startPeripherals()' });
    }
  }

  const refresh = serial(async () => {
    const value = await readStatus(PATH, { list: true });
    if (value === undefined) {
      return;
    }
    const { types, graceSeconds, ignoreIds } = config.peripherals;
    const listed = {};
    let changed = false;
    for (const entry of [].concat(value === null ? [] : value)) {
      if (isPlainObject(entry) && entry.ghost !== true && entry.ID !== undefined && types.some((type) => sameType(type, entry.Type))) {
        listed[String(entry.ID)] = entry;
      }
    }
    //Devices that are ignored, or of a type that is not watched (any more), are forgotten: they must not be reported as missing
    for (const id of Object.keys(known)) {
      if (ignoreIds.includes(id) || !types.some((type) => sameType(type, known[id].type))) {
        delete known[id];
        changed = true;
      }
    }
    for (const [id, entry] of Object.entries(listed)) {
      if (!ignoreIds.includes(id) && entry.Status === 'Connected') {
        const device = { type: String(entry.Type).slice(0, MAX_NAME_LENGTH), name: String(entry.Name === undefined ? id : entry.Name).slice(0, MAX_NAME_LENGTH) };
        const old = known[id];
        if ((old === undefined && Object.keys(known).length < MAX_KNOWN_DEVICES) || (old !== undefined && (old.name !== device.name || old.type !== device.type))) {
          known[id] = device;
          changed = true;
        }
      }
    }
    const present = {};
    for (const [id, device] of Object.entries(known)) {
      const entry = listed[id];
      if (!entry || entry.Status !== 'Connected') {
        present[capKey(`peripheral:${id}`)] = {
          code: 'peripheral',
          vars: { type: device.type, name: device.name, status: entry ? shown(entry.Status) : 'not listed' },
          severity: 'warning',
          graceMs: graceSeconds * 1000,
          alertEnd: true
        };
      }
    }
    if (changed) {
      try {
        await storage.write(KNOWN_KEY, known);
      } catch (e) {
        log.warn({ 'Error': e, 'Message': 'The connected devices could not be stored', 'Associated_Function': 'startPeripherals()' });
      }
    }
    issues.update('peripherals', present);
  }, log, 'The peripherals check');

  return (await follow(PATH, refresh, log)) ? ['peripherals'] : [];
}
