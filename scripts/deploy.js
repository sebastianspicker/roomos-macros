//Deploys the built macros in dist/ to one Cisco RoomOS device (or, with --hosts FILE, to several rooms one after the other)
//over the HTTPS xAPI (npm run deploy -- --host <device>):
//the configuration the admin edited on the device is kept, the default is a dry run, --apply backs up first, verifies every
//Save by reading it back and restarts the macro runtime once at the end. See docs/deploy.md
//
//This file is the command line (prompt, summary of the rooms, check of dist/, main). The rest is in scripts/deploy/:
//args (the options), names (the macros deploy may write), rooms (--hosts and --room-config files), engine (plan, apply, restore)
//with device (the putxml requests), xml, configMerge (configuration block edits), report (plan text), backup, preflight,
//transport (HTTPS, TLS pin) and text (output and comparison helpers)
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import readline from 'node:readline';
import { Writable } from 'node:stream';
import { root } from './paths.js';
import { isMain } from './cli.js';
import { USAGE, UsageError, parseArgs } from './deploy/args.js';
import { MACRO_NAMES } from './deploy/names.js';
import { loadRooms } from './deploy/rooms.js';
import { safeSegment } from './deploy/backup.js';
import { readCertificate, createHttpsTransport } from './deploy/transport.js';
import { createDeploy } from './deploy/engine.js';
import { oneLine, plural } from './deploy/text.js';

//---------------------------------------------------------------- command line

function promptOnTerminal(stdin, stdout) {
  return (question, { hidden = false } = {}) => new Promise(resolve => {
    let muted = false;
    const sink = new Writable({
      write(chunk, encoding, callback) {
        if (!muted) {
          stdout.write(chunk);
        }
        callback();
      }
    });
    const rl = readline.createInterface({ input: stdin, output: sink, terminal: true });
    let answered = false;
    rl.on('close', () => {
      if (!answered) {
        resolve(undefined);
      }
    });
    //readline writes the question itself: it clears the line first, which would remove a text written before
    rl.question(question, answer => {
      answered = true;
      rl.close();
      if (hidden) {
        stdout.write('\n');
      }
      resolve(answer);
    });
    muted = hidden;
  });
}

//One table for all rooms; under --apply also which rooms are done
function printRoomSummary(out, rooms, results, options) {
  const kinds = [];
  const rows = rooms.map((room, index) => {
    const result = results[index];
    //blocked: the plan had problems and nothing was written; partial: some macros were written before the failure
    const status = !result ? 'not run' : result.code === 0 ? (options.apply ? 'done' : 'planned')
      : result.planBlocked ? 'blocked'
        : result.written > 0 ? 'partial' : 'failed';
    kinds.push(status);
    const counts = result?.counts;
    const shown = (status === 'failed' || status === 'partial') && result.counts ? `${status} (${result.written} of ${result.toWrite} written)` : status;
    return [oneLine(room.name), counts ? String(counts.create) : '-', counts ? String(counts.update) : '-',
      counts ? String(counts.unchanged) : '-', counts ? String(counts.blocked) : '-',
      result?.counts ? (result.restart ? 'yes' : 'no') : '-', shown];
  });
  const header = ['Room', 'create', 'update', 'unchanged', 'blocked', 'restart', options.apply ? 'result' : 'plan'];
  const width = header.map((title, column) => Math.max(title.length, ...rows.map(row => row[column].length)));
  const line = row => `  ${row.map((cell, column) => (column === 0 || column === 6 ? cell.padEnd(width[column]) : cell.padStart(width[column]))).join('  ')}`.trimEnd();
  out('Summary of the rooms:');
  out(line(header));
  rows.forEach(row => out(line(row)));
  if (options.apply) {
    const names = status => rows.filter((row, index) => kinds[index] === status).map(row => row[0]);
    const failed = [...names('failed'), ...names('blocked')];
    if (names('partial').length) {
      out(`Rooms partly written: ${names('partial').join(', ')} (see the report above of each room)`);
    }
    out(`Rooms done: ${names('done').join(', ') || 'none'}`);
    if (failed.length) {
      out(`Rooms failed: ${failed.join(', ')}`);
    }
    if (names('not run').length) {
      out(`Rooms not run: ${names('not run').join(', ')}${options.continueOnError ? '' : ' (stopped at the first failing room; --continue goes on)'}`);
    }
  }
}

//dist/ must be what scripts/build.js builds from the sources (the same check as npm run build:check). It runs in a child process
//with an environment of its own: no credentials, no NODE_OPTIONS. undefined when dist/ is current, else the reason
export function verifyDist({ spawn = spawnSync } = {}) {
  const result = spawn(process.execPath, [path.join(root, 'scripts', 'build.js'), '--check'], {
    cwd: root, env: { PATH: process.env.PATH ?? '' }, stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', timeout: 120000
  });
  if (!result.error && result.status === 0) {
    return undefined;
  }
  const lines = String(result.stderr ?? '').split('\n').map(oneLine).filter(Boolean).slice(0, 10);
  return lines.length ? lines.join('\n') : 'scripts/build.js --check could not be run';
}

