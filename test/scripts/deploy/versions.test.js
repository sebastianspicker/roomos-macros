import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { withTmp, fakeDevice, runCli, macroText, DEVICE_CONFIG } from './fake-device.js';

//A deployable file whose line 2 is the banner "<Name> <version>"
const withVersion = (name, version, options) => macroText(name, { ...options, version });
const writes = device => device.writes.filter(write => write.verb !== 'Get');

function scenario({ deviceVersion, repoVersion }) {
  const dist = {
    Alpha: withVersion('Alpha', repoVersion, { code: 'run(2);' }),
    Beta: withVersion('Beta', '1-0-0'),
    Gamma: withVersion('Gamma', '1-0-0'),
    Delta: macroText('Delta', { code: 'run(2);', version: null })
  };
  const device = fakeDevice({
    Alpha: { active: true, content: deviceVersion ? withVersion('Alpha', deviceVersion, { code: 'run(1);' }) : macroText('Alpha', { code: 'run(1);', version: null }) },
    Gamma: { active: false, content: dist.Gamma },
    Delta: { active: false, content: withVersion('Delta', '3-0-0', { code: 'run(1);' }) }
  });
  return { dist, device };
}

test('the plan shows device and repo version, "new" and "unknown"', async () => {
  const { device, dist } = scenario({ deviceVersion: '1-0-0', repoVersion: '1-1-0' });
  const result = await runCli(['--host', 'room', '--allow-downgrade'], { device, dist });
  assert.match(result.stdout, /update\s+Alpha .*\(device 1-0-0 -> repo 1-1-0\)/);
  assert.match(result.stdout, /create\s+Beta .*\(new, repo 1-0-0\)/);
  assert.match(result.stdout, /unchanged\s+Gamma .*\(device 1-0-0 -> repo 1-0-0\)/);
  assert.match(result.stdout, /update\s+Delta .*\(device 3-0-0 -> repo unknown\)/, 'the repo file has no banner');
  assert.doesNotMatch(result.all, /DOWNGRADE/);
  const lost = scenario({ deviceVersion: undefined, repoVersion: '1-1-0' });
  const second = await runCli(['--host', 'room', '--only', 'Alpha', '--allow-downgrade'], lost);
  assert.match(second.stdout, /update\s+Alpha .*\(device unknown -> repo 1-1-0\)/);
});

test('a downgrade (repo older than the device) blocks the macro, numeric per part; --allow-downgrade makes it a warning line', async () => {
  const { device, dist } = scenario({ deviceVersion: '1-10-0', repoVersion: '1-9-0' });
  const result = await runCli(['--host', 'room', '--only', 'Alpha'], { device, dist });
  assert.equal(result.code, 1, 'a downgrade blocks');
  assert.match(result.stdout, /blocked\s+Alpha\s+.*DOWNGRADE, dist\/ has 1-9-0 but the device has 1-10-0.*--allow-downgrade/);
  assert.deepEqual(writes(device), []);
  const allowed = await runCli(['--host', 'room', '--only', 'Alpha', '--allow-downgrade'], { device, dist });
  assert.equal(allowed.code, 0, 'with --allow-downgrade it is a warning');
  assert.match(allowed.stdout, /WARNING: Alpha: DOWNGRADE, dist\/ has 1-9-0 but the device has 1-10-0/);
  assert.match(allowed.stdout, /\(device 1-10-0 -> repo 1-9-0\)/);
  assert.deepEqual(writes(device), []);
  //a newer repo, an equal version and an unknown one do not warn
  for (const [deviceVersion, repoVersion] of [['1-9-0', '1-10-0'], ['1-0-0', '1-0-0'], [undefined, '1-0-0']]) {
    const other = scenario({ deviceVersion, repoVersion });
    const same = await runCli(['--host', 'room', '--only', 'Alpha'], other);
    assert.doesNotMatch(same.all, /DOWNGRADE/, `${deviceVersion} -> ${repoVersion}`);
  }
});

