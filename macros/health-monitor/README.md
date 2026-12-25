# Health_Monitor

Health_Monitor watches a Cisco RoomOS device without a screen of its own. When something is wrong, it sends a JSON alert to a webhook, Webex or Microsoft Teams: a new diagnostics warning or error, a touch panel or Navigator that disconnects, a video input that is not as expected (for example an HDMI to USB bridge), a lost SIP or Webex registration, and a restart of the device.

A problem is sent once, after a grace time, and again as "resolved" when it is over. Optionally it sends a short daily summary with the versions of the macros, the macro storage use and, when the device has the sensors, temperature, humidity and air quality. It can also alert when the macros use too much macro storage. An alert that cannot be delivered is kept and sent again later. English and German texts.

An original macro (MIT License, Copyright (c) 2026 Sebastian J. Spicker, see the banner). Requires RoomOS 11.28+. Not supported by Cisco TAC.

The basics:

- Each problem gives one alert. A problem is an *issue* with a key, for example `diagnostics:<type>|<level>|<description>` or `peripheral:<id>`. It is alerted once, when it has been open for the grace time of its check. The same key is not alerted again within `cooldownMinutes` (60).
- The start is quiet. For `startupGraceSeconds` (180) after the macro starts, nothing is alerted. What is found then becomes the baseline. Whatever is still open when the grace ends is alerted once.
- Open issues survive a restart. They are kept in `Health_Monitor_Storage`, so a restart of the macro neither alerts them again nor forgets them. Alerts held back by the startup grace (a restart of the device, the end of an issue) are kept as well and sent once after the grace (at most 20; the macro warns once when more are dropped). An alert is marked as sent only once it is queued, so a restart while alerts wait for a slow endpoint repeats one, never loses one. When the stored issues cannot be read at the start, they are read again before the first write and merged, so the write does not replace them. At most 50 issues are open at a time; a more severe one (Critical > Error > Warning) takes the place of the oldest less severe one, and the macro warns once about the limit.
- A check whose status does not exist is off, with one info line in the log. The other checks keep working.
- The macro also runs without a target. Every alert goes to the log: a warning for a problem, info for its end. The log says once `No notification target is configured, alerts are only written to the log`.
- The log never shows a header. Of a URL it shows only the scheme and the host (`https://example.com/…`).
- The macro does not change any device setting. An admin has to set up `HttpClient` (see below).

## Install

1. Build or take `dist/Health_Monitor.js`.
2. In the Macro Editor of the device, create a macro named `Health_Monitor` and paste the content of the file.
3. Edit the configuration block at the top, right below the banner. Put your webhook into `targets` (see below), save, and enable the macro.
4. Set up the HttpClient (see "HttpClient setup").

The macro creates its storage macro `Health_Monitor_Storage` itself. It has no panel and no widget.

## The checks

| Check | Watches | Problem | Grace | End |
|---|---|---|---|---|
| `diagnostics` | `Status Diagnostics Message` | A message of the level `minLevel` or above (default Warning, Error, Critical). The key is type + level + description; a long key is cut and ends with a hash. At most 20 messages are tracked, the most severe first | none | The message is gone: "resolved" if `notifyResolved` |
| `peripherals` | `Status Peripherals ConnectedDevice` | A device of a type in `types` (default `TouchPanel`, `Navigator`) that was `Connected` and now has another status, or is no longer listed | `peripherals.graceSeconds` (60) | "connected again" |
| `inputs` | `Status Video Input Connector <n> Connected` for each entry of `inputs.list` | The input differs from `expect` | `graceSeconds` of the entry, else `inputs.graceSeconds` (120) | "as expected again" |
| `registration` | `Status SIP Registration 1 Status` (or `SIP Registration Status`) and `Status Webex Status` | The status is not `Registered` although it was before. A registration that was never `Registered` (SIP or Webex not in use) is not alerted | `registration.graceSeconds` (300) | "registered again" |
| `reboot` | `Status SystemUnit Uptime` | See below | none | an event, no end |
| `storage` | `Macros Macro Get` (the sizes of all macros) | The macros use `storage.warnPercent` (80) percent of `storage.limitKb` (2048) or more. One issue with the key `storage` | none | "back to normal" when the use is lower again |
| `heartbeat` | the open issues, uptime, software | A summary every day at `heartbeat.at` | | |

