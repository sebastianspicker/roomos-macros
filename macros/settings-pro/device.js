//The settings of the device that the panel shows and changes: config paths, change listeners (registered before the first read),
//a cache of the last values, and what the device supports
import xapi from 'xapi';
import { attempt, withTimeout, configNode } from '../shared/xapi.js';
import { isMissing, runCommand, showAlert } from '../shared/common.js';
import { redactText } from '../shared/http.js';
import { COMMAND_TIMEOUT_MS, FG_MIN, FG_MAX, FG_SCALE_MIN } from './constants.js';

export { runCommand, showAlert };

const DOC_TIMEOUT_MS = 5000;

//key -> Configuration path. The values are the raw strings of the device ('On', 'Off', '70', ...)
export const PATHS = {
  ultrasound: 'Audio Ultrasound MaxVolume',
  hideAll: 'UserInterface Features HideAll',
  halfwake: 'Standby Halfwake Mode',
  usbc: 'Audio Input USBC 1 Level',
  shareAudio: 'Audio Input HDMI 1 VideoAssociation MuteOnInactiveVideo',
  keepWebData: 'RoomCleanup AutoRun ContentType WebData',
  debugging: 'WebEngine RemoteDebugging'
};

export const COMMANDS = {
  stStart: 'Cameras SpeakerTrack Diagnostics Start',
  stStop: 'Cameras SpeakerTrack Diagnostics Stop',
  foreground: 'Cameras Background ForegroundParameters Set',
  clearWebData: 'WebEngine DeleteStorage'
};

export function createSettings({ log }) {
  const values = {};
  const seen = {};
  const listeners = [];

  function notify(key) {
    for (const fn of listeners) {
      try {
        fn(key);
      } catch (e) {
        log.error({ 'Error': e, 'Message': 'A settings listener failed', 'Associated_Function': 'notify()' });
      }
    }
  }

  //Registers the change listeners of the keys; an unknown path never stops the start. quiet: a path that may not exist is
  //only logged at debug level
  function watch(keys, { quiet = false } = {}) {
    for (const key of keys) {
      try {
        configNode(PATHS[key]).on((value) => {
          seen[key] = true;
          values[key] = value === undefined || value === null ? undefined : String(value);
          notify(key);
        });
      } catch (e) {
        log[quiet ? 'debug' : 'warn']({ 'Error': e, 'Message': `Cannot watch Configuration ${PATHS[key]}`, 'Associated_Function': 'watch()' });
      }
    }
  }

  //Resolves the value as text, undefined when it cannot be read
  async function read(key) {
    const value = await attempt('read()', `Reading "${PATHS[key]}"`, () => withTimeout(configNode(PATHS[key]).get(), COMMAND_TIMEOUT_MS, `Config ${PATHS[key]}`));
    return value === undefined || value === null ? undefined : String(value);
  }

  //Reads a value that may not exist on this device without a warning. Resolves { value } (as text), or { missing: true } when
  //the device says the path does not exist, or {} when it cannot be read. An event that came meanwhile is newer and wins
  async function probe(key) {
    let value;
    try {
      const raw = await withTimeout(configNode(PATHS[key]).get(), COMMAND_TIMEOUT_MS, `Config ${PATHS[key]}`);
      value = raw === undefined || raw === null ? undefined : String(raw);
    } catch (e) {
      log.debug({ 'Error': e, 'Message': `Reading "${PATHS[key]}" failed`, 'Associated_Function': 'probe()' });
      return isMissing(e) ? { missing: true } : {};
    }
    if (value !== undefined && !seen[key]) {
      values[key] = value;
    }
    return { value: seen[key] ? values[key] : value };
  }

  //The first read; an event that came meanwhile is newer and wins
  async function load(keys) {
    await Promise.all(keys.map(async (key) => {
      const value = await read(key);
      if (!seen[key] && value !== undefined) {
        values[key] = value;
      }
    }));
  }

  //Reads one value again (after a command failed or was refused); resolves the value, undefined when it cannot be read
  async function refresh(key) {
    const value = await read(key);
    if (value !== undefined) {
      values[key] = value;
    }
    return values[key];
  }

  //Resolves true when the device took the value
  function write(key, value) {
    return attempt('write()', `Setting "${PATHS[key]}" to "${value}"`, async () => {
      await withTimeout(configNode(PATHS[key]).set(value), COMMAND_TIMEOUT_MS, `Config set ${PATHS[key]}`);
      return true;
    }).then(Boolean);
  }

  return { values, watch, load, probe, read, refresh, write, onChange: (fn) => { listeners.push(fn); } };
}

