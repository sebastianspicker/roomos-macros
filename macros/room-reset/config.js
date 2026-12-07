//Configuration that is edited on the device
//[Room_Reset Configuration Start]************************/
export const config = {
  // What starts a reset. A reset never runs during a call
  triggers: {
    // true: the last call ended (NumberOfActiveCalls went to 0), reset after debounceSeconds
    callEnded: true,
    // 'Halfwake' resets when the device enters halfwake or standby, 'Standby' only on standby, 'Off' never
    standby: 'Halfwake',
    // true: the end time of the current booking (Bookings List) passed and nobody is in a call
    bookingEnded: false,
    // 0 = off. Reset once when nobody is in the room (RoomAnalytics PeoplePresence 'No') and there was no call for this many minutes
    // (0 to 1440). This also ends a forgotten presentation. The next reset needs someone to have been in the room since
    idleMinutes: 0,
    // true: a home screen button "Reset room" with a confirmation prompt
    button: false,
    // true: another macro of the collection, for example the End button of a Room_Control scene, may ask for a reset with the message
    // room-reset/request. false ignores such messages. The reset still never runs during a call, USB mode or privacy mode
    request: true
  },

  // Triggers within this many seconds give one reset (0 to 300)
  debounceSeconds: 10,

  // What a reset does, always in this order: presentation, selfview, main video, camera preset, volume, microphones,
  // Do Not Disturb, web views, call history. Only what is needed is done (a volume that is right is not set again)
  actions: {
    // 0 to 100, or null to leave the volume
    volume: 50,
    unmuteMicrophones: true,
    stopPresentation: true,
    doNotDisturbOff: true,
    selfviewOff: true,
    // Video Input MainVideo Unmute
    unmuteMainVideo: true,
    // The number of a camera preset to activate (1 to 35), or null for none
    cameraPreset: null,
    // UserInterface WebView Clear (only where the command exists)
    clearWebViews: true,
    // CallHistory DeleteAll
    deleteCallHistory: false
  },

  // true: no reset while USB mode is on (message usb-mode/state of the USB Mode macro)
  skipDuringUsbMode: true,

  // true: no reset while the privacy mode of Soft_Mute is on (message privacy/state)
  skipDuringPrivacy: true,

  // 'auto' follows the device UI language (German -> 'de', anything else -> 'en'); 'en' or 'de' forces one
  language: 'auto',

  // Overrides of single texts (keys: panelName, confirmTitle, confirmText, optionReset, optionCancel), e.g.
  // texts: { en: { panelName: 'Tidy up' }, de: { panelName: 'Aufräumen' } }
  texts: { en: {}, de: {} }
};
//[Room_Reset Configuration End]************************/

//DO NOT EDIT below this LINE. You do so at your own risk :)

//Tree-shaking would inline unchanged values of the object above, so a value edited on the device would have no effect.
//Rollup must see config passed to a call that may change it. The object stays extensible (not sealed), so the macro can add
//a default for a key that an older block lacks
Object.assign(config, {});
