# Collection Probe

`Collection_Probe` is a read-only macro for a real Cisco Room 55 (RoomOS 11.28 or later). The macros of this collection
assume some xAPI shapes without having seen them (grep for `ASSUMPTION`, `ASSUMED` and `UNVERIFIED` in `macros/`). The
probe answers them and logs everything in a form you can copy from the Macro Editor log and send back. The source is in
`macros/collection-probe/` and is bundled into `dist/Collection_Probe.js`. It is built on the shared library
`macros/shared/probe.js`, which `USB_Mode_Diagnostics` uses as well.

## How to run it

1. Paste `dist/Collection_Probe.js` as a new macro named `Collection_Probe` in the Macro Editor and enable it.
2. Wait for the log line `[probe] Done`. This takes about one minute. A call that hangs is logged as `<timeout>` after
   5 seconds.
3. During the event window (30 minutes after `Done`, see the checklist below), open the panels of the other macros and
   answer one PIN prompt and one text input.
4. Copy the whole log. Wait for `[probe] Events end` first, then deactivate and delete the macro.

Every line starts with `[probe] `. A question logs `[probe] Q<nn> <label>: <JSON or text>`. A value of more than 1000
characters is split into `(part i/n)` lines. `<unavailable: ...>` means the device rejected the call, and `<timeout>`
means it did not answer within 5 seconds. At the end, one `Summary Q<nn> answered|unavailable <label>` line follows per
question.

The macro never logs the content of other macros, IP or MAC addresses, serial numbers, SIP or Webex addresses, booking
titles, organizers or participants. Of a text input it logs only the field names and the length, never the text.
Bookings are logged as a shape: the keys, with the type of each value. Of each connected peripheral it logs only the
type, the ID number and its RoomAnalytics figures (Q130).

The event window logs room occupancy (presence, people count), ambient noise, and the start and end of calls with the
CallId and the duration. It never logs a phone number or the name of the other side. The person running the probe can
therefore tell when people are in the room and when calls took place. Tell the people in the room before you start it.

### Configuration

The block between `//[Collection_Probe Configuration Start]` and `//[Collection_Probe Configuration End]` at the top of the macro:

| Setting | Default | Meaning |
| --- | --- | --- |
| `active` | `false` | `true` also runs the UI tests of section D: a probe panel `prjPROBE_panel`, a text input, `Message Send` with 255, 256, 1024, 4096 and 8192 characters, a JSON envelope text and a text with umlauts. `false` never changes anything. |
| `eventMinutes` | `30` | How long events are logged after `Done`, at most 1440 (one day). Then the macro removes all listeners and the probe panel (if `active`), and logs `[probe] Events end`. |
| `maxEventsPerKind` | `20` | The macro logs at most this many events per kind, then one `suppressed` line. |

Even with `active: true` the macro sends none of these:

- a config set, `WebEngine DeleteStorage`, an `HttpClient` request, `Dial` or `Call *`;
- `SystemUnit Boot`, `Standby *` or `Audio *`;
- a `Camera` command (except `Preset List`);
- a `Bookings` command (except `List`);
- a `CallHistory` command (except `Get` with `Limit: 1`, logged as a shape only);
- a `Macros` command (except `Macro Get` and `Runtime Status`).

Of `Standby Activate`, `SystemUnit Boot`, `Audio Volume Set`, `Macros Macro Activate` / `Deactivate`,
`Audio VuMeter Start` / `Stop`, `Call Reject` / `Disconnect` and `Presentation Start` it reads only the documentation
(`xapi.doc`).

## Questions

The ids follow the order in which the macro asks the questions (sections A to G). Section D (Q96 and up) exists only
with `active: true`. Section E comes after it, so its ids start at Q96 without `active`, and after section D with it.

Section F follows: Q106 to Q119 without `active`. With `active` its ids are eleven or twelve later; twelve when the
TextInput Display with Duration fails and is retried. Section G comes last: Q120 to Q143 without `active`, shifted the
same way.

New questions are only ever appended, so an id of an earlier section never moves. Find the lines of E, F and G by
their labels.

