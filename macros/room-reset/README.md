# Room_Reset

Puts a Cisco RoomOS room back to its defaults after use. It stops a forgotten presentation, switches selfview off, unmutes the microphones and the main video, sets the volume, activates a camera preset, ends Do Not Disturb and clears web views. Optionally it deletes the call history. A reset starts after the last call, at standby or halfwake, at the end of a booking, when the room has been empty for some minutes, from a home screen button with a confirmation, or when another macro asks for it (for example the End button of a Room_Control scene). Texts come in English and German.

An original macro (MIT License, Copyright (c) 2026 Sebastian J. Spicker, see the banner). Requires RoomOS 11.28+. Not supported by Cisco TAC.

The basics:

- Room_Reset never resets during a call. A reset starts only when `Status SystemUnit State NumberOfActiveCalls` is 0, read from the device right before acting. If it can't be read, nothing is reset. Calls that are dialling or ringing count as well (see "Checks during the run"). If the device may have such a status but it can't be read (not definitely missing, or a failing read), that counts as busy: nothing is reset, and the log says so at info level.
- It doesn't reset while USB mode or privacy mode is on (see "Interplay" below).
- It does only what is needed. It checks the status first, so it doesn't set a volume that is right, stop a presentation when none runs, and so on.
- One failure doesn't stop the rest. Every step is its own command with a timeout.

## Install

1. Build or take `dist/Room_Reset.js`.
2. In the Macro Editor of the device, create a macro with the name `Room_Reset` and paste the content of the file.
3. Edit the configuration block at the top, right below the banner (optional). Save and enable the macro.

The macro creates its storage macro `Room_Reset_Storage` itself. It creates the button panel `prjRR_panel` only with `triggers.button: true`. With `false`, it removes a panel left from an earlier configuration.

## Configuration

The options are at the top of the macro. Edits on the device take effect when you save it. A wrong value falls back to the default, with a warning in the log. An option the macro doesn't know also gives a warning and is ignored.

| Option | Default | Meaning |
|---|---|---|
| `triggers.callEnded` | `true` | Reset `debounceSeconds` after the last call ended |
| `triggers.standby` | `'Halfwake'` | `'Halfwake'`: reset on halfwake (not on the way up from standby) and on standby. `'Standby'`: on standby only. `'Off'`: never |
| `triggers.bookingEnded` | `false` | Reset when the booking that contains now has ended (Bookings List), if nobody is in a call |
| `triggers.idleMinutes` | `0` | `0` = off, else 1 to 1440. Reset once when nobody has been in the room and no call has run for this many minutes |
| `triggers.button` | `false` | The home screen button "Reset room" with a confirmation prompt |
| `triggers.request` | `true` | Another macro may ask for a reset with the message `room-reset/request` (see "Triggers"). `false` ignores such messages |
| `debounceSeconds` | `10` | 0 to 300. Triggers within this time give one reset |
| `actions.volume` | `50` | 0 to 100, or `null` to leave the volume alone |
| `actions.unmuteMicrophones` | `true` | `Audio Microphones Unmute` when muted |
| `actions.stopPresentation` | `true` | `Presentation Stop` when a local presentation runs. At the end of a call or booking a presentation stays while somebody is in the room (`RoomAnalytics PeoplePresence` is `Yes`): a guest who hangs up must not take the slides away from a lecture |
| `actions.doNotDisturbOff` | `true` | `Conference DoNotDisturb Deactivate` when active |
| `actions.selfviewOff` | `true` | `Video Selfview Set Mode: Off` when on |
| `actions.unmuteMainVideo` | `true` | `Video Input MainVideo Unmute` when muted |
| `actions.cameraPreset` | `null` | A preset number (1 to 35) to activate, or `null` for none |
| `actions.clearWebViews` | `true` | `UserInterface WebView Clear`, only where the command exists |
| `actions.deleteCallHistory` | `false` | `CallHistory DeleteAll` |
| `skipDuringUsbMode` | `true` | No reset while USB mode is on (bus topic `usb-mode/state`) |
| `skipDuringPrivacy` | `true` | No reset while the privacy mode of Soft_Mute is on (bus topic `privacy/state`) |
| `language` | `'auto'` | `'auto'` follows the device language: German for German, English otherwise. `'en'` / `'de'` forces one |
| `texts` | `{ en: {}, de: {} }` | Overrides of single texts: `panelName`, `confirmTitle`, `confirmText`, `optionReset`, `optionCancel`, `alertTitle`, `alertDone`, `alertPartly`, `alertCall`, `alertUsb`, `alertPrivacy`, `alertRunning`, `alertUnknown`, `alertStopped` |

