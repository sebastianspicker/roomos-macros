# Room_Control

A room control panel for the touch panel of a Cisco device. One button on the home screen opens two pages:

- Controls: a volume slider with the number next to it, selfview (off / small / fullscreen), standby (awake / halfwake / standby) and SpeakerTrack (on devices that have it). Every widget shows the live state of the device and follows changes made elsewhere.
- Scenes: one tap applies several settings at once (volume, selfview, camera preset, SpeakerTrack, Do Not Disturb, standby). The scenes can sit behind a PIN. The scene that matches the current state is highlighted. A scene can also start a presentation, remind people to share, and show an End button for a hybrid lecture (see "Lecture scene").

A rewrite of the "Custom Config Panel" sample from [CiscoDevNet/roomdevices-macros-samples](https://github.com/CiscoDevNet/roomdevices-macros-samples) (MIT License, Copyright (c) 2018 Cisco Systems). The licence text is in the banner of the macro.

Requires RoomOS 11.28+. Not supported by Cisco TAC.

## Differences to the upstream sample

- Every widget is synced from the live state at start and on every status change (upstream: nothing at start, and selfview never followed the device).
- The standby command is spelt correctly. Upstream called `Standby Dectivate`, so a preset never woke the device.
- The volume slider sends `Audio Volume Set` at most every 200 ms (first and last value of a drag). It ignores feedback while your finger is on it and for 1.5 s after the last move. Then slider and number show the latest value of the device, also after a failed `Set` (upstream: a feedback loop and no throttle).
- A pressed widget isn't written back to (upstream echoed `SetValue` to it).
- Every xAPI call is awaited and its failure handled (upstream: fire-and-forget promises).
- SpeakerTrack is offered only while the device says it is available, and no SpeakerTrack diagnostics are used.
- IDs are `prjRC_...` (upstream: `panel_1`, `volume`, `selfview`, which collide with other macros).
- Presets are scenes in the configuration, with an optional PIN (upstream: hardcoded in handlers).
- English and German texts, following the UI language of the device, also live.

## Install

1. Build or take `dist/Room_Control.js`.
2. In the Macro Editor of the device, create a macro with the name `Room_Control` and paste the content of the file.
3. Edit the configuration block at the top, right below the banner (optional). Save and enable the macro.

The macro creates its storage macro `Room_Control_Storage` and the panel `prjRC_panel` itself. The storage holds the hash of the saved panel, so a restart doesn't save the panel again. It also holds the PIN lockout state.

## Configuration

The options are at the top of the macro. Edits on the device take effect when you save it. A wrong value falls back to the default, with a warning in the log.

| Option | Default | Meaning |
|---|---|---|
| `location` | `'HomeScreen'` | `'HomeScreenAndCallControls'` also shows the button during calls. `'CallControls'` and `'ControlPanel'` are possible too |
| `icon` | `'Sliders'` | Icon of the button. It must be an icon built into RoomOS (for example `Sliders`, `Home`, `Lightbulb`, `Camera`, `Info`). The macro can't check that |
| `rows` | all `true` | `{ volume, selfview, standby, speakerTrack }`. `false` leaves the row out. The SpeakerTrack row is also left out while SpeakerTrack isn't available. `speakerTrack: false` only hides the row: scenes still switch SpeakerTrack where it is available |
| `volumeRange` | `{ min: 0, max: 100 }` | Range of the slider. The macro narrows it to the range the device allows, read from `Audio DefaultVolume`, which has the range of the volume. If `volumeRange` doesn't overlap that range, the device range is used and the log gets a warning |
| `scenes` | two examples | See below. `[]` means no page "Scenes" |
| `doNotDisturbMinutes` | `1440` | 1 to 1440. A scene with `doNotDisturb: true` sends Do Not Disturb with this `Timeout`. It ends by itself after that time (24 h by default), and the scene is then no longer highlighted |
| `scenesPin` | `''` | `''` means no PIN. Otherwise 4 to 8 digits as text. Anything else keeps the scenes closed |
| `language` | `'auto'` | `'auto'` follows the device language: German for German, English otherwise. `'en'` / `'de'` forces one |
| `texts` | `{ en: {}, de: {} }` | Overrides of single texts, see the list below |

Keys of `texts`: `panelName`, `pageControls`, `pageScenes`, `rowVolume`, `rowSelfview`, `rowSystem`, `rowSpeakerTrack`, `rowScenes`, `selfviewOff`, `selfviewPip`, `selfviewFullscreen`, `standbyAwake`, `standbyHalfwake`, `standbyStandby`, `failTitle`, `failText` (`{steps}`), `stepWake`, `stepCamera`, `stepVolume`, `stepSelfview`, `stepSpeakerTrack`, `stepDnd`, `stepStandby`, `stepPresentation`, `presetNotFound` (`{name}`), `reminderTitle`, `reminderText`, `endButton` (`{name}`), `endButtonGeneric`, `endNoneTitle`, `endNoneText`, `endDoneTitle` (`{name}`), `endDoneText`, `endNoResetText`, `endFailTitle`, `endFailText`, `endBusyTitle`, `endBusyText` and the PIN texts (`pinTitle`, `pinText`, `pinPlaceholder`, `pinSubmit`, `pinFailTitle`, `pinLockedTitle`, `pinLockedText`, `pinConfigInvalidTitle`, `pinConfigInvalidText`).

## Controls

| Row | Widget | Sends | Follows |
|---|---|---|---|
| Volume | `prjRC_volume` (slider), `prjRC_volume_text` | `Audio Volume Set Level` | `Status Audio Volume` |
| Selfview | `prjRC_selfview` | `Video Selfview Set` (`Mode` On/Off, `FullscreenMode` On/Off) | `Status Video Selfview Mode` and `FullscreenMode` |
| Device | `prjRC_standby` | `Standby Deactivate` / `Standby Halfwake` / `Standby Activate` | `Status Standby State`: Off = awake, Halfwake = halfwake, Standby and EnteringStandby = standby |
| Follow speaker | `prjRC_speakertrack` | `Cameras SpeakerTrack Activate` / `Deactivate` | `Status Cameras SpeakerTrack Status` (Active / Inactive) |

The SpeakerTrack row is shown only when `Status Cameras SpeakerTrack Availability` is `Available`. Only if that status can't be read does the existence of the command `Cameras SpeakerTrack Activate` decide. The macro follows the availability live and renders the panel again when it changes, adding or removing the row.

When the toggle or a scene switches SpeakerTrack, the macro publishes `camera/tracking-set` with `{ on: true }` or `{ on: false }` on the macro bus. [Camera_Control](../camera-control/README.md) then ends its own tracking pause, so it doesn't switch SpeakerTrack on again later.

## Scenes

Each scene is an object in `scenes`:

| Key | Meaning |
|---|---|
| `id` | Required, 1 to 32 characters of `A-Z a-z 0-9 _ -`, unique. It is the key of the button |
| `name` | `{ en: 'Lecture', de: 'Vorlesung' }`. The name in the UI language, else the English name, else the id |
| `volume` | Number, clamped to `volumeRange` |
| `selfview` | `'off'`, `'pip'` or `'fullscreen'` |
| `standby` | `'awake'`, `'halfwake'` or `'standby'` |
| `speakerTrack` | `true` or `false` |
| `doNotDisturb` | `true` or `false`. `true` ends by itself after `doNotDisturbMinutes` |
| `presentation` | `{ connector: 1..8, sendToRemote: true \| false }`, see "Lecture scene" |
| `shareReminderMinutes` | A whole number from 0 to 30, `0` = off, see "Lecture scene" |
| `endButton` | `true` shows the End button on the page Scenes, see "Lecture scene" |
| `cameraPreset` | A whole number from 1 is the `PresetId`, and so is a text of digits only (`"1"`). Any other text is compared, case-insensitive, with the `Name` in `Camera Preset List`. `0`, `1.5` and the like are invalid |

A scene needs at least one setting. `shareReminderMinutes` and `endButton` alone don't count as one. The macro logs and skips a scene with an invalid or duplicate id, or without a valid setting. It logs and ignores a single invalid setting.

```js
scenes: [
  { id: 'lecture', name: { en: 'Lecture', de: 'Vorlesung' }, volume: 60, selfview: 'off', cameraPreset: 1 },
  { id: 'discussion', name: { en: 'Discussion', de: 'Diskussion' }, volume: 50, selfview: 'pip', speakerTrack: true },
  { id: 'podium', name: { en: 'Podium', de: 'Pult' }, cameraPreset: 'Podium', doNotDisturb: true },
  { id: 'off', name: { en: 'Room off', de: 'Raum aus' }, selfview: 'off', standby: 'standby' }
]
```

### Applying a scene

The steps run in a fixed order. Each one is attempted even if an earlier one failed.

1. Wake up (`Standby Deactivate`), only for `standby: 'awake'` and only if the device isn't awake. The scene then waits until `Status Standby State` is `Off`, at most 5 s. Then it goes on and logs it.
2. SpeakerTrack off, only for `speakerTrack: false`: it could move the camera away from the preset
3. Camera preset
4. Volume
5. Selfview
6. SpeakerTrack on, only for `speakerTrack: true`
7. Do Not Disturb
8. Presentation (`Presentation Start`)
9. Standby (`halfwake` / `standby`). It comes last because it ends the session.

A step the device can't do (SpeakerTrack on a device without it, or while it isn't available) is skipped with a log line, without an alert. A step that fails (command rejected, camera preset not found) is listed in an alert: "Please set by hand: Volume, Camera view ...".

