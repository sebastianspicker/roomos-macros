//Constants shared by the USB mode modules
import { detectMacroName } from '../shared/macroName.js';

//*****[General]************************/
export const version = '2-7-0';

//The name is the key in USB_Mode_Storage, so detectMacroName only accepts plain names (else the shipped name is used)
const DEFAULT_MACRO_NAME = 'USB_Mode_Version_2';

export const macroName = detectMacroName(DEFAULT_MACRO_NAME);

//The panel IDs are kept from earlier versions so existing buttons are reused
export const PANEL_ENABLE = 'prjUSB_widget_disabled';  // shown while USB mode is off
export const PANEL_DISABLE = 'prjUSB_widget_enabled';  // shown while USB mode is on
export const PIN_FEEDBACK_ID = 'prjUSB_feedback_pin';
export const WELCOME_FEEDBACK_ID = 'prjUSB_feedback_welcome';
//The PIN in the configuration as it is shipped
export const EXAMPLE_PIN = '0000';
export const PIN_REGEX = /^\d{4,8}$/;
export const PIN_MAX_ATTEMPTS = 5;
export const PIN_LOCKOUT_MS = 60000;          // doubles with every further lockout
export const PIN_LOCKOUT_MAX_MS = 15 * 60000;

export const connect = {
  'Space': 'PROJECT: USB Mode (External)',
  'SpaceURL': 'https://eurl.io/#L6Rcn39Rn',
  'Info': 'Join us in the project USB space to connect with other integrators, devs, partners and customers using USB mode'
};

//How long the device may take to say whether a call is running
export const CALLS_TIMEOUT_MS = 5000;
export const OWN_STOP_WINDOW_MS = 5000;
export const TRANSITION_TIMEOUT_MS = 120000;
//One more restore this long after an incomplete one
export const RESTORE_RETRY_MS = 30000;
