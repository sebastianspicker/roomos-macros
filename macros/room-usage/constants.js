//Constants shared by the Room_Usage modules
import { detectMacroName } from '../shared/macroName.js';

//The name is the key in Room_Usage_Storage, so detectMacroName only accepts plain names (else the shipped name is used)
export const macroName = detectMacroName('Room_Usage');

export const STORAGE_MACRO = 'Room_Usage_Storage';
export const STORAGE_TEMPLATE = `var memory = {
	"./_$Info": "Storage of the Room_Usage macro, do not edit"
}`;

export const STATE_KEY = 'state';
export const READ_TIMEOUT_MS = 15000;
//One sample a minute
export const SAMPLE_MS = 60000;
//A waiting message is dropped after this long
export const OUTBOX_TTL_MS = 24 * 3600000;
//A stored interval older than this many intervals at the start is closed as it is (or dropped), not continued
export const STALE_INTERVALS = 2;
//The macro was watching without a gap if it was last seen at most the storage period plus this long before the start
export const WATCH_GAP_EXTRA_MS = 150000;
//A sample stands for the time since the previous one, at most this long (a downtime is not counted)
export const MAX_WEIGHT_MS = 90000;
//The state is stored at least this many minutes apart (and at most every third of an interval), besides the moments that matter
export const MIN_PERSIST_MINUTES = 5;
//A booking longer than this (an all-day booking) gets no no-show notice
export const MAX_BOOKING_MS = 12 * 3600000;
//A change of the state occupied is published when it has lasted this long
export const OCCUPIED_HOLD_MS = 30000;
//The state is stored after a send had this long to reach the outbox
export const SEND_GRACE_MS = 3000;
//Of the finished no-show bookings only the newest are remembered
export const MAX_NO_SHOW_KEYS = 20;

export const STATUS_PATHS = {
  presence: 'RoomAnalytics PeoplePresence',
  people: 'RoomAnalytics PeopleCount Current',
  noise: 'RoomAnalytics AmbientNoise Level A',
  calls: 'SystemUnit State NumberOfActiveCalls'
};
