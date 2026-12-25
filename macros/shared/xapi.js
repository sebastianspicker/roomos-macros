//Generic helpers around the xAPI, shared by the bundled macros: sleep, key paths, safe config access and the transition queue
import xapi from 'xapi';

//*****[Helpers]************************/
export function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

export function escapeXml(text) {
  return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function hasOwn(obj, key) {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

//How long the device may take to answer a read of a configuration
const GET_TIMEOUT_MS = 15000;

//The deadline is a chain of short timers rather than one long one, so it also holds when timers fire early
const TIMEOUT_TICK_MS = 500;

export function withTimeout(promise, ms, label) {
  return new Promise((resolve, reject) => {
    let ticks = Math.max(1, Math.ceil(ms / TIMEOUT_TICK_MS));
    let timer;
    const tick = () => {
      timer = setTimeout(() => {
        if (--ticks > 0) {
          tick();
        } else {
          reject(new Error(`${label} timed out after ${ms} ms`));
        }
      }, TIMEOUT_TICK_MS);
    };
    tick();
    Promise.resolve(promise).then((value) => {
      clearTimeout(timer);
      resolve(value);
    }, (e) => {
      clearTimeout(timer);
      reject(e);
    });
  });
}

export function getKey(obj, key) {
  return key.split('.').reduce((node, part) => (node === undefined || node === null ? undefined : node[part]), obj);
}

export function setKey(obj, key, value) {
  const parts = key.split('.');
  const last = parts.pop();
  let node = obj;
  for (const part of parts) {
    node = node[part] = node[part] || {};
  }
  node[last] = value;
}

//'Video Output Connector 2 MonitorRole' -> xapi.Config.Video.Output.Connector[2].MonitorRole
export function configNode(path) {
  return path.split(' ').reduce((node, part) => node[part], xapi.Config);
}

//Runs one xAPI call; a failure is logged and resolves undefined so the calling sequence carries on
export async function attempt(context, description, task) {
  try {
    return await task();
  } catch (e) {
    console.warn({ 'Error': e, 'Message': `${description} failed`, 'Associated_Function': context });
    return undefined;
  }
}

//A read that never answers must not stop the macro that waits for it
export function getConfig(path, context) {
  return attempt(context, `Reading "${path}"`, () => withTimeout(configNode(path).get(), GET_TIMEOUT_MS, `Configuration ${path}`));
}

//Resolves the paths that could not be set; skipped undefined values are not failures
export async function applyConfig(settings, context) {
  const failed = [];
  for (const [path, value] of settings) {
    if (value === undefined) {
      console.warn({ 'Message': `No value for "${path}", skipped`, 'Associated_Function': context });
      continue;
    }
    if (!await attempt(context, `Setting "${path}" to "${value}"`, () => configNode(path).set(value).then(() => true))) {
      failed.push(path);
    }
  }
  return failed;
}

//Runs tasks one at a time. A task that hangs (e.g. an xAPI call that never answers) is given up after timeoutMs
//so the queue moves on; a failure is logged with logDetails added
export function createTransitionQueue({ timeoutMs, logDetails = {} }) {
  let transitionQueue = Promise.resolve();

  function queueTransition(name, task) {
    transitionQueue = transitionQueue.then(() => withTimeout(Promise.resolve().then(task), timeoutMs, name)).catch((e) => {
      console.error({ 'Error': e, 'Message': `${name} failed`, ...logDetails });
    });
    return transitionQueue;
  }

  function currentTransition() {
    return transitionQueue;
  }

  return { queueTransition, currentTransition };
}
