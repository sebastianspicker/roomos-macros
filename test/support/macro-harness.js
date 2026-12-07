// Generic harness for the macros that are tested with a virtual clock, a device profile and a reactive xapi mock.
// (test/usb-mode/harness.js is the USB Mode harness: its timers fire after 0 ms, which does not work for throttles and schedulers.)
// The simulator itself is scripts/simulator/; this module is the entry of the tests: MACRO_DEBUG=1 prints the console of the macros.
import * as simulator from '../../scripts/simulator/run.js';
import { configVariant } from './variant.js';

export { restartMacro, restartReady, cleanupAll, settle, PROFILES } from '../../scripts/simulator/run.js';

const forwardLogs = () => process.env.MACRO_DEBUG === '1';

export const bootMacro = (options = {}) => simulator.bootMacro({ forwardLogs: forwardLogs(), ...options });

// bootMacro, then the start of the macro: waits for the import and lets the virtual clock run for warmupMs
export const bootReady = (options = {}, timing) => simulator.bootReady({ forwardLogs: forwardLogs(), ...options }, timing);

// The boot/restart pair of a macro's helpers. boot({ overrides, ...options }) boots dist/<name>.js with the configuration overrides
// (variant(overrides) maps them, for example adds a PIN) and the options of bootMacro on top of `defaults`; config, status, docs and
// extraCommands of `defaults` are merged with the ones of the call. restart(prev, { overrides, ...options }) boots again on the state of
// prev, with the configuration file of prev unless it is given other overrides; `restartDefaults` are the options under the ones of the call.
// after(run) runs once the macro has started (for example the answer of a fake endpoint). Both return { ...run, file }.
const MERGED = ['config', 'status', 'docs', 'extraCommands'];
export function createBooter({ name, defaults = {}, restartDefaults = {}, variant = (overrides) => overrides, after = () => {} }) {
  const withDefaults = (base, options) => {
    const merged = { ...base, ...options };
    for (const key of MERGED) if (base[key] !== undefined || options[key] !== undefined) merged[key] = { ...base[key], ...options[key] };
    return merged;
  };
  return {
    async boot({ overrides, ...options } = {}) {
      const file = configVariant(name, variant(overrides));
      const run = await bootReady({ name, file, ...withDefaults(defaults, options) });
      after(run);
      return { ...run, file };
    },
    async restart(prev, { overrides, ...options } = {}) {
      const file = overrides ? configVariant(name, variant(overrides)) : prev.file;
      const run = await simulator.restartReady(prev, { file, ...restartDefaults, ...options });
      after(run);
      return { ...run, file };
    }
  };
}

// --- Events of the device ---------------------------------------------------------------------------------------
export const widget = (mock, WidgetId, Type, Value) => mock.emit('UserInterface Extensions Widget Action', { WidgetId, Type, Value });
export const panelClicked = (mock, PanelId) => mock.emit('UserInterface Extensions Panel Clicked', { PanelId });
export const textInput = (mock, FeedbackId, Text) => mock.emit('UserInterface Message TextInput Response', { FeedbackId, Text });
export const promptResponse = (mock, FeedbackId, OptionId) => mock.emit('UserInterface Message Prompt Response', { FeedbackId, OptionId });
export const message = (mock, Text) => mock.emit('Message Send', { Text });
