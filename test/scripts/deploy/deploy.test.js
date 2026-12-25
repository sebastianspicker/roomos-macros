import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { parseArgs, UsageError, USAGE } from '../../../scripts/deploy/args.js';
import { MACRO_NAMES } from '../../../scripts/deploy/names.js';
import { createDeploy } from '../../../scripts/deploy/engine.js';
import { escapeXml, decodeXml } from '../../../scripts/deploy/xml.js';
import { mergeConfig } from '../../../scripts/deploy/configMerge.js';
import { oneLine } from '../../../scripts/deploy/text.js';
import { backupDirWarning } from '../../../scripts/deploy/backup.js';
import { withTmp, fakeDevice, runCli, macroText, withBackupDir, distIsCurrent, CONFIG_DEFAULT, DEVICE_CONFIG, VALUE_MARKER, USER_MARKER, PASSWORD_MARKER } from './fake-device.js';

//Alpha: configured on the device, new code in dist. Beta: not on the device. Gamma: identical. Delta: device copy without markers
function scenario() {
  const dist = {
    Alpha: macroText('Alpha', { code: 'run(2);' }),
    Beta: macroText('Beta'),
    Gamma: macroText('Gamma'),
    Delta: macroText('Delta')
  };
  const device = fakeDevice({
    Alpha: { active: true, content: macroText('Alpha', { config: DEVICE_CONFIG, code: 'run(1);' }) },
    Gamma: { active: false, content: dist.Gamma },
    Delta: { active: false, content: 'just code' },
    Alpha_Storage: { active: true, content: 'var memory = {}' },
    Foreign: { active: true, content: 'foreign()' }
  });
  return { dist, device };
}

const writes = device => device.writes.filter(write => write.verb !== 'Get');

test('command line: usage error is exit 2 with the usage text, credentials are never taken from arguments', async () => {
  const { device, dist } = scenario();
  const result = await runCli(['--host', 'x', `--password=${PASSWORD_MARKER}`], { device, dist });
  assert.equal(result.code, 2);
  assert.match(result.stderr, /Usage: node scripts\/deploy.js/);
  assert.ok(!result.all.includes(PASSWORD_MARKER));
  assert.equal(device.requests.length, 0);
  assert.equal((await runCli(['--host', 'x', '--only', 'Nope'], { device, dist })).code, 2);
});

test('credentials: missing without a terminal is exit 2; a terminal is asked', async () => {
  const { device, dist } = scenario();
  const noTty = await runCli(['--host', 'x'], { device, dist, env: {} });
  assert.equal(noTty.code, 2);
  assert.match(noTty.stderr, /ROOMOS_USER and ROOMOS_PASSWORD/);
  assert.equal(device.requests.length, 0);

  const asked = [];
  const created = [];
  const result = await runCli(['--host', 'x', '--only', 'Alpha'], {
    device, dist, env: { ROOMOS_USER: 'envuser' }, stdin: { isTTY: true },
    prompt: async (question, options) => {
      asked.push([question, options?.hidden === true]);
      return PASSWORD_MARKER;
    }
  });
  created.push(result);
  assert.equal(result.code, 0);
  assert.deepEqual(asked, [['Password: ', true]]);
  assert.ok(!result.all.includes(PASSWORD_MARKER));
});

test('--help: exit 0, the usage on stdout, nothing on stderr and no request to the device', async () => {
  const { device, dist } = scenario();
  const result = await runCli(['--help'], { device, dist });
  assert.equal(result.code, 0);
  assert.equal(result.stdout.trim(), USAGE.trim());
  assert.equal(result.stderr, '');
  assert.equal(device.requests.length, 0);
});

test('the plan names the device and its macro storage, and how many keys of the device configuration are kept', async () => {
  const { device, dist } = scenario();
  const dry = await runCli(['--host', 'room', '--only', 'Alpha,Beta,Gamma'], { device, dist });
  assert.equal(dry.code, 0);
  assert.match(dry.stdout, /^Device room: 5 macros, [\d.]+ KB of macro storage used$/m);
  assert.match(dry.stdout, /^ {2}update +Alpha .*\(configuration of the device kept, \d+ keys?\)/m);
  assert.doesNotMatch(dry.stdout, /Beta.*configuration of the device kept/, 'a new macro keeps nothing');
});

test('dry run sends only reads and prints the plan', async () => {
  const { device, dist } = scenario();
  const result = await runCli(['--host', 'room'], { device, dist });
  assert.equal(result.code, 1, 'Delta is blocked');
  assert.deepEqual(writes(device), []);
  const dry = await runCli(['--host', 'room', '--only', 'Alpha,Beta,Gamma'], { device, dist });
  assert.equal(dry.code, 0);
  assert.deepEqual(writes(device), []);
  assert.ok(device.requests.every(xml => xml.includes('<Get>')));
  assert.match(dry.stdout, /update\s+Alpha/);
  assert.match(dry.stdout, /create\s+Beta/);
  assert.match(dry.stdout, /unchanged\s+Gamma/);
  assert.match(dry.stdout, /Macro storage: [\d.]+ KB -> [\d.]+ KB of 2048 KB/);
  assert.match(dry.stdout, /Restart of the macro runtime: yes/);
  assert.match(dry.stdout, /Dry run: nothing was written/);
});

test('classification: create, update, unchanged and blocked', async () => {
  const { device, dist } = scenario();
  const result = await runCli(['--host', 'room'], { device, dist });
  assert.match(result.stdout, /update\s+Alpha/);
  assert.match(result.stdout, /create\s+Beta/);
  assert.match(result.stdout, /unchanged\s+Gamma/);
  assert.match(result.stdout, /blocked\s+Delta/);
  assert.match(result.stderr, /Delta: .*no \(single\) configuration block/);
});

