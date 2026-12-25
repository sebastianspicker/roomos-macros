//The join: provider (prompt, only with several providers), meeting number and PIN (text inputs), then the dial and the DTMF.
//Dismissing any step cancels the flow. An answer to a step that is not on the screen any more is dropped (as in the form of Join_Zoom)
import xapi from 'xapi';
import { clearLatest, historyIds, userOf, HISTORY_READ_TIMEOUT_MS } from '../shared/callHistory.js';
import { redactError, failureFields } from '../shared/join.js';
import { showAlert } from '../shared/common.js';
import { createStepFlow } from '../shared/stepFlow.js';
import { config } from './config.js';
import { FB, FLOW_TIMEOUT_MS, ALERT_SECONDS, CONNECTING_SECONDS } from './constants.js';
import { digitsOk, buildDialString, buildDtmf, dialTemplateUsesPin } from './rules.js';
import { hostOf } from '../shared/hostname.js';

export function createFlow({ join, i18n, log }) {
  const t = i18n.t;
  let provider;
  let number;
  //The id of the favourite that is being dialled (the log names it instead of the number)
  let favouriteId;
  //step: 'idle', 'provider', 'number', 'pin' or 'dialing'
  const flow = createStepFlow({
    ids: FB, what: 'join', timeoutMs: () => FLOW_TIMEOUT_MS, log,
    onStop: () => { provider = undefined; number = undefined; favouriteId = undefined; }
  });
  const { idOf, stepOf, mark, takeDown, show } = flow;

  const alert = (text, seconds = ALERT_SECONDS) => showAlert(t('alertTitle'), text, seconds, 'alert()');

  function askProvider() {
    flow.enter('provider');
    return show(idOf('provider'), () => {
      const args = { Title: t('providerTitle'), Text: t('providerText'), FeedbackId: idOf('provider'), Duration: 0 };
      config.providers.forEach((entry, i) => { args[`Option.${i + 1}`] = entry.name; });
      args[`Option.${config.providers.length + 1}`] = t('optionCancel');
      return xapi.Command.UserInterface.Message.Prompt.Display(args);
    });
  }

  function askNumber(error = false) {
    flow.enter('number');
    const vars = { provider: provider.name, ...provider.numberDigits };
    return show(idOf('number'), () => xapi.Command.UserInterface.Message.TextInput.Display({
      Title: t('numberTitle', vars),
      Text: t(error ? 'numberError' : 'numberText', vars),
      Placeholder: t('numberPlaceholder'),
      SubmitText: t(provider.pin.ask === 'never' ? 'connect' : 'next'),
      FeedbackId: idOf('number'),
      InputType: 'Numeric',
      KeyboardState: 'Open',
      Duration: 0
    }));
  }

  function askPin(error = false) {
    flow.enter('pin');
    const vars = { provider: provider.name, ...provider.pin.digits };
    return show(idOf('pin'), () => xapi.Command.UserInterface.Message.TextInput.Display({
      Title: t('pinTitle', vars),
      Text: t(error ? 'pinError' : (provider.pin.ask === 'optional' ? 'pinTextOptional' : 'pinTextRequired'), vars),
      Placeholder: t('pinPlaceholder'),
      SubmitText: t('connect'),
      FeedbackId: idOf('pin'),
      InputType: 'PIN',
      KeyboardState: 'Open',
      Duration: 0
    }));
  }

  //The call-history entry of a call holds the dial string. 'auto': for a provider whose dial string holds the PIN and for every favourite
  //call (the number of a favourite is the sensitive case); false never
  const clearsHistory = (chosen, favourite) => config.clearCallHistory === true
    || (config.clearCallHistory === 'auto' && (favourite !== undefined || dialTemplateUsesPin(chosen.dialTemplate)));

  //Dials and follows the call. Neither the dial string, the meeting number, the PIN nor the DTMF is logged
  //(via: the id of the favourite)
  async function dial(chosen, meetingNumber, pin, via) {
    const dialString = buildDialString(chosen, meetingNumber, pin);
    const dtmf = pin === '' ? undefined : buildDtmf(chosen, pin);
    if (dialString === undefined || (pin !== '' && chosen.pin.dtmfTemplate !== '' && dtmf === undefined)) {
      log.warn({ 'Message': 'An entry is not valid, nothing is dialled', 'Associated_Function': 'dial()' });
      await alert(t('dialFailed'));
      return;
    }
    const what = via === undefined ? 'a typed meeting' : `favourite ${via}`;
    log.info({ 'Message': `Dialling ${chosen.id} ${what}${dtmf === undefined ? '' : ' (with a PIN)'}`, 'Associated_Function': 'dial()' });
    //The entries of the history before this call: only a newer one is deleted afterwards
    const historyBefore = clearsHistory(chosen, via) ? await historyIds(HISTORY_READ_TIMEOUT_MS) : undefined;
    //The call is over (or never was): a DTMF that was not sent is no failure then
    let ended = false;
    let result;
    //Once per dial, however it ends: the entry has the host of the provider, or the number that was dialled (the device can show
    //a call under another host)
    let historyCleared = false;
    const clearHistory = () => {
      if (historyCleared || !clearsHistory(chosen, via)) {
        return;
      }
      historyCleared = true;
      const host = hostOf(chosen.dialTemplate);
      const user = userOf(dialString);
      clearLatest({ match: (entry) => hostOf(entry.CallbackNumber) === host || (user !== '' && userOf(entry.CallbackNumber) === user), before: historyBefore, log });
    };
    try {
      result = await join.dial({
        number: dialString,
        onConnected: (callId, { certain } = { certain: true }) => {
          if (dtmf === undefined) {
            return;
          }
          //A call that cannot be told apart from another one (no CallId, other number) gets no PIN: it could be somebody else's call
          if (!certain) {
            log.warn({ 'Message': 'The connected call is not surely the dialled one, the PIN is not sent', 'Associated_Function': 'dial()' });
            alert(t('pinFailed'));
            return;
          }
          join.afterConnect(callId, dtmf, chosen.pin.delaySeconds * 1000, { feedback: 'Silent' }).then((sent) => {
            if (!sent && !ended) {
              log.warn({ 'Message': 'The PIN could not be sent', 'Associated_Function': 'dial()' });
              return alert(t('pinFailed'));
            }
            return undefined;
          }).catch((e) => log.error({ 'Error': redactError(e, [dtmf, pin, dialString, dialString.split('@')[0]]), 'Message': 'Sending the PIN failed', 'Associated_Function': 'dial()' }));
        },
        onFailed: (reason, cause) => {
          ended = true;
          clearHistory();
          if (reason === 'refused') {
            return;
          }
          //ASSUMPTION, to verify on a device: a call the user ended before it connected reports CauseType 'LocalDisconnect'
          const byUser = reason === 'disconnected' && cause && cause.CauseType === 'LocalDisconnect';
          log[byUser ? 'info' : 'warn']({ ...failureFields(reason, cause), 'Message': 'The call could not be set up', 'Associated_Function': 'dial()' });
          if (byUser) {
            return;
          }
          alert(t('dialFailed'));
        },
        onDisconnected: () => {
          ended = true;
          clearHistory();
        }
      });
    } catch (e) {
      if (e && e.code === 'DIAL_BUSY') {
        log.info('A dial was ignored: another call is still being connected');
        await alert(t('dialBusy'));
        return;
      }
      log.error({ 'Error': redactError(e, [dialString, dialString.split('@')[0]]), 'Message': 'The dial failed', 'Associated_Function': 'dial()' });
      clearHistory();
      await alert(t('dialFailed'));
      return;
    }
    if (!result.ok) {
      await alert(t('dialFailed'));
      return;
    }
    //A call that ended before the answer of Dial came has told the user already
    if (!result.ended && !ended) {
      await alert(t('connecting'), CONNECTING_SECONDS);
    }
  }

  //A call that runs while the macro starts was dialled before a restart: its entry in the history is removed after it like the
  //one of any other call. The macro only knows such a call by its address
  const isOwnAddress = (address) => config.providers.some((entry) => hostOf(entry.dialTemplate) === hostOf(address) && (clearsHistory(entry)
    || config.favourites.some((favourite) => favourite.provider === entry.id && clearsHistory(entry, favourite.id)
      && userOf(buildDialString(entry, favourite.number, '')) === userOf(address))));

  async function watchRunningCalls() {
    if (config.clearCallHistory === false) {
      return;
    }
    //The calls that were there at the start, also one that is still being set up; undefined until they were read
    let found = undefined;
    const running = new Map();   // call id -> { address, before }
    join.watchCalls({
      match: (address, id) => (found === undefined || found.includes(id)) && isOwnAddress(address),
      onConnected: (call) => { running.set(call.callId, { address: call.remoteNumber, before: historyIds() }); },
      onDisconnected: async (call) => {
        const { address, before } = running.get(call.callId) || {};
        running.delete(call.callId);
        if (address !== undefined) {
          clearLatest({ match: (entry) => hostOf(entry.CallbackNumber) === hostOf(address) || userOf(entry.CallbackNumber) === userOf(address), before: await before, log });
        }
      }
    });
    await join.refresh();
    found = join.callIds();
  }

  async function submit(pin) {
    const chosen = provider;
    const meetingNumber = number;
    const via = favouriteId;
    //From here on the flow holds no entry any more
    flow.finish('dialing');
    provider = undefined;
    number = undefined;
    favouriteId = undefined;
    try {
      await dial(chosen, meetingNumber, pin, via);
    } finally {
      if (flow.step === 'dialing') {
        flow.step = 'idle';
      }
    }
  }

  //The button was tapped
  async function start() {
    if (flow.step === 'dialing' || config.providers.length === 0) {
      return;
    }
    await takeDown();
    //A dial that began while the input was taken down is not interrupted
    if (flow.step === 'dialing') {
      return;
    }
    flow.begin();
    if (config.providers.length === 1) {
      provider = config.providers[0];
      await askNumber();
    } else {
      await askProvider();
    }
  }

  //A favourite was tapped: the provider and the number are known, the PIN is asked as for a typed number
  async function startFavourite(favourite) {
    const chosen = config.providers.find((entry) => entry.id === favourite.provider);
    if (flow.step === 'dialing' || chosen === undefined) {
      return;
    }
    await takeDown();
    if (flow.step === 'dialing') {
      return;
    }
    flow.begin();
    provider = chosen;
    number = favourite.number;
    favouriteId = favourite.id;
    if (chosen.pin.ask === 'never') {
      await submit('');
    } else {
      await askPin();
    }
  }

  //The flow is dropped: at standby and when the last call ends
  async function reset() {
    if (flow.step === 'idle' || flow.step === 'dialing') {
      return;
    }
    await takeDown();
    //A dial that began while the input was taken down is not interrupted
    if (flow.step === 'dialing') {
      return;
    }
    flow.stop();
  }

  //The answer of the provider prompt: the number of the option; the last option is Cancel
  function onPrompt(event) {
    if (!event || event.FeedbackId !== idOf('provider')) {
      return undefined;
    }
    mark(event.FeedbackId);
    if (flow.step !== 'provider') {
      return undefined;
    }
    const chosen = config.providers[Number(event.OptionId) - 1];
    if (!chosen) {
      flow.stop();
      return undefined;
    }
    provider = chosen;
    return askNumber();
  }

  //The answer of the meeting number or the PIN
  function onInput(event) {
    const which = event && stepOf(event.FeedbackId);
    if (which !== 'number' && which !== 'pin') {
      return undefined;
    }
    mark(event.FeedbackId);
    if (flow.step !== which) {
      return undefined;
    }
    const text = event.Text === undefined || event.Text === null ? '' : String(event.Text).trim();
    if (which === 'number') {
      if (!digitsOk(text, provider.numberDigits)) {
        return askNumber(true);
      }
      number = text;
      return provider.pin.ask === 'never' ? submit('') : askPin();
    }
    if (text === '' && provider.pin.ask === 'optional') {
      return submit('');
    }
    return digitsOk(text, provider.pin.digits) ? submit(text) : askPin(true);
  }

  return { start, startFavourite, watchRunningCalls, reset, onPrompt, onInput, onCleared: flow.onCleared };
}
