//Offline mock of the Cisco RoomOS xapi object. Supports both API styles:
//  string: xapi.command(path, args, body), xapi.config.get/set(path), xapi.status.get/on(path), xapi.event.on(path)
//  proxy:  xapi.Command.A.B(args, body), xapi.Config.A.B.get/set/on, xapi.Status.A.B.get/on, xapi.Event.A.B.on

//--- Schema ---------------------------------------------------------------------------------------------
//Config paths the macros use (the 2-5-0 macro and the 2-2-12 fixture) with their allowed values. Setting any other
//path, or a value outside the enum, rejects like a real device. Reading an unknown path rejects as before.
const ON_OFF = ['On', 'Off'];
const enumOf = (values) => (v) => typeof v === 'string' && values.includes(v);
const intRange = (min, max) => (v) =>
  (typeof v === 'number' ? Number.isInteger(v) : typeof v === 'string' && /^-?\d+$/.test(v)) && Number(v) >= min && Number(v) <= max;

export const CONFIG_SCHEMA = [
  [/^UserInterface Language$/i, enumOf(['English', 'German', 'French', 'Spanish', 'Italian'])],
  [/^Video Monitors$/i, enumOf(['Auto', 'Single', 'Dual', 'DualPresentationOnly', 'Triple', 'TriplePresentationOnly'])],
  [/^Video Output Connector \d+ MonitorRole$/i, enumOf(['Auto', 'First', 'Second', 'Third', 'PresentationOnly', 'Recorder'])],
  [/^Video Output Connector \d+ Location HorizontalOffset$/i, intRange(-100, 100)],
  [/^Video Presentation DefaultSource$/i, intRange(1, 8)],
  [/^Audio Output Line 1 Mode$/i, enumOf(ON_OFF)],
  [/^Audio Output Line 1 OutputType$/i, enumOf(['LocalOutput', 'Microphone', 'Loudspeaker', 'Loopback'])],
  [/^Audio Output HDMI 2 Mode$/i, enumOf(ON_OFF)],
  [/^Audio Microphones AGC$/i, enumOf(ON_OFF)],
  [/^UserInterface Features HideAll$/i, enumOf(['True', 'False'])],
  [/^Video Output Connector \d+ Resolution$/i, (v) => typeof v === 'string' && (v === 'Auto' || /^\d{3,4}_\d{3,4}_\d{2,3}$/.test(v))],
  [/^Video Output HDMI Passthrough Allowed$/i, enumOf(['True', 'False'])]
];

//Commands the mock implements. Anything else rejects. The last three are only used by the 2-2-12 fixture (the
//2-5-0 macro never deactivates itself, removes its panels or restarts the macro runtime; tests assert that).
export const KNOWN_COMMANDS = new Set([
  'macros macro get', 'macros macro save',
  'presentation start', 'presentation stop',
  'video selfview set',
  'conference donotdisturb activate', 'conference donotdisturb deactivate',
  'audio vumeter start', 'audio vumeter stop',
  'audio microphones mute', 'audio microphones unmute',
  'userinterface extensions list', 'userinterface extensions panel save', 'userinterface extensions panel update',
  'userinterface message alert display', 'userinterface message alert clear',
  'userinterface message prompt display', 'userinterface message prompt clear', 'userinterface message textinput display',
  'macros macro deactivate', 'macros runtime restart', 'userinterface extensions panel remove',
  //the bus of the collection (USB mode publishes usb-mode/state): accepted, no event unless a test adds one
  'message send'
]);