test('apply keeps the configuration block byte for byte and updates the code around it', async () => {
  const oddBlock = DEVICE_CONFIG.replace('  language', '\t\tlanguage').replace('\n', '\r\n') + '\n\n\n  ';
  const dist = { Alpha: macroText('Alpha', { code: 'run(2);' }) };
  const old = macroText('Alpha', { config: oddBlock, code: 'run(1);' });
  const device = fakeDevice({ Alpha: { active: false, content: old } });
  await withTmp(async tmp => {
    const result = await runCli(['--host', 'room', '--apply', '--backup-dir', path.join(tmp, 'b')], { device, dist });
    assert.equal(result.code, 0, result.stderr);
    const saved = device.store.get('Alpha').content;
    const startMarker = '//[Alpha Configuration Start]************************/\n';
    const block = old.slice(old.indexOf(startMarker) + startMarker.length, old.indexOf('//[Alpha Configuration End]'));
    assert.ok(saved.includes(startMarker + block + '//[Alpha Configuration End]'));
    assert.equal(saved, dist.Alpha.replace(CONFIG_DEFAULT + '\n', block));
    assert.ok(saved.endsWith('run(2);\n'));
    assert.ok(!saved.includes('run(1);'));
  });
});

test('configuration drift: keys missing on the device block, extra keys only warn', async () => {
  const dist = { Alpha: macroText('Alpha', { config: CONFIG_DEFAULT.replace("language: 'auto'", "language: 'auto',\n  retry: { minutes: 5 }") }) };
  const device = fakeDevice({ Alpha: { active: true, content: macroText('Alpha', { config: DEVICE_CONFIG }) } });
  const blocked = await runCli(['--host', 'room', '--apply'], { device, dist });
  assert.equal(blocked.code, 1);
  assert.deepEqual(writes(device), []);
  assert.match(blocked.stderr, /configuration of Alpha lacks: retry, retry\.minutes — add them on the device or use --fresh-config Alpha/);
  assert.ok(!blocked.all.includes(VALUE_MARKER));

  const extra = macroText('Alpha', { config: DEVICE_CONFIG.replace("language: 'auto'", `language: 'auto',\n  legacy: { token: '${VALUE_MARKER}' }`) });
  const device2 = fakeDevice({ Alpha: { active: false, content: extra } });
  const warned = await runCli(['--host', 'room'], { device: device2, dist: { Alpha: macroText('Alpha', { code: 'run(2);' }) } });
  assert.equal(warned.code, 0);
  assert.match(warned.stdout, /WARNING: .*Alpha on the device has keys the new default lacks: legacy, legacy\.token/);
  assert.ok(!warned.all.includes(VALUE_MARKER));
});

test('a device copy without markers or with an unreadable block is blocked', async () => {
  const dist = { Alpha: macroText('Alpha') };
  for (const content of ['no markers here', macroText('Alpha', { config: 'const config = {' }), macroText('Alpha', { config: 'const other = 1;' })]) {
    const device = fakeDevice({ Alpha: { content } });
    const result = await runCli(['--host', 'room', '--apply'], { device, dist });
    assert.equal(result.code, 1);
    assert.deepEqual(writes(device), []);
    assert.match(result.stderr, /--fresh-config Alpha/);
  }
});

test('--fresh-config uses the default block and warns', async () => {
  const dist = { Alpha: macroText('Alpha', { code: 'run(2);' }) };
  const oldAlpha = '/****\nAlpha 1-0-0\n****/\nno markers here';
  const device = fakeDevice({ Alpha: { active: false, content: oldAlpha } });
  await withTmp(async tmp => {
    const result = await runCli(['--host', 'room', '--apply', '--fresh-config', 'Alpha', '--backup-dir', path.join(tmp, 'b')], { device, dist });
    assert.equal(result.code, 0, result.stderr);
    assert.equal(device.store.get('Alpha').content, dist.Alpha);
    assert.match(result.stdout, /WARNING: --fresh-config: the settings of Alpha on the device/);
    assert.equal(await readFile(path.join(tmp, 'b', 'Alpha.js'), 'utf8'), oldAlpha);
  });
});

test('a macro without a configuration block (USB_Mode_Diagnostics style) is replaced as it is', async () => {
  const dist = { Plain: '/****\nPlain 1-0-0\n****/\nplain code v2\n' };
  const device = fakeDevice({ Plain: { content: '/****\nPlain 1-0-0\n****/\nplain code v1\n' } });
  await withTmp(async tmp => {
    const result = await runCli(['--host', 'room', '--apply', '--backup-dir', path.join(tmp, 'b')], { device, dist });
    assert.equal(result.code, 0, result.stderr);
    assert.equal(device.store.get('Plain').content, dist.Plain);
  });
});

test('foreign and storage macros are never touched', async () => {
  const { device, dist } = scenario();
  const before = { ...device.contents() };
  await withTmp(async tmp => {
    const result = await runCli(['--host', 'room', '--apply', '--only', 'Alpha,Beta', '--backup-dir', path.join(tmp, 'b')], { device, dist });
    assert.equal(result.code, 0, result.stderr);
  });
  assert.equal(device.store.get('Alpha_Storage').content, before.Alpha_Storage);
  assert.equal(device.store.get('Foreign').content, before.Foreign);
  assert.equal(device.store.get('Delta').content, before.Delta);
  assert.ok(writes(device).every(write => ['Alpha', 'Beta'].includes(write.name) || write.verb === 'Restart'));
  assert.ok(device.store.has('Alpha_Storage') && device.store.has('Foreign'));
});