| Question id | What it answers | Who relies on it (file) | What to change if the answer differs |
| --- | --- | --- | --- |
| Q01 to Q06 | Is `xapi.doc` a function, and what do the raw results look like for an integer, a literal and a status path, and in the array form? | `macros/shared/capabilities.js` (ASSUMPTION: `ValueSpace` with `type` `Literal`/`Integer`, `Value`, `Min`, `Max` as strings) | `valueSpace()` in `capabilities.js` and the mock docs in `scripts/simulator/devices/common.js` (`literal`, `integer`) |
| Q28 to Q31 | The exact error message and code for a missing doc, config, status and command path | `macros/shared/capabilities.js` (`MISSING_REGEX` = `/no match\|not found\|unknown/i` decides "missing" against "unknown") | `MISSING_REGEX` in `capabilities.js`; the error texts in `scripts/simulator/xapiMock.js` |
| Q07, Q08, Q97, Q98 | Do `Panel Update` and `Panel Save` exist, and does `Panel Update` accept `Name` and `Color` (Q97/Q98 with `active`)? | `macros/soft-mute/mute.js` (Panel Update), `macros/shared/panel.js` | The update call and its fallback in `macros/soft-mute/mute.js` |
| Q09 | Parameters of `WebEngine DeleteStorage` (the `Type` values) | `macros/settings-pro/*` (DeleteStorage Type) | The `Type` values in `macros/settings-pro/device.js` and `constants.js` |
| Q10 | Does `HttpClient Post` take a `Timeout` parameter (seconds, range)? | `macros/shared/http.js` (ASSUMPTION: Timeout 1..30) | The timeout parameter in `macros/shared/http.js` |
| Q11, Q12, Q99 (and the retry line right after it, which moves the later ids by one) | Parameters of `TextInput Display` and `Prompt Display`, and whether `TextInput Display` accepts `Duration` | `macros/settings-pro/ui.js` (ASSUMED: `Duration`), `macros/shared/pin.js` (TextInput fields) | Remove `Duration` from the dialogs of `settings-pro/ui.js` and `shared/pin.js` and close them by hand; fix the parameter names |
| Q84, Q85 | The fields of the `TextInput Response` and `Clear` events (field names and `Text.length`; never the text) | `macros/shared/pin.js` (ASSUMED fields: Response `{ FeedbackId, Text }`, Clear `{ FeedbackId }`) | The event handlers in `macros/shared/pin.js` |
| Q13 | Parameters of `Cameras Background ForegroundParameters Set` | `macros/settings-pro/*` (ASSUMED: X, Y, Scale, Opacity as whole numbers 0..100) | The immersive share rows in `macros/settings-pro/device.js` and `constants.js` |
| Q14, Q34, Q35, Q36 | Parameters of `Video Input SetMainVideoSource`, the value of `MainVideoSource`, the shape of `Status Video Input Source` and `CameraId` per connector | `macros/camera-control/*` (MainVideoSource, Source ConnectorId; ASSUMPTION in `commands.js`) | `macros/camera-control/commands.js` and the camera mapping |
| Q15, Q16 | Parameters of `Camera Ramp` (speeds) and `Camera PositionReset` | `macros/camera-control/*` (Ramp speeds) | The speed values in `macros/camera-control/` |
| Q17, Q90, Q100 to Q106 | Does `Message Send` exist, how long can a text be (Q100 to Q104 with `active`: sent length against received length), and does the text arrive unchanged (Q105, Q106 with `active`: a bus envelope with quotes, braces and a backslash; umlauts; `unchanged` and, if not, the received text)? | `macros/shared/bus.js` (255 limit; the envelope is `JSON.stringify`, anything that does not parse is dropped) | The size limit and chunking in `macros/shared/bus.js`; the envelope in `bus.js` (for example escape non-ASCII as `\uXXXX`) |
| Q18 to Q23 | Do `Call DTMFSend`, `Conference DoNotDisturb Activate`, `Dial`, `Audio Microphones ToggleMute`, `Video Selfview Set` and `Bookings List` exist, with which parameters? | `macros/shared/capabilities.js` (`hasCommand`), `macros/room-control/*`, `macros/soft-mute/*`, Meeting_End_Warning | The `hasCommand` calls and the parameters of the macro that uses the command |
| Q24, Q89 | Does `Event CameraPresetListUpdated` exist, and does it fire when a preset changes? | `macros/camera-control/live.js` (ASSUMPTION) | Read the list on `PageOpened` only (remove the event listener in `live.js`) |
| Q25, Q26, Q78, Q79 | Do `PageOpened` and `PageClosed` exist and what is in them? | `macros/settings-pro/*` (PageOpened/PageClosed), `macros/camera-control/live.js` | The page listeners of the two macros |
| Q27, Q91 | Does `Event Bookings` exist, with which fields? | Meeting_End_Warning (Bookings) | Poll `Bookings List` instead of listening |
| Q32, Q33, Q37 | `Status Cameras Camera` (including `Capabilities Options`), `Status Cameras SpeakerTrack`, `Camera Preset List` | `macros/camera-control/*` (Capabilities Options: ASSUMPTION `p`/`t`/`z`) | The capability detection in `macros/camera-control/README.md` and its code |
| Q38 to Q45, Q141 | Real configuration paths for image tuning (with and without the camera index, with `Level` or `Mode`; Q141 with `DefaultLevel` or `DefaultMode`) | `macros/image-tuning/settings.js` (the candidate paths of `candidates()` (`DefaultLevel`, `Level` or none), the Mode next to a Level, Backlight; ASSUMPTION; the upstream Instacam sample uses `Cameras Camera ColorSaturation Level`) | The candidate lists in `macros/image-tuning/settings.js` and `buildDevice` in `scripts/simulator/devices/common.js` |
| Q46 to Q54 | Configuration paths, value spaces and values of Settings_Pro | `macros/settings-pro/*` (config paths) | The path list in `macros/settings-pro/constants.js` |
| Q55 to Q60 | Time zone, time format, system time, JavaScript clock, DST data | Scheduler (time zone), `macros/shared/schedule.js` | The time handling of `schedule.js` / Scheduler (offset or `Config Time Zone` name) |
| Q61, Q62, Q91 | Shape of `Bookings List` (with or without arguments) and `Status Bookings` | Meeting_End_Warning (Bookings) | The booking parsing; `bookings` in `test/support/macro-harness.js` |
| Q63, Q64 | `Status RoomAnalytics` and `Config RoomAnalytics` | Health_Monitor / presence features | The status paths of the macro that reads them |
| Q65, Q66, Q71, Q72 | Peripherals, diagnostics messages, SIP and Webex registration (Status/Reason only) | Health_Monitor (Peripherals, Diagnostics, SIP) | The paths and values the Health_Monitor compares |
| Q67 to Q70 | Uptime, software, platform, product id | `macros/shared/capabilities.js` (`productPlatform`), Health_Monitor | The platform names that the macros compare with |
| Q73 | `Config HttpClient` (Mode, AllowedHosts) | `macros/shared/http.js` | The HTTP client prerequisites in `http.js` and its README |
| Q74 | `Config UserInterface Features Call` (covers JoinWebex) | Join_Zoom (JoinWebex feature) | The feature name Join_Zoom hides or shows |
| Q75 to Q77 | Macro names, `Active`, content lengths (never the content), panels (PanelId, Name, Location, Type, Visibility) | `macros/shared/storage.js`, size budget in `test/collection/contract.test.js` | The size budget; the panel list handling |
| Q80 to Q83, Q86 to Q88, Q92 to Q95 | Events: Panel Clicked/Open/Close, Widget Action, Prompt Response/Cleared, Alert Cleared, CallDisconnect (CauseType, CauseValue), Standby State, Microphones Mute, MainVideoSource. The listening line says whether the path was accepted; the events show up during the window. | All macros that listen to these paths | The event paths in the macro whose listener never fired |
| Q96 to Q99 | (`active` only) Does the probe panel save, and are `PageOpened` and `PageClosed` fired when you open and close it? | `macros/shared/panel.js`, `macros/settings-pro/*` | The panel XML version and the page events handling |
| E: `Status SystemUnit State`, `doc Status SystemUnit State NumberOfInProgressCalls` | Does `NumberOfInProgressCalls` exist, and does it count a call that is dialling or ringing (start a call during the event window and compare with the `SystemUnit` events)? | `macros/room-reset/reset.js` (ASSUMPTION: in-progress calls block a reset) | Drop the in-progress count, or use the status that counts calls being set up |
| E: `Status Conference Presentation` | Is `LocalInstance` empty when nothing is shared? | `macros/room-reset/actions.js` (stop presentation only when one runs) | The check before `Presentation Stop` |
| E: `doc Command ...` | Do `Presentation Stop`, `UserInterface WebView Clear`, `CallHistory Get` / `DeleteEntry` / `DeleteAll` and `Audio Sound Play` exist, with which parameters? | `macros/room-reset/actions.js`, `macros/shared/callHistory.js`, `macros/join-zoom/prompts.js` and `tools.js` (sounds) | The commands and their arguments in those files |
| E: `Command Macros Runtime Status` (Q105, the last question of section E) | What does `Macros Runtime Status` answer (the object is logged as returned)? | `macros/macro-manager/device.js` (ASSUMPTION: a text, or an object with `Status` or `State`; shown as returned) | `describeRuntime()` in `macros/macro-manager/device.js` |
| F: `Status Standby State`, `doc Command Standby Activate`, `doc Command SystemUnit Boot` (Q106 to Q108) | What does `Standby State` say, and do `Standby Activate` and `SystemUnit Boot` exist, with which parameters (`Action`)? | `macros/scheduler/standby.js`, `macros/scheduler/reboot.js` | The state names and the arguments in the Scheduler |
| F: `Status Call (shape)`, `Command CallHistory Get {Limit: 1} (shape)` (Q109, Q111) | The fields of the call list and of the latest history entry (types only; empty or unavailable without a call) | `macros/shared/join.js`, `macros/shared/callHistory.js` | `normalizeCalls()` in `join.js`; `clearLatest()` and `newestHistoryId()` in `callHistory.js` |
| F: `doc Event Bookings Updated\|Start\|End` (Q110) | Do the events `Bookings Updated`, `Start` and `End` exist? | `macros/shared/bookings.js` | The `listen` calls in `bookings.js` (the regular look stays) |
| F: `doc Command UserInterface WebView Display`, `Config WebEngine Mode` (Q112, Q116) | Does the web view command exist, and is `WebEngine Mode` not `Off`? | `macros/quick-help/main.js` | `webViewSupport()` in Quick_Help |
| F: `doc Command Audio Volume Set`, `Status Audio Volume` (Q113, Q119) | Parameters of `Audio Volume Set`; is the volume a number or a text? | `macros/join-zoom/tools.js` | The volume handling in `tools.js` |
| F: `doc Command Macros Macro Activate`, `Deactivate` (Q114, Q115) | Do they take `Name`? | `macros/macro-manager/device.js` | `setMacroActive()` in Macro_Manager |
| F: `Status Video Output Connector`, `Status Video Input Connector` (Q117, Q118) | Is `Connected` `True`/`False` or `Connected`/`Disconnected` (only `id`, `Connected` and `SignalState` are logged)? | `macros/join-zoom/dial.js`, `macros/health-monitor/inputs.js` | `dualScreenOn()` in `dial.js`; `SYNONYMS` in `inputs.js` |
| G: `doc Command Audio VuMeter Start`, `Stop`, `doc Event Audio Input Connectors Microphone`, `Status Audio Input Connectors Microphone` (Q120 to Q122, Q128) | Do the VuMeter commands and the level event exist, with which parameters, and is the microphone connector list `{ id, ... }`? (No meter is started: the level values themselves are a device test.) | `macros/soft-mute/guard.js` (Mute_Guard) | `meterArgs()`, `onLevel()` and `connectorIds()` in `guard.js` |
| G: `doc Command Call Reject`, `Call Disconnect`, `doc Event OutgoingCallIndication`, `doc Event CallDisconnect` (Q123 to Q126) | Do `Call Reject` and `Call Disconnect` take `CallId`; which fields do `OutgoingCallIndication` and `CallDisconnect` (`CallId`, `Duration`) document? | `macros/call-guard/guard.js`, `macros/call-feedback/calls.js` | `sendHangUp()` and `onIndication()` in Call_Guard; `calls.js` in Call_Feedback |
| G: `doc Command Presentation Start` (Q127) | The values of `SendingMode` (`LocalRemote`, `LocalOnly`) and `ConnectorId` | `macros/room-control/commands.js` | `startPresentation()` in Room_Control |
| G: `Command Macros Macro Get Content (banner version only)` (Q129) | Is the banner still line 2 of the saved content? Per macro: whether the content starts with a comment, and the version `parseVersion()` finds (`null` when none). Never the content itself. | `macros/shared/version.js` (Macro_Manager, Health_Monitor, deploy) | `parseVersion()` in `version.js` |
| G: `Status Peripherals ConnectedDevice <ID> RoomAnalytics (per device)` (Q130) | What a connected peripheral (a Room Navigator) reports under its own entry: temperature, humidity, air quality | `macros/health-monitor/roomFigures.js` | The sub-paths in `roomFigures.js` |
| G: `doc Configuration Cameras Camera[ 1] <setting> DefaultLevel\|DefaultMode` (Q141) | Which name the device uses for a level (`Brightness DefaultLevel` on the Room series) and a mode (`Backlight DefaultMode`) | `macros/image-tuning/settings.js` | The candidate lists in `candidates()` |
| G: `doc Configuration <Audio_Tuning path> (n = 1 to 3), Status Audio Microphones NoiseRemoval\|MusicMode` (Q142) | Which connectors each audio setting has (every setting its own range of n, e.g. Room 55: Microphone 2..3 Level but 1..3 Mode), the value spaces, and whether the runtime states of noise removal and music mode are documented | `macros/audio-tuning/catalogue.js`, `macros/audio-tuning/discovery.js` | The paths in `catalogue.js`; `addAudio()` in `scripts/simulator/devices/audio.js` |
| G: `Command Audio Equalizer List {EqualizerId: 1} (shape)` (Q143, the last question of section G) | The answer shape of the equalizer list (shape only, only where the command is documented; it only reads) | `macros/audio-tuning/discovery.js` (the equalizer editor does not read the device) | `resolveBands()` in `discovery.js` (read the bands from the device instead of the storage) |
| G: `listen to status SystemUnit State NumberOfActiveCalls` / `NumberOfInProgressCalls`, `Call`, `RoomAnalytics PeoplePresence` / `PeopleCount Current` / `AmbientNoise Level A`, `Conference Presentation LocalInstance`, `listen to event OutgoingCallIndication`, `CallDisconnect`, `Audio Input Connectors Microphone` (Q131 to Q140) | Do these statuses report a change as a status event, and which fields do the call events have? Logged as `Event <time> <kind>: ...` during the window (`Call` as field names and the values of `id`, `Direction`, `Status`, `CallType`, `ghost` only; never a number or address). | `macros/soft-mute/guard.js`, `macros/call-guard/guard.js`, `macros/call-feedback/calls.js`, `macros/room-usage/sensors.js`, `macros/room-control/live.js` | The status paths and the event handlers of those macros |

