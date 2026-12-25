# Meeting_End_Warning

Warns the people in a Cisco RoomOS room before the current booking ends, with an alert on the screen ("This meeting ends in 5 minutes (at 14:00).") at configured times. It can add a sound and a note that the room is booked again right after. If the next booking starts within 15 minutes, it can also ask at the end time whether a running call should be ended. English and German texts.

An original macro (MIT License, Copyright (c) 2026 Sebastian J. Spicker, see the banner). Requires RoomOS 11.28+. Not supported by Cisco TAC.

What you can rely on:

- **A call is never ended without a tap.** Only the option "End call" of the prompt `prjMEW_fb_end` runs `Call Disconnect`. "Keep call", a dismissed prompt and a prompt that timed out do nothing.
- Meeting titles and organizers never appear in the log. The log lines carry times only, at debug level.
- The conditions are read when a warning is due, not remembered from earlier.

## Install

1. Build or take `dist/Meeting_End_Warning.js`.
2. In the Macro Editor of the device, create a macro named `Meeting_End_Warning` and paste the content of the file.
3. Optionally edit the configuration block at the top, right below the banner. Save and enable the macro.

The macro has no panel and no storage macro. It derives the warnings from the calendar each time, so nothing has to be saved.

## Calendar requirements

The device must have bookings from Webex Calendar, a hybrid calendar (Exchange / Google) or TMS. The macro reads them with `Bookings List`. Without a calendar the command fails, and the macro writes one info line ("Bookings List does not work on this device (no calendar?) ...") and does nothing else. It keeps looking every 15 minutes without logging, so it notices a calendar that is connected later. If the calendar goes away after it has worked, the macro logs again.

## Configuration

The configuration is at the top of the macro. Edited values take effect when you save the macro. A wrong value falls back to the default, with a warning in the log.

| Option | Default | Meaning |
|---|---|---|
| `warnings` | `[10, 5]` | Minutes before the end of the current booking at which the alert appears. 1 to 60, no duplicates, at most 4 values. `[]` shows no alert, so only `endPrompt` is left |
| `when` | `'callOrPresence'` | `'call'`: only in a call. `'callOrPresence'`: in a call, while presenting or when people are in the room. `'always'`: whenever there is a booking |
| `alertSeconds` | `20` | How long the alert stays, 5 to 60 |
| `sound` | `true` | Play a short sound with the alert (`Audio Sound Play`) |
| `mentionNextBooking` | `true` | Adds "The room is booked again from HH:MM." when the next booking starts within 15 minutes of the end. A booking that overlaps counts from the end of the current one |
| `endPrompt` | `false` | At the end time, if a call is still running and the next booking starts within 15 minutes: a prompt "Keep call" / "End call" |
| `language` | `'auto'` | `'auto'` follows the device language (German gives German, anything else English). `'en'` or `'de'` forces one |
| `texts` | `{ en: {}, de: {} }` | Overrides of single texts: `alertTitle`, `alertText`, `alertTextOne`, `alertNext`, `promptTitle`, `promptText`, `optionEnd`, `optionContinue`. `{minutes}` and `{time}` are replaced |

## Behaviour

### Timers

For the booking that is running now, the macro sets one timer per entry of `warnings`. It looks at the bookings at the start, on the events `Bookings Updated`, `Bookings Start` and `Bookings End`, at the start and end of a booking, and at least every 15 minutes. A timer sleeps at most an hour and then checks the time again. A timer that fires more than 2 minutes after its time (the device was busy or the clock was set) is skipped.

A warning appears at most once per booking id and end time, however often the macro reads the list. A booking without an id is identified by its start time.

### Changes

The timers are set again from the current end time when a booking is extended, shortened or cancelled, or when a new one becomes current. A warning whose time has already passed at that moment is skipped. After an extension or a shortening the times are new, so the warnings that lie ahead again are armed.

After a failed look (calendar not reachable, timeout), a new current booking is armed at the next regular look, at most 15 minutes later. Warnings that are already armed stay. The macro reads the bookings for today and tomorrow, so it knows a booking after midnight in time.

### Conditions

The macro reads these when the warning is due:

- In a call: `Status SystemUnit State NumberOfActiveCalls` is above 0.
- Presenting: `Status Conference Presentation LocalInstance` is not empty.
- People present: `Status RoomAnalytics PeoplePresence` = `Yes`.