test('the write guard refuses storage macros and names outside the collection', async () => {
  const device = fakeDevice({ Evil_Storage: { content: '/****\nEvil_Storage 1-0-0\n****/\nvar memory = {}' } });
  const err = [];
  const backupDir = path.join(os.tmpdir(), 'deploy-test-never-created');
  const deploy = createDeploy({
    transport: device.transport, names: ['Evil_Storage'], readDist: async () => '/****\nEvil_Storage 1-0-0\n****/\nx', out: () => {}, err: line => err.push(line)
  });
  const code = await deploy.run({
    host: 'x', port: 443, only: [], apply: true, backupDir, activate: [], noRestart: false, freshConfig: [], timeoutMs: 1000, limitKb: 2048
  });
  assert.equal(code, 1);
  assert.deepEqual(writes(device), []);
  assert.match(err.join('\n'), /refusing to touch Evil_Storage/);
  await assert.rejects(() => stat(backupDir), 'no backup is written for a refused name');
});

test('backups: 0700 directory, 0600 files, manifest with names, hashes and Active', async () => {
  const { device, dist } = scenario();
  const originalAlpha = device.store.get('Alpha').content;
  await withTmp(async tmp => {
    const dir = path.join(tmp, 'backup');
    const result = await runCli(['--host', 'room:8443', '--apply', '--only', 'Alpha,Beta', '--backup-dir', dir], { device, dist, now: () => new Date('2026-10-22T10:11:12.000Z') });
    assert.equal(result.code, 0, result.stderr);
    assert.equal((await stat(dir)).mode & 0o777, 0o700);
    assert.deepEqual((await readdir(dir)).sort(), ['Alpha.js', 'manifest.json']);
    for (const file of ['Alpha.js', 'manifest.json']) {
      assert.equal((await stat(path.join(dir, file))).mode & 0o777, 0o600);
    }
    assert.equal(await readFile(path.join(dir, 'Alpha.js'), 'utf8'), originalAlpha);
    const manifest = JSON.parse(await readFile(path.join(dir, 'manifest.json'), 'utf8'));
    const { createHash } = await import('node:crypto');
    assert.deepEqual(manifest, {
      version: 1,
      host: 'room:8443',
      time: '2026-10-22T10:11:12.000Z',
      macros: [{
        name: 'Alpha', file: 'Alpha.js', sha256: createHash('sha256').update(originalAlpha).digest('hex'),
        bytes: Buffer.byteLength(originalAlpha), active: true
      }]
    });
    assert.ok(!(await readFile(path.join(dir, 'manifest.json'), 'utf8')).includes(PASSWORD_MARKER));
  });
});

test('a SHA-256 mismatch after saving stops without a restart', async () => {
  const { device, dist } = scenario();
  device.options.corruptSave = ['Alpha'];
  await withTmp(async tmp => {
    const result = await runCli(['--host', 'room', '--apply', '--only', 'Alpha,Beta', '--backup-dir', path.join(tmp, 'b')], { device, dist });
    assert.equal(result.code, 1);
    assert.match(result.stderr, /Alpha on the device differs from what was sent/);
    assert.match(result.stderr, /not restarted/);
    assert.ok(!device.writeVerbs().includes('Restart'));
    assert.ok(!device.writes.some(write => write.name === 'Beta'), 'stops before the next macro');
  });
});

test('restart: exactly once when an active macro changed, never when none is active, never with --no-restart', async () => {
  const dist = { A: macroText('A', { code: 'v2' }), B: macroText('B', { code: 'v2' }) };
  const make = (activeA, activeB) => fakeDevice({
    A: { active: activeA, content: macroText('A', { code: 'v1' }) }, B: { active: activeB, content: macroText('B', { code: 'v1' }) }
  });
  await withTmp(async tmp => {
    const both = make(true, true);
    assert.equal((await runCli(['--host', 'r', '--apply', '--backup-dir', path.join(tmp, '1')], { device: both, dist })).code, 0);
    assert.equal(both.writeVerbs().filter(verb => verb === 'Restart').length, 1);
    assert.equal(both.writeVerbs().at(-1), 'Restart');

    const none = make(false, false);
    assert.equal((await runCli(['--host', 'r', '--apply', '--backup-dir', path.join(tmp, '2')], { device: none, dist })).code, 0);
    assert.ok(!none.writeVerbs().includes('Restart'));
    assert.deepEqual([...none.store.values()].map(macro => macro.active), [false, false], 'Save keeps the Active state');

    const skipped = make(true, true);
    const result = await runCli(['--host', 'r', '--apply', '--no-restart', '--backup-dir', path.join(tmp, '3')], { device: skipped, dist });
    assert.equal(result.code, 0);
    assert.ok(!skipped.writeVerbs().includes('Restart'));
    assert.match(result.stdout, /Not restarted \(--no-restart\)/);

    const unchanged = fakeDevice({ A: { active: true, content: dist.A }, B: { active: true, content: dist.B } });
    await runCli(['--host', 'r', '--apply', '--backup-dir', path.join(tmp, '4')], { device: unchanged, dist });
    assert.deepEqual(unchanged.writes, [], 'nothing to do, nothing sent');
  });
});

test('restart: a run whose restart failed says how to repeat it, and --restart does it although nothing is left to change', async () => {
  const dist = { A: macroText('A', { code: 'v2' }) };
  await withTmp(async tmp => {
    const device = fakeDevice({ A: { active: true, content: macroText('A', { code: 'v1' }) } }, { throwOn: ['Restart', undefined] });
    const failed = await runCli(['--host', 'r', '--apply', '--backup-dir', path.join(tmp, '1')], { device, dist });
    assert.equal(failed.code, 1);
    assert.match(failed.stderr, /add --restart/);

    const saved = fakeDevice({ A: { active: true, content: dist.A } });
    const dry = await runCli(['--host', 'r', '--restart'], { device: saved, dist });
    assert.equal(dry.code, 0);
    assert.match(dry.stdout, /Restart of the macro runtime: yes \(--restart\)/);
    assert.deepEqual(saved.writes, [], 'a dry run sends nothing');
    const again = await runCli(['--host', 'r', '--apply', '--restart', '--backup-dir', path.join(tmp, '2')], { device: saved, dist });
    assert.equal(again.code, 0);
    assert.deepEqual(saved.writeVerbs(), ['Restart']);

    const skipped = fakeDevice({ A: { active: true, content: macroText('A', { code: 'v1' }) } });
    const without = await runCli(['--host', 'r', '--apply', '--no-restart', '--backup-dir', path.join(tmp, '3')], { device: skipped, dist });
    assert.match(without.stdout, /--restart --apply/);
    assert.equal((await runCli(['--host', 'r', '--restart', '--no-restart'], { device: skipped, dist })).code, 2);
  });
});

