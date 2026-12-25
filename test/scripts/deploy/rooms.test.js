//Several rooms (--hosts) and room settings (--room-config) of scripts/deploy.js, against the in-memory fake device
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { applyRoomSettings, configKeys } from '../../../scripts/deploy/configMerge.js';
import { main } from '../../../scripts/deploy.js';
import { withTmp, fakeDevice, runCli, capture, macroText, PASSWORD_MARKER } from './fake-device.js';

const SECRET = 'SECRET-PIN-7391';
const write = (dir, name, value) => writeFile(path.join(dir, name), typeof value === 'string' ? value : JSON.stringify(value));

test('the hosts file is read strictly', async () => {
  const { device, dist } = scenario2();
  await withTmp(async tmp => {
    const room = { name: 'A', host: 'a.example.com' };
    const bad = [
      '{', '{}', [], [1], [{ name: 'A' }], [{ host: 'a' }], [{ ...room, extra: 1 }], [{ ...room, name: '' }], [{ ...room, host: 'https://a' }],
      [room, room], [room, { name: 'B', host: 'a.example.com' }], [room, { name: 'B', host: 'A.Example.com' }],[{ ...room, fingerprint: 'abc' }],
      [{ ...room, fingerprint: 'aa'.repeat(32), ca: 'ca.pem' }], [{ ...room, roomConfig: 5 }], [{ ...room, roomConfig: { Alpha: 5 } }],
      [{ ...room, roomConfig: { Alpha: { 'a..b': 1 } } }], [{ ...room, roomConfig: 'missing.json' }], [{ ...room, roomConfig: { Alpha_Storage: {} } }]
    ];
    for (const [index, content] of bad.entries()) {
      const file = path.join(tmp, `bad${index}.json`);
      await write(tmp, `bad${index}.json`, content);
      const result = await runCli(['--hosts', file], { device, dist });
      assert.equal(result.code, 2, JSON.stringify(content));
      assert.match(result.stderr, /Usage: node scripts\/deploy.js/);
    }
    assert.equal(device.requests.length, 0);
    const missing = await runCli(['--hosts', path.join(tmp, 'nope.json')], { device, dist });
    assert.equal(missing.code, 2);
  });
});

test('a hosts file with a UTF-8 byte order mark is read', async () => {
  const { device, dist } = scenario2();
  await withTmp(async tmp => {
    await write(tmp, 'rooms.json', `\uFEFF${JSON.stringify([{ name: 'A', host: 'a.example.com' }])}`);
    const result = await runCli(['--hosts', path.join(tmp, 'rooms.json')], { devices: { 'a.example.com': device }, dist });
    assert.equal(result.code, 0, result.stderr);
  });
});

function scenario2() {
  const dist = { Alpha: macroText('Alpha', { code: 'run(2);' }), Beta: macroText('Beta') };
  const device = fakeDevice({ Alpha: { active: false, content: macroText('Alpha', { code: 'run(1);' }) } });
  return { dist, device };
}

test('several rooms: planned one after the other, one summary table, credentials asked once', async () => {
  await withTmp(async tmp => {
    const { dist } = scenario2();
    const a = fakeDevice({ Alpha: { content: macroText('Alpha', { code: 'run(1);' }) } });
    const b = fakeDevice({ Alpha: { content: dist.Alpha }, Beta: { content: macroText('Beta', { code: 'old();' }) } });
    await write(tmp, 'rooms.json', [{ name: 'Room A', host: 'a.example.com' }, { name: 'Room B', host: 'b.example.com:8443' }]);
    const asked = [];
    const result = await runCli(['--hosts', path.join(tmp, 'rooms.json')], {
      devices: { 'a.example.com': a, 'b.example.com': b }, dist, env: {}, stdin: { isTTY: true },
      prompt: async question => {
        asked.push(question);
        return PASSWORD_MARKER;
      }
    });
    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(asked, ['User: ', 'Password: ']);
    assert.ok(!result.all.includes(PASSWORD_MARKER));
    assert.ok(result.stdout.indexOf('== Room Room A (a.example.com) ==') < result.stdout.indexOf('== Room Room B (b.example.com:8443) =='));
    assert.match(result.stdout, /Summary of the rooms:\n\s+Room\s+create\s+update\s+unchanged\s+blocked\s+restart\s+plan\n\s+Room A\s+1\s+1\s+0\s+0\s+no\s+planned\n\s+Room B\s+0\s+1\s+1\s+0\s+no\s+planned/);
    assert.deepEqual(a.writes.filter(w => w.verb !== 'Get'), []);
  });
});

