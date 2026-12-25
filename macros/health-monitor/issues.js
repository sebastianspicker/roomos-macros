//The open issues of the checks and the alerts about them. An issue is alerted once, when it has been open for its grace time
//and the startup grace is over; the same key is not alerted again within the cooldown. The open issues are kept in the storage,
//so a restart of the macro neither alerts them again nor forgets them
import { isPlainObject, hasOwn } from '../shared/xapi.js';
import { config } from './config.js';
import { STATE_KEY, MAX_SLEEP_MS, MAX_OPEN_SHOWN } from './constants.js';

const MAX_OPEN = 50;
const MAX_LAST_ALERTS = 200;
const MAX_HELD = 20;

//A stored issue that has the shape this module wrote, or undefined
function readIssue(value) {
  const ok = isPlainObject(value) && typeof value.kind === 'string' && typeof value.code === 'string' && isPlainObject(value.vars)
    && typeof value.severity === 'string' && Number.isFinite(value.since) && Number.isFinite(value.graceMs)
    && typeof value.alerted === 'boolean' && typeof value.alertEnd === 'boolean';
  return ok ? value : undefined;
}

//A held alert that has the shape this module wrote, or undefined
function readHeld(value) {
  const ok = isPlainObject(value) && typeof value.key === 'string' && typeof value.kind === 'string' && typeof value.code === 'string'
    && isPlainObject(value.vars) && typeof value.severity === 'string' && typeof value.resolved === 'boolean';
  return ok ? value : undefined;
}

const rankOf = (issue) => (Number.isFinite(issue.rank) ? issue.rank : (issue.severity === 'error' ? 2 : 1));