test('activate: only the named macros, then one restart', async () => {
  const dist = { A: macroText('A'), B: macroText('B'), C: macroText('C') };
  const device = fakeDevice({ C: { active: false, content: dist.C } });
  const result = await runCli(['--host', 'r', '--apply', '--activate', 'A,C'], { device, dist });
  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(device.writes, [
    { verb: 'Save', name: 'A' }, { verb: 'Save', name: 'B' }, { verb: 'Activate', name: 'A' }, { verb: 'Activate', name: 'C' }, { verb: 'Restart', name: undefined }
  ]);
  assert.equal(device.store.get('B').active, false);
  assert.equal(device.store.get('A').active, true);
});

test('activate refuses storage macros', async () => {
  const dist = { A: macroText('A') };
  const device = fakeDevice({});
  for (const name of ['A_Storage', 'Memory_Storage']) {
    const result = await runCli(['--host', 'r', '--apply', '--activate', name], { device, dist });
    assert.equal(result.code, 2);
    assert.match(result.stderr, /storage macro/);
  }
  assert.equal(device.requests.length, 0);
});

test('a Save that changes the Active state is reported', async () => {
  const dist = { A: macroText('A', { code: 'v2' }) };
  const device = fakeDevice({ A: { active: false, content: macroText('A', { code: 'v1' }) } }, { saveActivates: ['A'] });
  await withTmp(async tmp => {
    const result = await runCli(['--host', 'r', '--apply', '--backup-dir', path.join(tmp, 'b')], { device, dist });
    assert.equal(result.code, 0);
    assert.match(result.stderr, /Active state of A changed to active/);
    assert.ok(device.writeVerbs().includes('Restart'), 'it is active now and must run the new code');
  });
});

test('blocked macros stop --apply before any write', async () => {
  const { device, dist } = scenario();
  const result = await runCli(['--host', 'room', '--apply'], { device, dist });
  assert.equal(result.code, 1);
  assert.deepEqual(writes(device), []);
  assert.match(result.stderr, /Blocked, nothing was written/);
});

test('storage over the assumed limit blocks', async () => {
  const dist = { A: macroText('A', { code: 'x'.repeat(3000) }) };
  const device = fakeDevice({});
  const result = await runCli(['--host', 'r', '--apply', '--limit-kb', '1'], { device, dist });
  assert.equal(result.code, 1);
  assert.match(result.stderr, /over the assumed limit of 1 KB/);
  assert.deepEqual(writes(device), []);
});

//This only proves that the script's own writer and reader agree (the fake device uses the same reader); the real shapes of the
//putxml answers are ASSUMPTIONS until a run against a device
test('XML round trip: <, &, ]]>, &amp;, non-ASCII, emoji and CRLF reach the device unchanged', async () => {
  const code = "if (a < b && c > d) { s = '&amp; ]]> <![CDATA[x]]> &#38; äöü€ 😀'; }\r\nrun();\r\n";
  const dist = { A: macroText('A', { code }) };
  const device = fakeDevice({});
  const result = await runCli(['--host', 'r', '--apply'], { device, dist });
  assert.equal(result.code, 0, result.stderr);
  assert.equal(device.store.get('A').content, dist.A);
  const save = device.requests.find(xml => xml.includes('<Save>'));
  assert.ok(save.includes('&lt;') && save.includes('&amp;amp;') && save.includes(']]&gt;') && save.includes('&#13;'));
  assert.ok(!save.includes(']]>'));
  assert.ok(save.includes('<Overwrite>False</Overwrite><Transpile>False</Transpile><body>'));
  assert.equal(decodeXml(escapeXml(code)), code);
});

test('real dist against a device that holds the same files: everything unchanged, nothing written', async () => {
  const device = fakeDevice({});
  for (const name of MACRO_NAMES) {
    device.store.set(name, { active: true, content: await readFile(new URL(`../../../dist/${name}.js`, import.meta.url), 'utf8') });
  }
  const io = { stdout: { write: () => {} }, stderr: { write: () => {} } };
  const { main } = await import('../../../scripts/deploy.js');
  const code = await main(withBackupDir(['--host', 'room', '--apply']), {
    ...io, verifyDist: distIsCurrent, env: { ROOMOS_USER: 'u', ROOMOS_PASSWORD: 'p' }, stdin: { isTTY: false }, createTransport: () => device.transport
  });
  assert.equal(code, 0);
  assert.deepEqual(device.writes, []);
});

test('restore: round trip, dry run writes nothing, same name rules', async () => {
  const { device, dist } = scenario();
  const originalAlpha = device.store.get('Alpha').content;
  await withTmp(async tmp => {
    const dir = path.join(tmp, 'backup');
    assert.equal((await runCli(['--host', 'room', '--apply', '--only', 'Alpha', '--backup-dir', dir], { device, dist })).code, 0);
    assert.notEqual(device.store.get('Alpha').content, originalAlpha);
    const writesBefore = device.writes.length;
    const restartsBefore = device.writeVerbs().filter(verb => verb === 'Restart').length;

    const dry = await runCli(['--host', 'room', '--restore', dir], { device, dist });
    assert.equal(dry.code, 0);
    assert.match(dry.stdout, /Plan \(restore\)/);
    assert.match(dry.stdout, /update\s+Alpha/);
    assert.equal(device.writes.length, writesBefore);

    const restoreBackup = path.join(tmp, 'before-restore');
    const result = await runCli(['--host', 'room', '--restore', dir, '--apply', '--backup-dir', restoreBackup], { device, dist });
    assert.equal(result.code, 0, result.stderr);
    assert.equal(device.store.get('Alpha').content, originalAlpha);
    assert.equal(device.store.get('Alpha').active, true);
    assert.equal(device.writeVerbs().filter(verb => verb === 'Restart').length, restartsBefore + 1);
    assert.ok((await readdir(restoreBackup)).includes('Alpha.js'), 'the state before the restore is backed up too');
  });
});

