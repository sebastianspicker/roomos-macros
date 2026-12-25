//Registering listeners so that an unknown path or a failing handler never stops the macro

//root: xapi.Status or xapi.Event, path: ['Standby', 'State']
export function listen(root, path, handler, log) {
  try {
    path.reduce((node, part) => node[part], root).on(handler);
  } catch (e) {
    log.warn({ 'Error': e, 'Message': `Cannot watch ${path.join(' ')}`, 'Associated_Function': 'listen()' });
  }
}

//An event handler that returns a promise must not leave a rejection behind
export function guarded(log, what, handler) {
  return (event) => {
    try {
      const result = handler(event);
      if (result && typeof result.catch === 'function') {
        result.catch((e) => log.error({ 'Error': e, 'Message': `${what} failed`, 'Associated_Function': 'guarded()' }));
      }
    } catch (e) {
      log.error({ 'Error': e, 'Message': `${what} failed`, 'Associated_Function': 'guarded()' });
    }
  };
}

//Calls every listener with args; a listener that throws is logged (message what, Associated_Function context) and the others still run
export function emitAll(listeners, args, log, what, context = 'notify()') {
  for (const fn of listeners) {
    try {
      fn(...args);
    } catch (e) {
      log.error({ 'Error': e, 'Message': what, 'Associated_Function': context });
    }
  }
}

//step(what, task, fallback) runs one part of the start: a part that fails is logged, resolves fallback and does not stop the others
export function createStep(log) {
  return async (what, task, fallback) => {
    try {
      return await task();
    } catch (e) {
      log.error({ 'Error': e, 'Message': `${what} failed to start, the rest keeps working`, 'Associated_Function': 'step()' });
      return fallback;
    }
  };
}