## Triggers

A trigger only asks for a reset. The checks above (no call, no USB mode or privacy) are made when the reset would start.

### callEnded

`NumberOfActiveCalls` goes from above 0 to 0. The reset starts after `debounceSeconds` if there is still no call by then. A call that ends again during the wait restarts the wait.

### standby

`Standby State` becomes `Halfwake` or `Standby` (with `'Halfwake'`), or `Standby` only (with `'Standby'`). The reset starts at once. Waking up doesn't reset.

### bookingEnded

The macro reads `Bookings List`, finds the booking whose time contains now and sleeps until its end, in steps of at most one hour. It also reads the list every 15 minutes. It looks again on the events `Bookings Updated`, `Bookings Start` and `Bookings End`. At the end time it asks for a reset. If a call is still running then, nothing is reset, and `triggers.callEnded` takes over if it is on.

Back to back bookings reset at the end of each one. With overlapping bookings (A 9:00-10:00, B 9:30-11:00) the reset waits for the end of B: a booking that is still running and started before the armed end holds the reset back.

Without a calendar (`Bookings List` fails), the macro writes one info line, does nothing and looks again every 15 minutes. A booking end noticed more than 10 minutes late, because the calendar couldn't be read, doesn't reset the room.

### idleMinutes

`RoomAnalytics PeoplePresence` is `No` and there is no call. After `idleMinutes` of that, one reset runs. It also ends a presentation that someone forgot. Presence turning `Yes` or a call starting cancels the wait.

After any reset, the next idle reset needs presence to have been `Yes` in the meantime, so an empty room isn't reset every N minutes. Without `PeoplePresence` on the device, the macro warns once and leaves this trigger off. Presence detection must be on (`RoomAnalytics PeoplePresenceDetector: On`).

### button

The panel `prjRR_panel` on the home screen ("Reset room" / "Raum zurücksetzen"). A tap shows a prompt (FeedbackId `prjRR_fb_confirm`) with "Cancel" and "Reset". "Reset" runs the reset at once, without the debounce, but still never in a call. Afterwards an alert says that the room has been reset, or that some settings could not be reset.

If the confirmed reset doesn't happen (a call is running, USB mode or privacy is on, a reset is already running, the calls can't be read, or the run was stopped, see below), an alert shows the reason for 5 seconds, in German or English. Automatic triggers never show an alert.

### request

A message `room-reset/request` on the macro bus with `{ reason }` as data, for example from the End button of a Room_Control scene (`{ reason: 'scene-end' }`). It runs like the other automatic triggers: after the debounce rule, never during a call, and not during USB mode or privacy. A request skipped for USB mode or privacy is remembered like any other automatic trigger.

Only a plain object is accepted. `reason` is optional, 1 to 32 characters of `a-z 0-9 _ -`, and otherwise it is `request`. Anything else is ignored with a debug line.

At most one request is accepted per 60 seconds, measured with `Date.now()`. A clock that goes back starts a new interval. Later requests are ignored with a debug line. A request counts against that limit only when the reset took it (started, queued or joined a wait). A request dropped because a reset is running or one was done within `debounceSeconds` doesn't use up the limit, so a repeated request can still be accepted.

The trigger name is `request:<reason>` (or `request`), as shown in the info line of the reset and in `room-reset/done`. A request during a call resets nothing and isn't repeated. `triggers.callEnded` resets the room after the call, if it is on.

The macro doesn't check the sender of a bus message, and any xAPI user can send `Message Send`. So a request is no more powerful than the button: the worst case is one reset, with the checks above, at most once a minute (see "USB mode and privacy" for messages that claim a state is over). With `triggers.request: false` the macro doesn't listen to the topic.

### Debounce and coalescing

Triggers that come in while a reset waits join it (a trigger without a delay brings it forward, the call end restarts the wait). A trigger is dropped while a reset runs, and also within `debounceSeconds` after a reset. At most one reset runs at a time.

## Checks during the run

The conditions are checked more than once. Right before acting, USB mode and privacy are checked, then the calls are read, then USB mode and privacy once more (a message may arrive while the calls are read). Before every step they are checked again.

Calls are `NumberOfActiveCalls` plus, where the device has it, `NumberOfInProgressCalls`: calls that are dialling or ringing (see the assumptions).

If a call has started, or USB mode or privacy has become active, the remaining steps don't run. The info line reads `Room reset (<trigger>) stopped after <n> steps: <reason>`, nothing is stored and `room-reset/done` is not published.

The steps that already ran stay done. They are all harmless: the room just isn't fully reset.

## Deferred reset after USB mode or privacy

