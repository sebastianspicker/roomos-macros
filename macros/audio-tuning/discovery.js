//The settings of the device: every setting of config.settings that xapi.doc documents, per connector where the path has {n},
//noise removal and music mode (runtime states), and the bands of the equalizer editor
import xapi from 'xapi';
import { withTimeout, hasOwn, isPlainObject } from '../shared/xapi.js';
import { config } from './config.js';
import { CATALOGUE, BANDS, BAND_SPACE } from './catalogue.js';
import { BASELINE_KEY, COMMAND_TIMEOUT_MS, DISCOVERY_MS, EQ_KEY, GROUP, MUSIC_MODE } from './constants.js';

const ON_OFF = { type: 'Literal', values: ['On', 'Off'] };
const NOISE_REMOVAL = 'Audio Microphones NoiseRemoval';
export const NOISE_REMOVAL_MODE = 'Audio Microphones NoiseRemoval Mode';

const run = (label, task) => withTimeout(Promise.resolve().then(task), COMMAND_TIMEOUT_MS, label);

//An Integer is a level, a Literal of exactly On and Off a toggle, any other Literal with two values or more a choice
function kindOf(space) {
  if (!space) {
    return undefined;
  }
  if (space.type === 'Integer') {
    return 'level';
  }
  if (space.type !== 'Literal' || space.values.length < 2) {
    return undefined;
  }
  return space.values.length === 2 && space.values.includes('On') && space.values.includes('Off') ? 'toggle' : 'choice';
}

//config.connectors: [] (or a type it does not list) means every connector that was found
const allowed = (type, n) => !hasOwn(config.connectors, type) || config.connectors[type].length === 0 || config.connectors[type].includes(String(n));

function make(key, base, space, extra) {
  const entry = CATALOGUE[base] || {};
  return { key, base, kind: kindOf(space), space, page: entry.page, risky: Boolean(entry.risky), unit: entry.unit, ...extra };
}

//ASSUMPTION, to verify on a device: a connector setting exists for exactly the n whose path xapi.doc documents, and every setting has its own
//range of n (Room 55: Microphone 2..3 Level but Microphone 1..3 Mode), so each one is asked for n = 1..maxConnectors
//A connector left out by config.connectors costs no doc call; the connectors of one setting are asked at the same time
async function resolveConnector(base, caps) {
  const entry = CATALOGUE[base];
  const ns = [];
  for (let n = 1; n <= config.maxConnectors; n++) {
    if (allowed(entry.connector, n)) {
      ns.push(n);
    }
  }
  const found = await Promise.all(ns.map(async (n) => {
    const path = entry.path.replace('{n}', n);
    const space = await caps.valueSpace(path);
    return kindOf(space) ? make(`${base}.${n}`, base, space, { path, n, connector: entry.connector }) : undefined;
  }));
  return found.filter(Boolean);
}

//ASSUMPTION, to verify on a device: Status Audio Microphones NoiseRemoval is On or Off, and the commands Audio Microphones NoiseRemoval Activate and
//Deactivate switch it (they only take effect while Configuration Audio Microphones NoiseRemoval Mode is not Disabled)
async function resolveNoiseRemoval(caps) {
  if (!await caps.hasStatus(NOISE_REMOVAL) || !await caps.hasCommand(`${NOISE_REMOVAL} Activate`)) {
    return [];
  }
  return [make('NoiseRemoval', 'NoiseRemoval', ON_OFF, {
    path: CATALOGUE.NoiseRemoval.path,
    read: () => xapi.status.get(NOISE_REMOVAL),
    write: (value) => xapi.command(`${NOISE_REMOVAL} ${value === 'On' ? 'Activate' : 'Deactivate'}`)
  })];
}

//Earlier versions kept the bands without the equalizer (key eq.<band>): they are taken over once, for the equalizer of the configuration
//A value that is stored under the new key already is newer and stays. The baseline of a band moves the same way
async function migrateBands(storage, keyOf, pathOf, log) {
  const stored = (key) => storage.read(key).catch((e) => {
    if (e && e.code === 'NOT_FOUND') {
      return undefined;
    }
    throw e;
  });
  for (const [i, { band }] of BANDS.entries()) {
    const old = `${EQ_KEY}.${band}`;
    try {
      const value = await stored(old);
      if (Number.isInteger(value)) {
        if (await stored(keyOf(i)) === undefined) {
          await storage.write(keyOf(i), value);
        }
        await storage.write(old, null);
      }
    } catch (e) {
      log.warn({ 'Error': e, 'Message': `The ${band} band of an earlier version could not be taken over`, 'Associated_Function': 'migrateBands()' });
    }
  }
  try {
    const baseline = await stored(BASELINE_KEY);
    const own = isPlainObject(baseline) && isPlainObject(baseline[GROUP]) ? { ...baseline[GROUP] } : {};
    const moved = BANDS.map(({ band }, i) => [`eq:${band}`, pathOf(i)]).filter(([old]) => hasOwn(own, old));
    for (const [old, path] of moved) {
      own[path] = hasOwn(own, path) ? own[path] : own[old];
      delete own[old];
    }
    if (moved.length > 0) {
      await storage.write(BASELINE_KEY, { ...baseline, [GROUP]: own });
    }
  } catch (e) {
    log.warn({ 'Error': e, 'Message': 'The baseline of the equalizer of an earlier version could not be taken over', 'Associated_Function': 'migrateBands()' });
  }
}