export const speakerTrackDiagnostics = (start) => runCommand(
  start ? 'Cameras SpeakerTrack Diagnostics Start' : 'Cameras SpeakerTrack Diagnostics Stop',
  () => (start ? xapi.Command.Cameras.SpeakerTrack.Diagnostics.Start() : xapi.Command.Cameras.SpeakerTrack.Diagnostics.Stop())
);

//ASSUMED arguments of Cameras Background ForegroundParameters Set: X, Y, Scale and Opacity, whole numbers
export const setForeground = (fg) => runCommand('Cameras Background ForegroundParameters Set', () => xapi.Command.Cameras.Background.ForegroundParameters.Set({
  X: fg.x, Y: fg.y, Scale: fg.scale, Opacity: fg.opacity
}));

//type: the value of the Type argument that xapi.doc() offered, undefined: no arguments
export const clearWebData = (type) => runCommand('WebEngine DeleteStorage', () => (
  type === undefined ? xapi.Command.WebEngine.DeleteStorage() : xapi.Command.WebEngine.DeleteStorage({ Type: type })));

//The URL must not end up in the log, and an error message may contain it: only redactText(message) is logged
export async function displayWebView(url, title, log) {
  try {
    await withTimeout(xapi.Command.UserInterface.WebView.Display({ Url: url, Title: title }), COMMAND_TIMEOUT_MS, 'UserInterface WebView Display');
    return true;
  } catch (e) {
    log.warn({ 'Message': `UserInterface WebView Display failed: ${redactText(String(e && e.message !== undefined ? e.message : e))}`, 'Associated_Function': 'displayWebView()' });
    return false;
  }
}

//ASSUMED shape of xapi.doc() of a command: { Parameters: { Name: { ValueSpace } } } (or the parameters at the top level), the
//ValueSpace like the one of a configuration: { type: 'Integer', Min, Max } or { type: 'Literal', Value: [...] }
async function commandDoc(path) {
  if (typeof xapi.doc !== 'function') {
    return undefined;
  }
  try {
    return await withTimeout(Promise.resolve().then(() => xapi.doc(`Command ${path}`)), DOC_TIMEOUT_MS, `doc Command ${path}`);
  } catch {
    return undefined;
  }
}

function parameterSpace(doc, name) {
  const params = doc && (doc.Parameters || doc.Params || doc);
  const node = params && params[name];
  return node && node.ValueSpace;
}

//Per field of Cameras Background ForegroundParameters Set: the range of the documentation, else 0..100 (Scale: 1..100)
async function foregroundRanges() {
  const doc = await commandDoc(COMMANDS.foreground);
  const ranges = {};
  for (const [field, name] of [['scale', 'Scale'], ['x', 'X'], ['y', 'Y'], ['opacity', 'Opacity']]) {
    const space = parameterSpace(doc, name);
    const min = space && space.type === 'Integer' ? Number(space.Min) : NaN;
    const max = space && space.type === 'Integer' ? Number(space.Max) : NaN;
    ranges[field] = max > min ? { min, max } : { min: field === 'scale' ? FG_SCALE_MIN : FG_MIN, max: FG_MAX };
  }
  return ranges;
}

//The Type of WebEngine DeleteStorage: the value that contains 'All', else the first; undefined when there is no Type with values
async function deleteStorageType() {
  const space = parameterSpace(await commandDoc(COMMANDS.clearWebData), 'Type');
  if (!space || space.type !== 'Literal') {
    return undefined;
  }
  const values = [].concat(space.Value).map(String);
  return values.find((value) => value.includes('All')) || values[0];
}

