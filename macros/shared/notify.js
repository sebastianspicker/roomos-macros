//Notifications to webhooks, Webex and Microsoft Teams (Power Automate Workflows), sent through the HTTP queue or the outbox
import xapi from 'xapi';
import { withTimeout, configNode } from './xapi.js';
import { hashText } from './hash.js';
import { createLogger } from './log.js';

const READ_TIMEOUT_MS = 15000;
const WEBEX_URL = 'https://webexapis.com/v1/messages';
const JSON_HEADER = { 'Content-Type': 'application/json' };
const MAX_TITLE_LENGTH = 200;
const MAX_TEXT_LENGTH = 2000;
const MAX_FIELD_TITLE_LENGTH = 100;
const MAX_FIELD_VALUE_LENGTH = 300;
const MAX_DEVICE_LENGTH = 300;
//A whole body stays below this; fields are dropped from the end, then the text is shortened, until it fits
const MAX_BODY_LENGTH = 8000;
//Characters that start markdown (emphasis, links, images, mentions like <@all>, tables) in Webex and Teams
const MARKDOWN_REGEX = /[\\`*_~[\]()#|<>!]/g;

//One status value, undefined when it cannot be read or is empty
async function readValue(read) {
  try {
    const value = await withTimeout(read(), READ_TIMEOUT_MS, 'Reading device info');
    return value === undefined || value === null || String(value) === '' ? undefined : String(value);
  } catch {
    return undefined;
  }
}

//Name, product, software, IP address and uptime of this device; what cannot be read is left out
export async function collectDeviceInfo() {
  const name = await readValue(() => configNode('SystemUnit Name').get())
    || await readValue(() => xapi.Status.UserInterface.ContactInfo.Name.get());
  const info = {
    name,
    productId: await readValue(() => xapi.Status.SystemUnit.ProductId.get()),
    softwareVersion: await readValue(() => xapi.Status.SystemUnit.Software.Version.get()),
    ip: await readValue(() => xapi.Status.Network[1].IPv4.Address.get()),
    uptime: await readValue(() => xapi.Status.SystemUnit.Uptime.get())
  };
  for (const key of Object.keys(info)) {
    if (info[key] === undefined) {
      delete info[key];
    }
  }
  return info;
}

//Longer text is cut and ends with '…'
function truncate(text, max) {
  const value = String(text);
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

//User text is shown literally: no formatting, links, images or mentions
function escapeMarkdown(text) {
  return String(text).replace(MARKDOWN_REGEX, '\\$&');
}

function deviceSummary(device) {
  return truncate([device.name, device.productId, device.softwareVersion, device.ip].filter(Boolean).join(', '), MAX_DEVICE_LENGTH);
}

//Escaped title/value pairs of the fields, for the markdown of Webex and Teams
function factsOf(fields) {
  return Object.entries(fields).map(([title, value]) => ({ title: escapeMarkdown(title), value: escapeMarkdown(value) }));
}

//The message with the length limits applied (strings only, other values of fields stay as they are)
function limitMessage(message) {
  const fields = {};
  for (const [title, value] of Object.entries(message.fields)) {
    fields[truncate(title, MAX_FIELD_TITLE_LENGTH)] = typeof value === 'string' ? truncate(value, MAX_FIELD_VALUE_LENGTH) : value;
  }
  return {
    title: truncate(message.title, MAX_TITLE_LENGTH),
    text: message.text === undefined || message.text === null ? message.text : truncate(message.text, MAX_TEXT_LENGTH),
    severity: message.severity,
    fields
  };
}

//The body of a target, kept below MAX_BODY_LENGTH
function buildBody(kind, target, message, device) {
  let limited = limitMessage(message);
  let body = kind.body(target, limited, device);
  while (body.length > MAX_BODY_LENGTH) {
    const titles = Object.keys(limited.fields);
    if (titles.length > 0) {
      delete limited.fields[titles[titles.length - 1]];
    } else if (typeof limited.text === 'string' && limited.text.length > 20) {
      limited = { ...limited, text: truncate(limited.text, Math.floor(limited.text.length / 2)) };
    } else {
      break;
    }
    body = kind.body(target, limited, device);
  }
  return body;
}

//The header names are compared without regard to case: a user header "content-type" must not stay next to ours
const isContentType = (name) => String(name).toLowerCase() === 'content-type';
const withoutContentType = (headers) => Object.fromEntries(Object.entries(headers || {}).filter(([name]) => !isContentType(name)));

//Per target type: endpoint(target) -> { url, headers } or a string with the reason the target is not usable,
//body(target, message, device) -> the JSON text. They are separate so the outbox stores only the body (see below)
const TARGETS = {
  webhook: {
    endpoint: (target) => (target.url ? { url: target.url, headers: { ...withoutContentType(target.headers), ...JSON_HEADER } } : 'it has no url'),
    body: (target, message, device) => JSON.stringify({ title: message.title, text: message.text, severity: message.severity, fields: message.fields, device })
  },

  webex: {
    endpoint: (target) => (target.token && (target.roomId || target.toPersonEmail)
      ? { url: WEBEX_URL, headers: { 'Authorization': `Bearer ${target.token}`, ...JSON_HEADER } }
      : 'it needs a token and a roomId or toPersonEmail'),
    body: (target, message, device) => {
      const lines = [`**${escapeMarkdown(message.title)}**`];
      if (message.text) {
        lines.push('', escapeMarkdown(message.text));
      }
      const facts = factsOf(message.fields);
      if (facts.length) {
        lines.push('', ...facts.map(fact => `- ${fact.title}: ${fact.value}`));
      }
      lines.push('', `_${escapeMarkdown(message.severity)}${deviceSummary(device) ? ` - ${escapeMarkdown(deviceSummary(device))}` : ''}_`);
      const body = { markdown: lines.join('\n') };
      if (target.roomId) {
        body.roomId = target.roomId;
      } else {
        body.toPersonEmail = target.toPersonEmail;
      }
      return JSON.stringify(body);
    }
  },

  teams: {
    endpoint: (target) => (target.url ? { url: target.url, headers: { ...JSON_HEADER } } : 'it has no url'),
    body: (target, message, device) => {
      const content = [
        { type: 'TextBlock', text: escapeMarkdown(message.title), weight: 'Bolder', size: 'Large', wrap: true },
        { type: 'TextBlock', text: escapeMarkdown(message.text || ''), wrap: true }
      ];
      const facts = factsOf(message.fields);
      if (facts.length) {
        content.push({ type: 'FactSet', facts });
      }
      if (deviceSummary(device)) {
        content.push({ type: 'TextBlock', text: escapeMarkdown(deviceSummary(device)), isSubtle: true, size: 'Small', wrap: true });
      }
      return JSON.stringify({
        type: 'message',
        attachments: [{
          contentType: 'application/vnd.microsoft.card.adaptive',
          content: { type: 'AdaptiveCard', version: '1.4', $schema: 'http://adaptivecards.io/schemas/adaptive-card.json', body: content }
        }]
      });
    }
  }
};

//The host of a URL, '' when there is none
function hostOf(url) {
  const match = typeof url === 'string' ? /^[a-z][a-z0-9+.-]*:\/\/(?:[^/?#@]*@)?([^/?#:]*)/i.exec(url) : null;
  return match ? match[1].toLowerCase() : '';
}

//Identifies a configured target by non-secret parts only (no token, no path or query of the URL): a stored request whose
//target was changed or removed in the configuration is dropped instead of being sent to the wrong place.
//A target can have an optional "id"; with it the target can be moved in the list, without it the position counts
function fingerprint(target, index) {
  return hashText(JSON.stringify([target.type, target.id ?? index, hostOf(target.url), target.roomId, target.toPersonEmail]));
}

//targets: { type, ...}, each with an optional id (see fingerprint); deviceInfo: async () => object, e.g. collectDeviceInfo;
//outbox (optional): createOutbox, requests are then delivered later and retried. The outbox (and so the storage, which logs what it writes) only gets { check, body }: the URL
//and the credentials (Webex token, webhook headers, the signature in a Teams URL) are added from the configuration when sending
export function createNotifier({ http, outbox, targets = [], deviceInfo, log = createLogger('Notify') }) {
  const reported = new Set();
  const list = targets || [];
  //The fingerprint of every target; two targets that have the same one (a copied id) are told apart by their order
  const checks = [];
  list.forEach((target, index) => {
    let check = target && fingerprint(target, index);
    while (target && checks.includes(check)) {
      check += '+';
    }
    checks[index] = check;
  });

  function reportOnce(key, message) {
    if (!reported.has(key)) {
      reported.add(key);
      log.error({ 'Message': message, 'Associated_Function': 'send()' });
    }
  }

  function warnOnce(key, message) {
    if (!reported.has(key)) {
      reported.add(key);
      log.warn({ 'Message': message, 'Associated_Function': 'send()' });
    }
  }

  async function readDevice() {
    if (typeof deviceInfo !== 'function') {
      return {};
    }
    try {
      return (await deviceInfo()) || {};
    } catch (e) {
      log.warn({ 'Error': e, 'Message': 'The device info could not be read, it is left out', 'Associated_Function': 'send()' });
      return {};
    }
  }

  //A stored item -> the request, or null when its target is gone or changed
  function resolveStored(item) {
    //By the fingerprint, not by the position: a target with an id may have moved in the list
    const target = item && item.check !== undefined ? list[checks.indexOf(item.check)] : undefined;
    const kind = target && TARGETS[target.type];
    if (!kind) {
      return null;
    }
    const endpoint = kind.endpoint(target);
    return typeof endpoint === 'string' ? null : { method: 'Post', ...endpoint, body: item.body, lane: item.check };
  }

  if (outbox && typeof outbox.setResolve === 'function') {
    outbox.setResolve(resolveStored);
  }

  async function deliver(index, target, endpoint, body) {
    if (outbox) {
      return Boolean(await outbox.enqueue({ check: checks[index], body }));
    }
    return (await http.request({ method: 'Post', ...endpoint, body })).ok;
  }

  //Resolves how many targets got the message (queued in the outbox counts) and how many did not
  async function send({ title, text, severity = 'info', fields = {} }) {
    const counts = { sent: 0, failed: 0 };
    try {
      const device = await readDevice();
      const message = { title: String(title), text, severity, fields: fields || {} };
      for (const [index, target] of list.entries()) {
        const kind = target && TARGETS[target.type];
        if (!kind) {
          reportOnce(`type:${target && target.type}`, `Unknown notification target type "${target && target.type}", skipped`);
          continue;
        }
        const endpoint = kind.endpoint(target);
        if (target.type === 'webhook' && Object.keys(target.headers || {}).some(isContentType)) {
          warnOnce(`header:${index}`, `The webhook target ${index + 1} has a Content-Type header, it is dropped: the content type is always application/json`);
        }
        if (typeof endpoint === 'string') {
          reportOnce(`target:${index}`, `The ${target.type} target ${index + 1} is skipped: ${endpoint}`);
          counts.failed++;
          continue;
        }
        try {
          counts[await deliver(index, target, endpoint, buildBody(kind, target, message, device)) ? 'sent' : 'failed']++;
        } catch (e) {
          log.error({ 'Error': e, 'Message': `Sending to the ${target.type} target ${index + 1} failed`, 'Associated_Function': 'send()' });
          counts.failed++;
        }
      }
    } catch (e) {
      log.error({ 'Error': e, 'Message': 'Sending the notification failed', 'Associated_Function': 'send()' });
    }
    return counts;
  }

  return { send };
}
