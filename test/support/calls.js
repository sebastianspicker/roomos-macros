// Calls of the device in the tests: the status Call as the feedback reports it (the mock's dial only counts the calls)
export const CALLS = 'SystemUnit State NumberOfActiveCalls';
export const CALL_DEFAULTS = { CallType: 'Video', Status: 'Connected' };

// defaults: fields every call gets unless it has its own; count: also sets the number of active calls
export function setCalls(mock, calls, { defaults = CALL_DEFAULTS, count = false } = {}) {
  mock.setStatus('Call', calls.map((call) => ({ ...defaults, ...call })));
  if (count) mock.setStatus(CALLS, String(calls.length));
}

// ms: the time the macro gets to react
export async function connectCall(run, remoteNumber, id = '1', { ms = 0 } = {}) {
  setCalls(run.mock, [{ id, RemoteNumber: remoteNumber }]);
  await run.clock.advance(ms);
}

// cause: more fields of the event CallDisconnect
export async function endCall(run, id = '1', { cause = {}, ms = 0 } = {}) {
  setCalls(run.mock, []);
  run.mock.emit('CallDisconnect', { CallId: id, ...cause });
  run.mock.setStatus(CALLS, '0');
  await run.clock.advance(ms);
}
