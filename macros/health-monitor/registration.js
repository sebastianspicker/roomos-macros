//SIP and Webex registration: an issue when the status is not 'Registered' after it has been 'Registered' before
import { isPlainObject } from '../shared/xapi.js';
import { config } from './config.js';
import { REGISTERED_KEY, SIP_PATHS, WEBEX_PATHS } from './constants.js';
import { readStatus, serial, follow, shown } from './watch.js';

//ASSUMPTION, to verify on a device: Status SIP Registration 1 Status (or Status SIP Registration Status) and Status Webex Status exist and
//are 'Registered' while the registration works. The first of the paths that exists is used. 'Registered' is compared without regard to case
const CHECKS = [
  { id: 'sip', paths: SIP_PATHS, option: 'sip' },
  { id: 'webex', paths: WEBEX_PATHS, option: 'webex' }
];

//Resolves the kinds of issue that are watched
export async function startRegistration({ issues, caps, storage, log }) {
  //id -> true once the status was 'Registered'
  let registered = {};
  try {
    const stored = await storage.read(REGISTERED_KEY);
    registered = isPlainObject(stored) ? stored : {};
  } catch (e) {
    if (!e || e.code !== 'NOT_FOUND') {
      log.warn({ 'Error': e, 'Message': 'The registration history could not be read, it starts empty', 'Associated_Function': 'startRegistration()' });
    }
  }

  const kinds = [];
  for (const check of CHECKS.filter((entry) => config.registration[entry.option])) {
    let path;
    for (const candidate of check.paths) {
      if (path === undefined && await caps.hasStatus(candidate)) {
        path = candidate;
      }
    }
    if (path === undefined) {
      log.info(`Status ${check.paths[0]} does not exist on this device, the ${check.id.toUpperCase()} registration check is off`);
      continue;
    }
    const refresh = serial(async () => {
      const value = await readStatus(path);
      if (value === undefined) {
        return;
      }
      const ok = String(value).toLowerCase() === 'registered';
      if (ok && registered[check.id] !== true) {
        registered[check.id] = true;
        try {
          await storage.write(REGISTERED_KEY, registered);
        } catch (e) {
          log.warn({ 'Error': e, 'Message': 'The registration history could not be stored', 'Associated_Function': 'startRegistration()' });
        }
      }
      //Never registered: SIP or Webex may simply not be in use, so nothing is alerted
      const present = {};
      if (!ok && registered[check.id] === true) {
        present[`registration:${check.id}`] = {
          code: check.id,
          vars: { status: shown(value) },
          severity: 'error',
          graceMs: config.registration.graceSeconds * 1000,
          alertEnd: true
        };
      }
      issues.update(check.id, present);
    }, log, `The ${check.id} registration check`);
    if (await follow(path, refresh, log)) {
      kinds.push(check.id);
    }
  }
  return kinds;
}
