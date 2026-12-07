//USB mode publishes its state on the bus of the collection (topic usb-mode/state), so other macros (Room_Reset) leave the room alone
import { createBus, TOPICS } from '../shared/bus.js';
import { createLogger } from '../shared/log.js';
import { macroName } from './constants.js';
import { state } from './state.js';

const bus = createBus({ from: macroName, log: createLogger(macroName) });
let started = false;
//Soft_Mute's privacy mode (topic privacy/state): USB mode does not start while it is on
let privacyActive = false;
export const privacyOn = () => privacyActive;

//Answers queries and publishes the state once. Called when the state is recovered, so the first answer is correct.
//Returns true when this call started the bus (and so published the state)
export function startBus() {
  if (started) {
    return false;
  }
  started = true;
  try {
    bus.retain(TOPICS.USB_MODE, () => ({ active: state.usbActive }));
    bus.subscribe(TOPICS.PRIVACY, (data) => { privacyActive = Boolean(data && data.active); });
    bus.start();
    //No hurry: a Soft_Mute that starts later publishes its state itself
    bus.query(TOPICS.PRIVACY, 5000).catch(() => { });
  } catch (e) {
    console.debug({ 'Error': e, 'Message': 'The bus cannot be started', 'Associated_Function': 'startBus()' });
  }
  return true;
}

//Fire and forget: never throws, never rejects. Before startBus() nothing is sent, the start publishes the state itself
export function publishUsbState() {
  if (!started) {
    return;
  }
  try {
    bus.publish(TOPICS.USB_MODE, { active: state.usbActive }).catch(() => { });
  } catch (e) {
    console.debug({ 'Error': e, 'Message': 'The state cannot be published', 'Associated_Function': 'publishUsbState()' });
  }
}
