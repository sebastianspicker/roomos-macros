//Building blocks of the read-only diagnostic macros (Collection_Probe, USB_Mode_Diagnostics): a line prefix logger, scrub and redact for
//everything that is logged, one-line or chunked output, reads that never hang, questions with stable ids, and bounded event logging.
//The module reads nothing from the device itself and sends no command: the macros pass in what to read.

export const TIMEOUT_MS = 5000;
//A logged line stays below this many characters, a longer value is split into parts of CHUNK_SIZE characters
const LINE_LIMIT = 1000;
const CHUNK_SIZE = 900;

//Removes what must never be logged from a text: IP and MAC addresses and SIP/Webex style addresses
export function scrub(text) {
  return String(text)
    .replace(/\b\d{1,3}(\.\d{1,3}){3}\b/g, '<ip>')
    .replace(/\b(?:[0-9a-f]{1,4}:){4,7}[0-9a-f]{1,4}\b/gi, '<ip>')
    .replace(/\b[0-9a-f]{2}([:-][0-9a-f]{2}){5}\b/gi, '<mac>')
    .replace(/\b(?:sips?|webex|spark|tel|h323):[^\s,;"')]+/gi, '<uri>')
    .replace(/\S+@\S+/g, '<uri>');
}

export const errorText = e => scrub((e && e.message !== undefined && e.message !== '') ? e.message : String(e));

//The keys of a value with each leaf replaced by its type: 'string(12)', 'number', ...
export function shape(value) {
  if (Array.isArray(value)) {
    const items = value.slice(0, 3).map(shape);
    if (value.length > 3) {
      items.push(`+${value.length - 3} more`);
    }
    return items;
  }
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).map(key => [key, shape(value[key])]));
  }
  if (typeof value === 'string') {
    return `string(${value.length})`;
  }
  return value === null ? 'null' : typeof value;
}

//Only the leaves with one of the given names, with their path of keys (everything else is dropped)
export function pick(value, names) {
  if (Array.isArray(value)) {
    return value.map(item => pick(item, names));
  }
  if (!value || typeof value !== 'object') {
    return undefined;
  }
  const result = {};
  for (const key of Object.keys(value)) {
    const item = value[key];
    if (item && typeof item === 'object') {
      const inner = pick(item, names);
      if (inner !== undefined && JSON.stringify(inner) !== '{}' && JSON.stringify(inner) !== '[]') {
        result[key] = inner;
      }
    } else if (names.includes(key)) {
      result[key] = typeof item === 'string' ? scrub(item) : item;
    }
  }
  return result;
}

//Keys whose values identify the device or a person (Cameras Camera n SerialNumber / MacAddress, an IP address, a URI)
export const SECRET_KEY = /serial|address$|^ip(v[46])?$|uri$|email/i;

//The value with the values of those keys replaced; texts are not scrubbed here, a version like 11.28.1.5 would look like an IP
export function redact(value) {
  if (Array.isArray(value)) {
    return value.map(redact);
  }
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).map(key => [key, SECRET_KEY.test(key) && (value[key] === null || typeof value[key] !== 'object') ? '<redacted>' : redact(value[key])]));
  }
  return value;
}

export function serialise(value) {
  if (typeof value === 'string') {
    return value;
  }
  try {
    const text = JSON.stringify(redact(value));
    return text === undefined ? String(value) : text;
  } catch (e) {
    return `<not serialisable: ${errorText(e)}>`;
  }
}

//One line, or several lines of at most about 1000 characters: <head> (part i/n): ... (without the line prefix)
export function lines(head, value) {
  const text = serialise(value);
  const line = `${head}: ${text}`;
  if (line.length <= LINE_LIMIT) {
    return [line];
  }
  const parts = Math.ceil(text.length / CHUNK_SIZE);
  const result = [];
  for (let i = 0; i < parts; i++) {
    result.push(`${head} (part ${i + 1}/${parts}): ${text.slice(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE)}`);
  }
  return result;
}

//Resolves { value }, { error } or { timeout }, so one missing path or a hanging call never stops the run
export function attempt(fn, ms = TIMEOUT_MS) {
  return new Promise(resolve => {
    const timer = setTimeout(() => resolve({ timeout: true }), ms);
    Promise.resolve().then(fn).then(
      value => {
        clearTimeout(timer);
        resolve({ value });
      },
      e => {
        clearTimeout(timer);
        resolve({ error: errorText(e) });
      }
    );
  });
}

export const failed = result => result.timeout === true || result.error !== undefined;
export const show = result => (result.timeout ? '<timeout>' : result.error !== undefined ? `<unavailable: ${result.error}>` : result.value);

