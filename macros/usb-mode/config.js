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
    welcomeTitle: 'USB Passthrough Mode',
    welcomeText: 'You can use all of the room cameras and microphones normally. In your conferencing software, choose the USB camera and USB microphone, and the room display (HDMI) as speaker. DO NOT ADJUST SELFVIEW.',
    welcomeDismiss: 'Dismiss',
    missingSourceTitle: 'No HDMI Input Detected',
    missingSourceText: 'The HDMI signal from the laptop was lost, so USB mode was ended. Check the HDMI cable and wake the laptop, then enable USB mode again.',
    pinTitle: 'Enter Pin to Unlock',
    pinText: 'USB mode has been pin protected by a system administrator.<p>Please enter the 4-8 digit numeric pin to unlock',
    pinPlaceholder: '4-8 Digit Pin',
    pinSubmit: 'Enter',
    pinUnlockedTitle: 'USB Mode Unlocked',
    pinUnlockedText: 'Enjoy your meeting',
    pinFailTitle: 'Invalid Pin, Try Again',
    setupTitle: '⚠ Setting up USB mode ⚠',
    setupText: 'Set-up detected, running initial USB mode check<p>Please wait until this prompt clears, about 10 seconds',
    monitorsAutoTitle: 'USB Mode Disabled',
    monitorsAutoText: 'The configuration "Video Monitors Auto" is not allowed because USB Passthrough will not work correctly. Follow the step-by-step instructions for configuring your codec web interface with manual monitor values, then restart the macros.',
    storageErrorTitle: 'USB Mode Unavailable',
    storageErrorText: 'USB mode is currently unavailable. Please ask your administrator to check the USB_Mode_Storage macro and the log of the USB mode macro.',
    restoreIncompleteTitle: 'Settings Not Fully Restored',
    restoreIncompleteText: 'USB mode was ended, but some room settings could not be restored. If audio or video does not work as usual, please contact your administrator.',
    usbFailedTitle: 'USB Mode Could Not Start',
    usbFailedText: 'Some settings for USB mode could not be applied, so the room was set back. Please ask your administrator to check the log of the USB mode macro.',
    privacyActiveTitle: 'Privacy Mode Is On',
    privacyActiveText: 'Please switch off privacy mode first, then enable USB mode.',
    pinLockedTitle: 'Too Many Wrong PIN Entries',
    pinLockedText: 'USB mode is temporarily locked after too many wrong PIN entries. Please try again later.',
    pinConfigInvalidTitle: 'PIN Not Set Up Correctly',
    pinConfigInvalidText: 'The PIN for USB mode is not set up correctly, so USB mode cannot be enabled. Please contact your administrator.',
    panelEnable: 'Enable USB Mode',
    panelDisable: 'Disable USB Mode'
  },
  de: {
    welcomeTitle: 'USB-Passthrough-Modus',
    welcomeText: 'Kameras und Mikrofone des Raums stehen Ihrem Laptop jetzt zur Verfügung. Wählen Sie in Ihrer Konferenzsoftware die USB-Kamera, das USB-Mikrofon und als Lautsprecher das Raumdisplay (HDMI). Bitte verändern Sie die Selbstansicht NICHT.',
    welcomeDismiss: 'Schließen',
    missingSourceTitle: 'Kein HDMI-Signal erkannt',
    missingSourceText: 'Das HDMI-Signal des Laptops ist ausgefallen, daher wurde der USB-Modus beendet. Prüfen Sie das HDMI-Kabel, wecken Sie den Laptop auf und aktivieren Sie den USB-Modus anschließend erneut.',
    pinTitle: 'PIN eingeben',
    pinText: 'Der USB-Modus ist durch eine PIN geschützt.<p>Bitte geben Sie die 4- bis 8-stellige PIN ein.',
    pinPlaceholder: '4- bis 8-stellige PIN',
    pinSubmit: 'OK',
    pinUnlockedTitle: 'USB-Modus entsperrt',
    pinUnlockedText: 'Viel Erfolg bei Ihrem Meeting',
    pinFailTitle: 'Falsche PIN, bitte erneut versuchen',
    setupTitle: '⚠ USB-Modus wird eingerichtet ⚠',
    setupText: 'Ersteinrichtung erkannt, der USB-Modus wird geprüft.<p>Bitte warten Sie, bis diese Meldung verschwindet (ca. 10 Sekunden).',
    monitorsAutoTitle: 'USB-Modus deaktiviert',
    monitorsAutoText: '„Video Monitors: Auto“ ist nicht zulässig, USB-Passthrough funktioniert damit nicht korrekt. Stellen Sie die Monitorwerte laut Installationsanleitung in der Weboberfläche manuell ein und starten Sie danach die Makros neu.',
    storageErrorTitle: 'USB-Modus nicht verfügbar',
    storageErrorText: 'Der USB-Modus ist derzeit nicht verfügbar. Bitte wenden Sie sich an Ihre Administration, damit das Makro „USB_Mode_Storage“ und das Protokoll des USB-Mode-Makros geprüft werden.',
    restoreIncompleteTitle: 'Einstellungen nicht vollständig wiederhergestellt',
    restoreIncompleteText: 'Der USB-Modus wurde beendet, einige Raumeinstellungen konnten aber nicht wiederhergestellt werden. Falls Bild oder Ton nicht wie gewohnt funktionieren, wenden Sie sich bitte an Ihre Administration.',
    usbFailedTitle: 'USB-Modus konnte nicht starten',
    usbFailedText: 'Einige Einstellungen für den USB-Modus ließen sich nicht setzen, der Raum wurde zurückgesetzt. Bitte wenden Sie sich an Ihre Administration.',
    privacyActiveTitle: 'Privatsphäre-Modus ist an',
    privacyActiveText: 'Bitte schalten Sie zuerst den Privatsphäre-Modus aus und aktivieren Sie dann den USB-Modus.',
    pinLockedTitle: 'Zu viele falsche PIN-Eingaben',
    pinLockedText: 'Der USB-Modus ist nach zu vielen falschen PIN-Eingaben vorübergehend gesperrt. Bitte versuchen Sie es später erneut.',
    pinConfigInvalidTitle: 'PIN nicht korrekt eingerichtet',
    pinConfigInvalidText: 'Die PIN für den USB-Modus ist nicht korrekt eingerichtet, daher kann der USB-Modus nicht aktiviert werden. Bitte wenden Sie sich an Ihre Administration.',
    panelEnable: 'USB-Modus aktivieren',
    panelDisable: 'USB-Modus beenden'
  }
};
//[USB Mode Configuration End]************************/

//DO NOT EDIT below this LINE. You do so at your own risk :)