test('--apply goes room by room and stops at the first failing room unless --continue', async () => {
  await withTmp(async tmp => {
    const { dist } = scenario2();
    const make = failOn => fakeDevice({ Alpha: { content: macroText('Alpha', { code: 'run(1);' }) } }, { failOn });
    await write(tmp, 'rooms.json', [{ name: 'One', host: 'one' }, { name: 'Two', host: 'two' }, { name: 'Three', host: 'three' }]);
    const file = path.join(tmp, 'rooms.json');
    const run = async (extra, devices) => runCli(['--hosts', file, '--apply', '--only', 'Alpha', '--backup-dir', path.join(tmp, `b${extra.length}`), ...extra], { devices, dist, now: () => new Date('2026-10-22T10:11:12.000Z') });

    let devices = { one: make(), two: make(['Save', 'Alpha']), three: make() };
    const stopped = await run([], devices);
    assert.equal(stopped.code, 1);
    assert.match(stopped.stdout, /Rooms done: One\n/);
    assert.match(stopped.stdout, /Rooms failed: Two/);
    assert.match(stopped.stdout, /Rooms not run: Three \(stopped at the first failing room; --continue goes on\)/);
    assert.equal(devices.three.requests.length, 0);
    assert.match(devices.one.store.get('Alpha').content, /run\(2\)/);

    devices = { one: make(), two: make(['Save', 'Alpha']), three: make() };
    const goon = await run(['--continue'], devices);
    assert.equal(goon.code, 1);
    assert.match(goon.stdout, /Rooms done: One, Three\n/);
    assert.match(goon.stdout, /Rooms failed: Two/);
    assert.ok(!/Rooms not run/.test(goon.stdout));
    assert.match(devices.three.store.get('Alpha').content, /run\(2\)/);
    //One backup directory per room: DIR/<host>/<time>/ like the default path
    assert.match(await readFile(path.join(tmp, 'b1', 'one', '2026-10-22T10-11-12.000Z', 'manifest.json'), 'utf8'), /"host": "one"/);
  });
});

const ROOM_CONFIG = `const config = {
  // comment
  pin: '',
  reboot: {
    enabled: false,
    days: 'daily'
  },
  texts: { en: { title: 'Hello' } },
  language: 'auto'
};`;

test('room settings are set into the config block by source range, key names only', async () => {
  const text = macroText('Alpha', { config: ROOM_CONFIG });
  const dist = { Alpha: text };
  await withTmp(async tmp => {
    await write(tmp, 'room.json', { Alpha: { pin: SECRET, 'reboot.days': ['mon', 'tue'], 'reboot.enabled': true, 'texts.en': { title: 'Hi', extra: null } } });
    const room = path.join(tmp, 'room.json');
    const plan = await runCli(['--host', 'room', '--room-config', room, '--only', 'Alpha'], { device: fakeDevice({ Alpha: { content: text } }), dist });
    assert.equal(plan.code, 0, plan.stderr);
    assert.match(plan.stdout, /update\s+Alpha/);
    assert.match(plan.stdout, /\(room settings: pin, reboot\.days, reboot\.enabled, texts\.en\)/);
    assert.ok(!plan.all.includes(SECRET));

    const target = fakeDevice({ Alpha: { content: text } });
    const applied = await runCli(['--host', 'room', '--room-config', room, '--only', 'Alpha', '--apply', '--backup-dir', path.join(tmp, 'b')], { device: target, dist });
    assert.equal(applied.code, 0, applied.stderr);
    assert.ok(!applied.all.includes(SECRET));
    const saved = target.store.get('Alpha').content;
    assert.match(saved, /pin: "SECRET-PIN-7391",/);
    assert.match(saved, /days: \[\n {6}"mon",\n {6}"tue"\n {4}\]/);
    assert.match(saved, /enabled: true,/);
    assert.match(saved, /texts: \{ en: \{\n {4}"title": "Hi",\n {4}"extra": null\n {2}\} \},/);
    assert.match(saved, /language: 'auto'\n\};/, 'the rest of the block is untouched');
    configKeys(saved.slice(saved.indexOf('const config'), saved.indexOf('//[Alpha Configuration End')));

    //The second run finds the device as it should be
    const again = await runCli(['--host', 'room', '--room-config', room, '--only', 'Alpha'], { device: target, dist });
    assert.match(again.stdout, /unchanged\s+Alpha/);
    //A value that differs from the one on the device is a change although the code is the same
    await write(tmp, 'other.json', { Alpha: { pin: 'other' } });
    const changed = await runCli(['--host', 'room', '--room-config', path.join(tmp, 'other.json'), '--only', 'Alpha'], { device: target, dist });
    assert.match(changed.stdout, /update\s+Alpha/);
  });
});