## Assumption → macro file:line → Q-id

Every comment in `macros/**/*.js` that starts with `ASSUMPTION` (the macros themselves, not the diagnostics), the question that checks
it and, where no earlier question did, the question added in section F or G. Ids are those of a run without `active`.
<!--count-->99 comments: 57 are covered by an earlier question (A to E), 12 by a question added in section F, 21 by a question added in section G, 9 can only be checked with a device test<!--/count-->. A row that names a question and a device test needs both: the question gives the shape, the device test the
behaviour. The kind of a row is taken from its Q-id column (a row with a G question counts as G, else with an F question as F). A question
answers the assumption when the logged shape or value matches; events (Q78 to Q95 and the listeners of section G) only show up when you
trigger them in the event window (checklist below). Two comments name a part that no read can answer (the `Dial` answer in `join.js`,
saving a panel while its page is open in `ui.js`): that part is a device test, the rest is mapped.

The table is kept in step with the code by `npm run assumptions`: `-- --check` (part of `npm run check` through `test/scripts/assumptions.test.js`)
fails when a row does not point at the line of its marker, a marker has no row or a row no marker; `-- --fix` rewrites only the line
numbers and the count sentence. Rows are matched to markers by file and order, so add the row for a new marker inside the rows of its file
(any place, the order of the line numbers decides) and run `-- --fix`.