test('an update whose version is unknown on either side is blocked unless --allow-downgrade', async () => {
  const cases = [['1-0-0', undefined, 'device unknown'], [undefined, '1-1-0', 'dist/ has unknown']];
  for (const [deviceVersion, repoVersion, expected] of cases) {
    const { device, dist } = scenario({ deviceVersion: deviceVersion ?? undefined, repoVersion: repoVersion ?? '1-0-0' });
    if (repoVersion === undefined) {
      dist.Alpha = macroText('Alpha', { code: 'run(2);', version: null });
    }
    const result = await runCli(['--host', 'room', '--only', 'Alpha'], { device, dist });
    assert.equal(result.code, 1, expected);
    assert.match(result.stdout, /blocked\s+Alpha\s+.*version unknown.*--allow-downgrade/, expected);
    assert.deepEqual(writes(device), []);
    const allowed = await runCli(['--host', 'room', '--only', 'Alpha', '--allow-downgrade'], { device, dist });
    assert.equal(allowed.code, 0, expected);
    assert.match(allowed.stdout, /WARNING: Alpha: version unknown/);
  }
  //a new macro and an unchanged one have nothing to compare and are not blocked
  const { device, dist } = scenario({ deviceVersion: '1-0-0', repoVersion: '1-1-0' });
  const plan = await runCli(['--host', 'room', '--only', 'Beta,Gamma'], { device, dist });
  assert.equal(plan.code, 0);
});

test('--apply writes nothing for a downgrade; with --allow-downgrade it sends what it always sent', async () => {
  await withTmp(async tmp => {
    const { device, dist } = scenario({ deviceVersion: '2-0-0', repoVersion: '1-0-0' });
    const refused = await runCli(['--host', 'room', '--only', 'Alpha', '--apply', '--backup-dir', path.join(tmp, 'a')], { device, dist });
    assert.equal(refused.code, 1);
    assert.deepEqual(writes(device), []);
    const result = await runCli(['--host', 'room', '--only', 'Alpha', '--apply', '--allow-downgrade', '--backup-dir', path.join(tmp, 'b')], { device, dist });
    assert.equal(result.code, 0);
    assert.match(result.all, /DOWNGRADE/);
    assert.deepEqual(writes(device).map(write => write.verb), ['Save', 'Restart']);
    assert.equal(device.contents().Alpha, dist.Alpha);
  });
});

test('the version display does not leak anything but the version of the content', async () => {
  const dist = { Alpha: withVersion('Alpha', '1-0-0', { code: 'run(2);' }) };
  const device = fakeDevice({
    Alpha: { active: false, content: macroText('Alpha', { code: 'SECRET-IN-CODE', version: null }).replace('/* Alpha banner */', '/****\nAlpha 1-0-0 SECRET-IN-BANNER\n****/') }
  });
  const result = await runCli(['--host', 'room', '--allow-downgrade'], { device, dist });
  assert.doesNotMatch(result.all, /SECRET/);
  assert.match(result.stdout, /\(device unknown -> repo 1-0-0\)/);
});

test('an edit outside the settings with the same version is replaced with a warning; other settings give none', async () => {
  const dist = { Alpha: macroText('Alpha') };
  const edited = fakeDevice({ Alpha: { content: macroText('Alpha', { config: DEVICE_CONFIG, code: 'run(2);' }) } });
  const plan = await runCli(['--host', 'room'], { device: edited, dist });
  assert.equal(plan.code, 0);
  assert.match(plan.stdout, /Alpha: the device has the same version 1-0-0 with other code outside the settings/);
  const older = fakeDevice({ Alpha: { content: macroText('Alpha', { config: DEVICE_CONFIG, version: '0-9-0' }) } });
  assert.doesNotMatch((await runCli(['--host', 'room'], { device: older, dist })).stdout, /with other code/);
});
