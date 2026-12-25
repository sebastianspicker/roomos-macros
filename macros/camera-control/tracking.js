//SpeakerTrack: is it available, and pausing it while someone moves the camera by hand
import { throttle } from '../shared/widgets.js';
import { config } from './config.js';
import { PAUSE_KEY, PAUSE_STORE_MS, RESUME_RETRY_MS, RESUME_RETRIES } from './constants.js';
import * as commands from './commands.js';

//The first manual movement while SpeakerTrack is active switches it off ("paused"); activating a preset counts as a manual
//movement. It is switched on again after config.resumeTrackingSeconds without movement or at the end of a call.
//Someone else changing SpeakerTrack in the meantime ends the pause without a command. The pause and the deadline of the resume
//(epoch ms) are kept in the storage, so a restart of the macro goes on where it was. Nothing is paused on a device without
//SpeakerTrack (supported.speakerTrack)
export function createTracking({ storage, snapshot, refresh, supported, log }) {
  let paused = false;
  //A camera is moving (a button is held): the countdown waits
  let held = false;
  let timer;
  let pausing;
  let resuming;
  //When the pause began, and when SpeakerTrack is switched on again (epoch ms; null: never by time)
  let since = 0;
  let deadline = null;
  //The value (true / false) that the status of SpeakerTrack is expected to report as the result of a command of this macro
  let expected;
  let lastCalls;
  let resumeTries = 0;

  function persist(value) {
    storage.write(PAUSE_KEY, value).catch((e) => log.warn({ 'Error': e, 'Message': 'The tracking pause could not be stored', 'Associated_Function': 'persist()' }));
  }

  //A new deadline is stored at most every PAUSE_STORE_MS; a pause that ended meanwhile is not written again
  const persistSoon = throttle(() => {
    if (paused) {
      persist({ since, deadline });
    }
  }, PAUSE_STORE_MS);

  function disarm() {
    clearTimeout(timer);
    timer = undefined;
  }

  //(Re)starts the countdown to the resume (ms: the time left, else the full time)
  function arm(ms = config.resumeTrackingSeconds * 1000) {
    disarm();
    if (ms > 0) {
      deadline = Date.now() + ms;
      if (held) {
        return;
      }
      timer = setTimeout(() => {
        timer = undefined;
        resume('no manual movement for a while');
      }, ms);
    } else {
      deadline = null;
    }
  }

  //The pause is over without a command (SpeakerTrack was changed by someone else)
  function forget(reason) {
    if (!paused) {
      return;
    }
    paused = false;
    expected = undefined;
    deadline = null;
    disarm();
    persist(null);
    log.info(`The tracking pause ended: ${reason}`);
  }

  async function resume(reason) {
    if (!paused) {
      return;
    }
    paused = false;
    deadline = null;
    disarm();
    persist(null);
    log.info(`SpeakerTrack is switched on again: ${reason}`);
    expected = true;
    resuming = commands.setSpeakerTrack(true);
    const ok = await resuming;
    resuming = undefined;
    if (ok) {
      resumeTries = 0;
      return;
    }
    expected = undefined;
    await refresh('speakerTrack');
    if (snapshot().speakerTrack === true) {
      return;
    }
    //The pause stays owned (timer and storage) so SpeakerTrack is not left off for good
    if (resumeTries++ < RESUME_RETRIES) {
      paused = true;
      arm(RESUME_RETRY_MS);
      persist({ since, deadline });
    } else {
      log.warn({ 'Message': 'SpeakerTrack could not be switched on again, giving up', 'Associated_Function': 'resume()' });
    }
  }

  async function pause() {
    resumeTries = 0;
    expected = false;
    if (!await commands.setSpeakerTrack(false)) {
      expected = undefined;
      await refresh('speakerTrack');
      return;
    }
    paused = true;
    since = Date.now();
    arm();
    persist({ since, deadline });
  }

  //Call before a manual movement (also a preset); resolves when SpeakerTrack is off (or does not have to be switched off)
  function beforeMove() {
    if (!config.pauseTracking || !supported.speakerTrack) {
      return Promise.resolve();
    }
    if (paused) {
      arm();
      persistSoon();
      return Promise.resolve();
    }
    if (pausing) {
      return pausing;
    }
    //A move during a resume waits for it and then pauses again (the device runs the commands in order)
    if (resuming) {
      return resuming.then(beforeMove, beforeMove);
    }
    if (snapshot().speakerTrack !== true && expected !== true) {
      return Promise.resolve();
    }
    pausing = pause().then(() => { pausing = undefined; }, (e) => {
      pausing = undefined;
      log.error({ 'Error': e, 'Message': 'SpeakerTrack could not be paused', 'Associated_Function': 'beforeMove()' });
    });
    return pausing;
  }

  //A movement began: SpeakerTrack stays off until it ends
  function hold() {
    held = true;
    disarm();
  }

  //Every movement ended: the countdown starts again
  function touch() {
    held = false;
    if (paused) {
      arm();
      persistSoon();
    }
  }

  //The user switched SpeakerTrack on or off, with the toggle of the panel or in Room_Control
  function manualChange() {
    forget('SpeakerTrack was switched on a panel');
  }

  //key: a key of live.js
  function onLive(key) {
    if (key === 'speakerTrack') {
      const value = snapshot().speakerTrack;
      if (expected !== undefined && value === expected) {
        expected = undefined;
      } else if (paused) {
        forget('SpeakerTrack was changed by someone else');
      }
    } else if (key === 'calls') {
      const calls = snapshot().calls;
      if (calls === 0 && lastCalls > 0) {
        resume('the call ended');
      }
      lastCalls = calls;
    }
  }

  //Takes over a pause that a macro before a restart left in the storage: a deadline that has passed resumes at once, one in the
  //future goes on with the time that is left
  async function start() {
    lastCalls = snapshot().calls;
    let stored;
    try {
      stored = await storage.read(PAUSE_KEY);
    } catch {
      //Nothing stored
    }
    if (!stored) {
      return;
    }
    if (snapshot().speakerTrack !== false) {
      persist(null);
      return;
    }
    paused = true;
    since = Number.isFinite(stored.since) ? stored.since : Date.now();
    const left = Number.isFinite(stored.deadline) ? stored.deadline - Date.now() : undefined;
    if (config.resumeTrackingSeconds === 0) {
      deadline = null;
    } else if (left === undefined) {
      arm();
    } else if (left <= 0) {
      resume('the deadline of the pause passed while the macro was not running');
      return;
    } else {
      arm(left);
    }
    log.info('A tracking pause from before the restart goes on');
  }

  return {
    start,
    beforeMove,
    hold,
    touch,
    manualChange,
    onLive
  };
}
