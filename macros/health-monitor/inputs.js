//Status Video Input Connector <n> Connected for the inputs in config.inputs.list: an issue while an input differs from what is expected
import { config } from './config.js';
import { readStatus, serial, follow, shown } from './watch.js';

const pathOf = (connector) => `Video Input Connector ${connector} Connected`;

//ASSUMPTION, to verify on a device: Status Video Input Connector <n> Connected is 'True' or 'False' (some software versions may
//say 'Connected' or 'Disconnected'). The expected value 'Connected' matches 'True' and 'Connected', 'Disconnected' matches 'False' and 'Disconnected'
const SYNONYMS = { true: 'connected', connected: 'connected', false: 'disconnected', disconnected: 'disconnected' };
const normal = (value) => {
  const text = String(value).toLowerCase();
  return SYNONYMS[text] || text;
};

//Resolves the kinds of issue that are watched
export async function startInputs({ issues, caps, log }) {
  const watched = [];
  for (const item of config.inputs.list) {
    if (await caps.hasStatus(pathOf(item.connector))) {
      watched.push(item);
    } else {
      log.info(`Status ${pathOf(item.connector)} does not exist on this device, the check of input ${item.connector} (${item.name}) is off`);
    }
  }
  if (watched.length === 0) {
    return [];
  }

  const refresh = serial(async () => {
    const present = {};
    //Inputs that could not be read stay as they are
    const keep = new Set();
    for (const item of watched) {
      const key = `input:${item.connector}`;
      const value = await readStatus(pathOf(item.connector));
      if (value === undefined) {
        keep.add(key);
      } else if (normal(value) !== normal(item.expect)) {
        present[key] = {
          code: 'input',
          vars: { connector: item.connector, name: item.name, actual: shown(value), expect: item.expect },
          severity: 'warning',
          graceMs: item.graceSeconds * 1000,
          alertEnd: true
        };
      }
    }
    issues.update('input', present, { keep });
  }, log, 'The input check');

  let followed = false;
  for (const item of watched) {
    //The first call of follow() reads everything, the others only register
    followed = await follow(pathOf(item.connector), refresh, log) || followed;
  }
  return followed ? ['input'] : [];
}