### Peripherals

The storage remembers the devices that were connected. So the macro notices a device that disappears from the list (or the whole list), also after a restart. A device that was never connected is not alerted. `peripherals.ignoreIds` lists the IDs of devices that were removed on purpose.

### Inputs

Example: `[{ connector: 3, name: 'Document camera', expect: 'Connected', graceSeconds: 120 }]`. `name`, `expect` (`'Connected'` or `'Disconnected'`) and `graceSeconds` are optional. The list is empty by default, so nothing is watched until you add an input. At most 8 entries. The INOGENI of USB Mode cannot be watched here: it is connected to a video output.

### Reboot

The macro stores the last seen uptime at the start and every hour, together with a boot counter. The first start only stores the uptime. At later starts it compares:

- A smaller uptime than the stored one means **the device restarted**.
- After an uptime of at most 10 minutes was stored, an uptime between 2 and 10 minutes below what the clock predicts also means a device restart. That is a restart shortly after the last store.
- A larger uptime means only the **macros** restarted. The log says so; an alert "Macros restarted" is sent only with `reboot.notifyMacroRestart: true`.

If the clock and the uptime differ by more than 10 minutes, or the clock went back, the clock was changed (NTP). Then, and after a longer uptime was stored, only the comparison of the uptimes counts, and a device restart is noticed only when the uptime is smaller than the stored one. This is the weak spot of the check.

After a device restart the counter grows and the alert "Device restarted" (with the uptime) is sent. It has the key `reboot` and goes through the cooldown, so a reboot loop gives one alert per hour while the counter keeps counting.

**Quiet window.** With `reboot.quietWindow` set, a device restart only goes to the log (`The restart is inside reboot.quietWindow ...`) and is not alerted. Only when **both** of these hold:

- The restart is noticed at a macro start whose local time is inside the window, or within 30 minutes after its end.
- `Scheduler_Storage` holds `lastReboot.at` (the time the Scheduler macro started its reboot) at most 60 minutes before the detection.

Health_Monitor only reads `Scheduler_Storage`, never writes it. It reads the entry `Scheduler`, so the Scheduler macro must keep its name. The restart alerts as usual without the Scheduler macro, without its storage, with a storage that cannot be read, or with an older record. A crash or a power loss in the night is not hidden. The counter still counts a quiet restart.

Set `reboot.quietWindow` to the reboot window of the Scheduler macro. A window may cross midnight (`from: '23:00', to: '01:00'`). `from` and `to` must both be set and must differ. The window has no effect on the alert "Macros restarted".

### Storage

The macro reads the size of every macro with `Macros Macro Get { Name, Content: 'True' }`, one after the other, in at most 60 s in total. It adds them up, storage macros included.

It checks once after `startupGraceSeconds`, then once a day. With `heartbeat.at` set it runs then: the summary reads the macros once and does the check before it counts the open issues, so the count includes a storage issue that this reading opened or ended. Without `heartbeat.at` it runs every 24 hours.

At `warnPercent` or more it raises an issue with the key `storage`, alerted through the usual cooldown. The alert names the percentage and the total in KB ("Macro storage use is high: 85 %", "The macros use 1740.0 KB of 2048 KB (85 %)"). It says "at least" when the size of some macros could not be read. The issue is resolved when the use is lower again. With unknown sizes and a percentage below the limit, an open issue stays open: the use may be higher. When the macros cannot be read at all, nothing changes and the log says so.

