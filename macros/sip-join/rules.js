//The rules for the templates, the entries and the strings that are built from them, as pure functions
import { isHostname } from '../shared/hostname.js';
import { MAX_TEMPLATE_LENGTH, MAX_DTMF_LENGTH } from './constants.js';

//Literal characters of a dial template (the one @ is checked separately)
const LITERAL_REGEX = /^[A-Za-z0-9.@_+*#-]*$/;
const DTMF_LITERAL_REGEX = /^[0-9*#]*$/;
const PLACEHOLDER_SPLIT = /\{number\}|\{pin\}/;
//user@host: the user part has no @, the host is checked with isHostname
const DIAL_REGEX = /^([A-Za-z0-9._+*#-]+)@([A-Za-z0-9.-]+)$/;
const DTMF_REGEX = /^[0-9*#]+$/;

const count = (text, needle) => text.split(needle).length - 1;

//An entry is checked as a whole: digits only, so it can never change the structure of a dial string
export const digitsOk = (value, range) => typeof value === 'string' && /^[0-9]+$/.test(value) && value.length >= range.min && value.length <= range.max;

//Placeholders are replaced in one pass: a value is never scanned for placeholders again
const fill = (template, values) => template.replace(/\{(number|pin)\}/g, (match, name) => values[name]);

//The dial string is valid when it is user@host with a valid host name
export function isDialString(value) {
  const match = typeof value === 'string' ? DIAL_REGEX.exec(value) : null;
  return match !== null && isHostname(match[2]);
}

//A problem of a dial template as a text, undefined when it is valid
export function dialTemplateProblem(template) {
  if (typeof template !== 'string' || template.length === 0 || template.length > MAX_TEMPLATE_LENGTH) {
    return `dialTemplate must be a text of 1 to ${MAX_TEMPLATE_LENGTH} characters`;
  }
  if (count(template, '{number}') !== 1) {
    return 'dialTemplate must contain {number} exactly once';
  }
  if (count(template, '{pin}') > 1) {
    return 'dialTemplate may contain {pin} only once';
  }
  if (!template.split(PLACEHOLDER_SPLIT).every((part) => LITERAL_REGEX.test(part))) {
    return 'dialTemplate may only hold {number}, {pin} and the characters A-Z a-z 0-9 . @ _ + * # -';
  }
  const at = template.indexOf('@');
  if (at <= 0 || template.indexOf('@', at + 1) >= 0) {
    return 'dialTemplate must have exactly one @ with a user part in front of it';
  }
  if (Math.max(template.indexOf('{number}'), template.indexOf('{pin}')) > at) {
    return 'the placeholders of dialTemplate must be in front of the @';
  }
  if (!isHostname(template.slice(at + 1))) {
    return 'the part of dialTemplate after the @ must be a valid host name';
  }
  return undefined;
}

export const dialTemplateUsesPin = (template) => template.includes('{pin}');

//A problem of a dtmf template as a text, undefined when it is valid. '' sends nothing
export function dtmfTemplateProblem(template) {
  if (typeof template !== 'string') {
    return 'dtmfTemplate must be a text';
  }
  if (template === '') {
    return undefined;
  }
  if (count(template, '{pin}') < 1) {
    return 'dtmfTemplate must contain {pin}';
  }
  if (!template.split('{pin}').every((part) => DTMF_LITERAL_REGEX.test(part))) {
    return 'dtmfTemplate may only hold {pin} and the characters 0-9 * #';
  }
  return undefined;
}

//The string to dial, or undefined when an entry or the result is not valid. provider: { dialTemplate, numberDigits, pin }
export function buildDialString(provider, number, pin) {
  if (!digitsOk(number, provider.numberDigits)) {
    return undefined;
  }
  if (dialTemplateUsesPin(provider.dialTemplate) && !digitsOk(pin, provider.pin.digits)) {
    return undefined;
  }
  const result = fill(provider.dialTemplate, { number, pin });
  //Checked again as a whole, and the host must be the one of the template
  const host = provider.dialTemplate.slice(provider.dialTemplate.indexOf('@') + 1);
  return isDialString(result) && result.endsWith(`@${host}`) ? result : undefined;
}

//The DTMF to send, or undefined when the PIN or the result is not valid
export function buildDtmf(provider, pin) {
  if (!digitsOk(pin, provider.pin.digits) || provider.pin.dtmfTemplate === '') {
    return undefined;
  }
  const result = provider.pin.dtmfTemplate.replace(/\{pin\}/g, () => pin);
  return DTMF_REGEX.test(result) && result.length <= MAX_DTMF_LENGTH ? result : undefined;
}
