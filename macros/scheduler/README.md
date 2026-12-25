# Scheduler

Timed housekeeping for a Cisco RoomOS device, with three jobs: a **nightly reboot** inside a time window, **standby at fixed times** and **timed configuration profiles**. The macro has no UI. With the default configuration it does nothing at all: it writes one info line and stops.

An original macro (MIT License, Copyright (c) 2026 Sebastian J. Spicker, see the banner). Requires RoomOS 11.28+. Not supported by Cisco TAC.

How Scheduler decides:

- Nothing runs until you configure it. The reboot is off (`reboot.enabled: false`); `standby` and `profiles` are empty.
- Jobs run only in an idle room. A reboot and a standby always need one, a profile unless it says `onlyWhenIdle: false`. See "Idle" below.
- The reboot never happens outside the window. The window is checked again right before the restart, also after a clock change.
- A reboot is written down first. The date goes to `Scheduler_Storage` before the device restarts. If that fails, the device is not restarted.
- The last steps before the Boot are, in this order: the bus message, a second idle check, the window check, `SystemUnit Boot`. A call that starts after the date was written stops the reboot, and the date is taken back. If the take-back cannot be written, there is no reboot in this window. If the device refuses `SystemUnit Boot` (an answer that is not a timeout), the macro logs an error and takes the date back the same way, so a later look in the window tries again. A Boot that only times out keeps the date, because the device may be restarting.
- Everything unsure fails closed. These all mean no reboot: a status that cannot be read, an answer that is not the expected one, a storage that cannot be read or written, a clock outside the window and a reboot window that is not valid.
- A profile never touches the network, the security or the macros (see the denylist).
- A time that passed while the macro was down is not run late. A restart of the macros re-arms everything from the configuration and does not repeat a job.

## Install

1. Build or take `dist/Scheduler.js`.
2. In the Macro Editor of the device, create a macro named `Scheduler` and paste the content of the file.
3. Edit the configuration block at the top, right below the banner. Save and enable the macro.

The macro creates its storage macro `Scheduler_Storage` itself, but only when at least one job is configured. It saves no panel.

## Configuration

The configuration is at the top of the macro. Edited values take effect when you save it. A wrong value falls back to the default, with a warning in the log. An option the macro does not know also gives a warning and is ignored.

All times are `'HH:MM'` in the local time of the device. `days` is `'daily'` (default), `'weekdays'` (Monday to Friday) or a list of day numbers from 0 = Sunday to 6 = Saturday, e.g. `[1, 3, 5]`.

| Option | Default | Meaning |
|---|---|---|
| `reboot.enabled` | `false` | The nightly reboot |
| `reboot.from` | `'02:00'` | Start of the window |
| `reboot.to` | `'04:00'` | End of the window. No restart at or after this time. Must differ from `from`. A window may cross midnight (`'23:00'` to `'01:00'`). With `reboot.enabled: true`, an invalid `from`, `to` or `days` (or `from` equal to `to`) **switches the reboot off with an error**; no default window is used instead |
| `reboot.days` | `'daily'` | The days the window **starts** on. A value that is not valid never counts as all days |
| `reboot.retryMinutes` | `15` | 1 to 120. How often a busy room is looked at again, until the window ends |
| `reboot.minUptimeHours` | `20` | 0 to 8760. No reboot when the device has been up for less (0 = no minimum). **0 also removes the protection against a clock that jumps backwards after the boot.** The device starts, its clock is still wrong, and the storage date looks like another day. Use 0 for tests only |
| `standby` | `[]` | Up to 20 entries `{ at: '19:00', days: 'weekdays' }` (`days` optional). Each time may be used once: a later entry with the same `at` is ignored with a warning (the last run is kept per time) |
| `profiles` | `[]` | Up to 20 entries, see "Profiles" |
| `idle.noCall` | `true` | Idle needs: no call |
| `idle.noPresentation` | `true` | no presentation |
| `idle.noPeople` | `true` | nobody in the room |
| `idle.noUsbMode` | `true` | USB mode not active (bus topic `usb-mode/state`) |
| `idle.noPrivacy` | `true` | privacy mode not active (bus topic `privacy/state`) |

The option `language` of earlier versions is gone (the macro shows no texts). An old block that still has it gets the warning "language is not an option of Scheduler, it is ignored"; delete the line.

## Idle