**The macro measures the content of a macro and drops it: it never logs, stores or sends it.** The limit is an ASSUMPTION: about 2 MB for all macros together. Nothing is enforced.

### Heartbeat

With `heartbeat.at: '08:30'` (device local time) the macro sends a "Health summary" every day at that time. It holds the number and titles of the open issues, the uptime and the software version. The startup grace does not apply. Its `fields` (see the payload) also hold:

- `Versions`, with `heartbeat.versions: true`. The macros that have a version, sorted by name, for example `Call_Guard 1-0-0, Health_Monitor 1-1-0, Room_Usage 1-0-0`. The version comes from the banner of each macro: line 2 of a bundle of this collection (`<Name> <a-b-c>`), or the `Version:` line of the header of USB_Mode_Version_2. Macros without a banner of that form (storage macros, macros of others) are left out. When some macros could not be read, `Versions note` says `incomplete: n macro(s) could not be read`. The list is cut at 1000 characters and ends with `, …`. The notifier shortens a field to 300 characters, so a longer list is split into `Versions`, `Versions 2`, `Versions 3` and `Versions 4`.
- `Storage`, with `storage.enabled`. For example `85 % (1740.0 KB of 2048 KB)`, or `at least 85 % (...)` when sizes are unknown.
- `Temperature` (`22.5 °C`), `Humidity` (`45 %`) and `Air quality` (the index), with `roomFigures.enabled: true`. Only the figures that the device or a connected Room Navigator reports appear. A device without these sensors shows none and logs nothing above debug level. They are in the summary only, never in an alert. The paths are ASSUMPTIONS (below).

### Grace, cooldown and the startup grace

An issue is due at the **latest** of three times: its start plus the grace of its check, the end of the startup grace, and the last alert of the same key plus `cooldownMinutes`.

Examples with the defaults: a touch panel that disconnects 10 s after the macro started is alerted at 180 s, because the startup grace decides. One that disconnects at 170 s is alerted at 230 s, after its own grace. A diagnostics message that flaps (gone and back within an hour) is alerted once, and again after the hour if it is still there.

The "resolved" message is only sent for an issue that was alerted. An issue that ended before its grace gives nothing. A "resolved" message during the startup grace waits until the grace ends.

## Configuration

The configuration is at the top of the macro. Edited values take effect when you save the macro. A wrong value falls back to the default, with a warning in the log. An option the macro does not know also gives a warning and is ignored.

