//Configuration that is edited on the device
//[Audio_Tuning Configuration Start]************************/
export const config = {
  // Where the panel button is shown: 'HomeScreen', 'HomeScreenAndCallControls', 'CallControls', 'ControlPanel' or 'Hidden'
  location: 'ControlPanel',

  // Icon of the panel button. The name must be an icon that RoomOS has built in (for example 'Volume', 'Microphone', 'Sliders')
  icon: 'Media',

  // The settings on the panel, in this order. A setting the device does not have is left out. Everyday settings:
  // 'DefaultVolume', 'RingVolume', 'LineLevel', 'OutputHdmiLevel', 'MicLevel', 'MicNoiseReduction', 'MicDereverberation',
  // 'UsbMicLevel', 'MicrophoneMode', 'NoiseRemoval', 'MusicMode', 'HdmiLevel', 'MicEqualizerMode', 'MicEqualizerId',
  // 'LineEqualizerMode', 'LineEqualizerId'.
  // Risky settings, offered only with a pin below (every change asks for it): 'UltrasoundMaxVolume', 'InternalSpeakerMode',
  // 'LineMode', 'MicMode', 'MicEchoControl', 'UsbMicEchoControl', 'PhantomPower', 'AGC', 'NoiseRemovalMode', 'HdmiMode', 'UsbcLevel'
  settings: ['DefaultVolume', 'RingVolume', 'LineLevel', 'OutputHdmiLevel', 'MicLevel', 'MicNoiseReduction', 'MicDereverberation',
    'UsbMicLevel', 'MicrophoneMode', 'NoiseRemoval', 'MusicMode', 'HdmiLevel', 'MicEqualizerMode', 'MicEqualizerId',
    'LineEqualizerMode', 'LineEqualizerId'],

  // PIN for the risky settings: 4 to 8 digits as text, e.g. '4711'. '' = no risky settings
  pin: '',

  // After a right PIN, further changes of risky settings need no PIN for this many minutes (0 to 60; 0 = ask every time)
  unlockMinutes: 5,

  // Connector settings are looked for on the connectors 1 to maxConnectors (1 to 16)
  maxConnectors: 8,

  // The connectors to offer per type; [] means all that were found. Keep every type in the list (the deploy tool compares it), e.g.
  // connectors: { Microphone: [2, 3], USBMicrophone: [], HDMI: [], Line: [], OutputHDMI: [], USBC: [] }. HDMI is the HDMI input, Line the line
  // out, OutputHDMI the HDMI output, USBC the USB-C input
  connectors: { Microphone: [], USBMicrophone: [], HDMI: [], Line: [], OutputHDMI: [], USBC: [] },

  // Names of single connectors, e.g. { 'Microphone.2': { en: 'Lectern', de: 'Pult' } } (a text is used for both languages)
  connectorNames: {},

  // Equalizer editor (Codec Pro, Codec EQ, Room 70 G2, Panorama): Bass, Presence and Treble of equalizer equalizerId (1 to 8),
  // written to the sections given. 0 = off. Use an equalizer that the Audio Console does not use
  eqEditor: { equalizerId: 0, sections: [1, 2, 3] },

  // Looks of the administrator, at most 6, each with a button on the page "My settings", e.g.
  // looks: [{ name: { en: 'Lecture', de: 'Vortrag' }, values: { DefaultVolume: 60, 'MicLevel.2': 18, NoiseRemoval: 'On' } }]
  looks: [],

  // How many looks the users can save on the panel (0 to 6), kept in Audio_Tuning_Storage
  userLooks: 3,

  // true: when the device goes into standby, the settings go back to the values they had at the first start of this macro
  resetOnStandby: true,

  // 'auto' follows the device UI language (German -> 'de', anything else -> 'en'); 'en' or 'de' forces one
  language: 'auto',

  // Overrides of single texts (keys: see the README), e.g.
  // texts: { en: { panelName: 'Sound' }, de: { panelName: 'Ton' } }
  texts: { en: {}, de: {} }
};
//[Audio_Tuning Configuration End]************************/

//DO NOT EDIT below this LINE. You do so at your own risk :)

//Tree-shaking would inline unchanged values of the object above, so a value edited on the device would have no effect.
//Rollup must see config passed to a call that may change it. The object stays extensible (not sealed), so the macro can add
//a default for a key that an older block lacks
Object.assign(config, {});
