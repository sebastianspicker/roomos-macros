//Configuration that is edited on the device
//[Soft_Mute Configuration Start]************************/
export const config = {
  // Where the mute button is shown: 'HomeScreen', or 'HomeScreenAndCallControls' to also show it during calls
  location: 'HomeScreen',

  // Button colours as '#RRGGBB'
  colors: { muted: '#d43b52', unmuted: '#148579' },

  // true mutes the microphones again after a call ended while they were muted
  // (RoomOS unmutes at the end of a call unless "Conference MicUnmuteOnDisconnect Mode" is Off)
  keepMutedAfterCall: false,

  // true mutes the microphones when the device wakes up from standby or halfwake
  muteOnWake: false,

  // Privacy mode adds a second button: it mutes the microphones, optionally mutes the video (Video Input MainVideo Mute)
  // and optionally activates Do Not Disturb. Ending it undoes only what it changed itself.
  // endOnStandby: true ends it when the device goes into standby, so the next person does not start with muted microphones;
  // false keeps it on until somebody ends it
  privacy: { enabled: false, muteVideo: true, doNotDisturb: true, endOnStandby: true },

  // true mutes the microphones when a call becomes connected (not when they are muted already, e.g. by the privacy mode)
  muteOnCallStart: false,

  // Mute_Guard: while the microphones are muted (and, with onlyInCall, a call is active) the microphone level is watched; when it stays
  // above levelThreshold for holdSeconds, a message "Your microphone is muted" is shown (with an Unmute option when offerUnmute),
  // at most once per cooldownSeconds. levelThreshold is on the 0 to 70 scale of the VuMeter: room noise is mostly below 20, speech
  // at a table microphone mostly above 30. connectors: 'auto' (the microphone connectors of the device) or a list such as [1, 2].
  // The privacy mode never gets an Unmute option. USB mode pauses the guard (USB mode owns the VuMeter then)
  muteGuard: { enabled: false, onlyInCall: true, levelThreshold: 30, holdSeconds: 2, cooldownSeconds: 30, connectors: 'auto', offerUnmute: true },

  // true removes the button 'soft-mute' of the upstream CiscoDevNet "Soft Mute" sample when the macro starts.
  // Disable (or delete) the upstream macro as well, it saves its button again when it starts
  removeUpstreamPanel: true,

  // 'auto' follows the device UI language (German -> 'de', anything else -> 'en'); 'en' or 'de' forces one
  language: 'auto',

  // Overrides of single texts (keys: muted, unmuted, privacyOn, privacyOff, alertTitle, muteFailedText, inCallOnlyText, privacyFailedText, privacyNoMicText, guardText, guardStay, guardUnmute), e.g.
  // texts: { en: { muted: 'Mic off' }, de: { muted: 'Stumm' } }
  texts: { en: {}, de: {} }
};
//[Soft_Mute Configuration End]************************/

//DO NOT EDIT below this LINE. You do so at your own risk :)

//Tree-shaking would inline unchanged values of the object above, so a value edited on the device would have no effect.
//Rollup must see config passed to a call that may change it. The object stays extensible (not sealed), so the macro can add
//a default for a key that an older block lacks
Object.assign(config, {});
