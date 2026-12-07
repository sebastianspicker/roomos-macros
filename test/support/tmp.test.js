// The guard of removeTempDir() as a pure decision. The delete is injected: no test here deletes anything that is not a directory
// it made with makeTempDir(), and no path outside the temp dir is ever handed to a real delete.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TEST_TMP_PREFIX, isDisposableTempDir, makeTempDir, removeTempDir } from './tmp.js';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

test('the guard accepts only a test-prefixed directory directly in the temp dir', () => {
  const tmp = os.tmpdir();
  const good = path.join(tmp, `${TEST_TMP_PREFIX}x-abc123`);
  assert.equal(isDisposableTempDir(good, tmp, new Set([good])), true);
  const refused = [
    repo, path.dirname(repo), path.join(repo, 'deploy-backups'), path.join(repo, `${TEST_TMP_PREFIX}x-abc123`),
    os.homedir(), path.dirname(os.homedir()), path.parse(repo).root, tmp, path.dirname(tmp),
    path.join(tmp, 'other-abc123'), path.join(tmp, 'sub', `${TEST_TMP_PREFIX}x-abc123`), path.join(tmp, TEST_TMP_PREFIX),
    `${path.join(tmp, `${TEST_TMP_PREFIX}x-abc123`)}${path.sep}..`, path.join(tmp, `${TEST_TMP_PREFIX}x-abc123`, '..'),
    'relative-dir', `${TEST_TMP_PREFIX}x-abc123`, '', undefined, null, 42,
    // Not normalised: behind a symlink in the temp dir the OS resolves '..' physically, so this could name a directory elsewhere
    `${tmp}${path.sep}some-link${path.sep}..${path.sep}${TEST_TMP_PREFIX}x-abc123`,
    `${tmp}${path.sep}.${path.sep}${TEST_TMP_PREFIX}x-abc123`, `${path.join(tmp, `${TEST_TMP_PREFIX}x-abc123`)}${path.sep}`
  ];
  //even if somebody listed them: the shape rules still apply
  for (const dir of refused) {
    assert.equal(isDisposableTempDir(dir, tmp, new Set([...refused, good])), false, String(dir));
  }
});

test('the guard accepts only a directory that makeTempDir() made in this process', () => {
  const tmp = os.tmpdir();
  const lookalike = path.join(tmp, `${TEST_TMP_PREFIX}x-abc123`);
  assert.equal(isDisposableTempDir(lookalike, tmp, new Set()), false, 'right shape, but nobody made it here');
  assert.equal(isDisposableTempDir(lookalike, tmp, new Set([lookalike])), true);
  assert.equal(isDisposableTempDir(lookalike, tmp, undefined), false, 'not in the default set of this process');
  assert.equal(isDisposableTempDir(lookalike, tmp, [lookalike]), false, 'a Set is required');
  const removed = [];
  assert.throws(() => removeTempDir(lookalike, { remove: dir => removed.push(dir) }), /refusing to remove/);
  assert.deepEqual(removed, []);
  const known = new Set([lookalike]);
  removeTempDir(lookalike, { remove: dir => removed.push(dir), known });
  assert.deepEqual(removed, [lookalike]);
  assert.equal(known.has(lookalike), false, 'removed once');
});

test('the guard compares real paths and does not trust a prefix alone', () => {
  // Another "tmp dir": a path with the right name below a directory that is not the given temp dir
  const inRepo = path.join(repo, `${TEST_TMP_PREFIX}x-abc123`);
  const nested = path.join(repo, 'test', `${TEST_TMP_PREFIX}x-abc123`);
  assert.equal(isDisposableTempDir(nested, repo, new Set([nested])), false);
  assert.equal(isDisposableTempDir(inRepo, repo, new Set([inRepo])), true, 'the same rule with that directory as the allowlist');
});

test('removeTempDir calls the delete only for an accepted path', () => {
  const removed = [];
  const accepted = path.join(os.tmpdir(), `${TEST_TMP_PREFIX}guard-abc123`);
  const known = new Set([accepted]);
  const remove = dir => removed.push(dir);
  for (const dir of [repo, path.dirname(repo), os.homedir(), path.parse(repo).root, os.tmpdir(), path.join(repo, 'deploy-backups')]) {
    assert.throws(() => removeTempDir(dir, { remove, known }), /refusing to remove/, dir);
  }
  assert.deepEqual(removed, [], 'the delete was never reached');
  removeTempDir(accepted, { remove, known });
  assert.deepEqual(removed, [accepted]);
});

test('makeTempDir makes a directory the guard accepts, and removeTempDir removes exactly that one', () => {
  const dir = makeTempDir('selftest');
  assert.equal(isDisposableTempDir(dir), true);
  assert.ok(path.basename(dir).startsWith(`${TEST_TMP_PREFIX}selftest-`));
  assert.ok(fs.statSync(dir).isDirectory());
  removeTempDir(dir);
  assert.equal(fs.existsSync(dir), false);
});
