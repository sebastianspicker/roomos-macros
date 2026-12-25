//Configuration and texts that are edited on the device
//[USB Mode Configuration Start]************************/
export const config = {
  // 'auto' follows the device UI language (German -> 'de', anything else -> 'en'); 'en' or 'de' forces one
  language: 'auto',

  // Prompt shown when USB mode starts; duration in seconds
  welcomePrompt: { enabled: true, duration: 15 },

  // Alert shown when the HDMI source disappears while USB mode is on; duration in seconds
  missingSourcePrompt: { duration: 20 },

  // Seconds USB mode waits for a lost HDMI signal to come back (e.g. the laptop switching mirror/extend or waking up)
  // before it ends; the presentation restarts as soon as the signal is back. 0 ends USB mode at once
  sourceLossGracePeriod: 10,

  // Ask for a 4-8 digit PIN before USB mode can be enabled; promptDuration in seconds.
  // Write the PIN as a string in quotes ('0123'), a number loses its leading zeros.
  // After 5 wrong entries Enable is locked for 60 seconds, doubling with every further lockout up to 15 minutes
  pinProtection: { enabled: false, pin: '0000', promptDuration: 30 },

  // PanelIds of other UI extensions to hide, e.g. ['panel_1', 'panel_2']; leave empty to hide nothing.
  // inUsbMode 'all' hides every other visible custom panel (e.g. the Join Zoom button) while USB mode is on
  hideCustomPanels: {
    inUsbMode: 'all',   // hidden while USB mode is on
    inDefaultMode: []   // hidden while USB mode is off
  },

  // 'standard' shares the Video Presentation DefaultSource; 'auto' shares the input that is already live, if any
  screenShareMode: 'standard',

  // true keeps the presentation running after USB mode is disabled
  continuousShare: false,

  // SX80 / MX700 / MX800 only: the output role that carries the camera image to the USB capture device ('Second' or 'Third')
  sx80_Mx700_800_selfviewOutput: 'Third',

  // Moves the touch panel avatar to the right screen on single screen setups
  touchAvatarCorrection: true,

  // Resolution of the output that carries the picture to the USB capture device while USB mode is on. '' leaves the output
  // untouched; set e.g. '1920_1080_60' (or 'Auto') when the capture device flickers or locks to 4K
  captureOutputResolution: ''
};

