// Flows that several Join_Zoom tests share: filling the form of the panel, dialling and the alerts on the screen
import { tap, answer, choose, W, FB, connectCall, setCalls, advance, PANEL, panelClicked } from './helpers.js';

export const alerts = (mock) => mock.ui.filter((u) => u.kind === 'alert display').map((u) => u.args);
export const soundsPlayed = (mock) => mock.recordsOf('audio sound play').map((r) => r.args.Sound);
export const OFF = { dualScreen: 'Off' };

// The panel style: meeting ID and passcode through the Enter buttons, the host key through the role
export async function fill(run, { id = '123456789', passcode = '4242', hostKey } = {}) {
  await tap(run, W.meetingIdEnter);
  await answer(run, FB.meetingId, id);
  if (passcode) {
    await tap(run, W.passcodeEnter);
    await answer(run, FB.passcode, passcode);
  }
  if (hostKey !== undefined) {
    await tap(run, W.role, 'host');
    await answer(run, FB.hostKey, hostKey);
  }
}

export async function joinPanel(run, entries) {
  await fill(run, entries);
  await tap(run, W.connect);
}

// The style 'prompts' up to the confirmation (role prompt: option 1 participant, 2 host)
export async function promptsUntilConfirm(run, { id = '123456789', host = false, passcode = '4242', hostKey = '12345678' } = {}) {
  panelClicked(run.mock, PANEL);
  await advance(run);
  await answer(run, FB.meetingId, id);
  await choose(run, FB.role, host ? 2 : 1);
  await answer(run, FB.passcode, passcode);
  if (host) await answer(run, FB.hostKey, hostKey);
}

export { connectCall, setCalls };
