//PASS/WARN lines for the settings the planned room depends on, and the line that counts them
import { failed, show } from '../shared/probe.js';
import { log } from './context.js';

//The value of a read for a text, or why there is none
const text = result => (failed(result) ? show(result) : result.value);

//config, status: { path: result }; signal: { state, resolution } of the DefaultSource; macros: the list of listMacros();
//storage: the answer of describeStorage()
export function check({ config, status, signal, macros, storage }) {
  const checks = [];
  const add = (ok, line) => checks.push(`${ok ? 'PASS' : 'WARN'} ${line}`);
  const value = (results, path) => (failed(results[path]) ? undefined : results[path].value);

  add(value(status, 'SystemUnit ProductPlatform') === 'Room 55', `ProductPlatform is "${text(status['SystemUnit ProductPlatform'])}" (planned: Room 55)`);
  add(value(config, 'Video Monitors') !== undefined && value(config, 'Video Monitors') !== 'Auto',
    `Video Monitors is "${text(config['Video Monitors'])}" (USB mode needs Single, not Auto)`);
  add(value(config, 'UserInterface Features HideAll') === 'False', `HideAll is "${text(config['UserInterface Features HideAll'])}" (False outside USB mode)`);
  add(!failed(config['Audio Output HDMI 2 Mode']),
    'Audio Output HDMI 2 Mode exists (USB mode turns it off; otherwise set the Inogeni audio to the analog input only)');
  add(!failed(config['Audio Output Line 1 OutputType']), 'Audio Output Line 1 OutputType exists');
  const passthrough = text(config['Video Output HDMI Passthrough Allowed']);
  add(passthrough !== 'True', `Native HDMI Passthrough Allowed is "${passthrough}" (the USB mode macro stays idle while it is True)`);
  const source = text(config['Video Presentation DefaultSource']);
  add(signal.state === 'OK',
    `DefaultSource ${source} has SignalState "${signal.state}", resolution ${signal.resolution || 'unknown'} (connect the laptop for this check)`);

  const usbMode = macros.entries.find(macro => macro.Name === 'USB_Mode_Version_2');
  add(Boolean(usbMode) && usbMode.Active === 'True',
    `USB_Mode_Version_2 is ${!macros.ok ? 'unknown (the macro list is not available)' : usbMode ? `installed, Active is "${usbMode.Active}"` : 'not installed'} (Part B needs it active, Part A needs it deactivated)`);
  const keys = storage.USB_Mode_Storage && storage.USB_Mode_Storage.keys;
  add(Array.isArray(keys) && keys.length > 0,
    `USB_Mode_Storage ${Array.isArray(keys) ? `has ${keys.length} key(s)` : 'is missing or has no readable keys'} (USB_Mode_Version_2 creates it on the first start)`);

  checks.forEach(line => log('Check', line));
  const passed = checks.filter(line => line.startsWith('PASS ')).length;
  log('Summary', `${passed} PASS, ${checks.length - passed} WARN`);
}