test('restore: a macro that differs from the backup only in line endings is unchanged', async () => {
  const { device, dist } = scenario();
  const originalAlpha = device.store.get('Alpha').content;
  await withTmp(async tmp => {
    const dir = path.join(tmp, 'backup');
    assert.equal((await runCli(['--host', 'room', '--apply', '--only', 'Alpha', '--backup-dir', dir], { device, dist })).code, 0);
    const alpha = device.store.get('Alpha');
    device.store.set('Alpha', { ...alpha, content: originalAlpha.replace(/\n/g, '\r\n') });
    const dry = await runCli(['--host', 'room', '--restore', dir, '--only', 'Alpha'], { device, dist });
    assert.equal(dry.code, 0, dry.stderr);
    assert.match(dry.stdout, /unchanged\s+Alpha/);
  });
});

test('restore validates the manifest strictly', async () => {
  const { device, dist } = scenario();
  await withTmp(async tmp => {
    const dir = path.join(tmp, 'backup');
    assert.equal((await runCli(['--host', 'room', '--apply', '--only', 'Alpha', '--backup-dir', dir], { device, dist })).code, 0);
    const manifestFile = path.join(dir, 'manifest.json');
    const good = JSON.parse(await readFile(manifestFile, 'utf8'));
    const entry = good.macros[0];
    const variants = [
      { ...good, macros: [{ ...entry, name: 'Foreign', file: 'Foreign.js' }] },
      { ...good, macros: [{ ...entry, name: 'Alpha_Storage', file: 'Alpha_Storage.js' }] },
      { ...good, macros: [{ ...entry, file: '../Alpha.js' }] },
      { ...good, macros: [{ ...entry, sha256: 'z' }] },
      { ...good, macros: [{ ...entry, extra: 1 }] },
      { ...good, macros: [entry, entry] },
      { ...good, macros: [] },
      { ...good, version: 2 },
      { ...good, surplus: true },
      [],
      'text'
    ];
    for (const manifest of variants) {
      await writeFile(manifestFile, JSON.stringify(manifest));
      const writesBefore = device.writes.length;
      const result = await runCli(['--host', 'room', '--restore', dir, '--apply'], { device, dist });
      assert.equal(result.code, 1, JSON.stringify(manifest));
      assert.match(result.stderr, /invalid backup manifest/);
      assert.equal(device.writes.length, writesBefore);
    }
    //A tampered backup file no longer matches its hash
    await writeFile(manifestFile, JSON.stringify(good));
    await writeFile(path.join(dir, 'Alpha.js'), 'tampered');
    const tampered = await runCli(['--host', 'room', '--restore', dir, '--apply'], { device, dist });
    assert.equal(tampered.code, 1);
    assert.match(tampered.stderr, /does not match its SHA-256/);
  });
});

test('credentials and configuration values never appear in output, errors or backups', async () => {
  const dist = { Alpha: macroText('Alpha', { code: 'run(2);' }), Beta: macroText('Beta', { code: 'run(2);' }) };
  const device = fakeDevice({
    Alpha: { active: true, content: macroText('Alpha', { config: DEVICE_CONFIG }) },
    Beta: { active: false, content: macroText('Beta', { config: DEVICE_CONFIG }) }
  }, { failOn: ['Save', 'Beta'] });
  await withTmp(async tmp => {
    const dir = path.join(tmp, 'b');
    const dry = await runCli(['--host', 'room'], { device, dist });
    const failed = await runCli(['--host', 'room', '--apply', '--backup-dir', dir], { device, dist });
    assert.equal(failed.code, 1);
    assert.match(failed.stderr, /Saving Beta failed \(status Error: scripted failure Beta\)/);
    for (const result of [dry, failed]) {
      assert.ok(!result.all.includes(PASSWORD_MARKER));
      assert.ok(!result.all.includes(USER_MARKER));
      assert.ok(!result.all.includes(VALUE_MARKER));
    }
    //The backup holds the device copy, which is expected to contain its own settings, but never the credentials
    for (const file of await readdir(dir)) {
      assert.ok(!(await readFile(path.join(dir, file), 'utf8')).includes(PASSWORD_MARKER));
    }
  });
});

test('a failed read of the macro list is reported with the Reason only', async () => {
  const device = fakeDevice({}, { failOn: ['Get', undefined] });
  const result = await runCli(['--host', 'room'], { device, dist: { A: macroText('A') } });
  assert.equal(result.code, 1);
  assert.match(result.stderr, /Reading the macros failed/);
});

//---------------------------------------------------------------- review follow-up

test('NODE_TLS_REJECT_UNAUTHORIZED=0 is refused with exit 2 before anything is sent', async () => {
  const { device, dist } = scenario();
  const result = await runCli(['--host', 'room'], {
    device, dist, env: { ROOMOS_USER: USER_MARKER, ROOMOS_PASSWORD: PASSWORD_MARKER, NODE_TLS_REJECT_UNAUTHORIZED: '0' }
  });
  assert.equal(result.code, 2);
  assert.match(result.stderr, /NODE_TLS_REJECT_UNAUTHORIZED=0/);
  assert.equal(device.requests.length, 0);
});