| Option | Default | Meaning |
|---|---|---|
| `targets` | one webhook with an empty `url` | The list of targets (see below). An empty `url` or `token` is the placeholder and is not a target |
| `allowHttp` | `false` | `true` also allows `http://` URLs (unencrypted; trusted networks only) |
| `diagnostics.enabled` | `true` | Watch `Status Diagnostics Message` |
| `diagnostics.minLevel` | `'Warning'` | `'Info'`, `'Warning'`, `'Error'` or `'Critical'` |
| `diagnostics.notifyResolved` | `true` | Also alert when the message is gone |
| `peripherals.enabled` | `true` | Watch `Status Peripherals ConnectedDevice` |
| `peripherals.types` | `['TouchPanel', 'Navigator']` | The types to watch (up to 10) |
| `peripherals.graceSeconds` | `60` | 0 to 86400 |
| `peripherals.ignoreIds` | `[]` | IDs of devices that must not be watched (up to 50) |
| `inputs.enabled` | `true` | Watch the inputs of the list |
| `inputs.graceSeconds` | `120` | 0 to 86400, for entries without their own |
| `inputs.list` | `[]` | `[{ connector, name, expect, graceSeconds }]`, see above |
| `registration.enabled` | `true` | Watch the registrations |
| `registration.sip` / `registration.webex` | `true` | Watch SIP / Webex |
| `registration.graceSeconds` | `300` | 0 to 86400 |
| `reboot.enabled` | `true` | Tell a restart of the device from a restart of the macros |
| `reboot.notifyMacroRestart` | `false` | Also alert when only the macros restarted |
| `reboot.quietWindow` | `{ from: '', to: '' }` | A restart that the Scheduler macro started gives no alert. Example: `{ from: '02:00', to: '04:00' }` (local time, `'HH:MM'`). Both `''` means off. Set it to the reboot window of the Scheduler macro. See "Reboot" above |
| `storage.enabled` | `true` | Check the storage the macros use |
| `storage.limitKb` | `2048` | **ASSUMPTION:** about 2 MB for all macros together. It only decides the percentage and the alert; nothing is enforced. Whole number 1 to 1048576 |
| `storage.warnPercent` | `80` | The alert starts at this percentage, 1 to 100 |
| `heartbeat.at` | `''` | `'HH:MM'` local time for the daily summary, `''` means off |
| `heartbeat.versions` | `true` | The summary lists the versions of the macros |
| `roomFigures.enabled` | `true` | The summary shows temperature, humidity and air quality when the device reports them |
| `cooldownMinutes` | `60` | 0 to 10080. The same key is not alerted again within this time |
| `startupGraceSeconds` | `180` | 0 to 3600. No alert in this time after the start |
| `language` | `'auto'` | `'auto'` follows the device language (German gives German, anything else English). `'en'` or `'de'` forces one |
| `texts` | `{ en: {}, de: {} }` | Overrides of single texts. For each check `<code>Title`, `<code>Text`, `<code>ResolvedTitle`, `<code>ResolvedText` with the codes `diag` (`{level}`, `{type}`, `{description}`), `peripheral` (`{type}`, `{name}`, `{status}`), `input` (`{connector}`, `{name}`, `{actual}`, `{expect}`), `sip` and `webex` (`{status}`), `storage` (`{atLeast}`, `{total}`, `{limit}`, `{percent}`, `{warn}`; the resolved texts have `{warn}` only; `storageAtLeast` is the text of `{atLeast}`). Also `rebootTitle`, `rebootText` (`{uptime}`, `{boots}`), `macroTitle`, `macroText` (`{uptime}`), `heartbeatTitle`, `heartbeatText` (`{count}`, `{issues}`, `{uptime}`, `{software}`) and `heartbeatTextOk` (`{uptime}`, `{software}`) |

### Targets

`targets` is a list. Every alert goes to every usable target.

```js
targets: [
  // A generic JSON webhook (documented first, see the payload below)
  { type: 'webhook', url: 'https://example.com/hooks/health', headers: { 'Authorization': 'Bearer <token>' } },
  // Webex: a bot token and a room (or a person)
  { type: 'webex', token: '<bot token>', roomId: '<room id>' },          // or toPersonEmail: 'name@example.com'
  // Microsoft Teams: the URL of a Workflows (Power Automate) webhook
  { type: 'teams', url: 'https://...' }
]
```

A target may have an `id` (text or number). Waiting alerts refer to a target by its place in the list, or by its `id`. With an `id` you can move a target without losing its waiting alerts.

An unusable target is left out with a warning: an unknown type, `http://` without `allowHttp`, a missing token and headers that are not text. The warning names it by its place (`targets[1]`) and never shows its values.

### The webhook payload

The webhook gets a `POST` with `Content-Type: application/json`, plus the `headers` of the target. If the target has its own `Content-Type` header, in upper or lower case, the macro drops it with one warning. An alert looks like this:

```json
{
  "title": "Diagnostics Warning: The camera is not connected",
  "text": "The camera is not connected (type: CameraStatus)",
  "severity": "warning",
  "fields": {
    "Check": "diagnostics",
    "Open issues": 1,
    "Since": "2026-10-21T06:00:01.500Z"
  },
  "device": {
    "name": "Room 55",
    "productId": "Cisco Webex Room 55",
    "softwareVersion": "11.28.1.2 d1f9a4c7a1e",
    "uptime": "4000"
  }
}
```

