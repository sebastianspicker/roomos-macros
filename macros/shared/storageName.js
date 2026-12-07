//Storage macros hold the data of the macros (pure: deploy imports it too)
export function isStorageName(name) {
  return /_Storage$/.test(name) || name === 'Memory_Storage';
}
