//The runtime state of the macro

export const state = {
  platform: undefined,
  profile: undefined,
  language: 'en',
  languagePending: false,  // the UI language changed before the macro was ready
  ready: false,            // true once a supported platform was detected and the UI recovered
  nativePassthrough: false, // Cisco's native HDMI passthrough ("Call from laptop") is on: the macro stays idle
  usbActive: false,
  usbSession: 0,           // counts USB mode starts, so a late source-loss check cannot act on a newer session
  touchedSession: 0,       // the last session that changed the room: ending a later one restores nothing
  firstTimeSetup: false,
  activeSource: 0,
  ownStopUntil: 0,         // the PresentationPreviewStopped of the macro's own Presentation Stop is expected until then
  savedDefaults: undefined, // copy of the defaults saved or read for the current USB session
  pinFailures: 0,
  pinLockouts: 0,
  pinLockedUntil: 0
};