test('room settings: unknown key, macro outside the selection, overlap and a macro without a block are blocked by name', async () => {
  const text = macroText('Alpha', { config: ROOM_CONFIG });
  const dist = { Alpha: text, Beta: macroText('Beta', { config: ROOM_CONFIG }), Plain: 'code()\n' };
  await withTmp(async tmp => {
    const cases = [
      [{ Alpha: { 'reboot.dayz': SECRET } }, /Alpha.*unknown key reboot\.dayz/],
      [{ Alpha: { reboot: {}, 'reboot.days': SECRET } }, /reboot\.days lies inside reboot/],
      [{ Beta: { pin: SECRET } }, /room settings for Beta \(pin\): the macro is not in the selection/],
      [{ Plain: { pin: SECRET } }, /Plain.*no configuration block/]
    ];
    for (const [config, pattern] of cases) {
      await write(tmp, 'room.json', config);
      const device = fakeDevice({ Alpha: { content: text }, Plain: { content: 'code()\n' } });
      const result = await runCli(['--host', 'room', '--room-config', path.join(tmp, 'room.json'), '--only', 'Alpha,Plain', '--apply', '--backup-dir', path.join(tmp, 'b')], { device, dist });
      assert.equal(result.code, 1, JSON.stringify(config));
      assert.match(result.stderr, pattern);
      assert.ok(!result.all.includes(SECRET));
      assert.deepEqual(device.writes.filter(w => w.verb !== 'Get'), [], 'nothing is written while something is blocked');
    }
    await write(tmp, 'bad.json', `{ "Alpha": { "pin": ${SECRET} } }`);
    const invalid = await runCli(['--host', 'room', '--room-config', path.join(tmp, 'bad.json')], { device: fakeDevice(), dist });
    assert.equal(invalid.code, 2);
    assert.ok(!invalid.all.includes(SECRET));
  });
});

test('room settings: CRLF blocks and non-ASCII text keep a valid file; the hosts file can carry settings per room', async () => {
  const crlf = macroText('Alpha', { config: ROOM_CONFIG.replace("language: 'auto'", "language: 'äö€'") }).replace(/\n/g, '\r\n');
  const result = applyRoomSettings('Alpha', crlf, { 'reboot.days': ['x'], language: 'ß' });
  assert.ok(result.content, result.blocked);
  assert.ok(!/(?<!\r)\n/.test(result.content), 'line endings stay CRLF');
  assert.match(result.content, /language: "ß"/);
  await withTmp(async tmp => {
    await write(tmp, 'a.json', { Alpha: { pin: SECRET } });
    await write(tmp, 'rooms.json', [{ name: 'A', host: 'a', roomConfig: 'a.json' }, { name: 'B', host: 'b', roomConfig: { Alpha: { pin: 'inline' } } }]);
    const text = macroText('Alpha', { config: ROOM_CONFIG });
    const a = fakeDevice({ Alpha: { content: text } });
    const b = fakeDevice({ Alpha: { content: text } });
    const run = await runCli(['--hosts', path.join(tmp, 'rooms.json'), '--only', 'Alpha', '--apply', '--backup-dir', path.join(tmp, 'b')], { devices: { a, b }, dist: { Alpha: text } });
    assert.equal(run.code, 0, run.stderr);
    assert.match(a.store.get('Alpha').content, new RegExp(`pin: "${SECRET}"`));
    assert.match(b.store.get('Alpha').content, /pin: "inline"/);
    assert.ok(!run.all.includes(SECRET));
  });
});

