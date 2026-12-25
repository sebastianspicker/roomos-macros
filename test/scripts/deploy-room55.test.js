// scripts/deploy-room55.sh with a stand-in for node: scripts/deploy.js is never run, its arguments and room settings are recorded.
// The settings file, the room settings and the temporary files are in a temp directory
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { makeTempDir, removeTempDir } from '../support/tmp.js';

const SCRIPT = path.resolve(import.meta.dirname, '../../scripts/deploy-room55.sh');
const hasBash = process.platform !== 'win32' && spawnSync('bash', ['--version']).status === 0;
const PIN = '4711';

// Records every call of scripts/deploy.js (one JSON line: arguments, room settings, password) and runs everything else with the real node
const STUB = `#!/bin/sh
if [ "$1" = scripts/deploy.js ]; then
  exec "$REAL_NODE" "$RECORDER" "$@"
fi
exec "$REAL_NODE" "$@"
`;
const RECORDER = `
const fs = require('node:fs');
const args = process.argv.slice(3);
const at = args.indexOf('--room-config');
const settings = at < 0 ? undefined : JSON.parse(fs.readFileSync(args[at + 1], 'utf8'));
fs.appendFileSync(process.env.RECORD, JSON.stringify({ args, settings, password: process.env.ROOMOS_PASSWORD }) + '\\n');
`;

// run(args, { env: lines of the settings file, rooms: the room settings (a text is written as it is), input, vars })
function withScript(fn) {
  const dir = makeTempDir('deploy-room55');
  try {
    const bin = path.join(dir, 'bin');
    mkdirSync(bin);
    writeFileSync(path.join(bin, 'node'), STUB, { mode: 0o755 });
    writeFileSync(path.join(dir, 'recorder.cjs'), RECORDER);
    const run = (args, { env = '', rooms, input = 'yes\n', vars = {} } = {}) => {
      const record = path.join(dir, `calls-${readdirSync(dir).length}.jsonl`);
      const roomFile = path.join(dir, 'rooms.json');
      if (rooms !== undefined) writeFileSync(roomFile, typeof rooms === 'string' ? rooms : JSON.stringify(rooms));
      writeFileSync(path.join(dir, 'room.env'), `HOST=room.invalid\nROOM_CONFIG=${rooms === undefined ? '' : roomFile}\n${env}`);
      const result = spawnSync('bash', [SCRIPT, ...args], {
        encoding: 'utf8', input,
        env: {
          PATH: `${bin}:${process.env.PATH}`, TMPDIR: dir, HOME: dir, REAL_NODE: process.execPath, RECORDER: path.join(dir, 'recorder.cjs'),
          RECORD: record, ROOM55_ENV: path.join(dir, 'room.env'), ROOMOS_USER: 'admin', ROOMOS_PASSWORD: 'secret', ...vars
        }
      });
      const calls = existsSync(record) ? readFileSync(record, 'utf8').trim().split('\n').map(line => JSON.parse(line)) : [];
      return { code: result.status, out: result.stdout, err: result.stderr, calls, left: readdirSync(dir).filter(name => name.startsWith('room55-settings')) };
    };
    fn(run);
  } finally {
    removeTempDir(dir);
  }
}

const it = (name, fn) => test(name, { skip: !hasBash && 'bash is not installed' }, () => withScript(fn));

it('a step plans first, asks, and applies the same macros after a yes', run => {
  const { code, calls, left } = run(['macros', 'Soft_Mute, Room_Reset'], { rooms: { Soft_Mute: { location: 'HomeScreen' }, Join_Zoom: { sipDomain: 'x.example' } } });
  assert.equal(code, 0);
  assert.equal(calls.length, 2);
  for (const call of calls) {
    assert.equal(call.args[call.args.indexOf('--only') + 1], 'Soft_Mute,Room_Reset');
    assert.deepEqual(call.settings, { Soft_Mute: { location: 'HomeScreen' } }, 'only the settings of this step');
  }
  assert.deepEqual(calls.map(call => call.args.includes('--apply')), [false, true]);
  assert.deepEqual(left, [], 'the copy of the settings is removed');
});

it('any answer but yes writes nothing', run => {
  for (const input of ['no\n', 'y\n', '']) {
    const { code, calls } = run(['zoom'], { input });
    assert.equal(code, 1);
    assert.deepEqual(calls.map(call => call.args.includes('--apply')), [false]);
  }
});

it('--apply among the options is refused by every step, before anything is called', run => {
  for (const args of [['plan', '--', '--apply'], ['usb', '--', '--strict', '--apply'], ['restore', '.', '--', '--apply']]) {
    const { code, err, calls } = run(args);
    assert.equal(code, 1, args.join(' '));
    assert.match(err, /leave out --apply/);
    assert.deepEqual(calls, []);
  }
});

it('room settings are never left out without a word: missing file, no JSON object, misspelt macro', run => {
  const missing = run(['macros', 'Soft_Mute'], { env: 'ROOM_CONFIG=/does/not/exist.json\n' });
  assert.match(missing.err, /does not exist/);
  const broken = run(['macros', 'Soft_Mute'], { rooms: '[1]' });
  assert.match(broken.err, /could not be read as one JSON object/);
  const misspelt = run(['macros', 'Soft_Mute'], { rooms: { Soft_Mut: { pin: PIN } } });
  assert.match(misspelt.err, /"Soft_Mut"/);
  for (const result of [missing, broken, misspelt]) {
    assert.equal(result.code, 1);
    assert.deepEqual(result.calls, []);
    assert.ok(!(result.out + result.err).includes(PIN), 'no value in the output');
    assert.deepEqual(result.left, []);
  }
  const none = run(['plan']);
  assert.equal(none.code, 0, 'an empty ROOM_CONFIG means no settings');
  assert.equal(none.calls[0].settings, undefined);
});

it('blanks in EXTRA_MACROS are dropped', run => {
  const { calls } = run(['plan'], { env: 'EXTRA_MACROS=Soft_Mute, Room_Reset\n', rooms: { Room_Reset: { debounceSeconds: 5 } } });
  assert.match(calls[0].args[calls[0].args.indexOf('--only') + 1], /,Soft_Mute,Room_Reset$/);
  assert.deepEqual(calls[0].settings, { Room_Reset: { debounceSeconds: 5 } });
  assert.ok(!calls[0].args.includes('--apply'));
});

it('arguments a step does not take stop it', run => {
  for (const args of [['plan', 'Soft_Mute'], ['usb', '--strict'], ['macros', 'Soft_Mute', 'Room_Reset'], ['check', '--', '--strict']]) {
    const { code, err, calls } = run(args);
    assert.equal(code, 1, args.join(' '));
    assert.match(err, /unexpected argument|takes no options/);
    assert.deepEqual(calls, []);
  }
  assert.equal(run(['nonsense']).code, 1);
  assert.equal(run([]).code, 2);
});

it('a password keeps its blanks, and no password is an error', run => {
  const typed = run(['plan'], { vars: { ROOMOS_PASSWORD: '' }, input: '  a b \n' });
  assert.equal(typed.calls[0].password, '  a b ');
  const none = run(['plan'], { vars: { ROOMOS_PASSWORD: '' }, input: '' });
  assert.equal(none.code, 1);
  assert.match(none.err, /no password given/);
});
