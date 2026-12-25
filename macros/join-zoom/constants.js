//Constants shared by the Join_Zoom modules
import { detectMacroName } from '../shared/macroName.js';

//The name is the key in Join_Zoom_Storage, so detectMacroName only accepts plain names (else the shipped name is used)
export const macroName = detectMacroName('Join_Zoom');

export const STORAGE_MACRO = 'Join_Zoom_Storage';
export const STORAGE_TEMPLATE = `var memory = {
	"./_$Info": "Storage of the Join_Zoom macro, do not edit"
}`;

//The macro of the legacy suite that keeps the data of the personal room
export const LEGACY_STORAGE_MACRO = 'Memory_Storage';
export const LEGACY_SCRIPT_NAME = 'JoinZoom_Main_4-1-1';
//btoa('PMIInfo') and the btoa of 'MeetingId', 'Passcode' and 'HostKey': the keys of the legacy entry
export const LEGACY_KEYS = { info: 'UE1JSW5mbw==', meetingId: 'TWVldGluZ0lk', passcode: 'UGFzc2NvZGU=', hostKey: 'SG9zdEtleQ==' };
//The panels of the legacy suite; only exactly these are ever removed
export const LEGACY_PANEL_IDS = [
  'joinZoom~4-1-1', 'joinZoom~4-1-1~Style_New', 'joinZoom~4-1-1~Style_New+Personal',
  'jzoomTools~4-1-1~Tools~Visible', 'jzoomTools~4-1-1~Tools~host', 'jzoomTools~4-1-1~Tools~participant'
];

export const PREFIX = 'prjZOOM_';
export const PANEL_JOIN = 'prjZOOM_join';
export const PANEL_TOOLS = 'prjZOOM_tools';
export const PAGE_JOIN = 'prjZOOM_page_join';
export const PAGE_PERSONAL = 'prjZOOM_page_personal';
export const OWN_PAGES = [PAGE_JOIN, PAGE_PERSONAL];

//WidgetIds of the panel "Join"
export const W = {
  meetingId: 'prjZOOM_meetingid',
  meetingIdEnter: 'prjZOOM_meetingid_enter',
  passcode: 'prjZOOM_passcode',
  passcodeEnter: 'prjZOOM_passcode_enter',
  role: 'prjZOOM_role',
  hostKey: 'prjZOOM_hostkey',
  connect: 'prjZOOM_connect',
  personalInfo: 'prjZOOM_personal_info',
  storeMeetingId: 'prjZOOM_store_meetingid',
  storePasscode: 'prjZOOM_store_passcode',
  storeHostKey: 'prjZOOM_store_hostkey',
  personalStart: 'prjZOOM_personal_start',
  personalClear: 'prjZOOM_personal_clear'
};
export const ROLE_PARTICIPANT = 'participant';
export const ROLE_HOST = 'host';

//FeedbackIds of the prompts and text inputs; an event counts only when its FeedbackId is exactly one of these
export const FB = {
  meetingId: 'prjZOOM_fb_meetingid',
  role: 'prjZOOM_fb_role',
  passcode: 'prjZOOM_fb_passcode',
  hostKey: 'prjZOOM_fb_hostkey',
  confirm: 'prjZOOM_fb_confirm',
  missingPasscode: 'prjZOOM_fb_missing_passcode',
  connecting: 'prjZOOM_fb_connecting',
  personalMeetingId: 'prjZOOM_fb_p_meetingid',
  personalPasscode: 'prjZOOM_fb_p_passcode',
  personalHostKey: 'prjZOOM_fb_p_hostkey',
  personalClear: 'prjZOOM_fb_p_clear',
  pin: 'prjZOOM_fb_pin',
  endMeeting: 'prjZOOM_fb_end_meeting'
};

export const PERSONAL_KEY = 'personal';
export const MIGRATED_KEY = 'migrated';

//The advanced options of Zoom: key in config.advancedOptions, name (upstream), code, default. The code 308 follows config.dualScreen
export const ADVANCED = [
  { key: 'cap720p', name: 'Cap 720p', code: '100003', on: false },
  { key: 'favorVideoChannelBandwidth', name: 'Favor Video Channel Bandwidth', code: '100004', on: false },
  { key: 'equalBandwidthForVideoAndContent', name: 'Equal Bandwidth for Video and Content', code: '100005', on: false },
  { key: 'favorContentChannelBandwidth', name: 'Favor Content Channel Bandwidth', code: '100006', on: false },
  { key: 'aes256Encryption', name: 'AES-256 Encryption', code: '100009', on: false },
  { key: 'forceOutOfBandDtmf', name: 'Force out-of-band DTMF', code: '200001', on: false },
  { key: 'suppressMeetingAudioPrompts', name: 'Suppress Meeting Audio Prompts', code: '200006', on: false },
  { key: 'videoSharingForDevice', name: 'Video Sharing for Device', code: '200009', on: false },
  { key: 'setVolumeLevel1', name: 'Set Volume Level 1', code: '300001', on: false },
  { key: 'setVolumeLevel2', name: 'Set Volume Level 2', code: '300002', on: false },
  { key: 'setVolumeLevel3', name: 'Set Volume Level 3', code: '300003', on: false },
  { key: 'enableMusicMode', name: 'Enable Music Mode', code: '306', on: false },
  { key: 'enableDualStream', name: 'Enable Dual Stream', code: '308', on: false, dual: true },
  { key: 'enable1080pSupport', name: 'Enable 1080p Support', code: '309', on: false },
  { key: 'suppressZoomDtmfMenu', name: 'Suppress Zoom DTMF Menu', code: '504', on: true },
  { key: 'forceSingleStreamVideo', name: 'Force Single Stream Video', code: '505', on: false },
  { key: 'moveClosedCaptioning', name: 'Move Closed Captioning', code: '506', on: false },
  { key: 'suppressReactions', name: 'Suppress Reactions', code: '508', on: false }
];