The room is idle when **every enabled condition** of `idle` holds. Each one is read from the device right before the job acts, not remembered from an event.

| Condition | Idle when |
|---|---|
| `noCall` | `Status SystemUnit State NumberOfActiveCalls` plus `NumberOfInProgressCalls` is 0. If a number cannot be read, the room is not idle. Only a definitive answer "the device has no `NumberOfInProgressCalls`" lets the macro count active calls alone. An unsure probe or a failing read means not idle |
| `noPresentation` | `Status Conference Presentation LocalInstance` is an **empty list**. Anything else counts as a presentation: a filled list, an object, a text, nothing, `null`, an empty text. The one exception is the answer "No match on address expression" (the status does not exist), which counts as no presentation. Any other failure means not idle |
| `noPeople` | `Status RoomAnalytics PeoplePresence` is `No`. `Yes`, `Unknown`, an empty text and anything else count as people. If the device definitively does not have the status (presence detection off), the condition is skipped with one info line. If that cannot be decided, or the read fails, the room is not idle |
| `noUsbMode` / `noPrivacy` | The USB Mode macro / Soft_Mute does not report `{ active: true }` on the bus. At start the macro asks for both states (at most 2 seconds each) and then follows the updates. No answer within 2 seconds counts as "not active": the other macro is not installed or has not started. Both rely on the bus, so a macro that does not publish its state cannot hold a job back. Right before a job the macro asks the owner of the state again |

The bus handling is shared with Room_Reset (`macros/shared/peers.js`). Data from the bus is untrusted: only `{ active: true | false }` counts. The log gives the reason a job did not run, e.g. `no reboot tonight: a call is running`.

## Reboot

Off by default. Inside the window, on a day of `reboot.days`, the device is restarted **once per window** if all of these hold, checked in this order:

1. The storage does not say the device was rebooted in this window (`lastReboot.date` is the local date the window started on).
2. `Status SystemUnit Uptime` is at least `minUptimeHours` hours (skipped with 0). If the uptime cannot be read, nothing is done.
3. The room is idle.

Then, in this order:

1. It writes `lastReboot: { date, at }` to `Scheduler_Storage` and reads it back. **If this fails, the device is not restarted** and an error is logged. The next look tries again.
2. It checks the window again, since the storage and the clock may have changed. Outside the window: no restart.
3. It publishes `scheduler/reboot` with `{ at }` on the bus. Other macros can react; for example, Health_Monitor reads the stored time of this reboot. The message goes out before the last checks, so it can be sent for a reboot that is then stopped.
4. **It checks a second time that the room is idle.** A call, people, USB mode and so on that came up while the date was stored or the message went out stop the reboot. The stored date is **taken back** (written as it was before), so a later look in the same window can try again. **If the take-back cannot be written, there is no reboot in this window.**
5. It checks the window once more, then sends `SystemUnit Boot` with `Action: Restart`.

The date that counts is the date the window started on. For `23:00` to `01:00`, the part after midnight belongs to the day before. After the restart the macros start again, find the date in the storage and do nothing more (the small uptime would stop them as well).

### A busy room

The macro looks every `retryMinutes`, and also at the start and at the end of the window. When the window ends without a restart, it writes one info line, `no reboot tonight: <reason>`, and tries again in the next window. The reason is the last one found: a call, a presentation, people, USB mode, privacy, the uptime or the storage.

### Macro restarts and clock changes

After a macro restart inside the window, Scheduler looks at once. A macro restarted at 02:30 still reboots at 02:30 if the room is idle and the date is not in the storage. A clock change (NTP, manual) never moves the restart outside the window. The window is computed from the clock at the moment of the restart, and `Date` follows the device time zone (see the assumptions).

## Standby

For every entry `{ at, days }`, the macro does this at the given time:

1. If the device is already in standby (`Standby State` is `Standby`), nothing is done.
2. If the room is not idle, the macro checks again every 5 minutes for at most 60 minutes. Then it gives up with an info line `Standby at 19:00 skipped: <reason>`.
3. If the room is idle, it sends `Standby Activate`.

A device in `Halfwake` goes into standby.

## Profiles

A profile is a set of configuration values applied at a time:

```js
profiles: [{ name: 'Evening', at: '18:00', days: 'weekdays', set: { 'Audio DefaultVolume': '40' }, onlyWhenIdle: true, maxDelayMinutes: 60 }]
```

