//The text of a plan and its totals (pure apart from the out function it is given)
import { kb } from '../format.js';
import { plural, listKeys } from './text.js';

//entries: { name, action: create|update|unchanged|blocked, reason, warnings, oldBytes, newBytes, content, deviceActive, kept }
export function summarize(device, entries, options) {
  const written = entries.filter(entry => entry.action === 'create' || entry.action === 'update');
  const before = [...device.values()].reduce((sum, macro) => sum + macro.bytes, 0);
  const after = before + written.reduce((sum, entry) => sum + entry.newBytes - entry.oldBytes, 0);
  const activations = options.activate.filter(name => {
    const entry = entries.find(candidate => candidate.name === name);
    return entry && entry.action !== 'blocked' && !(entry.action !== 'create' && entry.deviceActive);
  });
  const reasons = [];
  for (const entry of written) {
    if (entry.action === 'update' && entry.deviceActive) {
      reasons.push(`${entry.name} is active and is replaced`);
    }
  }
  for (const name of activations) {
    reasons.push(`${name} is activated`);
  }
  if (options.restart) {
    reasons.push('--restart');
  }
  const problems = entries.filter(entry => entry.action === 'blocked').map(entry => `${entry.name}: ${entry.reason}`);
  const warnings = [];
  if (after > options.limitKb * 1024) {
    //Only a run that makes it worse is blocked; a device that is over the (assumed) limit already can still be tidied up
    if (after > before) {
      problems.push(`the macro storage would be ${kb(after)}, over the assumed limit of ${options.limitKb} KB (--limit-kb)`);
    } else {
      warnings.push(`the macro storage (${kb(after)}) is over the assumed limit of ${options.limitKb} KB (--limit-kb), but this run does not increase it`);
    }
  }
  return { before, after, activations, warnings, restart: !options.noRestart && reasons.length > 0, restartReasons: reasons, problems };
}

//"(device 1-0-0 -> repo 1-1-0)", "(new, repo 1-0-0)"; a version that cannot be read is "unknown". Nothing for entries without versions (restore)
function versionText(entry) {
  if (!('repoVersion' in entry)) {
    return '';
  }
  const repo = entry.repoVersion ?? 'unknown';
  return entry.action === 'create' ? `(new, repo ${repo})` : `(device ${entry.deviceVersion ?? 'unknown'} -> repo ${repo})`;
}

export function printPlan(out, host, device, entries, info, options) {
  out(`Device ${host}: ${plural(device.size, 'macro')}, ${kb(info.before)} of macro storage used`);
  out(options.restore !== undefined ? 'Plan (restore):' : 'Plan:');
  const width = Math.max(...entries.map(entry => entry.name.length));
  for (const entry of entries) {
    const sizes = entry.action === 'create' ? kb(entry.newBytes)
      : entry.action === 'blocked' ? kb(entry.oldBytes)
        : entry.action === 'unchanged' ? kb(entry.newBytes) : `${kb(entry.oldBytes)} -> ${kb(entry.newBytes)}`;
    const detail = entry.action === 'blocked' ? `  ${entry.reason}`
      : [
        versionText(entry),
        entry.kept ? `(configuration of the device kept, ${plural(entry.kept, 'key')})` : '',
        entry.roomKeys?.length ? `(room settings: ${listKeys(entry.roomKeys)})` : '',
        entry.preflight ? `(preflight: ${entry.preflight})` : ''
      ].filter(Boolean).map(part => `  ${part}`).join('');
    out(`  ${entry.action.padEnd(9)} ${entry.name.padEnd(width)}  ${sizes}${detail}`);
  }
  for (const warning of [...entries.flatMap(entry => entry.warnings ?? []), ...info.warnings]) {
    out(`WARNING: ${warning}`);
  }
  if (entries.some(entry => entry.redacted)) {
    out('Preflight messages are redacted: quoted text is shown as "<n chars>", URLs as <url>, numbers as <digits>.');
  }
  out(`Macro storage: ${kb(info.before)} -> ${kb(info.after)} of ${options.limitKb} KB (assumed limit)`);
  if (info.activations.length) {
    out(`Activate: ${info.activations.join(', ')}`);
  }
  out(info.restart ? `Restart of the macro runtime: yes (${info.restartReasons.join('; ')})`
    : options.noRestart && info.restartReasons.length ? `Restart of the macro runtime: no (--no-restart; restart it yourself: ${info.restartReasons.join('; ')})`
      : 'Restart of the macro runtime: no');
}
