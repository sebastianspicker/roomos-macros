//Storage in the macro USB_Mode_Storage, and the one-time migration from the legacy Memory_Storage
//(the engine is macros/shared/storage.js)
import { macroName } from './constants.js';
import { createStorage } from '../shared/storage.js';

export { storageError } from '../shared/storage.js';

//--__--__--__--__--__--__
//Memory Related Macros

const STORAGE_MACRO = 'USB_Mode_Storage';
//Shared with other macros (e.g. Join Zoom); only ever read, for the migration
const LEGACY_STORAGE_MACRO = 'Memory_Storage';
const STORAGE_TEMPLATE = `var memory = {
	"./_$Info": "Storage of the USB Mode macro, do not edit"
}`;

const storage = createStorage({
  storageMacro: STORAGE_MACRO,
  template: STORAGE_TEMPLATE,
  localScript: macroName,
  legacyStorageMacro: LEGACY_STORAGE_MACRO,
  logValues: false
});

//Code 'NOT_FOUND' (storageError): the key is not stored; 'STORAGE_ERROR': USB_Mode_Storage could not be read, parsed or written
export const mem = {
  'localScript': storage.localScript,
  'read': storage.read,
  'write': storage.write
};

//Creates USB_Mode_Storage when missing (existing data is never overwritten), then copies the entry of an earlier
//version from Memory_Storage once
export const { memoryInit } = storage;
