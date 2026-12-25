//The dial string of Zoom and the dial itself: advanced options, dual screen, the join engine and the "Connecting" prompt
import xapi from 'xapi';
import { attempt, withTimeout } from '../shared/xapi.js';
import { failureFields } from '../shared/join.js';
import { showAlert as alert } from '../shared/common.js';
import { config } from './config.js';
import { ADVANCED, FB, CONNECT_HOST_SECONDS, CONNECT_PARTICIPANT_SECONDS, COMMAND_TIMEOUT_MS, ALERT_SECONDS } from './constants.js';

//<id>[.<passcode>[.<options>[.<hostkey>]]]@<domain>: the fields in the middle stay (empty) when a later field has a value,
//empty fields at the end are left out. Pure: the caller has checked the fields (see rules.js)
export function zoomDialString({ meetingId, passcode = '', options = '', hostKey = '', domain }) {
  const fields = [meetingId, passcode, options, hostKey];
  let last = fields.length - 1;
  while (last > 0 && fields[last] === '') {
    last--;
  }
  return `${fields.slice(0, last + 1).join('.')}@${domain}`;
}

//The codes and keys of the advanced options that are on; 308 (dual stream) follows dual
export function advancedCodes(selected, dual) {
  const names = [];
  let codes = '';
  for (const option of ADVANCED) {
    if (option.dual ? dual === true : selected && selected[option.key] === true) {
      names.push(option.key);
      codes += option.code;
    }
  }
  return { codes, names };
}

//config.dualScreen: 'On' and 'Off' decide, 'Auto' is on when the video outputs 1 and 2 are both connected.
//ASSUMPTION, to verify on a device: Status Video Output Connector <n> Connected is 'True' or 'False'
export async function dualScreenOn() {
  if (config.dualScreen === 'On') {
    return true;
  }
  if (config.dualScreen === 'Off') {
    return false;
  }
  const connected = async (n) => attempt('dualScreenOn()', `Reading Status Video Output Connector ${n} Connected`, () => withTimeout(
    xapi.Status.Video.Output.Connector[n].Connected.get(), COMMAND_TIMEOUT_MS, `Status Video Output Connector ${n} Connected`));
  const first = await connected(1);
  const second = await connected(2);
  //A status that cannot be read counts as off
  return first === 'True' && second === 'True';
}

export function createDialer({ join, rules, i18n, log, history }) {
  const t = i18n.t;
  //The call that was dialled as host, with a host key
  let hostCallId;
  //The call that this dialler started: the device may show another domain for it (Zoom X by Telekom)
  let dialledCallId;

  const showAlert = (text) => alert(t('alertTitle'), text, ALERT_SECONDS, 'showAlert()');

  function showConnecting(meetingId, host) {
    return attempt('showConnecting()', 'Showing the connecting prompt', () => withTimeout(xapi.Command.UserInterface.Message.Prompt.Display({
      Title: t('connectingTitle'),
      Text: t(host ? 'connectingHost' : 'connectingParticipant', { id: meetingId }),
      FeedbackId: FB.connecting,
      Duration: host ? CONNECT_HOST_SECONDS : CONNECT_PARTICIPANT_SECONDS,
      'Option.1': t('close')
    }), COMMAND_TIMEOUT_MS, 'Prompt Display'));
  }

  //The "Connecting" prompt is taken down when the call connected or failed
  function clearConnecting() {
    return attempt('clearConnecting()', 'Clearing the connecting prompt', () => withTimeout(xapi.Command.UserInterface.Message.Prompt.Clear({
      FeedbackId: FB.connecting
    }), COMMAND_TIMEOUT_MS, 'Prompt Clear'));
  }

  //Resolves true when the device took the dial. The fields were checked by the caller; the host key only counts for a host.
  //Neither the dial string, the passcode nor the host key are logged
  async function connect({ meetingId, passcode, hostKey, host }) {
    //Defence in depth: the callers have checked the fields, a value that is not valid never reaches the dial string
    if (!rules.meetingId(meetingId) || !rules.passcode(passcode) || (host && !rules.hostKey(hostKey))) {
      log.warn({ 'Message': 'An entry is not valid, nothing is dialled', 'Associated_Function': 'connect()' });
      return false;
    }
    const dual = await dualScreenOn();
    const { codes, names } = advancedCodes(config.advancedOptions, dual);
    //The newest entry of the history before this call: only a newer entry is deleted afterwards
    const historyBefore = config.clearCallHistory ? await history.newest() : undefined;
    const number = zoomDialString({ meetingId, passcode, options: codes, hostKey: host ? hostKey : '', domain: rules.domain });
    log.info({ 'Message': `Dialling a Zoom meeting as ${host ? 'host' : 'participant'}`, 'Advanced_Options': names, 'Associated_Function': 'connect()' });
    //Without the host key Zoom lets a host in as a participant, so the host buttons would do nothing
    const asHost = host && hostKey !== '';
    let result;
    //The call connected or failed: the prompt is not shown (any more)
    let settled = false;
    try {
      result = await join.dial({
        number,
        //The engine calls this before the call watchers, so the Zoom controls of a call that connects at once know it is the host's
        onConnected: (callId) => {
          dialledCallId = String(callId);
          if (asHost) {
            hostCallId = String(callId);
          }
          settled = true;
          clearConnecting();
        },
        onFailed: (reason, cause) => {
          if (reason === 'refused') {
            return;
          }
          settled = true;
          clearConnecting();
          hostCallId = undefined;
          dialledCallId = undefined;
          //The entry of the history holds the dial string with the passcode and the host key
          if (config.clearCallHistory) {
            history.clear(historyBefore, number);
          }
          //ASSUMPTION, to verify on a device: a call the user ended before it connected reports CauseType 'LocalDisconnect'
          const byUser = reason === 'disconnected' && cause && cause.CauseType === 'LocalDisconnect';
          log[byUser ? 'info' : 'warn']({ ...failureFields(reason, cause), 'Message': 'The call could not be set up', 'Associated_Function': 'connect()' });
          if (byUser) {
            return;
          }
          showAlert(t('dialFailed'));
        }
      });
    } catch (e) {
      if (e && e.code === 'DIAL_BUSY') {
        log.info('A dial was ignored: another call is still being connected');
        await showAlert(t('dialBusy'));
        return false;
      }
      throw e;
    }
    if (!result.ok) {
      await showAlert(t('dialFailed'));
      return false;
    }
    if (result.callId !== undefined) {
      dialledCallId = result.callId;
    }
    if (asHost && result.callId !== undefined) {
      hostCallId = result.callId;
    } else if (!asHost) {
      hostCallId = undefined;
    }
    //A call that ended before the answer of Dial came has told the user already
    if (!result.ended && !settled) {
      await showConnecting(meetingId, host);
    }
    return true;
  }

  return {
    connect, showAlert,
    isHostCall: (callId) => hostCallId !== undefined && String(callId) === hostCallId,
    isOwnCall: (callId) => dialledCallId !== undefined && String(callId) === dialledCallId
  };
}
