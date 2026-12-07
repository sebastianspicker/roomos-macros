// Helpers of the Audio_Tuning tests: boots dist/Audio_Tuning.js on a profile with its audio settings (opt-in), optionally with other
// values in its configuration block
import { createBooter, bootReady, cleanupAll, widget, panelClicked, textInput } from '../support/macro-harness.js';
import { configVariant } from '../support/variant.js';
import { saves, xmlOf as panelXml, hasWidget as widgetIn, pageOpened, pageClosed, inputs } from '../support/ui.js';
import { warnings, errors, infoLines } from '../support/logs.js';
import { pinActions } from '../support/pin.js';

export { cleanupAll, widget, panelClicked, textInput, saves, pageOpened, pageClosed, inputs, warnings, errors, infoLines };

export const NAME = 'Audio_Tuning';
export const STORAGE_NAME = 'Audio_Tuning_Storage';
export const PANEL = 'prjAUD_panel';
export const PREFIX = 'prjAUD_';
export const PIN_ID = 'prjAUD_pin';
export const PIN = '4711';
export const page = (name) => `prjAUD_page_${name}`;
export const id = (key) => `prjAUD_${key.toLowerCase().replace('.', '_')}`;
export const W = { music: 'prjAUD_musicmode', reset: 'prjAUD_reset', status: 'prjAUD_status' };
export const adminLook = (i) => `prjAUD_look_a${i}`;
export const userApply = (i) => `prjAUD_look_u${i}_apply`;
export const userSave = (i) => `prjAUD_look_u${i}_save`;

// The runtime commands the profiles document: they switch the status like a device (the mock knows none of them by itself)
export const AUDIO_COMMANDS = {
  'audio microphones noiseremoval activate': (_args, _body, api) => { api.status.set('Audio Microphones NoiseRemoval', 'On'); },
  'audio microphones noiseremoval deactivate': (_args, _body, api) => { api.status.set('Audio Microphones NoiseRemoval', 'Off'); },
  'audio microphones musicmode start': (_args, _body, api) => { api.status.set('Audio Microphones MusicMode', 'On'); },
  'audio microphones musicmode stop': (_args, _body, api) => { api.status.set('Audio Microphones MusicMode', 'Off'); },
  'audio equalizer update': () => {}
};

// overrides: deep-merged into the configuration of the macro; other options go to bootMacro
export const { boot, restart } = createBooter({ name: NAME, defaults: { audio: true, extraCommands: AUDIO_COMMANDS }, restartDefaults: { extraCommands: AUDIO_COMMANDS } });

// Boots with code that runs before the macro (the mock is globalThis.__xapi), for example to make the storage fail
export async function bootWithPrelude(prelude, { overrides = {}, ...options } = {}) {
  const file = configVariant(NAME, overrides, { prelude });
  const run = await bootReady({ name: NAME, file, audio: true, extraCommands: AUDIO_COMMANDS, ...options });
  return { ...run, file };
}

export const advance = (run, ms = 0) => run.clock.advance(ms);
export const { press, enterPin, cancelPin } = pinActions(PIN_ID, PIN);

export async function spin(run, key, value = 'increment') {
  widget(run.mock, id(key), 'clicked', value);
  await advance(run);
}

export async function toggle(run, widgetId, on) {
  widget(run.mock, widgetId, 'changed', on ? 'on' : 'off');
  await advance(run);
}

export async function click(run, widgetId) {
  widget(run.mock, widgetId, 'clicked', '');
  await advance(run);
}

// The configuration writes since `from` (an index into mock.configLog): [[path, value]]
export const writes = (mock, from = 0) => mock.configLog.slice(from).map(({ path, value }) => [path, value]);
export const commands = (mock, key) => mock.commandsOf(key).map((c) => c.args ?? {});
export const shown = (mock, widgetId) => mock.widgets.get(widgetId);
export const xmlOf = (mock) => panelXml(mock, PANEL);
export const hasWidget = (mock, widgetId) => widgetIn(mock, widgetId, PANEL);
export const entryOf = (mock) => mock.getStore(STORAGE_NAME)?.Audio_Tuning ?? {};
export const storageWith = (entry) => ({ [STORAGE_NAME]: `var memory = ${JSON.stringify({ Audio_Tuning: entry })}` });

// The page names and, per page, the row names of the saved panel
export function pagesOf(mock) {
  return [...xmlOf(mock).matchAll(/<Page><Name>(.*?)<\/Name>([\s\S]*?)<PageId>(.*?)<\/PageId>/g)]
    .map((m) => ({ id: m[3], name: m[1], rows: [...m[2].matchAll(/<Row><Name>(.*?)<\/Name>/g)].map((r) => r[1]) }));
}
export const rowsOf = (mock, name) => pagesOf(mock).find((p) => p.id === page(name))?.rows;
