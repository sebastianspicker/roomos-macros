//In-memory stand-in for the putxml interface of a device, plus helpers to run scripts/deploy.js against it
import path from 'node:path';
import { main } from '../../../scripts/deploy.js';
import { parseXml, descendants, childOf, textOf, escapeXml } from '../../../scripts/deploy/xml.js';
import { makeTempDir, removeTempDir } from '../../support/tmp.js';

//Deletes only the directory that makeTempDir returned (removeTempDir refuses any other)
export async function withTmp(fn) {
  const dir = makeTempDir('deploy');
  try {
    return await fn(dir);
  } finally {
    removeTempDir(dir);
  }
}

export const USER_MARKER = 'admin-marker-user';
export const PASSWORD_MARKER = 'PW-MARKER-91c4f7';

//macros: { Name: { active, content } }; options.corruptSave: names whose saved content is altered;
//options.failOn: [verb, name] (the device answers status Error); options.throwOn: [verb, name] (the transport fails);
//options.saveActivates: names that become active when saved; options.beforeRequest(verb, name, device): changes the state of the device
//the way a second admin could. Save honours Overwrite and Get of a name the device lacks answers status Error, as assumed for a device
export function fakeDevice(macros = {}, options = {}) {
  const store = new Map(Object.entries(macros).map(([name, macro]) => [name, { active: false, ...macro }]));
  const requests = [];
  const writes = [];
  const saves = [];
  const device = {
    store, requests, writes, saves, options,
    async send(xml) {
      requests.push(xml);
      const tree = parseXml(xml);
      const verb = descendants(tree).find(node => ['Get', 'Save', 'Activate', 'Restart'].includes(node.name));
      const param = key => {
        const node = childOf(verb, key);
        return node ? textOf(node) : undefined;
      };
      const name = param('Name');
      options.beforeRequest?.(verb.name, name, device);
      if (options.throwOn && options.throwOn[0] === verb.name && options.throwOn[1] === name) {
        throw new Error('scripted connection failure');
      }
      if (options.failOn && options.failOn[0] === verb.name && options.failOn[1] === name) {
        return `<Command><Macro${verb.name}Result status="Error"><Reason>scripted failure ${name}</Reason></Macro${verb.name}Result></Command>`;
      }
      if (verb.name === 'Get') {
        if (name !== undefined && !store.has(name)) {
          return '<Command><MacroGetResult status="Error"><Reason>Macro not found</Reason></MacroGetResult></Command>';
        }
        const names = name === undefined ? [...store.keys()] : [...store.keys()].filter(key => key === name);
        const items = names.map((key, index) => {
          const macro = store.get(key);
          const content = param('Content') === 'True' ? `<Content>${escapeXml(macro.content)}</Content>` : '';
          return `<Macro item="${index + 1}"><Name>${key}</Name><Active>${macro.active ? 'True' : 'False'}</Active>${content}</Macro>`;
        });
        return `<?xml version="1.0"?>\n<Command><MacroGetResult status="OK">${items.join('')}</MacroGetResult></Command>`;
      }
      writes.push({ verb: verb.name, name });
      if (verb.name === 'Save') {
        const old = store.get(name);
        saves.push({ name, overwrite: param('Overwrite'), transpile: param('Transpile') });
        if (old && param('Overwrite') !== 'True') {
          return '<Command><MacroSaveResult status="Error"><Reason>Macro already exists</Reason></MacroSaveResult></Command>';
        }
        const content = options.corruptSave?.includes(name) ? `${param('body')}\n//corrupt` : param('body');
        store.set(name, { active: options.saveActivates?.includes(name) ?? old?.active ?? false, content });
        return '<Command><MacroSaveResult status="OK"/></Command>';
      }
      if (verb.name === 'Activate') {
        store.get(name).active = true;
        return '<Command><MacroActivateResult status="OK"/></Command>';
      }
      return '<Command><MacroRuntimeRestartResult status="OK"/></Command>';
    },
    writeVerbs: () => writes.map(write => write.verb),
    contents: () => Object.fromEntries([...store].map(([name, macro]) => [name, macro.content]))
  };
  device.transport = { send: xml => device.send(xml) };
  return device;
}

//No test may write into the repository's deploy-backups/: a run that does not name a backup directory gets one in a temp directory
//that is removed when the test process ends
let backupRoot;
let backupCount = 0;
export function withBackupDir(argv) {
  if (argv.some(arg => arg === '--backup-dir' || arg.startsWith('--backup-dir='))) {
    return argv;
  }
  if (backupRoot === undefined) {
    backupRoot = makeTempDir('deploy-backups');
    process.on('exit', () => removeTempDir(backupRoot));
  }
  return [...argv, '--backup-dir', path.join(backupRoot, String(backupCount++))];
}

//The check that dist/ matches the sources spawns a build; the tests that are about it pass their own
export const distIsCurrent = () => undefined;

export function capture() {
  const chunks = { stdout: [], stderr: [] };
  return {
    stdout: { write: text => chunks.stdout.push(text) },
    stderr: { write: text => chunks.stderr.push(text) },
    out: () => chunks.stdout.join(''),
    err: () => chunks.stderr.join(''),
    all: () => chunks.stdout.join('') + chunks.stderr.join('')
  };
}

//Runs the command line against a fake device; dist: { Name: text }; devices: { host: fake device } for several rooms.
//The preflight (it boots the real bundles in the test mock) only runs with preflight: true
export async function runCli(argv, { device, devices, dist, names = Object.keys(dist), env, stdin = { isTTY: false }, prompt, now, readDist, preflight = false, verifyDist = distIsCurrent } = {}) {
  const io = capture();
  const code = await main(withBackupDir(preflight ? argv : [...argv, '--no-preflight']), {
    env: env ?? { ROOMOS_USER: USER_MARKER, ROOMOS_PASSWORD: PASSWORD_MARKER },
    stdin, stdout: io.stdout, stderr: io.stderr, prompt, names, now, verifyDist,
    createTransport: room => (devices ? devices[room.host] : device).transport,
    readDist: readDist ?? (async name => dist[name])
  });
  return { code, stdout: io.out(), stderr: io.err(), all: io.all() };
}

export const CONFIG_DEFAULT = [
  'const config = {',
  '  // comment',
  "  pin: '',",
  '  reboot: {',
  '    enabled: false,',
  "    days: 'daily'",
  '  },',
  "  language: 'auto'",
  '};'
].join('\n');

export const VALUE_MARKER = 'VALUE-MARKER-4711';
export const DEVICE_CONFIG = CONFIG_DEFAULT.replace("pin: ''", `pin: '${VALUE_MARKER}'`).replace('enabled: false', 'enabled: true');

//A deployable file: code around a configuration block with the repository's marker style.
//version: the version in the banner (line 2), null for a banner without one
export function macroText(name, { config = CONFIG_DEFAULT, code = 'run(1);', version = '1-0-0' } = {}) {
  const banner = version === null ? `/* ${name} banner */` : `/****\n${name} ${version}\n****/`;
  return `${banner}\nimport xapi from 'xapi';\n\n//[${name} Configuration Start]************************/\n${config}\n//[${name} Configuration End]************************/\n\n//DO NOT EDIT below this LINE\n${code}\n`;
}
