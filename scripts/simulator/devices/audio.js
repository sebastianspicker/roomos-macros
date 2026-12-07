//Audio settings of the device profiles (Audio_Tuning). APPROXIMATION after the Cisco "API Reference Guide, RoomOS 11.5" (D15502.04):
//the documented [n] ranges and value spaces per product, with the documented defaults as values. Not dumps of a device.

const literal = (...Value) => ({ ValueSpace: { type: 'Literal', Value } });
const integer = (Min, Max) => ({ ValueSpace: { type: 'Integer', Min: String(Min), Max: String(Max) } });

const OFF_ON = literal('Off', 'On');

//The parts every product has: ring volume, ultrasound, noise removal (config, status and commands), music mode (status and commands)
function base(out, ultrasoundMax) {
  out.add('Audio SoundsAndAlerts RingVolume', integer(0, 100), '50');
  out.add('Audio Ultrasound MaxVolume', integer(0, ultrasoundMax), String(ultrasoundMax));
  out.add('Audio Microphones NoiseRemoval Mode', literal('Disabled', 'Enabled', 'Manual'), 'Enabled');
  out.status('Audio Microphones NoiseRemoval', literal('On', 'Off'), 'Off');
  out.status('Audio Microphones MusicMode', literal('On', 'Off'), 'Off');
  for (const command of ['Audio Microphones NoiseRemoval Activate', 'Audio Microphones NoiseRemoval Deactivate', 'Audio Microphones MusicMode Start', 'Audio Microphones MusicMode Stop']) {
    out.docs[`Command ${command}`] = {};
  }
}

const range = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

const PROFILES = {
  //Exactly the "Room 55 summary" of the reference: no equalizer, AGC, USB-C input, Output Line Level or Output HDMI Level
  room55(out) {
    base(out, 70);
    for (const n of range(2, 3)) {
      out.add(`Audio Input Microphone ${n} Level`, integer(0, 24), '14');
      out.add(`Audio Input Microphone ${n} EchoControl NoiseReduction`, OFF_ON, 'On');
      out.add(`Audio Input Microphone ${n} EchoControl Dereverberation`, OFF_ON, 'Off');
      out.add(`Audio Input Microphone ${n} EchoControl Mode`, OFF_ON, 'On');
    }
    for (const n of range(1, 3)) out.add(`Audio Input Microphone ${n} Mode`, OFF_ON, 'On');
    out.add('Audio Input USBMicrophone 1 Level', integer(0, 24), '5');
    out.add('Audio Input USBMicrophone 1 EchoControl Mode', OFF_ON, 'On');
    for (const n of range(1, 2)) {
      out.add(`Audio Input HDMI ${n} Level`, integer(-24, 0), '-5');
      out.add(`Audio Input HDMI ${n} Mode`, OFF_ON, 'On');
    }
    out.add('Audio Microphones PhantomPower', OFF_ON, 'On');
    out.add('Audio Output InternalSpeaker Mode', literal('Off', 'On', 'UltrasoundOnly'), 'On');
    out.add('Audio Output Line 1 Mode', OFF_ON, 'On');
  },
  //Desk Pro: microphone mode, USB microphone, USB-C and HDMI 1 level
  deskPro(out) {
    base(out, 70);
    out.add('Audio Input MicrophoneMode', literal('Focused', 'Wide'), 'Focused');
    out.add('Audio Input USBMicrophone 1 Level', integer(0, 24), '5');
    out.add('Audio Input USBMicrophone 1 EchoControl Mode', OFF_ON, 'On');
    out.add('Audio Input USBC 1 Level', integer(-24, 0), '-5');
    out.add('Audio Input HDMI 1 Level', integer(-24, 0), '-5');
  },
  //Board Pro: one microphone input, USB microphone, HDMI and USB-C, phantom power, line out
  boardPro(out) {
    base(out, 70);
    out.add('Audio Input Microphone 1 Level', integer(0, 24), '14');
    out.add('Audio Input Microphone 1 Mode', OFF_ON, 'On');
    out.add('Audio Input USBMicrophone 1 Level', integer(0, 24), '5');
    out.add('Audio Input HDMI 1 Level', integer(-24, 0), '-5');
    out.add('Audio Input USBC 1 Level', integer(-24, 0), '-5');
    out.add('Audio Microphones PhantomPower', OFF_ON, 'On');
    out.add('Audio Output Line 1 Mode', OFF_ON, 'On');
  },
  //Codec Pro: Microphone 1..8 Level 0..70, the equalizer of the connectors and the commands of the equalizer
  codecPro(out) {
    base(out, 90);
    for (const n of range(1, 8)) {
      out.add(`Audio Input Microphone ${n} Level`, integer(0, 70), '58');
      out.add(`Audio Input Microphone ${n} Equalizer ID`, integer(1, 8), '1');
      out.add(`Audio Input Microphone ${n} Equalizer Mode`, OFF_ON, 'Off');
    }
    out.add('Audio Output Line 1 Level', integer(-24, 0), '0');
    out.add('Audio Output Line 1 Equalizer ID', integer(1, 8), '1');
    out.add('Audio Output Line 1 Equalizer Mode', OFF_ON, 'Off');
    out.docs['Command Audio Equalizer Update'] = {
      Enabled: literal('False', 'True'), EqualizerId: integer(1, 8), Section: integer(1, 6),
      FilterType: literal('highpass', 'highshelf', 'lowpass', 'lowshelf', 'none', 'peaking'),
      Frequency: { ValueSpace: { type: 'String', MinLength: '0', MaxLength: '32' } },
      Gain: { ValueSpace: { type: 'String', MinLength: '0', MaxLength: '32' } },
      Q: { ValueSpace: { type: 'String', MinLength: '0', MaxLength: '32' } }
    };
    out.docs['Command Audio Equalizer List'] = { EqualizerId: integer(1, 8) };
  }
};

//Adds the audio settings of the product to config, status and docs (all mutated)
export function addAudio(kind, config, status, docs) {
  const out = {
    docs,
    add(path, doc, value) {
      docs[`Configuration ${path}`] = doc;
      config[path] = value;
    },
    status(path, doc, value) {
      docs[`Status ${path}`] = doc;
      status[path] = value;
    }
  };
  PROFILES[kind](out);
}
