//What is attached to a request: the state of the device when the button was tapped, and the message that is sent
import xapi from 'xapi';
import { attempt, withTimeout, isPlainObject } from '../shared/xapi.js';
import { TOPICS } from '../shared/bus.js';
import { collectDeviceInfo } from '../shared/notify.js';
import { COMMAND_TIMEOUT_MS, PROBLEM_LEVELS, MAX_DIAGNOSTICS_SHOWN, BUS_QUERY_MS } from './constants.js';

//ASSUMPTION, to verify on a device: Status Diagnostics Message is a list of { Description, Level, Type } with Level 'Info', 'Warning',
//'Error' or 'Critical'; a removed entry can show up as { ghost: true }
export function problemsOf(value) {
  return [].concat(value === undefined || value === null ? [] : value)
    .filter((entry) => isPlainObject(entry) && entry.ghost !== true && PROBLEM_LEVELS.includes(String(entry.Level).toLowerCase()))
    .map((entry) => String(entry.Description === undefined ? entry.Type : entry.Description));
}

function usbState(data) {
  if (isPlainObject(data) && typeof data.active === 'boolean') {
    return data.active ? 'active' : 'inactive';
  }
  return 'unknown';
}

//Reads everything at once; nothing here throws. A part that cannot be read is undefined (usb: 'unknown')
export async function captureContext({ bus }) {
  const [device, calls, diagnostics, usb] = await Promise.all([
    collectDeviceInfo(),
    attempt('captureContext()', 'Reading the active calls', () => withTimeout(xapi.Status.SystemUnit.State.NumberOfActiveCalls.get(), COMMAND_TIMEOUT_MS, 'Reading the calls')),
    attempt('captureContext()', 'Reading the diagnostics', () => withTimeout(xapi.Status.Diagnostics.Message.get(), COMMAND_TIMEOUT_MS, 'Reading the diagnostics')),
    bus.query(TOPICS.USB_MODE, BUS_QUERY_MS).catch(() => undefined)
  ]);
  const number = Number(calls);
  return {
    device,
    calls: calls === undefined || calls === '' || isNaN(number) ? undefined : number,
    problems: diagnostics === undefined ? undefined : problemsOf(diagnostics),
    usb: usbState(usb)
  };
}

//The message for the notifier. The field names stay English (a webhook reads them), the title follows the language
export function buildMessage({ category, description, contact, context, t }) {
  const room = context.device.name || context.device.productId;
  const fields = { 'Category': category };
  if (contact) {
    fields['Contact'] = contact;
  }
  if (context.calls !== undefined) {
    fields['Active calls'] = context.calls;
  }
  if (context.problems !== undefined) {
    fields['Diagnostics warnings and errors'] = context.problems.length;
    if (context.problems.length > 0) {
      fields['Diagnostics'] = context.problems.slice(0, MAX_DIAGNOSTICS_SHOWN).join('; ');
    }
  }
  fields['USB mode'] = context.usb;
  return {
    title: `${t('messageTitle', { category })}${room ? ` – ${room}` : ''}`,
    text: description,
    severity: 'warning',
    fields
  };
}