- `severity` is `warning` for a problem, `error` for registration and diagnostics errors, and `info` for "resolved", the summary and "Macros restarted".
- `fields.Check` is `diagnostics`, `peripherals`, `input`, `sip`, `webex`, `storage`, `reboot` or `heartbeat`.
- `Since` (UTC) is when the problem began; events and the summary have none. `Open issues` counts the open issues after this message.
- `title` and `text` follow the language of the device; the field names do not.
- `device` comes from the shared notifier. It holds what can be read of name, product, software version, IP address and uptime.
- The shared notifier shortens long texts: the title to 200 characters, the text to 2000, each field to 300 and the whole body to 8000. Webex and Teams get their own body (markdown, adaptive card) with the same content.

## HttpClient setup

The macro sends with `xapi.Command.HttpClient`. **The macro does not change these settings itself.** An admin sets them:

- `xConfiguration HttpClient Mode: On`
- `xConfiguration HttpClient AllowHTTP: True` **only** if a target uses `http://` and `allowHttp: true` is set. Prefer `https://`.
- `xConfiguration HttpClient AllowInsecureHTTPS: Off`. The macro never asks for untrusted certificates, so the endpoint needs a certificate the device trusts.

Switching `HttpClient Mode` to On sends the waiting alerts at once.

Whether the device may reach the endpoint at all (firewall, proxy, DNS) is not known beforehand, so the macro copes without it:

- At the start the log says once what is wrong with the setup, for example `HttpClient Mode is "Off", so no HTTP request is sent. Fix: xConfiguration HttpClient Mode: On`.
- An alert that fails (no connection, timeout, HTTP 429 or 5xx) goes into the outbox in `Health_Monitor_Storage`. The macro tries again after 5 minutes, then after 15, then every 60 minutes, also after a restart of the macro. A retry in the background is a single attempt. The log says `... is queued, it is sent when the connection works`. While the endpoint is known to be down, a new alert is queued without another try, so a down endpoint does not keep the macro busy.
- **Queued data is kept until it is delivered or until it expires after 24 hours.** An expired alert is dropped with one warning in the log (only the count).
- An alert that the server refuses for good (any other 4xx, for example 404 or 401) is dropped. The outbox logs this as an **error**, and the macro adds a warning that the alert could not be delivered.
- Each target has its own queue and its own pauses, so one that is down does not hold up the others.
- The outbox keeps at most 20 alerts; when it is full, the oldest are dropped.
- The log stays quiet during an outage. The first failure gives one warning (host, reason, number waiting, next retry), then one warning per hour ("N message(s) waiting since HH:MM"). When delivery works again, one info line says "delivered N after X min". The lines of the single tries are debug lines.

## Security and privacy

- **The URL and the token are in the macro.** Anyone who can open the macro in the Macro Editor can read them. Use a webhook with a token that can do nothing but receive these alerts. Rotate it if the macro was shared.
- The alerts contain device data: the room name, IP address, software, the texts of diagnostics messages and the names of connected devices. The webhook should be under the control of your organisation.
- **An alert that waits for delivery is stored in `Health_Monitor_Storage`** until it is delivered or until it expires after 24 hours. The URL and the credentials are not stored. A stored alert refers to the target in the configuration by its place in the list (or `id`) and the host. If you change only the path or the token of a target on the same host, a stored alert goes to the changed URL or token. If the host, the type or the place changed, it is dropped. Anyone with macro access can read the storage macro.
- **The receiver must treat `title`, `text` and `fields` as untrusted text.** Escape it before you render it in HTML, markdown or a chat. These fields contain texts that the device and its peripherals report, such as diagnostics descriptions and device names.
- The log never shows a path of the URL or a header value. The shared HTTP module shortens URLs to scheme and host (`https://host/…`) and hides header values. The storage writes only the length of what it stores.
- A `http://` target sends everything unencrypted.