test('create saves with Overwrite False, update with Overwrite True, never with Transpile', async () => {
  const { device, dist } = scenario();
  await withTmp(async tmp => {
    const result = await runCli(['--host', 'room', '--apply', '--only', 'Alpha,Beta', '--backup-dir', path.join(tmp, 'b')], { device, dist });
    assert.equal(result.code, 0, result.stderr);
  });
  assert.deepEqual(device.saves, [
    { name: 'Alpha', overwrite: 'True', transpile: 'False' },
    { name: 'Beta', overwrite: 'False', transpile: 'False' }
  ]);
});

test('create refused because the macro exists by now: failure with a hint, nothing claimed as written', async () => {
  const dist = { Beta: macroText('Beta') };
  const device = fakeDevice({}, {
    beforeRequest(verb, name, dev) {
      if (verb === 'Save') {
        dev.store.set('Beta', { active: false, content: 'someone was faster' });
      }
    }
  });
  const result = await runCli(['--host', 'room', '--apply'], { device, dist });
  assert.equal(result.code, 1);
  assert.match(result.stderr, /Saving Beta failed \(status Error: Macro already exists\); if Beta exists on the device by now, run the deploy again/);
  assert.ok(!/Possibly written/.test(result.stderr), 'the device refused, so it was not written');
  assert.equal(device.store.get('Beta').content, 'someone was faster');
});

test('update aborts before saving when the macro changed on the device since the plan', async () => {
  const { device, dist } = scenario();
  device.options.beforeRequest = (verb, name, dev) => {
    if (verb === 'Get' && name === 'Alpha') {
      dev.store.get('Alpha').content += '\n//edited by a second admin';
    }
  };
  await withTmp(async tmp => {
    const result = await runCli(['--host', 'room', '--apply', '--only', 'Alpha', '--backup-dir', path.join(tmp, 'b')], { device, dist });
    assert.equal(result.code, 1);
    assert.match(result.stderr, /Alpha changed on the device since the plan, run again/);
    assert.deepEqual(device.saves, []);
    assert.ok(!device.writeVerbs().includes('Restart'));
  });
});

test('Get of a macro the device lacks answers status Error and stops the run', async () => {
  const { device, dist } = scenario();
  device.options.beforeRequest = (verb, name, dev) => {
    if (verb === 'Get' && name === 'Alpha') {
      dev.store.delete('Alpha');
    }
  };
  await withTmp(async tmp => {
    const result = await runCli(['--host', 'room', '--apply', '--only', 'Alpha', '--backup-dir', path.join(tmp, 'b')], { device, dist });
    assert.equal(result.code, 1);
    assert.match(result.stderr, /Reading Alpha failed \(status Error: Macro not found\)/);
    assert.deepEqual(device.saves, []);
  });
});

test('a failure reports what is certain, what is unknown, the restart state and the way back', async () => {
  const dist = { A: macroText('A', { code: 'v2' }), B: macroText('B', { code: 'v2' }) };
  const make = options => fakeDevice({
    A: { active: true, content: macroText('A', { code: 'v1' }) }, B: { active: true, content: macroText('B', { code: 'v1' }) }
  }, options);
  await withTmp(async tmp => {
    const dir = path.join(tmp, 'my backup');
    const device = make({ throwOn: ['Save', 'B'] });
    const result = await runCli(['--host', 'room:8443', '--apply', '--backup-dir', dir], { device, dist });
    assert.equal(result.code, 1);
    assert.match(result.stderr, /Saved and verified: A\n/);
    assert.match(result.stderr, /Possibly written, state unknown: B/);
    assert.match(result.stderr, /The macro runtime was not restarted/);
    assert.ok(result.stderr.includes(`To go back: npm run deploy -- --host room:8443 --restore '${dir}'`));
    assert.match(result.stderr, /dry run; add --apply/);
    assert.ok(!/nothing was written|No request that changes/i.test(result.stderr));

    const restart = make({ throwOn: ['Restart', undefined] });
    const failedRestart = await runCli(['--host', 'room', '--apply', '--backup-dir', path.join(tmp, 'second')], { device: restart, dist });
    assert.equal(failedRestart.code, 1);
    assert.match(failedRestart.stderr, /Saved and verified: A, B/);
    assert.match(failedRestart.stderr, /may have restarted/);
    assert.ok(!/was not restarted/.test(failedRestart.stderr));
  });
});

test('before any change request the report says so', async () => {
  const device = fakeDevice({ Evil_Storage: { content: '/****\nEvil_Storage 1-0-0\n****/\nx' } });
  const err = [];
  const code = await createDeploy({
    transport: device.transport, names: ['Evil_Storage'], readDist: async () => '/****\nEvil_Storage 1-0-0\n****/\ny', out: () => {}, err: line => err.push(line)
  }).run({ host: 'x', port: 443, only: [], apply: true, activate: [], noRestart: false, freshConfig: [], timeoutMs: 1000, limitKb: 2048 });
  assert.equal(code, 1);
  assert.match(err.join('\n'), /No request that changes the device was sent/);
});

test('restore of a backup from another host is blocked unless --force-host', async () => {
  const { device, dist } = scenario();
  await withTmp(async tmp => {
    const dir = path.join(tmp, 'backup');
    assert.equal((await runCli(['--host', 'room', '--apply', '--only', 'Alpha', '--backup-dir', dir], { device, dist })).code, 0);
    const manifestFile = path.join(dir, 'manifest.json');
    const manifest = JSON.parse(await readFile(manifestFile, 'utf8'));
    manifest.host = 'other\u202e-room';
    await writeFile(manifestFile, JSON.stringify(manifest));
    const writesBefore = device.writes.length;
    const blocked = await runCli(['--host', 'room', '--restore', dir, '--apply'], { device, dist });
    assert.equal(blocked.code, 1);
    assert.match(blocked.stderr, /taken from other-room, this device is room; use --force-host/);
    assert.ok(!blocked.all.includes('\u202e'));
    assert.equal(device.writes.length, writesBefore);
    const forced = await runCli(['--host', 'room', '--restore', dir, '--apply', '--force-host', '--backup-dir', path.join(tmp, 'before')], { device, dist });
    assert.equal(forced.code, 0, forced.stderr);
    assert.match(forced.stderr, /WARNING: the backup was taken from other-room/);
  });
  assert.throws(() => parseArgs(['--host', 'x', '--force-host']), UsageError);
});