//io: { env, stdin, stdout, stderr, prompt, createTransport, readDist, now, verifyDist } for tests; defaults are the process
export async function main(argv, io = {}) {
  const env = io.env ?? process.env;
  const stdin = io.stdin ?? process.stdin;
  const stdout = io.stdout ?? process.stdout;
  const stderr = io.stderr ?? process.stderr;
  const out = line => stdout.write(`${line}\n`);
  const err = line => stderr.write(`${line}\n`);
  let options;
  let rooms;
  try {
    options = parseArgs(argv, io.names ?? MACRO_NAMES);
    if (!options.help) {
      rooms = await loadRooms(options);
    }
  } catch (error) {
    if (!(error instanceof UsageError)) {
      throw error;
    }
    err(`error: ${error.message}\n\n${USAGE}`);
    return 2;
  }
  if (options.help) {
    out(USAGE);
    return 0;
  }
  if (env.NODE_TLS_REJECT_UNAUTHORIZED === '0') {
    err('error: NODE_TLS_REJECT_UNAUTHORIZED=0 is set; it turns certificate validation off for the whole process. Unset it and use --ca or --fingerprint instead.');
    return 2;
  }
  //Read the credentials once and take them out of the environment, so that no child process can inherit them
  let user = env.ROOMOS_USER;
  let password = env.ROOMOS_PASSWORD;
  delete env.ROOMOS_USER;
  delete env.ROOMOS_PASSWORD;
  try {
    const several = options.hostsFile !== undefined;
    if (options.printFingerprint) {
      let failed = 0;
      for (const room of rooms) {
        let certificate;
        try {
          certificate = await (io.readCertificate ?? readCertificate)({ ...options, ...room });
        } catch (error) {
          //The other rooms are still read
          failed++;
          err(`error: ${several ? `${oneLine(room.name)} (${room.label}): ` : ''}${error.message}`);
          continue;
        }
        const fingerprint = oneLine(certificate.fingerprint);
        const commonName = oneLine(certificate.commonName);
        out(several ? `${oneLine(room.name)} (${room.label}):` : `SHA-256 fingerprint: ${fingerprint}`);
        out(several ? `  SHA-256 fingerprint: ${fingerprint}` : `Subject CN: ${commonName}`);
        if (several) {
          out(`  Subject CN: ${commonName}`);
        }
      }
      if (failed < rooms.length) {
        out('Verify this fingerprint out of band (the certificate details in the device web interface) before you use it with --fingerprint.');
      }
      return failed > 0 ? 1 : 0;
    }
    //A restore does not use dist/
    if (options.restore === undefined) {
      const stale = (io.verifyDist ?? verifyDist)();
      if (stale !== undefined) {
        err(`error: dist/ does not match the sources, nothing was sent to a device:\n${stale}\nRun npm run build.`);
        return 1;
      }
    }
    if (several && options.apply) {
      out(`--apply will write to ${plural(rooms.length, 'room')} with the same user and password:`);
      for (const room of rooms) {
        out(`  ${oneLine(room.name)}  ${room.label}  pinned: ${room.fingerprint ? 'yes' : 'no'}`);
      }
    }
    if (!user || !password) {
      if (!stdin.isTTY) {
        err('error: set ROOMOS_USER and ROOMOS_PASSWORD in the environment (or run in a terminal to be asked). Credentials are never accepted as arguments.');
        return 2;
      }
      const prompt = io.prompt ?? promptOnTerminal(stdin, stdout);
      user = user || await prompt('User: ');
      password = password || await prompt('Password: ', { hidden: true });
      if (!user || !password) {
        err('error: user and password are required');
        return 2;
      }
    }
    const results = [];
    for (const room of rooms) {
      //Per room: its host, pin or CA and its settings; the backup of a room goes to DIR/<host>/<time>/ like the default path
      const roomOptions = {
        ...options, ...room,
        backupDir: several && options.backupDir !== undefined
          ? path.join(options.backupDir, safeSegment(room.label), (io.now ?? (() => new Date()))().toISOString().replace(/:/g, '-'))
          : options.backupDir
      };
      if (several) {
        out(`== Room ${oneLine(room.name)} (${room.label}) ==`);
      }
      let result;
      try {
        const transport = io.createTransport
          ? io.createTransport({ ...roomOptions, user, password })
          : createHttpsTransport({ ...roomOptions, user, password });
        result = await createDeploy({ transport, readDist: io.readDist, names: io.names, out, err, now: io.now }).runRoom(roomOptions);
      } catch (error) {
        //The summary still says what happened in the rooms before
        err(`error: ${error.message}`);
        result = { code: 1, written: 0, toWrite: 0 };
      }
      results.push({ room, ...result });
      //Planning goes on with the next room; a write stops at the first failing room
      if (several && options.apply && result.code !== 0 && !options.continueOnError) {
        break;
      }
    }
    if (several) {
      printRoomSummary(out, rooms, results, options);
    }
    return rooms.every((room, index) => results[index]?.code === 0) ? 0 : 1;
  } catch (error) {
    err(`error: ${error.message}`);
    return 1;
  }
}

if (isMain(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
