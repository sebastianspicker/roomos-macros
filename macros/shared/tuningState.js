//The engine of a tuning panel: values of groups of settings (a camera), writes, baseline, reset, standby, looks
import xapi from 'xapi';
import { isPlainObject, hasOwn, sleep } from './xapi.js';
import { docUsable } from './capabilities.js';
import { normalize, readPath, stepValue } from './valueSpace.js';
import { createWriter } from './configWriter.js';

//groups: [{ id, settings }], a setting { key, kind: 'level' | 'toggle' | 'choice', path, space, read?, write? } (they replace Config
//get and set). storage: undefined keeps the baseline for this run only. onChange(id) after a value changed; messages: { standby(id,
//count), readFailed }. hooks (optional; ops [{ path, value, ahead? }]): pathsOf(setting) [{ path, space, read?, write? }] in read
//order, levelOps / entryOps(setting, value, valueOf), captureValue(setting, valueOf), resetOps(setting, baselineOf(path)),
//remembered(id, path) (a baseline value instead of the current one), skipBaseline(path) (true: its value says nothing now, no baseline is
//taken), beforeBaseline(), onHandChange(id, setting), onReset(id, count)
export function createTuningState({ groups, storage, log, timeoutMs, baselineKey, onChange, onWriteFailed, messages, hooks = {} }) {
  const pathsOf = hooks.pathsOf || ((setting) => [setting]);
  const levelOps = hooks.levelOps || ((setting, value) => [{ path: setting.path, value }]);
  const entryOps = hooks.entryOps || levelOps;
  const captureValue = hooks.captureValue || ((setting, valueOf) => valueOf(setting.path));
  const resetOps = hooks.resetOps || ((setting, baselineOf) => {
    const value = baselineOf(setting.path);
    return value === undefined ? [] : [{ path: setting.path, value }];
  });
  const call = (name, ...args) => (hooks[name] ? hooks[name](...args) : undefined);

  //path -> the value; a change is shown at once, the write follows
  const values = new Map();
  //path -> { space, owner, read, write }
  const entries = new Map();
  //group id -> { path: value } of the first start
  let baseline = {};
  //true after a baseline read failed (not NOT_FOUND): the baseline of this run holds current values, a reset reads it again first
  let baselineUnsure = false;

  function register(group) {
    for (const setting of group.settings) {
      for (const { path, space, read, write } of pathsOf(setting)) {
        entries.set(path, { space, owner: group.id, read, write });
      }
    }
  }
  groups.forEach(register);

  const valueOf = (path) => values.get(path);
  const groupOf = (id) => groups.find((group) => group.id === id);
  const settingOf = (id, key) => {
    const group = groupOf(id);
    return group ? group.settings.find((setting) => setting.key === key) : undefined;
  };
  const groupPaths = (group) => group.settings.reduce((list, setting) => list.concat(pathsOf(setting).map((entry) => entry.path)), []);

  function changed(id) {
    try {
      onChange(id);
    } catch (e) {
      log.error({ 'Error': e, 'Message': 'Showing a value failed', 'Associated_Function': 'changed()' });
    }
  }

  async function readOne(path) {
    try {
      const entry = entries.get(path);
      const value = normalize(entry.space, await readPath(path, timeoutMs, entry.read));
      if (value === undefined) {
        throw new Error('no value');
      }
      return value;
    } catch (e) {
      log.warn({ 'Error': e, 'Message': `"${path}" cannot be read`, 'Associated_Function': 'readOne()' });
      return undefined;
    }
  }

  //Reads one path again, unless a write of it waits (that value is newer). Resolves true when the value changed
  async function refreshPath(path) {
    const value = await readOne(path);
    if (value === undefined || writer.busy(path) || values.get(path) === value) {
      return false;
    }
    values.set(path, value);
    return true;
  }

  //Reads every value of the group again (one after the other)
  async function readGroup(id) {
    const group = groupOf(id);
    if (!group) {
      return;
    }
    let any = false;
    for (const path of groupPaths(group)) {
      any = await refreshPath(path) || any;
    }
    if (any) {
      changed(id);
    }
  }

  //A failed write: the device value is read again and shown
  function onFailure(path) {
    const id = entries.get(path).owner;
    try {
      onWriteFailed();
    } catch (e) {
      log.error({ 'Error': e, 'Message': 'Showing a failed write failed', 'Associated_Function': 'onFailure()' });
    }
    if (writer.busy(path)) {
      return;
    }
    //The value was never written: unknown until the read below gives it
    values.delete(path);
    refreshPath(path).then(() => changed(id), (e) => log.error({ 'Error': e, 'Message': `Reading "${path}" again failed`, 'Associated_Function': 'onFailure()' }));
  }

  const writer = createWriter({ log, onFailure, timeoutMs });

  //ops: [{ path, value, ahead }] in the order of the writes; a value the device has already is left out.
  //The value is changed here at once, so the next press starts from it (no read between press and write)
  function apply(id, ops) {
    let count = 0;
    for (const { path, value, ahead } of ops) {
      if (values.get(path) === value) {
        continue;
      }
      values.set(path, value);
      writer.enqueue(path, value, ahead, entries.has(path) ? entries.get(path).write : undefined);
      count++;
    }
    if (count > 0) {
      changed(id);
    }
    return count;
  }

  //*****[Changes]************************/
  //A press of a spinner (a level or a choice); a press beyond the limit changes nothing
  function step(id, key, direction) {
    const setting = settingOf(id, key);
    if (!setting || setting.kind === 'toggle') {
      return;
    }
    const current = values.get(setting.path);
    const next = stepValue(setting.space, current, direction);
    if (next === undefined) {
      log.info({ 'Message': `The value of "${setting.path}" is not known, it is read again` });
      readGroup(id).catch((e) => log.error({ 'Error': e, 'Message': messages.readFailed, 'Associated_Function': 'step()' }));
      return;
    }
    if (next === current) {
      return;
    }
    call('onHandChange', id, setting);
    apply(id, levelOps(setting, next, valueOf));
  }

  //A value of a toggle or a choice as it is
  function set(id, key, value) {
    const setting = settingOf(id, key);
    if (setting) {
      apply(id, [{ path: setting.path, value }]);
    }
  }

  //entries: [{ key, value }] that are valid for the group (checked by the macro). The values are read first, so only what differs is written
  async function applyEntries(id, list) {
    await readGroup(id);
    const ops = [];
    for (const { key, value } of list) {
      const setting = settingOf(id, key);
      if (setting) {
        call('onHandChange', id, setting);
        ops.push(...entryOps(setting, value, valueOf));
      }
    }
    return apply(id, ops);
  }

  //The values of the group for a look: { key: value }
  function capture(id) {
    const group = groupOf(id);
    const result = {};
    for (const setting of group ? group.settings : []) {
      const value = captureValue(setting, valueOf);
      if (value !== undefined) {
        result[setting.key] = value;
      }
    }
    return result;
  }

  //*****[Baseline and reset]*************/
  const baselineOf = (id, path) => (isPlainObject(baseline[id]) && hasOwn(baseline[id], path) ? normalize(entries.get(path).space, baseline[id][path]) : undefined);

  //The value of every path without one in the baseline is kept, also in the storage; a value that is kept already is never replaced,
  //and a path that cannot be read is taken at the next start
  async function captureBaseline(list = groups) {
    let stored = {};
    let canStore = Boolean(storage);
    if (storage) {
      try {
        const value = await storage.read(baselineKey);
        if (isPlainObject(value)) {
          stored = value;
        }
      } catch (e) {
        if (!e || e.code !== 'NOT_FOUND') {
          canStore = false;
          baselineUnsure = true;
          log.error({ 'Error': e, 'Message': 'The baseline cannot be read from the storage, the current values are used for this run', 'Associated_Function': 'captureBaseline()' });
        }
      }
    }
    await mergeBaseline(stored, canStore, list);
  }

  async function mergeBaseline(stored, canStore, list = groups) {
    let added = 0;
    const next = { ...baseline, ...stored };
    for (const group of list) {
      //The baseline of this run seeds it (after a failed read: the startup values); stored values win
      const kept = isPlainObject(stored[group.id]) ? stored[group.id] : {};
      const own = { ...baseline[group.id], ...kept };
      for (const path of groupPaths(group)) {
        const remembered = call('remembered', group.id, path);
        if (!hasOwn(own, path) && !call('skipBaseline', path) && (remembered !== undefined || values.has(path))) {
          own[path] = remembered !== undefined ? remembered : values.get(path);
        }
        if (hasOwn(own, path) && !hasOwn(kept, path)) {
          added++;
        }
      }
      next[group.id] = own;
    }
    baseline = next;
    if (added > 0 && canStore) {
      try {
        await storage.write(baselineKey, next);
        log.info({ 'Message': `${added} values were added to the baseline` });
      } catch (e) {
        log.error({ 'Error': e, 'Message': 'The baseline could not be stored, it is used for this run', 'Associated_Function': 'captureBaseline()' });
      }
    }
  }

  //After a failed read at the start: reads the stored baseline again. Resolves false when that fails again
  async function settleBaseline() {
    if (!baselineUnsure) {
      return true;
    }
    let stored = {};
    try {
      const value = await storage.read(baselineKey);
      if (isPlainObject(value)) {
        stored = value;
      }
    } catch (e) {
      if (!e || e.code !== 'NOT_FOUND') {
        log.error({ 'Error': e, 'Message': 'The baseline cannot be read from the storage again', 'Associated_Function': 'settleBaseline()' });
        return false;
      }
    }
    baselineUnsure = false;
    await mergeBaseline(stored, true);
    return true;
  }

  //Back to the baseline of the group; only values that differ are written. Resolves the number of writes, undefined when
  //the baseline is unsure and cannot be read (nothing is written)
  async function reset(id) {
    const group = groupOf(id);
    if (!group) {
      return 0;
    }
    if (!await settleBaseline()) {
      return undefined;
    }
    await readGroup(id);
    const ops = [];
    for (const setting of group.settings) {
      ops.push(...resetOps(setting, (path) => baselineOf(id, path)));
    }
    const count = apply(id, ops);
    call('onReset', id, count);
    return count;
  }

  //*****[Standby]************************/
  let standby;
  let standbyRun = Promise.resolve();

  //Going into standby resets every group that differs from its baseline, one after the other
  function onStandby(value) {
    const previous = standby;
    standby = value;
    if (value !== 'Standby' || previous === 'Standby') {
      return;
    }
    standbyRun = standbyRun.then(async () => {
      for (const group of groups) {
        const count = await reset(group.id);
        if (count === undefined) {
          log.warn({ 'Message': 'The reset on standby is skipped: the baseline cannot be read', 'Associated_Function': 'onStandby()' });
        } else if (count > 0) {
          log.info({ 'Message': messages.standby(group.id, count) });
        }
      }
    }).catch((e) => log.error({ 'Error': e, 'Message': 'The reset on standby failed', 'Associated_Function': 'onStandby()' }));
  }

  //*****[Start]**************************/
  //Reads every value and keeps the baseline
  async function start() {
    for (const group of groups) {
      await readGroup(group.id);
    }
    await call('beforeBaseline');
    await captureBaseline();
  }

  //A group that appeared after the start (a camera that was connected late). Resolves when its values and its baseline are known
  //beforeBaseline as in the hooks, for this group only
  async function addGroup(group, beforeBaseline = () => {}) {
    register(group);
    groups.push(group);
    await readGroup(group.id);
    await beforeBaseline();
    await captureBaseline([group]);
  }

  return { start, addGroup, readGroup, apply, step, set, applyEntries, capture, reset, onStandby, settingOf, baselineOf, value: valueOf };
}

