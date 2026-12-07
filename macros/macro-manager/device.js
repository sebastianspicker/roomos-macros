//Reading and switching the macros of the device. Only names, sizes and the Active state are ever kept: the content of a macro
//is measured and dropped, never logged, stored or shown
import xapi from 'xapi';
import { attempt, withTimeout, isPlainObject } from '../shared/xapi.js';
import { safeName, isStorageName } from '../shared/macros.js';
import { runCommand, showAlert } from '../shared/common.js';
import { COMMAND_TIMEOUT_MS } from './constants.js';

export { runCommand, showAlert };
//The helpers that read the macros moved to shared/macros.js (Health_Monitor uses them as well)
export { safeName, listMacros, readMacros, summarize, formatKb } from '../shared/macros.js';

//The name this macro is shipped under: it is never switchable, whatever name it runs under
export const SHIPPED_NAME = 'Macro_Manager';

//Can this macro be switched on or off here? Not the manager itself, no storage macro, no protected macro, nothing that is not a name
export function switchable(name, { self, protectedMacros = [] } = {}) {
  if (typeof name !== 'string' || name === '' || name === self || name === SHIPPED_NAME) {
    return false;
  }
  if (isStorageName(name)) {
    return false;
  }
  return !(Array.isArray(protectedMacros) && protectedMacros.includes(name));
}

//ASSUMPTION: Macros Runtime Status answers a status text or an object with a Status/State field (for example Running). It is shown
//as returned: a text as it is, else Status or State, else the simple fields as "name: value"
export function describeRuntime(answer) {
  let text = '';
  if (typeof answer === 'string') {
    text = answer;
  } else if (isPlainObject(answer)) {
    const field = ['Status', 'State'].find((key) => typeof answer[key] === 'string');
    text = field ? answer[field] : Object.keys(answer)
      .filter((key) => ['string', 'number', 'boolean'].includes(typeof answer[key]))
      .map((key) => `${key}: ${answer[key]}`).join(', ');
  }
  return text.trim().slice(0, 80);
}

//Resolves the description of the runtime state, '' when it cannot be read
export async function runtimeStatus() {
  const answer = await attempt('runtimeStatus()', 'Macros Runtime Status', () => withTimeout(xapi.Command.Macros.Runtime.Status(), COMMAND_TIMEOUT_MS, 'Macros Runtime Status'));
  return describeRuntime(answer);
}

//ASSUMPTION: Macros Macro Activate and Deactivate take { Name }
export const setMacroActive = (name, on) => runCommand(
  `Macros Macro ${on ? 'Activate' : 'Deactivate'} ${safeName(name)}`,
  () => (on ? xapi.Command.Macros.Macro.Activate({ Name: name }) : xapi.Command.Macros.Macro.Deactivate({ Name: name }))
);

//Restarts the macro runtime, and with it every macro including this one
export const restartRuntime = () => runCommand('Macros Runtime Restart', () => xapi.Command.Macros.Runtime.Restart());
