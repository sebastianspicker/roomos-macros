//The command line of scripts/deploy.js: the usage text and the strict reading of the arguments
import { PROFILES } from '../simulator/devices/index.js';
import { MACRO_NAMES, isProtectedName } from './names.js';

const PROFILE_NAMES = Object.keys(PROFILES);
export const DEFAULT_TIMEOUT_MS = 30000;
const DEFAULT_LIMIT_KB = 2048;

export const USAGE = `Usage: node scripts/deploy.js --host <name|ip[:port]> [options]
       node scripts/deploy.js --hosts <rooms.json> [options]

  --hosts FILE           several rooms, one after the other: a JSON array of { "name", "host", "fingerprint"?, "ca"?, "roomConfig"? }
                         (exclusive with --host; one summary table at the end; with --apply the first failing room stops the run)
  --continue             with --hosts --apply: go on with the next room after a failing one
  --room-config FILE     settings per room: { "<Macro>": { "<key.path>": <JSON value> } }, set into the configuration block
                         (keep such files in deploy-rooms/: they hold PINs and webhook URLs)
  --profile NAME         device profile of the preflight: ${PROFILE_NAMES.join(', ')} (default room55)
  --strict               preflight errors and configuration blocks that are not checkable block the macro (default: shown as warnings)
  --allow-downgrade      install a macro whose version in dist/ is older than the one on the device, or where either version is unknown (default: such a macro is blocked)
  --no-preflight         do not check the configuration in the test mock before sending
  --only A,B             deploy only these macros (default: every macro of scripts/collection.js)
  --apply                write to the device (default: dry run, only reads and prints the plan)
  --activate A,B         activate these macros (new macros stay off otherwise; existing ones keep their state)
  --no-restart           do not restart the macro runtime at the end
  --restart              restart it at the end even when nothing was changed (after a restart that failed or was left out)
  --fresh-config A,B     use the default configuration of dist/ for these macros instead of the one on the device
  --backup-dir DIR       where the backup goes (default: deploy-backups/<host>/<time>/; with --hosts: DIR/<host>/<time>/ for every room);
                         an existing directory that group or others can write to is refused
  --ca FILE              extra CA certificate (PEM) besides the system CAs
  --fingerprint SHA256   pin the SHA-256 fingerprint of the device certificate instead of validating a CA chain
  --print-fingerprint    print the fingerprint and CN of the device certificate and exit (sends nothing; compare it with the
                         certificate in the device web interface before you pin it with --fingerprint)
  --restore DIR          put back the macros of a backup directory (dry run unless --apply)
  --force-host           with --restore: accept a backup that was taken from another host
  --timeout-ms N         timeout per request (default ${DEFAULT_TIMEOUT_MS}; Save and the macro list use twice as much)
  --limit-kb N           assumed macro storage of the device in KB (default ${DEFAULT_LIMIT_KB})

User and password come from ROOMOS_USER and ROOMOS_PASSWORD (or a prompt in a terminal, asked once), never from arguments;
the same user and password are used for every room.
Exit codes: 0 done, 1 failed or blocked, 2 wrong usage.`;

export class UsageError extends Error {}

const VALUE_FLAGS = new Set(['host', 'hosts', 'room-config', 'profile', 'only', 'activate', 'fresh-config', 'backup-dir', 'ca', 'fingerprint', 'restore', 'timeout-ms', 'limit-kb']);
const BOOLEAN_FLAGS = new Set(['continue', 'strict', 'allow-downgrade', 'no-preflight', 'apply', 'no-restart', 'restart', 'print-fingerprint', 'force-host', 'help']);

export function normalizeFingerprint(text) {
  const hex = String(text).replace(/:/g, '').toLowerCase();
  return /^[0-9a-f]{64}$/.test(hex) ? hex : undefined;
}