//The bands of the equalizer editor. The value of a band is the one this macro wrote last (storage key eq.<equalizer>.<section>), else 0.
//ASSUMPTION, to verify on a device: the answer of Audio Equalizer List is not documented, so it is not read; a change made in the Audio Console is not seen
//ASSUMPTION, to verify on a device: Audio Equalizer Update takes Frequency, Gain and Q as texts and Enabled as 'True' / 'False'
async function resolveBands(caps, storage, log) {
  const { equalizerId, sections } = config.eqEditor;
  if (equalizerId === 0 || !await caps.hasCommand('Audio Equalizer Update', { fallback: false })) {
    return [];
  }
  const memory = {};
  const keyOf = (i) => `${EQ_KEY}.${equalizerId}.${sections[i]}`;
  //The equalizer and the section are part of the path: the baseline of another one says nothing about this one
  const pathOf = (i) => `eq:${equalizerId}.${sections[i]}`;
  if (storage) {
    await migrateBands(storage, keyOf, pathOf, log);
  }
  return BANDS.map(({ band, key, FilterType, Frequency, Q }, i) => make(key, key, BAND_SPACE, {
    path: pathOf(i),
    page: 'eq',
    unit: 'dB',
    async read() {
      //What was written in this run is newer than the storage (storing may have failed)
      if (hasOwn(memory, band) || !storage) {
        return hasOwn(memory, band) ? memory[band] : 0;
      }
      try {
        return await storage.read(keyOf(i));
      } catch (e) {
        if (e && e.code === 'NOT_FOUND') {
          return 0;
        }
        throw e;
      }
    },
    //Only the command counts for the write (and its timeout); the value is stored afterwards without waiting for it
    write: (gain) => xapi.command('Audio Equalizer Update', {
      EqualizerId: equalizerId, Section: sections[i], FilterType, Frequency, Gain: String(gain), Q, Enabled: gain !== 0 ? 'True' : 'False'
    }).then(() => {
      memory[band] = gain;
      if (storage) {
        storage.write(keyOf(i), gain).catch((e) => log.warn({ 'Error': e, 'Message': `The ${band} band could not be stored, it is read as 0 after a restart`, 'Associated_Function': 'write()' }));
      }
    })
  }));
}

//Resolves { settings, music, noiseRemovalDisabled }: the settings of the engine in the order of config.settings (connectors in order),
//whether music mode is offered and whether the noise removal mode is Disabled (the row is hidden then)
export async function resolveSettings({ caps, storage, log }) {
  const settings = [];
  let music = false;
  const deadline = Date.now() + DISCOVERY_MS;
  const late = () => {
    if (Date.now() < deadline) {
      return false;
    }
    log.warn({ 'Message': `Looking for the audio settings took more than ${DISCOVERY_MS / 1000} seconds (xapi.doc too slow?), the panel shows what was found so far`, 'Associated_Function': 'resolveSettings()' });
    return true;
  };
  let stopped = false;
  for (const base of config.settings) {
    if (late()) {
      stopped = true;
      break;
    }
    const entry = CATALOGUE[base];
    if (base === MUSIC_MODE) {
      music = await caps.hasStatus('Audio Microphones MusicMode');
    } else if (base === 'NoiseRemoval') {
      settings.push(...await resolveNoiseRemoval(caps));
    } else if (entry.connector) {
      settings.push(...await resolveConnector(base, caps));
    } else {
      const space = await caps.valueSpace(entry.path);
      if (kindOf(space)) {
        settings.push(make(base, base, space, { path: entry.path }));
      }
    }
  }
  if (!stopped && !late()) {
    settings.push(...await resolveBands(caps, storage, log));
  }
  let noiseRemovalDisabled = false;
  if (settings.some((setting) => setting.key === 'NoiseRemoval')) {
    try {
      noiseRemovalDisabled = await run(`Config ${NOISE_REMOVAL_MODE}`, () => xapi.config.get(NOISE_REMOVAL_MODE)) === 'Disabled';
    } catch {
      log.info({ 'Message': `${NOISE_REMOVAL_MODE} cannot be read, noise removal is offered` });
    }
  }
  return { settings, music, noiseRemovalDisabled };
}