A reset skipped or stopped because USB mode or privacy is active is remembered: only the latest one, and never the button. When the bus then reports that the last active one has ended (`{ active: false }`), the macro asks for that trigger again after `debounceSeconds`. The delay gives USB Mode time to restore the room after it left USB mode. The checks (no call, nothing active) are made again when the reset starts.

If USB mode or privacy lasted longer than 10 minutes after the trigger, the room may be in use again. The reset then runs only when the device reports nobody in the room (`RoomAnalytics PeoplePresence` is `No`) and no local presentation. Otherwise it is dropped with an info line.

The remembered trigger is forgotten once a reset has run, whichever trigger started it. If nothing was skipped, the end of USB mode or privacy resets nothing.

The state can get stuck. If USB Mode or Soft_Mute is deactivated or deleted while it is active, it never publishes `{ active: false }`. Room_Reset then keeps skipping until it is restarted or receives a `{ active: false }`. A restart begins with "not active" and a query.

## Actions

The steps run in this fixed order. Each is checked first and skipped when it isn't needed, or when the device lacks the command or the status (checked with `xapi.doc` or, if that is missing, by reading).

| # | Step (name in the log) | Command | Needed when |
|---|---|---|---|
| 1 | `presentation` | `Presentation Stop` | `Conference Presentation LocalInstance` is not empty |
| 2 | `selfview` | `Video Selfview Set Mode: Off` | `Video Selfview Mode` is `On` |
| 3 | `video` | `Video Input MainVideo Unmute` | `Video Input MainVideoMute` is `On` |
| 4 | `camera` | `Camera Preset Activate PresetId: <n>` | `actions.cameraPreset` is set (always sent) |
| 5 | `volume` | `Audio Volume Set Level: <n>` | `Audio Volume` is not the configured level |
| 6 | `mics` | `Audio Microphones Unmute` | `Audio Microphones Mute` is `On` |
| 7 | `dnd` | `Conference DoNotDisturb Deactivate` | `Conference DoNotDisturb` is `Active` |
| 8 | `webviews` | `UserInterface WebView Clear` | the command exists (always sent) |
| 9 | `history` | `CallHistory DeleteAll` | `actions.deleteCallHistory` is on and the command exists (always sent) |

After a reset the macro logs one info line with the trigger and the names of the steps that were done, skipped (not needed or not available) or failed, without values. A step that fails is logged as a warning, and the others still run.

The macro then publishes `room-reset/done` on the bus with `{ trigger, actions }`. `trigger` is `callEnded`, `standby`, `bookingEnded`, `idle`, `button`, `request` or `request:<reason>`. `actions` holds the names of the steps done. The message stays below the 255 characters the bus allows. `Room_Reset_Storage` keeps `lastReset: { at, trigger }` for diagnostics; nothing reads it.

## Interplay with USB Mode and Soft_Mute privacy

Both macros publish their state on the macro bus (`Message Send` with a small JSON envelope):

- `USB_Mode_Version_2`, the USB Mode macro of this repository, publishes `usb-mode/state` `{ active }`.
- `Soft_Mute` with `privacy.enabled: true` publishes `privacy/state` `{ active }`.

At start, Room_Reset queries both states, waiting at most 2 seconds for each, and then follows the updates. No answer counts as "not active": the other macro isn't installed or hasn't started. Only `{ active: true | false }` is accepted. Anything else is ignored with a debug line.

While one of them is active, a reset is skipped with an info line, and the trigger is remembered (see "Deferred reset" above). With `skipDuringUsbMode` / `skipDuringPrivacy` set to `false`, the macro neither asks for nor follows the topic.

The sender name in a bus message isn't checked, so any macro can publish these topics, and the data is validated. Right before a reset, Room_Reset therefore asks the owner of the state again. A message that only claims that USB mode or privacy is over changes nothing as long as the owner answers. If the owner doesn't answer within 2 seconds, the last message counts, and a reset would unmute the microphones and the camera. If that matters in your room, set `actions.unmuteMicrophones` and `actions.unmuteMainVideo` to `false`.

## ASSUMPTIONS, to verify on a device

Everything below is a guess from documentation and hasn't been seen on a Room 55. The tests use the mock.

