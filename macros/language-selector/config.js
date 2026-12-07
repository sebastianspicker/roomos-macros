//Configuration that is edited on the device
//[Language_Selector Configuration Start]************************/
export const config = {
  // The languages offered, in this order. Values are the RoomOS enum values of "UserInterface Language"
  // (English, EnglishUK, German, French, FrenchCanadian, Spanish, SpanishLatin, Italian, Dutch, Norwegian, Swedish, Danish, Finnish, Polish,
  // Portuguese, PortugueseBrazilian, Russian, Turkish, Czech, Hungarian, Japanese, Korean, ChineseSimplified, ChineseTraditional, Arabic, Hebrew, Catalan).
  // Entries the device does not support are logged and skipped
  languages: ['German', 'English'],

  // Where the language button is shown: 'HomeScreen', 'HomeScreenAndCallControls', 'CallControls', 'ControlPanel' or 'Hidden'
  location: 'HomeScreen',

  // The RoomOS icon of the language button (for example 'Language', 'Info', 'Help')
  icon: 'Language',

  // The language that a revert goes back to. 'auto' is the language that was active when this macro first started on this device
  // (kept in Language_Selector_Storage); a RoomOS enum value such as 'German' is used as it is
  defaultLanguage: 'auto',

  // When the language goes back to defaultLanguage (only if it differs). A revert never closes a panel.
  // onStandby: the device goes into standby; onHalfwake: the device goes into halfwake; onCallEnd: the last call ended;
  // afterMinutes: 0 = off, N = N minutes after the last selection made with this button (waits until a call is over).
  // The deadline of afterMinutes is stored, so a restart of the macro runtime does not forget it
  revert: { onStandby: true, onHalfwake: false, onCallEnd: false, afterMinutes: 0 },

  // true closes the panel after a language was selected
  closeAfterSelect: true,

  // true asks "Change the language to ...?" (OK / Cancel) before a language is set
  confirm: false,

  // Language of the texts of this macro: 'auto' follows the device UI language (German -> 'de', anything else -> 'en'); 'en' or 'de' forces one
  language: 'auto',

  // Overrides of single texts (keys: panelName, confirmTitle, confirmText, ok, cancel, alertTitle, failedText), e.g.
  // texts: { en: { panelName: 'Languages' }, de: { panelName: 'Sprachen' } }
  texts: { en: {}, de: {} }
};
//[Language_Selector Configuration End]************************/

//DO NOT EDIT below this LINE. You do so at your own risk :)

//Tree-shaking would inline unchanged values of the object above, so a value edited on the device would have no effect.
//Rollup must see config passed to a call that may change it. The object stays extensible (not sealed), so the macro can add
//a default for a key that an older block lacks
Object.assign(config, {});
