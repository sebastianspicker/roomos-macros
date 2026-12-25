//The reads of the diagnostics: configuration, status, macros, storage and panels. Each has a timeout and logs what it got
import xapi from 'xapi';
import { attempt, failed, show, errorText, panelSummary } from '../shared/probe.js';
import { probe, log, READ_MS, CONTENT_MS } from './context.js';

//Configuration that USB mode or Cisco's native "Call from laptop" relies on
const CONFIG_PATHS = [
  'Video Monitors',
  'Video Output Connector 1 MonitorRole',
  'Video Output Connector 2 MonitorRole',
  'Video Output Connector 2 Location HorizontalOffset',
  'Video Output Connector 2 Resolution',
  'Video Presentation DefaultSource',
  'Video Input Connector 2 PresentationSelection',
  'Video Input Connector 3 PresentationSelection',
  'Video Output HDMI Passthrough Allowed',
  'Video Output HDMI Passthrough OutputConnector',
  'Video Output HDMI Passthrough AutoDisconnect Enabled',
  'Video Output HDMI Passthrough AutoDisconnect Delay',
  'Audio Output Line 1 Mode',
  'Audio Output Line 1 OutputType',
  'Audio Output HDMI 1 Mode',
  'Audio Output HDMI 2 Mode',
  'Audio Microphones AGC',
  'UserInterface Features HideAll',
  'UserInterface Language',
  'Standby Control',
  'Standby Delay'
];

const STATUS_PATHS = [
  'SystemUnit ProductPlatform',
  'SystemUnit Software DisplayName',
  'Video Input Connector',
  'Video Output Connector',
  'Video Selfview',
  'Conference Presentation LocalInstance',
  'Conference DoNotDisturb',
  'Audio Microphones Mute',
  'Standby State'
];

const STORAGE_MACROS = ['USB_Mode_Storage', 'Memory_Storage'];

//Logs "<rootName> <path>: <value>" for every path and resolves { path: { value } | { error } | { timeout } }
async function readAll(rootName, get, paths) {
  const result = {};
  for (const path of paths) {
    result[path] = await probe.read(`${rootName} ${path}`, () => get(path), READ_MS);
  }
  return result;
}

export const readConfig = () => readAll('Config', path => xapi.config.get(path), CONFIG_PATHS);
export const readStatus = () => readAll('Status', path => xapi.status.get(path), STATUS_PATHS);

//The macros with their Active state ({ ok, entries: [{ Name, Active }] }); only the names are logged
export async function listMacros() {
  const result = await attempt(() => xapi.command('Macros Macro Get'), READ_MS);
  if (failed(result)) {
    log('Macros', show(result));
    return { ok: false, entries: [] };
  }
  const entries = [].concat((result.value && result.value.Macro) || []).map(macro => ({ Name: macro.Name, Active: macro.Active }));
  log('Macros', entries.map(macro => macro.Name));
  return { ok: true, entries };
}

//The state of the macro runtime, logged as the device returns it
export const readRuntime = () => probe.read('Macros Runtime Status', () => xapi.command('Macros Runtime Status'), READ_MS);

//Only the size and the top-level keys are logged, never the stored values. Resolves { [name]: { present, keys } }
export async function describeStorage(macros) {
  const names = macros.entries.map(macro => macro.Name);
  const result = {};
  for (const name of STORAGE_MACROS) {
    if (!names.includes(name)) {
      log(`Storage ${name}`, macros.ok ? 'not present' : '<unknown: the macro list is not available>');
      result[name] = { present: false };
      continue;
    }
    const answer = await attempt(() => xapi.command('Macros Macro Get', { Name: name, Content: 'True' }), CONTENT_MS);
    let description;
    try {
      if (failed(answer)) {
        throw new Error(answer.timeout ? 'timeout' : answer.error);
      }
      const content = String(answer.value.Macro[0].Content);
      let keys = '<not parseable>';
      try {
        keys = Object.keys(JSON.parse(content.slice(content.indexOf('{'), content.lastIndexOf('}') + 1)));
      } catch {
        //Logged as not parseable
      }
      description = { characters: content.length, endsWithSemicolon: /;\s*$/.test(content), keys };
      result[name] = { present: true, keys };
    } catch (e) {
      description = `<not readable: ${errorText(e)}>`;
      result[name] = { present: true };
    }
    log(`Storage ${name}`, description);
  }
  return result;
}

export const readPanels = () => probe.read('UserInterface Extensions List', async () => panelSummary(await xapi.command('UserInterface Extensions List')), READ_MS);

//The resolution is a status of the input source, and the connector names its source. The numbers are usually the same
async function readResolution(connector) {
  const source = await attempt(() => xapi.status.get(`Video Input Connector ${connector} SourceId`), READ_MS);
  const id = failed(source) || !/^\d+$/.test(String(source.value)) ? connector : source.value;
  return attempt(() => xapi.status.get(`Video Input Source ${id} Resolution`), READ_MS);
}

//SignalState and resolution of one video input connector ({ state, resolution } as texts, undefined when not readable)
export async function readSignal(source) {
  if (source === undefined || !/^\d+$/.test(String(source))) {
    return {};
  }
  const [state, resolution] = await Promise.all([
    attempt(() => xapi.status.get(`Video Input Connector ${source} SignalState`), READ_MS),
    readResolution(source)
  ]);
  const size = resolution.value;
  const text = size && typeof size === 'object' && size.Width !== undefined && size.Height !== undefined
    ? `${size.Width}x${size.Height}${size.RefreshRate === undefined ? '' : `@${size.RefreshRate}`}`
    : undefined;
  return { state: failed(state) ? undefined : state.value, resolution: text };
}
