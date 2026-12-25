//HTTP requests of a macro through xapi.Command.HttpClient: one request at a time, retries with backoff, log output without secrets,
//a check of the HttpClient configuration and an outbox that keeps requests across restarts
import xapi from 'xapi';
import { sleep, withTimeout, configNode } from './xapi.js';
import { createLogger } from './log.js';

const METHODS = ['Get', 'Post', 'Put', 'Patch', 'Delete'];
const SHOWN_HEADERS = ['content-type', 'accept'];
const CONFIG_TIMEOUT_MS = 15000;
//The device gives up this long before our own deadline (withTimeout), so a late answer does not block the next request
const DEVICE_TIMEOUT_MIN_S = 1;
const DEVICE_TIMEOUT_MAX_S = 30;
const TIMEOUT_MARGIN_MS = 5000;
const URL_REGEX = /[a-z][a-z0-9+.-]*:\/\/[^\s"'<>]*/gi;
const SCHEME_TOKEN_REGEX = /\b(Bearer|Basic|Token|Digest)\s+[^\s"',]+/gi;
const SECRET_HEADER_TEXT_REGEX = /\b(authorization|x-[\w-]*(?:key|token|secret|signature))\s*[:=]\s*\S+/gi;

//Only scheme://host is kept, always followed by /… (a path can be a secret, e.g. a Slack hook). Userinfo, path, query and
//fragment are dropped completely. Unparseable input becomes '***'
export function redactUrl(url) {
  const match = /^([a-z][a-z0-9+.-]*):\/\/([^/?#\s]*)/i.exec(String(url).trim());
  if (!match) {
    return '***';
  }
  const host = match[2].slice(match[2].lastIndexOf('@') + 1);
  return host ? `${match[1]}://${host}/…` : '***';
}

//Only the values of Content-Type and Accept are shown, every other value is hidden
export function redactHeaders(headers) {
  const result = {};
  for (const [name, value] of Object.entries(headers || {})) {
    result[name] = SHOWN_HEADERS.includes(name.toLowerCase()) ? value : '***';
  }
  return result;
}

//An error text can contain URLs or a header value
export function redactText(text) {
  return String(text)
    .replace(URL_REGEX, (found) => {
      const tail = /[.,;:!?)\]]*$/.exec(found)[0];
      return redactUrl(found.slice(0, found.length - tail.length)) + tail;
    })
    .replace(SCHEME_TOKEN_REGEX, '$1 ***')
    .replace(SECRET_HEADER_TEXT_REGEX, '$1: ***');
}

//A result worth another try: no answer of the server (status 0), 429 and 5xx. Other 4xx will not change by repeating
export function isRetryable(result) {
  return Boolean(result) && !result.ok && (!result.status || result.status === 429 || result.status >= 500);
}

function normalizeMethod(method) {
  const text = String(method);
  const name = text.charAt(0).toUpperCase() + text.slice(1).toLowerCase();
  return METHODS.includes(name) ? name : undefined;
}

//maxPending: requests waiting or running; more are refused at once with 'queue full'
export function createHttp({ log = createLogger('Http'), timeoutMs = 20000, retries = 2, backoffMs = [2000, 10000], maxPending = 20 } = {}) {
  //The device allows one HTTP connection at a time
  let tail = Promise.resolve();
  let pending = 0;

  async function attemptOnce(method, url, headers, body, allowInsecure) {
    const params = {
      Url: url,
      Header: Object.entries(headers).map(([name, value]) => `${name}: ${value}`),
      AllowInsecureHTTPS: allowInsecure ? 'True' : 'False',
      //ASSUMPTION, to verify on a device: HttpClient takes a Timeout parameter in seconds (1..30)
      Timeout: Math.min(DEVICE_TIMEOUT_MAX_S, Math.max(DEVICE_TIMEOUT_MIN_S, Math.ceil(timeoutMs / 1000))),
      ResultBody: 'PlainText'
    };
    const send = method === 'Get' || method === 'Delete'
      ? () => xapi.Command.HttpClient[method](params)
      : () => xapi.Command.HttpClient[method](params, typeof body === 'string' || body === undefined ? body : JSON.stringify(body));
    try {
      const answer = await withTimeout(send(), timeoutMs + TIMEOUT_MARGIN_MS, `HttpClient ${method}`);
      const status = Number(answer && answer.StatusCode) || 200;
      //A redirect is not followed, so the request did not arrive
      if (status >= 300) {
        return { ok: false, status, error: `HTTP ${status}` };
      }
      return { ok: true, status, body: answer && answer.Body };
    } catch (e) {
      const status = Number(e && e.data && e.data.StatusCode) || 0;
      return { ok: false, status, error: redactText(String((e && e.message) || e)) };
    }
  }

  async function run({ method = 'Post', url, headers = {}, body, allowInsecure = false, retries: retriesOverride }) {
    const name = normalizeMethod(method);
    if (!name) {
      return { ok: false, status: 0, error: `Unsupported method "${method}"` };
    }
    if (typeof url !== 'string' || !url) {
      return { ok: false, status: 0, error: 'No URL' };
    }
    const shownUrl = redactUrl(url);
    //A request can ask for fewer retries (a background retry makes a single attempt); the default is the one of createHttp
    const maxRetries = Number.isInteger(retriesOverride) && retriesOverride >= 0 ? retriesOverride : retries;
    let result;
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      if (attempt > 0) {
        const delay = backoffMs[Math.min(attempt - 1, backoffMs.length - 1)];
        log.info({ 'Message': `Retry ${attempt}/${maxRetries} of ${name} ${shownUrl} in ${delay} ms`, 'Headers': redactHeaders(headers), 'Associated_Function': 'request()' });
        await sleep(delay);
      }
      result = await attemptOnce(name, url, headers, body, allowInsecure);
      if (result.ok || !isRetryable(result)) {
        break;
      }
      log.warn({ 'Message': `${name} ${shownUrl} failed (status ${result.status}): ${result.error}`, 'Associated_Function': 'request()' });
    }
    if (result.ok) {
      log.debug({ 'Message': `${name} ${shownUrl} answered ${result.status}`, 'Associated_Function': 'request()' });
    } else {
      log.warn({ 'Message': `${name} ${shownUrl} gave up (status ${result.status}): ${result.error}`, 'Associated_Function': 'request()' });
    }
    return result;
  }

  //Never rejects; requests wait for the ones before them. Only https URLs are sent, unless allowHttp is true
  function request(options) {
    const settings = options || {};
    if (typeof settings.url === 'string' && settings.url && !/^https:\/\//i.test(settings.url)) {
      if (settings.allowHttp !== true) {
        return Promise.resolve({ ok: false, status: 0, error: 'https required' });
      }
      log.warn({ 'Message': `Request to ${redactUrl(settings.url)} is sent without https (allowHttp)`, 'Associated_Function': 'request()' });
    }
    if (pending >= maxPending) {
      log.warn({ 'Message': `${pending} requests are waiting, the request is refused (queue full)`, 'Associated_Function': 'request()' });
      return Promise.resolve({ ok: false, status: 0, error: 'queue full' });
    }
    pending++;
    const result = tail.then(() => run(settings)).catch(e => ({ ok: false, status: 0, error: redactText(String((e && e.message) || e)) }))
      .then((answer) => {
        pending--;
        return answer;
      });
    tail = result;
    return result;
  }

  async function readConfig(path) {
    try {
      return String(await withTimeout(configNode(path).get(), CONFIG_TIMEOUT_MS, `Reading "${path}"`));
    } catch (e) {
      log.warn({ 'Error': e, 'Message': `Reading "${path}" failed`, 'Associated_Function': 'checkSetup()' });
      return undefined;
    }
  }

  //The HttpClient configuration a request to url needs. allowInsecure: the requests are sent with AllowInsecureHTTPS.
  //It never suggests to allow http or untrusted certificates: the fix is an https URL with a certificate the device trusts
  async function checkSetup(url, { allowInsecure = false } = {}) {
    const problems = [];
    const report = (message) => {
      problems.push(message);
      log.warn({ 'Message': message, 'Associated_Function': 'checkSetup()' });
    };
    const mode = await readConfig('HttpClient Mode');
    if (mode !== undefined && mode.toLowerCase() !== 'on') {
      report(`HttpClient Mode is "${mode}", so no HTTP request is sent. Fix: xConfiguration HttpClient Mode: On`);
    }
    if (/^http:\/\//i.test(String(url))) {
      const allowHttp = await readConfig('HttpClient AllowHTTP');
      if (allowHttp !== undefined && allowHttp.toLowerCase() !== 'true') {
        report(`HttpClient AllowHTTP is "${allowHttp}", and ${redactUrl(url)} is not https. Fix: use an https URL`);
      }
    }
    if (allowInsecure) {
      const insecure = await readConfig('HttpClient AllowInsecureHTTPS');
      if (insecure !== undefined && insecure.toLowerCase() !== 'true') {
        report(`HttpClient AllowInsecureHTTPS is "${insecure}", so certificates that are not trusted are refused. Fix: use a certificate the device trusts (https)`);
      }
    }
    return { ok: problems.length === 0, problems };
  }

  return { request, checkSetup };
}

//Requests that survive a restart: kept in the macro's storage (createStorage) until they were delivered
//resolve(item) turns a stored item into the request to send, or null to drop it. The storage logs what it writes
//(unless it was created with logValues: false), so items should not contain secrets: a caller stores a reference and
//resolve adds the URL and credentials (see notify.js).
//max: number of items, maxBytes: length of the items as JSON; when either is exceeded the oldest items are dropped
//retryMs: ms until the next try after a failed flush, or a function (failedCycles) => ms (failedCycles counts the flushes that failed
//one after another, 1 for the first), so the pause can grow
//ttlMs: an item older than this is dropped (one warning with the count); undefined = items never expire
//Every item gets an id and the time it was queued (at); onResult({ item, outcome }) is called when an item left the outbox for good,
//with outcome 'sent', 'refused' (the server refused it, or it is no longer valid) or 'expired'
//laneOf(item): the name of the lane of an item (e.g. its target). A failure pauses only the lane of the item: the others go on
export function createOutbox({ http, storage, key = 'outbox', max = 20, maxBytes = 64000, retryMs = 300000, ttlMs, onResult, resolve = (item) => item, laneOf = () => '', log = createLogger('Outbox') }) {
  let items = [];
  let loaded = false;
  let timer;
  //lane -> { due, wait, cycles }: the lanes that wait for their next try (due: when, wait: how long the pause is), and how often in a row they failed
  const paused = new Map();
  let sequence = 0;
  //The ids of the items that were sent while the stored list could not be read: they are not taken from the list when it is read
  const sentUnloaded = new Set();
  //Operations on the list (load, add, remove, store) run one at a time. Sending is not part of this chain,
  //so storing a request never waits for a running flush
  let ops = Promise.resolve();
  //The running flush, whether something was added while it ran, and the lanes to try although they are paused (true: all)
  let flushing;
  let dirty = false;
  let forced = new Set();

  function enqueueOp(task) {
    const result = ops.then(task);
    ops = result.catch(() => { });
    return result;
  }

  //The stored list is read once; without it nothing is written, so a storage that cannot be read is not overwritten
  async function load() {
    if (loaded) {
      return;
    }
    try {
      const stored = await storage.read(key);
      const left = (Array.isArray(stored) ? stored : []).filter((item) => !(item && sentUnloaded.has(item.id)));
      const changed = Array.isArray(stored) && left.length !== stored.length;
      items = left.concat(items);
      loaded = true;
      sentUnloaded.clear();
      if (changed) {
        await persist();
      }
    } catch (e) {
      if (e && e.code === 'NOT_FOUND') {
        loaded = true;
      } else {
        log.warn({ 'Error': e, 'Message': 'The stored requests could not be read', 'Associated_Function': 'load()' });
      }
    }
  }

  async function persist() {
    if (!loaded) {
      return;
    }
    try {
      await storage.write(key, items);
    } catch (e) {
      log.warn({ 'Error': e, 'Message': 'The requests could not be stored; they are kept in memory only', 'Associated_Function': 'persist()' });
    }
  }

  function describe(dropped) {
    return dropped && dropped.url ? ` to ${redactUrl(dropped.url)}` : '';
  }

  //Drops the oldest items until the count and the size fit
  function enforceLimits() {
    while (items.length > max) {
      const dropped = items.shift();
      log.warn({ 'Message': `The outbox is full (${max}), the oldest request${describe(dropped)} is dropped`, 'Associated_Function': 'enqueue()' });
      report(dropped, 'dropped');
    }
    while (items.length > 0 && JSON.stringify(items).length > maxBytes) {
      const dropped = items.shift();
      log.warn({ 'Message': `The outbox exceeds ${maxBytes} characters, the oldest request${describe(dropped)} is dropped`, 'Associated_Function': 'enqueue()' });
      report(dropped, 'dropped');
    }
  }

  //Removes the item that was just sent; it may have been dropped by the limits meanwhile
  function removeSent(sent, outcome) {
    return enqueueOp(async () => {
      const index = items.indexOf(sent);
      if (index >= 0) {
        items.splice(index, 1);
      }
      if (!loaded && sent.id !== undefined) {
        sentUnloaded.add(sent.id);
      }
      await persist();
    }).then(() => report(sent, outcome));
  }

  function report(item, outcome) {
    if (typeof onResult === 'function') {
      try {
        onResult({ item, outcome });
      } catch (e) {
        log.error({ 'Error': e, 'Message': 'The result of a stored request could not be handled', 'Associated_Function': 'report()' });
      }
    }
  }

  //Drops the items that are older than ttlMs; only a count is logged
  function expire() {
    if (ttlMs === undefined) {
      return enqueueOp(async () => { });
    }
    return enqueueOp(async () => {
      const now = Date.now();
      const gone = items.filter((item) => Number.isFinite(item.at) && now - item.at > ttlMs);
      if (gone.length === 0) {
        return;
      }
      items = items.filter((item) => !gone.includes(item));
      log.warn({ 'Message': `${gone.length} stored request(s) expired and were dropped`, 'Associated_Function': 'expire()' });
      await persist();
      gone.forEach((item) => report(item, 'expired'));
    });
  }

  //The rest of a pause. More than the whole pause means that the clock was set back: the time that is left is not known, so it is over
  const restOf = ({ due, wait }) => {
    const rest = due - Date.now();
    return rest > wait ? 0 : Math.max(0, rest);
  };
  const isDue = (lane) => !paused.has(lane) || restOf(paused.get(lane)) === 0;

  //One timer for the lane that is due first
  function arm() {
    clearTimeout(timer);
    timer = undefined;
    if (paused.size > 0) {
      timer = setTimeout(() => {
        timer = undefined;
        run();
      }, Math.min(...[...paused.values()].map(restOf)));
    }
  }

  //A try during the pause (somebody waited) does not move the retry that is planned
  function pause(lane) {
    if (!isDue(lane)) {
      return;
    }
    const cycles = (paused.has(lane) ? paused.get(lane).cycles : 0) + 1;
    const wait = typeof retryMs === 'function' ? retryMs(cycles) : retryMs;
    paused.set(lane, { cycles, wait, due: Date.now() + wait });
  }

  //The next item to send: the first one of a lane that is due (or in force) and not in tried, a lane that worked last time first
  function nextItem(tried, force) {
    const open = items.filter((item) => !tried.has(laneOf(item)) && (force === true || force.has(laneOf(item)) || isDue(laneOf(item))));
    return open.find((item) => !paused.has(laneOf(item))) || open[0];
  }

  //tried: the lanes that failed in this flush
  async function flushItems(force, tried) {
    await enqueueOp(load);
    await expire();
    for (let head = nextItem(tried, force); head !== undefined; head = nextItem(tried, force)) {
      const lane = laneOf(head);
      let request;
      try {
        request = resolve(head);
      } catch (e) {
        log.error({ 'Error': e, 'Message': 'A stored request could not be prepared', 'Associated_Function': 'flush()' });
      }
      if (!request) {
        log.warn({ 'Message': 'A stored request is no longer valid and is dropped', 'Associated_Function': 'flush()' });
        await removeSent(head, 'refused');
        continue;
      }
      const result = await http.request(request);
      if (!result.ok && isRetryable(result)) {
        tried.add(lane);
        pause(lane);
        log.warn({ 'Message': `${size(lane)} request(s) stay in the outbox, next try in ${restOf(paused.get(lane))} ms`, 'Associated_Function': 'flush()' });
        continue;
      }
      paused.delete(lane);
      if (!result.ok) {
        log.error({ 'Message': `Request to ${redactUrl(request.url)} dropped: status ${result.status}, ${result.error}`, 'Associated_Function': 'flush()' });
      }
      await removeSent(head, result.ok ? 'sent' : 'refused');
    }
    //A lane without items has nothing to wait for
    for (const lane of [...paused.keys()]) {
      if (size(lane) === 0) {
        paused.delete(lane);
      }
    }
  }

  async function runFlush() {
    const tried = new Set();
    const isOpen = (item) => !tried.has(laneOf(item)) && (forced.has(laneOf(item)) || isDue(laneOf(item)));
    try {
      do {
        const force = forced;
        dirty = false;
        forced = new Set();
        if (force === true) {
          tried.clear();
        }
        await flushItems(force, tried);
        //A lane that failed a moment ago is not tried again for a message that came meanwhile
      } while (dirty && (forced === true || items.some(isOpen)));
    } catch (e) {
      log.error({ 'Error': e, 'Message': 'Flushing the outbox failed', 'Associated_Function': 'flush()' });
      items.forEach((item) => { if (!paused.has(laneOf(item))) { pause(laneOf(item)); } });
    } finally {
      forced = new Set();
      flushing = undefined;
      arm();
    }
  }

  //Sends the stored requests of the lanes that are due, in order. At most one flush runs: a call during a flush makes it look
  //again for new items when it is done
  function run() {
    if (flushing) {
      dirty = true;
      return flushing;
    }
    flushing = runFlush();
    return flushing;
  }

  //Tries the lanes given (without lanes: all) also during their pause
  function flush(lanes) {
    if (lanes === undefined) {
      forced = true;
    } else if (forced !== true) {
      lanes.forEach((lane) => forced.add(lane));
    }
    return run();
  }

  //Sends now, without waiting for the retry timer (the endpoint may work again), and starts the backoff over. A flush under way
  //finishes first, so a retry that it plans is replaced too
  function retryNow() {
    if (flushing) {
      return flushing.then(retryNow);
    }
    paused.clear();
    return flush();
  }

  const size = (lane) => (lane === undefined ? items : items.filter((item) => laneOf(item) === lane)).length;

  //When the next retry is planned (ms since 1970) for a lane, or the first of all lanes; undefined while none is planned
  function nextRetryAt(lane) {
    const dues = [...paused].filter(([name]) => lane === undefined || name === lane).map(([, state]) => state.due);
    return dues.length > 0 ? Math.min(...dues) : undefined;
  }

  //Resolves true once the request is stored (or at least kept in memory), false when it could not be queued.
  //It is sent in the background, and not before the next try of its lane while that is paused
  async function enqueue(given) {
    let queued = false;
    sequence++;
    const request = { ...given, id: given.id === undefined ? `${Date.now().toString(36)}${sequence}` : given.id, at: Date.now() };
    try {
      await enqueueOp(async () => {
        await load();
        items.push(request);
        try {
          enforceLimits();
        } catch (e) {
          const index = items.indexOf(request);
          if (index >= 0) {
            items.splice(index, 1);
          }
          throw e;
        }
        queued = items.indexOf(request) >= 0;
        await persist();
      });
    } catch (e) {
      log.error({ 'Error': e, 'Message': 'Queueing the request failed', 'Associated_Function': 'enqueue()' });
      queued = false;
    }
    if (queued && isDue(laneOf(request))) {
      run();
    }
    return queued;
  }

  return {
    enqueue,
    flush,
    flushDue: run,
    retryNow,
    size,
    has: (id) => items.some((item) => item.id === id),
    nextRetryAt,
    setResolve: (fn) => { resolve = fn; }
  };
}
