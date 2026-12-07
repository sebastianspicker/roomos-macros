// Argument parsing (scripts/deploy/args.js) and the names the deploy script may touch (scripts/deploy/names.js)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { main } from '../../../scripts/deploy.js';
import { parseArgs, parseHost, USAGE, UsageError } from '../../../scripts/deploy/args.js';
import { isProtectedName } from '../../../scripts/deploy/names.js';
import { safeSegment } from '../../../scripts/deploy/backup.js';
import { PROFILES } from '../../../scripts/simulator/devices/index.js';
// Importing the loader registers the hook that resolves 'xapi' to the mock; the shared module is imported afterwards
import '../../../scripts/simulator/loader.js';
import { PASSWORD_MARKER } from './fake-device.js';

const { isStorageName } = await import('../../../macros/shared/macros.js');

test('arguments: valid forms', () => {
  const options = parseArgs(['--host', 'room.example.com:8443', '--only', 'Soft_Mute,Scheduler', '--apply', '--activate=Soft_Mute',
    '--no-restart', '--fresh-config', 'Scheduler', '--fingerprint', 'AA:bb:' + 'cc'.repeat(30), '--timeout-ms', '5000']);
  assert.equal(options.host, 'room.example.com');
  assert.equal(options.port, 8443);
  assert.deepEqual(options.only, ['Soft_Mute', 'Scheduler']);
  assert.equal(options.apply, true);
  assert.equal(options.noRestart, true);
  assert.deepEqual(options.activate, ['Soft_Mute']);
  assert.equal(options.fingerprint, 'aabb' + 'cc'.repeat(30));
  assert.equal(options.timeoutMs, 5000);
  assert.equal(parseArgs(['--host', '10.0.0.5']).port, 443);
  assert.equal(parseArgs(['--host', '[::1]:444']).host, '::1');
  assert.equal(parseArgs(['--host', 'x']).apply, false);
});

test('arguments: errors are usage errors that never echo the value of an unknown flag', () => {
  const bad = [
    [], ['--host'], ['--host', 'https://x'], ['--host', 'x/y'], ['--host', 'x:70000'], ['--host', 'x', '--bogus'],
    ['--host', 'x', '--password=' + PASSWORD_MARKER], ['--host', 'x', PASSWORD_MARKER], ['--host', 'x', '--only', 'Nope'],
    ['--host', 'x', '--only', 'Soft_Mute', '--activate', 'Scheduler'], ['--host', 'x', '--activate', 'Soft_Mute_Storage'],
    ['--host', 'x', '--activate', 'Memory_Storage'], ['--host', 'x', '--fingerprint', 'abc'], ['--host', 'x', '--timeout-ms', '0'],
    ['--host', 'x', '--fingerprint', 'aa'.repeat(32), '--ca', 'f.pem'], ['--host', 'x', '--insecure'], ['--host', 'x', '--apply=1'],
    ['--host', 'x', '--restore', 'd', '--activate', 'Soft_Mute'], ['--host', 'x', '--print-fingerprint', '--apply'],
    ['--host', 'x', '--host', 'y']
  ];
  for (const argv of bad) {
    assert.throws(() => parseArgs(argv), error => {
      assert.ok(error instanceof UsageError, argv.join(' '));
      assert.ok(!error.message.includes(PASSWORD_MARKER));
      return true;
    }, argv.join(' '));
  }
});

test('arguments: --host and --hosts exclude each other, the new options are validated', () => {
  const options = parseArgs(['--hosts', 'rooms.json', '--room-config', 'r.json', '--profile', 'boardPro', '--strict', '--apply', '--continue']);
  assert.equal(options.hostsFile, 'rooms.json');
  assert.equal(options.roomConfigFile, 'r.json');
  assert.equal(options.profile, 'boardPro');
  assert.equal(options.strict, true);
  assert.equal(options.preflight, true);
  assert.equal(parseArgs(['--host', 'x']).profile, 'room55');
  assert.equal(parseArgs(['--host', 'x', '--no-preflight']).preflight, false);
  const bad = [
    ['--host', 'x', '--hosts', 'f.json'], ['--hosts', 'f.json', '--fingerprint', 'aa'.repeat(32)], ['--hosts', 'f.json', '--restore', 'd'],
    ['--host', 'x', '--profile', 'nope'], ['--host', 'x', '--strict', '--no-preflight'], ['--host', 'x', '--apply', '--continue'],
    ['--hosts', 'f.json', '--continue'], ['--host', 'x', '--restore', 'd', '--room-config', 'r.json']
  ];
  for (const argv of bad) {
    assert.throws(() => parseArgs(argv), UsageError, argv.join(' '));
  }
});

test('--profile accepts every profile of the simulator, rejects others with exit code 2, and the usage names them all', async () => {
  for (const profile of Object.keys(PROFILES)) {
    assert.equal(parseArgs(['--host', 'x', '--profile', profile]).profile, profile);
    assert.ok(USAGE.includes(profile), profile);
  }
  assert.throws(() => parseArgs(['--host', 'x', '--profile', 'nope']), UsageError);
  let stderr = '';
  const code = await main(['--host', 'x', '--profile', 'nope'], { stdout: { write() {} }, stderr: { write: text => { stderr += text; } } });
  assert.equal(code, 2);
  assert.match(stderr, /--profile must be one of /);
});

test('hosts: a bracketed host needs a colon; dot-only path segments are made safe', () => {
  assert.equal(parseHost('Room1.Example.COM:8443').host, 'room1.example.com');
  assert.equal(parseHost('[FE80::A]').host, 'FE80::A');
  assert.throws(() => parseHost('[abc]'), UsageError);
  assert.throws(() => parseHost('[1.2.3.4]'), UsageError);
  assert.equal(parseHost('[::1]:8443').host, '::1');
  assert.equal(safeSegment('..'), '__');
  assert.equal(safeSegment('.'), '_');
  assert.equal(safeSegment('a.b'), 'a.b');
  assert.equal(safeSegment('a/b'), 'a_b');
});

test('the deploy script and the Macro_Manager helper agree on which names are storage macros', () => {
  for (const name of ['Soft_Mute_Storage', 'Memory_Storage', 'Soft_Mute', 'Storage', 'X_Storage_2', 'My_Storage', 'memory_storage']) {
    assert.equal(isProtectedName(name), isStorageName(name), name);
  }
});