Scenes aren't queued. While a scene is being applied or its PIN prompt is open, further taps on scenes are ignored with a log line, and the running scene stays highlighted.

### Active scene

The scene whose settings all equal the live state is highlighted in the GroupButton. This is checked again on every change of volume, selfview, standby, SpeakerTrack and Do Not Disturb, and unset when no scene matches.

- It compares `volume` (after clamping to `volumeRange`), `selfview`, `standby`, `speakerTrack` and `doNotDisturb`.
- `cameraPreset` and `presentation` are not compared. The device can't reliably report which preset is active: moving the camera by hand doesn't change it.
- A setting whose live value the device doesn't report (SpeakerTrack on a device without it) is not compared.
- A scene with nothing to compare (only `cameraPreset` or `presentation`) is never highlighted.
- If several scenes match, the scene applied last wins, otherwise the first in the list.
- While a scene is being applied, the highlight doesn't change. When it is done, the applied scene is highlighted at once and compared with the live state again 2 s later, so late status events don't make it flicker. If the state doesn't match then, the highlight goes.

## Lecture scene

For a hybrid lecture, with people in the room and others in a call, a scene can do three more things. The default `lecture` scene uses all of them:

```js
{
  id: 'lecture', name: { en: 'Lecture', de: 'Vorlesung' }, volume: 60, selfview: 'off', cameraPreset: 1,
  doNotDisturb: true,
  presentation: { connector: 2, sendToRemote: true },
  shareReminderMinutes: 2,
  endButton: true
}
```

