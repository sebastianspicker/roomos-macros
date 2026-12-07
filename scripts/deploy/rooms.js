//The files of the rooms: --hosts (several rooms) and --room-config (settings per room)
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { hasMarker } from '../configBlock.js';
import { UsageError, parseHost, normalizeFingerprint } from './args.js';
import { isProtectedName } from './names.js';
import { oneLine } from './text.js';

const KEY_PATH = /^[^.\s]+(?:\.[^.\s]+)*$/;

const MAX_VALUE_DEPTH = 100;

//Why a value of a room file cannot be written into the block, or undefined; a number that is not finite (1e999) or a __proto__ key
//would not survive as JSON text
function valueProblem(value, depth = 0) {
  if (depth > MAX_VALUE_DEPTH) {
    return 'is nested too deeply';
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) ? undefined : 'has a number that is not finite';
  }
  if (Array.isArray(value)) {
    return value.map(item => valueProblem(item, depth + 1)).find(Boolean);
  }
  if (value !== null && typeof value === 'object') {
    if (Object.keys(value).includes('__proto__')) {
      return 'has a __proto__ key';
    }
    return Object.values(value).map(item => valueProblem(item, depth + 1)).find(Boolean);
  }
  return undefined;
}

const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

//{ "<Macro>": { "<key.path>": <JSON value> } }; the errors name macros and keys, never values
export function parseRoomConfig(value, source) {
  if (!isPlainObject(value)) {
    throw new UsageError(`${source}: must be a JSON object { "<Macro>": { "<key.path>": <value> } }`);
  }
  for (const [macro, settings] of Object.entries(value)) {
    if (isProtectedName(macro)) {
      throw new UsageError(`${source}: ${oneLine(macro)} is a storage macro and is never touched`);
    }
    if (!isPlainObject(settings)) {
      throw new UsageError(`${source}: the settings of ${oneLine(macro)} must be an object { "<key.path>": <value> }`);
    }
    for (const [key, setting] of Object.entries(settings)) {
      if (!KEY_PATH.test(key) || key.split('.').includes('__proto__')) {
        throw new UsageError(`${source}: ${oneLine(macro)}: ${oneLine(key)} is not a key path like reboot.days`);
      }
      const problem = valueProblem(setting);
      if (problem) {
        throw new UsageError(`${source}: ${oneLine(macro)}: the value of ${oneLine(key)} ${problem}`);
      }
      if (hasMarker(JSON.stringify(setting))) {
        throw new UsageError(`${source}: ${oneLine(macro)}: the value of ${oneLine(key)} contains a configuration marker ("Configuration Start]" or "Configuration End]")`);
      }
    }
  }
  return value;
}

async function readJsonFile(file, flag) {
  let text;
  try {
    text = await readFile(file, 'utf8');
  } catch {
    throw new UsageError(`${flag}: cannot read ${oneLine(file)}`);
  }
  try {
    //Notepad and Excel save UTF-8 with a byte order mark
    return JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    //The parser message could quote a part of the file
    throw new UsageError(`${flag}: ${oneLine(file)} is not valid JSON`);
  }
}

//The rooms of this run: [{ name, host, port, label, fingerprint, ca, roomConfig }]. A --hosts file is read strictly; a relative
//"ca" or "roomConfig" path is relative to the directory of the hosts file. --room-config is the default of every room
export async function loadRooms(options) {
  const defaultConfig = options.roomConfigFile === undefined ? undefined
    : parseRoomConfig(await readJsonFile(options.roomConfigFile, '--room-config'), '--room-config');
  if (options.hostsFile === undefined) {
    const label = options.port === 443 ? options.host : `${options.host}:${options.port}`;
    return [{ name: label, host: options.host, port: options.port, label, fingerprint: options.fingerprint, ca: options.ca, roomConfig: defaultConfig }];
  }
  const source = '--hosts';
  const list = await readJsonFile(options.hostsFile, source);
  if (!Array.isArray(list) || !list.length) {
    throw new UsageError(`${source}: must be a JSON array with at least one room`);
  }
  const baseDir = path.dirname(path.resolve(options.hostsFile));
  const names = new Set();
  const labels = new Set();
  const rooms = [];
  for (const [index, entry] of list.entries()) {
    const where = `${source}: entry ${index + 1}`;
    if (!isPlainObject(entry)) {
      throw new UsageError(`${where} must be an object`);
    }
    const unknown = Object.keys(entry).filter(key => !['name', 'host', 'fingerprint', 'ca', 'roomConfig'].includes(key));
    if (unknown.length) {
      throw new UsageError(`${where}: unknown key ${oneLine(unknown[0])} (allowed: name, host, fingerprint, ca, roomConfig)`);
    }
    if (typeof entry.name !== 'string' || !entry.name.trim() || entry.name !== oneLine(entry.name)) {
      throw new UsageError(`${where}: "name" must be a short text on one line`);
    }
    if (typeof entry.host !== 'string') {
      throw new UsageError(`${where} (${entry.name}): "host" must be a text`);
    }
    let parsed;
    try {
      parsed = parseHost(entry.host);
    } catch {
      throw new UsageError(`${where} (${entry.name}): "host" must be a name or IP address with an optional :port (no scheme, no path)`);
    }
    const label = parsed.port === 443 ? parsed.host : `${parsed.host}:${parsed.port}`;
    if (names.has(entry.name) || labels.has(label)) {
      throw new UsageError(`${where} (${entry.name}): name and host must be unique`);
    }
    names.add(entry.name);
    labels.add(label);
    let fingerprint;
    if (entry.fingerprint !== undefined) {
      fingerprint = typeof entry.fingerprint === 'string' ? normalizeFingerprint(entry.fingerprint) : undefined;
      if (!fingerprint) {
        throw new UsageError(`${where} (${entry.name}): "fingerprint" must be 64 hex digits (colons and upper case are fine)`);
      }
    }
    if (entry.ca !== undefined && (typeof entry.ca !== 'string' || !entry.ca)) {
      throw new UsageError(`${where} (${entry.name}): "ca" must be a file name`);
    }
    if (fingerprint && entry.ca !== undefined) {
      throw new UsageError(`${where} (${entry.name}): "fingerprint" and "ca" exclude each other (a pin replaces the CA validation)`);
    }
    let roomConfig = defaultConfig;
    if (entry.roomConfig !== undefined) {
      const label2 = `${where} (${entry.name}): "roomConfig"`;
      roomConfig = parseRoomConfig(typeof entry.roomConfig === 'string'
        ? await readJsonFile(path.resolve(baseDir, entry.roomConfig), label2) : entry.roomConfig, label2);
    }
    rooms.push({
      name: entry.name, host: parsed.host, port: parsed.port, label, fingerprint,
      ca: fingerprint ? undefined : entry.ca !== undefined ? path.resolve(baseDir, entry.ca) : options.ca,
      roomConfig
    });
  }
  return rooms;
}
