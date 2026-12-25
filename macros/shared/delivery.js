//Messages to notification targets (generic webhook, Webex, Teams) through the notifier and the outbox, for macros that report
//on their own: a message that cannot be delivered now stays in the outbox and is sent again later, with a quiet log during an outage
import xapi from 'xapi';
import { createHttp, createOutbox, isRetryable, redactUrl } from './http.js';
import { createNotifier, collectDeviceInfo } from './notify.js';
import { isPlainObject } from './xapi.js';
import { listen } from './listen.js';

const TARGET_TYPES = ['webhook', 'webex', 'teams'];
const WEBEX_URL = 'https://webexapis.com/v1/messages';
//A target that is still the placeholder of the default configuration (an empty url or token) is not warned about
const EMPTY = 'empty';
//The outbox tries again after 5, then 15, then every 60 minutes
const BACKOFF_MS = [300000, 900000, 3600000];
const HOUR_MS = 3600000;

const isText = (value) => typeof value === 'string' && value.trim() !== '';
const backoff = (cycles) => BACKOFF_MS[Math.min(Math.max(cycles, 1), BACKOFF_MS.length) - 1];
const hostOf = (url) => redactUrl(url).replace(/\/…$/, '');
const pad = (n) => (n < 10 ? '0' : '') + n;

//Why a target cannot be used, EMPTY for a placeholder, or undefined when it is fine. The text never contains a value of the target
function targetProblem(target, allowHttp) {
  if (!isPlainObject(target)) {
    return 'must be an object';
  }
  if (!TARGET_TYPES.includes(target.type)) {
    return `needs a type of ${TARGET_TYPES.join(', ')}`;
  }
  if (target.id !== undefined && typeof target.id !== 'string' && typeof target.id !== 'number') {
    return 'has an id that is neither text nor a number';
  }
  if (target.type === 'webex') {
    if (target.token === undefined || target.token === '') {
      return EMPTY;
    }
    return isText(target.token) && (isText(target.roomId) || isText(target.toPersonEmail)) ? undefined : 'needs a token and a roomId or toPersonEmail';
  }
  if (target.url === undefined || target.url === '') {
    return EMPTY;
  }
  if (!isText(target.url)) {
    return 'needs a url (text)';
  }
  if (!/^https:\/\//i.test(target.url) && !(allowHttp === true && /^http:\/\//i.test(target.url))) {
    return /^http:\/\//i.test(target.url) ? 'uses http, but allowHttp is false' : 'needs a url that starts with https://';
  }
  if (target.type === 'webhook' && target.headers !== undefined
    && !(isPlainObject(target.headers) && Object.keys(target.headers).every((name) => typeof target.headers[name] === 'string'))) {
    return 'needs headers that are an object with text values';
  }
  return undefined;
}

//Keeps the usable targets in config.targets (config: the config object of the macro with targets and allowHttp).
//The others are warned about (without their values) and left out
export function checkTargets(config, log) {
  const warn = (message) => log.warn({ 'Message': message, 'Associated_Function': 'checkTargets()' });
  if (typeof config.allowHttp !== 'boolean') {
    warn('allowHttp must be true or false, false is used');
    config.allowHttp = false;
  }
  if (!Array.isArray(config.targets)) {
    warn('targets must be a list, no target is used');
    config.targets = [];
    return;
  }
  const usable = [];
  config.targets.forEach((target, index) => {
    const problem = targetProblem(target, config.allowHttp);
    if (problem === undefined) {
      usable.push(target);
    } else if (problem !== EMPTY) {
      warn(`targets[${index}] ${problem}, it is ignored`);
    }
  });
  config.targets = usable;
}

