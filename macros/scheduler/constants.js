//Constants shared by the Scheduler modules
import { detectMacroName } from '../shared/macroName.js';

//The name is the key in Scheduler_Storage, so detectMacroName only accepts plain names (else the shipped name is used)
export const macroName = detectMacroName('Scheduler');

export const STORAGE_MACRO = 'Scheduler_Storage';
export const STORAGE_TEMPLATE = `var memory = {
	"./_$Info": "Storage of the Scheduler macro, do not edit"
}`;

export const LAST_REBOOT_KEY = 'lastReboot';
export const LAST_RUN_KEY = 'lastRun';

export const COMMAND_TIMEOUT_MS = 15000;
//Standby and profiles that wait for an idle room look again this often
export const RETRY_MS = 300000;
export const STANDBY_GIVE_UP_MINUTES = 60;
export const MAX_RETRY_MINUTES = 120;
export const MAX_UPTIME_HOURS = 8760;
export const MAX_DELAY_MINUTES = 1440;
export const MAX_NAME_LENGTH = 60;
export const MAX_ENTRIES = 20;

//Configuration that is never changed by a profile (the first words of the path): it could lock an admin out or break the macros
export const DENYLIST = [
  'Macros', 'Network', 'NetworkServices', 'Security', 'Provisioning', 'HttpClient', 'SystemUnit', 'UserManagement', 'Peripherals Pairing',
  'SIP', 'H323', 'Webex', 'Time'
];
