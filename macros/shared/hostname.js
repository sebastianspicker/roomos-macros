//A host name: labels of letters, digits and hyphens (no hyphen at the ends), separated by dots
const HOSTNAME_REGEX = /^(?=.{1,253}$)[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*$/;

export const isHostname = (value) => typeof value === 'string' && HOSTNAME_REGEX.test(value);

//The host of a dial template or of the number of a call-history entry: 'sip:4711@Host.example:5060;transport=tcp' -> 'host.example'
export function hostOf(address) {
  const text = String(address === undefined || address === null ? '' : address);
  const afterAt = text.slice(text.lastIndexOf('@') + 1).replace(/^[A-Za-z]+:(?=\/\/)/, '');
  return afterAt.split(/[;:?\s>]/)[0].toLowerCase().replace(/\.$/, '');
}
