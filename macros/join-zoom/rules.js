//The rules for the entries and the Zoom domains, as pure functions of the configuration
import { MAX_PASSCODE_LENGTH } from './constants.js';
import { isHostname, hostOf } from '../shared/hostname.js';

export function escapeRegex(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

//isHostname lives in the shared modules (SIP_Join uses it as well)
export { isHostname };

//One bullet per character, for the passcode and the host key on the screen
export const maskSecret = (value) => '•'.repeat(String(value).length);

//domains: the Zoom domains (lower case host names); the first one is the one that is dialled.
//The patterns are built from the domains with escaping, so a changed sipDomain is honoured everywhere
export function createRules({ domains, meetingIdDigits, passcodeRule }) {
  const alternatives = domains.map(escapeRegex).join('|');
  //'sip:123456789.42@zoomcrc.com': the scheme is optional, the user part has digits, letters and . _ -
  const zoomRegex = new RegExp(`^(?:sips?:)?([0-9A-Za-z._-]+)@(?:${alternatives})$`, 'i');
  const meetingIdRegex = new RegExp(`^[0-9]{${meetingIdDigits.min},${meetingIdDigits.max}}$`);
  const passcodeRegex = passcodeRule === 'alphanumeric'
    ? new RegExp(`^[A-Za-z0-9]{0,${MAX_PASSCODE_LENGTH}}$`)
    : new RegExp(`^[0-9]{0,${MAX_PASSCODE_LENGTH}}$`);
  const hostKeyRegex = /^$|^[0-9]{6,10}$/;

  const domainOf = (address) => (String(address).includes('@') ? hostOf(address) : '');
  //Without a port or parameters after the host
  const bare = (number) => String(number).replace(/(@[^;:?\s]*).*$/, '$1');

  return {
    domain: domains[0],
    //Each entry is checked as a whole: a '.', '@' or space is never part of a valid entry,
    //so an entry can never change the structure of the dial string
    meetingId: (value) => meetingIdRegex.test(String(value)),
    passcode: (value) => passcodeRegex.test(String(value)),
    hostKey: (value) => hostKeyRegex.test(String(value)),
    //A number (or a CallbackNumber) of a Zoom domain
    isZoom: (number) => zoomRegex.test(bare(number)),
    //id.passcode.options.hostkey: a user part with four fields and a host key at the end
    hasHostKeyForm(number) {
      const match = zoomRegex.exec(bare(number));
      if (!match) {
        return false;
      }
      const fields = match[1].split('.');
      return fields.length === 4 && /^[0-9]{6,10}$/.test(fields[3]);
    },
    //The domain of a CallbackNumber ('sip:123@zoomcrc.com' or '123@zoomcrc.com') is one of the Zoom domains
    isZoomDomain: (address) => domains.includes(domainOf(address))
  };
}
