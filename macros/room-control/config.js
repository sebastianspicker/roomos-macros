//Configuration that is edited on the device
//[Room_Control Configuration Start]************************/
export const config = {
  // Where the panel button is shown: 'HomeScreen', or 'HomeScreenAndCallControls' to also show it during calls
  location: 'HomeScreen',

  // Icon of the panel button. The name must be an icon that RoomOS has built in (for example 'Sliders', 'Home', 'Lightbulb',
  // 'Camera', 'Info'); an unknown name shows no icon
  icon: 'Sliders',

  // Which rows the page "Controls" shows. false leaves the row out. SpeakerTrack is also left out
  // when the device has no SpeakerTrack, whatever is set here
  rows: { volume: true, selfview: true, standby: true, speakerTrack: true },

  // Range of the volume slider (0 to 100 is the range of Audio Volume). It is narrowed to the range the device allows
  volumeRange: { min: 0, max: 100 },

  // Scenes: several settings applied with one tap. Every scene needs an id (1-32 characters: A-Z, a-z, 0-9, _ and -) and
  // a name per language; the other keys are optional and only the ones you give are applied:
  //   volume: 0..100      selfview: 'off' | 'pip' | 'fullscreen'      standby: 'awake' | 'halfwake' | 'standby'
  //   speakerTrack: true | false      doNotDisturb: true | false
  //   cameraPreset: a whole number from 1 (the PresetId), a text of digits only such as '1' (also a PresetId) or any other text
  //   (the Name of a camera preset)
  //   presentation: { connector: 1..8, sendToRemote: true | false }  starts the presentation of that input (the connector number of
  //   the laptop / INOGENI input of this room); sendToRemote false shows it in the room only (default true)
  //   shareReminderMinutes: 0..30  after this many minutes, if a call runs and nobody shares, one alert asks to share (0 = off)
  //   endButton: true  the page "Scenes" gets an End button. It ends the last applied scene with endButton (after a restart of the
  //   macro: the highlighted scene, if it has endButton): it stops the presentation, ends Do Not Disturb of the scene and asks
  //   Room_Reset for a reset (message room-reset/request). No PIN is asked; while a scene is being applied or waits for its PIN
  //   the button only asks to wait
  // [] means no page "Scenes". The scene that matches the live state is highlighted (cameraPreset is not compared)
  scenes: [
    {
      id: 'lecture',
      name: { en: 'Lecture', de: 'Vorlesung' },
      volume: 60,
      selfview: 'off',
      cameraPreset: 1,
      doNotDisturb: true,
      presentation: { connector: 2, sendToRemote: true },
      shareReminderMinutes: 2,
      endButton: true
    },
    {
      id: 'discussion',
      name: { en: 'Discussion', de: 'Diskussion' },
      volume: 50,
      selfview: 'pip',
      speakerTrack: true
    }
  ],

  // How long Do Not Disturb of a scene (doNotDisturb: true) lasts, in minutes (1 to 1440). It ends by itself after that time,
  // so the scene is no longer highlighted then (the state no longer matches)
  doNotDisturbMinutes: 1440,

  // PIN for applying a scene, 4 to 8 digits as text (for example '1234'); '' means no PIN
  scenesPin: '',

  // 'auto' follows the device UI language (German -> 'de', anything else -> 'en'); 'en' or 'de' forces one
  language: 'auto',

  // Overrides of single texts (keys: see the README), e.g.
  // texts: { en: { panelName: 'Controls' }, de: { panelName: 'Steuerung' } }
  texts: { en: {}, de: {} }
};
//[Room_Control Configuration End]************************/

//DO NOT EDIT below this LINE. You do so at your own risk :)

//Tree-shaking would inline unchanged values of the object above, so a value edited on the device would have no effect.
//Rollup must see config passed to a call that may change it. The object stays extensible (not sealed), so the macro can add
//a default for a key that an older block lacks
Object.assign(config, {});