//*****[User looks]*********************/
//count slots under <key>.u<slot>, none without storage. get(slot): the values or undefined; save(slot, values) resolves true when stored
export function createUserLooks({ storage, count, log, key }) {
  const slots = storage ? count : 0;
  const saved = {};

  async function load() {
    for (let slot = 1; slot <= slots; slot++) {
      try {
        const value = await storage.read(`${key}.u${slot}`);
        if (isPlainObject(value)) {
          saved[slot] = value;
        }
      } catch (e) {
        if (!e || e.code !== 'NOT_FOUND') {
          log.warn({ 'Error': e, 'Message': `Look ${slot} cannot be read from the storage`, 'Associated_Function': 'load()' });
        }
      }
    }
  }

  async function save(slot, values) {
    try {
      await storage.write(`${key}.u${slot}`, values);
      saved[slot] = values;
      return true;
    } catch (e) {
      log.error({ 'Error': e, 'Message': `Look ${slot} could not be stored`, 'Associated_Function': 'save()' });
      return false;
    }
  }

  return { slots, load, save, get: (slot) => (hasOwn(saved, slot) ? saved[slot] : undefined) };
}

//Waits for xapi.doc to answer (every retryMs, at most retryMax times); without it a missing setting cannot be told from a failed lookup.
//what: 'camera' or 'audio'
export async function waitForDoc({ log, name, what, retryMs, retryMax }) {
  for (let attempt = 0; ; attempt++) {
    if (await docUsable()) {
      return true;
    }
    if (typeof xapi.doc !== 'function') {
      log.warn({ 'Message': `xapi.doc is not available, so the ${what} settings cannot be looked up; ${name} stops until the next start, the panel of an earlier start is kept`, 'Associated_Function': 'waitForDoc()' });
      return false;
    }
    if (attempt >= retryMax) {
      log.warn({ 'Message': `xapi.doc still does not answer after ${retryMax} tries, ${name} stops until the next start`, 'Associated_Function': 'waitForDoc()' });
      return false;
    }
    log.warn({ 'Message': `xapi.doc does not answer, so the ${what} settings cannot be looked up; the panel of an earlier start is kept, they are looked up again in ${retryMs / 60000} minutes`, 'Associated_Function': 'waitForDoc()' });
    await sleep(retryMs);
  }
}
