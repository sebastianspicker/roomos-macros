//Configuration that is edited on the device
//[Join_Zoom Configuration Start]************************/
export const config = {
  // The Zoom SIP domain of your organisation (the part after the @ of the dial string, a host name)
  sipDomain: 'zoomcrc.com',

  // More domains that also count as Zoom: for the Zoom controls and for clearing the call history. Example: ['lej.zmeu.us']
  extraDomains: [],

  // 'panel': the button opens a form (meeting ID, passcode, role, host key, "Connect to Zoom")
  // 'prompts': the button asks step by step (meeting ID, role, passcode, host key) and ends with a confirmation
  style: 'panel',

  // Where the button is shown: 'HomeScreen', 'HomeScreenAndCallControls', 'CallControls' or 'ControlPanel'
  location: 'HomeScreen',

  // Icon of the button. The name must be an icon that RoomOS has built in (for example 'Handset', 'Briefing', 'Webex')
  icon: 'Handset',

  // How many digits a meeting ID has (1 to 40 each, min not above max)
  meetingIdDigits: { min: 5, max: 40 },

  // 'digits' or 'alphanumeric': the characters a passcode may have (at most 32). The host key is empty or 6 to 10 digits
  passcodeRule: 'digits',

  // A text under the question for the meeting ID (at most 70 characters)
  additionalFlavorText: '',

  // true plays the sound 'Binding' when an entry is not valid and is asked for again
  errorSound: true,

  // The form (meeting ID, passcode, host key) is cleared after this many seconds without input, at standby or halfwake,
  // after dialling and when a call ends (10 to 86400)
  formTimeoutSeconds: 300,

  // 'Auto': the Zoom option 308 (dual stream) is on when the video outputs 1 and 2 are both connected; 'On'; 'Off'
  dualScreen: 'Auto',

  // The advanced options of Zoom (codes in the dial string). true switches an option on. The option 308 (enableDualStream) follows
  // dualScreen and is not listed here
  advancedOptions: {
    cap720p: false,                           // 100003 Force sending default video size to the device, max 720p
    favorVideoChannelBandwidth: false,        // 100004 3/4 of the bandwidth for video, 1/4 for content
    equalBandwidthForVideoAndContent: false,  // 100005 Equal shared bandwidth for video and content
    favorContentChannelBandwidth: false,      // 100006 3/4 of the bandwidth for content, 1/4 for video
    aes256Encryption: false,                  // 100009 AES-256 encryption
    forceOutOfBandDtmf: false,                // 200001 Force out-of-band DTMF
    suppressMeetingAudioPrompts: false,       // 200006 Suppress audio prompts when joining a meeting
    videoSharingForDevice: false,             // 200009 Video sharing mode for device sharing
    setVolumeLevel1: false,                   // 300001 Audio volume level 1 when joining
    setVolumeLevel2: false,                   // 300002 Audio volume level 2 when joining
    setVolumeLevel3: false,                   // 300003 Audio volume level 3 when joining
    enableMusicMode: false,                   // 306 Music sharing mode for device sharing
    enable1080pSupport: false,                // 309 1080p video (Group HD and a 3 Mb call rate are needed)
    suppressZoomDtmfMenu: true,               // 504 Suppress the visual DTMF menu (7 on a DTMF remote shows it again)
    forceSingleStreamVideo: false,            // 505 Video and content as a single stream
    moveClosedCaptioning: false,              // 506 Closed captioning at the bottom of the screen
    suppressReactions: false                  // 508 Suppress in-meeting reactions of other participants
  },

  // true: the in-call panel "Zoom controls" (DTMF controls of Zoom) is shown during a Zoom call
  dtmfTools: true,

  // How the Zoom controls send DTMF: 'Off' (silent), 'On' (the tones are heard), 'Tone' (a key tone, otherwise silent) or
  // 'Soften' (the tones are heard at the volume softenVolume, the volume is restored afterwards)
  dtmfFeedback: 'Off',

  // The volume (0 to 100) that 'Soften' lowers the volume to; a volume that is lower already is not changed
  softenVolume: 25,

  // true: after a Zoom call, and after a dial that failed, the entry of the call history is removed. The entry holds the dial string
  // with the passcode and the host key, so it would stay in Recents otherwise
  clearCallHistory: true,

  // Personal room: enabled adds a page where a meeting ID, passcode and host key are stored (in Join_Zoom_Storage, readable by
  // everyone who can read macros) and the room is started as host with one tap. pin (4 to 8 digits as text, '' = none) protects
  // storing, clearing and starting the personal room
  personal: { enabled: false, pin: '' },

  // The button "Join Webex" of the home screen: 'keep' leaves the setting alone, 'Auto' shows it, 'Hidden' hides it
  joinWebexButton: 'keep',

  // true removes the panels of the legacy suite Join Zoom 4-1-1 when the macro starts (a warning is logged either way). Deactivate
  // the legacy macros as well, they save their panels again when they start
  removeLegacyPanels: false,

  // The name of the main macro of the legacy suite, when it is not the shipped 'JoinZoom_Main_4-1-1' ('' = shipped name). It is
  // the key of its entry in Memory_Storage that the personal room is copied from once
  legacyScriptName: '',

  // 'auto' follows the device UI language (German -> 'de', anything else -> 'en'); 'en' or 'de' forces one
  language: 'auto',

  // Overrides of single texts (keys: see the README), e.g.
  // texts: { en: { panelName: 'Zoom' }, de: { panelName: 'Zoom' } }
  texts: { en: {}, de: {} }
};
//[Join_Zoom Configuration End]************************/

//DO NOT EDIT below this LINE. You do so at your own risk :)

//Tree-shaking would inline unchanged values of the object above, so a value edited on the device would have no effect.
//Rollup must see config passed to a call that may change it. The object stays extensible (not sealed), so the macro can add
//a default for a key that an older block lacks
Object.assign(config, {});
