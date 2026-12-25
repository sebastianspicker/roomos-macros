# Room_Usage

Room_Usage measures how a Cisco RoomOS room is used, without any screen. It sends aggregated figures (no names) as JSON
to a webhook, or to Webex or Microsoft Teams. Every 15 minutes (configurable) it reports the minutes the room was
occupied, the number of people (most and average), the ambient noise, the minutes in a call and the minutes the room was
booked. Optionally, a booking that nobody attends gets one "no-show" message. The macro also publishes the state
"occupied" on the bus of the collection (topic `room/occupied`), so other macros can use it. The texts are in English
and German.

An original macro (MIT License, Copyright (c) 2026 Sebastian J. Spicker, see the banner). Requires RoomOS 11.28+. Not supported by Cisco TAC.

## Datenschutz / Privacy

- The macro only counts and aggregates. The messages hold minutes, a number of people, noise levels and times. They
  hold no persons, no names, no booking titles, organizers or booking IDs, no audio and no video. The no-show message
  holds the start and the end of the booking, nothing else.
- **The figures are not anonymous in every case.** They name no person, but they can be linked to one. A no-show
  message gives the start and end of one booking, so whoever can see the room calendar knows whose booking it was. A
  people count of 1 or 2 in a small room at a known time can point to a person too. Treat the receiver as holding
  personal data where your rules say so (control of your organisation, a deletion period), and let your data
  protection officer look at it.
- **That is why the no-show message is off by default.** Switch it on with `noShow.enabled: true` once that review is
  done.
- The device is identified by its device name and product ID, nothing else (no IP address, no serial number).
- Only the targets in `targets` receive the data: your webhook, Webex room or Teams workflow. The macro sends nothing
  anywhere else. Without a usable target the figures are only written to the log, which holds the same figures and no
  names.
- On the device, `Room_Usage_Storage` holds the figures of the running interval and the times when somebody was last
  present. It also holds the start and end times of bookings that got a no-show message, and the messages that wait
  for delivery. Nothing else.
- We recommend that you tell the people who use the room that its occupancy is measured and where the figures go.
  Involve the works council or the data protection officer where your rules require it. Presence detection and people
  counting are features of the device (`RoomAnalytics`). This macro only reads them and does not change any device
  setting.

## What is measured

The macro samples the room once a minute. It also notices presence, the people count and calls when they change. An
interval starts on a wall-clock boundary (15 minutes: :00, :15, :30, :45, counted from local midnight). A sample counts
for the time since the previous sample, at most 90 seconds. The minutes are therefore real minutes, and a downtime is
not counted.

| Field of the message | Source | Meaning |
|---|---|---|
| `type` | | `'room-usage'` |
| `intervalId` | | The start of the interval (ISO 8601, UTC). **A receiver should keep one message per `intervalId`**: after a restart at the wrong moment a message may be sent twice |
| `from`, `to` | clock | The interval. `to` is the end of the time that was really observed (earlier than the boundary after a downtime) |
| `samples`, `observedMinutes` | | The number of samples and the minutes they stand for (less than the interval after a restart or a downtime) |
| `occupiedMinutes`, `occupiedSamples` | `Status RoomAnalytics PeoplePresence`, `PeopleCount Current`, `SystemUnit State NumberOfActiveCalls` | Minutes with a person present (presence `Yes`, a people count above 0, or a call), and the samples that knew. A sample counts as empty only when presence or the people count is known and says empty. A call can only prove that somebody is there, so a device with calls only has no `occupiedMinutes` for samples without a call. Only the sources whose `metrics` option is on count |
| `peopleMax`, `peopleAvg`, `peopleSamples` | `Status RoomAnalytics PeopleCount Current` | The most people seen (also between two samples), the average (1 decimal) and the samples that knew |
| `peopleBelow` | same | Instead of the three above when at least one but fewer than `metrics.minPeople` people were seen |
| `noiseAvg`, `noiseMax`, `noiseSamples` | `Status RoomAnalytics AmbientNoise Level A` | Ambient noise in dBA (1 decimal) |
| `inCallMinutes`, `inCallSamples` | `Status SystemUnit State NumberOfActiveCalls` | Minutes with a call |
| `bookedMinutes`, `bookedSamples` | `Bookings List` | Minutes inside a booking |

