// A fake webhook endpoint for the macros that notify a target (Call_Feedback, Health_Monitor, Help_Button, Room_Usage)
import { commonCommands } from '../../scripts/simulator/devices/commands.js';

// Distinctive values, so a scan of the payloads, logs and storage finds them wherever they leak
export const URL = 'https://hooks.example.test/services/T000/SECRET-PATH-TOKEN';
export const HEADER = 'Bearer SECRET-HEADER-TOKEN';
// The configuration with the target; extra: more values of the macro configuration
export const targets = (extra = {}) => ({ targets: [{ type: 'webhook', url: URL, headers: { Authorization: HEADER } }], ...extra });
export const TARGETS = targets();

// The device settings HttpClient needs, and a room name
export const DEVICE_CONFIG = {
  'HttpClient Mode': 'On', 'HttpClient AllowHTTP': 'False', 'HttpClient AllowInsecureHTTPS': 'False', 'SystemUnit Name': 'Room 55'
};

export const OK = { StatusCode: 200, Body: '{}' };

// Answers requests to match with behave(request); the requests answered with success are collected in mock.http.ok
export function serve(mock, match, behave) {
  mock.http.ok ??= [];
  return mock.http.respond(match, (req) => {
    const response = behave(req);
    if (!(response instanceof Error) && response.fail === undefined && Number(response.StatusCode ?? 200) < 400) mock.http.ok.push(req);
    return response;
  });
}

// The endpoint answers 200 while mock.endpoint.up is true; otherwise the connection fails
export function accept(mock) {
  mock.endpoint = { up: true };
  // HttpClient Mode Off in the configuration of the mock makes every request fail, as on a device
  serve(mock, URL, () => (mock.endpoint.up && mock.getConfig('HttpClient Mode') !== 'Off'
    ? OK
    : new Error(`HttpClient cannot reach ${URL}`)));
}

// The device must already answer when the macro starts (a restart, or a start with an alert, sends at once).
// install(mock): the rule that answers (default: always 200), added by the first request while no rule exists
export const answeringAtStart = (install = (mock) => serve(mock, URL, () => OK)) => ({
  'httpclient post': (args, body, api) => {
    if (api.mock.http.rules.length === 0) install(api.mock);
    return commonCommands()['httpclient post'](args, body, api);
  }
});

export const posts = (mock) => mock.http.requests.filter((request) => request.method === 'POST');
// The JSON bodies of the requests that were answered with success
export const delivered = (mock) => (mock.http.ok ?? []).map((request) => JSON.parse(request.body));
