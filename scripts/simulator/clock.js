//The virtual clock of the simulator: timers and Date follow it, and settle() waits until the macro is quiet
//The simulator itself always waits with the real timers and the real clock
export const real = {
  setTimeout: globalThis.setTimeout,
  clearTimeout: globalThis.clearTimeout,
  setInterval: globalThis.setInterval,
  clearInterval: globalThis.clearInterval,
  setImmediate: globalThis.setImmediate,
  Date: globalThis.Date
};
const immediate = () => new Promise((resolve) => real.setImmediate(resolve));

//Waits until the macro is quiet: no xapi call and no reactive notification pending for a few event loop turns
export async function settle(mock, { rounds = 3, limit = 5000 } = {}) {
  let stable = 0;
  for (let i = 0; i < limit; i++) {
    const seen = mock.activity;
    await immediate();
    stable = mock.activity === seen && mock.pendingEmits === 0 ? stable + 1 : 0;
    if (stable >= rounds) return;
  }
  throw new Error('settle: the macro kept calling xapi for too long');
}

class VirtualTimer {
  constructor(fn, args, due, interval, seq) {
    Object.assign(this, { fn, args, due, interval, seq, cancelled: false });
  }
  unref() { return this; }
  ref() { return this; }
  hasRef() { return true; }
}

const MAX_FIRINGS = 100000;
const MAX_TIMER_MS = 2147483647;

export function createClock(mock, start) {
  let now = start;
  let seq = 0;
  const queue = []; // sorted by (due, seq)
  const insert = (timer) => {
    let i = queue.length;
    while (i > 0 && (queue[i - 1].due > timer.due || (queue[i - 1].due === timer.due && queue[i - 1].seq > timer.seq))) i--;
    queue.splice(i, 0, timer);
  };
  const clock = {
    get now() { return now; },
    pending: () => queue.filter((t) => !t.cancelled).length,
    schedule(fn, ms, args, repeat) {
      let requested = Number(ms) || 0;
      //Like Node: a delay above 2^31-1 or below 0 becomes 1 ms (a device does the same or worse)
      if (requested > MAX_TIMER_MS || requested < 0) {
        mock.timerWarnings.push(`${repeat ? 'setInterval' : 'setTimeout'}: delay ${ms} is out of range 0..${MAX_TIMER_MS}, it runs after 1 ms`);
        requested = 1;
      }
      const delay = Math.max(requested, repeat ? 1 : 0);
      const timer = new VirtualTimer(fn, args, now + delay, repeat ? delay : 0, seq++);
      insert(timer);
      return timer;
    },
    cancel(handle) {
      if (handle instanceof VirtualTimer) {
        handle.cancelled = true;
        const i = queue.indexOf(handle);
        if (i >= 0) queue.splice(i, 1);
      }
    },
    //Fires every timer due within `ms`, in order, and lets the async chains of the macro run after each one,
    //so timers they schedule inside the window fire in the same advance
    async advance(ms) {
      const target = now + ms;
      let firings = 0;
      await settle(mock);
      while (queue.length && queue[0].due <= target) {
        if (++firings > MAX_FIRINGS) throw new Error('clock.advance: too many timer firings (a timer loop?)');
        const timer = queue.shift();
        if (timer.cancelled) continue;
        now = Math.max(now, timer.due);
        if (timer.interval) {
          timer.due = now + timer.interval;
          timer.seq = seq++;
          insert(timer);
        }
        try {
          timer.fn(...timer.args);
        } catch (error) {
          //A device logs the error of a timer callback and goes on
          mock.timerErrors.push(error);
          mock.logs.push({ level: 'error', args: [`Uncaught error in a timer callback: ${error instanceof Error ? error.message : String(error)}`] });
        }
        await settle(mock);
      }
      now = target;
      await settle(mock);
    },
    //Jumps to a date without firing timers in between (a wall clock change); timers keep their delay
    async set(dateString) {
      const next = new real.Date(dateString).getTime();
      const delta = next - now;
      for (const timer of queue) timer.due += delta;
      now = next;
      await settle(mock);
    }
  };
  return clock;
}

export function installGlobals(clock) {
  globalThis.setTimeout = (fn, ms, ...args) => clock.schedule(fn, ms, args, false);
  globalThis.setInterval = (fn, ms, ...args) => clock.schedule(fn, ms, args, true);
  globalThis.clearTimeout = (handle) => clock.cancel(handle);
  globalThis.clearInterval = (handle) => clock.cancel(handle);
  //new Date() and Date.now() follow the clock; Date with arguments, Date.UTC and Date.parse are the real ones
  globalThis.Date = new Proxy(real.Date, {
    construct: (target, args, newTarget) => Reflect.construct(target, args.length ? args : [clock.now], newTarget),
    apply: () => new real.Date(clock.now).toString(),
    get: (target, prop, receiver) => (prop === 'now' ? () => clock.now : Reflect.get(target, prop, receiver))
  });
}

export function restoreGlobals() {
  globalThis.setTimeout = real.setTimeout;
  globalThis.clearTimeout = real.clearTimeout;
  globalThis.setInterval = real.setInterval;
  globalThis.clearInterval = real.clearInterval;
  globalThis.Date = real.Date;
}
