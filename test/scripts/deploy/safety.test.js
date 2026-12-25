//Safety checks of scripts/deploy.js: dist/ must be current, credentials leave the environment, the TLS verify flag is explicit,
//room values cannot carry configuration markers, --strict blocks what the preflight cannot check, the room list of --hosts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { main, verifyDist } from '../../../scripts/deploy.js';
import { UsageError } from '../../../scripts/deploy/args.js';
import { connectTls } from '../../../scripts/deploy/transport.js';
import { applyRoomSettings } from '../../../scripts/deploy/configMerge.js';
import { parseRoomConfig } from '../../../scripts/deploy/rooms.js';
import { createDeploy } from '../../../scripts/deploy/engine.js';
import { withTmp, fakeDevice, runCli, capture, macroText, withBackupDir, distIsCurrent, USER_MARKER, PASSWORD_MARKER } from './fake-device.js';

test('dist/ out of date: nothing is sent to the device and the run fails', async () => {
  const device = fakeDevice({});
  const dist = { Alpha: macroText('Alpha') };
  const result = await runCli(['--host', 'room', '--apply'], { device, dist, verifyDist: () => 'dist/Alpha.js is out of date' });
  assert.equal(result.code, 1);
  assert.match(result.stderr, /dist\/ does not match the sources, nothing was sent to a device/);
  assert.match(result.stderr, /dist\/Alpha\.js is out of date/);
  assert.equal(device.requests.length, 0);
  //a restore does not use dist/
  const restore = await runCli(['--host', 'room', '--restore', 'no-such-backup'], { device, dist, verifyDist: () => 'stale' });
  assert.doesNotMatch(restore.stderr, /does not match the sources/);
});

test('verifyDist runs build.js --check in a child process with an environment of its own, without credentials', () => {
  const calls = [];
  const spawn = (command, args, options) => {
    calls.push({ command, args, options });
    return { status: 0, stderr: '' };
  };
  const saved = { user: process.env.ROOMOS_USER, password: process.env.ROOMOS_PASSWORD };
  process.env.ROOMOS_USER = USER_MARKER;
  process.env.ROOMOS_PASSWORD = PASSWORD_MARKER;
  try {
    assert.equal(verifyDist({ spawn }), undefined);
  } finally {
    for (const [key, value] of [['ROOMOS_USER', saved.user], ['ROOMOS_PASSWORD', saved.password]]) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  }
  assert.equal(calls.length, 1);
  assert.equal(calls[0].command, process.execPath);
  assert.deepEqual(calls[0].args.map(arg => path.basename(arg)), ['build.js', '--check']);
  assert.deepEqual(Object.keys(calls[0].options.env), ['PATH']);
  assert.ok(!JSON.stringify(calls[0].options).includes(PASSWORD_MARKER));
  const failed = verifyDist({ spawn: () => ({ status: 1, stderr: 'dist/A.js is out of date\nRun npm run build\n' }) });
  assert.match(failed, /dist\/A\.js is out of date\nRun npm run build/);
  assert.match(verifyDist({ spawn: () => ({ error: new Error('spawn failed'), status: null }) }), /could not be run/);
});

test('ROOMOS_USER and ROOMOS_PASSWORD are taken out of the environment once they are read', async () => {
  const env = { ROOMOS_USER: USER_MARKER, ROOMOS_PASSWORD: PASSWORD_MARKER, OTHER: 'kept' };
  const device = fakeDevice({});
  const io = capture();
  let seen;
  const code = await main(withBackupDir(['--host', 'room', '--no-preflight', '--only', 'Alpha']), {
    env, stdin: { isTTY: false }, stdout: io.stdout, stderr: io.stderr, names: ['Alpha'], readDist: async () => macroText('Alpha'),
    verifyDist: () => {
      seen = { ...env };
    },
    createTransport: options => {
      assert.equal(options.user, USER_MARKER, 'the transport still gets the credentials');
      return device.transport;
    }
  });
  assert.equal(code, 0, io.err());
  assert.deepEqual(Object.keys(env), ['OTHER']);
  assert.deepEqual(Object.keys(seen), ['OTHER'], 'already gone when dist/ is checked');
});

test('connectTls needs an explicit verify, before anything is opened', () => {
  for (const verify of [undefined, 'yes', 1, null]) {
    assert.throws(() => connectTls({ host: '127.0.0.1', port: 1, timeoutMs: 100, verify }), TypeError);
  }
  assert.throws(() => connectTls({ host: '127.0.0.1', port: 1, timeoutMs: 100 }), /explicit verify/);
});

test('--print-fingerprint reminds to compare the fingerprint out of band', async () => {
  const io = capture();
  const code = await main(['--host', 'x', '--print-fingerprint'], {
    env: {}, stdout: io.stdout, stderr: io.stderr, readCertificate: async () => ({ fingerprint: 'AA:BB', commonName: 'room' })
  });
  assert.equal(code, 0);
  assert.match(io.out(), /Verify this fingerprint out of band .*device web interface.* before you use it with --fingerprint\./);
});

