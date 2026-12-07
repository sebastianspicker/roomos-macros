//A wrong value in the configuration falls back to the default with a warning instead of breaking the macro;
//a provider that is not valid is skipped
import { config } from './config.js';
import { isPlainObject } from '../shared/xapi.js';
import { configWarn, isWhole, warnUnknownKeys, checkOneOf, checkIcon, checkLanguageAndTexts } from '../shared/validate.js';
import {
  LOCATIONS, CLEAR_HISTORY, MAX_PROVIDERS, MAX_FAVOURITES, MAX_NAME_LENGTH, MAX_DIGITS, MAX_DELAY_SECONDS, PIN_ASK, MAX_DTMF_LENGTH
} from './constants.js';
import { dialTemplateProblem, dialTemplateUsesPin, dtmfTemplateProblem, buildDialString, buildDtmf, digitsOk } from './rules.js';

const KEYS = ['providers', 'favourites', 'location', 'icon', 'clearCallHistory', 'language', 'texts'];
const rangeOk = (range) => isPlainObject(range) && isWhole(range.min, 1, MAX_DIGITS) && isWhole(range.max, 1, MAX_DIGITS) && range.min <= range.max;

//A provider from the configuration -> { provider } (a normalized copy) or { problem } (a text)
function toProvider(entry) {
  if (!isPlainObject(entry)) {
    return { problem: 'it must be an object' };
  }
  if (typeof entry.id !== 'string' || !/^[A-Za-z0-9_-]{1,32}$/.test(entry.id)) {
    return { problem: 'id must be a text of 1 to 32 characters: letters, digits, _ and -' };
  }
  if (typeof entry.name !== 'string' || entry.name.trim() === '' || entry.name.length > MAX_NAME_LENGTH) {
    return { problem: `name must be a text of 1 to ${MAX_NAME_LENGTH} characters` };
  }
  if (typeof entry.verified !== 'boolean') {
    return { problem: 'verified must be true or false' };
  }
  const templateProblem = dialTemplateProblem(entry.dialTemplate);
  if (templateProblem) {
    return { problem: templateProblem };
  }
  if (!rangeOk(entry.numberDigits)) {
    return { problem: `numberDigits must be { min, max } of whole numbers from 1 to ${MAX_DIGITS} with min not above max` };
  }
  const source = entry.pin === undefined ? { ask: 'never' } : entry.pin;
  if (!isPlainObject(source) || !PIN_ASK.includes(source.ask)) {
    return { problem: "pin.ask must be 'never', 'optional' or 'required'" };
  }
  const usesPin = dialTemplateUsesPin(entry.dialTemplate);
  let pin = { ask: 'never', digits: { min: 1, max: 1 }, dtmfTemplate: '', delaySeconds: 0 };
  if (source.ask !== 'never') {
    if (!rangeOk(source.digits)) {
      return { problem: `pin.digits must be { min, max } of whole numbers from 1 to ${MAX_DIGITS} with min not above max` };
    }
    const dtmfProblem = dtmfTemplateProblem(source.dtmfTemplate);
    if (dtmfProblem) {
      return { problem: `pin.${dtmfProblem}` };
    }
    if (!isWhole(source.delaySeconds, 0, MAX_DELAY_SECONDS)) {
      return { problem: `pin.delaySeconds must be a whole number from 0 to ${MAX_DELAY_SECONDS}` };
    }
    if (source.dtmfTemplate === '' && !usesPin) {
      return { problem: 'the PIN would be asked for but used nowhere: set pin.dtmfTemplate or put {pin} into dialTemplate' };
    }
    pin = {
      ask: source.ask,
      digits: { min: source.digits.min, max: source.digits.max },
      dtmfTemplate: source.dtmfTemplate,
      delaySeconds: source.delaySeconds
    };
  }
  if (usesPin && pin.ask !== 'required') {
    return { problem: "dialTemplate has {pin}, so pin.ask must be 'required'" };
  }
  const provider = {
    id: entry.id,
    name: entry.name.trim(),
    verified: entry.verified,
    dialTemplate: entry.dialTemplate,
    numberDigits: { min: entry.numberDigits.min, max: entry.numberDigits.max },
    pin
  };
  //The longest entries must give valid strings, so a template that cannot is found now and not at the first dial
  const longest = { number: '1'.repeat(provider.numberDigits.max), pin: '1'.repeat(pin.digits.max) };
  if (buildDialString(provider, longest.number, longest.pin) === undefined) {
    return { problem: 'dialTemplate does not give a valid user@host address' };
  }
  if (pin.ask !== 'never' && pin.dtmfTemplate !== '' && buildDtmf(provider, longest.pin) === undefined) {
    return { problem: `pin.dtmfTemplate gives more than ${MAX_DTMF_LENGTH} characters` };
  }
  return { provider };
}

const FAVOURITE_KEYS = ['id', 'name', 'provider', 'number'];
const nameOk = (value) => typeof value === 'string' && value.trim() !== '' && value.length <= MAX_NAME_LENGTH;

