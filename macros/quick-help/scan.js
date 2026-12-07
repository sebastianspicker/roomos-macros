//What is on the device: the active macros and the panels. A read that fails resolves undefined, so a caller can keep what it knew
import xapi from 'xapi';
import { attempt, isPlainObject, withTimeout } from '../shared/xapi.js';
import { collectPanelIds } from '../shared/panel.js';
import { COMMAND_TIMEOUT_MS } from './constants.js';

//ASSUMPTION, to verify on a device: Macros Macro Get without Content answers { Macro: [{ Name, Active }] } with Active 'True' or 'False'
//(a macro without Active counts as active)
export async function readActiveMacros() {
  const answer = await attempt('readActiveMacros()', 'Listing the macros', () => withTimeout(xapi.Command.Macros.Macro.Get(), COMMAND_TIMEOUT_MS, 'Macros Macro Get'));
  if (!answer) {
    return undefined;
  }
  return [].concat(answer.Macro || [])
    .filter((macro) => isPlainObject(macro) && typeof macro.Name === 'string' && String(macro.Active).toLowerCase() !== 'false')
    .map((macro) => macro.Name);
}

//ASSUMPTION, to verify on a device: UserInterface Extensions List lists the panels of all macros, hidden ones included, with their PanelId
export async function readPanelIds() {
  const answer = await attempt('readPanelIds()', 'Listing the panels', () => withTimeout(xapi.Command.UserInterface.Extensions.List(), COMMAND_TIMEOUT_MS, 'UserInterface Extensions List'));
  return answer === undefined ? undefined : collectPanelIds(answer);
}