### `presentation: { connector, sendToRemote }`

`connector` is a whole number from 1 to 8: the video input of the room's laptop (for example the INOGENI). The step sends `Presentation Start ConnectorId: <n> SendingMode: 'LocalRemote'`, or `'LocalOnly'` with `sendToRemote: false` (default `true`). A failure is listed in the alert as "Presentation". The `SendingMode` values are an assumption to verify on a device (listed in `docs/collection-probe.md`).

### `shareReminderMinutes` (0 to 30, `0` = off)

If a call is active and the far end sees no presentation (`Status Conference Presentation LocalInstance` is empty, or its `SendingMode` is `LocalOnly`) `n` minutes after the scene was applied, the macro shows one alert "Nobody is sharing" / "Share your screen so the remote side sees it." (German: "Niemand teilt den Bildschirm"). Without a call at that time, or when something is shared with the far end, nothing is shown.

The reminder is cancelled when another scene is applied, the End button is pressed, the call ends or somebody shares with the far end. It fires at most once per application of the scene.

### `endButton: true`

The page Scenes gets a button "End Lecture" (German "Vorlesung beenden"; "End scene" when several scenes have `endButton`). A widget can't be hidden, so the button (`prjRC_scene_end`) is on the page whenever one scene has `endButton`.

The button ends the **last applied scene**, if that has `endButton`. Applying another scene takes that away. After a restart of the macro (or of the macros) nothing has been applied yet, so the button falls back to the **highlighted scene**, the one that matches the live state, if that has `endButton`. A scene that was ended isn't ended a second time through the highlight.

