//The start check: once, a minute after the start, the sizes of the macros are read and the usage is written to the log.
//It only logs: no PIN prompt, no panel, no command other than Macros Macro Get
import { config } from './config.js';
import { STARTUP_CHECK_MS } from './constants.js';
import { readMacros, summarize, formatKb } from './device.js';

export async function checkUsage(log) {
  const macros = await readMacros();
  if (!macros) {
    log.warn({ 'Message': 'The macros could not be read, the storage usage is not checked', 'Associated_Function': 'checkUsage()' });
    return;
  }
  const summary = summarize(macros, { limitKb: config.storageLimitKb, warnPercent: config.warnPercent });
  const text = `${summary.unknown > 0 ? 'at least ' : ''}${formatKb(summary.totalBytes, 'en')} KB of ${config.storageLimitKb} KB (${Math.floor(summary.percent)} %) used by ${macros.length} macro(s)`
    + `${summary.unknown > 0 ? `; the size of ${summary.unknown} macro(s) could not be read` : ''}`;
  if (summary.warn) {
    log.warn({ 'Message': `Macro storage: ${text}. The warning starts at ${config.warnPercent} %`, 'Associated_Function': 'checkUsage()' });
  } else {
    log.info({ 'Message': `Macro storage: ${text}`, 'Associated_Function': 'checkUsage()' });
  }
}

export function startCheck(log) {
  setTimeout(() => {
    checkUsage(log).catch((e) => log.error({ 'Error': e, 'Message': 'The storage check failed', 'Associated_Function': 'startCheck()' }));
  }, STARTUP_CHECK_MS);
}
