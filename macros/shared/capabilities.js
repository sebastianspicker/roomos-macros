//What the device supports, asked through xapi.doc() or, where that is missing, by trying the call
import xapi from 'xapi';
import { configNode, withTimeout } from './xapi.js';
import { isMissing } from './common.js';

const PROBE_TIMEOUT_MS = 5000;
//How many paths of one instance are asked a second time (a bound for a device that does not answer at all)
const MAX_SECOND_TRIES = 5;

//ASSUMPTION, to verify on a device: xapi.doc(path) resolves with the documentation of the node as an object whose
//ValueSpace has type 'Literal' (Value: [...]) or 'Integer' (Min, Max as strings), and rejects when the path does not exist
function doc(path) {
  if (typeof xapi.doc !== 'function') {
    return Promise.reject(new Error('xapi.doc is not available'));
  }
  return withTimeout(Promise.resolve().then(() => xapi.doc(path)), PROBE_TIMEOUT_MS, `doc ${path}`);
}

//Whether xapi.doc answers at all (asked with a path every device has); a doc error other than "no such path" or a timeout means no
export async function docUsable() {
  if (typeof xapi.doc !== 'function') {
    return false;
  }
  try {
    await doc('Configuration Audio DefaultVolume');
    return true;
  } catch (e) {
    return isMissing(e);
  }
}

//The definitive results are cached per instance, so each path is asked once; a timeout or another error is not cached
export function createCapabilities() {
  const cache = new Map();
  let secondTries = MAX_SECOND_TRIES;

  //One slow answer must not hide a setting until the next start: a path without a clear answer is asked once more
  async function docTwice(path) {
    try {
      return await doc(path);
    } catch (e) {
      if (typeof xapi.doc !== 'function' || isMissing(e) || secondTries <= 0) {
        throw e;
      }
      secondTries--;
      try {
        return await doc(path);
      } catch (again) {
        //Slow twice: the device does not answer, so no other path is asked twice either
        secondTries = isMissing(again) ? secondTries : 0;
        throw again;
      }
    }
  }

  //load resolves { value, definitive }; only a definitive result is kept (also while it is still being loaded).
  //detailed() resolves the whole result, cached() only its value
  function detailed(key, load) {
    if (!cache.has(key)) {
      const promise = load().then((result) => {
        if (!result.definitive && cache.get(key) === promise) {
          cache.delete(key);
        }
        return result;
      });
      cache.set(key, promise);
    }
    return cache.get(key);
  }
  const cached = (key, load) => detailed(key, load).then((result) => result.value);

  //doc first; when that fails or does not exist, the path counts if a get resolves.
  //false is definitive only when doc and get both say the path is missing
  async function probe(docPath, get) {
    let docMissing;
    try {
      await doc(docPath);
      return { value: true, definitive: true };
    } catch (e) {
      //No doc for the path (or no doc function): try to read it
      docMissing = typeof xapi.doc !== 'function' || isMissing(e);
    }
    try {
      await withTimeout(Promise.resolve().then(get), PROBE_TIMEOUT_MS, `get ${docPath}`);
      return { value: true, definitive: true };
    } catch (e) {
      //Without xapi.doc a missing path and an empty list answer alike ("No match on address expression"): false, but it is not kept
      return { value: false, definitive: isMissing(e) && docMissing && typeof xapi.doc === 'function' };
    }
  }

  const configProbe = (path) => detailed(`config ${path}`, () => probe(`Configuration ${path}`, () => configNode(path).get()));
  const statusProbe = (path) => detailed(`status ${path}`, () => probe(`Status ${path}`, () => xapi.status.get(path)));

  function hasConfig(path) {
    return configProbe(path).then((result) => result.value);
  }

  function hasStatus(path) {
    return statusProbe(path).then((result) => result.value);
  }

  //Without xapi.doc a command cannot be probed (calling it would run it), so fallback is the answer
  function hasCommand(path, options) {
    return commandProbe(path, options).then((result) => result.value);
  }

  function commandProbe(path, { fallback = true } = {}) {
    return detailed(`command ${path} ${fallback}`, async () => {
      if (typeof xapi.doc !== 'function') {
        return { value: fallback, definitive: true };
      }
      try {
        await docTwice(`Command ${path}`);
        return { value: true, definitive: true };
      } catch (e) {
        return { value: false, definitive: isMissing(e) };
      }
    });
  }

  //{ type: 'Literal', values: [...] }, { type: 'Integer', min, max } or undefined
  function valueSpace(path) {
    return cached(`valuespace ${path}`, async () => {
      try {
        const space = (await docTwice(`Configuration ${path}`)).ValueSpace;
        if (space.type === 'Literal') {
          return { value: { type: 'Literal', values: [].concat(space.Value).map(String) }, definitive: true };
        }
        if (space.type === 'Integer' && isFinite(Number(space.Min)) && isFinite(Number(space.Max))) {
          return { value: { type: 'Integer', min: Number(space.Min), max: Number(space.Max) }, definitive: true };
        }
        //An unexpected shape stays the same
        return { value: undefined, definitive: true };
      } catch (e) {
        //No doc, or a timeout
        return { value: undefined, definitive: typeof xapi.doc !== 'function' || isMissing(e) };
      }
    });
  }

  function productPlatform() {
    return cached('platform', async () => {
      try {
        const value = await withTimeout(Promise.resolve().then(() => xapi.Status.SystemUnit.ProductPlatform.get()), PROBE_TIMEOUT_MS, 'ProductPlatform');
        const usable = typeof value === 'string' && value !== '';
        return { value: usable ? value : undefined, definitive: usable };
      } catch {
        return { value: undefined, definitive: false };
      }
    });
  }

  //probe*: the same questions, resolving { value, definitive }; definitive false means the answer is not known (a timeout ...),
  //so a caller can keep an earlier answer instead of treating it as missing
  return {
    hasConfig, hasStatus, hasCommand, valueSpace, productPlatform,
    probeConfig: configProbe, probeStatus: statusProbe, probeCommand: commandProbe
  };
}