| Key | Meaning |
|---|---|
| `name` | Text, 1 to 60 characters, shown in the log. Each name may be used once: a later profile with the same name is ignored with a warning (the last run is kept per name) |
| `at`, `days` | When (`days` optional, default `'daily'`) |
| `set` | A non-empty object `{ 'Configuration path': value }`. Write the path as in `xConfiguration` (`'Audio DefaultVolume'`, `'Video Output Connector 2 MonitorRole'`). The value is text, a number or true/false. `true` and `false` go to the device as the texts `'True'` and `'False'`, and are checked against the value space as such. Write a literal value the way the device spells it (`'On'`, `'True'`) |
| `onlyWhenIdle` | Default `true`. With `false` the profile is applied even during a call. A profile that changes a setting of USB mode still waits while USB mode is active, whatever `idle.noUsbMode` says. Those settings are `UserInterface Features HideAll`, `Video Monitors`, `Video Output Connector ...`, `Audio Output Line ...` and `Audio Output HDMI ...` |
| `maxDelayMinutes` | Default `60`, 0 to 1440. How long to wait for a busy room, looking every 5 minutes; then the profile is skipped with an info line. 0 = no waiting. When a later profile sets the same path meanwhile, the waiting one leaves that path alone |

### Checks at the start

At the start the macro skips an invalid entry with a warning; the others keep working. An entry is invalid when:

- `name`, `at` or `days` is not valid, `set` is not a non-empty object, or a value is not text, a number or true/false;
- a path does not exist on the device (`xapi.doc` and a read both say so; if the device cannot tell, the entry is kept);
- a value is outside the value space of the device (a list of words, or a whole number range; if the value space is not known, the value is accepted).

### Denylist

A profile is refused as a whole, with an error in the log, if any path **starts with** `Macros`, `Network`, `NetworkServices`, `Security`, `Provisioning`, `HttpClient`, `SystemUnit`, `UserManagement`, `Peripherals Pairing`, `SIP`, `H323`, `Webex` or `Time`. The match is not case sensitive. None of the profile's values is ever written, and the macro checks the path once more right before every write. These settings can lock an administrator out of the device or break the macros themselves.

### At the time

The macro reads the current value of every path and writes only the values that **differ**. The info line gives the profile name and the **number** of values changed (`Profile "Evening" applied: 1 value(s) changed`), never the values. A value the device rejects counts as failed and is logged by its path. The other values are still written.
## Recipes

Complete configurations to copy into the block at the top of the macro. **Every configuration path in them is marked "verify on the device": none was checked on a Room 55.** At the start the macro checks each path and value against the device and skips a profile the device does not accept, with a warning that names the path. A wrong path therefore costs a profile, not a broken room.

Read the current values first (`xConfiguration Audio SoundsAndAlerts RingVolume` and so on), and use your normal values in the "off" profile, not the ones below. A profile does not undo itself. The room only goes back to normal because a second profile writes the normal values.

A time that passed while the macro was down is not run late. If the macros restart at 10:00 during the exam window, the exam values are not applied until the next day. The tests of these recipes run the configurations below from this file through the validator and a mock device.

### Exam mode (weekdays 08:00 to 12:00)

A quiet room while an exam is written. The ring volume goes to 0, the key tones go off, and incoming calls are not answered automatically. At 12:00 the normal values come back. Both profiles have `onlyWhenIdle: false`, so the room is quiet at 08:00 and back to normal at 12:00 even if somebody is in a call.

```js
export const config = {
  reboot: { enabled: false, from: '02:00', to: '04:00', days: 'daily', retryMinutes: 15, minUptimeHours: 20 },
  standby: [],
  profiles: [
    {
      name: 'Exam mode on', at: '08:00', days: 'weekdays', onlyWhenIdle: false,
      set: {
        'Audio SoundsAndAlerts RingVolume': '0',     // verify on the device: 0 to 100
        'Audio KeyTones Mode': 'Off',                // verify on the device: 'On' or 'Off'
        'Conference AutoAnswer Mode': 'Off'          // verify on the device: 'On' or 'Off'
      }
    },
    {
      name: 'Exam mode off', at: '12:00', days: 'weekdays', onlyWhenIdle: false,
      set: {
        'Audio SoundsAndAlerts RingVolume': '50',    // your normal ring volume
        'Audio KeyTones Mode': 'On',                 // your normal value
        'Conference AutoAnswer Mode': 'On'           // your normal value
      }
    }
  ],
  idle: { noCall: true, noPresentation: true, noPeople: true, noUsbMode: true, noPrivacy: true }
};
```