//The URL that checkSetup looks at: an http one if there is one (it needs more settings), else the first
function setupUrl(targets) {
  const urls = targets.map((target) => (target.type === 'webex' ? WEBEX_URL : target.url));
  return urls.find((url) => /^http:\/\//i.test(url)) || urls[0];
}

//The same logger, but the lines for which isChatter(entry) is true go to debug
function demote(log, isChatter) {
  const wrapped = {};
  for (const level of ['debug', 'info', 'warn', 'error']) {
    wrapped[level] = (entry) => {
      const quiet = (level === 'info' || level === 'warn') && isChatter(entry);
      log[quiet ? 'debug' : level](entry);
    };
  }
  return wrapped;
}

//config: { targets, allowHttp } of the macro, already checked with checkTargets; storage: createStorage (it holds the outbox under
//outboxKey; create it with logValues: false, a waiting message is stored); ttlMs: a waiting message older than this is dropped.
//send(message, deviceInfo, { maxWaitMs }) resolves the outcome of this message: 'sent' (delivered), 'queued' (kept in the outbox, it is sent
//as soon as the connection works; also when delivering takes longer than maxWaitMs), 'failed', or 'none' (no target is configured);
//it never rejects. message: { title, text, severity, fields }
//The log: while the endpoint is down it shows one warning at the first failure, one per hour ("N waiting since HH:MM") and one line
//when delivery works again; the lines of http and the outbox about single tries go to debug
export function createDelivery({ config, storage, log, outboxKey = 'outbox', ttlMs, retryMs = backoff }) {
  const targets = config.targets;
  //The targets that fail now: the lane of the target in the outbox -> { since, lastHourly }
  const failing = new Map();
  let device = {};
  let chain = Promise.resolve();
  let sequence = 0;
  //The outbox items { id, lane } of the message being sent, and how the items of messages in progress ended
  let mine = [];
  const watching = new Set();
  const outcomes = new Map();

  const http = createHttp({ log: demote(log, () => true) });
  //The hint about the HttpClient setup is not chatter
  const setup = createHttp({ log });

  function note(result, lane, url) {
    const now = Date.now();
    const state = failing.get(lane);
    if (result.ok) {
      if (state) {
        failing.delete(lane);
        log.info({ 'Message': `Delivery to ${hostOf(url)} works again: ${Math.max(1, outbox.size(lane))} waiting message(s) delivered after ${Math.max(1, Math.round((now - state.since) / 60000))} min`, 'Associated_Function': 'delivery()' });
      }
    } else if (isRetryable(result)) {
      if (!state) {
        failing.set(lane, { since: now, lastHourly: now });
        log.warn({ 'Message': `Delivery to ${hostOf(url)} failed (${result.error}): ${outbox.size(lane)} message(s) waiting, next retry in ${Math.round(retryMs(1) / 60000)} min`, 'Associated_Function': 'delivery()' });
      } else if (now - state.lastHourly >= HOUR_MS) {
        state.lastHourly = now;
        const since = new Date(state.since);
        log.warn({ 'Message': `${outbox.size(lane)} message(s) waiting since ${pad(since.getHours())}:${pad(since.getMinutes())}`, 'Associated_Function': 'delivery()' });
      }
    }
  }

  //The same http, with the allowHttp setting; while a target is down a try is a single attempt
  const sender = {
    request: async ({ lane, ...request }) => {
      const result = await http.request({ ...request, allowHttp: config.allowHttp === true, retries: failing.has(lane) ? 0 : undefined });
      note(result, lane, request.url);
      return result;
    }
  };
  const outbox = createOutbox({
    http: sender,
    storage,
    key: outboxKey,
    retryMs,
    ttlMs,
    //Every target has its own lane, so one that is down does not hold up the others
    laneOf: (item) => item.check,
    onResult: ({ item, outcome }) => {
      if (watching.has(item.id)) {
        outcomes.set(item.id, outcome);
      }
    },
    log: demote(log, (entry) => /stay in the outbox/.test(String(entry && entry.Message)))
  });
  //The notifier queues with an id of its own for every item, so the outcome of this message can be told from the others
  const tracked = {
    setResolve: (fn) => outbox.setResolve(fn),
    enqueue: async (item) => {
      sequence++;
      const id = `m${Date.now().toString(36)}-${sequence}`;
      watching.add(id);
      mine.push({ id, lane: item.check });
      return outbox.enqueue({ ...item, id });
    }
  };
  const notifier = createNotifier({ http: sender, outbox: tracked, targets, deviceInfo: async () => device, log });

  //Sends what is due. With maxWaitMs a person waits: the targets of the message get a try although they are in a pause after a
  //failure, and it takes no longer than maxWaitMs (the delivery goes on in the background)
  async function flushFor(lanes, maxWaitMs) {
    if (!(maxWaitMs > 0)) {
      await outbox.flushDue();
      return;
    }
    let timer;
    const late = new Promise((resolve) => { timer = setTimeout(resolve, maxWaitMs); });
    await Promise.race([outbox.flush(lanes), late]);
    clearTimeout(timer);
  }

  async function deliver(message, deviceInfo, maxWaitMs) {
    if (targets.length === 0) {
      return 'none';
    }
    device = deviceInfo || await collectDeviceInfo();
    mine = [];
    const counts = await notifier.send(message);
    const items = mine;
    const ids = items.map((item) => item.id);
    mine = [];
    try {
      if (counts.sent === 0 || ids.length === 0) {
        return 'failed';
      }
      await flushFor(items.map((item) => item.lane), maxWaitMs);
      const states = ids.map((id) => (outbox.has(id) ? 'queued' : (outcomes.get(id) === 'sent' ? 'sent' : 'failed')));
      if (states.includes('queued')) {
        return 'queued';
      }
      return states.includes('sent') ? 'sent' : 'failed';
    } finally {
      for (const id of ids) {
        watching.delete(id);
        outcomes.delete(id);
      }
    }
  }

  //One message at a time, so the device info of one message never ends up in another
  function send(message, deviceInfo, { maxWaitMs } = {}) {
    const run = chain.then(() => deliver(message, deviceInfo, maxWaitMs));
    chain = run.catch(() => { });
    return run.catch((e) => {
      log.error({ 'Error': e, 'Message': 'Sending the message failed', 'Associated_Function': 'send()' });
      return 'failed';
    });
  }

  //Logs a hint once when the HttpClient configuration does not allow requests, and sends what a restart left in the outbox
  async function start() {
    if (targets.length === 0) {
      //What an earlier configuration left has no target any more: it is removed, as it can hold what a person wrote
      await outbox.flush();
      return;
    }
    try {
      await setup.checkSetup(setupUrl(targets));
    } catch (e) {
      log.warn({ 'Error': e, 'Message': 'The HttpClient setup could not be checked', 'Associated_Function': 'start()' });
    }
    //ASSUMPTION, to verify on a device: a change of Configuration HttpClient Mode fires the config listener with the new value
    listen(xapi.Config, ['HttpClient', 'Mode'], (value) => {
      if (String(value).toLowerCase() === 'on') {
        log.info({ 'Message': `HttpClient Mode is On: ${outbox.size()} waiting message(s) are sent now`, 'Associated_Function': 'start()' });
        outbox.retryNow();
      }
    }, log);
    outbox.flush();
  }

  return { send, start, configured: targets.length > 0, waiting: () => outbox.size() };
}
