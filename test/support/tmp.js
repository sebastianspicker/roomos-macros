// The only place in test/ that deletes a directory. A test makes its temp directory with makeTempDir() and removes it with
// removeTempDir(), which refuses anything that is not such a directory: directly in the OS temp dir, with the test prefix.
// An allowlist of disposable locations, never "anything outside X" (the repository, its parent, ~ and / are all outside).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const TEST_TMP_PREFIX = 'roomos-test-';

// The directories that makeTempDir() made in this process: only these can be removed, so a path that merely looks right
// (a leftover or a directory that somebody else made in the temp dir) is never deleted
const created = new Set();

// A new directory <tmpdir>/roomos-test-<label>-XXXXXX
export function makeTempDir(label) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `${TEST_TMP_PREFIX}${label}-`));
  created.add(dir);
  return dir;
}

// The decision, with no side effect: true only for a path that is directly in the OS temp dir (symlinks resolved) and whose
// name starts with the test prefix followed by more characters, that is not a symlink itself and that is in `known` (by default
// the directories that makeTempDir() made in this process; a test of the guard passes its own Set)
export function isDisposableTempDir(dir, tmpdir = os.tmpdir(), known = created) {
  if (!(known instanceof Set) || !known.has(dir)) return false;
  //A path with '..' or '.' parts is refused: after a symlink the OS resolves '..' physically, not the way path.resolve() does
  if (typeof dir !== 'string' || !path.isAbsolute(dir) || path.resolve(dir) !== dir) return false;
  const resolved = dir;
  const name = path.basename(resolved);
  if (!name.startsWith(TEST_TMP_PREFIX) || name.length === TEST_TMP_PREFIX.length) return false;
  try {
    if (fs.realpathSync(path.dirname(resolved)) !== fs.realpathSync(tmpdir)) return false;
    return !fs.lstatSync(resolved, { throwIfNoEntry: false })?.isSymbolicLink();
  } catch {
    return false;
  }
}

// `remove` and `known` are injectable so that a test of the guard never reaches a real delete
export function removeTempDir(dir, { remove = (target) => fs.rmSync(target, { recursive: true, force: true }), known = created } = {}) {
  if (!isDisposableTempDir(dir, os.tmpdir(), known)) {
    throw new Error(`refusing to remove ${String(dir)}: not a ${TEST_TMP_PREFIX} directory made by makeTempDir() in this process`);
  }
  remove(dir);
  known.delete(dir);
}
