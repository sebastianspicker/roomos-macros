//The module the macro receives for `import xapi from 'xapi'`.
//Every access is delegated to the mock instance currently in globalThis.__xapi,
//so each boot() can swap in a fresh mock.
export default new Proxy({}, {
  get(_target, prop) {
    return globalThis.__xapi?.[prop];
  }
});
