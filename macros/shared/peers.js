//What the other macros report on the bus: USB mode (usb-mode/state) and privacy mode (privacy/state).
//No answer to the first query counts as "not active"; later messages update the state.
//watchUsb() and watchPrivacy() say which of the two the calling macro cares about; they are read when used
import { isPlainObject } from './xapi.js';
import { TOPICS } from './bus.js';

export function createPeers({ bus, log, watchUsb, watchPrivacy }) {
  const active = {};
  //The topics somebody answered or published: only those are asked again (a query without an owner costs its whole time)
  const owned = new Set();
  const clearListeners = [];
  //code: the key of the alert text of the button
  const reasons = {
    [TOPICS.USB_MODE]: { code: 'usb', text: 'USB mode is active' },
    [TOPICS.PRIVACY]: { code: 'privacy', text: 'privacy mode is active' }
  };

  //Data from the bus is untrusted: only { active: boolean } counts
  function accept(topic, data) {
    if (isPlainObject(data) && typeof data.active === 'boolean') {
      owned.add(topic);
      const was = active[topic] === true;
      active[topic] = data.active;
      //The last thing that blocked is over
      if (was && !data.active && blocked() === undefined) {
        for (const fn of clearListeners) {
          fn();
        }
      }
      return;
    }
    log.debug({ 'Message': `Data of "${topic}" ignored: it is not { active: true | false }`, 'Associated_Function': 'accept()' });
  }

  function watched() {
    const topics = [];
    if (watchUsb()) {
      topics.push(TOPICS.USB_MODE);
    }
    if (watchPrivacy()) {
      topics.push(TOPICS.PRIVACY);
    }
    return topics;
  }

  //The answer to a query reaches the subscription as well, so the resolved value of query() is not needed
  async function start() {
    const topics = watched();
    for (const topic of topics) {
      active[topic] = false;
      bus.subscribe(topic, (data) => accept(topic, data));
    }
    await Promise.all(topics.map((topic) => bus.query(topic)));
  }

  //Asks the owners again, before something is done that must not happen in USB mode or privacy: any macro can publish a state, but
  //the owner answers with the real one. Resolves when they answered (at most the time of a query)
  async function refresh() {
    await Promise.all(watched().filter((topic) => owned.has(topic)).map((topic) => bus.query(topic)));
  }

  //{ code, text }: why the macro must not act now, or undefined
  function blocked() {
    const topic = watched().find((name) => active[name] === true);
    return topic === undefined ? undefined : reasons[topic];
  }

  //fn() runs when a watched topic went from active to not active and nothing else is active
  const onClear = (fn) => { clearListeners.push(fn); };

  const usbModeActive = () => active[TOPICS.USB_MODE] === true;

  return { start, refresh, blocked, onClear, usbModeActive };
}
