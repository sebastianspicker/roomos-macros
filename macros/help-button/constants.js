//Constants shared by the Help_Button modules
import { detectMacroName } from '../shared/macroName.js';

//The name is the key in Help_Button_Storage, so detectMacroName only accepts plain names (else the shipped name is used)
export const macroName = detectMacroName('Help_Button');

export const STORAGE_MACRO = 'Help_Button_Storage';
export const STORAGE_TEMPLATE = `var memory = {
	"./_$Info": "Storage of the Help_Button macro, do not edit"
}`;

export const PREFIX = 'prjHELP_';
export const PANEL_ID = 'prjHELP_panel';
//The FeedbackIds of a request get the number of the request as a suffix (prjHELP_fb_category_3), so a late answer of an earlier request is not taken
export const FB = {
  category: 'prjHELP_fb_category',
  description: 'prjHELP_fb_description',
  contact: 'prjHELP_fb_contact'
};

export const COMMAND_TIMEOUT_MS = 15000;
//Delivering takes longer than this: the request is told 'queued' and the delivery goes on in the background
export const FLUSH_WAIT_MS = 12000;
//A waiting request is dropped after this long
export const OUTBOX_TTL_MS = 24 * 3600000;
export const ALERT_SECONDS = 8;
export const RATE_KEY = 'rate';
export const HOUR_MS = 3600000;
export const BUS_QUERY_MS = 2000;
//Levels of Status Diagnostics Message that count as a problem
export const PROBLEM_LEVELS = ['warning', 'error', 'critical'];
export const MAX_DIAGNOSTICS_SHOWN = 3;
export const MAX_DESCRIPTION_LENGTH = 1000;
export const MAX_CONTACT_LENGTH = 200;

export const DEFAULT_CATEGORIES = [
  { en: 'Audio/video', de: 'Audio/Video' },
  { en: 'Display/laptop', de: 'Bildschirm/Laptop' },
  { en: 'Call/meeting', de: 'Anruf/Meeting' },
  { en: 'Other', de: 'Sonstiges' }
];
export const MAX_CATEGORIES = 4;
export const MAX_CATEGORY_LENGTH = 40;
export const MAX_COOLDOWN_SECONDS = 3600;
export const MAX_PER_HOUR = 100;
export const MIN_FLOW_SECONDS = 30;
export const MAX_FLOW_SECONDS = 3600;
