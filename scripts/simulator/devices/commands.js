//Commands of the offline xapi mock that the newer macros use (UI extensions, messages, HTTP, cameras, audio, standby ...).
//They are per-instance extraCommands of createMock() (never added to the global KNOWN_COMMANDS) and write plausible status,
//so the listeners of a reactive mock fire. What a command did is recorded on the mock (mock.ui, mock.records, mock.http ...).
//Status and config values in this mock are strings, as RoomOS macros receive them.

const unescapeXml = (text) => text.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const widgetIdsOfXml = (xml) => [...String(xml).matchAll(/<WidgetId>([\s\S]*?)<\/WidgetId>/g)].map((m) => unescapeXml(m[1].trim()));
const clamp = (n, min, max) => Math.min(max, Math.max(min, n));

const httpError = (code, body) => Object.assign(new Error(`HTTP ${code}`), { data: { StatusCode: String(code), Body: body } });

//Adds the recording state to the mock once
function ensureState(mock) {
  if (mock.commonState) return mock;
  mock.commonState = true;
  mock.widgets ??= new Map(); // WidgetId -> Value
  mock.panelXml ??= new Map(); // PanelId -> raw XML of the last save
  mock.ui ??= []; // { kind, args } of alerts, prompts, text inputs, ratings, web views
  mock.records ??= []; // { kind, args, body } of commands that only need to be recorded
  mock.bookings ??= [];
  mock.cameraPresets ??= [];
  mock.openPanels ??= new Set();
  mock.booted ??= false;
  mock.widgetIdsOf = (panelId) => widgetIdsOfXml(mock.panelXml.get(panelId) ?? '');
  mock.allWidgetIds = () => [...mock.panelXml.keys()].flatMap((id) => mock.widgetIdsOf(id));
  mock.recordsOf = (kind) => mock.records.filter((r) => r.kind === kind);
  if (!mock.http) {
    const rules = [];
    const http = {
      requests: [], // { method, url, args, body, rejected }
      inFlight: 0,
      rules,
      //match: (req) => boolean, a URL string (substring) or a RegExp; response: { StatusCode, Body, Headers }, a function
      //(req) => response, or { fail: StatusCode, Body }. { hold: true } keeps the answer back until the returned .release()
      respond(match, response) {
        const rule = { match, response, held: response?.hold === true, waiters: [], release() {
          this.held = false;
          for (const resolve of this.waiters.splice(0)) resolve();
        } };
        rules.unshift(rule);
        return rule;
      }
    };
    mock.http = http;
  }
  return mock;
}

const matches = (match, req) => {
  if (typeof match === 'function') return Boolean(match(req));
  if (match instanceof RegExp) return match.test(req.url);
  return req.url.includes(String(match));
};

function httpCommand(method) {
  return (args, body, { mock }) => {
    const http = mock.http;
    const url = Array.isArray(args?.Url) ? args.Url[0] : args?.Url;
    const req = { method, url: String(url ?? ''), args, body, rejected: false };
    http.requests.push(req);
    if (http.inFlight > 0) {
      req.rejected = true;
      return Promise.reject(new Error('No available http connections'));
    }
    http.inFlight++;
    const rule = http.rules.find((r) => matches(r.match, req));
    return new Promise((resolve) => {
      setImmediate(resolve);
    }).then(async () => {
      try {
        if (rule?.held) await new Promise((resolve) => rule.waiters.push(resolve));
        let response = rule?.response;
        if (typeof response === 'function') response = response(req);
        if (response instanceof Error) throw response;
        if (response === undefined) throw httpError(404, '');
        if (response.fail !== undefined) throw httpError(response.fail, response.Body ?? '');
        const code = Number(response.StatusCode ?? 200);
        const resBody = typeof response.Body === 'object' && response.Body !== null ? JSON.stringify(response.Body) : response.Body ?? '';
        if (code >= 400) throw httpError(code, resBody);
        return { StatusCode: String(code), Headers: response.Headers ?? [], Body: resBody };
      } finally {
        http.inFlight--;
      }
    });
  };
}

