// Helpers of the Room_Control tests: boots dist/Room_Control.js, optionally with other values in its configuration block
import { commonCommands } from '../../scripts/simulator/devices/commands.js';
import { createBooter, cleanupAll, widget } from '../support/macro-harness.js';
import { alerts, setValues, xmlOf as panelXml } from '../support/ui.js';
import { logsOf } from '../support/logs.js';

export { cleanupAll, alerts, setValues };
export { logsOf as logs };

export const NAME = 'Room_Control';
export const STORAGE_NAME = 'Room_Control_Storage';
export const PANEL = 'prjRC_panel';
export const PREFIX = 'prjRC_';
export const W = {
  volume: 'prjRC_volume',
  volumeText: 'prjRC_volume_text',
  selfview: 'prjRC_selfview',
  standby: 'prjRC_standby',
  speakerTrack: 'prjRC_speakertrack',
  scenes: 'prjRC_scenes',
  sceneEnd: 'prjRC_scene_end'
};

// overrides: deep-merged into the configuration of the macro; other options go to bootMacro
export const { boot, restart } = createBooter({ name: NAME });

export const advance = (run, ms = 0) => run.clock.advance(ms);

// Presses the scene `id` and lets the scene run
export const press = async (run, id) => {
  widget(run.mock, W.scenes, 'pressed', id);
  widget(run.mock, W.scenes, 'released', id);
  await advance(run, 500);
};

export const keys = (mock) => mock.commands.map((c) => c.key);
export const xmlOf = (mock) => panelXml(mock, PANEL);

// A scene with every setting; a deep merge replaces arrays, so a test gives the whole list
export const SCENE_ALL = {
  id: 'all', name: { en: 'All', de: 'Alle' }, cameraPreset: 1, volume: 40, selfview: 'fullscreen', speakerTrack: true, doNotDisturb: true, standby: 'halfwake'
};

// An extraCommands entry that rejects the first `times` calls of a command and then does what the device profile does
export const failingFirst = (key, times = 1) => {
  let calls = 0;
  const normal = commonCommands()[key] ?? ((args, body, api) => api.builtin(key, args, body));
  return { [key]: (args, body, api) => (++calls <= times ? Promise.reject(new Error(`${key} is down`)) : normal(args, body, api)) };
};
