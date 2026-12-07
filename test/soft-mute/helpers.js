// Helpers of the Soft_Mute tests: boots dist/Soft_Mute.js, optionally with another macro configuration
import { createBooter, cleanupAll } from '../support/macro-harness.js';
import { configVariant } from '../support/variant.js';
import { logsOf } from '../support/logs.js';

export { cleanupAll };

export const NAME = 'Soft_Mute';
export const MUTE = 'prjMUTE_button';
export const PRIVACY = 'prjMUTE_privacy';
export const STORAGE = 'Soft_Mute_Storage';

// A copy of the built macro with other values in its configuration block (the block is edited on the device in real use)
export const variant = (settings = {}) => configVariant(NAME, settings);

// settings: values of the macro configuration; other options go to bootMacro
const booter = createBooter({ name: NAME });

export const boot = ({ settings, ...options } = {}) => booter.boot({ overrides: settings, ...options });

export const restart = (prev, options = {}) => booter.restart(prev, options);

export const advance = (run, ms = 0) => run.clock.advance(ms);

// What the panel shows now: the last Panel Update or the last Panel Save, whichever came later
export function shown(mock, id) {
  for (let i = mock.commands.length - 1; i >= 0; i--) {
    const { key, args } = mock.commands[i];
    if (args?.PanelId !== id) continue;
    if (key === 'userinterface extensions panel update' && args.Name !== undefined) return { name: args.Name, color: args.Color };
    if (key === 'userinterface extensions panel save') break;
  }
  const xml = mock.panelXml.get(id) ?? '';
  return { name: /<Name>(.*?)<\/Name>/.exec(xml)?.[1], color: /<Color>(.*?)<\/Color>/.exec(xml)?.[1] };
}

export const updatesOf = (mock, id) => (mock.panelUpdates ?? []).filter((u) => u.PanelId === id);
export const savesOf = (mock, id) => mock.commandsOf('userinterface extensions panel save').filter((c) => c.args?.PanelId === id);
export const warnings = (mock) => logsOf(mock, 'warn');
