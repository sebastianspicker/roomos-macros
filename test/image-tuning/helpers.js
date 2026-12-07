// Helpers of the Image_Tuning tests: boots dist/Image_Tuning.js, optionally with other values in its configuration block
import { createBooter, bootReady, cleanupAll, widget, panelClicked } from '../support/macro-harness.js';
import { configVariant } from '../support/variant.js';
import { setValues, saves, xmlOf as panelXml, hasWidget as widgetIn, pageOpened, pageClosed } from '../support/ui.js';
import { warnings, errors, infoLines } from '../support/logs.js';

export { cleanupAll, widget, panelClicked, setValues, saves, pageOpened, pageClosed, warnings, errors, infoLines };

export const NAME = 'Image_Tuning';
export const STORAGE_NAME = 'Image_Tuning_Storage';
export const PANEL = 'prjIMG_panel';
export const PREFIX = 'prjIMG_';
export const PAGE_IMAGE = 'prjIMG_page_image';
export const PAGE_LOOKS = 'prjIMG_page_looks';
export const W = {
  camera: 'prjIMG_camera',
  saturation: 'prjIMG_colorsaturation',
  exposure: 'prjIMG_exposurecompensation',
  brightness: 'prjIMG_brightness',
  brightnessAuto: 'prjIMG_brightness_auto',
  whitebalance: 'prjIMG_whitebalance',
  whitebalanceAuto: 'prjIMG_whitebalance_auto',
  gamma: 'prjIMG_gamma',
  gammaAuto: 'prjIMG_gamma_auto',
  backlight: 'prjIMG_backlight',
  bw: 'prjIMG_bw',
  reset: 'prjIMG_reset',
  status: 'prjIMG_status'
};
export const adminLook = (i) => `prjIMG_look_a${i}`;
export const userApply = (i) => `prjIMG_look_u${i}_apply`;
export const userSave = (i) => `prjIMG_look_u${i}_save`;

// Room 55 paths of camera 1
export const P = {
  brightness: 'Cameras Camera 1 Brightness DefaultLevel',
  brightnessMode: 'Cameras Camera 1 Brightness Mode',
  whitebalance: 'Cameras Camera 1 Whitebalance Level',
  whitebalanceMode: 'Cameras Camera 1 Whitebalance Mode',
  gamma: 'Cameras Camera 1 Gamma Level',
  gammaMode: 'Cameras Camera 1 Gamma Mode',
  backlight: 'Cameras Camera 1 Backlight DefaultMode',
  // Desk Pro (documented without the camera index)
  saturation: 'Cameras Camera ColorSaturation Level',
  exposure: 'Cameras Camera ExposureCompensation Level'
};

// overrides: deep-merged into the configuration of the macro; other options go to bootMacro
export const { boot, restart } = createBooter({ name: NAME });

// Boots with code that runs before the macro (the mock is globalThis.__xapi), for example to make a call fail during the start
export async function bootWithPrelude(prelude, { overrides = {}, ...options } = {}) {
  const file = configVariant(NAME, overrides, { prelude });
  const run = await bootReady({ name: NAME, file, ...options });
  return { ...run, file };
}

export const advance = (run, ms = 0) => run.clock.advance(ms);

export async function spin(run, id, value = 'increment') {
  widget(run.mock, id, 'clicked', value);
  await advance(run);
}

export async function toggle(run, id, on) {
  widget(run.mock, id, 'changed', on ? 'on' : 'off');
  await advance(run);
}

export async function click(run, id) {
  widget(run.mock, id, 'pressed', '');
  widget(run.mock, id, 'released', '');
  widget(run.mock, id, 'clicked', '');
  await advance(run);
}

export async function open(run, page = PAGE_IMAGE) {
  pageOpened(run.mock, page);
  await advance(run, 100);
}

// The configuration writes since `from` (an index into mock.configLog): [[path, value]]
export const writes = (mock, from = 0) => mock.configLog.slice(from).map(({ path, value }) => [path, value]);
export const shown = (mock, id) => mock.widgets.get(id);
export const xmlOf = (mock) => panelXml(mock, PANEL);
export const hasWidget = (mock, id) => widgetIn(mock, id, PANEL);
export const entryOf = (mock) => mock.getStore(STORAGE_NAME)?.Image_Tuning ?? {};
export const storageWith = (entry) => ({ [STORAGE_NAME]: `var memory = ${JSON.stringify({ Image_Tuning: entry })}` });

// The row names of the saved panel, in order
export const rowNames = (mock) => [...xmlOf(mock).matchAll(/<Row><Name>(.*?)<\/Name>/g)].map((m) => m[1]);

// [{ key, name }] of a GroupButton in the saved XML
export function groupOf(mock, id) {
  const xml = xmlOf(mock);
  const at = xml.indexOf(`<WidgetId>${id}</WidgetId>`);
  if (at < 0) return undefined;
  const end = xml.indexOf('</Widget>', at);
  return [...xml.slice(at, end).matchAll(/<Value><Key>(.*?)<\/Key><Name>(.*?)<\/Name><\/Value>/g)].map((m) => ({ key: m[1], name: m[2] }));
}
