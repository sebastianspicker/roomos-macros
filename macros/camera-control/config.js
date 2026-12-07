//Configuration that is edited on the device
//[Camera_Control Configuration Start]************************/
export const config = {
  // Where the panel button is shown: 'HomeScreen', 'HomeScreenAndCallControls' (also during calls), 'CallControls' or 'ControlPanel'
  location: 'HomeScreenAndCallControls',

  // Icon of the panel button. The name must be an icon that RoomOS has built in (for example 'Camera', 'Home', 'Info')
  icon: 'Camera',

  // Names of camera presets per PresetId and language. A preset without an entry (or without that language) shows the Name
  // it has on the device. Example: { '1': { en: 'Whole room', de: 'Ganzer Raum' } }
  presetLabels: {},

  // How many presets the page "Presets" shows at most (1 to 50). Further presets are left out and a warning is logged
  maxPresets: 20,

  // Speed of pan, tilt and zoom at the first start, 1 (slow) to 15 (fast). The slider on the panel changes it and the new
  // value is kept in Camera_Control_Storage
  speed: 7,

  // The longest time a movement runs: the macro stops it after this many seconds without a new press of the same button,
  // also when the device never reports that the button was released (1 to 60)
  rampSafetyStopSeconds: 30,

  // true: the first manual movement (D-pad, zoom, center) while SpeakerTrack is active switches SpeakerTrack off,
  // (activating a preset counts as a manual movement), and it is switched on again after resumeTrackingSeconds without movement
  // or at the end of a call
  pauseTracking: true,

  // Seconds without a manual movement until SpeakerTrack is switched on again; 0 means never by time
  resumeTrackingSeconds: 120,

  // Both cameras in one picture (only with at least two cameras). UNVERIFIED: the Layout values of
  // Video Input SetMainVideoSource depend on the RoomOS version and the device ('Equal', 'PIP', ...); see the README
  composite: { enabled: false, layout: 'Equal' },

  // 'auto' follows the device UI language (German -> 'de', anything else -> 'en'); 'en' or 'de' forces one
  language: 'auto',

  // Overrides of single texts (keys: see the README), e.g.
  // texts: { en: { panelName: 'Cameras' }, de: { panelName: 'Kameras' } }
  texts: { en: {}, de: {} }
};
//[Camera_Control Configuration End]************************/

//DO NOT EDIT below this LINE. You do so at your own risk :)

//Tree-shaking would inline unchanged values of the object above, so a value edited on the device would have no effect.
//Rollup must see config passed to a call that may change it. The object stays extensible (not sealed), so the macro can add
//a default for a key that an older block lacks
Object.assign(config, {});
