//The settings Audio_Tuning knows: key -> { path, page, risky, unit, connector }. {n} in a path is the connector number;
//connector is the type in config.connectors (and the label of the row). Paths as in the RoomOS 11.5 API reference
const level = (path, page, extra) => ({ path, page, unit: 'dB', ...extra });
const risky = (path, page, extra) => ({ path, page, risky: true, ...extra });
const MIC = 'Audio Input Microphone {n}';
const USB_MIC = 'Audio Input USBMicrophone {n}';
const LINE = 'Audio Output Line {n}';

export const CATALOGUE = {
  //Everyday
  DefaultVolume: { path: 'Audio DefaultVolume', page: 'output' },
  RingVolume: { path: 'Audio SoundsAndAlerts RingVolume', page: 'output' },
  LineLevel: level(`${LINE} Level`, 'output', { connector: 'Line' }),
  OutputHdmiLevel: level('Audio Output HDMI {n} Level', 'output', { connector: 'OutputHDMI' }),
  MicLevel: level(`${MIC} Level`, 'mics', { connector: 'Microphone' }),
  MicNoiseReduction: { path: `${MIC} EchoControl NoiseReduction`, page: 'mics', connector: 'Microphone' },
  MicDereverberation: { path: `${MIC} EchoControl Dereverberation`, page: 'mics', connector: 'Microphone' },
  UsbMicLevel: level(`${USB_MIC} Level`, 'mics', { connector: 'USBMicrophone' }),
  MicrophoneMode: { path: 'Audio Input MicrophoneMode', page: 'mics' },
  //Runtime: Status Audio Microphones NoiseRemoval, written with the commands Activate / Deactivate (discovery.js)
  NoiseRemoval: { path: 'command:NoiseRemoval', page: 'mics' },
  //Runtime, outside the engine (no baseline, looks or reset): only in a call
  MusicMode: { page: 'mics' },
  HdmiLevel: level('Audio Input HDMI {n} Level', 'inputs', { connector: 'HDMI' }),
  MicEqualizerMode: { path: `${MIC} Equalizer Mode`, page: 'eq', connector: 'Microphone' },
  MicEqualizerId: { path: `${MIC} Equalizer ID`, page: 'eq', connector: 'Microphone' },
  LineEqualizerMode: { path: `${LINE} Equalizer Mode`, page: 'eq', connector: 'Line' },
  LineEqualizerId: { path: `${LINE} Equalizer ID`, page: 'eq', connector: 'Line' },
  //Risky: only with a PIN, and each change asks for it
  UltrasoundMaxVolume: risky('Audio Ultrasound MaxVolume', 'output'),
  InternalSpeakerMode: risky('Audio Output InternalSpeaker Mode', 'output'),
  LineMode: risky(`${LINE} Mode`, 'output', { connector: 'Line' }),
  MicMode: risky(`${MIC} Mode`, 'mics', { connector: 'Microphone' }),
  MicEchoControl: risky(`${MIC} EchoControl Mode`, 'mics', { connector: 'Microphone' }),
  UsbMicEchoControl: risky(`${USB_MIC} EchoControl Mode`, 'mics', { connector: 'USBMicrophone' }),
  PhantomPower: risky('Audio Microphones PhantomPower', 'mics'),
  AGC: risky('Audio Microphones AGC', 'mics'),
  NoiseRemovalMode: risky('Audio Microphones NoiseRemoval Mode', 'mics'),
  HdmiMode: risky('Audio Input HDMI {n} Mode', 'inputs', { connector: 'HDMI' }),
  UsbcLevel: risky('Audio Input USBC {n} Level', 'inputs', { connector: 'USBC', unit: 'dB' })
};

export const KEYS = Object.keys(CATALOGUE);
export const EVERYDAY = KEYS.filter((key) => !CATALOGUE[key].risky);
//The connector types an admin can filter (config.connectors) and name (config.connectorNames); HDMI is the input, Line the line out
export const CONNECTORS = ['Microphone', 'USBMicrophone', 'HDMI', 'Line', 'OutputHDMI', 'USBC'];

//The bands of the equalizer editor: pseudo-path eq:<equalizer>.<section>, one section each of config.eqEditor.sections
export const BANDS = [
  { band: 'bass', key: 'EqBass', FilterType: 'lowshelf', Frequency: '120', Q: '0.7' },
  { band: 'presence', key: 'EqPresence', FilterType: 'peaking', Frequency: '2500', Q: '1.0' },
  { band: 'treble', key: 'EqTreble', FilterType: 'highshelf', Frequency: '8000', Q: '0.7' }
];
export const BAND_SPACE = { type: 'Integer', min: -12, max: 12 };
