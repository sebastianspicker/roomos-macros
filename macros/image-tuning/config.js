//Configuration that is edited on the device
//[Image_Tuning Configuration Start]************************/
export const config = {
  // Where the panel button is shown: 'HomeScreen', 'HomeScreenAndCallControls', 'CallControls', 'ControlPanel' or 'Hidden'
  location: 'ControlPanel',

  // Icon of the panel button. The name must be an icon that RoomOS has built in (for example 'Lightbulb', 'Camera', 'Sliders')
  icon: 'Lightbulb',

  // The settings on the panel, in this order (any of 'ColorSaturation', 'ExposureCompensation', 'Brightness', 'Whitebalance',
  // 'Gamma', 'Backlight'). A setting the camera does not have is left out
  settings: ['ColorSaturation', 'ExposureCompensation', 'Brightness', 'Whitebalance', 'Gamma', 'Backlight'],

  // The camera ids to tune, for example ['1', '2']. [] means every connected camera
  cameras: [],

  // Configuration paths that replace the ones the macro finds, per setting; {n} is the camera id, e.g.
  // paths: { ColorSaturation: 'Cameras Camera {n} ColorSaturation Level' }. The device must document the path (value space)
  paths: {},

  // Looks of the administrator, at most 6, each with a button on the page "My settings", e.g.
  // looks: [{ name: { en: 'Bright', de: 'Hell' }, values: { Brightness: 24, Gamma: 'Auto', Backlight: 'On' } }]
  // A level is a number or a value of the device, 'Auto' switches the automatic mode on; Backlight is 'On' or 'Off'
  looks: [],

  // How many looks the users can save on the panel (0 to 6), kept in Image_Tuning_Storage
  userLooks: 3,

  // true: when the device goes into standby, every camera goes back to the values it had at the first start of this macro
  resetOnStandby: true,

  // 'auto' follows the device UI language (German -> 'de', anything else -> 'en'); 'en' or 'de' forces one
  language: 'auto',

  // Overrides of single texts (keys: see the README), e.g.
  // texts: { en: { panelName: 'Picture' }, de: { panelName: 'Bild' } }
  texts: { en: {}, de: {} }
};
//[Image_Tuning Configuration End]************************/

//DO NOT EDIT below this LINE. You do so at your own risk :)

//Tree-shaking would inline unchanged values of the object above, so a value edited on the device would have no effect.
//Rollup must see config passed to a call that may change it. The object stays extensible (not sealed), so the macro can add
//a default for a key that an older block lacks
Object.assign(config, {});
