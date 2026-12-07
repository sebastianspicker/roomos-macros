//Configuration that is edited on the device
//[Scheduler Configuration Start]************************/
export const config = {
  // The nightly reboot. Off by default. The device restarts once per window, only when the room is idle (see idle below) and
  // the uptime is at least minUptimeHours. A busy room is looked at again every retryMinutes until the window ends.
  // The window may cross midnight ('23:00' to '01:00'); the days are the days the window starts on
  reboot: {
    enabled: false,
    // 'HH:MM' device local time, from and to must differ
    from: '02:00',
    to: '04:00',
    // 'daily', 'weekdays' or a list of day numbers (0 = Sunday ... 6 = Saturday), e.g. [1, 3, 5]
    days: 'daily',
    // 1 to 120
    retryMinutes: 15,
    // 0 to 8760. 0 = no minimum. A device that was restarted more recently is left alone
    minUptimeHours: 20
  },

  // Standby at fixed times, only when the room is idle. A busy room is looked at again every 5 minutes for 60 minutes. Example:
  // standby: [{ at: '19:00', days: 'weekdays' }]
  standby: [],

  // Timed configuration profiles. Every entry: name (text), at ('HH:MM'), days (optional, default 'daily'), set (a non-empty object of
  // 'Configuration path': value), onlyWhenIdle (optional, default true), maxDelayMinutes (optional, default 60, 0 to 1440: how long a
  // busy room is waited for, looked at every 5 minutes). Paths that start with Macros, Network, NetworkServices, Security, Provisioning,
  // HttpClient, SystemUnit, UserManagement or Peripherals Pairing are refused. Example:
  // profiles: [{ name: 'Evening', at: '18:00', days: 'weekdays', set: { 'Audio DefaultVolume': '40' }, onlyWhenIdle: true, maxDelayMinutes: 60 }]
  profiles: [],

  // The room is idle when every condition that is true here holds. The state of USB mode and privacy mode comes from the macros
  // USB_Mode_Version_2 and Soft_Mute (no answer counts as not active)
  idle: {
    noCall: true,
    noPresentation: true,
    noPeople: true,
    noUsbMode: true,
    noPrivacy: true
  }
};
//[Scheduler Configuration End]************************/

//DO NOT EDIT below this LINE. You do so at your own risk :)

//Tree-shaking would inline unchanged values of the object above, so a value edited on the device would have no effect.
//Rollup must see config passed to a call that may change it. The object stays extensible (not sealed), so the macro can add
//a default for a key that an older block lacks
Object.assign(config, {});
