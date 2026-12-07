//The probe of this macro (line prefix [probe], questions with ids) and the small helpers every section uses
import xapi from 'xapi';
import { createProbe, attempt, failed, show, scrub, serialise } from '../shared/probe.js';

export const probe = createProbe({ prefix: 'probe' });
export const { say, ask } = probe;

//Questions that ask several times (each call has its own timeout) may take longer
export const LONG_MS = 120000;

export const keysOf = value => (value && typeof value === 'object' ? Object.keys(value) : []);

export const describeError = e => ({
  message: e && e.message !== undefined ? scrub(e.message) : String(e),
  code: e && e.code !== undefined ? e.code : null,
  json: scrub(serialise(e))
});

export const get = path => xapi.config.get(path);
export const status = path => xapi.status.get(path);

//A configuration value together with the documentation of its leaf
export function askConfig(path) {
  return ask(`Config ${path} (value, doc)`, async q => {
    const value = await attempt(() => get(path));
    const doc = await attempt(() => xapi.doc(`Configuration ${path}`));
    q.answered = !failed(value) || !failed(doc);
    return { value: show(value), doc: show(doc) };
  }, LONG_MS);
}

export const askStatus = path => ask(`Status ${path}`, () => status(path));
export const askConfigTree = path => ask(`Config ${path}`, () => get(path));

//A question that asks the same thing for several keys: { key: value or <unavailable> }; unavailable when all failed
export function askEach(label, keys, fn) {
  return ask(label, async q => {
    const result = {};
    let any = false;
    for (const key of keys) {
      const r = await attempt(() => fn(key));
      result[key] = show(r);
      any = any || !failed(r);
    }
    q.answered = any;
    return result;
  }, LONG_MS);
}
