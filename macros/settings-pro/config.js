//Configuration that is edited on the device
//[Settings_Pro Configuration Start]************************/
export const config = {
  // REQUIRED: the PIN that every change in the panel asks for, 4 to 8 digits as text (for example '4711'). Without a valid PIN
  // the panel is not installed (there is no "no PIN" mode)
  pin: '',

  // How long a correct PIN keeps the panel unlocked, in minutes (1 to 60). The panel also locks when its page is closed and on standby
  unlockMinutes: 5,

  // Remote debugging (WebEngine) switches itself off after this many minutes (5 to 240), also after a restart of the macros
  remoteDebuggingMinutes: 30,

  // Where the panel button is shown: 'ControlPanel' (the settings area), 'HomeScreen', 'HomeScreenAndCallControls' or 'CallControls'
  location: 'ControlPanel',

  // Icon of the panel button. The name must be an icon that RoomOS has built in (for example 'Sliders', 'Info', 'Home')
  icon: 'Sliders',

  // Text that is not a web address is searched with this address; {q} is replaced by the text. Must start with https:// or http://, have a host,
  // and {q} must come after the host (after the first '/', '?' or '#'); no user:password@ in it
  searchUrl: 'https://duckduckgo.com/?q={q}',

  // Empty: any http(s) address can be opened. Otherwise the panel opens only these hosts (links inside a page are not limited): 'example.com' (exactly that host) or '.example.com'
  // (every host below it, not example.com itself). Text that is searched needs the host of searchUrl in the list as well
  webAllowedHosts: [],

  // true: when a call starts and "Hide all UI" is on, it is switched off for the call and switched on again when the call ends
  showUiDuringCalls: false,

  // true: a user interface that was hidden with "Hide all UI" of this panel is shown again when the device goes into standby.
  // Without it the only way back is the web interface or the API
  restoreUiOnStandby: false,

  // 'auto' follows the device UI language (German -> 'de', anything else -> 'en'); 'en' or 'de' forces one
  language: 'auto',

  // Overrides of single texts (keys: see the README), e.g.
  // texts: { en: { panelName: 'Admin' }, de: { panelName: 'Admin' } }
  texts: { en: {}, de: {} }
};
//[Settings_Pro Configuration End]************************/

//DO NOT EDIT below this LINE. You do so at your own risk :)

//Tree-shaking would inline unchanged values of the object above, so a value edited on the device would have no effect.
//Rollup must see config passed to a call that may change it. The object stays extensible (not sealed), so the macro can add
//a default for a key that an older block lacks
Object.assign(config, {});