Pressing it stops the presentation (`Presentation Stop`) and turns Do Not Disturb off if the scene had `doNotDisturb: true`. It cancels the reminder, publishes `room-reset/request` with `{ reason: 'scene-end' }` on the macro bus and shows the alert "Ended: Lecture".

If the message can't be sent, the log gets a warning and the alert says the room couldn't be asked for a reset. If stopping the presentation or turning Do Not Disturb off fails, the scene stays active, no reset is requested and the alert "Scene not ended" asks you to press the button again.

Without such a scene, the button only shows the alert "Nothing to end". While a scene is being applied or waits for its PIN, it only shows the alert "Please wait". It needs no PIN, also with `scenesPin`: ending must always be possible.

[Room_Reset](../room-reset/README.md) does the reset itself (`triggers.request`, on by default). It never resets during a call, so during a call the End button resets nothing. With `triggers.callEnded`, Room_Reset resets the room when the call ends. Without Room_Reset on the device, the message goes unanswered.

### Not included

Microphone level and automatic gain control (on the [roadmap](../../docs/roadmap.md)) are **not** part of the scenes, because their configuration paths on the Room 55 aren't verified yet.

### PIN

With `scenesPin: '4711'`, a tap on a scene first asks for the PIN (`Message TextInput Display`, feedback id `prjRC_pin`). Only a correct entry applies the scene. After a refused PIN, the previous highlight is shown again.

After 5 wrong entries the PIN is locked for 1 minute. The lockout doubles on every further lockout, up to 15 minutes. The lockout state is kept in `Room_Control_Storage`.

A PIN written as a number (`scenesPin: 4711`) is read as text. A PIN that isn't 4 to 8 digits, or isn't text, keeps the scenes closed. It writes an error to the log at the start and shows an alert on a tap. The controls on the first page are not protected.

## Device test (Room 55)

