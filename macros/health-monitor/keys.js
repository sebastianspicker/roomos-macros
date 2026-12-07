//Keys of issues: a long text is cut and ends with a short hash of the whole text, so two long texts with the same beginning stay apart
import { hashText } from '../shared/hash.js';
import { MAX_KEY_LENGTH } from './constants.js';

export function capKey(key) {
  return key.length <= MAX_KEY_LENGTH ? key : `${key.slice(0, MAX_KEY_LENGTH - 9)}~${hashText(key)}`;
}