Keep your own `reboot` and `idle` blocks; they are shown with their defaults only to make the example complete.

What this recipe does **not** do:

- **It does not block incoming calls.** `Conference AutoAnswer Mode: Off` only stops a call from being answered automatically. With the ring volume at 0, an incoming call still shows on the touch panel, silently. A profile writes configuration values only and cannot switch on Do Not Disturb. `Conference DoNotDisturb` is a status with its own command. The only related configuration path is `Conference DoNotDisturb DefaultTimeout`: how long it lasts once switched on.

  Call_Guard can reject incoming calls with `blockIncoming: true`, within these limits. It **acts only with a non-empty `allow` list**; with an empty one it does nothing, whatever `blockIncoming` says. `blockIncoming` rejects callers that are **not on that list**, so the list decides who may still ring. The caller ID can be spoofed, so this is no protection against a caller who chooses the number he shows. And the command that rejects a ringing call (`Call Reject`) is an assumption of Call_Guard that is still to be verified on a device.
- **It does not block outgoing calls.** Call_Guard hangs up every outgoing call to a destination that is not on its `allow` list, again only with a non-empty list. Call_Guard has no schedule of its own, and Scheduler cannot switch it on. Both states are a change of its configuration block, made with the deploy script like the switch of the lecture-free time below. For example `deploy-rooms/exam-guard.json`:

```json
{
  "Call_Guard": { "allow": ["conf.dfn.de", "zoomcrc.com"], "blockIncoming": true }
}
```

`npm run deploy -- --host room55.example.com --only Call_Guard --room-config deploy-rooms/exam-guard.json --apply` switches it on for the exam period. A second file with the allow list of normal operation (and `"blockIncoming": false`) switches it back. Call_Guard must already be installed in the room. Emergency numbers stay allowed (`alwaysAllow`).

### Lecture-free time (earlier standby, lower volume)

For the weeks without lectures: the room goes to standby at 17:00 instead of the usual 19:00, and the default volume is lowered every weekday morning. The recipe does not change the nightly reboot, so keep your own `reboot` block as it is.

```js
export const config = {
  reboot: { enabled: false, from: '02:00', to: '04:00', days: 'daily', retryMinutes: 15, minUptimeHours: 20 },
  standby: [{ at: '17:00', days: 'weekdays' }],
  profiles: [
    {
      name: 'Quiet volume', at: '07:00', days: 'weekdays',
      set: { 'Audio DefaultVolume': '30' }           // verify on the device: 0 to 100
    }
  ],
  idle: { noCall: true, noPresentation: true, noPeople: true, noUsbMode: true, noPrivacy: true }
};
```

`Audio DefaultVolume` is the volume the device returns to when a call ends or the device wakes up. Verify on the device that it is the one you want. The standby time needs no configuration path: it is the `standby` list of the macro (`Standby Activate`, only when the room is idle).

### Switching the lecture-free time on and off for the semester

Don't edit the macro by hand in every room. Put the two states in two room files and deploy them with the deploy script (`--room-config`, see [docs/deploy.md](../../docs/deploy.md), "Room settings"). A room file sets values of the configuration block by key. `standby` and `profiles` are lists, so they are replaced as a whole.

`deploy-rooms/lecture-free.json` switches it on:

```json
{
  "Scheduler": {
    "standby": [{ "at": "17:00", "days": "weekdays" }],
    "profiles": [{ "name": "Quiet volume", "at": "07:00", "days": "weekdays", "set": { "Audio DefaultVolume": "30" } }]
  }
}
```

`deploy-rooms/lecture-time.json` switches it off with the normal standby time and the normal volume, which its profile writes back:

```json
{
  "Scheduler": {
    "standby": [{ "at": "19:00", "days": "weekdays" }],
    "profiles": [{ "name": "Normal volume", "at": "07:00", "days": "weekdays", "set": { "Audio DefaultVolume": "50" } }]
  }
}
```

```
npm run deploy -- --host room55.example.com --only Scheduler --room-config deploy-rooms/lecture-free.json
npm run deploy -- --host room55.example.com --only Scheduler --room-config deploy-rooms/lecture-free.json --apply
```