## ASSUMPTIONS, to verify on a device

Everything below is a guess from documentation, not seen on a Room 55. The tests use the mock.

- `Status Diagnostics Message` is a list of `{ Type, Level, Description }` with the levels `Info`, `Warning`, `Error`, `Critical`. A removed entry can appear as `{ ghost: true }`. A change of the status is announced on the path, and the macro then reads the whole list again.
- A status list without entries (`Diagnostics Message`, `Peripherals ConnectedDevice`) may answer "No match on address expression" instead of an empty list. The macro reads that answer as an empty list, so the open issues of the list are closed.
- `Status Peripherals ConnectedDevice` is a list of `{ ID, Type, Name, Status }`. The types are `TouchPanel` and `Navigator`; a working device has the status `Connected`. An unplugged device may keep its entry with another status, or disappear.
- `Status Video Input Connector <n> Connected` is `True` or `False`. Some software versions may say `Connected` / `Disconnected`; the macro understands both.
- `Status SIP Registration 1 Status` (or `SIP Registration Status`) is `Registered` while the registration works. The macro uses the first path that exists.
- `Status Webex Status` exists and is `Registered` while the device is registered to Webex. This path is a pure guess. If it does not exist, the Webex check is off with one info line.
- `Status SystemUnit Uptime` is the number of seconds since the device started. If the unit is different, the restart check is wrong: a larger unit looks like "no restart".
- `xapi.status.get(path)` and `xapi.status.on(path, handler)` work with a path as text, as the shared capability probes already assume.
- `Macros Macro Get` without arguments lists the macros. With `{ Name, Content: 'True' }` it returns the content as it was saved, so the banner of a macro is still on line 2. The version is read from there; if a device changes the content, the version is simply missing. All macros together may use about 2 MB (`storage.limitKb`).
- `Status RoomAnalytics AmbientTemperature` is the temperature in degrees Celsius. `Status RoomAnalytics RelativeHumidity` is the relative humidity in percent and `Status RoomAnalytics AirQuality Index` the air quality index. Each is a number or a number as text.
- A Room Navigator reports the same values under `Status Peripherals ConnectedDevice[n] RoomAnalytics ...`, where n is the `ID` of its entry in `Status Peripherals ConnectedDevice`. The macro only asks entries of the type `Navigator` with the status `Connected` and a whole-number ID. It asks for a missing path again at the next summary.
- The shared capability probe first checks that each path exists, so a device without the sensors shows nothing and logs nothing above debug. All the probing of one summary is cut off after 20 seconds. Only a number or a decimal text (`22.5`, `-3.5`) counts as a figure. Figures outside a plausible range (temperature -50 to 100, humidity 0 to 100) are left out.
- `HttpClient Post` takes `Url`, `Header`, `AllowInsecureHTTPS`, `Timeout` and `ResultBody` (see the shared HTTP module).

## Device test (Room 55)