/* Text Localization - edit the texts below to match your wording; <p> starts a new line */
export const texts = {
  en: {
    welcomeTitle: 'Your laptop is connected',
    welcomeText: 'On your laptop choose the USB camera and USB microphone of the room, and the HDMI screen as speaker. Please leave selfview as it is.',
    welcomeDismiss: 'OK',
    missingSourceTitle: 'No HDMI signal',
    missingSourceText: 'HDMI signal lost, laptop mode ended. Check the cable, wake the laptop, then tap "Meeting on my laptop".',
    pinTitle: 'Enter PIN',
    pinText: 'Laptop mode is protected by a PIN.<p>Please enter the 4-8 digit PIN.',
    pinPlaceholder: '4-8 digit PIN',
    pinSubmit: 'OK',
    pinUnlockedTitle: 'Laptop mode unlocked',
    pinUnlockedText: 'Laptop mode starts now.',
    pinFailTitle: 'Wrong PIN, try again',
    setupTitle: 'Setting up laptop mode',
    setupText: 'First start: the settings of the room are checked.<p>Please wait until this message goes away, about 10 seconds.',
    monitorsAutoTitle: 'Laptop mode is switched off',
    monitorsAutoText: '"Video Monitors: Auto" does not work with laptop mode. Set the monitors by hand in the web interface, then restart the macros.',
    storageErrorTitle: 'Laptop mode not available',
    storageErrorText: 'Laptop mode does not work right now. Please call AV/IT support.',
    restoreIncompleteTitle: 'Settings not fully restored',
    restoreIncompleteText: 'Laptop mode ended, but some room settings could not be restored. If picture or sound is not as usual, call AV/IT support.',
    usbFailedTitle: 'Laptop mode could not start',
    usbFailedText: 'The device refused a setting, so the room was set back. Please call AV/IT support.',
    callActiveTitle: 'A call is running',
    callActiveText: 'End the call first, then tap "Meeting on my laptop" again.',
    privacyActiveTitle: 'Privacy is on',
    privacyActiveText: 'Switch privacy off first, then tap "Meeting on my laptop" again.',
    pinLockedTitle: 'Too many wrong PIN entries',
    pinLockedText: 'Laptop mode is locked after too many wrong PIN entries. Please try again later.',
    pinConfigInvalidTitle: 'PIN not set up correctly',
    pinConfigInvalidText: 'The PIN is not set up correctly, so laptop mode is not available. Please call AV/IT support.',
    panelEnable: 'Meeting on my laptop',
    panelDisable: 'End laptop mode'
  },
  de: {
    welcomeTitle: 'Ihr Laptop ist verbunden',
    welcomeText: 'Wählen Sie am Laptop USB-Kamera und USB-Mikrofon des Raums, als Lautsprecher den HDMI-Bildschirm. Selbstansicht bitte nicht ändern.',
    welcomeDismiss: 'OK',
    missingSourceTitle: 'Kein HDMI-Signal',
    missingSourceText: 'HDMI-Signal verloren, Laptop-Modus beendet. Kabel prüfen, Laptop aufwecken, dann "Meeting am Laptop" tippen.',
    pinTitle: 'PIN eingeben',
    pinText: 'Der Laptop-Modus ist durch eine PIN geschützt.<p>Bitte geben Sie die 4- bis 8-stellige PIN ein.',
    pinPlaceholder: '4- bis 8-stellige PIN',
    pinSubmit: 'OK',
    pinUnlockedTitle: 'Laptop-Modus entsperrt',
    pinUnlockedText: 'Der Laptop-Modus startet jetzt.',
    pinFailTitle: 'Falsche PIN, bitte erneut versuchen',
    setupTitle: 'Laptop-Modus wird eingerichtet',
    setupText: 'Erster Start: Die Einstellungen des Raums werden geprüft.<p>Bitte warten Sie, bis diese Meldung verschwindet, etwa 10 Sekunden.',
    monitorsAutoTitle: 'Laptop-Modus ist abgeschaltet',
    monitorsAutoText: '"Video Monitors: Auto" geht nicht mit dem Laptop-Modus. Monitore in der Weboberfläche von Hand einstellen, dann die Makros neu starten.',
    storageErrorTitle: 'Laptop-Modus nicht verfügbar',
    storageErrorText: 'Der Laptop-Modus geht gerade nicht. Bitte rufen Sie die Medientechnik an.',
    restoreIncompleteTitle: 'Einstellungen unvollständig',
    restoreIncompleteText: 'Laptop-Modus beendet, aber nicht alle Raumeinstellungen sind wiederhergestellt. Fehlt Bild oder Ton, rufen Sie die Medientechnik an.',
    usbFailedTitle: 'Laptop-Modus konnte nicht starten',
    usbFailedText: 'Das Gerät hat eine Einstellung abgelehnt, der Raum wurde zurückgesetzt. Bitte rufen Sie die Medientechnik an.',
    callActiveTitle: 'Es läuft ein Anruf',
    callActiveText: 'Beenden Sie zuerst den Anruf und tippen Sie dann erneut auf "Meeting am Laptop".',
    privacyActiveTitle: 'Privatsphäre ist an',
    privacyActiveText: 'Schalten Sie zuerst die Privatsphäre aus und tippen Sie dann erneut auf "Meeting am Laptop".',
    pinLockedTitle: 'Zu viele falsche PIN-Eingaben',
    pinLockedText: 'Der Laptop-Modus ist nach zu vielen falschen PIN-Eingaben gesperrt. Bitte versuchen Sie es später erneut.',
    pinConfigInvalidTitle: 'PIN nicht korrekt eingerichtet',
    pinConfigInvalidText: 'Die PIN ist nicht korrekt eingerichtet, daher ist der Laptop-Modus nicht verfügbar. Bitte rufen Sie die Medientechnik an.',
    panelEnable: 'Meeting am Laptop',
    panelDisable: 'Laptop-Modus beenden'
  }
};
//[USB Mode Configuration End]************************/

//DO NOT EDIT below this LINE. You do so at your own risk :)
