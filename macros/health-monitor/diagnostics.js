//Status Diagnostics Message: an issue for every message of the configured level or above, until it is gone
import { isPlainObject, hasOwn } from '../shared/xapi.js';
import { config } from './config.js';
import { LEVELS, MAX_DIAGNOSTICS } from './constants.js';
import { capKey } from './keys.js';
import { readStatus, serial, follow } from './watch.js';

const PATH = 'Diagnostics Message';

//ASSUMPTION, to verify on a device: Status Diagnostics Message is a list of { Type, Level, Description } with Level one of
//'Info', 'Warning', 'Error', 'Critical'; an entry that was removed can show up as { ghost: true }
function toIssues(value) {
  const minimum = LEVELS.indexOf(config.diagnostics.minLevel);
  const entries = [];
  for (const entry of [].concat(value === undefined || value === null ? [] : value)) {
    if (!isPlainObject(entry) || entry.ghost === true) {
      continue;
    }
    const level = LEVELS.find((name) => name.toLowerCase() === String(entry.Level).toLowerCase());
    if (level !== undefined && LEVELS.indexOf(level) >= minimum) {
      entries.push({ level, rank: LEVELS.indexOf(level), type: entry.Type === undefined ? '-' : String(entry.Type), description: entry.Description === undefined ? '-' : String(entry.Description) });
    }
  }
  //The most severe first, so the limit cuts the least severe
  entries.sort((a, b) => b.rank - a.rank);
  const present = {};
  for (const { level, rank, type, description } of entries) {
    const key = capKey(`diagnostics:${type}|${level}|${description}`);
    if (Object.keys(present).length < MAX_DIAGNOSTICS || hasOwn(present, key)) {
      present[key] = {
        code: 'diag',
        vars: { level, type, description },
        severity: rank >= LEVELS.indexOf('Error') ? 'error' : 'warning',
        rank,
        graceMs: 0,
        alertEnd: config.diagnostics.notifyResolved
      };
    }
  }
  return present;
}

//Resolves the kinds of issue that are watched
export async function startDiagnostics({ issues, caps, log }) {
  //Only a definite "missing" switches the check off, not a lookup that failed
  const probe = await caps.probeStatus(PATH);
  if (!probe.value && probe.definitive) {
    log.info(`Status ${PATH} does not exist on this device, the diagnostics check is off`);
    return [];
  }
  const followed = await follow(PATH, serial(async () => {
    const value = await readStatus(PATH, { list: true });
    if (value !== undefined) {
      issues.update('diagnostics', toIssues(value));
    }
  }, log, 'The diagnostics check'), log);
  return followed ? ['diagnostics'] : [];
}
