//Platform profiles and the settings USB mode saves, applies and restores

//SystemUnit ProductPlatform -> USB mode profile
export const PROFILES = {
  'Room 55': 'room55',
  'Codec Plus': 'plus', 'Room Kit': 'plus', 'Room 55D': 'plus', 'Room 70D': 'plus', 'Room 70S': 'plus',
  'Codec Pro': 'pro', 'Room 70D G2': 'pro', 'Room 70S G2': 'pro', 'Room 70 Panorama': 'pro', 'Room Panorama': 'pro',
  'SX80': 'pro', 'MX700': 'pro', 'MX700ST': 'pro', 'MX800': 'pro', 'MX800ST': 'pro', 'MX800D': 'pro',
  'Desk Pro': 'native', 'Room Kit Mini': 'native', 'Room USB': 'native',
  'SX10': 'not compatible', 'SX20': 'not compatible', 'DX70': 'not compatible', 'DX80': 'not compatible',
  'MX200 G2': 'not compatible', 'MX300 G2': 'not compatible', 'Board 55': 'not compatible', 'Board 55S': 'not compatible',
  'Board 70': 'not compatible', 'Board 70S': 'not compatible', 'Board 85S': 'not compatible'
};
export const SUPPORTED_PROFILES = ['room55', 'plus', 'pro'];
export const SELFVIEW_OVERRIDE_PLATFORMS = ['SX80', 'MX700', 'MX700ST', 'MX800', 'MX800ST', 'MX800D'];
export const NATIVE_USB_DOCS = {
  'Room Kit Mini': 'https://help.webex.com/en-us/n7qyx51/Using-Cisco-Webex-Room-Kit-Mini-as-a-USB-Camera',
  'Desk Pro': 'https://www.cisco.com/c/dam/en/us/td/docs/telepresence/endpoint/ce914/desk-pro-user-guide-ce914.pdf'
};

//Settings saved when USB mode starts and restored when it ends: [key in saved_Defaults, xConfiguration path].
//The keys keep the storage layout of earlier versions
export const SAVED_SETTINGS = {
  room55: [
    ['audioOut_1.mode', 'Audio Output Line 1 Mode'],
    ['audioOut_1.outputType', 'Audio Output Line 1 OutputType'],
    ['audioOutHdmi_2.mode', 'Audio Output HDMI 2 Mode']
  ],
  plus: [
    ['monitor_Role.conx_1', 'Video Output Connector 1 MonitorRole'],
    ['hzOffset_1', 'Video Output Connector 1 Location HorizontalOffset'],
    ['audioMic_AGC', 'Audio Microphones AGC'],
    ['audioOut_1.mode', 'Audio Output Line 1 Mode'],
    ['audioOut_1.outputType', 'Audio Output Line 1 OutputType']
  ],
  pro: [
    ['hzOffset_1', 'Video Output Connector 1 Location HorizontalOffset'],
    ['hzOffset_3', 'Video Output Connector 3 Location HorizontalOffset'],
    ['monitor_Role.conx_1', 'Video Output Connector 1 MonitorRole'],
    ['monitor_Role.conx_3', 'Video Output Connector 3 MonitorRole']
  ],
  all: [
    ['hzOffset_2', 'Video Output Connector 2 Location HorizontalOffset'],
    ['video_Monitors', 'Video Monitors'],
    ['monitor_Role.conx_2', 'Video Output Connector 2 MonitorRole'],
    ['userInterface_HideAll', 'UserInterface Features HideAll']
  ]
};

//Restored when a saved value is missing (e.g. defaults saved by versions before 2-4-0) or invalid:
//the room UI visible and the room microphones off the line output
export const SAFE_VALUES = {
  'UserInterface Features HideAll': 'False',
  'Audio Output Line 1 Mode': 'Off'
};

//Per profile, added to SAFE_VALUES: a Room 55 Single with the capture device on output 2 has one screen in normal use
//(Cisco setup guide: Video Monitors Single), so a Dual whose origin is unknown is not kept
export const SAFE_PROFILE_VALUES = {
  room55: { 'Video Monitors': 'Single' }
};

export function safeValues(profile) {
  return { ...SAFE_VALUES, ...SAFE_PROFILE_VALUES[profile] };
}

//Restored when a saved value is missing, per profile, and only for paths in the profile's saved settings and only
//where the device has the setting. Room 55: defaults saved by 2-4-0 have no 'audioOutHdmi_2.mode', and On is the device default
export const MISSING_FALLBACKS = {
  room55: { 'Audio Output HDMI 2 Mode': 'On' }
};

//Without these USB mode cannot work: the picture on the capture output and the room microphones on the line output
const CRITICAL_SETTING = /^(Video Monitors|Video Output Connector \d MonitorRole|Audio Output Line 1 (Mode|OutputType))$/;
export const isCriticalSetting = (path) => CRITICAL_SETTING.test(path);

const ON_OFF = ['On', 'Off'];
const ALLOWED_VALUES = {
  'Video Monitors': ['Single', 'Dual', 'DualPresentationOnly', 'Triple', 'TriplePresentationOnly'],
  'Audio Output Line 1 Mode': ON_OFF,
  'Audio Output HDMI 2 Mode': ON_OFF,
  'Audio Microphones AGC': ON_OFF,
  'UserInterface Features HideAll': ['True', 'False']
};
const MONITOR_ROLES = ['Auto', 'First', 'Second', 'Third', 'PresentationOnly', 'Recorder'];