//Why a text is not well-formed XML (tags that do not match, a bare & or <), or undefined. Enough for the panels of the macros
export function xmlProblem(xml) {
  const open = [];
  const text = xml.replace(/<\?[\s\S]*?\?>|<!--[\s\S]*?-->/g, '');
  const tag = /<(\/?)([A-Za-z_][\w.-]*)((?:\s+[\w:.-]+="[^"<]*")*)\s*(\/?)>/g;
  let rest = '';
  let last = 0;
  for (const match of text.matchAll(tag)) {
    rest += text.slice(last, match.index) + match[3];
    last = match.index + match[0].length;
    if (match[1]) {
      if (open.pop() !== match[2]) return `</${match[2]}> closes nothing`;
    } else if (!match[4]) {
      open.push(match[2]);
    }
  }
  rest += text.slice(last);
  if (open.length > 0) return `<${open.at(-1)}> is not closed`;
  if (rest.includes('<')) return 'a < that is no tag';
  return /&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[\da-f]+);)/i.test(rest) ? 'a bare &' : undefined;
}

//Storage text -> the macro's object; same search as macros/shared/storage.js: from the first '{' to one of the last '}',
//so a trailing comment or code that contains '}' is skipped
export function parseStoreContent(content) {
  const start = content.indexOf('{');
  for (let end = content.lastIndexOf('}'), tries = 0; start >= 0 && end > start && tries < 50; end = content.lastIndexOf('}', end - 1), tries++) {
    try {
      return JSON.parse(content.slice(start, end + 1));
    } catch {
      //try the previous '}'
    }
  }
  throw new Error('no JSON object found in the storage content');
}

const unescapeXml = (text) => text.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

const normSegments = (path) => String(path).split(/\s+/).filter(Boolean);
const keyOf = (path) => normSegments(path).join(' ').toLowerCase();

//A keyed store (config or status) with case-insensitive paths that keeps the original case.
//`onChange(segments, value)` (optional) is called when a set() changes the value, not for the initial content.
function createStore(initial = {}, onChange) {
  const map = new Map(); // lowercase key -> { segments, value }
  let ready = false;
  const store = {
    set(path, value) {
      const segments = normSegments(path);
      const key = segments.join(' ').toLowerCase();
      const old = map.get(key);
      map.set(key, { segments, value });
      if (ready && onChange && (!old || JSON.stringify(old.value) !== JSON.stringify(value))) onChange(segments, value);
    },
    has: (path) => map.has(keyOf(path)),
    entries: () => [...map.values()].map(({ segments, value }) => [segments.join(' '), value]),
    value: (path) => map.get(keyOf(path))?.value,
    //Exact key -> value; prefix -> object of children (nested when deeper); unknown -> undefined
    read(path) {
      const key = keyOf(path);
      if (map.has(key)) return { found: true, value: map.get(key).value };
      const depth = normSegments(path).length;
      const prefix = key + ' ';
      let result;
      for (const [k, entry] of map) {
        if (!k.startsWith(prefix)) continue;
        result ??= {};
        let node = result;
        const rest = entry.segments.slice(depth);
        rest.forEach((seg, i) => {
          if (i === rest.length - 1) node[seg] = entry.value;
          else node = node[seg] ??= {};
        });
      }
      return result === undefined ? { found: false } : { found: true, value: result };
    }
  };
  for (const [path, value] of Object.entries(initial)) store.set(path, value);
  ready = true;
  return store;
}

//Opt-in status of a device with room sensors (a profile such as the Room 55 has none, and the mock adds none by itself).
//APPROXIMATION: the paths and the value format are the ASSUMPTIONS of Health_Monitor, not a dump of a device. A test passes it as `status`
export const ROOM_SENSOR_STATUS = {
  'RoomAnalytics AmbientTemperature': '22.5',
  'RoomAnalytics RelativeHumidity': '45',
  'RoomAnalytics AirQuality Index': '12'
};

//The same three values reported by a connected Room Navigator with this ID (under Status Peripherals ConnectedDevice <id> RoomAnalytics)
export const navigatorSensorStatus = (id = '1001', { temperature = '21.0', humidity = '38', airQuality = '7' } = {}) => ({
  'Peripherals ConnectedDevice': [{ ID: id, Type: 'Navigator', Name: 'Cisco Room Navigator', Status: 'Connected' }],
  [`Peripherals ConnectedDevice ${id} RoomAnalytics AmbientTemperature`]: temperature,
  [`Peripherals ConnectedDevice ${id} RoomAnalytics RelativeHumidity`]: humidity,
  [`Peripherals ConnectedDevice ${id} RoomAnalytics AirQuality Index`]: airQuality
});