//'name', 'name:port', '1.2.3.4:8443' or '[::1]:8443'
export function parseHost(text) {
  const match = /^(?:\[([0-9a-fA-F:.]+)\]|([A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?))(?::(\d{1,5}))?$/.exec(text);
  if (!match) {
    throw new UsageError('--host must be a name or IP address with an optional :port (no scheme, no path)');
  }
  if (match[1] !== undefined && !match[1].includes(':')) {
    throw new UsageError('--host must be a name or IP address with an optional :port (no scheme, no path)');
  }
  const port = match[3] === undefined ? 443 : Number(match[3]);
  if (port < 1 || port > 65535) {
    throw new UsageError('--host has an invalid port');
  }
  //Host names are case-insensitive: Room1 and room1 are one room
  return { host: match[1] ?? match[2].toLowerCase(), port };
}

function nameList(flag, value, allowed) {
  const names = value.split(',').map(name => name.trim()).filter(Boolean);
  if (!names.length) {
    throw new UsageError(`--${flag} needs a comma separated list of macro names`);
  }
  for (const name of names) {
    if (isProtectedName(name)) {
      throw new UsageError(`--${flag}: ${name} is a storage macro and is never touched`);
    }
    if (!allowed.includes(name)) {
      throw new UsageError(`--${flag}: ${name} is not a macro of scripts/collection.js`);
    }
  }
  return [...new Set(names)];
}

//Never echoes the value of an unknown flag or a stray argument: a password given there must not reach a log
export function parseArgs(argv, names = MACRO_NAMES) {
  const raw = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith('--')) {
      throw new UsageError('unexpected argument (options start with --; credentials go into ROOMOS_USER and ROOMOS_PASSWORD)');
    }
    const eq = arg.indexOf('=');
    const flag = eq === -1 ? arg.slice(2) : arg.slice(2, eq);
    if (BOOLEAN_FLAGS.has(flag)) {
      if (eq !== -1) {
        throw new UsageError(`--${flag} takes no value`);
      }
      raw[flag] = true;
    } else if (VALUE_FLAGS.has(flag)) {
      const value = eq === -1 ? argv[++i] : arg.slice(eq + 1);
      if (value === undefined || value === '' || (eq === -1 && value.startsWith('--'))) {
        throw new UsageError(`--${flag} needs a value`);
      }
      if (flag in raw) {
        throw new UsageError(`--${flag} is given twice`);
      }
      raw[flag] = value;
    } else {
      throw new UsageError(`unknown option --${flag}`);
    }
  }
  if (raw.help) {
    return { help: true };
  }
  if (raw.host === undefined && raw.hosts === undefined) {
    throw new UsageError('--host or --hosts is required');
  }
  if (raw.host !== undefined && raw.hosts !== undefined) {
    throw new UsageError('--host and --hosts exclude each other');
  }
  const options = {
    ...(raw.host === undefined ? {} : parseHost(raw.host)),
    hostsFile: raw.hosts,
    roomConfigFile: raw['room-config'],
    profile: 'room55',
    strict: raw.strict === true,
    allowDowngrade: raw['allow-downgrade'] === true,
    preflight: raw['no-preflight'] !== true,
    continueOnError: raw.continue === true,
    only: raw.only === undefined ? [] : nameList('only', raw.only, names),
    apply: raw.apply === true,
    activate: [],
    noRestart: raw['no-restart'] === true,
    restart: raw.restart === true,
    freshConfig: [],
    backupDir: raw['backup-dir'],
    ca: raw.ca,
    fingerprint: undefined,
    printFingerprint: raw['print-fingerprint'] === true,
    restore: raw.restore,
    forceHost: raw['force-host'] === true,
    timeoutMs: DEFAULT_TIMEOUT_MS,
    limitKb: DEFAULT_LIMIT_KB
  };
  if (options.restart && options.noRestart) {
    throw new UsageError('--restart and --no-restart exclude each other');
  }
  const targets = options.only.length ? options.only : names;
  if (raw.activate !== undefined) {
    options.activate = nameList('activate', raw.activate, targets);
  }
  if (raw['fresh-config'] !== undefined) {
    options.freshConfig = nameList('fresh-config', raw['fresh-config'], targets);
  }
  if (raw.fingerprint !== undefined) {
    options.fingerprint = normalizeFingerprint(raw.fingerprint);
    if (!options.fingerprint) {
      throw new UsageError('--fingerprint must be 64 hex digits (colons and upper case are fine)');
    }
    if (options.ca !== undefined) {
      throw new UsageError('--fingerprint and --ca exclude each other (a pin replaces the CA validation)');
    }
  }
  if (raw.profile !== undefined) {
    if (!PROFILE_NAMES.includes(raw.profile)) {
      throw new UsageError(`--profile must be one of ${PROFILE_NAMES.join(', ')}`);
    }
    options.profile = raw.profile;
  }
  if (options.strict && !options.preflight) {
    throw new UsageError('--strict needs the preflight: no --no-preflight');
  }
  if (options.hostsFile !== undefined) {
    if (options.fingerprint !== undefined) {
      throw new UsageError('--fingerprint belongs to one device: with --hosts put "fingerprint" into the entry of the room');
    }
    if (options.restore !== undefined) {
      throw new UsageError('--restore works on one device: use --host');
    }
  }
  if (options.continueOnError && (options.hostsFile === undefined || !options.apply)) {
    throw new UsageError('--continue only belongs to --hosts with --apply');
  }
  if (raw['timeout-ms'] !== undefined) {
    options.timeoutMs = Number(raw['timeout-ms']);
    if (!Number.isInteger(options.timeoutMs) || options.timeoutMs < 1 || options.timeoutMs > 600000) {
      throw new UsageError('--timeout-ms must be a whole number between 1 and 600000');
    }
  }
  if (raw['limit-kb'] !== undefined) {
    options.limitKb = Number(raw['limit-kb']);
    if (!Number.isFinite(options.limitKb) || options.limitKb <= 0) {
      throw new UsageError('--limit-kb must be a positive number');
    }
  }
  if (options.restore !== undefined && (options.activate.length || options.freshConfig.length)) {
    throw new UsageError('--restore puts back saved contents as they are: no --activate and no --fresh-config');
  }
  if (options.restore !== undefined && options.roomConfigFile !== undefined) {
    throw new UsageError('--restore puts back saved contents as they are: no --room-config');
  }
  if (options.forceHost && options.restore === undefined) {
    throw new UsageError('--force-host only belongs to --restore');
  }
  if (options.printFingerprint && (options.apply || options.restore !== undefined)) {
    throw new UsageError('--print-fingerprint only reads the certificate: no --apply and no --restore');
  }
  return options;
}