//An issue: { kind, code, vars, severity, graceMs, alertEnd, since, alerted }. code selects the texts (texts.js), vars fill them,
//alertEnd says whether the end of the issue is alerted as well
export function createIssues({ storage, delivery, i18n, log }) {
  const t = i18n.t;
  const startupEnd = Date.now() + config.startupGraceSeconds * 1000;
  const issues = new Map();
  //key -> when it was alerted last (ms)
  const lastAlert = new Map();
  //Alerts held back by the startup grace
  //(kept in the storage, so a restart in the grace does not lose them)
  let held = [];
  //Alerts on their way (issue or held item -> alert): stored as alerted, or dropped from held, only once sent
  const firing = new Map();
  let released = false;
  //The startup grace ends by its timer, not by the clock: the clock may be corrected meanwhile
  let graceOver = config.startupGraceSeconds <= 0;
  let timer;
  //Alerts are sent one after another
  let sending = Promise.resolve();
  //At most one write runs, and one more is pending when something changed meanwhile
  let writing;
  let dirty = false;
  let writeWarned = false;
  let capWarned = false;
  let heldWarned = false;
  //load() failed: read once more before the first write, so the write does not replace what is stored
  let unread = false;
  //The kinds keepKinds was given (undefined before: all)
  let kept;

  const cooldownMs = () => config.cooldownMinutes * 60000;
  const inStartup = () => !graceOver;

  //A time in the future (the clock was set back) counts as now, else an alert would wait until the clock is there again
  function clampTimes(now) {
    for (const [key, time] of lastAlert) {
      if (time > now) {
        lastAlert.set(key, now);
      }
    }
    for (const issue of issues.values()) {
      issue.since = Math.min(issue.since, now);
    }
  }

  //*****[Storage]************************/
  //Only the alerts of the last cooldown matter, and at most MAX_LAST_ALERTS of them
  function pruneAlerts() {
    const now = Date.now();
    for (const [key, time] of [...lastAlert]) {
      if (!(now - Math.min(time, now) < cooldownMs())) {
        lastAlert.delete(key);
      }
    }
    const surplus = lastAlert.size - MAX_LAST_ALERTS;
    if (surplus > 0) {
      [...lastAlert].sort((a, b) => a[1] - b[1]).slice(0, surplus).forEach(([key]) => lastAlert.delete(key));
    }
  }

  function snapshot() {
    pruneAlerts();
    const alerts = Object.fromEntries(lastAlert);
    //The cooldown of an alert on its way is stored once it is sent
    for (const item of firing.values()) {
      if (!item.resolved) {
        delete alerts[item.key];
      }
    }
    return { issues: Object.fromEntries(issues), lastAlert: alerts, held };
  }

  async function drain() {
    try {
      if (unread) {
        unread = false;
        await reread();
      }
      while (dirty) {
        dirty = false;
        await storage.write(STATE_KEY, snapshot());
      }
    } catch (e) {
      if (!writeWarned) {
        writeWarned = true;
        log.warn({ 'Error': e, 'Message': 'The open issues could not be stored, they are kept in memory only', 'Associated_Function': 'persist()' });
      }
    } finally {
      writing = undefined;
    }
  }

  function persist() {
    dirty = true;
    if (!writing) {
      writing = drain();
    }
    return writing;
  }

  //Adds the stored state to what is in memory: no key twice, the later alert time wins
  function merge(stored) {
    const now = Date.now();
    for (const [key, value] of Object.entries(isPlainObject(stored.issues) ? stored.issues : {})) {
      if (readIssue(value) && (!kept || kept.includes(value.kind)) && !issues.has(key) && issues.size < MAX_OPEN) {
        //A start in the future (the clock was set back) would delay the alert
        issues.set(key, { ...value, since: Math.min(value.since, now) });
      }
    }
    for (const [key, time] of Object.entries(isPlainObject(stored.lastAlert) ? stored.lastAlert : {})) {
      //Older than the cooldown is of no use
      if (Number.isFinite(time) && now - time < cooldownMs() && !(lastAlert.get(key) >= time)) {
        lastAlert.set(key, time);
      }
    }
    for (const value of Array.isArray(stored.held) ? stored.held : []) {
      if (readHeld(value) && !held.some((entry) => entry.key === value.key && entry.resolved === value.resolved) && held.length < MAX_HELD) {
        held.push({ ...value });
      }
    }
  }

  async function load() {
    let stored;
    try {
      stored = await storage.read(STATE_KEY);
    } catch (e) {
      if (!e || e.code !== 'NOT_FOUND') {
        unread = true;
        log.warn({ 'Error': e, 'Message': 'The open issues could not be read, they start empty', 'Associated_Function': 'load()' });
      }
    }
    if (!isPlainObject(stored)) {
      return;
    }
    merge(stored);
    if (issues.size > 0) {
      log.info(`${issues.size} open issue(s) from before the restart`);
    }
  }

  async function reread() {
    let stored;
    try {
      stored = await storage.read(STATE_KEY);
    } catch (e) {
      if (!e || e.code !== 'NOT_FOUND') {
        log.warn({ 'Error': e, 'Message': 'The open issues could still not be read, the stored ones are replaced', 'Associated_Function': 'persist()' });
      }
      return;
    }
    if (isPlainObject(stored)) {
      merge(stored);
      if (released) {
        releaseHeld();
      }
      schedule();
    }
  }

  //*****[Alerts]*************************/
  async function deliverAlert(item) {
    const { key, kind, code, vars, resolved } = item;
    const message = {
      title: t(`${code}${resolved ? 'ResolvedTitle' : 'Title'}`, vars),
      text: t(`${code}${resolved ? 'ResolvedText' : 'Text'}`, vars),
      severity: resolved ? 'info' : item.severity,
      fields: { 'Check': kind, 'Open issues': issues.size }
    };
    if (Number.isFinite(item.since)) {
      message.fields.Since = new Date(item.since).toISOString();
    }
    const result = await delivery.send(message);
    const line = `Alert "${key}"${resolved ? ' (resolved)' : ''}: ${message.title}`;
    if (result === 'none') {
      //No target: the log is the only place for the alert
      log[message.severity === 'info' ? 'info' : 'warn']({ 'Message': `${line} (no target, logged only)`, 'Associated_Function': 'deliverAlert()' });
    } else if (result === 'failed') {
      log.warn({ 'Message': `${line} could not be delivered`, 'Associated_Function': 'deliverAlert()' });
    } else {
      log.info({ 'Message': `${line} ${result === 'queued' ? 'is queued, it is sent when the connection works' : 'was sent'}`, 'Associated_Function': 'deliverAlert()' });
    }
  }

  //After the send its issue is alerted (if still the same one) and a held item goes
  function markDone(item, ref) {
    firing.delete(ref);
    if (issues.get(item.key) === ref) {
      ref.alerted = true;
    }
    held = held.filter((entry) => entry !== ref);
    persist();
  }

  function emit(item, ref) {
    sending = sending.then(() => deliverAlert(item)).catch((e) => {
      log.error({ 'Error': e, 'Message': `Alert "${item.key}" failed`, 'Associated_Function': 'emit()' });
    }).then(() => markDone(item, ref));
    return sending;
  }

  //The alert goes out now and a problem alert starts its cooldown; ref (issue or held item) is stored as done once it is sent
  function fire(item, ref = item) {
    if (!item.resolved) {
      lastAlert.set(item.key, Date.now());
    }
    firing.set(ref, item);
    emit(item, ref);
  }

  //After the startup grace the alerts that were held back go out; they leave held once sent
  function releaseHeld() {
    released = true;
    for (const item of held) {
      if (!firing.has(item)) {
        fire(item);
      }
    }
  }

  //Alerts without an issue behind them (the end of an issue, an event) wait for the end of the startup grace
  function dispatch(item) {
    if (!inStartup()) {
      fire(item);
    } else if (held.some((entry) => entry.key === item.key && entry.resolved === item.resolved)) {
      return;
    } else if (held.length < MAX_HELD) {
      held.push({ key: item.key, kind: item.kind, code: item.code, vars: item.vars, severity: item.severity, resolved: item.resolved });
      persist();
    } else if (!heldWarned) {
      heldWarned = true;
      log.warn({ 'Message': `The limit of ${MAX_HELD} alerts held in the startup grace is reached, further ones are dropped`, 'Associated_Function': 'dispatch()' });
    }
  }

  //After clampTimes(). The time an issue is due: its grace is over, the startup grace is over and the cooldown of its key is over
  function dueAt(key, issue) {
    const last = lastAlert.get(key);
    return Math.max(issue.since + issue.graceMs, inStartup() ? Infinity : 0, last === undefined ? 0 : last + cooldownMs());
  }

  function schedule() {
    clearTimeout(timer);
    timer = undefined;
    const now = Date.now();
    clampTimes(now);
    let next = Infinity;
    for (const [key, issue] of issues) {
      if (!issue.alerted && !firing.has(issue)) {
        next = Math.min(next, dueAt(key, issue));
      }
    }
    if (next < Infinity) {
      timer = setTimeout(evaluate, Math.min(MAX_SLEEP_MS, Math.max(1, next - now)));
    }
  }

  function evaluate() {
    timer = undefined;
    const now = Date.now();
    clampTimes(now);
    const due = [...issues].filter(([key, issue]) => !issue.alerted && !firing.has(issue) && dueAt(key, issue) <= now);
    for (const [key, issue] of due) {
      fire({ ...issue, key }, issue);
    }
    schedule();
  }

  //*****[Checks]*************************/
  //Room for one more issue: at the cap the oldest one of the lowest severity goes, if it is less severe than the new one.
  //An issue that is still reported by the same check (present) stays
  function makeRoom(spec, present) {
    if (issues.size < MAX_OPEN) {
      return true;
    }
    const [victimKey, victim] = [...issues].filter(([key]) => !hasOwn(present, key))
      .sort((a, b) => rankOf(a[1]) - rankOf(b[1]) || a[1].since - b[1].since)[0] || [];
    if (victim && rankOf(victim) < rankOf(spec)) {
      issues.delete(victimKey);
      log.info(`Issue "${victimKey}" is dropped: the limit of ${MAX_OPEN} open issues is reached and a more severe one came`);
      return true;
    }
    if (!capWarned) {
      capWarned = true;
      log.warn({ 'Message': `The limit of ${MAX_OPEN} open issues is reached, new issues that are not more severe are not tracked`, 'Associated_Function': 'update()' });
    }
    return false;
  }

  //present: { key: { code, vars, severity, graceMs, alertEnd } }, everything that is wrong now for this kind of check.
  //Issues of the kind that are not in it are over. keep: keys of issues that could not be checked this time, they stay as they are
  function update(kind, present, { keep } = {}) {
    let changed = false;
    for (const [key, spec] of Object.entries(present)) {
      const existing = issues.get(key);
      if (existing) {
        Object.assign(existing, spec);
      } else if (makeRoom(spec, present)) {
        //It came back before its end was reported: nobody heard that it was over, so the end is not reported and the issue is known
        const back = held.findIndex((entry) => entry.key === key && entry.resolved && !firing.has(entry));
        if (back >= 0) {
          held.splice(back, 1);
        }
        issues.set(key, { ...spec, kind, since: Date.now(), alerted: back >= 0 });
        changed = true;
        log.info(`Issue "${key}" opened${inStartup() ? ' (startup grace: it is alerted afterwards if it is still open)' : ''}`);
      }
    }
    for (const [key, issue] of [...issues]) {
      if (issue.kind === kind && !hasOwn(present, key) && !(keep && keep.has(key))) {
        issues.delete(key);
        changed = true;
        log.info(`Issue "${key}" is over`);
        if ((issue.alerted || firing.has(issue)) && issue.alertEnd) {
          dispatch({ ...issue, key, resolved: true });
        }
      }
    }
    if (changed) {
      persist();
    }
    schedule();
  }

  //An alert without a state, e.g. a restart. The same key is not sent again within the cooldown
  function event({ key, kind, code, vars, severity }) {
    const now = Date.now();
    clampTimes(now);
    const last = lastAlert.get(key);
    if (last !== undefined && now - last < cooldownMs()) {
      log.info(`Alert "${key}" is not sent again: the last one is less than ${config.cooldownMinutes} minutes old`);
      return;
    }
    dispatch({ key, kind, code, vars, severity, resolved: false });
  }

  //Forgets the issues of checks that are not running (switched off, or the status does not exist)
  function keepKinds(kinds) {
    kept = kinds;
    let changed = false;
    for (const [key, issue] of [...issues]) {
      if (!kinds.includes(issue.kind)) {
        issues.delete(key);
        changed = true;
      }
    }
    if (changed) {
      persist();
      schedule();
    }
  }

  //The titles of the open issues, for the summary
  function summary() {
    const titles = [...issues.values()].map((issue) => t(`${issue.code}Title`, issue.vars));
    return { count: titles.length, text: titles.slice(0, MAX_OPEN_SHOWN).join('; ') + (titles.length > MAX_OPEN_SHOWN ? '; …' : '') };
  }

  //Starts the timers; the checks have reported their first state by now
  function begin() {
    const over = () => {
      graceOver = true;
      releaseHeld();
      schedule();
    };
    //What is left of the grace; the clock may have been set back since the start
    const left = Math.min(startupEnd - Date.now(), config.startupGraceSeconds * 1000);
    if (left <= 0) {
      over();
    } else {
      setTimeout(over, left);
    }
    schedule();
  }

  return { load, update, event, keepKinds, summary, begin };
}
