//What the other macros report on the bus: USB mode (usb-mode/state) and privacy mode (privacy/state).
//No answer to the first query counts as "not active"; later messages update the state
import { isPlainObject } from '../shared/xapi.js';
import { TOPICS } from '../shared/bus.js';
import { BUS_QUERY_MS } from './constants.js';

export function createPeers({ bus, log }) {
  const topics = [TOPICS.USB_MODE, TOPICS.PRIVACY];
  const active = {};

  //Data from the bus is untrusted: only { active: boolean } counts
  function accept(topic, data) {
    if (isPlainObject(data) && typeof data.active === 'boolean') {
      active[topic] = data.active;
      return;
    }
    log.debug({ 'Message': `Data of "${topic}" ignored: it is not { active: true | false }`, 'Associated_Function': 'accept()' });
  }

  //The answer to a query reaches the subscription as well, so the resolved value of query() is not needed
  async function start() {
    for (const topic of topics) {
      active[topic] = false;
      bus.subscribe(topic, (data) => accept(topic, data));
    }
    await Promise.all(topics.map((topic) => bus.query(topic, BUS_QUERY_MS)));
  }

  //true while USB mode or privacy mode is active
  const blocked = () => topics.some((topic) => active[topic] === true);

  return { start, blocked };
}