//'Auto' or e.g. '1920_1080_60'
export function validResolution(value) {
  return typeof value === 'string' && (value === 'Auto' || /^\d{3,4}_\d{3,4}_\d{2,3}$/.test(value));
}

//A stored value is only applied when it is plausible for its path; returns the value or undefined
export function validateSetting(path, value) {
  if (typeof value !== 'string' && typeof value !== 'number') {
    return undefined;
  }
  const text = String(value);
  let valid;
  if (Object.prototype.hasOwnProperty.call(ALLOWED_VALUES, path)) {
    valid = ALLOWED_VALUES[path].includes(text);
  } else if (/^Video Output Connector \d+ MonitorRole$/.test(path)) {
    valid = MONITOR_ROLES.includes(text);
  } else if (/^Video Output Connector \d+ Resolution$/.test(path)) {
    valid = validResolution(text);
  } else if (/^Video Output Connector \d+ Location HorizontalOffset$/.test(path)) {
    valid = /^-?\d{1,3}$/.test(text) && Math.abs(Number(text)) <= 100;
  } else if (path === 'Audio Output Line 1 OutputType') {
    valid = /^[A-Za-z]{1,32}$/.test(text);
  } else {
    valid = /^[A-Za-z0-9_-]{1,32}$/.test(text);
  }
  return valid ? value : undefined;
}

//Settings applied while USB mode is on, as [xConfiguration path, value]
export const USB_SETTINGS = {
  room55: () => [
    ['Video Monitors', 'Dual'],
    ['Audio Output Line 1 Mode', 'On'],
    ['Audio Output Line 1 OutputType', 'Microphone'],
    //The Inogeni mixes HDMI audio into its USB microphone, so the room playback on HDMI 2 would echo the laptop's call
    ['Audio Output HDMI 2 Mode', 'Off']
  ],
  plus: (saved) => [
    ['Video Monitors', 'Dual'],
    ['Audio Microphones AGC', 'Off'],
    ['Audio Output Line 1 Mode', 'On'],
    ['Audio Output Line 1 OutputType', 'Microphone'],
    ['Video Output Connector 1 MonitorRole', 'First'],
    ['Video Output Connector 1 Location HorizontalOffset', saved.hzOffset_1]
  ],
  pro: (saved) => [
    ['Video Monitors', 'Triple'],
    ['Video Output Connector 3 MonitorRole', 'Third'],
    ['Video Output Connector 3 Location HorizontalOffset', saved.hzOffset_3]
  ],
  all: (saved) => [
    ['Video Output Connector 2 MonitorRole', 'Second'],
    ['Video Output Connector 2 Location HorizontalOffset', saved.hzOffset_2]
  ]
};

//current: xConfiguration path -> live value. A value that could not be read (undefined) is not held against USB mode,
//but at least one USB setting must be confirmed, so a room that hides its UI on purpose never looks like USB mode
export function looksLikeUsbMode(profile, current) {
  if (current['UserInterface Features HideAll'] !== 'True') {
    return false;
  }
  const checked = USB_SETTINGS[profile]({}).filter(([path, value]) => value !== undefined && current[path] !== undefined);
  return checked.length > 0 && checked.every(([path, value]) => current[path] === value);
}

export function selfviewMonitorRole(profile, platform, override) {
  if (profile !== 'pro') {
    return 'Second';
  }
  return SELFVIEW_OVERRIDE_PLATFORMS.includes(platform) ? override : 'Third';
}

//The output that carries the self-view to the capture device: 2, or 3 on a Codec Pro with the third output for it
export function captureConnector(profile, platform, override) {
  return selfviewMonitorRole(profile, platform, override) === 'Second' ? 2 : 3;
}

//With a single screen the touch panel avatar sits on output 2 in default mode; USB mode needs output 2 for the capture device
//In default mode only a correction that applies is set; the roles and offsets are the room's own otherwise
export function avatarSettings(profile, monitors, defaultMode, correct) {
  if (defaultMode && !correct) {
    return [];
  }
  const output2 = (role, offset) => [['Video Output Connector 2 MonitorRole', role], ['Video Output Connector 2 Location HorizontalOffset', offset]];
  const output3 = (role, offset) => [['Video Output Connector 3 MonitorRole', role], ['Video Output Connector 3 Location HorizontalOffset', offset]];
  switch (profile) {
    case 'room55':
    case 'plus':
      if (defaultMode) {
        return monitors === 'Single' ? output2('First', '0') : [];
      }
      return output2('Second', '1');
    case 'pro':
      if (correct && monitors === 'Single' && defaultMode) {
        return [...output2('First', '-1'), ...output3('First', '-1')];
      }
      if (correct && (monitors === 'Dual' || monitors === 'DualPresentationOnly')) {
        return defaultMode ? output3('First', '0') : output3('Third', '1');
      }
      return defaultMode ? [] : [...output2('Second', '0'), ...output3('Third', '1')];
    default:
      return [];
  }
}