test('summary: partial and blocked rooms are told apart, an exception before the room still gives a summary', async () => {
  await withTmp(async tmp => {
    const dist = { Alpha: macroText('Alpha', { code: 'run(2);' }), Beta: macroText('Beta', { code: 'run(2);' }) };
    const old = name => macroText(name, { code: 'run(1);' });
    await write(tmp, 'rooms.json', [{ name: 'Half', host: 'half' }, { name: 'Bad', host: 'bad' }, { name: 'Gone', host: 'gone' }]);
    const devices = {
      half: fakeDevice({ Alpha: { content: old('Alpha') }, Beta: { content: old('Beta') } }, { failOn: ['Save', 'Beta'] }),
      bad: fakeDevice({ Alpha: { content: 'just code' }, Beta: { content: old('Beta') } })
    };
    const result = await runCli(['--hosts', path.join(tmp, 'rooms.json'), '--apply', '--continue', '--backup-dir', path.join(tmp, 'b')], { devices, dist });
    assert.equal(result.code, 1);
    assert.match(result.stdout, /Half .*partial \(1 of 2 written\)/);
    assert.match(result.stdout, /Bad .*blocked\n/);
    assert.match(result.stdout, /Gone .*failed\n/);
    assert.match(result.stdout, /Summary of the rooms:/);
  });
});

test('room settings: a value for a parent key that lacks keys is blocked at once, a complete one is not', async () => {
  const text = macroText('Alpha');
  const lacks = applyRoomSettings('Alpha', text, { reboot: { enabled: true } });
  assert.match(lacks.blocked, /the new value of reboot lacks reboot\.days/);
  const complete = applyRoomSettings('Alpha', text, { reboot: { enabled: true, days: 'weekdays' } });
  assert.equal(complete.blocked, undefined);
  assert.match(complete.content, /"enabled": true/);
});

test('--print-fingerprint goes on after a room that is down, names it and exits 1', async () => {
  await withTmp(async tmp => {
    const file = path.join(tmp, 'rooms.json');
    await writeFile(file, JSON.stringify([{ name: 'Room A', host: 'a' }, { name: 'Room B', host: 'b' }]));
    const io = capture();
    const code = await main(['--hosts', file, '--print-fingerprint'], {
      env: {}, stdout: io.stdout, stderr: io.stderr,
      readCertificate: async ({ host }) => {
        if (host === 'a') throw new Error('connection refused');
        return { fingerprint: 'AB', commonName: 'room-b' };
      }
    });
    assert.equal(code, 1);
    assert.match(io.err(), /Room A \(a\): connection refused/);
    assert.match(io.out(), /Room B \(b\):\n {2}SHA-256 fingerprint: AB/);
  });
});

test('room settings: an entry of a free map may go, a key of the default may not', async () => {
  const dist = macroText('Alpha', { config: `const config = {\n  labels: {},\n  texts: { en: {}, de: {} },\n  reboot: { enabled: false, days: 'daily' }\n};` });
  const set = (settings, content = dist) => applyRoomSettings('Alpha', content, settings, dist);
  const first = set({ labels: { 1: 'Podium', 2: 'Audience' }, 'texts.en': { a: 'x' } });
  assert.equal(first.blocked, undefined);
  const second = set({ labels: { 1: 'Podium' }, texts: { en: {}, de: {} } }, first.content);
  assert.equal(second.blocked, undefined);
  assert.ok(!second.content.includes('Audience'));
  assert.match(set({ texts: { en: {} } }, first.content).blocked, /lacks texts\.de/);
  assert.match(set({ reboot: { enabled: true } }, first.content).blocked, /lacks reboot\.days/);
});
