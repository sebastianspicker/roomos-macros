//Module hooks of the simulator, registered when this module is imported (that is its purpose; the hooks are global and
//ES modules are cached, so every importer shares one registration). They do two things:
//- the bare specifier 'xapi' resolves to the mock entry module (xapiEntry.js)
//- registerSource(name, source) serves macro source text at a URL of its own through the load hook, so no file is written
import { registerHooks } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ENTRY_URL = pathToFileURL(fileURLToPath(new URL('./xapiEntry.js', import.meta.url))).href;
const SOURCE_PREFIX = 'file:///roomos-simulator/';

//URL -> source of the modules that are registered and not loaded yet
const sources = new Map();
let counter = 0;

//Returns a fresh URL ending in /<name>.js (macros take their name from the last path segment of import.meta.url).
//The source is served once: the load hook deletes the entry, so the map does not grow over a run
export function registerSource(name, source) {
  const url = `${SOURCE_PREFIX}${++counter}/${name}.js`;
  sources.set(url, source);
  return url;
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'xapi') return { url: ENTRY_URL, shortCircuit: true };
    if (sources.has(specifier)) return { url: specifier, format: 'module', shortCircuit: true };
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (!sources.has(url)) return nextLoad(url, context);
    const source = sources.get(url);
    sources.delete(url);
    return { format: 'module', source, shortCircuit: true };
  }
});
