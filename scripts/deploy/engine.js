//The composition of a deploy: reads the device, makes the plan (dist/ against the device, room settings, versions,
//preflight), prints it and, with --apply, backs up, saves every macro verified by reading it back, activates and restarts;
//or puts a backup back (--restore)
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { parseVersion, compareVersions } from '../../macros/shared/version.js';
import { root } from '../paths.js';
import { kb } from '../format.js';
import { MACRO_NAMES, isProtectedName } from './names.js';
import { DeviceError, readMacros, readMacro, saveMacro, activateMacro, restartRuntime } from './device.js';
import { escapeXml } from './xml.js';
import { mergeConfig, applyRoomSettings } from './configMerge.js';
import { safeSegment, backupDirWarning, writeBackup, loadBackup } from './backup.js';
import { preflightEntry } from './preflight.js';
import { summarize, printPlan } from './report.js';
import { oneLine, plural, shellQuote, listKeys, sha256, byteLength, withLf } from './text.js';

const NO_CONTENT = 'the device lists the macro but did not send its content, so it can be neither compared nor backed up';

async function defaultReadDist(name) {
  return readFile(`${root}dist/${name}.js`, 'utf8');
}

//transport: { send(xml, { timeoutMs }) -> Promise<string> }; readDist(name) -> Promise<string>; names: the macros that may be touched
export function createDeploy({
  transport,
  readDist = defaultReadDist,
  names = MACRO_NAMES,
  out = line => process.stdout.write(`${line}\n`),
  err = line => process.stderr.write(`${line}\n`),
  now = () => new Date()
}) {
  async function send(xml, timeoutMs) {
    return transport.send(xml, { timeoutMs });
  }

  //Every request that changes the device is checked first: only names of the collection, never a storage macro
  function assertWritable(name) {
    if (isProtectedName(name) || !names.includes(name)) {
      throw new Error(`refusing to touch ${name}: not a macro of the collection or a storage macro`);
    }
  }

  async function apply(options, device, entries, info, label) {
    //What is certain and what is not, for the report of a failure
    const progress = { saved: [], pending: undefined, activated: [], activating: undefined, requestSent: false, restartSent: false, backupDir: undefined };
    const stop = error => {
      err(`Stopped: ${error.message}`);
      err(progress.saved.length ? `Saved and verified: ${progress.saved.join(', ')}` : 'No macro was saved and verified.');
      if (progress.pending) {
        err(`Possibly written, state unknown: ${progress.pending} (check it on the device)`);
      }
      if (progress.activated.length) {
        err(`Activated: ${progress.activated.join(', ')}`);
      }
      if (progress.activating) {
        err(`Possibly activated, state unknown: ${progress.activating}`);
      }
      err(progress.restartSent ? 'The macro runtime may have restarted (the restart request was sent).' : 'The macro runtime was not restarted.');
      if (progress.saved.length || progress.pending || progress.activated.length || progress.activating) {
        err('Active macros may still run the old code, and the next deploy finds nothing left to change: add --restart to it.');
      }
      if (!progress.requestSent) {
        err('No request that changes the device was sent.');
      }
      if (progress.backupDir) {
        err(`Backup of the overwritten macros: ${progress.backupDir}`);
        const trust = options.fingerprint ? ` --fingerprint ${options.fingerprint}` : options.ca ? ` --ca ${shellQuote(options.ca)}` : '';
        err(`To go back: npm run deploy -- --host ${shellQuote(options.host.includes(':') ? `[${options.host}]:${options.port}` : label)}${trust} --restore ${shellQuote(progress.backupDir)}`);
        err('That is a dry run; add --apply to put the backed-up macros back (macros that this run created are not removed).');
      }
      return { code: 1, written: progress.saved.length };
    };
    const written = entries.filter(entry => entry.action === 'create' || entry.action === 'update');
    try {
      //Before the first write, not at it: a refused name must not leave a backup behind
      written.forEach(entry => assertWritable(entry.name));
      const overwritten = written.filter(entry => entry.action === 'update');
      if (overwritten.length) {
        const dir = path.resolve(options.backupDir ?? path.join(root, 'deploy-backups', safeSegment(label), now().toISOString().replace(/:/g, '-')));
        const warning = backupDirWarning(dir);
        if (warning) {
          err(`WARNING: ${warning}`);
        }
        await writeBackup(dir, label, overwritten, device, now);
        progress.backupDir = dir;
        out(`Backup of ${plural(overwritten.length, 'macro')} written to ${dir} (contains secrets, keep it private)`);
      }
      const state = new Map(entries.map(entry => [entry.name, entry.deviceActive === true]));
      for (const entry of written) {
        if (entry.action === 'update') {
          //Somebody may have edited the macro since the plan was made; the backup would not hold that edit
          const current = await readMacro(send, entry.name, options.timeoutMs);
          if (!current || current.content === undefined || sha256(current.content) !== sha256(device.get(entry.name).content)) {
            throw new Error(`${entry.name} changed on the device since the plan, run again`);
          }
        }
        progress.pending = entry.name;
        progress.requestSent = true;
        try {
          await saveMacro(send, { name: entry.name, overwrite: entry.action === 'update', content: entry.content }, options.timeoutMs);
        } catch (error) {
          if (error instanceof DeviceError) {
            //The device answered and refused: nothing was written for this macro
            progress.pending = undefined;
            throw entry.action === 'create' ? new Error(`${error.message}; if ${entry.name} exists on the device by now, run the deploy again`) : error;
          }
          throw error;
        }
        const back = await readMacro(send, entry.name, options.timeoutMs);
        if (!back || back.content === undefined) {
          throw new Error(`${entry.name} could not be read back from the device after saving it`);
        }
        if (sha256(back.content) !== sha256(entry.content)) {
          throw new Error(`${entry.name} on the device differs from what was sent (SHA-256 mismatch after saving)`);
        }
        if (back.active !== state.get(entry.name)) {
          err(`WARNING: the Active state of ${entry.name} changed to ${back.active ? 'active' : 'inactive'} when it was saved`);
        }
        state.set(entry.name, back.active);
        progress.pending = undefined;
        progress.saved.push(entry.name);
        out(`Saved ${entry.name} (${kb(entry.newBytes)}, verified by reading it back)`);
      }
      let activated = 0;
      for (const name of options.activate) {
        const entry = entries.find(candidate => candidate.name === name);
        if (!entry || entry.action === 'blocked' || state.get(name)) {
          continue;
        }
        assertWritable(name);
        progress.activating = name;
        progress.requestSent = true;
        try {
          await activateMacro(send, name, options.timeoutMs);
        } catch (error) {
          if (error instanceof DeviceError) {
            progress.activating = undefined;
          }
          throw error;
        }
        state.set(name, true);
        activated++;
        progress.activating = undefined;
        progress.activated.push(name);
        out(`Activated ${name}`);
      }
      const needsRestart = options.restart || activated > 0 || written.some(entry => state.get(entry.name));
      if (needsRestart && !options.noRestart) {
        progress.restartSent = true;
        progress.requestSent = true;
        await restartRuntime(send, options.timeoutMs);
        out('Restarted the macro runtime');
      } else if (needsRestart) {
        out('Not restarted (--no-restart): active macros still run the old code. Restart the macro runtime yourself, or run the deploy again with --restart --apply');
      }
      const unchanged = entries.filter(entry => entry.action === 'unchanged').length;
      out(`Summary: ${written.filter(e => e.action === 'create').length} created, ${written.filter(e => e.action === 'update').length} updated, ${unchanged} unchanged, ${activated} activated`);
      return { code: 0, written: progress.saved.length };
    } catch (error) {
      return stop(error);
    }
  }

  //Shared by deploy and restore: print the plan, stop on a dry run or on blocked entries, else apply
  async function finish(options, device, entries, label, extraProblems = []) {
    for (const entry of entries) {
      //Nothing is sent for the other entries, so only these must be fit for XML
      if (entry.action === 'create' || entry.action === 'update') {
        try {
          escapeXml(entry.content);
        } catch (error) {
          Object.assign(entry, { action: 'blocked', reason: error.message });
        }
      }
    }
    const info = summarize(device, entries, options);
    info.problems.push(...extraProblems);
    printPlan(out, label, device, entries, info, options);
    const toWrite = entries.filter(entry => entry.action === 'create' || entry.action === 'update').length;
    const result = (code, written = 0, planBlocked = false) => ({
      code, written, toWrite, planBlocked,
      counts: Object.fromEntries(['create', 'update', 'unchanged', 'blocked'].map(action => [action, entries.filter(entry => entry.action === action).length])),
      restart: info.restart
    });
    if (info.problems.length) {
      err(`Blocked, nothing was written:\n${info.problems.map(problem => `  ${problem}`).join('\n')}`);
      return result(1, 0, true);
    }
    if (!options.apply) {
      out('Dry run: nothing was written. Add --apply to do it.');
      return result(0);
    }
    const applied = await apply(options, device, entries, info, label);
    return result(applied.code, applied.written);
  }

  async function deploy(options, label) {
    const device = await readMacros(send, options.timeoutMs);
    const targets = names.filter(name => !options.only.length || options.only.includes(name));
    const entries = [];
    for (const name of targets) {
      const entry = { name, warnings: [], kept: 0, oldBytes: 0, newBytes: 0, deviceActive: false };
      entries.push(entry);
      let dist;
      let problem;
      try {
        dist = await readDist(name);
      } catch (error) {
        problem = error?.code === 'ENOENT' ? undefined : `dist/${name}.js cannot be read (${oneLine(error?.code ?? 'error')})`;
      }
      if (dist === undefined) {
        Object.assign(entry, { action: 'blocked', reason: problem ?? `dist/${name}.js is missing (run npm run build)` });
        continue;
      }
      const old = device.get(name);
      let content = dist;
      if (old && old.content === undefined) {
        Object.assign(entry, { action: 'blocked', reason: NO_CONTENT });
        continue;
      }
      let otherCode = false;
      if (old) {
        entry.oldBytes = old.bytes;
        entry.deviceActive = old.active;
        if (options.freshConfig.includes(name)) {
          entry.warnings.push(`--fresh-config: the settings of ${name} on the device (for example a PIN) are replaced by the defaults; the backup keeps them`);
        } else {
          const merged = mergeConfig(name, dist, old.content);
          if (merged.blocked) {
            Object.assign(entry, { action: 'blocked', reason: merged.blocked, newBytes: byteLength(dist) });
            continue;
          }
          ({ content } = merged);
          //With the settings of the device both are the same file, or somebody changed the code
          otherCode = withLf(content) !== withLf(old.content);
          entry.kept = merged.kept;
          entry.warnings.push(...merged.warnings);
        }
      }
      const settings = options.roomConfig?.[name];
      if (settings && Object.keys(settings).length) {
        const set = applyRoomSettings(name, content, settings, dist);
        if (set.blocked) {
          Object.assign(entry, { action: 'blocked', reason: set.blocked, newBytes: byteLength(content) });
          continue;
        }
        ({ content } = set);
        entry.roomKeys = set.keys;
      }
      entry.content = content;
      entry.newBytes = byteLength(content);
      //A difference in line endings alone is not a change
      entry.action = !old ? 'create' : sha256(withLf(old.content)) === sha256(withLf(content)) ? 'unchanged' : 'update';
      entry.dist = dist;
      //Only the version text is taken from either content; it is not logged or stored anywhere else
      entry.repoVersion = parseVersion(dist);
      if (old) {
        entry.deviceVersion = parseVersion(old.content);
        const order = entry.action === 'update' ? compareVersions(entry.repoVersion, entry.deviceVersion) : 0;
        if (entry.action === 'update' && order === 0 && otherCode) {
          entry.warnings.push(`${name}: the device has the same version ${entry.deviceVersion} with other code outside the settings (edited on the device, or built from another state); it is replaced, the backup keeps it`);
        }
        if (order === -1) {
          const downgrade = `${name}: DOWNGRADE, dist/ has ${entry.repoVersion} but the device has ${entry.deviceVersion} (the repository is older than the device)`;
          if (options.allowDowngrade) {
            entry.warnings.push(downgrade);
          } else {
            Object.assign(entry, { action: 'blocked', reason: `DOWNGRADE, dist/ has ${entry.repoVersion} but the device has ${entry.deviceVersion}; run npm run build or use --allow-downgrade` });
            continue;
          }
        } else if (order === undefined) {
          //Without both versions a downgrade cannot be ruled out
          const unknown = `${name}: version unknown (dist/ has ${entry.repoVersion ?? 'unknown'}, the device has ${entry.deviceVersion ?? 'unknown'}), so a downgrade cannot be ruled out`;
          if (options.allowDowngrade) {
            entry.warnings.push(unknown);
          } else {
            Object.assign(entry, { action: 'blocked', reason: `version unknown, dist/ has ${entry.repoVersion ?? 'unknown'} and the device has ${entry.deviceVersion ?? 'unknown'}, so a downgrade cannot be ruled out; use --allow-downgrade to install anyway` });
            continue;
          }
        }
      }
    }
    //Settings for a macro that is not part of this run would be lost silently
    const outside = Object.entries(options.roomConfig ?? {})
      .filter(([name, settings]) => !targets.includes(name) && Object.keys(settings).length);
    const extraProblems = outside.map(([name, settings]) => `room settings for ${oneLine(name)} (${listKeys(Object.keys(settings))}): the macro is not in the selection`);
    if (options.preflight === true) {
      for (const entry of entries) {
        if (entry.action === 'create' || entry.action === 'update') {
          await preflightEntry(entry, options);
        }
      }
    }
    return finish(options, device, entries, label, extraProblems);
  }

  async function restore(options, label) {
    const backup = await loadBackup(options.restore, names);
    if (backup.host !== label) {
      const message = `the backup was taken from ${oneLine(backup.host)}, this device is ${label}`;
      if (!options.forceHost) {
        throw new Error(`${message}; use --force-host to restore it here anyway`);
      }
      err(`WARNING: ${message} (--force-host)`);
    }
    const device = await readMacros(send, options.timeoutMs);
    const entries = backup.macros
      .filter(macro => !options.only.length || options.only.includes(macro.name))
      .map(macro => {
        const old = device.get(macro.name);
        const newBytes = byteLength(macro.content);
        if (old && old.content === undefined) {
          return { name: macro.name, warnings: [], kept: 0, newBytes, oldBytes: 0, deviceActive: old.active, action: 'blocked', reason: NO_CONTENT };
        }
        const warnings = macro.active && !old?.active
          ? [`${macro.name} was active when the backup was made and is not active now; a restore does not activate it, do that in the Macro Editor`] : [];
        return {
          name: macro.name, warnings, kept: 0, content: macro.content, newBytes, oldBytes: old?.bytes ?? 0, deviceActive: old?.active ?? false,
          action: !old ? 'create' : sha256(withLf(old.content)) === sha256(withLf(macro.content)) ? 'unchanged' : 'update'
        };
      });
    if (!entries.length) {
      throw new Error('the backup has none of the selected macros');
    }
    return finish(options, device, entries, label);
  }

  //{ code, counts, restart }; counts and restart are missing when the room failed before there was a plan
  async function runRoom(options) {
    const label = options.port === 443 ? options.host : `${options.host}:${options.port}`;
    try {
      return options.restore !== undefined ? await restore(options, label) : await deploy(options, label);
    } catch (error) {
      err(`error: ${error.message}`);
      return { code: 1 };
    }
  }

  async function run(options) {
    return (await runRoom(options)).code;
  }

  return { run, runRoom };
}
