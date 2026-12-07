//What the legacy suite Join Zoom 4-1-1 left behind: the personal room in Memory_Storage (copied once, read only), its panels, and the
//button "Join Webex" that the legacy suite wrote on every start
import xapi from 'xapi';
import { attempt, configNode, hasOwn, isPlainObject, withTimeout } from '../shared/xapi.js';
import { listPanelIds } from '../shared/panel.js';
import { parseStore } from '../shared/storage.js';
import { config } from './config.js';
import { LEGACY_STORAGE_MACRO, LEGACY_SCRIPT_NAME, LEGACY_KEYS, LEGACY_PANEL_IDS, PERSONAL_KEY, MIGRATED_KEY, COMMAND_TIMEOUT_MS } from './constants.js';

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

//Base64 to text (one character per byte, like atob); undefined when the text is not base64. Pure
export function decodeBase64(text) {
  if (typeof text !== 'string') {
    return undefined;
  }
  const clean = text.replace(/=+$/, '');
  if (!/^[A-Za-z0-9+/]*$/.test(clean) || clean.length % 4 === 1) {
    return undefined;
  }
  let out = '';
  let bits = 0;
  let acc = 0;
  for (const ch of clean) {
    acc = (acc << 6) | ALPHABET.indexOf(ch);
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out += String.fromCharCode((acc >> bits) & 0xff);
      acc &= (1 << bits) - 1;
    }
  }
  return out;
}

//The personal room in the parsed Memory_Storage: the entry of the main macro holds the key "PMIInfo" (base64) whose value has
//the base64 keys of the meeting ID, passcode and host key with base64 values. Pure; undefined when there is no such entry
export function readLegacyRoom(store, scriptName) {
  if (!isPlainObject(store) || !hasOwn(store, scriptName) || !isPlainObject(store[scriptName])) {
    return undefined;
  }
  const entry = store[scriptName];
  if (!hasOwn(entry, LEGACY_KEYS.info) || !isPlainObject(entry[LEGACY_KEYS.info])) {
    return undefined;
  }
  const info = entry[LEGACY_KEYS.info];
  const field = (key) => {
    const decoded = hasOwn(info, key) ? decodeBase64(info[key]) : undefined;
    return decoded === undefined ? '' : decoded;
  };
  return { meetingId: field(LEGACY_KEYS.meetingId), passcode: field(LEGACY_KEYS.passcode), hostKey: field(LEGACY_KEYS.hostKey) };
}

async function readLegacyStore(log) {
  try {
    const answer = await withTimeout(xapi.Command.Macros.Macro.Get({ Name: LEGACY_STORAGE_MACRO, Content: 'True' }), COMMAND_TIMEOUT_MS, `Macros Macro Get ${LEGACY_STORAGE_MACRO}`);
    const found = [].concat((answer && answer.Macro) || [])[0];
    return { read: true, store: found && typeof found.Content === 'string' ? parseStore(found.Content, LEGACY_STORAGE_MACRO) : undefined };
  } catch (e) {
    //Missing, or not readable right now: tried again at the next start
    log.debug({ 'Error': e, 'Message': `${LEGACY_STORAGE_MACRO} cannot be read, nothing is migrated`, 'Associated_Function': 'readLegacyStore()' });
    return { read: false, store: undefined };
  }
}

//Once: copies the personal room of the legacy suite into Join_Zoom_Storage ("personal") when there is none yet and its meeting ID is
//valid, then stores the marker "migrated". Memory_Storage is only ever read
export async function migrateLegacy({ storage, rules, log }) {
  if (config.personal.enabled !== true) {
    return;
  }
  const stored = async (key) => {
    try {
      return { value: await storage.read(key) };
    } catch (e) {
      if (e && e.code === 'NOT_FOUND') {
        return {};
      }
      throw e;
    }
  };
  try {
    if ((await stored(MIGRATED_KEY)).value !== undefined) {
      return;
    }
    const existing = (await stored(PERSONAL_KEY)).value;
    if (isPlainObject(existing) && typeof existing.meetingId === 'string' && existing.meetingId !== '') {
      await storage.write(MIGRATED_KEY, 'existing');
      return;
    }
    const scriptName = typeof config.legacyScriptName === 'string' && config.legacyScriptName !== '' ? config.legacyScriptName : LEGACY_SCRIPT_NAME;
    const { read, store } = await readLegacyStore(log);
    const legacy = readLegacyRoom(store, scriptName);
    if (!legacy || !rules.meetingId(legacy.meetingId)) {
      //Nothing to copy: Memory_Storage is not read again at the next start (only after an answer, not after a failed read)
      if (read) {
        await storage.write(MIGRATED_KEY, 'none');
      }
      return;
    }
    const room = {
      meetingId: legacy.meetingId,
      passcode: rules.passcode(legacy.passcode) ? legacy.passcode : '',
      hostKey: rules.hostKey(legacy.hostKey) ? legacy.hostKey : ''
    };
    await storage.write(PERSONAL_KEY, room);
    await storage.write(MIGRATED_KEY, 'legacy');
    log.info(`The personal room was copied from ${LEGACY_STORAGE_MACRO}, which is left unchanged`);
  } catch (e) {
    log.error({ 'Error': e, 'Message': 'Migrating the personal room from the legacy suite failed', 'Associated_Function': 'migrateLegacy()' });
  }
}

//The ids of the legacy suite hold '~' and '+', which removePanel() of the shared module refuses; they come from the fixed list only
const removeLegacyPanel = (id) => attempt('removeLegacyPanel()', `Removing panel "${id}"`, async () => {
  await withTimeout(xapi.Command.UserInterface.Extensions.Panel.Remove({ PanelId: id }), COMMAND_TIMEOUT_MS, `Panel Remove ${id}`);
  return true;
}).then(Boolean);

//One warning when panels of the legacy suite exist; they are removed (exactly these ids) only with config.removeLegacyPanels
export async function handleLegacyPanels({ log }) {
  const found = (await listPanelIds()).filter((id) => LEGACY_PANEL_IDS.includes(id));
  if (found.length === 0) {
    return;
  }
  log.warn({
    'Message': `Panels of the legacy suite Join Zoom 4-1-1 are on the device (${found.join(', ')}). Deactivate its macros `
      + `(JoinZoom_Main_4-1-1, JoinZoom_Config_4-1-1, JoinZoom_JoinText_4-1-1), else they save their panels again when they start. `
      + 'removeLegacyPanels: true removes these panels',
    'Associated_Function': 'handleLegacyPanels()'
  });
  if (config.removeLegacyPanels !== true) {
    return;
  }
  for (const id of found) {
    if (await removeLegacyPanel(id)) {
      log.info(`The legacy panel "${id}" was removed`);
    }
  }
}

//config.joinWebexButton: 'keep' never writes, else the setting is written only when it differs
export async function applyJoinWebex({ log }) {
  const wanted = config.joinWebexButton;
  if (wanted !== 'Auto' && wanted !== 'Hidden') {
    return;
  }
  const path = 'UserInterface Features Call JoinWebex';
  const current = await attempt('applyJoinWebex()', `Reading "${path}"`, () => withTimeout(configNode(path).get(), COMMAND_TIMEOUT_MS, `Config ${path}`));
  if (current === wanted) {
    return;
  }
  if (await attempt('applyJoinWebex()', `Setting "${path}" to "${wanted}"`, () => withTimeout(configNode(path).set(wanted).then(() => true), COMMAND_TIMEOUT_MS, `Config ${path}`))) {
    log.info(`"${path}" was set to ${wanted}`);
  }
}