//Options (all optional, all off by default, so a mock without them behaves as it always did):
//  reactive: true            status and config changes notify listeners (exact path: the value; every ancestor path:
//                            the nested partial object, like RoomOS feedback), asynchronously and only on a change
//  emptyListRejects: true    a status path whose value is an empty list rejects with "No match on address expression", like the
//                            assumed behaviour of a device for an empty list (default: it resolves with [])
//  docs: { 'Configuration Audio DefaultVolume': { ValueSpace: ... } }   what xapi.doc(path) returns
//  extraConfigSchema: [[regex, validator], ...]   checked before CONFIG_SCHEMA, for this mock only
//  extraCommands: { 'lowercase command key': (args, body, api) => Promise | value }   known commands of this mock only;
//                            api = { mock, status, config, emit, emitLater, builtin(key, args, body) }
export function createMock(initial = {}) {
  const reactive = initial.reactive === true;
  const emptyListRejects = initial.emptyListRejects === true;
  const extraSchema = initial.extraConfigSchema ?? [];
  const extraCommands = new Map(Object.entries(initial.extraCommands ?? {}).map(([k, fn]) => [k.toLowerCase(), fn]));
  const docs = new Map(Object.entries(initial.docs ?? {}).map(([k, v]) => [keyOf(k), v]));
  const notifyChange = (kind) => (segments, value) => {
    if (!reactive) return;
    for (let i = segments.length; i >= 1; i--) {
      let payload = value;
      for (let j = segments.length - 1; j >= i; j--) payload = { [segments[j]]: payload };
      emitKind(kind, segments.slice(0, i).join(' '), payload);
    }
  };
  const config = createStore(initial.config, notifyChange('config'));
  const status = createStore({ 'Conference Presentation LocalInstance': [], ...initial.status }, notifyChange('status'));
  const listeners = new Map(); // lowercase path -> Set of { cb, kind }
  const macros = new Map(Object.entries(initial.macros ?? {}));
  if (!macros.has('USB_Mode_Version_2')) macros.set('USB_Mode_Version_2', '/* USB mode macro */');
  const panels = new Map(); // PanelId -> { PanelId, Name, Visibility, ... }, what Extensions List returns
  for (const panel of initial.panels ?? []) panels.set(panel.PanelId, { Origin: 'local', ActivityType: 'Custom', Visibility: 'Auto', ...panel });

  const mock = {
    commands: [],
    configLog: [],
    macros,
    panels,
    activity: 0, // bumped on every xapi call, used by the harness to detect quiet periods
    presentationActive: false,
    presentationSource: undefined,
    hiddenFromListing: new Set(), // macros that exist, but are missing in the listing of Macros Macro Get (a listing that lags behind)
    emptyGetOfMissingMacro: false, // a Macros Macro Get by name of a missing macro resolves with { Macro: [] } instead of rejecting
    suppressPresentationStarted: false, // a test can switch the PresentationPreviewStarted event of Presentation Start off
    logs: []
  };
  const failures = new Map(); // lowercase command key -> [{ error, times, match }]
  const configFailures = []; // { key, method: 'get' | 'set', error, times }
  const statusFailures = new Map(); // lowercase status path -> { error, times }
  const hungStatuses = new Set(); // lowercase status paths whose get never answers
  const hungConfigs = new Set(); // lowercase configuration paths whose get never answers
  const holds = new Map(); // lowercase command key -> hold
  const afterHooks = new Map(); // lowercase command key -> [{ fn, times }]

  const noMatch = () => Promise.reject(new Error('No match on address expression'));

  const registrationFailures = new Map(); // lowercase path -> error thrown when a listener is registered

  function onKind(kind, path, cb) {
    const key = keyOf(path);
    if (registrationFailures.has(key)) throw registrationFailures.get(key);
    if (!listeners.has(key)) listeners.set(key, new Set());
    const entry = { cb, kind };
    listeners.get(key).add(entry);
    return () => listeners.get(key)?.delete(entry);
  }
  const on = (path, cb) => onKind('event', path, cb);
  //Fires once, returns the unsubscribe function
  function onceKind(kind, path, cb) {
    const off = onKind(kind, path, (payload) => {
      off();
      cb(payload);
    });
    return off;
  }

  mock.emit = (path, payload) => {
    for (const { cb } of [...(listeners.get(keyOf(path)) ?? [])]) cb(payload);
  };
  //pendingEmits: notifications scheduled by a reactive change that were not delivered yet
  mock.pendingEmits = 0;
  function emitKind(kind, path, payload) {
    mock.pendingEmits++;
    setImmediate(() => {
      mock.pendingEmits--;
      for (const entry of [...(listeners.get(keyOf(path)) ?? [])]) if (entry.kind === kind) entry.cb(payload);
    });
  }

  function takeConfigFailure(path, method) {
    const key = keyOf(path);
    const entry = configFailures.find((f) => f.key === key && f.method === method && f.times > 0);
    if (!entry) return undefined;
    entry.times--;
    return entry.error;
  }

  function configGet(path) {
    mock.activity++;
    if (hungConfigs.has(keyOf(path))) return new Promise(() => { });
    const failure = takeConfigFailure(path, 'get');
    if (failure) return Promise.reject(failure);
    const r = config.read(path);
    return r.found ? Promise.resolve(r.value) : noMatch();
  }

  function configSet(path, value) {
    mock.activity++;
    const name = normSegments(path).join(' ');
    if (value === undefined || value === null) {
      return Promise.reject(new Error(`Invalid value for ${name}`));
    }
    const schema = [...extraSchema, ...CONFIG_SCHEMA].find(([pattern]) => pattern.test(name));
    if (!schema) return Promise.reject(new Error(`No match on address expression: ${name}`));
    if (!schema[1](value)) return Promise.reject(new Error(`Invalid value for ${name}: ${JSON.stringify(value)}`));
    const failure = takeConfigFailure(path, 'set');
    if (failure) return Promise.reject(failure);
    config.set(path, value);
    mock.configLog.push({ path: name, value });
    return Promise.resolve();
  }

  function statusGet(path) {
    mock.activity++;
    const key = keyOf(path);
    if (hungStatuses.has(key)) return new Promise(() => { });
    for (const [failed, entry] of statusFailures) {
      if (entry.times > 0 && (key === failed || key.startsWith(`${failed} `) || failed.startsWith(`${key} `))) {
        entry.times--;
        return Promise.reject(entry.error);
      }
    }
    const r = status.read(path);
    if (emptyListRejects && r.found && Array.isArray(r.value) && r.value.length === 0) return noMatch();
    return r.found ? Promise.resolve(r.value) : noMatch();
  }

  function emitLater(path, payload) {
    setImmediate(() => mock.emit(path, payload));
  }

  const panelList = () => [...panels.values()].map((panel) => ({ ...panel }));

  //Runs a known command; after-hooks run once it has been applied, before it resolves
  function execute(key, args, body) {
    const result = apply(key, args, body);
    for (const hook of afterHooks.get(key) ?? []) {
      if (hook.times > 0) {
        hook.times--;
        hook.fn(mock, args, body);
      }
    }
    return result;
  }

  const commandApi = {
    mock,
    status: { set: (path, value) => status.set(path, value), value: (path) => status.value(path), has: (path) => status.has(path) },
    config: { value: (path) => config.value(path), has: (path) => config.has(path) },
    emit: (path, payload) => mock.emit(path, payload),
    emitLater: (path, payload) => emitLater(path, payload),
    builtin: (key, args, body) => apply(key, args, body, true)
  };

  function apply(key, args, body, skipExtra = false) {
    if (!skipExtra && extraCommands.has(key)) {
      try {
        return Promise.resolve(extraCommands.get(key)(args, body, commandApi));
      } catch (error) {
        return Promise.reject(error);
      }
    }
    switch (key) {
      case 'macros macro get': {
        const name = args?.Name;
        if (name === undefined) {
          const withContent = args?.Content === 'True' || args?.Content === true;
          return Promise.resolve({
            Macro: [...macros].filter(([Name]) => !mock.hiddenFromListing.has(Name))
              .map(([Name, Content]) => (withContent ? { Name, Content } : { Name }))
          });
        }
        if (!macros.has(name) && mock.emptyGetOfMissingMacro) return Promise.resolve({ Macro: [] });
        if (!macros.has(name)) return Promise.reject(new Error(`Macro not found: ${name}`));
        return Promise.resolve({ Macro: [{ Name: name, Content: macros.get(name) }] });
      }
      case 'macros macro save':
        macros.set(args?.Name, body);
        return Promise.resolve({});
      case 'video selfview set':
        for (const [arg, statusKey] of [
          ['Mode', 'Mode'],
          ['FullscreenMode', 'FullscreenMode'],
          ['OnMonitorRole', 'OnMonitorRole'],
          ['PIPPosition', 'PIPPosition']
        ]) {
          if (args?.[arg] !== undefined) status.set(`Video Selfview ${statusKey}`, args[arg]);
        }
        return Promise.resolve({});
      case 'presentation start': {
        const source = args?.ConnectorId ?? config.value('Video Presentation DefaultSource');
        const signal = status.value(`Video Input Connector ${source} SignalState`);
        if (signal !== undefined && signal !== 'OK') {
          //The command succeeds, then the device notices that there is nothing to share
          mock.presentationActive = false;
          mock.presentationSource = undefined;
          status.set('Conference Presentation LocalInstance', []);
          emitLater('PresentationPreviewStopped', { Cause: 'noSignal', LocalSource: source });
          return Promise.resolve({});
        }
        mock.presentationActive = true;
        mock.presentationSource = source;
        status.set('Conference Presentation LocalInstance', [{ Source: source }]);
        if (!mock.suppressPresentationStarted) emitLater('PresentationPreviewStarted', { LocalSource: source });
        return Promise.resolve({});
      }
      case 'presentation stop':
        if (mock.presentationActive) {
          const source = mock.presentationSource;
          mock.presentationActive = false;
          mock.presentationSource = undefined;
          status.set('Conference Presentation LocalInstance', []);
          emitLater('PresentationPreviewStopped', { Cause: 'userRequested', LocalSource: source });
        }
        return Promise.resolve({});
      case 'conference donotdisturb activate':
        status.set('Conference DoNotDisturb', 'Active');
        return Promise.resolve({});
      case 'conference donotdisturb deactivate':
        status.set('Conference DoNotDisturb', 'Inactive');
        return Promise.resolve({});
      case 'audio microphones mute':
        status.set('Audio Microphones Mute', 'On');
        return Promise.resolve({});
      case 'audio microphones unmute':
        status.set('Audio Microphones Mute', 'Off');
        return Promise.resolve({});
      case 'userinterface extensions list':
        return Promise.resolve({ Extensions: panels.size ? { Panel: panelList() } : {} });
      case 'userinterface extensions panel save': {
        const name = /<Name>([\s\S]*?)<\/Name>/.exec(String(body ?? ''))?.[1];
        if (!args?.PanelId || name === undefined) return Promise.reject(new Error('Invalid panel XML'));
        const problem = xmlProblem(String(body));
        if (problem) return Promise.reject(new Error(`Invalid panel XML: ${problem}`));
        const existing = panels.get(args.PanelId);
        const head = String(body).replace(/<Page>[\s\S]*<\/Page>/, '');
        const listed = Object.fromEntries(['Order', 'Location', 'Icon', 'Color']
          .map((field) => [field, new RegExp(`<${field}>([^<]*)</${field}>`).exec(head)?.[1]]).filter(([, value]) => value !== undefined));
        panels.set(args.PanelId, {
          Origin: 'local', ActivityType: 'Custom', ...existing, PanelId: args.PanelId, Name: unescapeXml(name), Visibility: existing?.Visibility ?? 'Auto', ...listed
        });
        return Promise.resolve({});
      }
      case 'userinterface extensions panel update':
        if (!['Auto', 'Hidden'].includes(args?.Visibility)) return Promise.reject(new Error(`Invalid Visibility: ${args?.Visibility}`));
        //A panel that is not saved (yet) is not an error: the macros update panels of other macros blindly as well
        if (panels.has(args.PanelId)) panels.get(args.PanelId).Visibility = args.Visibility;
        return Promise.resolve({});
      case 'userinterface extensions panel remove':
        panels.delete(args?.PanelId);
        return Promise.resolve({});
      default:
        //audio vumeter start/stop, alerts, prompts, text input, macro deactivate, runtime restart: accepted, no state
        return Promise.resolve({});
    }
  }

  function command(path, args, body) {
    mock.activity++;
    const normalised = normSegments(path).join(' ');
    const key = normalised.toLowerCase();
    mock.commands.push({ path: normalised, key, args, body });
    const entry = (failures.get(key) ?? []).find((f) => f.times > 0 && (!f.match || f.match(args, body)));
    if (entry) {
      entry.times--;
      return Promise.reject(entry.error);
    }
    if (!KNOWN_COMMANDS.has(key) && !extraCommands.has(key)) return Promise.reject(new Error(`Unknown command: ${normalised}`));
    const hold = holds.get(key);
    if (hold && !hold.released) {
      hold.arrivals++;
      return new Promise((resolve) => hold.pending.push(resolve)).then(() => execute(key, args, body));
    }
    return execute(key, args, body);
  }

  //--- Proxy API ---
  const METHODS = new Set(['get', 'set', 'on', 'once']);

  function invoke(root, segments, method, a) {
    const path = segments.join(' ');
    if (root === 'Config') {
      if (method === 'get') return configGet(path);
      if (method === 'set') return configSet(path, a[0]);
      return (method === 'once' ? onceKind : onKind)('config', path, a[0]);
    }
    if (root === 'Status') {
      if (method === 'get') return statusGet(path);
      if (method === 'on') return onKind('status', path, a[0]);
      if (method === 'once') return onceKind('status', path, a[0]);
    }
    if (root === 'Event' && method === 'on') return onKind('event', path, a[0]);
    if (root === 'Event' && method === 'once') return onceKind('event', path, a[0]);
    throw new TypeError(`xapi.${root}.${path}.${method}() is not supported by the mock`);
  }

  function node(root, segments) {
    return new Proxy(function () { }, {
      get(_target, prop) {
        //`then` must be undefined so awaiting a node does not hang
        if (typeof prop === 'symbol' || prop === 'then') return undefined;
        if (root !== 'Command' && METHODS.has(prop)) return (...a) => invoke(root, segments, prop, a);
        return node(root, [...segments, String(prop)]);
      },
      apply(_target, _this, a) {
        if (root !== 'Command') throw new TypeError(`xapi.${root}.${segments.join('.')} is not callable`);
        return command(segments.join(' '), a[0], a[1]);
      }
    });
  }

  //--- String API + proxy roots ---
  mock.command = command;
  mock.config = { get: configGet, set: configSet, on: (path, cb) => onKind('config', path, cb), once: (path, cb) => onceKind('config', path, cb) };
  mock.status = { get: statusGet, on: (path, cb) => onKind('status', path, cb), once: (path, cb) => onceKind('status', path, cb) };
  mock.event = { on, once: (path, cb) => onceKind('event', path, cb) };
  //The shape of the returned doc objects (ValueSpace type/Value/Min/Max) is an assumption, to be verified on a device
  mock.doc = (path) => {
    mock.activity++;
    const doc = docs.get(keyOf(Array.isArray(path) ? path.join(' ') : path));
    return doc === undefined ? noMatch() : Promise.resolve(structuredClone(doc));
  };
  mock.Command = node('Command', []);
  mock.Config = node('Config', []);
  mock.Status = node('Status', []);
  mock.Event = node('Event', []);

  //--- Test helpers ---
  //Like the `presentation stop` command, but with a chosen Cause and without a logged command
  mock.stopPresentation = (cause = 'noSignal') => {
    const source = mock.presentationSource;
    mock.presentationActive = false;
    mock.presentationSource = undefined;
    status.set('Conference Presentation LocalInstance', []);
    emitLater('PresentationPreviewStopped', { Cause: cause, LocalSource: source });
  };
  mock.setStatus = (path, value) => status.set(path, value);
  //Stores a config value without validation or logging (any type, e.g. the number 0 or -1 for an offset)
  mock.setConfig = (path, value) => config.set(path, value);
  //times: how many calls fail (default all); match(args, body) narrows it to some calls of the command
  mock.failCommand = (key, error = new Error(`${key} failed`), { times = Infinity, match } = {}) => {
    const k = key.toLowerCase();
    if (!failures.has(k)) failures.set(k, []);
    failures.get(k).push({ error: error instanceof Error ? error : new Error(String(error)), times, match });
  };
  mock.clearFailures = () => {
    failures.clear();
    configFailures.length = 0;
    statusFailures.clear();
    hungStatuses.clear();
    hungConfigs.clear();
  };
  //Registering a listener (.on) for this path throws, like a path the device does not know
  mock.failRegistration = (path, error = new Error(`Unknown path ${path}`)) => registrationFailures.set(keyOf(path), error);
  //Status get of this path (and everything below / above it) rejects; times: how many reads (default all)
  mock.failStatus = (path, error = new Error(`Status ${path} failed`), { times = Infinity } = {}) => statusFailures.set(keyOf(path), { error, times });
  //Status get of exactly this path never answers
  mock.hangStatus = (path) => hungStatuses.add(keyOf(path));
  //Config get of exactly this path never answers
  mock.hangConfigGet = (path) => hungConfigs.add(keyOf(path));
  mock.failConfigGet = (path, error = new Error(`Config get ${path} failed`), { times = Infinity } = {}) =>
    configFailures.push({ key: keyOf(path), method: 'get', error, times });
  mock.failConfigSet = (path, error = new Error(`Config set ${path} failed`), { times = Infinity } = {}) =>
    configFailures.push({ key: keyOf(path), method: 'set', error, times });
  //Commands with this key wait (after being logged) until hold.release(); hold.arrivals counts the waiting calls
  mock.hold = (key) => {
    const hold = {
      arrivals: 0,
      released: false,
      pending: [],
      release() {
        this.released = true;
        for (const resolve of this.pending.splice(0)) resolve();
      }
    };
    holds.set(key.toLowerCase(), hold);
    return hold;
  };
  //fn(mock, args, body) runs after the command was applied and before it resolves (e.g. another macro saving
  //the storage right after this macro did)
  mock.after = (key, fn, { times = 1 } = {}) => {
    const k = key.toLowerCase();
    if (!afterHooks.has(k)) afterHooks.set(k, []);
    afterHooks.get(k).push({ fn, times });
  };
  //A panel of another macro (e.g. Join Zoom)
  mock.addPanel = (panel) => panels.set(panel.PanelId, { Origin: 'local', ActivityType: 'Custom', Visibility: 'Auto', ...panel });
  mock.panelVisibility = (panelId) => panels.get(panelId)?.Visibility;
  //Whole content of the stores as { path: value }, to boot a second mock with the same state
  mock.dumpConfig = () => Object.fromEntries(config.entries());
  mock.dumpStatus = () => Object.fromEntries(status.entries());
  mock.getConfig = (path) => config.value(path);
  mock.getStatus = (path) => status.value(path);
  mock.commandsOf = (key) => mock.commands.filter((c) => c.key === key.toLowerCase());
  //The parsed content of a storage macro (the USB mode macro's own one by default)
  mock.getStore = (name = 'USB_Mode_Storage') => {
    const content = macros.get(name);
    if (content === undefined) return undefined;
    return parseStoreContent(content);
  };

  return mock;
}
