//"Hide all UI" during calls (config.showUiDuringCalls): switched off when a call starts and switched on again when the calls
//end, but only when this macro switched it off. The flag is kept in the storage, so a restart in the middle of a call still restores it.
//config.restoreUiOnStandby: what the toggle of this panel hid is shown again in standby
import xapi from 'xapi';
import { attempt, withTimeout } from '../shared/xapi.js';
import { config } from './config.js';
import { listen } from '../shared/listen.js';
import { KEY_HIDEALL, KEY_HIDDEN_HERE, COMMAND_TIMEOUT_MS } from './constants.js';

export function createHideAll({ settings, storage, log }) {
  //The number of active calls; undefined until it is known
  let calls;
  //true while HideAll is off because of a call (this macro switched it off and has to switch it on again)
  let pending = false;
  //Someone else changed HideAll during this call, or it was handled: nothing more happens until the calls have ended
  let settled = false;
  //This macro switched HideAll on again: the event that follows is not somebody else's
  let restoring = false;
  let hiddenHere = false;
  let queue = Promise.resolve();

  function enqueue(task) {
    queue = queue.then(task).catch((e) => log.error({ 'Error': e, 'Message': 'Handling HideAll during a call failed', 'Associated_Function': 'enqueue()' }));
    return queue;
  }

  async function storeFlag(value, key = KEY_HIDEALL) {
    try {
      await storage.write(key, value);
    } catch (e) {
      log.error({ 'Error': e, 'Message': 'The HideAll flag cannot be stored', 'Associated_Function': 'storeFlag()' });
    }
  }

  async function run() {
    if (calls === undefined) {
      return;
    }
    if (calls > 0) {
      if (settled) {
        return;
      }
      //Already switched off by an earlier run of this macro (restart in the middle of a call)
      if (pending) {
        settled = true;
        return;
      }
      if (!config.showUiDuringCalls) {
        return;
      }
      if (await settings.refresh('hideAll') !== 'True') {
        return;
      }
      //The flag first, so a restart after the switch-off still restores it
      pending = true;
      await storeFlag(true);
      if (await settings.write('hideAll', 'False')) {
        settings.values.hideAll = 'False';
        //Only a switch-off that worked is settled: a failed one is tried again at the next change of the calls
        settled = true;
        log.info({ 'Message': 'HideAll is switched off for the call', 'Associated_Function': 'run()' });
      } else {
        pending = false;
        await storeFlag(false);
      }
      return;
    }
    //No calls
    settled = false;
    if (!pending) {
      return;
    }
    //Only when HideAll is still off: if someone switched it on in the meantime nothing is left to restore
    if (await settings.refresh('hideAll') === 'False') {
      restoring = true;
      if (await settings.write('hideAll', 'True')) {
        settings.values.hideAll = 'True';
        log.info({ 'Message': 'HideAll is switched on again after the call', 'Associated_Function': 'run()' });
      } else {
        //Stays pending: the next change of the calls tries again
        restoring = false;
        return;
      }
    }
    pending = false;
    await storeFlag(false);
  }

  function setHiddenHere(value) {
    if (hiddenHere === value) {
      return Promise.resolve();
    }
    hiddenHere = value;
    return enqueue(() => storeFlag(value, KEY_HIDDEN_HERE));
  }

  //Only what this panel hid: USB mode, for example, hides the user interface for its own reasons
  async function onStandby() {
    if (!config.restoreUiOnStandby || !hiddenHere) {
      return;
    }
    if (await settings.refresh('hideAll') === 'True') {
      if (!await settings.write('hideAll', 'False')) {
        return;
      }
      settings.values.hideAll = 'False';
      log.info({ 'Message': 'The user interface is shown again (standby)', 'Associated_Function': 'onStandby()' });
    }
    hiddenHere = false;
    await storeFlag(false, KEY_HIDDEN_HERE);
  }

  //The toggle of the panel. on: undefined when it was changed elsewhere (the web interface) during a call
  function userChanged(on) {
    if (on !== undefined) {
      setHiddenHere(on);
    }
    if (pending || calls > 0) {
      settled = true;
    }
    if (pending) {
      pending = false;
      return enqueue(() => storeFlag(false));
    }
    return Promise.resolve();
  }

  function onSetting(key) {
    if (key !== 'hideAll') {
      return;
    }
    if (settings.values.hideAll === 'True') {
      //Anything but our own switch-on after a call that makes it 'True' during a call is someone else, who means it
      if (!restoring && calls > 0) {
        userChanged();
      }
      restoring = false;
    } else if (!pending) {
      //Shown again by someone: nothing is left to restore in standby
      setHiddenHere(false);
    }
  }

  //The listeners come before the first read; an event that comes meanwhile is newer
  async function start() {
    let seen = false;
    settings.onChange(onSetting);
    try {
      xapi.Status.SystemUnit.State.NumberOfActiveCalls.on((value) => {
        seen = true;
        calls = Number(value) || 0;
        enqueue(run);
      });
    } catch (e) {
      log.warn({ 'Error': e, 'Message': 'Cannot watch the number of calls', 'Associated_Function': 'start()' });
    }
    try {
      pending = (await storage.read(KEY_HIDEALL)) === true;
    } catch (e) {
      if (!e || e.code !== 'NOT_FOUND') {
        log.error({ 'Error': e, 'Message': 'The HideAll flag cannot be read', 'Associated_Function': 'start()' });
      }
    }
    try {
      hiddenHere = (await storage.read(KEY_HIDDEN_HERE)) === true;
    } catch (e) {
      if (!e || e.code !== 'NOT_FOUND') {
        log.error({ 'Error': e, 'Message': 'The mark of the hidden user interface cannot be read', 'Associated_Function': 'start()' });
      }
    }
    //Shown again while the macro was off: what is hidden later is not hidden by this panel
    if (hiddenHere && !pending && await settings.refresh('hideAll') === 'False') {
      hiddenHere = false;
      await storeFlag(false, KEY_HIDDEN_HERE);
    }
    if (config.restoreUiOnStandby) {
      const check = (value) => (value === 'Standby' ? enqueue(onStandby) : undefined);
      listen(xapi.Status, ['Standby', 'State'], check, log);
      check(await attempt('start()', 'Reading Status Standby State', () => withTimeout(xapi.Status.Standby.State.get(), COMMAND_TIMEOUT_MS, 'Status Standby State')));
    }
    try {
      const value = await withTimeout(xapi.Status.SystemUnit.State.NumberOfActiveCalls.get(), COMMAND_TIMEOUT_MS, 'Status NumberOfActiveCalls');
      if (!seen) {
        calls = Number(value) || 0;
      }
    } catch (e) {
      log.warn({ 'Error': e, 'Message': 'The number of calls cannot be read', 'Associated_Function': 'start()' });
    }
    await enqueue(run);
  }

  return { start, userChanged };
}