If `PeoplePresence` is not available, `callOrPresence` counts only a call or a presentation and writes one info line. A warning that the conditions held back is not made up later.

### Alert

The macro shows `UserInterface Message Alert Display` with the title "Meeting ends soon" ("Meeting endet bald") and the text "This meeting ends in N minutes (at HH:MM)." ("Dieses Meeting endet in N Minuten (um HH:MM Uhr)."). When `mentionNextBooking` is on and the next booking starts within 15 minutes after the end, it adds "The room is booked again from HH:MM.". HH:MM is the device local time, in 24-hour format in both languages. A failing sound or alert gives a warning in the log; the other warnings still work.

### endPrompt

At the end time of the booking, a prompt appears if the next booking starts within 15 minutes of that end and a call is running. It has the FeedbackId `prjMEW_fb_end` (matched exactly), stays for 30 seconds and offers "Keep call" and "End call". Only "End call" ends all calls (`Call Disconnect`). The macro ignores an answer that arrives without a prompt or long after it.

## ASSUMPTIONS, to verify on a device

Everything below is a guess from documentation, not seen on a Room 55. The tests use the mock.

- `Bookings List` takes `Days` and answers `{ Booking: [ { Id, Title, Time: { StartTime, EndTime } } ] }` with ISO 8601 times. `Id` and `Title` may be missing.
- The events `Bookings Start`, `Bookings End` and `Bookings Updated` exist. Without them the timers and the 15-minute look still work.
- `Audio Sound Play` takes `Sound: 'Alert'`, the name of a sound. If that sound does not exist, the sound fails with a warning and the alert is still shown.
- `Status SystemUnit State NumberOfActiveCalls` counts the calls. `Status Conference Presentation LocalInstance` is empty when nothing is shared.
- `Status RoomAnalytics PeoplePresence` is `Yes` or `No`, and is only filled when presence detection is on.
- `Event UserInterface Message Prompt Response` has `{ FeedbackId, OptionId }`, where `OptionId` is the number of the option (`2` = End call).
- `Call Disconnect` without arguments ends all calls.
- The `Date` of the macro follows the device time zone (Collection_Probe, section Time, answers this). The HH:MM of the alert is its local time.
- `Time TimeFormat` is not read. The time is always in 24-hour format.

## Device test (Room 55)

| # | Check | Expected | Result |
|---|---|---|---|
| 1 | Install and enable the macro | No warning in the log, no panel, no storage macro | |
| 2 | A booking that ends in 12 minutes, in a call | Alert at 10 and at 5 minutes before the end, with a sound, text "This meeting ends in 10 minutes (at HH:MM)." | |
| 3 | Same, no call, nobody in the room | No alert | |
| 4 | Same, no call, walk into the room (`when: 'callOrPresence'`) | Alert | |
| 5 | Same, no call, share a laptop | Alert | |
| 6 | `when: 'call'`, presenting, no call | No alert | |
| 7 | `when: 'always'`, empty room | Alert | |
| 8 | Extend the booking in the calendar after the first alert | New alerts at 10 and 5 minutes before the new end; none at the old times | |
| 9 | Shorten the booking so that 10 minutes before the new end has passed | Only the 5-minute alert | |
| 10 | Cancel the booking | No alert | |
| 11 | Wait for the next hour, change nothing | No second alert for the same warning | |
| 12 | A second booking right after the first | The alert has "The room is booked again from HH:MM." | |
| 13 | `mentionNextBooking: false` | The sentence is missing | |
| 14 | Device language German, `language: 'auto'` | German title and text, "um 14:00 Uhr" | |
| 15 | `sound: false` | No sound | |
| 16 | `alertSeconds: 5` | The alert disappears after 5 seconds | |
| 17 | `endPrompt: true`, in a call at the end time, a booking starts within 15 minutes | Prompt "Keep call" / "End call" | |
| 18 | Tap "Keep call", dismiss the prompt, or wait 30 seconds | The call goes on | |
| 19 | Tap "End call" | The call is disconnected | |
| 20 | `endPrompt: true`, no next booking | No prompt | |
| 21 | No calendar connected | One info line, no warning | |
| 22 | `PeoplePresence` missing (detection off), `when: 'callOrPresence'`, in a call | One info line "not available"; alert in a call | |
| 23 | Enter invalid values (`warnings: [0]`, `when: 'x'`, `alertSeconds: 3`) | One warning each; defaults used | |
| 24 | Check the log with debug on | Times only, no meeting titles | |