- The `...Samples` fields are the denominators of each figure. A figure that the device could not deliver for part of
  the interval has fewer samples than `samples`.
- A figure the device cannot deliver is left out of the message, not sent as 0. The log gets one info line:
  `Status ... is not available on this device, it is left out`. A figure without a single valid sample in the interval
  is left out as well.
- An unknown people count (`-1` or empty) is ignored. It counts neither as 0 nor in the average. The macro then logs a
  hint, once, that the count outside of calls may need `Configuration RoomAnalytics PeopleCountOutOfCall: On`.
  **The macro never changes a device setting.**
- The generic webhook body is `{ title, text, severity, fields, device }`, and the figures are in `fields`. For Webex
  and Teams the same fields are listed in the message.

## The interval, the storage and a restart

The macro keeps its state in memory and stores it in `Room_Usage_Storage` at these moments:

- when an interval closes;
- when a no-show message was sent;
- at the first sign of somebody during a booking that is not judged yet;
- otherwise every `max(5, ceil(intervalMinutes / 3))` minutes (5 minutes for the default 15).

A restart of the macro therefore loses at most that period of the running interval. After a restart the macro continues
the interval and does not count the gap (`observedMinutes` shows it). At the start, a stored interval that is not on a
boundary or is older than **2 x `intervalMinutes`** is not continued. If it covers at least half an interval, it is sent
as it is (with `to` = the end of what it observed). Otherwise it is dropped with an info line in the log. If the clock
went back, a new interval starts and the old one is not sent.

Undelivered messages stay in the outbox (`Room_Usage_Storage`), and the macro sends them again later: after 5, 15 and
then every 60 minutes. A message older than 24 hours is dropped. The outbox keeps at most 20 messages. Each target has its
own queue, so one that is down does not hold up the others. A message is
queued before the state is stored. A crash in between can therefore repeat a message but never loses one, so
deduplicate on `intervalId`.

## No-show

The no-show message is off by default (`noShow.enabled: false`). When it is on, the macro checks each booking
(`Bookings List`) once `noShow.afterMinutes` (10) have passed since its start and the booking is still running. It
sends one message `{ type: 'no-show', bookingStart, bookingEnd }` if **no presence (`Yes`) and no people count above 0
and no call** was seen since the start of the booking. Just before the message the macro lists the bookings again, and
it sends the message only if the booking still exists. In detail:

- A booking gets a message once per **start time**, so an extended booking does not send twice. The storage remembers
  the finished ones (the last 20), and a restart does not repeat a message. A booking longer than 12 hours (all day)
  gets none.
- A booking that started while the macro was not watching is not judged. That is the case when the macro was started
  or restarted after the start of the booking, with a gap of more than 2.5 minutes. After a restart the booking times
  before the restart are not judged either: a restart suppresses a notice rather than inventing one.
- Without presence detection and without a people count the macro cannot tell. It sends no no-show and logs one info
  line.

## The bus

With `publishOccupied` the macro publishes the state on the topic `room/occupied` as `{ occupied: true | false }` and
answers queries (retained). `occupied` is true when presence is `Yes`, the people count is above 0, or a call is
running. The macro publishes the first known state at once. After that it publishes only when the state changes and the
new state has held for 30 seconds. The state is false only when presence or the people count is known and says empty;
a call can only make it true. At least one of presence, people count or calls must be readable.

## Install

1. Build or take `dist/Room_Usage.js`.
2. In the Macro Editor of the device, create a macro with the name `Room_Usage` and paste the content of the file.
3. Edit the configuration block at the top, right below the banner. Put your webhook into `targets`, save, and enable
   the macro.
4. Set up the HttpClient of the device (`HttpClient Mode: On`, and `AllowHTTP` only for http URLs). The macro does not
   change it. When you switch `HttpClient Mode` to On, the macro sends the waiting figures at once.