The first command is a dry run and shows the plan (`room settings: standby, profiles`, key names only). `--apply` writes it and restarts the macro runtime once. At the end of the semester, run the same with `lecture-time.json`. Notes:

- Deploy keeps the configuration block on the device and replaces only the keys of the room file. Without `--room-config` a deploy changes nothing in the block. The file for "off" must therefore hold the normal values; it cannot be "no file".
- For several rooms, use `--hosts FILE` with a `roomConfig` for each room, or `--room-config` as the default for all of them.
- Keep the files out of git (`deploy-rooms/` is in `.gitignore`). They hold no secrets here, but they are per-room settings.
- The new volume is written at the next 07:00, because a time that passed is not run late. For a change today, put an `at` a few minutes ahead in the room file for that deploy.

## Storage

`Scheduler_Storage` (entry `Scheduler`) holds, for diagnostics and for the reboot guard:

- `lastReboot: { date: 'YYYY-MM-DD', at }`: the window in which the reboot was started, as the local date it started on. This one is read back.
- `lastRun`: for each job (`reboot`, `standby 19:00`, `profile Evening`) the time and a short result (`standby`, `already in standby`, `2 changed`, `skipped: a call is running`, `no reboot: ...`). A reboot that was started is recorded in `lastReboot`, not in `lastRun`.

## Time zone

All times are the local time of the JavaScript `Date` of the macro runtime. ASSUMPTION, to verify on a device: `Date` follows the device setting `Time Zone`, with daylight saving time. Collection_Probe answers this in section Time (Q55 to Q60: `Config Time Zone`, the JavaScript clock, `getTimezoneOffset`, DST data). If the runtime clock is UTC, the window and the times are UTC and you must enter them as such.

A time that does not exist (the hour skipped when the clocks go forward) or exists twice (when they go back) runs at the first matching moment. A job runs once per day.

## ASSUMPTIONS, to verify on a device

Everything below is a guess from documentation, not seen on a Room 55. The tests use the mock.

- `SystemUnit Boot` takes `Action: Restart` and restarts the device.
- `Standby Activate` takes no arguments. `Status Standby State` is `Standby` while the device is in standby.
- `Status SystemUnit Uptime` is the number of **seconds** since the device started. Health_Monitor makes the same assumption.
- `Status Conference Presentation LocalInstance` is an empty list when nothing is shared.
- `Status RoomAnalytics PeoplePresence` is `Yes` when somebody is in the room, and exists only with presence detection on.
- `Status SystemUnit State NumberOfInProgressCalls` exists and counts calls that are dialling or ringing. Without it, only active calls count.
- `xapi.doc('Configuration <path>')` answers the value space as in the shared capabilities module (`Literal` or `Integer`), and rejects a path that does not exist.
- `Configuration` values are read as text. A number in a profile is compared as text with the value of the device.
- The JavaScript `Date` follows the device time zone (see above).
- Recipes: `Audio SoundsAndAlerts RingVolume` (0 to 100), `Audio KeyTones Mode` (`On` / `Off`), `Conference AutoAnswer Mode` (`On` / `Off`) and `Audio DefaultVolume` (0 to 100) exist on the Room 55 with these values, and a ring volume of 0 is allowed. The tests add these paths to the mock themselves.
- The real size limit of `Message Send` is unverified. The bus message of the reboot is far below 255 characters.

## Device test (Room 55)

Test the reboot with a window a few minutes ahead, not with the night window.

