//The languages: native names, the list offered (checked against the device) and reading and setting the UI language
import { configNode, attempt, withTimeout, hasOwn } from '../shared/xapi.js';
import { COMMAND_TIMEOUT_MS } from './constants.js';

const LANGUAGE_PATH = 'UserInterface Language';

//Native display names of the RoomOS enum values of UserInterface Language; an unknown value is shown as it is
export const NATIVE_NAMES = {
  Arabic: 'العربية',
  Catalan: 'Català',
  ChineseSimplified: '中文（简体）',
  ChineseTraditional: '中文（繁體）',
  Czech: 'Čeština',
  Danish: 'Dansk',
  Dutch: 'Nederlands',
  English: 'English',
  EnglishUK: 'English (UK)',
  Finnish: 'Suomi',
  French: 'Français',
  FrenchCanadian: 'Français (Canada)',
  German: 'Deutsch',
  Hebrew: 'עברית',
  Hungarian: 'Magyar',
  Italian: 'Italiano',
  Japanese: '日本語',
  Korean: '한국어',
  Norwegian: 'Norsk',
  Polish: 'Polski',
  Portuguese: 'Português',
  PortugueseBrazilian: 'Português (Brasil)',
  Russian: 'Русский',
  Spanish: 'Español',
  SpanishLatin: 'Español (Latinoamérica)',
  Swedish: 'Svenska',
  Turkish: 'Türkçe'
};

export const nativeName = (value) => (hasOwn(NATIVE_NAMES, value) ? NATIVE_NAMES[value] : String(value));

//1 column for up to 4 languages, 2 for more
export const columnsFor = (count) => (count > 4 ? 2 : 1);

//space: the Literal value space of the device, or undefined when it cannot be asked.
//Returns the configured entries that are strings, once each and (with a value space) supported, in the configured order
export function resolveLanguages(configured, space, log) {
  const list = [];
  for (const entry of Array.isArray(configured) ? configured : []) {
    if (typeof entry !== 'string' || entry === '') {
      log.warn({ 'Message': `languages: ${JSON.stringify(entry)} is not a language name and is skipped`, 'Associated_Function': 'resolveLanguages()' });
    } else if (list.includes(entry)) {
      log.warn({ 'Message': `languages: "${entry}" is listed twice, the second entry is skipped`, 'Associated_Function': 'resolveLanguages()' });
    } else if (space && !space.values.includes(entry)) {
      log.warn({ 'Message': `languages: "${entry}" is not supported by this device and is skipped`, 'Associated_Function': 'resolveLanguages()' });
    } else {
      list.push(entry);
    }
  }
  return list;
}

//A Literal value space, else undefined
export const literalSpace = (space) => (space && space.type === 'Literal' ? space : undefined);

//Resolves the language, undefined when it cannot be read
export function readLanguage() {
  return attempt('readLanguage()', `Reading "${LANGUAGE_PATH}"`, () => withTimeout(configNode(LANGUAGE_PATH).get(), COMMAND_TIMEOUT_MS, LANGUAGE_PATH));
}

//Resolves true when the device accepted the language
export function setLanguage(value) {
  return attempt('setLanguage()', `Setting "${LANGUAGE_PATH}" to "${value}"`, async () => {
    await withTimeout(configNode(LANGUAGE_PATH).set(value), COMMAND_TIMEOUT_MS, `Config ${LANGUAGE_PATH}`);
    return true;
  }).then(Boolean);
}
