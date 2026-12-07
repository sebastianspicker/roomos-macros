// Helpers of the Language_Selector tests: boots dist/Language_Selector.js, optionally with another macro configuration
import { createBooter, cleanupAll, widget, promptResponse } from '../support/macro-harness.js';
import { commonCommands } from '../../scripts/simulator/devices/commands.js';
import { prompts, alerts, saves as panelSaves, xmlOf, panelName as nameOf, pageOpened, pageClosed } from '../support/ui.js';
import { logsOf, logText } from '../support/logs.js';

export { cleanupAll, widget, promptResponse, prompts, alerts, pageOpened, pageClosed, logsOf, logText };

export const NAME = 'Language_Selector';
export const PREFIX = 'prjLANG_';
export const PANEL = 'prjLANG_panel';
export const PAGE = 'prjLANG_page';
export const LIST = 'prjLANG_list';
export const STORAGE = 'Language_Selector_Storage';
export const LANG = 'UserInterface Language';

// overrides: values of the macro configuration (deep-merged); other options go to bootMacro
export const { boot, restart } = createBooter({ name: NAME });

export const advance = (run, ms = 0) => run.clock.advance(ms);

// A GroupButton tap: pressed, then released, both with the key as Value
export async function tap(run, key, id = LIST) {
  widget(run.mock, id, 'pressed', key);
  await advance(run);
  widget(run.mock, id, 'released', key);
  await advance(run);
}

export async function setLanguage(run, value) {
  run.mock.setConfig(LANG, value);
  await advance(run);
}

export const languageSets = (mock) => mock.configLog.filter((entry) => entry.path === LANG).map((entry) => entry.value);
export const panelCloses = (mock) => mock.recordsOf('panel close');
export const saves = (mock) => panelSaves(mock, PANEL);

// [{ key, name }] of the GroupButton in the saved XML
export function listOf(mock) {
  const xml = xmlOf(mock, PANEL);
  return [...xml.matchAll(/<Value><Key>(.*?)<\/Key><Name>(.*?)<\/Name><\/Value>/g)].map((m) => ({ key: m[1], name: m[2] }));
}

export const panelName = (mock) => nameOf(mock, PANEL);

export const docsWith = (...values) => ({ 'Configuration UserInterface Language': { ValueSpace: { type: 'Literal', Value: values } } });

// A storage macro with an entry of the macro, as an earlier run would have left it
export const storageWith = (entries) => `var memory = ${JSON.stringify({ Language_Selector: entries }, null, 4)}`;
export const entryOf = (mock) => mock.getStore(STORAGE)?.Language_Selector ?? {};

// The first `count` sets of the config wait until release() (the wrapper replaces mock.Config; get, on and once are untouched)
export function holdConfigSets(mock, count = Infinity) {
  const waiting = [];
  let open = false;
  let held = 0;
  const wrap = (node) => new Proxy(function () { }, {
    get(_target, prop) {
      if (typeof prop === 'symbol' || prop === 'then') return undefined;
      if (prop === 'set') return (value) => (open || held++ >= count ? node.set(value) : new Promise((resolve) => waiting.push(resolve)).then(() => node.set(value)));
      if (prop === 'get' || prop === 'on' || prop === 'once') return node[prop];
      return wrap(node[prop]);
    }
  });
  mock.Config = wrap(mock.Config);
  return {
    release() {
      open = true;
      for (const resolve of waiting.splice(0)) resolve();
    }
  };
}

// An extraCommands entry that rejects the first `times` calls of a command and then does what the device profile does
export const failingFirst = (key, times = 1) => {
  let calls = 0;
  const normal = commonCommands()[key] ?? ((args, body, api) => api.builtin(key, args, body));
  return { [key]: (args, body, api) => (++calls <= times ? Promise.reject(new Error(`${key} is down`)) : normal(args, body, api)) };
};
