# Camera_Control

A camera panel for the touch panel of a Cisco device: camera presets on the home screen, pan/tilt (D-pad) and zoom with a speed slider. Devices with two cameras get a camera selector and an optional composite of both. A toggle switches automatic tracking (SpeakerTrack), which pauses while the camera is moved by hand. English and German texts.

Rewrite of the "Camera control with wide angle view" sample from [CiscoDevNet/roomdevices-macros-samples](https://github.com/CiscoDevNet/roomdevices-macros-samples) (MIT License, Copyright (c) 2018 Cisco Systems). The licence text is in the banner of the macro.

Requires RoomOS 11.28+. Not supported by Cisco TAC.

## Differences to the upstream sample

| Upstream | Camera_Control |
|---|---|
| The active camera was kept in macro variables: lost on a restart, never synced with the device | The selection is read from `Status Video Input MainVideoSource`, a source id mapped to its connector through `Status Video Input Source <n> ConnectorId`. It follows the source live, also when someone switches it elsewhere |
| `center` reset only the left camera | `center` resets the selected camera, or every camera of the composite |
| No zoom | Zoom in/out buttons with a stop on release |
| Wide mode: left/right did nothing, up/down moved both cameras | With the composite selected, every direction, zoom and center apply to both cameras |
| SpeakerTrack/PresenterTrack kept running and fought the manual control | The first manual move or preset switches SpeakerTrack off, and it comes back later (see "Pausing the tracking"). PresenterTrack is not paused: switch it off yourself before you move the camera by hand |
| Camera id = connector id, exactly two PTZ cameras assumed | Cameras are discovered from `Status Cameras Camera`, the connector of each is read from the configuration. One or more cameras work |
| Presets as hardcoded pan/tilt/zoom numbers | The presets stored on the device (`Camera Preset List`) |
| No feedback which camera is active; two listeners for the same event | The selector highlights the active camera; one listener per event |
| A button that never reported its release kept the camera moving | A safety stop: no movement runs longer than `rampSafetyStopSeconds` (30 s) without a new press event of the button |

## Install

1. Build or take `dist/Camera_Control.js`.
2. In the Macro Editor of the device, create a macro with the name `Camera_Control` and paste the content of the file.
3. Edit the configuration block at the top, right below the banner (optional). Save and enable the macro.

The macro creates its storage macro `Camera_Control_Storage` and the panel `prjCAM_panel` itself.

## What the panel shows

- The page "Views" (only when the device has presets) has one button per camera preset. A tap sends `Camera Preset Activate`.
- The page "Manual" / "Manuell" appears only when a connected camera can pan, tilt or zoom (see "Cameras and connectors"). It holds:
  - a camera selector, only with more than one connected camera that has a connector, plus "Both" with the composite,
  - a D-pad for pan and tilt whose centre resets the position (only when a camera can pan or tilt), and zoom buttons (only when a camera can zoom),
  - a speed slider (1 to 15),
  - the toggle "Follow speaker" (only when SpeakerTrack is available).
- Without a camera that can move, for example on a Desk Pro or Board Pro, the page "Manual" only shows the note "No connected camera can be moved.". The page "Views" still appears when the device has presets.

The macro saves the panel again when the cameras, the presets, the language or the SpeakerTrack availability change. It never saves while a page of the panel is open, as saving can close the page on the device. The save waits until the page is closed (`PageClosed`) or another page opens. The widget values (highlights, toggle) still update at once.

## Configuration

At the top of the macro. Values edited on the device take effect after you save the macro. A wrong value falls back to the default with a warning in the log.

| Option | Default | Meaning |
|---|---|---|
| `location` | `'HomeScreenAndCallControls'` | Where the button is shown: `'HomeScreen'`, `'HomeScreenAndCallControls'`, `'CallControls'`, `'ControlPanel'` |
| `icon` | `'Camera'` | Built-in RoomOS icon of the button |
| `presetLabels` | `{}` | Names per PresetId and language, for example `{ '1': { en: 'Whole room', de: 'Ganzer Raum' } }`. Without an entry it shows the preset's name on the device (`Preset <id>` if it has none) |
| `maxPresets` | `20` | At most this many presets (1 to 50) are shown, in the order of the device. If more exist, a warning is logged once per count |
| `speed` | `7` | Start value of the speed, 1 to 15. The slider changes it. The value is kept in `Camera_Control_Storage` and wins over this option after the first change |
| `rampSafetyStopSeconds` | `30` | The longest time a movement runs (1 to 60). The macro sends Stop for an axis this many seconds after the last press or change event of its button. A release stops it earlier |
| `pauseTracking` | `true` | Pause SpeakerTrack while the camera is moved by hand or a preset is activated (only where SpeakerTrack is available) |
| `resumeTrackingSeconds` | `120` | Seconds without a manual move until SpeakerTrack is switched on again. `0` = never by time |
| `composite` | `{ enabled: false, layout: 'Equal' }` | Both cameras in one picture, see "Composite" |
| `language` | `'auto'` | `'auto'` follows the device language (German gives German, anything else English). `'en'` / `'de'` forces one |
| `texts` | `{ en: {}, de: {} }` | Overrides of single texts: `panelName`, `pagePresets`, `pageControl`, `rowPresets`, `rowCamera`, `rowMove`, `rowZoom`, `rowSpeed`, `rowTracking`, `camera` (uses `{id}`), `composite`, `preset` (uses `{id}`), `alertTitle`, `switchFailed`, `presetFailed` (uses `{name}`) |

## Cameras and connectors

### Cameras

The cameras are the entries of `Status Cameras Camera` with `Connected: True`. When a camera connects or disconnects, the macro rebuilds the selector, the panel and the widgets. It ignores the position events of a moving camera.

### What a camera can do

The main signal is `Status Cameras Camera <n> Capabilities Options`. ASSUMPTION, to verify on a device: it contains `p` / `t` for pan / tilt and `z` for zoom (for example `ptzf`). The D-pad needs `p` or `t`, the zoom buttons need `z`. With the composite, every movement goes to the cameras that can do it. Where Options can't be read, a camera whose `Position Pan` can be read counts as able to pan, tilt and zoom (debug log). Fixed cameras, such as the integrated camera of a Desk Pro or Board Pro, get no controls.

### Camera to connector

The macro reads `Config Video Input Connector <n> CameraControl CameraId` for the connectors 1 to 8. A camera belongs to the lowest connector whose `CameraId` names it. If several connectors have the same `CameraId`, the lowest wins and a warning is logged.

Where this can't be read, or no connector names the camera, the macro uses the connector with the same number as the camera (debug log "connector 2 is used for camera 2"). If that connector names another camera, the camera has no connector: it is not offered in the selector, and a warning is logged. The composite never uses one connector twice. The commands (`Video Input SetMainVideoSource ConnectorId`, the composite) use the connector id.

### Main video source to camera

`Status Video Input MainVideoSource` is a source id: a number, a text, or several values such as `1,2`. Arrays and objects with an id are accepted. The macro maps it to its connector through `Status Video Input Source <n> ConnectorId`, which it reads at start and follows live, and then to the camera. Where `Video Input Source` can't be read, the source id is used as the connector id (debug log).

A source that belongs to no camera, for example an HDMI input, shows nothing in the selector. The D-pad then moves the camera that was selected last, or the first one at start. The macro reads the mapping of `CameraControl CameraId` when it discovers the cameras, so it sees a change after the next camera connect/disconnect or macro restart.

### Several cameras without composite

The D-pad, zoom and center move the selected camera only.

## Composite

`composite.enabled: true` adds "Both" to the selector when at least two cameras are connected. It shows the two cameras with the lowest ids in one picture: `Video Input SetMainVideoSource` with both connectors and `Layout: <composite.layout>`. D-pad, zoom and center then apply to both cameras, in every direction and for the stop.

UNVERIFIED, to test on a device with two PTZ cameras:

- Which `Layout` values the command accepts depends on the RoomOS version and the device (`Equal`, `PIP` and others may exist). Where `xapi.doc` describes the command, the macro checks the layout against the listed values. A layout that isn't listed is left out with one warning, which gives the device default. Where the command isn't documented, the macro sends the layout as configured and the device decides.
- The macro assumes that `Status Video Input MainVideoSource` reports both sources after the command (for example `1,2`). If it reports only one of the two, the composite stays selected (selector and D-pad: both cameras) until another source is reported. Only then does the selector follow the source. A switch by someone else to one of the two cameras right after the composite is therefore not shown until then.

At the start the macro sends one Stop for every axis of a camera that can move. A restart of the macros while someone holds a button would otherwise leave the camera moving.

## Pausing the tracking

This applies with `pauseTracking: true`, SpeakerTrack available on the device and SpeakerTrack active (`Status Cameras SpeakerTrack Status: Active`).

1. The first manual move (D-pad, zoom, centre) or the activation of a preset sends `Cameras SpeakerTrack Deactivate` before the movement (before `Camera Preset Activate`). The macro remembers that it paused SpeakerTrack. A preset is a manual framing like any other and does not switch tracking on.
2. Every further manual move or preset restarts the countdown. While a button is held, the countdown waits. After `resumeTrackingSeconds` without a move (default 120; `0` = never by time) the macro sends `Cameras SpeakerTrack Activate`. If that fails, it tries again after 30 s, three times at most, and then logs one warning.
3. It also sends `Activate` when a call ends (`NumberOfActiveCalls` goes from above 0 to 0).
4. If someone switches SpeakerTrack on or off, with the toggle of the panel or in any other way, the macro forgets the pause and sends nothing further. Room_Control reports its toggle and its scenes on the macro bus (`camera/tracking-set`), so this also works when SpeakerTrack is off already. It never touches a SpeakerTrack that was already off.
5. The macro keeps the pause and the deadline of the resume (epoch ms) in `Camera_Control_Storage`, key `trackingPause`. It writes a new deadline at most every 2 s. After a restart of the macro, a pause goes on while its SpeakerTrack is still off. A deadline in the past resumes at once, one in the future waits for the time that is left. If SpeakerTrack is active by then, the pause is forgotten.
6. If `Deactivate` fails, the macro sends the move anyway and pauses nothing.

The toggle row exists when `Status Cameras SpeakerTrack Availability` says `Available`. Where that can't be read, it exists when the command `Cameras SpeakerTrack Activate` exists (same logic as Room_Control). The toggle follows `Status Cameras SpeakerTrack Status` live. Without SpeakerTrack nothing is paused.

## Presets and the highlight

- The macro reads the list at start, when a page of the panel opens (`PageOpened`) and on `Event CameraPresetListUpdated` (ASSUMPTION, to verify: this event exists; where it doesn't, the read on page open does the job). A preset stored or removed on the device appears without a restart. The panel is saved again only when the list changed.
- RoomOS has **no status for the active preset**. The macro highlights the preset it activated last. The highlight goes when the camera is moved by hand with this panel (D-pad, zoom, centre), when another preset is chosen, or when the preset disappears from the list. This holds during its activation too: a preset that is gone after a successful `Activate` gets no highlight. A move made elsewhere (remote, another macro, SpeakerTrack) does not remove the highlight. A restart of the macro loses it.
- Reads of the list run one at a time. A request that arrives during a read runs once more afterwards, so an older answer never overwrites a newer one.
- If `Camera Preset Activate` fails, the macro shows an alert, leaves the highlight as it was and reads the list again.
- While a source switch or a preset activation is running, the macro ignores taps on the presets and the camera selector. Ramps are not affected.

## Camera Ramp: assumptions

`Camera Ramp CameraId <n> Pan Left|Right|Stop PanSpeed <1..15>`, `Tilt Up|Down|Stop TiltSpeed <1..15>`, `Zoom In|Out|Stop ZoomSpeed <1..15>`. The speed slider (0 to 255) is mapped to 1 to 15 and used for the three axes. `Camera PositionReset CameraId <n>` resets all axes. Verify the speed range on your camera model.

How the macro handles movements:

- Safety stop: a maximum hold time. Every axis (pan, tilt, zoom) has its own timer of `rampSafetyStopSeconds` (default 30). A further `pressed` or `changed` event of the same button starts it again. When it runs out, the macro sends Stop for that axis. A release stops at once.
- Opposite directions: pressing left while right is held replaces the movement, and the cameras don't stop in between. The macro ignores the release of the older button, so the newer direction keeps running.
- Same axis again: if the camera was switched since the running movement started, the cameras that are no longer covered get Stop at once, and the safety stop is armed for the others.
- Results are checked. If a `Ramp` start fails on one camera (for example of a composite), the macro sends Stop for that axis to all cameras of the movement and logs an error, without an alert. It sends a failed Stop once more after 500 ms, unless the camera moves on that axis again by then. If that fails too, it logs an error.

## Device test

Room 55 (one camera, SpeakerTrack):

| # | Check | Expected | Result |
|---|---|---|---|
| 1 | Store a preset on the device, install and enable the macro | Camera button on the home screen with the pages "Views" and "Manual"; no camera selector | |
| 2 | Tap a preset | The camera moves; the preset is highlighted | |
| 3 | Store another preset in the device settings, open the panel again | The new preset appears without a restart | |
| 4 | Hold each D-pad direction and release | The camera moves while held and stops on release | |
| 5 | Press and hold a D-pad direction, switch the touch panel off | The camera stops after 30 seconds at the latest | |
| 6 | Tap the centre of the D-pad | The camera returns to its home position | |
| 7 | Hold the zoom buttons | The camera zooms in and out, stops on release | |
| 8 | Move the speed slider, move the camera, restart the macro, move again | The speed changes and is kept after the restart | |
| 9 | After a preset was activated, move the camera with the D-pad | The preset highlight disappears | |
| 10 | Switch "Follow speaker" on, then move the camera with the D-pad | Tracking switches off at the first move, the toggle follows | |
| 11 | Wait 120 seconds without a move | Tracking switches on again (toggle on) | |
| 12 | Move again after 60 s and once more after another 100 s | Tracking comes back 120 s after the last move | |
| 13 | Tracking paused, switch it on with the toggle | Tracking stays on; nothing is switched later | |
| 14 | Tracking paused, restart the macro | Tracking comes back 120 s after the last move (the deadline is kept). After a restart that took longer, at once | |
| 15 | Tracking paused, start a call and end it | Tracking is switched on at the end of the call | |
| 16 | Tracking on, tap a preset | Tracking switches off, then the camera goes to the preset; tracking comes back 120 s later | |
| 17 | `pauseTracking: false`, tracking on, move the camera | Tracking is not touched | |
| 18 | Device language German | Button "Kamera", page "Manuell", `presetLabels` in German | |
| 19 | `composite.enabled: true` | Still no selector and no "Both" (one camera) | |
| 20 | Disable the macro and enable it again | No second panel, no warnings in the log | |
| 21 | Hold a D-pad direction for longer than `rampSafetyStopSeconds` (the touch panel keeps sending events) | The camera stops after `rampSafetyStopSeconds` without a new event, or when released. Note whether the panel sends events while a button is held | |
| 22 | Hold left, then also hold right, release left | The camera keeps panning right; the release of right stops it | |
| 23 | Hold left and up together (both axes), release one after the other | Each release stops its own axis only | |
| 24 | Store a second preset, tap it, remove it on the device while the panel is open | The panel is saved only after the page is closed; the highlight is gone | |
| 25 | `maxPresets: 2` with three presets on the device | Two presets are shown; one warning in the log | |
| 26 | Tap the same D-pad direction quickly several times | Every tap moves and stops the camera; nothing keeps moving | |
| 27 | Open the page "Manual" on a device whose cameras cannot move (Desk Pro, Board Pro) | The note "No connected camera can be moved.", no D-pad, no zoom, no tracking toggle | |
| 28 | Store a preset on the device while the page "Views" is open (`Event CameraPresetListUpdated`) | The list is read at once, the page changes after it is closed | |
| 29 | Read `Status Cameras SpeakerTrack Availability`; set it to Unavailable if possible (for example no second camera) | No toggle row; moves and presets do not touch SpeakerTrack | |
| 30 | `Status Cameras Camera <n> Capabilities Options` | Note the value: `p`/`t` give the D-pad, `z` the zoom buttons | |

Codec with 2 PTZ cameras only:

| # | Check | Expected | Result |
|---|---|---|---|
| 31 | Open the page "Manual" | Selector "Camera 1", "Camera 2" shows the camera of the main video source | |
| 32 | Select "Camera 2" | The main video shows camera 2; the D-pad moves camera 2 only | |
| 33 | Change the main video source on the codec elsewhere | The selector follows | |
| 34 | Set `CameraControl CameraId` of connector 3 to 1 and of connector 4 to 2 (cameras on connectors 3 and 4), restart the macro | The selector switches to connectors 3 and 4 (`Status Video Input MainVideoSource`) | |
| 35 | `composite.enabled: true`: select "Both" | One picture with both cameras. Note which `Layout` the device accepts | |
| 36 | With "Both": every D-pad direction, centre and zoom | Both cameras move together; every stop reaches both | |
| 37 | Unplug camera 2 | Selector and "Both" disappear; the D-pad moves camera 1 | |
| 38 | Plug camera 2 in again | The selector comes back | |
| 39 | With "Both": read `Status Video Input MainVideoSource` | Note whether it lists both connectors (if not, see "Composite") | |
| 40 | Duplicate `CameraControl CameraId` (two connectors name camera 1), and a camera without a connector of its own | Warnings in the log; the lowest connector is used; the camera without a connector is not in the selector | |
| 41 | `composite.enabled: true`, select "Both", with `Layout` Equal and PIP; try a layout the device rejects | Equal and PIP show both cameras; a rejected layout is left out (one warning) or the command fails with an alert | |
| 42 | Select "Both", hold a D-pad direction, switch to "Camera 1", release | Both cameras stop (the release stops every camera the movement started on) | |
| 43 | Compare `Status Video Input MainVideoSource` with `Status Video Input Source <n> ConnectorId` (source ids that differ from the connector ids) | The selector shows the camera on the connector of the source | |
| 44 | Make `Cameras SpeakerTrack Activate` fail once when the pause ends | After 30 s the macro sends it again and tracking comes back. If it keeps failing: three more tries, then one warning | |
| 45 | Restart the macro while the UI extensions service is not ready (`Panel Save` fails) | A warning; no widget is written; after 60 s the panel is saved | |
| 46 | `resumeTrackingSeconds: 5`, move by hand, then press the D-pad right when the pause ends (while SpeakerTrack switches on) | SpeakerTrack is switched off again before the move and does not take the camera back | |