| # | Check | Expected | Result |
|---|---|---|---|
| 1 | Install and enable the macro with the default configuration | One info line "Nothing is scheduled"; no warning, no command; `Scheduler_Storage` not created | |
| 2 | Enter invalid values (`reboot.retryMinutes: 0`, `idle.noCall: 'x'`, `standby: [{ at: '7pm' }]`) | One warning each; defaults used | |
| 3 | `reboot: { enabled: true, from: <in 3 minutes>, to: <in 20 minutes>, minUptimeHours: 0 }`, room idle | At `from` the log says "Rebooting the device"; `Scheduler_Storage` holds `lastReboot` with today's date; the device restarts. Check that `SystemUnit Boot` with `Action: Restart` works | |
| 4 | After the restart, inside the window | No second restart; the macro log has no "Rebooting" | |
| 5 | Same window, but start a call before `from` and stay in it | No restart; at `to` the info line "no reboot tonight: a call is running" | |
| 6 | Same, but end the call during the window | Restart at the next look (at most `retryMinutes` later) | |
| 7 | Same, with a presentation, with `PeoplePresence` `Yes` (walk in front of the device), with USB mode on, with privacy on | Each one blocks the restart; the reason is in the log | |
| 8 | `minUptimeHours: 1000` | No restart; "no reboot tonight: the uptime is below 1000 h". Check the unit of `Status SystemUnit Uptime` | |
| 9 | Remove the storage macro rights or make it unreadable (rename `Scheduler_Storage` while the window is open) | Error "the device is not rebooted"; no restart | |
| 10 | Window across midnight (`from` before midnight, `to` after) | One restart; `lastReboot.date` is the day the window started on | |
| 11 | During the window, change the time zone or the clock to a time outside it | No restart | |
| 12 | Watch the bus (`Message Send` events) before the restart | `scheduler/reboot` with `{ at }` | |
| 13 | With Health_Monitor installed and `reboot.quietWindow` set to the same window | The restart is not alerted; the log says "inside reboot.quietWindow" | |
| 13a | Same, but disable the Scheduler macro and reboot the device by hand inside the window | Health_Monitor alerts "Device restarted" (no `lastReboot` within 60 minutes) | |
| 13b | Start a call at the moment the reboot is prepared (hard to do by hand; optional: a call within a second of the window start) | No restart; the date in `Scheduler_Storage` is taken back; the info line says what blocked it | |
| 14 | `standby: [{ at: <in 3 minutes> }]`, room idle | `Standby Activate` at that time; the device goes to standby; `lastRun` has `standby <time>` | |
| 15 | Same, in a call | Retried every 5 minutes; after 60 minutes the info line "skipped"; the call ending later does not trigger it | |
| 16 | Same, device already in standby | No command; info line "in standby already" | |
| 17 | `profiles: [{ name: 'Test', at: <in 3 minutes>, set: { 'Audio DefaultVolume': '30' } }]` | At that time the volume setting changes; the info line shows the name and "1 value(s) changed", not the value | |
| 18 | The same profile again the next minute (change `at`) | "0 value(s) changed"; no write | |
| 19 | `onlyWhenIdle: true` in a call, `maxDelayMinutes: 10` | Retried every 5 minutes, then skipped with an info line | |
| 20 | A profile with `'Macros Mode'`, `'SystemUnit Name'`, `'Network 1 ...'`, `'HttpClient Mode'` | An error in the log for each; nothing written | |
| 21 | A profile with a path that does not exist, and one with a value out of range (`'Audio DefaultVolume': '150'`) | A warning each at the start; the profile is skipped | |
| 22 | Check that `xapi.doc('Configuration Audio DefaultVolume')` gives the value space (a value outside it is skipped at the start) | See the ASSUMPTION. If not, the value is written and the device answers with an error | |
| 23 | Restart the macros after the time of a profile or a standby entry has passed | Nothing runs late and nothing runs twice | |
| 24 | Set the clock forward past a job's time while the macro runs | Nothing runs more than once per day | |
| 25 | Check the time zone with Collection_Probe (section Time) | `Date` shows the local time of the device | |
| 26 | Recipe "Exam mode": read the four paths with `xConfiguration`, then paste the recipe with times a few minutes ahead | No warning "does not exist" or "outside the values". At the first time the ring volume is 0 and key tones and auto-answer are off; at the second time the normal values are back | |
| 27 | Exam mode on: call the room from another device | It rings silently (volume 0) and is not answered automatically | |
| 28 | Recipe "Lecture-free time": standby entry a few minutes ahead, room idle | The device goes to standby; `Audio DefaultVolume` is 30 after the profile time | |
| 29 | Deploy `lecture-free.json`, then `lecture-time.json`, with the deploy script | The plan shows `room settings: standby, profiles`. After `--apply` the macro log shows the new times. The second file puts the 19:00 standby and the volume back | |
| 30 | A profile with `onlyWhenIdle: false` that sets `Video Monitors`, with USB mode on at its time | The profile waits and is applied once USB mode is off. If USB mode stays on past `maxDelayMinutes`, it is skipped with the reason "USB mode is active and the profile changes a setting of USB mode" | |