export function commonCommands() {
  const record = (kind) => (args, body, { mock }) => {
    mock.records.push({ kind, args, body });
    return {};
  };
  const ui = (kind) => (args, _body, { mock }) => {
    mock.ui.push({ kind, args });
    return {};
  };
  const setVolume = (api, level) => {
    const value = clamp(Math.round(Number(level)), 0, 100);
    api.status.set('Audio Volume', String(value));
    return {};
  };
  const currentVolume = (api) => Number(api.status.value('Audio Volume') ?? 0);
  const defaultVolume = (api) => Number(api.config.value('Audio DefaultVolume') ?? 50);
  const setState = (path, value) => (_args, _body, api) => {
    api.status.set(path, value);
    return {};
  };
  const cameraPosition = (api, args) => {
    for (const axis of ['Pan', 'Tilt', 'Zoom', 'Focus']) {
      if (args?.[axis] !== undefined) api.status.set(`Cameras Camera ${args.CameraId ?? 1} Position ${axis}`, String(args[axis]));
    }
  };

  const commands = {
    'userinterface extensions widget setvalue': (args, _body, { mock }) => {
      if (mock.strictWidgets === true && !mock.allWidgetIds().includes(args?.WidgetId)) {
        return Promise.reject(new Error(`No widget with WidgetId ${args?.WidgetId}`));
      }
      mock.widgets.set(args?.WidgetId, args?.Value);
      return {};
    },
    'userinterface extensions widget unsetvalue': (args, _body, { mock }) => {
      if (mock.strictWidgets === true && !mock.allWidgetIds().includes(args?.WidgetId)) {
        return Promise.reject(new Error(`No widget with WidgetId ${args?.WidgetId}`));
      }
      mock.widgets.delete(args?.WidgetId);
      return {};
    },
    'userinterface extensions panel open': (args, _body, { mock }) => {
      mock.openPanels.add(args?.PanelId);
      mock.records.push({ kind: 'panel open', args });
      return {};
    },
    'userinterface extensions panel close': (args, _body, { mock }) => {
      mock.openPanels.clear();
      mock.records.push({ kind: 'panel close', args });
      return {};
    },
    //Keeps the built-in behaviour (the panel records must not gain fields) and additionally stores the raw XML
    'userinterface extensions panel save': (args, body, api) => {
      const result = api.builtin('userinterface extensions panel save', args, body);
      return result.then((value) => {
        api.mock.panelXml.set(args.PanelId, String(body ?? ''));
        return value;
      });
    },
    //Name/Color/Icon updates of an existing panel (recorded in mock.panelUpdates); Visibility updates stay with the built-in
    'userinterface extensions panel update': (args, _body, api) => {
      if (args?.Visibility !== undefined) return api.builtin('userinterface extensions panel update', args);
      const panel = api.mock.panels.get(args?.PanelId);
      if (!panel) return Promise.reject(new Error(`No panel with PanelId ${args?.PanelId}`));
      for (const field of ['Name', 'Color', 'Icon']) if (args[field] !== undefined) panel[field] = args[field];
      (api.mock.panelUpdates ??= []).push({ PanelId: args.PanelId, Name: args.Name, Color: args.Color });
      return {};
    },
    'userinterface message alert display': ui('alert display'),
    'userinterface message alert clear': ui('alert clear'),
    'userinterface message prompt display': ui('prompt display'),
    'userinterface message prompt clear': ui('prompt clear'),
    'userinterface message textinput display': ui('textinput display'),
    'userinterface message textinput clear': ui('textinput clear'),
    'userinterface message rating display': ui('rating display'),
    'userinterface webview display': ui('webview display'),
    'userinterface webview clear': ui('webview clear'),
    'message send': (args, _body, { mock, emitLater }) => {
      //MaxLength of the documented value space (RoomOS 11.28); the macros stay far below it (macros/shared/bus.js)
      if (String(args?.Text ?? '').length > 8192) return Promise.reject(new Error('Text is longer than 8192 characters'));
      mock.records.push({ kind: 'message send', args });
      emitLater('Message Send', { Text: args?.Text });
      return {};
    },
    'bookings list': (_args, _body, { mock }) => ({ Booking: mock.bookings }),
    'camera preset list': (_args, _body, { mock }) => ({ Preset: mock.cameraPresets.map((preset) => ({ ...preset })) }),
    'camera preset activate': (args, _body, { mock }) => {
      if (!mock.cameraPresets.some((p) => String(p.PresetId) === String(args?.PresetId))) return Promise.reject(new Error('Preset not found'));
      mock.records.push({ kind: 'camera preset activate', args });
      return {};
    },
    'camera preset store': (args, _body, { mock }) => {
      const preset = { PresetId: String(args?.PresetId ?? mock.cameraPresets.length + 1), Name: args?.Name ?? '', CameraId: String(args?.CameraId ?? 1) };
      const index = mock.cameraPresets.findIndex((p) => String(p.PresetId) === preset.PresetId);
      if (index >= 0) mock.cameraPresets[index] = preset;
      else mock.cameraPresets.push(preset);
      mock.records.push({ kind: 'camera preset store', args });
      return { PresetId: preset.PresetId };
    },
    'camera preset remove': (args, _body, { mock }) => {
      mock.cameraPresets = mock.cameraPresets.filter((p) => String(p.PresetId) !== String(args?.PresetId));
      mock.records.push({ kind: 'camera preset remove', args });
      return {};
    },
    'camera positionset': (args, _body, api) => {
      api.mock.records.push({ kind: 'camera positionset', args });
      cameraPosition(api, args);
      return {};
    },
    'camera positionreset': (args, _body, api) => {
      api.mock.records.push({ kind: 'camera positionreset', args });
      cameraPosition(api, { CameraId: args?.CameraId, Pan: 0, Tilt: 0, Zoom: 0 });
      return {};
    },
    'camera ramp': record('camera ramp'),
    'cameras speakertrack activate': setState('Cameras SpeakerTrack Status', 'Active'),
    'cameras speakertrack deactivate': setState('Cameras SpeakerTrack Status', 'Inactive'),
    'video input setmainvideosource': (args, _body, api) => {
      api.status.set('Video Input MainVideoSource', String(args?.ConnectorId ?? args?.SourceId));
      api.mock.records.push({ kind: 'video input setmainvideosource', args });
      return {};
    },
    'video input mainvideo mute': setState('Video Input MainVideoMute', 'On'),
    'video input mainvideo unmute': setState('Video Input MainVideoMute', 'Off'),
    'audio volume set': (args, _body, api) => (Number.isInteger(Number(args?.Level)) && args.Level >= 0 && args.Level <= 100
      ? setVolume(api, args.Level) : Promise.reject(new Error(`Level must be 0 to 100: ${args?.Level}`))),
    'audio volume increase': (args, _body, api) => setVolume(api, currentVolume(api) + Number(args?.Steps ?? 1)),
    'audio volume decrease': (args, _body, api) => setVolume(api, currentVolume(api) - Number(args?.Steps ?? 1)),
    'audio volume settodefault': (_args, _body, api) => setVolume(api, defaultVolume(api)),
    'audio microphones togglemute': (_args, _body, api) => {
      api.status.set('Audio Microphones Mute', api.status.value('Audio Microphones Mute') === 'On' ? 'Off' : 'On');
      return {};
    },
    'standby activate': setState('Standby State', 'Standby'),
    'standby deactivate': setState('Standby State', 'Off'),
    'standby halfwake': setState('Standby State', 'Halfwake'),
    'dial': (args, _body, api) => {
      api.mock.records.push({ kind: 'dial', args });
      api.status.set('SystemUnit State NumberOfActiveCalls', '1');
      return { CallId: 1 };
    },
    'call disconnect': (args, _body, api) => {
      api.mock.records.push({ kind: 'call disconnect', args });
      api.status.set('SystemUnit State NumberOfActiveCalls', '0');
      return {};
    },
    'call dtmfsend': record('call dtmfsend'),
    'systemunit boot': (args, _body, { mock }) => {
      mock.records.push({ kind: 'systemunit boot', args });
      mock.booted = true;
      return {};
    },
    'callhistory deleteall': record('callhistory deleteall'),
    'webengine deletestorage': record('webengine deletestorage')
  };
  for (const method of ['get', 'post', 'put', 'patch', 'delete']) commands[`httpclient ${method}`] = httpCommand(method.toUpperCase());

  //Every handler starts by making sure the recording state exists
  return Object.fromEntries(Object.entries(commands).map(([key, fn]) => [key, (args, body, api) => {
    ensureState(api.mock);
    return fn(args, body, api);
  }]));
}

export { ensureState as prepareMock };
