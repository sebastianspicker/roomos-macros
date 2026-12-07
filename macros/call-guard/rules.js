//The rules for destinations as pure functions: parsing an address, the entries of the allow list, matching and masking.
//An address that is not clear is never allowed: more than one @, a maddr parameter, a % in the parameters, a ? header, a scheme
//that is not known, a host name that is not plain ASCII, an IPv6 literal
import { isHostname } from '../shared/hostname.js';

const MAX_ENTRY_LENGTH = 100;
const KNOWN_SCHEMES = ['sip', 'sips', 'h323', 'tel'];
const SCHEME_REGEX = /^([A-Za-z][A-Za-z0-9+.-]*):/;
const PORT_REGEX = /^\d+(?:[;?/]|$)/;
const NUMBER_REGEX = /^\+?\d+$/;
const PREFIX_REGEX = /^\+?\d{2,}$/;
const IPV4_REGEX = /^\d+(?:\.\d+){1,3}$/;
const IPV6_REGEX = /^\[|^[0-9A-Fa-f.]*:[0-9A-Fa-f.]*:[0-9A-Fa-f:.]*$/;
//Only these are dropped from a number: never '.' or '/', so 1.2.3.4 and 11/2 are no numbers
const NOISE_REGEX = /[\s\-()]/g;

const text = (value) => (value === undefined || value === null ? '' : String(value));
const compact = (value) => value.replace(NOISE_REGEX, '');
const unclear = (bad, extra) => ({ user: '', host: '', number: '', bad, ...extra });

//The part of an address that is compared:
//'sip:Alice@Host.example:5060;transport=tcp' -> { user: 'alice', host: 'host.example', number: '' }
//'tel:+49 341-3355;phone-context=x' -> { user: '', host: '', number: '+493413355' }
//A host name or an IPv4 address without @ -> { host }. An address that is not clear has nothing to compare and a `bad` reason
//('scheme' with the scheme, 'header', 'multiple-at', 'maddr', 'host')
export function parseAddress(address) {
  const raw = text(address).trim();
  let rest = raw;
  const found = SCHEME_REGEX.exec(raw);
  if (found) {
    const scheme = found[1].toLowerCase();
    const after = raw.slice(found[0].length);
    if (KNOWN_SCHEMES.includes(scheme)) {
      rest = after;
    } else if (!PORT_REGEX.test(after)) {
      return unclear('scheme', { scheme });
    }
  }
  //Headers such as Route can steer the call
  if (rest.includes('?')) {
    return unclear('header');
  }
  const cut = rest.split('>')[0];
  const semicolon = cut.indexOf(';');
  const main = (semicolon >= 0 ? cut.slice(0, semicolon) : cut).trim();
  const params = semicolon >= 0 ? cut.slice(semicolon) : '';
  //% could escape maddr
  if (/(?:^|;)\s*maddr\s*=|%/i.test(params)) {
    return unclear('maddr');
  }
  const parts = main.split('@');
  //An @ after the cut (in parameters or headers) could be the real host: not clear
  if (parts.length > 2 || rest.split('@').length !== parts.length) {
    return unclear('multiple-at');
  }
  if (parts.length === 2) {
    const host = parts[1].replace(/:\d*$/, '');
    //Checked before lower-casing: toLowerCase turns some non-ASCII characters into ASCII ones
    return isHostname(host) ? { user: parts[0].toLowerCase(), host: host.toLowerCase(), number: '' } : unclear('host');
  }
  if (IPV6_REGEX.test(main)) {
    return unclear('host');
  }
  const digits = compact(main);
  if (NUMBER_REGEX.test(digits)) {
    return { user: '', host: '', number: digits };
  }
  const host = main.replace(/:\d*$/, '');
  return isHostname(host) ? { user: '', host: host.toLowerCase(), number: '' } : unclear('host');
}

//An entry of the configuration -> { kind: 'domain' | 'number' | 'prefix', value, subdomainsOnly, exact } or { problem }.
//An IPv4 address is a domain entry that matches that address only (exact)
export function parseEntry(entry) {
  if (typeof entry !== 'string' || entry.trim() === '' || entry.length > MAX_ENTRY_LENGTH) {
    return { problem: `it must be a text of 1 to ${MAX_ENTRY_LENGTH} characters` };
  }
  const trimmed = entry.trim();
  if (trimmed.toLowerCase().startsWith('prefix:')) {
    const value = compact(trimmed.slice('prefix:'.length));
    return PREFIX_REGEX.test(value) ? { kind: 'prefix', value } : { problem: "a prefix must be 'prefix:' and at least 2 digits, optionally with a leading +" };
  }
  const digits = compact(trimmed);
  if (NUMBER_REGEX.test(digits)) {
    return { kind: 'number', value: digits };
  }
  const subdomainsOnly = trimmed.startsWith('.');
  const name = subdomainsOnly ? trimmed.slice(1) : trimmed;
  //Checked before lower-casing, so a non-ASCII name is refused (an international name must be given in punycode, xn--...)
  if (!isHostname(name)) {
    return { problem: "it must be a domain like 'example.com' or '.example.com', a number like '+493413355' or 'prefix:+49341'" };
  }
  if (IPV4_REGEX.test(name)) {
    return subdomainsOnly ? { problem: 'an IP address has no subdomains' } : { kind: 'domain', value: name, subdomainsOnly: false, exact: true };
  }
  if (!name.includes('.')) {
    return { problem: 'a domain needs at least one dot (a name without a dot would allow a whole top-level domain or a local name)' };
  }
  return { kind: 'domain', value: name.toLowerCase(), subdomainsOnly, exact: false };
}

function matches(entry, address) {
  if (entry.kind === 'domain') {
    if (address.host === '') {
      return false;
    }
    if (entry.exact) {
      return address.host === entry.value;
    }
    return (!entry.subdomainsOnly && address.host === entry.value) || address.host.endsWith(`.${entry.value}`);
  }
  if (address.number === '') {
    return false;
  }
  return entry.kind === 'number' ? address.number === entry.value : address.number.startsWith(entry.value);
}

//True when one of the parsed entries allows the address. An address that is not clear is never allowed
export function isAllowed(entries, address) {
  const parsed = parseAddress(address);
  return parsed.bad === undefined && entries.some((entry) => matches(entry, parsed));
}

//An emergency call is a bare number (no host, no parameters, nothing else) that equals a number entry exactly
export function isEmergency(entries, address) {
  const parsed = parseAddress(address);
  return parsed.bad === undefined && !text(address).includes(';') && parsed.host === '' && parsed.number !== '' && entries.some((entry) => entry.kind === 'number' && entry.value === parsed.number);
}

//For the log: only the kind of the destination, no part of the address
export function addressKind(address) {
  const parsed = parseAddress(address);
  if (parsed.bad !== undefined) {
    return 'other';
  }
  return parsed.host !== '' ? 'SIP URI' : (parsed.number !== '' ? 'number' : 'other');
}

//The host of a SIP address (user@host) for the alert, '' for a number or when there is none
export function hostForAlert(address) {
  const parsed = parseAddress(address);
  return parsed.user !== '' ? parsed.host : '';
}