| # | Check | Expected | Result |
|---|---|---|---|
| 1 | Install and enable the macro | Button "Room settings" with the Sliders icon on the home screen; `Room_Control_Storage` exists | |
| 2 | Open the button | Pages "Controls" and "Scenes"; volume, selfview, Device and Follow speaker show the real state | |
| 3 | Drag the volume slider | Volume follows, the number next to it changes, the slider doesn't jump back; 1.5 s after letting go it shows the volume of the device | |
| 4 | Change the volume with the remote / touch panel | Slider and number follow within a second | |
| 5 | Selfview Off / Small / Fullscreen | Selfview changes accordingly; the buttons follow when selfview is toggled elsewhere | |
| 6 | Device: Ready, wake the device, then Standby, wake again | Device goes to halfwake / standby; "On" is selected after waking | |
| 7 | Follow speaker toggle | SpeakerTrack switches; follows when changed elsewhere | |
| 8 | Scene "Lecture" (camera preset 1 exists) | Camera moves to preset 1, volume 60, selfview off; the scene is highlighted | |
| 9 | Change the volume after the scene (more than 2 s later) | Highlight disappears | |
| 10 | Scene "Discussion" | Volume 50, selfview small, SpeakerTrack on; highlighted | |
| 11 | Scene with `cameraPreset: 'Unknown name'` | The other steps run; the alert lists the camera preset | |
| 12 | Standby `awake` scene while the device is in standby | Device wakes first, then the other steps | |
| 13 | `scenesPin: '4711'`, tap a scene, enter a wrong PIN, then the right PIN | A wrong PIN asks again; the right PIN applies the scene | |
| 14 | Close the PIN prompt | Scene not applied, not highlighted | |
| 15 | Device language German / change it live | Texts in German ("Raumeinstellungen", "Steuerung", "Szenen"); panel changes without restart | |
| 16 | Restart the macros | No second button; widgets show the real state; no log warnings | |
| 17 | `rows: { volume: false }`, save the macro | Volume row gone, the others stay | |
| 18 | `scenes: []`, save the macro | Page "Scenes" gone | |
| 19 | A scene with an invalid id | One warning in the log; the scene is missing, the others work | |
| 20 | Same configuration on a device without SpeakerTrack (for example Board Pro) | No SpeakerTrack row; a scene with `speakerTrack` skips that step without an alert | |
| 21 | Scene with `doNotDisturb: true`; later check Do Not Disturb on the device | DND is on and the scene is highlighted; after `doNotDisturbMinutes` (24 h by default) DND ends by itself and the highlight goes | |
| 22 | Scene with `standby: 'halfwake'` or `'standby'` and other settings | The other steps run first; the device goes to halfwake / standby last | |
| 23 | Scene with `cameraPreset: 'Podium'` (the name of a stored preset), and one with `cameraPreset: '1'` | The camera moves to the preset with that name / to preset 1 | |
| 24 | Make one step fail (for example a camera preset that was deleted) | The other steps run; the alert names the failed step | |
| 25 | `scenesPin: '4711'`, enter 5 wrong PINs | After the 5th the alert "Too many wrong PIN entries"; the PIN prompt doesn't open for 1 minute | |
| 26 | Restart the macros within the lockout | Still locked: alert, no PIN prompt | |
| 27 | Tap a second scene while the first one is applied, and while the PIN prompt is open | The second tap is ignored: no second run, no second prompt; the first scene stays highlighted | |
| 28 | Device whose `Audio DefaultVolume` has a narrower range than 0 to 100 | The slider covers that range only; scenes are clamped to it | |
| 29 | `rows: { speakerTrack: false }` on a device with SpeakerTrack | No SpeakerTrack row; a scene with `speakerTrack` still switches it | |
| 30 | SpeakerTrack becomes unavailable (`Status Cameras SpeakerTrack Availability` is `Unavailable`) and available again | The row goes and comes back without a restart; scenes skip the step meanwhile | |
| 31 | Make `Audio Volume Set` fail (for example with a volume lock on the device) and drag the slider | After about 2 s the slider and the number show the real volume again | |
| 32 | Scene "Lecture" with a laptop on the input `connector: 2` | The laptop picture is shared (shown in the room and, in a call, to the far end); Do Not Disturb on | |
| 33 | `sendToRemote: false`, apply the scene in a call | The far end doesn't get the content (check that `SendingMode` `LocalOnly` is accepted) | |
| 34 | In a call, apply a scene with `shareReminderMinutes: 1` without a laptop connected; wait | After 1 minute one alert "Nobody is sharing"; none after that | |
| 35 | Same, but share before the minute ends / end the call / apply another scene / press End | No alert | |
| 36 | Press "End Lecture" after the lecture scene (no call) | Presentation stops, Do Not Disturb ends, alert "Ended: Lecture"; Room_Reset resets the room (info line "request:scene-end") | |
| 37 | Press "End Lecture" in a call | The alert is shown, the presentation stops, Room_Reset logs "skipped: a call is running" | |
| 38 | Press "End Lecture" without a lecture scene applied, or after "Discussion" | Alert "Nothing to end"; nothing else happens | |
| 39 | `scenesPin: '4711'`, apply the lecture scene with the PIN, press "End Lecture" | No PIN prompt | |
| 40 | Press the lecture scene twice within a minute | The second application cancels the first reminder | |
| 41 | `volumeRange: { min: 90, max: 100 }` on a device whose volume range is 0 to 70 | A warning; the slider and the scenes use 0 to 70 | |
| 42 | Restart the macro while the UI extensions service is not ready (`Panel Save` fails) | A warning; no widget is written; after 60 s the panel is saved | |
