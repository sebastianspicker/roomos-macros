//Configuration that is edited on the device
//[Macro_Manager Configuration Start]************************/
export const config = {
  // REQUIRED: the PIN, 4 to 8 digits as text (for example '4711'). Opening the panel, Refresh and every toggle ask for it (free inside
  // the unlock window). "Apply changes" always asks for a fresh entry, even inside the window; the answer "Apply" to the question
  // uses the unlock window again. Without a valid PIN the panel is not installed (there is no "no PIN" mode). The PIN is stored here,
  // so anyone who can edit macros on the device can read it
  pin: '',

  // How long a correct PIN keeps the panel unlocked, in minutes (1 to 60). The panel also locks when its page is closed and on standby
  unlockMinutes: 5,

  // Where the panel button is shown: 'ControlPanel' (the settings area), 'HomeScreen', 'HomeScreenAndCallControls' or 'CallControls'
  location: 'ControlPanel',

  // Icon of the panel button. The name must be an icon that RoomOS has built in (for example 'Sliders', 'Info', 'Home')
  icon: 'Disc',

  // ASSUMPTION: all macros together (the storage macros included) may use about 2 MB on the device. Adjust this if your device
  // documents another limit. It only decides the percentage and the warning, the macro does not enforce anything. In kilobytes
  storageLimitKb: 2048,

  // A warning is shown (panel) and logged (start check) when the macros use this many percent of storageLimitKb or more (1 to 100)
  warnPercent: 80,

  // Names of macros that are listed but can never be switched on or off here. Macro_Manager itself, every macro whose name ends
  // in _Storage and Memory_Storage are never switchable, listed or not. Example: ['USB_Mode_Version_2', 'Scheduler']
  // USB_Mode_Version_2 is protected: switching USB mode off during a USB session leaves the room configured for USB mode
  // Settings_Pro is protected: it switches remote debugging off after a while, and without it remote debugging stays on
  protectedMacros: ['USB_Mode_Version_2', 'Settings_Pro'],

  // true: 60 seconds after the start the sizes of the macros are read once and the usage is written to the log
  // (a warning at warnPercent). It never asks for the PIN and does not touch the panel
  startupCheck: true,

  // At most this many macros are rows of the panel (1 to 100); the others are named in the log. Their size still counts in the total
  maxRows: 30,

  // 'auto' follows the device UI language (German -> 'de', anything else -> 'en'); 'en' or 'de' forces one
  language: 'auto',

  // Overrides of single texts (keys: see the README), e.g.
  // texts: { en: { panelName: 'Macros' }, de: { panelName: 'Makros' } }
  texts: { en: {}, de: {} }
};
//[Macro_Manager Configuration End]************************/

//DO NOT EDIT below this LINE. You do so at your own risk :)

//Tree-shaking would inline unchanged values of the object above, so a value edited on the device would have no effect.
//Rollup must see config passed to a call that may change it. The object stays extensible (not sealed), so the macro can add
//a default for a key that an older block lacks
Object.assign(config, {});
