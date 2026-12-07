//The macro names deploy may write: the macros of scripts/collection.js, never a storage macro
import { MACROS } from '../collection.js';
import { isStorageName } from '../../macros/shared/storageName.js';

export const MACRO_NAMES = MACROS.map(macro => macro.name);

//Names that are never written: storage macros hold the data of the macros
export const isProtectedName = isStorageName;
