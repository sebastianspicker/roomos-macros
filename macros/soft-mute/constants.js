//Constants shared by the Soft_Mute modules
import { detectMacroName } from '../shared/macroName.js';

//The name is the key in Soft_Mute_Storage, so detectMacroName only accepts plain names (else the shipped name is used)
export const macroName = detectMacroName('Soft_Mute');

export const STORAGE_MACRO = 'Soft_Mute_Storage';
export const STORAGE_TEMPLATE = `var memory = {
	"./_$Info": "Storage of the Soft_Mute macro, do not edit"
}`;

export const PREFIX = 'prjMUTE_';
export const PANEL_MUTE = 'prjMUTE_button';
export const PANEL_PRIVACY = 'prjMUTE_privacy';
//The PanelId of the button of the upstream "Soft Mute" sample
export const UPSTREAM_PANEL_ID = 'soft-mute';

export const PRIVACY_KEY = 'privacy';
//After a call ended with the microphone muted, the device is given this long to unmute it (Conference MicUnmuteOnDisconnect)
export const REMUTE_WATCH_MS = 5000;
//The device may unmute just before NumberOfActiveCalls drops to 0: an unmute this recently still counts as the end of the call
export const UNMUTE_LOOKBACK_MS = 3000;
export const COMMAND_TIMEOUT_MS = 15000;
export const GUARD_FEEDBACK_ID = 'prjMUTE_guard';
export const GUARD_PROMPT_SECONDS = 15;
export const GUARD_ALERT_SECONDS = 10;
//Level events further apart than this are not one continuous sound: the hold time starts again
export const GUARD_GAP_MS = 3000;
export const GUARD_STORE_KEY = 'guardMeters';
//USB mode starts and stops the meter of this microphone connector
export const USB_CONNECTOR_ID = 2;
export const USB_MACRO_NAME = 'USB_Mode_Version_2';
//The state of USB mode is asked this many times, this far apart (the bus answers a topic once per second)
export const USB_QUERY_TRIES = 3;
export const USB_QUERY_RETRY_MS = 1100;
export const USB_REQUERY_MS = 60000;
//USB mode stops its meter some time after it published that it ended
export const USB_RESUME_DELAY_MS = 15000;
//A started meter that delivers no level for this long is started again once, then reported
export const WATCHDOG_MS = 10000;
export const GUARD_DEFAULTS = { enabled: false, onlyInCall: true, levelThreshold: 30, holdSeconds: 2, cooldownSeconds: 30, connectors: 'auto', offerUnmute: true };
export const LOCATIONS = ['HomeScreen', 'HomeScreenAndCallControls'];
export const COLOR_REGEX = /^#[0-9A-Fa-f]{6}$/;
//The pauses before the next tries to mute after a restart in privacy (the first try has none)
export const REMUTE_PAUSES_MS = [2000, 5000];
//The pauses before the next tries to undo what is left of a privacy mode that has ended
export const UNDO_PAUSES_MS = [10000, 60000, 300000];
