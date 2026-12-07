//Backups of the macros a deploy overwrites: the layout (one file per macro plus manifest.json), the checks of the
//directory, and the strict reading for --restore
import { readFile, writeFile, mkdir, chmod, stat } from 'node:fs/promises';
import path from 'node:path';
import { root } from '../paths.js';
import { isProtectedName } from './names.js';
import { sha256, byteLength } from './text.js';

//A segment of only dots (. or ..) would point at a directory above
export const safeSegment = text => text.replace(/[^A-Za-z0-9._-]/g, '_').replace(/^\.+$/, dots => '_'.repeat(dots.length));

//A backup holds PINs and webhook URLs: inside the repository it belongs under deploy-backups/ (gitignored)
export function backupDirWarning(dir, repoRoot = root) {
  const relative = path.relative(repoRoot, path.resolve(dir));
  const inside = !relative.startsWith('..') && !path.isAbsolute(relative);
  if (!inside || relative.split(path.sep)[0] === 'deploy-backups') {
    return undefined;
  }
  return 'the backup directory is inside the repository but not under deploy-backups/, so it is not gitignored and it holds PINs and other secrets';
}

//An existing backup directory that group or others can write to could be changed behind our back (files swapped, a restore
//source replaced): it is refused. A directory that does not exist yet is made with 0700 by this run
async function assertPrivateDir(dir, what = 'backup directory') {
  if (process.platform === 'win32') {
    return;
  }
  let info;
  try {
    info = await stat(dir);
  } catch (error) {
    if (error && error.code === 'ENOENT') {
      return;
    }
    throw error;
  }
  if (info.isDirectory() && (info.mode & 0o022) !== 0) {
    throw new Error(`the ${what} ${dir} can be written by group or others (mode ${(info.mode & 0o777).toString(8).padStart(3, '0')}); use a directory only you can write to, or run chmod go-w on it`);
  }
}

//now() is the clock of the run
export async function writeBackup(dir, host, entries, device, now) {
  await assertPrivateDir(dir);
  const time = now().toISOString();
  //Only a directory that this run created gets its mode changed: an existing one belongs to someone else
  const created = await mkdir(dir, { recursive: true, mode: 0o700 });
  if (created !== undefined) {
    await chmod(dir, 0o700);
  }
  const macros = [];
  for (const entry of entries) {
    const old = device.get(entry.name);
    const file = `${entry.name}.js`;
    //'wx': a backup is never overwritten
    await writeFile(path.join(dir, file), old.content, { mode: 0o600, flag: 'wx' }).catch(error => {
      throw error && error.code === 'EEXIST'
        ? new Error(`the backup directory ${dir} already holds a backup of ${entry.name}; use a new --backup-dir`) : error;
    });
    macros.push({ name: entry.name, file, sha256: sha256(old.content), bytes: old.bytes, active: old.active });
  }
  await writeFile(path.join(dir, 'manifest.json'), `${JSON.stringify({ version: 1, host, time, macros }, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
}

//Strict reading of a backup directory; names must be macros of the collection and every file must match its SHA-256
export async function loadBackup(dir, names) {
  await assertPrivateDir(dir, 'backup directory to restore');
  const fail = why => new Error(`invalid backup manifest: ${why}`);
  let manifest;
  try {
    manifest = JSON.parse(await readFile(path.join(dir, 'manifest.json'), 'utf8'));
  } catch {
    throw new Error('the backup directory has no readable manifest.json');
  }
  const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
  const exactKeys = (value, keys) => Object.keys(value).length === keys.length && keys.every(key => key in value);
  if (!isObject(manifest) || !exactKeys(manifest, ['version', 'host', 'time', 'macros']) || manifest.version !== 1) {
    throw fail('unexpected structure or version');
  }
  if (typeof manifest.host !== 'string' || typeof manifest.time !== 'string' || !Array.isArray(manifest.macros) || !manifest.macros.length) {
    throw fail('host, time and macros are required');
  }
  const seen = new Set();
  const macros = [];
  for (const entry of manifest.macros) {
    if (!isObject(entry) || !exactKeys(entry, ['name', 'file', 'sha256', 'bytes', 'active'])) {
      throw fail('unexpected structure of a macro entry');
    }
    if (typeof entry.name !== 'string' || isProtectedName(entry.name) || !names.includes(entry.name)) {
      throw fail('a macro name is not a macro of scripts/collection.js');
    }
    if (seen.has(entry.name)) {
      throw fail(`${entry.name} is listed twice`);
    }
    seen.add(entry.name);
    if (entry.file !== `${entry.name}.js` || !/^[0-9a-f]{64}$/.test(entry.sha256) || !Number.isInteger(entry.bytes) || typeof entry.active !== 'boolean') {
      throw fail(`the entry of ${entry.name} is malformed`);
    }
    const content = await readFile(path.join(dir, entry.file), 'utf8').catch(() => undefined);
    if (content === undefined) {
      throw fail(`${entry.file} is missing`);
    }
    if (sha256(content) !== entry.sha256 || byteLength(content) !== entry.bytes) {
      throw fail(`${entry.file} does not match its SHA-256`);
    }
    macros.push({ name: entry.name, content, sha256: entry.sha256, active: entry.active });
  }
  return { host: manifest.host, macros };
}
