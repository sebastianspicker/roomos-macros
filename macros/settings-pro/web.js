//Web addresses: what the user typed -> a URL to open or a search, and the history of opened pages (scheme, host and path only)
import { HISTORY_MAX, MAX_URL_LENGTH, KEY_HISTORY } from './constants.js';

const HTTP_URL_REGEX = /^https?:\/\/[^\s/?#]+[^\s]*$/i;
//'name:' at the start of the text, but not 'host:8080'
const SCHEME_REGEX = /^[a-z][a-z0-9+.-]*:/i;
const HOST_PORT_REGEX = /^[^\s/:]+:\d+(?:[/?#]|$)/;
const PARTS_REGEX = /^(https?):\/\/([^\s/?#]*)([^\s?#]*)/i;
const hasControl = (value) => Array.from(value).some((ch) => ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127);

//An address with user:password@ is refused: the secret would be shown, opened and kept. A backslash or a % in the host part is
//refused as well (a web view may read 'good.com\.evil.com' as good.com)
export const isHttpUrl = (value) => typeof value === 'string' && value.length <= MAX_URL_LENGTH && !hasControl(value) && HTTP_URL_REGEX.test(value)
  && !/[@\\%]/.test(PARTS_REGEX.exec(value)[2]);

//{ scheme, authority, host, path } of an http(s) URL; host is lowercase without the port; undefined when it is not one
export function parseUrl(url) {
  if (!isHttpUrl(url)) {
    return undefined;
  }
  const [, scheme, authority, path] = PARTS_REGEX.exec(url);
  const host = (authority.startsWith('[') ? authority.slice(0, authority.indexOf(']') + 1) : authority.replace(/:\d*$/, '')).toLowerCase();
  return { scheme, authority, host, path };
}

//What the history keeps and the log shows: no userinfo, query or fragment. undefined when it is not an http(s) URL
export function storableUrl(url) {
  const parts = parseUrl(url);
  return parts ? `${parts.scheme}://${parts.authority}${parts.path}` : undefined;
}

//Only scheme and host, for the log (not even the first path segment)
export function logUrl(url) {
  const parts = parseUrl(url);
  return parts ? `${parts.scheme.toLowerCase()}://${parts.authority.toLowerCase()}` : '***';
}

//hosts: config.webAllowedHosts. Empty: every host. 'example.com' is that host, '.example.com' every host below it
export function hostAllowed(url, hosts) {
  if (!Array.isArray(hosts) || hosts.length === 0) {
    return true;
  }
  const parts = parseUrl(url);
  //Only plain ASCII hosts are compared (no look-alike characters)
  if (!parts || !/^[a-z0-9.:[\]-]+$/i.test(parts.authority)) {
    return false;
  }
  return hosts.some((entry) => {
    const allowed = String(entry).toLowerCase();
    return allowed.startsWith('.') ? parts.host.endsWith(allowed) && parts.host.length > allowed.length : parts.host === allowed;
  });
}

//The searchUrl of the configuration: http(s), a host without user:password@, and {q} after the host
export function validSearchUrl(value) {
  if (typeof value !== 'string' || !value.includes('{q}') || /[\s{}]/.test(value.replace('{q}', ''))) {
    return false;
  }
  const match = /^https?:\/\/([^\s/?#]+)([/?#]\S*)$/i.exec(value);
  //The host part ends at the first '/', '?' or '#', so a {q} in it is no match: the rest must contain it
  return Boolean(match) && !match[1].includes('@') && !/[{}]/.test(match[1]) && match[2].includes('{q}') && isHttpUrl(value.replace('{q}', 'x'));
}

//{ url } for an address, { url, search: true } for a search, { error: 'empty' | 'scheme' | 'invalid' } when nothing may be opened.
//An address contains a '.' (or is host:port) and no spaces; 'https://' is added when it has no scheme; only http and https are opened.
//Everything else is a search: searchUrl with {q} replaced by the encoded text
export function resolveWebInput(input, searchUrl) {
  const text = String(input === undefined || input === null ? '' : input).trim();
  if (text === '' || hasControl(text)) {
    return { error: text === '' ? 'empty' : 'invalid' };
  }
  const hasScheme = SCHEME_REGEX.test(text) && !HOST_PORT_REGEX.test(text);
  if (hasScheme) {
    if (!/^https?:/i.test(text)) {
      return { error: 'scheme' };
    }
    return isHttpUrl(text) ? { url: text } : { error: 'invalid' };
  }
  if ((text.includes('.') || HOST_PORT_REGEX.test(text)) && !/\s/.test(text)) {
    const url = `https://${text}`;
    return isHttpUrl(url) ? { url } : { error: 'invalid' };
  }
  //A replacer function, so '$' in the text is never read as a pattern
  const url = searchUrl.replace('{q}', () => encodeURIComponent(text));
  return isHttpUrl(url) ? { url, search: true } : { error: 'invalid' };
}

//The text of a menu entry: long addresses are shortened
export function shorten(url, max = 60) {
  return url.length <= max ? url : `${url.slice(0, max - 3)}...`;
}

//Newest first, no duplicates, at most HISTORY_MAX
export function addToHistory(list, url) {
  return [url, ...list.filter((entry) => entry !== url)].slice(0, HISTORY_MAX);
}

//The stored history; only valid http(s) addresses count (the storage is a macro that can be edited), without query and fragment
export async function readHistory(storage, log) {
  try {
    const stored = await storage.read(KEY_HISTORY);
    return Array.isArray(stored) ? stored.map(storableUrl).filter(Boolean).slice(0, HISTORY_MAX) : [];
  } catch (e) {
    if (!e || e.code !== 'NOT_FOUND') {
      log.error({ 'Error': e, 'Message': 'The web history cannot be read', 'Associated_Function': 'readHistory()' });
    }
    return [];
  }
}

//Resolves the new history; the old one when it could not be stored. Only scheme, host and path are kept
export async function rememberUrl(storage, log, url) {
  const list = await readHistory(storage, log);
  const stored = storableUrl(url);
  if (!stored) {
    return list;
  }
  const next = addToHistory(list, stored);
  try {
    await storage.write(KEY_HISTORY, next);
    return next;
  } catch (e) {
    log.error({ 'Error': e, 'Message': 'The web history cannot be stored', 'Associated_Function': 'rememberUrl()' });
    return list;
  }
}

//Empties the history; resolves true when it is empty afterwards
export async function clearHistory(storage, log) {
  try {
    await storage.write(KEY_HISTORY, []);
    return true;
  } catch (e) {
    log.error({ 'Error': e, 'Message': 'The web history cannot be cleared', 'Associated_Function': 'clearHistory()' });
    return false;
  }
}