| Assumption | Macro file:line | Q-id |
| --- | --- | --- |
| Status Standby State is `Standby` in standby, `Halfwake` or `Off` otherwise | `macros/scheduler/standby.js:11` | Q106 (F, new); Q93 (events) |
| Standby Activate takes no arguments | `macros/scheduler/standby.js:22` | Q107 (F, new, documentation only) |
| NumberOfInProgressCalls counts calls that are dialling or ringing | `macros/scheduler/idle.js:10` | Q96, Q97 |
| Conference Presentation LocalInstance is an empty list when nothing is shared | `macros/scheduler/idle.js:16` | Q98 |
| The status may be missing without a local presentation | `macros/scheduler/idle.js:51` | Q98 |
| RoomAnalytics PeoplePresence is `Yes` with somebody in the room, only with presence detection on | `macros/scheduler/idle.js:67` | Q63, Q64 |
| Status Call list shape, CallDisconnect fields, the answer of Dial has the CallId | `macros/shared/join.js:47` | Q109 (F, new), Q92; the CallId of the Dial answer: device test |
| Bookings List answers { Booking: [{ Id, Title, Time }] } with ISO 8601 times | `macros/shared/bookings.js:12` | Q61, Q23 |
| Bookings List accepts Days | `macros/shared/bookings.js:80` | Q61 |
| The events Bookings Updated, Start and End exist | `macros/shared/bookings.js:134` | Q110 (F, new); Q27, Q91 |
| SystemUnit Uptime is the number of seconds since the start | `macros/scheduler/reboot.js:27` | Q67 |
| SystemUnit Boot takes Action: Restart | `macros/scheduler/reboot.js:143` | Q108 (F, new, documentation only) |
| CallHistory Get { Limit: 1 } answers { Entry: [{ CallHistoryId, CallbackNumber }] }, latest first | `macros/shared/callHistory.js:15` | Q111 (F, new, shape only); Q101 |
| xapi.doc resolves a ValueSpace with type Literal or Integer, rejects for a missing path | `macros/shared/capabilities.js:10` | Q01 to Q06, Q28 to Q31 |
| RoomAnalytics PeoplePresence is `Yes` or `No` | `macros/room-reset/triggers.js:71` | Q63, Q64 |
| HttpClient takes a Timeout in seconds (1..30) | `macros/shared/http.js:71` | Q10 |
| A change of `Configuration HttpClient Mode` fires the config listener with the new value | `macros/shared/delivery.js:240` | Q73; device test |
| NumberOfInProgressCalls counts calls that are dialling or ringing | `macros/room-reset/reset.js:14` | Q96, Q97 |
| LocalInstance is an empty list when nothing is shared | `macros/room-reset/actions.js:10` | Q98 |
| RoomAnalytics PeoplePresence is `Yes` while somebody is in the room | `macros/room-reset/actions.js:13` | Q63, Q64 |
| Presentation Stop without arguments stops every local presentation | `macros/room-reset/actions.js:32` | Q99 |
| UserInterface WebView Clear exists and needs no argument | `macros/room-reset/actions.js:71` | Q100 |
| CallHistory DeleteAll needs no argument | `macros/room-reset/actions.js:76` | Q103 |
| Prompt Response has { FeedbackId, OptionId } | `macros/room-reset/button.js:49` | Q86 (and Q12 for the Prompt Display parameters) |
| Event CameraPresetListUpdated exists | `macros/camera-control/live.js:173` | Q24, Q89 |
| xapi.doc of SetMainVideoSource lists the layouts in a Literal value space | `macros/camera-control/commands.js:20` | Q14 |
| A Text widget shows about 200 characters | `macros/quick-help/constants.js:25` | device test |
| UserInterface WebView Display exists and WebEngine Mode is not Off | `macros/quick-help/main.js:41` | Q112, Q116 (F, new) |
| Macros Macro Get answers { Macro: [{ Name, Active }] } with Active `True` or `False` | `macros/quick-help/scan.js:7` | Q75 |
| UserInterface Extensions List lists the panels of all macros, hidden ones included | `macros/quick-help/scan.js:19` | Q77 |
| Video Output Connector n Connected is `True` or `False` | `macros/join-zoom/dial.js:34` | Q117 (F, new) |
| A call ended before it connected reports CauseType `LocalDisconnect` | `macros/join-zoom/dial.js:119` | Q92 (end a call before it connects during the event window) |
| PageOpened and PageClosed have { PageId }; a panel is not saved while one of its pages is open | `macros/join-zoom/ui.js:133` | Q78, Q79 (the save while a page is open: device test) |
| Audio Sound Play { Sound: Binding } | `macros/join-zoom/prompts.js:15` | Q104 |
| Audio Sound Play KeyTone exists; Status Audio Volume is a number or text; Audio Volume Set takes Level 0 to 100 | `macros/join-zoom/tools.js:88` | Q104; Q113, Q119 (F, new) |
| TextInput Response has { FeedbackId, Text }, Clear has { FeedbackId }, Prompt Response has { FeedbackId, OptionId } | `macros/join-zoom/main.js:190` | Q84, Q85, Q86 |
| A call ended before it connected reports CauseType `LocalDisconnect` | `macros/sip-join/flow.js:129` | Q92 |
| The name of a sound for Audio Sound Play | `macros/meeting-end-warning/constants.js:22` | Q104 |
| Prompt Response, TextInput Response, Prompt Cleared and TextInput Clear fields | `macros/sip-join/button.js:54` | Q84 to Q87 |
| A row of a panel page holds at most 4 columns (a row with one size-4 button is valid) | `macros/sip-join/button.js:19` | device test (SIP_Join README, device test 21) |
| The buttons of a panel page send Widget Action with Type `clicked`, and the prompt of the flow is shown over the open page | `macros/sip-join/button.js:48` | Q83 (Widget Action, event window); the prompt over the open page: device test (SIP_Join README, device test 22) |
| Audio Sound Play takes Sound `Alert` | `macros/meeting-end-warning/display.js:16` | Q104 |
| Conference DoNotDisturb Activate while it is active starts its Timeout again (privacy renews it every 23 hours) | `macros/soft-mute/privacy.js:16` | device test (Soft_Mute README, device test 45) |
| Status Audio Input Connectors Microphone is a list of { id, ... } | `macros/soft-mute/guard.js:107` | Q128 (G, new) |
| Audio VuMeter Start while a meter of the same connector runs is accepted | `macros/soft-mute/guard.js:274` | Q120 (G, new, documentation only); the repeated Start itself: device test (Soft_Mute README, device test 40) |
| After Audio VuMeter Start, Event Audio Input Connectors Microphone delivers { id, VuMeter } (or LevelA / LevelMicrophone), a number 0 to 70, one event per interval | `macros/soft-mute/guard.js:317` | Q122, Q140 (G, new; the level events show up only while a meter runs); the values: device test (Soft_Mute README, device test 33) |
| Prompt Response has { FeedbackId, OptionId } | `macros/soft-mute/guard.js:365` | Q86, Q87 (answer a prompt of any macro in the event window); the Mute_Guard prompt itself: device test (Soft_Mute README, device test 29) |
| NumberOfActiveCalls counts connected calls only, so it rises when a call connects | `macros/soft-mute/guard.js:401` | Q131, Q132 (G, new; start a call in the event window); Q96 (the value now) |
| Macros Macro Get without arguments answers { Macro: [{ Name }] } for all macros | `macros/soft-mute/guard.js:411` | Q75 |
| Prompt Response has { FeedbackId, OptionId } (the option number) | `macros/meeting-end-warning/display.js:46` | Q86 |
| LocalInstance is an empty list when nothing is shared | `macros/meeting-end-warning/conditions.js:16` | Q98 |
| RoomAnalytics PeoplePresence is `Yes` or `No`, only filled with presence detection on | `macros/meeting-end-warning/conditions.js:22` | Q63, Q64 |
| Macros Macro Get answers { Macro: [{ Name, Active }] } | `macros/shared/macros.js:54` | Q75 |
| Macros Runtime Status answers a text or an object with Status or State | `macros/macro-manager/device.js:27` | Q105 |
| Status Call lists { id, Direction, Status, RemoteNumber, CallbackNumber }; RemoteNumber or CallbackNumber holds the dialled address; calls of a native meeting app may not be listed | `macros/call-guard/guard.js:20` | Q109 (F, new; the error text without a call), Q133 (G, new; the fields of the status changes during a call); calls of native meeting apps: device test (Call_Guard README) |
| Call Reject { CallId } rejects a ringing incoming call, Call Disconnect { CallId } ends any call | `macros/call-guard/guard.js:76` | Q123, Q124 (G, new, documentation only); the effect: device test (Call_Guard README, device test 8) |
| Event OutgoingCallIndication has { CallId } | `macros/call-guard/guard.js:325` | Q125, Q138 (G, new; place a call in the event window) |
| Panel Update takes Name and changes the label of a button | `macros/call-guard/bypass.js:46` | Q07; Q97, Q98 of a run with `active` |
| Prompt Response has { FeedbackId, OptionId } (the option number) | `macros/call-guard/bypass.js:148` | Q86, Q87 (and Q12 for the Prompt Display parameters) |
| Macros Macro Activate and Deactivate take { Name } | `macros/macro-manager/device.js:48` | Q114, Q115 (F, new, documentation only) |
| All macros together may use about 2 MB | `macros/macro-manager/config.js:19` | device test (Q76 logs the total characters, the limit itself is not readable) |
| All macros together may use about 2 MB (the same limit as Macro_Manager, for the storage alert, `storage.limitKb`) | `macros/health-monitor/config.js:72` | device test (Q76 logs the total characters, the limit itself is not readable) |
| Macros Macro Get { Name, Content: 'True' } returns the content as it was saved, so the banner is line 2 of a bundle (or inside the first comment block of USB_Mode_Version_2) and parseVersion finds the version | `macros/shared/version.js:10` | Q129 (G, new; the version of each macro, never the content) |
| Status RoomAnalytics AmbientTemperature is the temperature in degrees Celsius, a number or a number as text | `macros/health-monitor/roomFigures.js:15` | Q63 |
| Status RoomAnalytics RelativeHumidity is the relative humidity in percent, a number or a number as text | `macros/health-monitor/roomFigures.js:17` | Q63 |
| Status RoomAnalytics AirQuality Index is the air quality index, a number or a number as text | `macros/health-monitor/roomFigures.js:19` | Q63 |
| A Room Navigator reports the three values under Status Peripherals ConnectedDevice[n] RoomAnalytics (n is the ID of the entry of Status Peripherals ConnectedDevice) | `macros/health-monitor/roomFigures.js:20` | Q130 (G, new) |
| Diagnostics Message is a list of { Type, Level, Description } | `macros/health-monitor/diagnostics.js:10` | Q66 |
| Peripherals ConnectedDevice is a list of { ID, Type, Name, Status } | `macros/health-monitor/peripherals.js:12` | Q65 |
| SIP Registration Status and Webex Status are `Registered` while it works | `macros/health-monitor/registration.js:7` | Q71, Q72 |
| Video Input Connector n Connected is `True` or `False` | `macros/health-monitor/inputs.js:7` | Q118 (F, new) |
| SystemUnit Uptime is the number of seconds since the start | `macros/health-monitor/reboot.js:12` | Q67 |
| A status list without entries (Diagnostics Message, Peripherals ConnectedDevice) answers "No match on address expression" instead of an empty list | `macros/health-monitor/watch.js:13` | device test (clear the messages or disconnect every peripheral and read the status; Q28 to Q31 show the text of the error) |
| Prompt Response, TextInput Response, Prompt Cleared and TextInput Clear fields | `macros/help-button/button.js:28` | Q84 to Q87 |
| Status Call is a list of { id, Status } (an error "No match on address expression" without a call), Status `Connected` / `OnHold` once up, ended calls come as { id, ghost: 'True' } | `macros/call-feedback/calls.js:10` | Q109 (F, new; the error text without a call), Q133 (G, new; `ghost` entries) |
| CallIds are not reused within an uptime of the device | `macros/call-feedback/calls.js:14` | device test (Call_Feedback README, device tests 2 and 11) |
| Event CallDisconnect has { CallId, Duration } with Duration in seconds | `macros/call-feedback/calls.js:18` | Q126, Q139 (G, new; end a call in the event window) |
| Status Standby State is `Off`, `Halfwake` or `Standby` (only `Off` allows a question) | `macros/call-feedback/ask.js:134` | Q106 (F, new); Q93 (events) |
| Prompt Response has { FeedbackId, OptionId } and Prompt Cleared has { FeedbackId } on dismissal or when the Duration is over | `macros/call-feedback/main.js:49` | Q86, Q87 (answer a prompt and let one run out in the event window) |
| Diagnostics Message is a list of { Description, Level, Type } | `macros/help-button/context.js:8` | Q66 |
| RoomAnalytics PeoplePresence is `Yes` or `No` | `macros/room-usage/sensors.js:8` | Q63, Q64 |
| RoomAnalytics PeopleCount Current is a number as text, -1 or empty when unknown | `macros/room-usage/sensors.js:18` | Q63 |
| RoomAnalytics AmbientNoise Level A is the noise level in dBA | `macros/room-usage/sensors.js:24` | Q63 |
| PeopleCount stays unknown outside a call unless Config RoomAnalytics PeopleCountOutOfCall is On | `macros/room-usage/sensors.js:57` | Q63, Q64 (Config RoomAnalytics PeopleCountOutOfCall) |
| The statuses of presence, people count and active calls report changes as status events | `macros/room-usage/sensors.js:77` | Q131, Q134, Q135 (G, new; walk in and out of the room during the event window) |
| Presentation Start takes ConnectorId and SendingMode `LocalRemote` (local and remote) or `LocalOnly` | `macros/room-control/commands.js:37` | Q127 (G, new, documentation only) |
| LocalInstance is an empty list when nothing is shared, and an event of it is about one instance (the list is read again) | `macros/room-control/live.js:20` | Q98, Q137 (G, new; share and stop sharing in the event window) |
| Without a local presentation Status Conference Presentation LocalInstance may be missing ("No match on address expression"), which counts as nothing shared | `macros/room-control/live.js:28` | Q98 (shows the answer) |
| A setting documented without the camera index (`Cameras Camera <setting> Level` on a Desk Pro) is also the path to get and set | `macros/image-tuning/settings.js:44` | Q38 (the configuration tree), Q39 to Q44 (the doc with and without the index); the get and set on that path: device test (Image_Tuning README, device test 13) |
| A level is named `<setting> DefaultLevel` (Room series: Brightness), `<setting> Level` or `<setting>`; Backlight DefaultMode is a Literal with On and Off | `macros/image-tuning/settings.js:45` | Q141 (G, new; the doc of `DefaultLevel` and `DefaultMode`), Q38 (the configuration tree), Q39 to Q44 (the doc of `Level`, `Mode` and the bare name); Backlight compensation itself: device test (Image_Tuning README, device test 6) |
| A Mode with Auto and Manual next to a Level (or DefaultLevel) decides whether the Level has an effect | `macros/image-tuning/settings.js:100` | Q39 to Q43 (the doc of `<setting> Mode`), Q141 (G, new; `DefaultLevel`); the effect on the Level: device test (Image_Tuning README, device test 5) |
| A press of a Spinner sends Widget Action Type `clicked` with Value `increment` or `decrement` | `macros/image-tuning/ui.js:248` | device test (Image_Tuning README, device tests 3 and 15; Q83 shows the Widget Action events of other widgets in the event window) |
| A connector setting exists for exactly the n whose path xapi.doc documents, and each setting has its own range of n (Room 55: Microphone 2..3 Level, 1..3 Mode) | `macros/audio-tuning/discovery.js:37` | Q142 (G, new; the doc for n = 1 to 3) |
| Status Audio Microphones NoiseRemoval is On or Off; the commands NoiseRemoval Activate / Deactivate switch it while the NoiseRemoval Mode is not Disabled | `macros/audio-tuning/discovery.js:56` | Q142 (G, new; the doc of the status); the commands and their effect: device test (Audio_Tuning README, device test 5) |
| The answer of Audio Equalizer List is not documented, so the bands are not read from the device | `macros/audio-tuning/discovery.js:109` | Q143 (G, new; the shape of the answer) |
| Audio Equalizer Update takes Frequency, Gain and Q as texts and Enabled as `True` / `False` | `macros/audio-tuning/discovery.js:110` | Q143 (G, new; only the list); the update itself: device test (Audio_Tuning README, device test 9) |
| Music mode only works in a call; outside a call (NumberOfActiveCalls 0) switching it on writes nothing (off always sends Stop) | `macros/audio-tuning/ui.js:198` | Q142 (G, new; the doc of the status), Q96 (NumberOfActiveCalls); Start outside a call: device test (Audio_Tuning README, device test 6) |
| Order sorts the buttons of one location, the smallest first, also across macros | `macros/shared/panelOrder.js:3` | device test |
| UserInterface Extensions List gives Order, Location, Icon, Color and Name of a panel | `macros/usb-mode/ui.js:60` | Q75 to Q77 (names, locations); device test |