The macro creates its storage macro `Room_Usage_Storage` itself. It has no panel and no widget. Without a target it logs
`No notification target is configured, the figures are only written to the log`.

## Configuration

| Option | Default | Meaning |
|---|---|---|
| `targets` | one webhook with an empty `url` | The targets, as in Health_Monitor: `webhook` (`url`, `headers`), `webex` (`token`, `roomId` or `toPersonEmail`), `teams` (`url`). An empty `url` or `token` is the placeholder |
| `allowHttp` | `false` | `true` also allows `http://` URLs |
| `intervalMinutes` | `15` | 5, 10, 12, 15, 20, 30 or 60 (a divisor of 60, so the intervals stay on the clock across a daylight saving change) |
| `metrics.presence` | `true` | Presence counts for `occupiedMinutes` |
| `metrics.peopleCount` | `true` | `peopleMax`, `peopleAvg` (and the people count counts for `occupiedMinutes`) |
| `metrics.minPeople` | `0` | 0 to 10. A count of one or two can point to a single person. With `3`, an interval with at most two people says `peopleBelow: 3` instead of the figures. An empty room is still reported as 0 |
| `metrics.ambientNoise` | `true` | `noiseAvg`, `noiseMax` |
| `metrics.inCall` | `true` | `inCallMinutes` (and a call counts for `occupiedMinutes`) |
| `metrics.booked` | `true` | `bookedMinutes` |
| `noShow.enabled` | `false` | The no-show message. Off by default because its times can tell who booked the room |
| `noShow.afterMinutes` | `10` | 1 to 120 |
| `publishOccupied` | `true` | The bus topic `room/occupied` |
| `language` | `'auto'` | `'auto'`, `'en'` or `'de'` |
| `texts` | empty | Overrides of the texts `usageTitle`, `usageText`, `noShowTitle`, `noShowText` (`{from}`, `{to}`, `{samples}`, `{start}`, `{end}` are replaced) |

A wrong value falls back to the default with a warning in the log. An unknown option gives a warning and is ignored.
`metrics` only decides what is sent. The macro reads presence, the people count and calls anyway while
`noShow.enabled` or `publishOccupied` need them. The log never holds a URL, a header, a booking title or an organizer.

## ASSUMPTIONS (to verify on a device)

All of these are marked `//ASSUMPTION, to verify on a device:` in `macros/room-usage/sensors.js` and listed in
[docs/collection-probe.md](../../docs/collection-probe.md).

- `Status RoomAnalytics PeoplePresence` is `Yes` or `No`. It is only filled when presence detection is on.
- `Status RoomAnalytics PeopleCount Current` is a number as text, or `-1` or empty when it is not known.
- `Status RoomAnalytics AmbientNoise Level A` is the noise level in dBA.
- Outside of calls the people count may stay unknown unless `Configuration RoomAnalytics PeopleCountOutOfCall` is `On`.
- The statuses of presence, people count and active calls report a change as a status event. Otherwise the sample of
  the next minute sees it.
- `Bookings List` and the `Bookings` events behave as in the shared bookings module (see Meeting_End_Warning).

## Device test

| Step | Expected |
|---|---|
| Install with a webhook target, wait one interval with nobody in the room | One message with `type: 'room-usage'`, `occupiedMinutes: 0`, `peopleMax` only where the device counts people |
| Walk into the room, wait for the next interval | `occupiedMinutes` greater than 0, `peopleMax` at least 1 where the device counts |
| Make a call in the interval | `inCallMinutes` greater than 0 and `occupiedMinutes` covers the call |
| Walk in and out of the room | A message on `room/occupied` with `occupied: true`, then `false` (look at the Message Send events) |
| Book the room (calendar) and stay out | After `noShow.afterMinutes` one message `type: 'no-show'` with the start and the end only |
| Same booking, walk in within the time | No no-show message |
| Restart the macro in the middle of an interval | The interval goes on (`from` is the old start, `samples` smaller than the interval) |
| Block the webhook for an interval, then release it | The waiting messages arrive within an hour |
| Compare the configuration of the device before and after | No difference |
| Read the log and the storage macro | No names, no titles, no URL |
