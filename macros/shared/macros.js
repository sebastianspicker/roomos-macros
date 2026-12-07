//Reading the macros of the device (Macro_Manager, Health_Monitor). Only names, sizes, versions and the Active state are ever kept:
//the content of a macro is measured and dropped, never logged, stored or shown
import xapi from 'xapi';
import { attempt, withTimeout, isPlainObject } from './xapi.js';
import { parseVersion } from './version.js';
import { isStorageName } from './storageName.js';

const COMMAND_TIMEOUT_MS = 15000;
//Reading all sizes may take this long, then the remaining sizes are unknown
const SIZE_BUDGET_MS = 60000;

//The size of the text in UTF-8 bytes (the macro is stored as UTF-8 text). Characters outside the BMP are surrogate pairs in
//JavaScript and 4 bytes in UTF-8; a lone surrogate counts as 3 (the replacement character)
export function utf8Length(text) {
  const value = String(text);
  let bytes = 0;
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code < 0x80) {
      bytes += 1;
    } else if (code < 0x800) {
      bytes += 2;
    } else if (code >= 0xD800 && code <= 0xDBFF && i + 1 < value.length && value.charCodeAt(i + 1) >= 0xDC00 && value.charCodeAt(i + 1) <= 0xDFFF) {
      bytes += 4;
      i++;
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

//A name as it is shown or logged: control characters and lone surrogates become ?, at most 64 characters. Commands get the real name
export function safeName(name) {
  const text = String(name).slice(0, 64);
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    const next = i + 1 < text.length ? text.charCodeAt(i + 1) : 0;
    if (code < 0x20 || (code >= 0x7F && code <= 0x9F)) {
      out += '?';
    } else if (code >= 0xD800 && code <= 0xDBFF && next >= 0xDC00 && next <= 0xDFFF) {
      out += text[i] + text[i + 1];
      i++;
    } else if (code >= 0xD800 && code <= 0xDFFF) {
      out += '?';
    } else {
      out += text[i];
    }
  }
  return out;
}

//ASSUMPTION: Macros Macro Get without arguments answers { Macro: [{ Name, Active: 'True' | 'False' }] } (the storage module
//relies on Name only). A macro without a usable Active has an unknown state
export async function listMacros() {
  const answer = await attempt('listMacros()', 'Macros Macro Get', () => withTimeout(xapi.Command.Macros.Macro.Get(), COMMAND_TIMEOUT_MS, 'Macros Macro Get'));
  if (!isPlainObject(answer)) {
    return undefined;
  }
  const seen = new Set();
  const macros = [];
  for (const entry of [].concat(answer.Macro || [])) {
    if (isPlainObject(entry) && typeof entry.Name === 'string' && entry.Name !== '' && !seen.has(entry.Name)) {
      seen.add(entry.Name);
      macros.push({ name: entry.Name, active: entry.Active === 'True' || entry.Active === 'False' ? entry.Active : undefined });
    }
  }
  return macros;
}

//The size of one macro in bytes and its version (undefined when it has none); throws when it cannot be read.
//The content stays inside this function
async function readSize(name) {
  const answer = await withTimeout(xapi.Command.Macros.Macro.Get({ Name: name, Content: 'True' }), COMMAND_TIMEOUT_MS, `Macros Macro Get ${safeName(name)}`);
  const found = [].concat((answer && answer.Macro) || []).find((entry) => entry && entry.Name === name);
  if (!found || typeof found.Content !== 'string') {
    throw new Error('the answer has no content for this macro');
  }
  return { bytes: utf8Length(found.Content), version: parseVersion(found.Content) };
}

//Every macro with its Active state, size and version, one read after the other; undefined when the list cannot be read.
//A size that cannot be read is undefined (never 0), and so is its version. After the first timeout, or when budgetMs is used up,
//no further size is read
export async function readMacros(budgetMs = SIZE_BUDGET_MS) {
  const list = await listMacros();
  if (!list) {
    return undefined;
  }
  const deadline = Date.now() + budgetMs;
  let stopped = false;
  const macros = [];
  for (const entry of list) {
    let bytes;
    let version;
    if (!stopped && Date.now() >= deadline) {
      stopped = true;
    }
    if (!stopped) {
      try {
        ({ bytes, version } = await readSize(entry.name));
      } catch (e) {
        console.warn({ 'Error': e, 'Message': `Reading the size of "${safeName(entry.name)}" failed`, 'Associated_Function': 'readMacros()' });
        stopped = /timed out/.test(String(e && e.message));
      }
    }
    macros.push({ ...entry, bytes, version });
  }
  if (stopped) {
    console.warn({ 'Message': 'The reading of the sizes was stopped (timeout or time budget), the remaining sizes are unknown', 'Associated_Function': 'readMacros()' });
  }
  return macros;
}

//totalBytes counts the sizes that are known; unknown: how many sizes are not, so the total is "at least" when it is above 0
export function summarize(macros, { limitKb, warnPercent }) {
  let totalBytes = 0;
  let unknown = 0;
  for (const macro of macros) {
    if (macro.bytes === undefined) {
      unknown++;
    } else {
      totalBytes += macro.bytes;
    }
  }
  const percent = totalBytes / (limitKb * 1024) * 100;
  return { totalBytes, unknown, percent, warn: percent >= warnPercent };
}

export function formatKb(bytes, lang) {
  const text = (bytes / 1024).toFixed(1);
  return lang === 'de' ? text.replace('.', ',') : text;
}

//Sorts macros by name, ignoring upper and lower case (then by the exact name)
export const byName = (a, b) => {
  const x = a.name.toLowerCase();
  const y = b.name.toLowerCase();
  return x < y ? -1 : x > y ? 1 : (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
};

export { isStorageName };
