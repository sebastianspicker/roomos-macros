//Configuration that is edited on the device
//[Health_Monitor Configuration Start]************************/
export const config = {
  // Where an alert goes. A list; without a usable target the checks still run and every alert is only written to the log. Types:
  //   { type: 'webhook', url: 'https://example.com/hook', headers: { 'Authorization': 'Bearer ...' } }  a generic JSON webhook
  //   { type: 'webex', token: '...', roomId: '...' }   (or toPersonEmail: 'name@example.com' instead of roomId)  a Webex bot message
  //   { type: 'teams', url: 'https://...' }            a Microsoft Teams Workflows (Power Automate) webhook
  // The url and the token are readable by everyone who can open this macro. A target may have an "id" (text or number): then it can
  // be moved in the list without the alerts that wait for delivery being dropped. The placeholder below (an empty url) is no target
  targets: [
    { type: 'webhook', url: '', headers: {} }
  ],

  // false: only https URLs are used. true also allows http:// URLs (unencrypted, on a trusted network only; the device
  // setting HttpClient AllowHTTP must be True as well)
  allowHttp: false,

  // Status Diagnostics Message: an alert for every new message of this level or above
  diagnostics: {
    enabled: true,
    // 'Info', 'Warning', 'Error' or 'Critical'
    minLevel: 'Warning',
    // true: also an alert when the message is gone
    notifyResolved: true
  },

  // Status Peripherals ConnectedDevice: touch panels and Navigators that were connected and are not any more
  peripherals: {
    enabled: true,
    // The types to watch
    types: ['TouchPanel', 'Navigator'],
    // Seconds a device may be away before the alert (0 to 86400)
    graceSeconds: 60,
    // IDs of devices that were removed on purpose and must not be watched any more
    ignoreIds: []
  },

  // Status Video Input Connector <n> Connected, e.g. for a document camera or the PC of the room. Example:
  // list: [{ connector: 3, name: 'Document camera', expect: 'Connected', graceSeconds: 120 }]   (expect and graceSeconds are optional)
  // expect is 'Connected' (the status is True) or 'Disconnected' (the status is False)
  inputs: {
    enabled: true,
    // Seconds an input may differ before the alert (0 to 86400)
    graceSeconds: 120,
    list: []
  },

  // Status SIP Registration Status and Status Webex Status. An alert only when the status was 'Registered' before
  registration: {
    enabled: true,
    sip: true,
    webex: true,
    // Seconds the registration may be away before the alert (0 to 86400)
    graceSeconds: 300
  },

  // Status SystemUnit Uptime: tells a restart of the device from a restart of the macros
  reboot: {
    enabled: true,
    // true: also an alert when only the macros were restarted (the device kept running)
    notifyMacroRestart: false,
    // A planned restart does not alert: a restart of the device that is noticed at a macro start inside this window, or within 30 minutes
    // after its end, is only written to the log. Local time 'HH:MM'; both '' = off. Set it to the reboot window of the Scheduler macro
    quietWindow: { from: '', to: '' }
  },

  // The storage the macros use (Macros Macro Get, the sizes of all macros). Checked once after startupGraceSeconds, then once a day (at
  // heartbeat.at when that is set, else every 24 hours). At warnPercent or more an alert is sent, and again as "resolved" when the use
  // is lower again. The alert says "at least" when the size of some macros could not be read. It never contains macro content
  storage: {
    enabled: true,
    // ASSUMPTION: all macros together (the storage macros included) may use about 2 MB on the device. Adjust this if your device
    // documents another limit. It only decides the percentage and the alert, the macro does not enforce anything. In kilobytes
    limitKb: 2048,
    // 1 to 100
    warnPercent: 80
  },

  // A summary once a day at this local time, 'HH:MM'. '' = off
  heartbeat: {
    at: '',
    // true: the summary also lists the versions of the macros (read from their banners) and the storage use
    versions: true
  },

  // true: the summary also shows the room temperature, relative humidity and air quality index, when the device or a connected
  // Room Navigator reports them. A device without these sensors shows nothing
  roomFigures: {
    enabled: true
  },

  // The same problem is not alerted again within this many minutes (0 to 10080)
  cooldownMinutes: 60,

  // No alert in the first seconds after the macro started (0 to 3600). What is still wrong after that is alerted once
  startupGraceSeconds: 180,

  // 'auto' follows the device UI language (German -> 'de', anything else -> 'en'); 'en' or 'de' forces one
  language: 'auto',

  // Overrides of single texts (keys: see the README), e.g.
  // texts: { en: { diagTitle: 'Problem: {description}' }, de: { diagTitle: 'Problem: {description}' } }
  texts: { en: {}, de: {} }
};
//[Health_Monitor Configuration End]************************/

//DO NOT EDIT below this LINE. You do so at your own risk :)

//Tree-shaking would inline unchanged values of the object above, so a value edited on the device would have no effect.
//Rollup must see config passed to a call that may change it. The object stays extensible (not sealed), so the macro can add
//a default for a key that an older block lacks
Object.assign(config, {});
