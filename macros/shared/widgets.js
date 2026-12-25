//Widget events and values of UI extensions: dispatch by exact id, cached SetValue and a guard against slider feedback
import xapi from 'xapi';
import { withTimeout } from './xapi.js';
import { createLogger } from './log.js';

const COMMAND_TIMEOUT_MS = 5000;
//After a slider was released the device may still send older status; feedback in that window would snap the slider back
const RELEASE_WINDOW_MS = 1500;
//A drag whose 'released' event got lost does not block the widget for good
const DRAG_STALE_MS = 10000;

export function createWidgets({ log = createLogger('widgets') } = {}) {
  const handlers = new Map();
  const panelHandlers = new Map();
  const cache = new Map();   // WidgetId -> last value sent
  const drags = new Map();   // WidgetId -> { down, slider, last }
  let started = false;

  function run(handler, event, what) {
    try {
      const result = handler(event);
      if (result && typeof result.catch === 'function') {
        result.catch(e => log.error({ 'Error': e, 'Message': `The handler of ${what} failed`, 'Associated_Function': 'createWidgets()' }));
      }
    } catch (e) {
      log.error({ 'Error': e, 'Message': `The handler of ${what} failed`, 'Associated_Function': 'createWidgets()' });
    }
  }

  //'pressed' or a numeric 'changed' (a toggle sends 'on'/'off') starts a drag, 'released' ends it.
  //Only a widget that sent numeric 'changed' events is a slider and keeps the guard for RELEASE_WINDOW_MS
  function track(event) {
    const id = event.WidgetId;
    const now = Date.now();
    const state = drags.get(id) || { down: false, slider: false, last: 0 };
    const numeric = /^\d+$/.test(String(event.Value));
    if (event.Type === 'pressed' || (event.Type === 'changed' && numeric)) {
      state.down = true;
      state.slider = state.slider || event.Type === 'changed';
      state.last = now;
    } else if (event.Type === 'released') {
      state.down = false;
      state.last = now;
    } else {
      return;
    }
    drags.set(id, state);
  }

  function dragging(id) {
    const state = drags.get(id);
    if (!state) {
      return false;
    }
    const age = Date.now() - state.last;
    //age < 0: the clock stepped back
    return age >= 0 && (state.down ? age < DRAG_STALE_MS : state.slider && age < RELEASE_WINDOW_MS);
  }

  function onAction(event) {
    if (!event || event.WidgetId === undefined) {
      return;
    }
    track(event);
    //The user changed the widget, so the device may no longer show the value that was sent last
    cache.delete(event.WidgetId);
    const handler = handlers.get(event.WidgetId);
    if (handler) {
      run(handler, { Type: event.Type, Value: event.Value, WidgetId: event.WidgetId }, `widget "${event.WidgetId}"`);
    }
  }

  function onPanelClicked(event) {
    const handler = event && panelHandlers.get(event.PanelId);
    if (handler) {
      run(handler, event, `panel "${event.PanelId}"`);
    }
  }

  //One listener per event for all widgets and panels; calling start() again does nothing
  function start() {
    if (started) {
      return;
    }
    started = true;
    try {
      xapi.Event.UserInterface.Extensions.Widget.Action.on(onAction);
      xapi.Event.UserInterface.Extensions.Panel.Clicked.on(onPanelClicked);
    } catch (e) {
      log.error({ 'Error': e, 'Message': 'Cannot listen to widget and panel events', 'Associated_Function': 'start()' });
    }
  }

  //Resolves true when the value was sent
  async function set(id, value) {
    const text = String(value);
    if (cache.get(id) === text || dragging(id)) {
      return false;
    }
    cache.set(id, text);
    try {
      await withTimeout(xapi.Command.UserInterface.Extensions.Widget.SetValue({ WidgetId: id, Value: text }), COMMAND_TIMEOUT_MS, `Widget SetValue ${id}`);
      return true;
    } catch (e) {
      if (cache.get(id) === text) {
        cache.delete(id);
      }
      log.error({ 'Error': e, 'Message': `Setting the widget "${id}" failed`, 'Associated_Function': 'set()' });
      return false;
    }
  }

  async function unset(id) {
    cache.delete(id);
    try {
      await withTimeout(xapi.Command.UserInterface.Extensions.Widget.UnsetValue({ WidgetId: id }), COMMAND_TIMEOUT_MS, `Widget UnsetValue ${id}`);
      return true;
    } catch (e) {
      log.error({ 'Error': e, 'Message': `Unsetting the widget "${id}" failed`, 'Associated_Function': 'unset()' });
      return false;
    }
  }

  return {
    on: (id, handler) => { handlers.set(id, handler); },
    onPanel: (panelId, handler) => { panelHandlers.set(panelId, handler); },
    set,
    unset,
    //After a panel was saved the device has dropped all values
    reset: () => { cache.clear(); },
    start
  };
}

//The first call runs at once, calls within ms afterwards run once, with the latest arguments, when ms have passed.
//fn must handle its own errors
export function throttle(fn, ms) {
  let last = -Infinity;
  let timer;
  let latest;

  function fire(args) {
    last = Date.now();
    fn(...args);
  }

  return (...args) => {
    //Never longer than ms, also when the clock stepped back
    const wait = Math.min(ms, last + ms - Date.now());
    if (wait <= 0) {
      clearTimeout(timer);
      timer = undefined;
      latest = undefined;
      fire(args);
      return;
    }
    latest = args;
    if (timer === undefined) {
      timer = setTimeout(() => {
        timer = undefined;
        const pending = latest;
        latest = undefined;
        if (pending) {
          fire(pending);
        }
      }, wait);
    }
  };
}

export const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

//A value between min and max -> 0..255 of the slider widget
export function toSlider(value, min, max) {
  const number = Number(value);
  if (!(max > min) || isNaN(number)) {
    return 0;
  }
  return Math.round((clamp(number, min, max) - min) / (max - min) * 255);
}

//0..255 of the slider widget -> a value between min and max
export function fromSlider(value, min, max) {
  const number = Number(value);
  if (!(max > min) || isNaN(number)) {
    return min;
  }
  return clamp(Math.round(min + clamp(number, 0, 255) / 255 * (max - min)), min, max);
}

export function onOff(bool) {
  return bool ? 'on' : 'off';
}

export function isOn(value) {
  return value === true || String(value).toLowerCase() === 'on';
}
