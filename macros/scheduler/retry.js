//A job that is not allowed to run yet (the room is busy) is tried again at an interval, a limited number of times.
//All timers are those of the shared scheduler
export function createRetrier({ scheduler, intervalMs, log }) {
  let cancel;

  function stop() {
    if (cancel) {
      cancel();
      cancel = undefined;
    }
  }

  //attempt() resolves undefined when the job is done (or has nothing to do), else the reason it did not run (text);
  //giveUp(reason) is called when the last try failed. A new run() of the same retrier ends the one that waits
  async function run({ name, tries, attempt, giveUp }) {
    stop();
    const safe = async () => {
      try {
        return await attempt();
      } catch (e) {
        log.error({ 'Error': e, 'Message': `${name} failed`, 'Associated_Function': 'run()' });
        return 'an error occurred';
      }
    };
    const reason = await safe();
    if (reason === undefined) {
      return;
    }
    if (tries <= 0) {
      giveUp(reason);
      return;
    }
    let left = tries;
    const mine = scheduler.every({
      name: `${name} (again)`,
      ms: intervalMs,
      fn: async () => {
        left--;
        const again = await safe();
        if (again === undefined) {
          mine();
        } else if (left <= 0) {
          mine();
          giveUp(again);
        }
      }
    });
    cancel = mine;
  }

  return { run, stop };
}