test('device-derived key names are one clean line: bidi and zero-width characters are dropped', async () => {
  assert.equal(oneLine('a\u202eb\u200bc\u2066d\nz\u0007'), 'abcd z');
  const dist = { Alpha: macroText('Alpha', { code: 'run(2);' }) };
  const config = DEVICE_CONFIG.replace("language: 'auto'", "language: 'auto',\n  'evil\\u202ekey': 1,\n  'zero\\u200bwidth': 2");
  const device = fakeDevice({ Alpha: { active: false, content: macroText('Alpha', { config }) } });
  const result = await runCli(['--host', 'room'], { device, dist });
  assert.equal(result.code, 0);
  assert.match(result.stdout, /keys the new default lacks: evilkey, zerowidth/);
  assert.ok(!/[\u202e\u200b]/.test(result.all));
});

test('backup directory: an existing one keeps its mode, one inside the repository outside deploy-backups/ is warned about', async () => {
  const dist = { A: macroText('A', { code: 'v2' }) };
  await withTmp(async tmp => {
    const dir = path.join(tmp, 'existing');
    await mkdir(dir, { mode: 0o755 });
    await chmod(dir, 0o755);
    const device = fakeDevice({ A: { active: false, content: macroText('A', { code: 'v1' }) } });
    const result = await runCli(['--host', 'room', '--apply', '--backup-dir', dir], { device, dist });
    assert.equal(result.code, 0, result.stderr);
    assert.equal((await stat(dir)).mode & 0o777, 0o755, 'not changed: this run did not create it');
    assert.equal((await stat(path.join(dir, 'A.js'))).mode & 0o777, 0o600);
    assert.ok(!/inside the repository/.test(result.stderr));
  });
  const repo = path.join(os.tmpdir(), 'some-repo');
  assert.match(backupDirWarning(path.join(repo, 'elsewhere', 'b'), repo), /inside the repository but not under deploy-backups\//);
  assert.match(backupDirWarning(repo, repo), /not gitignored/);
  assert.equal(backupDirWarning(path.join(repo, 'deploy-backups', 'room', 'x'), repo), undefined);
  assert.equal(backupDirWarning(path.join(os.tmpdir(), 'outside'), repo), undefined);
});

test('a backup directory that group or others can write to is refused for a backup and for a restore', async () => {
  const dist = { A: macroText('A', { code: 'v2' }) };
  await withTmp(async tmp => {
    for (const mode of [0o770, 0o707, 0o777]) {
      const dir = path.join(tmp, `open-${mode.toString(8)}`);
      await mkdir(dir);
      await chmod(dir, mode);
      const device = fakeDevice({ A: { active: false, content: macroText('A', { code: 'v1' }) } });
      const result = await runCli(['--host', 'room', '--apply', '--backup-dir', dir], { device, dist });
      assert.equal(result.code, 1, mode.toString(8));
      assert.match(result.stderr, /can be written by group or others/);
      assert.deepEqual(device.writes.filter(write => write.verb !== 'Get'), [], 'nothing is written to the device');
      assert.deepEqual(await readdir(dir), [], 'nothing is written to the directory');
      const restored = await runCli(['--host', 'room', '--restore', dir], { device, dist });
      assert.equal(restored.code, 1);
      assert.match(restored.stderr, /can be written by group or others/);
    }
  });
});

test('line endings of the device block are converted to the ones of dist, so an unchanged macro is unchanged', async () => {
  const lfDist = macroText('M', { config: DEVICE_CONFIG });
  const crlfBlock = DEVICE_CONFIG.replace(/\n/g, '\r\n');
  const crlfDevice = lfDist.replace(DEVICE_CONFIG + '\n', crlfBlock + '\r\n');
  assert.notEqual(crlfDevice, lfDist);
  assert.equal(mergeConfig('M', lfDist, crlfDevice).content, lfDist);
  const reverse = mergeConfig('M', lfDist.replace(/\n/g, '\r\n'), lfDist);
  assert.equal(reverse.content, lfDist.replace(/\n/g, '\r\n'));
  const device = fakeDevice({ M: { active: false, content: crlfDevice } });
  const result = await runCli(['--host', 'room'], { device, dist: { M: lfDist } });
  assert.equal(result.code, 0);
  assert.match(result.stdout, /unchanged\s+M/);
  const wholeCrlf = fakeDevice({ M: { active: false, content: lfDist.replace(/\n/g, '\r\n') } });
  assert.match((await runCli(['--host', 'room'], { device: wholeCrlf, dist: { M: lfDist } })).stdout, /unchanged\s+M/);
  //A block with mixed endings stays as it is
  const mixed = DEVICE_CONFIG.replace('\n', '\r\n');
  assert.equal(mergeConfig('M', lfDist, macroText('M', { config: mixed })).content, macroText('M', { config: mixed }));
});

test('storage limit: blocked only when the run increases the usage above it, else a warning', async () => {
  const big = 'x'.repeat(3000);
  const dist = { A: macroText('A', { code: `// ${'y'.repeat(100)}` }) };
  const over = () => fakeDevice({ A: { content: macroText('A', { code: `// ${big}` }) }, B: { content: 'b'.repeat(3000) } });
  const shrinks = await runCli(['--host', 'r', '--limit-kb', '3'], { device: over(), dist });
  assert.equal(shrinks.code, 0, shrinks.stderr);
  assert.match(shrinks.stdout, /WARNING: the macro storage \([\d.]+ KB\) is over the assumed limit of 3 KB .* does not increase it/);
  const grows = await runCli(['--host', 'r', '--limit-kb', '3'], { device: over(), dist: { A: macroText('A', { code: `// ${big}${big}` }) } });
  assert.equal(grows.code, 1);
  assert.match(grows.stderr, /over the assumed limit of 3 KB/);
});

test('readDist: only ENOENT means missing, other errors report their code', async () => {
  const device = fakeDevice({});
  const readDist = async name => {
    throw Object.assign(new Error(`secret path /x/${name}`), { code: name === 'A' ? 'ENOENT' : 'EACCES' });
  };
  const result = await runCli(['--host', 'r'], { device, dist: { A: '', B: '' }, readDist });
  assert.equal(result.code, 1);
  assert.match(result.stderr, /A: dist\/A.js is missing \(run npm run build\)/);
  assert.match(result.stderr, /B: dist\/B.js cannot be read \(EACCES\)/);
  assert.ok(!result.all.includes('secret path'));
});

test('a refused Activate is not reported as possibly activated; the saved macro stays reported', async () => {
  const dist = { A: macroText('A', { code: 'v2' }) };
  const device = fakeDevice({ A: { active: false, content: macroText('A', { code: 'v1' }) } }, { failOn: ['Activate', 'A'] });
  const result = await runCli(['--host', 'room', '--apply', '--activate', 'A'], { device, dist });
  assert.equal(result.code, 1);
  assert.match(result.stderr, /Stopped: /);
  assert.match(result.stderr, /Saved and verified: A\n/);
  assert.ok(!/Possibly activated/.test(result.stderr), 'the device refused, so it was not activated');
  assert.deepEqual(device.writeVerbs(), ['Save']);
  assert.ok(device.requests.some(xml => xml.includes('Activate')), 'the Activate request was sent and refused');
});

test('a --backup-dir that already holds a backup of the macro is not overwritten and the message says what to do', async () => {
  const dist = { A: macroText('A', { code: 'v2' }) };
  const old = () => fakeDevice({ A: { content: macroText('A', { code: 'v1' }) } });
  await withTmp(async tmp => {
    const dir = path.join(tmp, 'b');
    assert.equal((await runCli(['--host', 'room', '--apply', '--backup-dir', dir], { device: old(), dist })).code, 0);
    const device = old();
    const result = await runCli(['--host', 'room', '--apply', '--backup-dir', dir], { device, dist });
    assert.equal(result.code, 1);
    assert.match(result.stderr, /already holds a backup of A; use a new --backup-dir/);
    assert.ok(!/EEXIST/.test(result.stderr));
    assert.deepEqual(device.writeVerbs(), []);
  });
});

test('the way back of an IPv6 room names a --host that parseArgs accepts', async () => {
  const dist = { A: macroText('A', { code: 'v2' }) };
  const device = fakeDevice({ A: { content: macroText('A', { code: 'v1' }) } }, { throwOn: ['Save', 'A'] });
  await withTmp(async tmp => {
    const result = await runCli(['--host', '[::1]:8443', '--apply', '--backup-dir', path.join(tmp, 'b')], { devices: { '::1': device }, dist });
    assert.equal(result.code, 1);
    const hint = /To go back: npm run deploy -- --host '?(\S+?)'? --restore/.exec(result.stderr);
    assert.ok(hint, result.stderr);
    const options = parseArgs(['--host', hint[1]]);
    assert.deepEqual([options.host, options.port], ['::1', 8443]);
  });
});

test('a macro whose content cannot be sent as XML is blocked and nothing is written', async () => {
  const dist = { A: macroText('A', { code: 'v\u0001' }) };
  const device = fakeDevice({});
  const result = await runCli(['--host', 'room', '--apply'], { device, dist });
  assert.equal(result.code, 1);
  assert.match(result.stderr, /Blocked, nothing was written/);
  assert.deepEqual(device.writes, []);
});

test('a macro the device lists without its content is blocked, not backed up as an empty one', async () => {
  const device = fakeDevice({ Alpha: { content: macroText('Alpha', { code: 'old();' }), active: true } });
  const { send } = device;
  device.transport.send = async xml => (await send(xml)).replace(/<Content>[\s\S]*?<\/Content>/g, '');
  const result = await runCli(['--host', 'room', '--apply'], { device, dist: { Alpha: macroText('Alpha') } });
  assert.equal(result.code, 1);
  assert.match(result.stderr, /did not send its content/);
  assert.deepEqual(device.writes, []);
});

test('restore: a macro that was active and is not any more is named', async () => {
  await withTmp(async tmp => {
    const dir = path.join(tmp, 'backup');
    const dist = { Alpha: macroText('Alpha', { version: '2-0-0' }) };
    const device = fakeDevice({ Alpha: { content: macroText('Alpha'), active: true } });
    assert.equal((await runCli(['--host', 'room', '--apply', '--backup-dir', dir], { device, dist })).code, 0);
    device.store.get('Alpha').active = false;
    const plan = await runCli(['--host', 'room', '--restore', dir], { device, dist });
    assert.match(plan.all, /Alpha was active when the backup was made and is not active now/);
  });
});

test('the restore hint keeps the option that makes the certificate trusted', async () => {
  const dist = { Alpha: macroText('Alpha', { version: '2-0-0' }) };
  for (const [flags, wanted] of [[['--fingerprint', 'ab'.repeat(32)], `--host room --fingerprint ${'ab'.repeat(32)} --restore`], [['--ca', '/my ca.pem'], "--host room --ca '/my ca.pem' --restore"]]) {
    const device = fakeDevice({ Alpha: { content: macroText('Alpha') } }, { throwOn: ['Save', 'Alpha'] });
    const result = await runCli(['--host', 'room', '--apply', ...flags], { device, dist });
    assert.ok(result.stderr.includes(wanted), result.stderr);
  }
});