| # | Check | Expected | Result |
|---|---|---|---|
| 1 | Install and enable the macro without a target | One warning "No notification target is configured, alerts are only written to the log"; the log says which checks are watched; no panel | |
| 2 | Put the webhook into `targets`, save the macro | No warning; nothing is sent while the room is fine (the startup grace is 3 minutes) | |
| 3 | `HttpClient Mode` is Off, restart the macro | One log line with the fix `xConfiguration HttpClient Mode: On` | |
| 4 | Cause a diagnostics message (unplug the camera or the microphone) | After the startup grace an alert "Diagnostics Warning: ..." arrives once | |
| 5 | Plug it in again | An alert "Diagnostics resolved: ..." | |
| 6 | `notifyResolved: false`, repeat 4 and 5 | The alert arrives, no "resolved" | |
| 7 | Unplug the touch panel or Navigator for 2 minutes | After 60 seconds an alert "TouchPanel not connected"; after plugging it in, "connected again" | |
| 8 | Unplug it for 20 seconds only | No alert | |
| 9 | `inputs.list: [{ connector: 3, name: 'Document camera' }]`, unplug it for 3 minutes | After 120 seconds an alert; after plugging it in, "as expected again". Check that the status says `True` / `False` | |
| 10 | An input in the list that the device does not have | One info line; the others keep working | |
| 11 | With SIP registered, block the SIP server for 6 minutes | After 300 seconds an alert "SIP registration lost", then "registered again" | |
| 12 | Device without SIP or Webex | One info line each, no alert | |
| 13 | Check `Status Webex Status` on a registered device | The path exists and says `Registered`; if not, correct the ASSUMPTION | |
| 14 | Restart only the macros (disable/enable) | Log "The macros were restarted, the device was not"; no alert | |
| 15 | `notifyMacroRestart: true`, restart the macros | One alert "Macros restarted" | |
| 16 | Reboot the device | After the start an alert "Device restarted (uptime ...)"; the counter is 1 | |
| 17 | Reboot again within an hour | No second alert (cooldown); the counter is 2 (`Health_Monitor_Storage`, key `reboot`) | |
| 18 | `heartbeat.at` two minutes ahead | A "Health summary" at that time, and the next one the next day | |
| 19 | Open issue, then restart the macro | No new alert; the issue is still in `Health_Monitor_Storage` and its end is alerted later | |
| 20 | Cut the connection to the webhook, cause a diagnostics message | One warning with the host; the log says the alert is queued. After the connection works again, it arrives at the next retry (5, 15, then 60 minutes), with one info line "works again" | |
| 21 | Search the macro log for the URL and the token | Not found (only scheme and host) | |
| 22 | Enter invalid values (`cooldownMinutes: -1`, `diagnostics.minLevel: 'Fatal'`, an input without a connector) | One warning each; defaults used | |
| 23 | Restart the macros | No panel is saved; no warning except the missing target (if there is none) | |
| 24 | `reboot.quietWindow` around the current time; let the Scheduler macro reboot the device (with the same window) | Log "The restart is inside reboot.quietWindow"; no alert; the counter grows | |
| 25 | `reboot.quietWindow` around the current time; reboot the device by hand, or with the Scheduler macro disabled | The alert "Device restarted" is sent | |
| 26 | `storage.limitKb: 100`, restart the macro and wait for `startupGraceSeconds` | One alert "Macro storage use is high: <n> %" with the total in KB; the log has the info line "Macro storage: ..." | |
| 27 | Compare the percentage with Macro_Manager and the sizes in the Macro Editor | Same order of magnitude | |
| 28 | Set `storage.limitKb` back to 2048, restart the macro and wait for the next daily check (or `heartbeat.at`) | "Macro storage use is back to normal" for the issue that was open; no further alert | |
| 29 | `heartbeat.at` two minutes ahead | The summary has `Versions` with the macros you know (compare with their banners) and `Storage`. On a Room 55 without sensors it has no `Temperature`, `Humidity` or `Air quality`, and nothing in the log above debug | |
| 30 | A device with a Room Navigator (or a codec with the sensors), `heartbeat.at` two minutes ahead | `Temperature`, `Humidity` and `Air quality` appear. If one is missing, read the status with `xStatus RoomAnalytics` and `xStatus Peripherals ConnectedDevice` and correct the ASSUMPTION | |
| 31 | `heartbeat.versions: false`, `roomFigures.enabled: false` | The summary has neither | |
| 32 | Block the webhook so requests hang, cause three diagnostics messages at once, then restart the macros while the first alert waits | After the connection works again all three alerts arrive (one may arrive twice) | |
| 33 | More than 20 alerts held in the startup grace (for example 20 diagnostics messages that end during the grace, then a reboot) | One warning that the limit of 20 held alerts is reached | |
