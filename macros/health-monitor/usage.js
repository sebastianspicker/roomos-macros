//The macros on the device: the storage they use (an issue from storage.warnPercent) and their versions (for the summary).
//Only names, sizes and versions are used: the content of a macro is measured by readMacros() and dropped there
import { readMacros, summarize, formatKb, safeName, byName } from '../shared/macros.js';
import { createScheduler } from '../shared/schedule.js';
import { config } from './config.js';
import { MAX_VERSIONS_CHARS, MAX_VERSION_FIELD_CHARS } from './constants.js';

const DAY_MS = 24 * 3600000;
const KEY = 'storage';

//Items joined with ', ' into fields of at most fieldLimit characters, together at most totalLimit; { chunks, shown }
function pack(items, totalLimit, fieldLimit) {
  const chunks = [];
  let total = 0;
  let shown = 0;
  for (const item of items) {
    const added = (total === 0 ? 0 : 2) + item.length;
    if (total + added > totalLimit) {
      break;
    }
    const last = chunks.length - 1;
    if (last >= 0 && chunks[last].length + 2 + item.length <= fieldLimit) {
      chunks[last] += `, ${item}`;
    } else {
      chunks.push(item);
    }
    total += added;
    shown++;
  }
  return { chunks, shown };
}

//The macros with a version, sorted by name, as the fields of the summary: { Versions: 'Call_Guard 1-0-0, Room_Usage 1-0-0, ...',
//'Versions 2': ... }. The whole list is at most MAX_VERSIONS_CHARS characters and one field at most MAX_VERSION_FIELD_CHARS, because
//the notification target shortens longer values. A list that does not fit is cut with room left for a final ', …'. When the size
//of some macros could not be read, their version is missing: 'Versions note' says so. {} when there is nothing to say
export function versionsFields(macros) {
  const items = macros.filter((macro) => macro.version).sort(byName).map((macro) => `${safeName(macro.name)} ${macro.version}`);
  let { chunks, shown } = pack(items, MAX_VERSIONS_CHARS, MAX_VERSION_FIELD_CHARS);
  if (shown < items.length) {
    ({ chunks, shown } = pack(items, MAX_VERSIONS_CHARS - 3, MAX_VERSION_FIELD_CHARS - 3));
    if (chunks.length > 0) {
      chunks[chunks.length - 1] += ', …';
    }
  }
  const fields = {};
  chunks.forEach((chunk, index) => {
    fields[index === 0 ? 'Versions' : `Versions ${index + 1}`] = chunk;
  });
  const unreadable = macros.filter((macro) => macro.bytes === undefined).length;
  if (unreadable > 0) {
    fields['Versions note'] = `incomplete: ${unreadable} macro(s) could not be read`;
  }
  return fields;
}

export function createUsage({ issues, i18n, log }) {
  let running;

  //Reads the macros and, with storage.enabled, raises or ends the storage issue. Resolves the reading
  //{ macros, summary } or undefined when the macros cannot be read (the issue stays as it is)
  async function measure() {
    const macros = await readMacros();
    if (!macros) {
      log.warn({ 'Message': 'The macros could not be read, the storage use is not checked', 'Associated_Function': 'measure()' });
      return undefined;
    }
    const { limitKb, warnPercent } = config.storage;
    const summary = summarize(macros, { limitKb, warnPercent });
    if (config.storage.enabled) {
      const present = {};
      if (summary.warn) {
        present[KEY] = {
          code: 'storage',
          vars: {
            atLeast: summary.unknown > 0 ? i18n.t('storageAtLeast') : '',
            total: formatKb(summary.totalBytes, i18n.lang()),
            limit: limitKb,
            percent: Math.floor(summary.percent),
            warn: warnPercent
          },
          severity: 'warning',
          graceMs: 0,
          alertEnd: true
        };
      }
      //Below the limit with sizes that are unknown: the use may be higher, so an open issue stays
      issues.update(KEY, present, summary.warn || summary.unknown === 0 ? undefined : { keep: new Set([KEY]) });
      log.info({ 'Message': `Macro storage: ${summary.unknown > 0 ? 'at least ' : ''}${formatKb(summary.totalBytes, 'en')} KB of ${limitKb} KB (${Math.floor(summary.percent)} %) used by ${macros.length} macro(s)`, 'Associated_Function': 'measure()' });
    }
    return { macros, summary };
  }

  //One reading at a time; a call during a reading gets the same one
  function run() {
    if (!running) {
      running = measure().finally(() => {
        running = undefined;
      });
    }
    return running;
  }

  //The first check after the startup grace, then once a day: at heartbeat.at the summary runs it, else every 24 hours.
  //Resolves the kinds of issue that are watched
  function start() {
    if (!config.storage.enabled) {
      return [];
    }
    const scheduler = createScheduler({ log });
    const guarded = () => run().catch((e) => log.error({ 'Error': e, 'Message': 'The storage check failed', 'Associated_Function': 'start()' }));
    setTimeout(guarded, config.startupGraceSeconds * 1000);
    if (config.heartbeat.at === '') {
      scheduler.every({ name: 'storage', ms: DAY_MS, fn: guarded });
    }
    return [KEY];
  }

  return { run, start };
}