//The answer of Command UserInterface Extensions List as PanelId, Name, Location, Type and Visibility of each panel: never the XML of a panel
export function panelSummary(result) {
  const panels = [].concat((result && result.Extensions && result.Extensions.Panel) || []);
  return panels.map(panel => ({ PanelId: panel.PanelId, Name: panel.Name, Location: panel.Location, Type: panel.Type, Visibility: panel.Visibility }));
}

//A whole number of at least 0, else the fallback (a wrong value in a configuration block must not break the run)
export const countOr = (value, fallback) => (Number.isInteger(value) && value >= 0 ? value : fallback);
//Minutes (0 or more, may be fractional, at most MAX_MINUTES: a timer above 2^31-1 ms fires at once) -> milliseconds, else the fallback minutes
const MAX_MINUTES = 1440;
export const minutesToMs = (minutes, fallback) => Math.min(typeof minutes === 'number' && Number.isFinite(minutes) && minutes >= 0 ? minutes : fallback, MAX_MINUTES) * 60000;

//prefix: the text in the brackets in front of every line ([probe], [diag]).
//ask(label, fn, ms) logs "Q<nn> <label>: <value>" and remembers whether the question was answered; fn(q) may set q.answered = false
//to report a partial answer as unavailable. read(label, fn, ms) logs "<label>: <value>" and resolves the { value } | { error } | { timeout } result.
export function createProbe({ prefix }) {
  const questions = [];
  const say = text => console.log(`[${prefix}] ${text}`);
  const out = (head, value) => {
    for (const line of lines(head, value)) {
      say(line);
    }
  };

  async function ask(label, fn, ms = TIMEOUT_MS) {
    const q = { id: `Q${String(questions.length + 1).padStart(2, '0')}`, label, answered: true };
    questions.push(q);
    const result = await attempt(() => fn(q), ms);
    if (failed(result)) {
      q.answered = false;
    }
    out(`${q.id} ${label}`, show(result));
    return failed(result) ? undefined : result.value;
  }

  async function read(label, fn, ms = TIMEOUT_MS) {
    const result = await attempt(fn, ms);
    out(label, show(result));
    return result;
  }

  //One line per question, after all of them were asked
  function summary() {
    for (const q of questions) {
      say(`Summary ${q.id} ${q.answered ? 'answered' : 'unavailable'} ${q.label}`);
    }
  }

  return { say, out, ask, read, summary, questions };
}

//Bounded event logging. maxPerKind: at most this many lines per kind, then one line says the rest is suppressed.
//word: the word in front of the time in the line ("Event", "Status"). endAfter() switches all listeners off after a time window.
export function createEvents(probe, { maxPerKind, word = 'Event' }) {
  const max = countOr(maxPerKind, 20);
  const counts = {};
  const offs = [];
  let listening = true;

  //entry: { kind, format, word? }; subscribe(handler) registers the listener and returns the function that removes it
  function watch(entry, subscribe) {
    counts[entry.kind] = 0;
    const label = entry.word || word;
    const handler = payload => {
      if (!listening) {
        return;
      }
      counts[entry.kind]++;
      if (counts[entry.kind] > max) {
        if (counts[entry.kind] === max + 1) {
          probe.say(`${label} ${new Date().toISOString()} ${entry.kind}: suppressed, more than ${max} events`);
        }
        return;
      }
      let text;
      try {
        text = entry.format ? entry.format(payload) : payload;
      } catch (e) {
        text = `<not readable: ${errorText(e)}>`;
      }
      probe.out(`${label} ${new Date().toISOString()} ${entry.kind}`, text);
    };
    track(subscribe(handler));
  }

  //Remembers another function that removes a listener, so stop() removes it as well
  function track(off) {
    if (typeof off === 'function') {
      offs.push(off);
    }
  }

  //The off switch: the listeners log nothing from now on and are removed
  function stop() {
    listening = false;
    for (const off of offs.splice(0)) {
      try {
        off();
      } catch {
        //Already off
      }
    }
  }

  //After the window: stop(), then beforeEnd() (optional, may be async), then the line "Events end"
  function endAfter(minutes, beforeEnd) {
    const end = async () => {
      stop();
      if (beforeEnd) {
        await beforeEnd();
      }
      probe.say('Events end');
    };
    setTimeout(() => {
      end().catch(e => probe.say(`Events end failed: ${errorText(e)}`));
    }, minutesToMs(minutes, 30));
  }

  return { watch, track, stop, endAfter, isListening: () => listening };
}