- `Bookings List` takes `Days` and answers `{ Booking: [ { Time: { StartTime, EndTime } } ] }` with ISO 8601 times.
- The events `Bookings Start`, `Bookings End` and `Bookings Updated` exist. Without them the timers and the 15-minute look still work.
- `Status RoomAnalytics PeoplePresence` is `Yes` or `No`, and is filled only when presence detection is on.
- `Status Conference Presentation LocalInstance` is empty when nothing is shared.
- `Presentation Stop` without arguments stops every local presentation.
- `UserInterface WebView Clear` exists and needs no argument. `CallHistory DeleteAll` needs no argument.
- `Event UserInterface Message Prompt Response` has `{ FeedbackId, OptionId }`, where `OptionId` is the number of the option (`1` = Reset).
- `Status SystemUnit State NumberOfInProgressCalls` exists and counts calls that are dialling or ringing. Without it, only active calls count.
- The built-in icon `Home` exists for the button.
- `xapi.doc('Command ...')` rejects for a command the device lacks. Without `xapi.doc`, the commands that clear something (`WebView Clear`, `CallHistory DeleteAll`) count as missing.
- The real size limit of `Message Send` is unverified. The macro keeps its message below 255 characters.

## Device test (Room 55)

| # | Check | Expected | Result |
|---|---|---|---|
| 1 | Install and enable the macro | No warning in the log, no panel, `Room_Reset_Storage` exists | |
| 2 | Mute the microphones, set the volume to 80, selfview on, share a laptop (no call); then wait a few minutes | Nothing happens by itself (no trigger yet) | |
| 3 | Start a call, end it, wait 10 seconds | Reset: microphones on, volume 50, selfview off, presentation stopped; one info line with the steps | |
| 4 | Start a call, end it, start another within 10 seconds | No reset during the second call | |
| 5 | Dirty the room, send the device to halfwake (touch panel or wait) | Reset at once; waking up resets nothing | |
| 6 | `standby: 'Standby'`, halfwake | No reset; standby resets | |
| 7 | Reset while the room is in order | Only `webviews` (if the command exists) is done; no volume, mute or presentation command | |
| 8 | `triggers.button: true`, save the macro | Button "Reset room" (German: "Raum zurücksetzen") on the home screen | |
| 9 | Tap the button, choose Cancel | Nothing happens | |
| 10 | Tap the button, choose Reset | Reset at once, then "The room has been reset." | |
| 11 | `triggers.button: false`, save the macro | The button is removed | |
| 12 | Enable USB mode, dirty the room, send the device to halfwake | Info line "skipped: USB mode is active", nothing changed; after you disable USB mode, the skipped reset runs by itself after `debounceSeconds`, once USB Mode has restored the room | |
| 13 | `Soft_Mute` with privacy on, halfwake | Info line "skipped: privacy mode is active"; the microphones stay muted | |
| 14 | `triggers.idleMinutes: 5`, leave the room empty | One reset after about 5 minutes, none after 10 more | |
| 15 | Same, walk in and out | A second reset 5 minutes after leaving | |
| 16 | `Status RoomAnalytics PeoplePresence` missing or detection off | One warning "not available"; the trigger is off | |
| 17 | `triggers.bookingEnded: true`, a booking that ends in 10 minutes | Reset at the end time (log) | |
| 18 | Change the end of the booking in the calendar | The reset follows the new end time | |
| 19 | No calendar connected | One info line, no reset, no warning | |
| 20 | In a call at the end time of the booking | No reset | |
| 21 | `actions.cameraPreset: 1`, move the camera, reset | The camera goes to preset 1 | |
| 22 | `actions.clearWebViews`, open a web view, reset | The web view is closed | |
| 23 | `actions.deleteCallHistory: true`, reset | The call history is empty | |
| 24 | Watch the bus (`Message Send` events) during a reset | `room-reset/done` with the trigger and the step names | |
| 25 | Restart the macros with the button on | The panel is not saved again, no warning | |
| 26 | Button: start a call, go to the home screen, tap the button and Reset | Alert "Not reset: a call is running." for 5 seconds | |
| 27 | Dial a call and, while it rings, trigger a reset | No reset (calls in progress count); check that `NumberOfInProgressCalls` exists | |
| 28 | Enter invalid values (`debounceSeconds: 999`, `standby: 'x'`, an unknown action) | One warning each, defaults used | |
| 29 | Send `xCommand Message Send Text: "{\"v\":1,\"from\":\"Test\",\"topic\":\"room-reset/request\",\"data\":{\"reason\":\"scene-end\"}}"` with a dirty room and no call | Reset at once; info line "Room reset (request:scene-end)" | |
| 30 | The same message again within 60 seconds, and during a call | Ignored (debug line) / skipped (info line "a call is running") | |
| 31 | `triggers.button: false` (the default), restart the macros | No error "Cannot listen to widget and panel events"; no panel is saved | |
| 32 | Make `Room_Reset_Storage` slow or unreadable, reset, then trigger another reset after `debounceSeconds` | The second reset runs; the storage warning does not delay it or the `room-reset/done` message | |