//What the device supports. A row exists only when its xAPI exists; ranges come from the value space.
//known: the record of an earlier start. An inconclusive probe keeps the earlier answer, so a row does not come and go (and the
//panel is not saved again). Resolves { support, record }: record is what to keep for the next start
export async function detectSupport(caps, known = {}) {
  const record = { ...known };
  const present = async (key, ask) => {
    const { value, definitive } = await ask();
    if (definitive) {
      record[key] = value;
      return value;
    }
    return known[key] === true;
  };
  const [ultrasound, hideAll, halfwake, usbc, shareAudio, keepWebData, debugging, stStart, stStop, foreground, clearWebData] = await Promise.all([
    present('ultrasound', () => caps.probeConfig(PATHS.ultrasound)),
    present('hideAll', () => caps.probeConfig(PATHS.hideAll)),
    present('halfwake', () => caps.probeConfig(PATHS.halfwake)),
    present('usbc', () => caps.probeConfig(PATHS.usbc)),
    present('shareAudio', () => caps.probeConfig(PATHS.shareAudio)),
    present('keepWebData', () => caps.probeConfig(PATHS.keepWebData)),
    present('debugging', () => caps.probeConfig(PATHS.debugging)),
    present('stStart', () => caps.probeCommand(COMMANDS.stStart, { fallback: false })),
    present('stStop', () => caps.probeCommand(COMMANDS.stStop, { fallback: false })),
    present('foreground', () => caps.probeCommand(COMMANDS.foreground, { fallback: false })),
    present('clearWebData', () => caps.probeCommand(COMMANDS.clearWebData, { fallback: false }))
  ]);
  const integer = async (path) => {
    const space = await caps.valueSpace(path);
    return space && space.type === 'Integer' ? { min: space.min, max: space.max } : undefined;
  };
  const literal = async (path) => {
    const space = await caps.valueSpace(path);
    return space && space.type === 'Literal' ? space.values : undefined;
  };
  //The setting exists and its value space has every value that the panel sets; a value space that is not known does not change
  //the earlier answer (true at the first start)
  const checked = async (key, exists, path, required) => {
    if (!exists) {
      return false;
    }
    const values = await literal(path);
    const valuesKey = `${key}Values`;
    if (!values) {
      return known[valuesKey] === undefined || Boolean(known[valuesKey]);
    }
    const ok = required.every((value) => values.includes(value));
    record[valuesKey] = ok;
    return ok;
  };
  const ultrasoundRange = ultrasound ? await integer(PATHS.ultrasound) : undefined;
  let usbcRange = usbc ? await integer(PATHS.usbc) : undefined;
  if (usbcRange) {
    record.usbcRange = usbcRange;
  } else if (usbc && known.usbcRange) {
    usbcRange = known.usbcRange;
  }
  const halfwakeOk = await checked('halfwake', halfwake, PATHS.halfwake, ['Auto', 'Manual']);
  const shareAudioOk = await checked('shareAudio', shareAudio, PATHS.shareAudio, ['On', 'Off']);
  const keepWebDataOk = await checked('keepWebData', keepWebData, PATHS.keepWebData, ['Off', 'Daily']);
  const debuggingOk = await checked('debugging', debugging, PATHS.debugging, ['On', 'Off']);
  const hasForeground = Boolean(foreground);
  return {
    support: {
      ultrasound: ultrasound ? { range: ultrasoundRange } : undefined,
      hideAll,
      halfwake: halfwakeOk,
      //A slider needs a range
      usbc: usbc && usbcRange ? usbcRange : undefined,
      shareAudio: shareAudioOk,
      keepWebData: keepWebDataOk,
      debugging: debuggingOk,
      speakerTrack: stStart && stStop,
      foreground,
      fgRanges: hasForeground ? await foregroundRanges() : undefined,
      clearWebData,
      clearWebDataType: clearWebData ? await deleteStorageType() : undefined
    },
    record
  };
}
