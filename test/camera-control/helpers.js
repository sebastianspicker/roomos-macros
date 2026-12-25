// Helpers of the Camera_Control tests: boots dist/Camera_Control.js, optionally with other values in its configuration block
import { commonCommands } from '../../scripts/simulator/devices/commands.js';
import { createBooter, cleanupAll, widget } from '../support/macro-harness.js';
import { alerts, setValues, xmlOf as panelXml, hasWidget as widgetIn, pageOpened, pageClosed } from '../support/ui.js';
import { logsOf } from '../support/logs.js';

export { cleanupAll, widget, alerts, setValues, pageOpened, pageClosed };
export { logsOf as logs };

export const NAME = 'Camera_Control';
export const STORAGE_NAME = 'Camera_Control_Storage';
export const PANEL = 'prjCAM_panel';
export const PREFIX = 'prjCAM_';
export const PAGE_PRESETS = 'prjCAM_page_presets';
export const PAGE_CONTROL = 'prjCAM_page_control';
export const W = {
  presets: 'prjCAM_presets',
  camera: 'prjCAM_camera',
  dpad: 'prjCAM_dpad',
  zoomIn: 'prjCAM_zoom_in',
  zoomOut: 'prjCAM_zoom_out',
  speed: 'prjCAM_speed',
  tracking: 'prjCAM_tracking'
};

// overrides: deep-merged into the configuration of the macro; other options go to bootMacro
const booter = createBooter({ name: NAME });
//The Stop of every axis that the start sends; the tests of the ramps look at what comes after it
const startRamps = new WeakMap();
const countRamps = (run) => {
  startRamps.set(run.mock, run.mock.commandsOf('camera ramp').length);
  return run;
};
export const boot = async (options) => countRamps(await booter.boot(options));
export const restart = async (run, options) => countRamps(await booter.restart(run, options));

export const advance = (run, ms = 0) => run.clock.advance(ms);

// A button press and release (GroupButton: pressed and released both carry the key)
export async function tap(run, id, value) {
  widget(run.mock, id, 'pressed', value);
  await advance(run);
  widget(run.mock, id, 'released', value);
  await advance(run);
}

export const press = async (run, id, value) => {
  widget(run.mock, id, 'pressed', value);
  await advance(run);
};
export const release = async (run, id, value) => {
  widget(run.mock, id, 'released', value);
  await advance(run);
};

// A page is opened and closed again (the panel is saved only while no page of it is open)
export async function visit(run, PageId) {
  pageOpened(run.mock, PageId);
  await advance(run, 100);
  pageClosed(run.mock, PageId);
  await advance(run, 100);
}

export const allRamps = (mock) => mock.commandsOf('camera ramp').map((c) => c.args);
export const ramps = (mock) => allRamps(mock).slice(startRamps.get(mock) ?? 0);
export const resets = (mock) => mock.commandsOf('camera positionreset').map((c) => c.args);
export const sources = (mock) => mock.commandsOf('video input setmainvideosource').map((c) => c.args);
export const trackingCommands = (mock) => mock.commands.filter((c) => c.key.startsWith('cameras speakertrack ')).map((c) => c.key.split(' ')[2]);
export const xmlOf = (mock) => panelXml(mock, PANEL);
export const entryOf = (mock) => mock.getStore(STORAGE_NAME)?.Camera_Control ?? {};

// [{ key, name }] of a GroupButton in the saved XML
export function groupOf(mock, id) {
  const xml = xmlOf(mock);
  const at = xml.indexOf(`<WidgetId>${id}</WidgetId>`);
  if (at < 0) return undefined;
  const end = xml.indexOf('</Widget>', at);
  return [...xml.slice(at, end).matchAll(/<Value><Key>(.*?)<\/Key><Name>(.*?)<\/Name><\/Value>/g)].map((m) => ({ key: m[1], name: m[2] }));
}

export const hasWidget = (mock, id) => widgetIn(mock, id, PANEL);
export const hasPage = (mock, id) => xmlOf(mock).includes(`<PageId>${id}</PageId>`);

// An extraCommands entry that rejects the first `times` calls of a command and then does what the device profile does
export const failingFirst = (key, times = 1) => {
  let calls = 0;
  const normal = commonCommands()[key] ?? ((args, body, api) => api.builtin(key, args, body));
  return { [key]: (args, body, api) => (++calls <= times ? Promise.reject(new Error(`${key} is down`)) : normal(args, body, api)) };
};
