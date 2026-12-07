//A summary once a day
import xapi from 'xapi';
import { attempt, withTimeout } from '../shared/xapi.js';
import { createScheduler } from '../shared/schedule.js';
import { formatKb } from '../shared/macros.js';
import { config } from './config.js';
import { READ_TIMEOUT_MS } from './constants.js';
import { readUptime, formatUptime } from './reboot.js';
import { shown } from './watch.js';
import { versionsFields } from './usage.js';
import { createRoomFigures } from './roomFigures.js';

export function startHeartbeat({ issues, delivery, caps, usage, i18n, log }) {
  if (config.heartbeat.at === '') {
    return undefined;
  }
  const scheduler = createScheduler({ log });
  const room = createRoomFigures({ caps, log });

  async function send() {
    //One reading of the macros serves the storage check, the versions and the storage figure. It comes first, so the open issues
    //below include a storage issue that this reading opened or ended; a failing reading does not stop the summary
    let reading;
    if (config.storage.enabled || config.heartbeat.versions) {
      try {
        reading = await usage.run();
      } catch (e) {
        log.error({ 'Error': e, 'Message': 'The macros could not be read for the summary', 'Associated_Function': 'send()' });
      }
    }
    const summary = issues.summary();
    const uptime = await readUptime(caps);
    const software = await attempt('send()', 'Reading the software version', () => withTimeout(xapi.Status.SystemUnit.Software.Version.get(), READ_TIMEOUT_MS, 'Reading the software version'));
    const vars = { count: summary.count, issues: summary.text, uptime: uptime === undefined ? 'unknown' : formatUptime(uptime), software: shown(software) };
    const fields = { 'Check': 'heartbeat', 'Open issues': summary.count };
    if (reading && config.heartbeat.versions) {
      Object.assign(fields, versionsFields(reading.macros));
    }
    if (reading && config.storage.enabled) {
      const { summary: stored } = reading;
      fields.Storage = `${stored.unknown > 0 ? 'at least ' : ''}${Math.floor(stored.percent)} % (${formatKb(stored.totalBytes, 'en')} KB of ${config.storage.limitKb} KB)`;
    }
    if (config.roomFigures.enabled) {
      try {
        Object.assign(fields, await room.read());
      } catch (e) {
        log.error({ 'Error': e, 'Message': 'The room figures could not be read for the summary', 'Associated_Function': 'send()' });
      }
    }
    const result = await delivery.send({
      title: i18n.t('heartbeatTitle'),
      text: i18n.t(summary.count === 0 ? 'heartbeatTextOk' : 'heartbeatText', vars),
      severity: summary.count === 0 ? 'info' : 'warning',
      fields
    });
    log.info({ 'Message': `Health summary: ${summary.count} open issue(s), ${result === 'none' ? 'logged only (no target)' : result}`, 'Associated_Function': 'send()' });
  }

  scheduler.atTime({ name: 'heartbeat', time: config.heartbeat.at, fn: send });
  return scheduler;
}
