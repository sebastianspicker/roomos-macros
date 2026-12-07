// Helpers of the tests of the shared device modules: boots an empty macro (source '') on the reactive mock with the virtual
// clock; the shared modules are then imported by the test itself and run against globalThis.__xapi
import { bootMacro, restartMacro, cleanupAll, settle } from '../support/macro-harness.js';

export { settle, cleanupAll };

export const MACRO = 'Shared_Test';
export const STORAGE_MACRO = 'Shared_Test_Storage';

export const boot = (options = {}) => bootMacro({
  name: MACRO, source: '', macros: { [STORAGE_MACRO]: 'var memory = {}' }, ...options
});
export const restart = (prev, options = {}) => restartMacro(prev, { source: '', ...options });

// Replaces the console methods while the returned object is used; restore() puts them back
export function captureConsole() {
  const original = {};
  const calls = [];
  for (const level of ['debug', 'info', 'log', 'warn', 'error']) {
    original[level] = console[level];
    console[level] = (...args) => { calls.push({ level, args }); };
  }
  return {
    calls,
    restore() {
      for (const level of Object.keys(original)) console[level] = original[level];
    }
  };
}

// The captured console calls (captureConsole().calls) as one text, to search for a string in every logged value
export function callsText(calls) {
  return JSON.stringify(calls, (key, value) => (value instanceof Error ? `${value.message}\n${value.stack}` : value));
}