//A favourite from the configuration -> { favourite } or { problem }. A problem never quotes the number
function toFavourite(entry, providers) {
  if (!isPlainObject(entry)) {
    return { problem: 'it must be an object' };
  }
  //A favourite holds nothing but these four keys; a key that looks like a PIN gets its own text. Only the name of the key is quoted
  const extra = Object.keys(entry).find((key) => !FAVOURITE_KEYS.includes(key));
  if (extra !== undefined) {
    return { problem: /pin|passcode|password|dtmf/i.test(extra)
      ? 'a favourite must not hold a PIN: PINs are entered only on the touch panel'
      : `"${extra.replace(/\d{4,}/g, '•••').slice(0, 30)}" is not an option of a favourite (id, name, provider, number)` };
  }
  if (typeof entry.id !== 'string' || !/^[A-Za-z0-9_-]{1,20}$/.test(entry.id)) {
    return { problem: 'id must be a text of 1 to 20 characters: letters, digits, _ and -' };
  }
  const named = isPlainObject(entry.name) ? entry.name : { en: entry.name, de: entry.name };
  if (!nameOk(named.en) || !nameOk(named.de)) {
    return { problem: `name must be a text or { en, de } of texts of 1 to ${MAX_NAME_LENGTH} characters` };
  }
  //The id and the names are logged and shown: they must not hold the number or any other long run of digits
  const shown = [entry.id, named.en, named.de];
  if (shown.some((text) => /\d{4,}/.test(text) || (typeof entry.number === 'string' && entry.number !== '' && text.includes(entry.number)))) {
    return { problem: 'id and name must not contain the number or a run of 4 or more digits' };
  }
  const provider = typeof entry.provider === 'string' ? providers.find((other) => other.id === entry.provider) : undefined;
  if (provider === undefined) {
    return { problem: 'provider must be the id of a valid provider' };
  }
  if (!digitsOk(entry.number, provider.numberDigits)) {
    return { problem: `number must be a text of ${provider.numberDigits.min} to ${provider.numberDigits.max} digits (numberDigits of the provider)` };
  }
  return { favourite: { id: entry.id, name: { en: named.en.trim(), de: named.de.trim() }, provider: provider.id, number: entry.number } };
}

export function checkConfig(log) {
  const warn = configWarn(log);

  warnUnknownKeys(config, KEYS, warn, 'SIP_Join');
  const valid = [];
  if (Array.isArray(config.providers)) {
    config.providers.forEach((entry, index) => {
      const { provider, problem } = toProvider(entry);
      if (problem) {
        warn(`providers[${index}] is skipped: ${problem}`);
      } else if (valid.some((other) => other.id === provider.id)) {
        warn(`providers[${index}] is skipped: the id "${provider.id}" is used already`);
      } else {
        valid.push(provider);
      }
    });
  } else {
    warn('providers must be a list');
  }
  if (valid.length > MAX_PROVIDERS) {
    warn(`At most ${MAX_PROVIDERS} providers are used, the others are left out`);
  }
  config.providers = valid.slice(0, MAX_PROVIDERS);
  if (config.providers.length === 0) {
    warn('No valid provider is configured, the SIP_Join button is not shown');
  }
  const favourites = [];
  if (Array.isArray(config.favourites)) {
    config.favourites.forEach((entry, index) => {
      const { favourite, problem } = toFavourite(entry, config.providers);
      if (problem) {
        warn(`favourites[${index}] is skipped: ${problem}`);
      } else if (favourites.some((other) => other.id.toLowerCase() === favourite.id.toLowerCase())) {
        warn(`favourites[${index}] is skipped: the id "${favourite.id}" is used already`);
      } else {
        favourites.push(favourite);
      }
    });
  } else {
    warn('favourites must be a list, none is used');
  }
  if (favourites.length > MAX_FAVOURITES) {
    warn(`At most ${MAX_FAVOURITES} favourites are used, the others are left out`);
  }
  config.favourites = favourites.slice(0, MAX_FAVOURITES);
  for (const provider of config.providers.filter((entry) => dialTemplateUsesPin(entry.dialTemplate))) {
    warn(`Provider "${provider.id}" has {pin} in its dialTemplate: the PIN is part of the dialled address and shows in the call UI and in Recents. Prefer pin.dtmfTemplate (see clearCallHistory)`);
  }
  for (const provider of config.providers.filter((entry) => !entry.verified)) {
    log.info({ 'Message': `Provider "${provider.id}" (unverified): confirm the dial format with the provider before use`, 'Associated_Function': 'checkConfig()' });
  }

  checkOneOf(config, 'location', LOCATIONS, 'HomeScreen', warn);
  checkIcon(config, 'Briefing', warn);
  checkOneOf(config, 'clearCallHistory', CLEAR_HISTORY, 'auto', warn);
  checkLanguageAndTexts(config, warn);
}