//The Zoom controls: WidgetId = prjZOOM_tool_<name>, text = key in the texts, code = what follows the '*' of the DTMF
//('*' for the buttons that close a list, so they send '**'). page: the page of the panel; only: 'host' or 'participant' when the
//button is shown for that role only; confirm: true asks before the code is sent; row: neighbours with the same row share a row; icon: a button with an icon and no text
export const TOOLS = [
  { name: 'ToggleRecord', text: 'toolRecord', code: '172', page: 'host', only: 'host', size: 4 },
  { name: 'LockUnlockMeeting', text: 'toolLock', code: '171', page: 'host', only: 'host', size: 4 },
  { name: 'MuteOnEntry', text: 'toolMuteOnEntry', code: '174', page: 'host', only: 'host', size: 4 },
  { name: 'MuteAll', text: 'toolMuteAll', code: '176', page: 'host', only: 'host', size: 2, row: 'mute' },
  { name: 'UnMuteAll', text: 'toolUnmuteAll', code: '177', page: 'host', only: 'host', size: 2, row: 'mute' },
  { name: 'EnableDisableWaitingRoom', text: 'toolWaitingRoom', code: '178', page: 'host', only: 'host', size: 4 },
  { name: 'EndMeeting', text: 'toolEndMeeting', code: '175', confirm: true, page: 'host', only: 'host', size: 4 },
  { name: 'raiseLowerHand', text: 'toolHand', code: '13', page: 'general', size: 4 },
  { name: 'ToggleChat', text: 'toolChat', code: '107', page: 'general', size: 2, row: 'chat' },
  { name: 'ToggleCaptions', text: 'toolCaptions', code: '108', page: 'general', size: 2, row: 'chat' },
  { name: 'unMuteMic', text: 'toolUnmute', code: '12', page: 'general', size: 4 },
  { name: 'ShowParticipants', text: 'toolParticipants', code: '16', page: 'general', size: 3, row: 'participants' },
  { name: 'CloseParticipantsList', icon: 'end', code: '*', page: 'general', size: 1, row: 'participants' },
  { name: 'ShowMeetingInfo', text: 'toolMeetingInfo', code: '19', page: 'general', size: 3, row: 'info' },
  { name: 'CloseMeetingInfo', icon: 'end', code: '*', page: 'general', size: 1, row: 'info' },
  { name: 'AdmitWaitingRoomParticipants', text: 'toolAdmit', code: '160', page: 'general', only: 'host', size: 4 },
  { name: 'EnterWaitingRoom', text: 'toolEnterWaitingRoom', code: '161', page: 'general', only: 'participant', size: 4 },
  { name: 'ChangeVideoLayout', text: 'toolLayout', code: '11', page: 'video', size: 4 },
  { name: 'PreviousGallery', icon: 'fast_bw', code: '104', page: 'video', size: 1, row: 'gallery' },
  { name: 'GalleryText', label: 'toolGallery', page: 'video', size: 2, row: 'gallery' },
  { name: 'NextGallery', icon: 'fast_fw', code: '106', page: 'video', size: 1, row: 'gallery' },
  { name: 'ShowHideNames', text: 'toolNames', code: '102', page: 'video', size: 4 },
  { name: 'ShowHIdeActiveVideoOnContent', text: 'toolActiveVideo', code: '109', page: 'video', size: 4 },
  { name: 'ShowHideNonVideoParticipants', text: 'toolNonVideo', code: '105', page: 'video', size: 4 },
  { name: 'DualScreenMode', text: 'toolDualScreen', code: '101', page: 'video', only: 'participant', size: 4 }
];
export const TOOL_PAGES = { host: 'prjZOOM_tools_host', general: 'prjZOOM_tools_general', video: 'prjZOOM_tools_video' };
export const toolWidgetId = (name) => `prjZOOM_tool_${name}`;

//A prompt is shown for this long once the dial was accepted (seconds)
export const CONNECT_HOST_SECONDS = 5;
export const CONNECT_PARTICIPANT_SECONDS = 20;
//The question before the meeting ends for everybody goes away after this time, and nothing happens
export const END_MEETING_SECONDS = 30;
//A Clear event this soon after a Response or Display of the same input is its echo, not a dismissal
export const CLEAR_ECHO_MS = 500;
//Pauses of the softened DTMF around the volume change
export const SOFTEN_GAP_MS = 300;
export const COMMAND_TIMEOUT_MS = 15000;
export const ALERT_SECONDS = 10;
export const LOCATIONS = ['HomeScreen', 'HomeScreenAndCallControls', 'CallControls', 'ControlPanel'];
export const MAX_MEETING_ID_DIGITS = 40;
export const MAX_PASSCODE_LENGTH = 32;
export const MAX_FLAVOR_TEXT = 70;