test('--hosts --apply lists the rooms (name, host, pinned) before the credentials are used', async () => {
  await withTmp(async tmp => {
    const file = path.join(tmp, 'rooms.json');
    await writeFile(file, JSON.stringify([
      { name: 'Pinned room', host: 'a.example.com', fingerprint: 'aa'.repeat(32) }, { name: 'Open room', host: 'b.example.com:8443' }
    ]));
    const io = capture();
    //No credentials and no terminal: the run ends right after the list
    const code = await main(['--hosts', file, '--apply'], {
      env: {}, stdin: { isTTY: false }, stdout: io.stdout, stderr: io.stderr, verifyDist: distIsCurrent,
      createTransport: () => assert.fail('no transport before the credentials')
    });
    assert.equal(code, 2);
    assert.match(io.out(), /--apply will write to 2 rooms/);
    assert.match(io.out(), /Pinned room {2}a\.example\.com {2}pinned: yes\n/);
    assert.match(io.out(), /Open room {2}b\.example\.com:8443 {2}pinned: no\n/);
    //a dry run does not need the list
    const dry = capture();
    await main(['--hosts', file], { env: {}, stdin: { isTTY: false }, stdout: dry.stdout, stderr: dry.stderr, verifyDist: distIsCurrent });
    assert.doesNotMatch(dry.out(), /will write to/);
  });
});

test('room values with a configuration marker are refused when the file is read and again when they are applied', () => {
  for (const value of ['x //[Alpha Configuration End]', { nested: ['[Alpha Configuration Start]'] }]) {
    assert.throws(() => parseRoomConfig({ Alpha: { pin: value } }, 'room.json'), error => error instanceof UsageError && /Alpha: the value of pin contains a configuration marker/.test(error.message));
    const applied = applyRoomSettings('Alpha', macroText('Alpha'), { pin: value });
    assert.match(applied.blocked ?? '', /the value of pin contains a configuration marker/);
    assert.equal(applied.content, undefined);
  }
  //the same words without the closing bracket are plain text
  const fine = applyRoomSettings('Alpha', macroText('Alpha'), { pin: 'Configuration End' });
  assert.equal(fine.blocked, undefined);
  assert.match(fine.content, /pin: "Configuration End"/);
});

test('--strict blocks a macro when the preflight itself fails (the "not checkable" of the catch branch)', async () => {
  //The default block of dist/ cannot be parsed: with --fresh-config nothing but the preflight reads it, and the preflight throws
  const dist = { Alpha: macroText('Alpha', { config: 'const config = {', code: 'run(2);' }) };
  const run = async strict => {
    const device = fakeDevice({ Alpha: { content: macroText('Alpha', { code: 'run(1);' }) } });
    const io = capture();
    const deploy = createDeploy({ transport: device.transport, readDist: async name => dist[name], names: ['Alpha'], out: line => io.stdout.write(`${line}\n`), err: line => io.stderr.write(`${line}\n`) });
    const result = await deploy.runRoom({
      host: 'room', port: 443, only: [], apply: true, activate: [], noRestart: false, freshConfig: ['Alpha'], timeoutMs: 1000, limitKb: 2048,
      backupDir: withBackupDir([])[1], preflight: true, strict, profile: 'room55'
    });
    return { result, device, out: io.out() };
  };
  const loose = await run(false);
  assert.match(loose.out, /\(preflight: not checkable\)/);
  assert.equal(loose.result.code, 0, loose.out);
  assert.equal(loose.device.contents().Alpha, dist.Alpha);
  const strict = await run(true);
  assert.match(strict.out, /blocked\s+Alpha\s+.*cannot be checked by the preflight \(--strict\)/);
  assert.equal(strict.result.code, 1);
  assert.deepEqual(strict.device.writes, []);
});

test('the question for the user stays on the screen: nothing clears the line after it', async () => {
  const { PassThrough } = await import('node:stream');
  const stdin = Object.assign(new PassThrough(), { isTTY: true });
  const io = capture();
  const device = fakeDevice({});
  const done = main(['--host', 'room', '--no-preflight'], {
    env: {}, stdin, stdout: io.stdout, stderr: io.stderr, names: [], verifyDist: () => undefined, createTransport: () => device.transport
  });
  await new Promise(resolve => setImmediate(resolve));
  const clear = String.fromCharCode(27) + '[0J';
  assert.ok(io.out().includes('User: '));
  assert.ok(io.out().lastIndexOf(clear) < io.out().lastIndexOf('User: '), 'the text comes after the clear');
  stdin.write('admin\n');
  await new Promise(resolve => setTimeout(resolve, 20));
  stdin.write('TOP-SECRET\n');
  await done;
  assert.ok(io.out().includes('Password: '));
  assert.ok(!io.all().includes('TOP-SECRET'), 'the password is not shown');
});