## Device checklist for the event window

Do these after `[probe] Done` and before `[probe] Events end` (30 minutes by default). A step about a macro that is not
installed yet is left out; in a first session on an empty device only the probe's own panel (`active: true`) is there, so
run the probe again when the macros are installed:

1. Open and close the panel of every installed macro that has one (Language_Selector, Room_Control, Camera_Control,
   Settings_Pro, ...). With `active: true`, open and close the `Probe` panel as well (PageOpened / PageClosed).
2. Press a few buttons and change a slider: Widget Action and Panel Clicked events.
3. In Settings_Pro, trigger one PIN prompt and answer it with a throwaway value, not a real PIN.
   Never log a real PIN, even though the probe logs only its length. Answer the probe's text input (`active` only) with a few
   characters.
4. In Camera_Control, store or rename a preset (PresetListUpdated). Move the camera by hand if the panel has arrows.
5. Mute and unmute the microphones. Let the room go to standby and wake up again (Standby State, Mute).
6. If more than one input is connected, switch the main video source (MainVideoSource).
7. If a meeting is booked in the next minutes, let it start and end (Bookings, CallDisconnect). Optionally, place and
   end a call.
8. For section G:
   - If presence detection is on, walk into and out of the room (PeoplePresence, PeopleCount).
   - Share something with a cable or the touch panel and stop it (LocalInstance).
   - Place a call and end it, and let an incoming call ring if you can (NumberOfActiveCalls, NumberOfInProgressCalls,
     Call, OutgoingCallIndication, CallDisconnect with CallId and Duration).
   - Answer one Prompt of another macro (for example the Room_Reset button) and let another one run out (Prompt
     Response / Cleared).
9. Copy the whole log from the Macro Editor, including the `Summary` lines.
10. Wait for `[probe] Events end`, then deactivate and delete the macro. The macro removes the probe panel (only with
    `active`) itself. A panel left by an earlier run that ended early is removed at the next start.
