//Text lookup and language detection
import { config, texts } from './config.js';
import { state } from './state.js';
import { getConfig } from './xapiUtils.js';

export function t(key) {
  return (texts[state.language] && texts[state.language][key]) || texts.en[key];
}

export async function detectLanguage() {
  if (config.language !== 'auto') {
    return texts[config.language] ? config.language : 'en';
  }
  const uiLanguage = await getConfig('UserInterface Language', 'detectLanguage()');
  return uiLanguage === 'German' ? 'de' : 'en';
}
