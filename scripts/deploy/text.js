//Small text and hash helpers that the modules of the deploy share (output lines, comparisons)
import { createHash } from 'node:crypto';

const MAX_LISTED_KEYS = 20;

export const sha256 = text => createHash('sha256').update(text, 'utf8').digest('hex');
export const byteLength = text => Buffer.byteLength(text, 'utf8');
export const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

//Device answers can carry arbitrary text: one short printable line
//(zero-width and bidi control characters are dropped: they could disguise what a line says)
export const oneLine = text => String(text).replace(/[\u200b-\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff]/g, '')
  .replace(/[^\x20-\x7e\u00a1-\uffff]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200);

//For a command line hint
export const shellQuote = text => (/^[A-Za-z0-9_/.:@%+=-]+$/.test(text) ? text : `'${text.replace(/'/g, "'\\''")}'`);

export function listKeys(keys) {
  const shown = keys.slice(0, MAX_LISTED_KEYS).map(oneLine).join(', ');
  return keys.length > MAX_LISTED_KEYS ? `${shown} and ${keys.length - MAX_LISTED_KEYS} more` : shown;
}

//JSON text that is also safe inside a script: U+2028 and U+2029 are escaped
export const jsonText = value => JSON.stringify(value, null, 2).replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');

export const withLf = text => text.replace(/\r\n/g, '\n');
