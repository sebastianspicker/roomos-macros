# Image_Tuning

A touch panel for the camera image settings of a Cisco device. It has spinners for saturation, exposure, brightness, white balance and gamma, with an Auto toggle next to every setting that has an automatic mode. It also offers backlight compensation, black and white, looks of the administrator and of the users, a reset to the values of the first start, and an optional reset when the device goes into standby. Every setting is found on the device (`xapi.doc`), so the panel shows what the camera has. It handles one or more cameras. English and German texts.

A rewrite of the "Instacam" sample from [CiscoDevNet/roomdevices-macros-samples](https://github.com/CiscoDevNet/roomdevices-macros-samples) (MIT License, Copyright (c) 2018 Cisco Systems). The licence text is in the banner of the macro.

Requires RoomOS 11.28+. Not supported by Cisco TAC.

## Differences to the upstream sample

| Upstream | Image_Tuning |
|---|---|
| Fixed paths (`Cameras Camera ColorSaturation Level` and similar) that exist only on some devices | Every path is looked up in the documentation of the device (with and without the camera index, `DefaultLevel`, `Level` or the bare name). A setting the camera doesn't have is left out |
| One camera | Every connected camera (or the ones in `cameras`), with a camera selector |
| Sliders that wrote every move | Spinners: one step per press. Writes run one at a time, and quick presses are merged |
| No automatic modes | An Auto toggle next to every setting with an Auto/Manual `Mode`. A press of the spinner switches to Manual first |
| No way back | The values of the first start are kept as the baseline, with a Reset button and an optional reset on standby |
| No presets | Looks of the administrator (`looks`) and looks the users save on the panel |

## Install

1. Build or take `dist/Image_Tuning.js`.
2. In the Macro Editor of the device, create a macro with the name `Image_Tuning` and paste the content of the file.
3. Edit the configuration block at the top, right below the banner (optional). Save and enable the macro.

The macro creates its storage macro `Image_Tuning_Storage` and the panel `prjIMG_panel` itself.

## What the panel shows

The button "Image" / "Bild" (in the control panel by default) opens two pages:

- Page "Image" / "Bild":
  - the camera selector, only with more than one camera. The first camera is selected at the start, and a selection reads the values of that camera again.
  - one row per level setting (`ColorSaturation`, `ExposureCompensation`, `Brightness`, `Whitebalance`, `Gamma`, in the order of `settings`). Each has a spinner with the value, and "Auto" with a toggle where the setting has a Mode with Auto and Manual.
  - "Backlight compensation" / "Gegenlichtausgleich": a toggle.
  - "Black and white" / "Schwarzweiß": a toggle, only where `ColorSaturation` is a number range.
- Page "My settings" / "Eigene Werte": one row per look of the administrator ("Apply"), one row per user look ("Memory 1" with "Apply" and "Save"), "Reset", and a status line ("Memory 2 saved", "Reset done", ...).

The rows are the same for every camera. While another camera is selected, a setting that only one of the cameras has shows nothing (its toggles off), and a press does nothing there.

A spinner press steps the value by 1 for a range of up to 40 (the saturation -20 to 20 steps by 1), otherwise by a twentieth of the range (0 to 100 steps by 5). A list of values steps to the next or previous value. A press beyond the limit writes nothing. The value changes at once in the macro and on the widget, and the write follows. Writes run one at a time, and a path that is still waiting gets the newer value in its place, so quick presses end in few writes and the last value wins.

While the Mode is Auto, a press of the spinner writes `Mode Manual` first and then the Level, and the Auto toggle goes off. Switching the toggle on writes `Mode Auto`.

A failed write is logged with the path and the value, which are not secret. The value is read again, the widget shows it, and the status line says "A value could not be set".

Values changed elsewhere (web interface, another macro) are read again when a page of the panel opens (`PageOpened`) or the panel button is tapped (`Panel Clicked`).

The panel is saved only when its XML changed (the hash is kept in the storage). It is never saved while one of its pages is open, because saving can close the page on the device. The save waits until the page is closed.

## Configuration

The options are at the top of the macro. Edits on the device take effect when you save it. A wrong value falls back to the default, with a warning in the log.

| Option | Default | Meaning |
|---|---|---|
| `location` | `'ControlPanel'` | Where the button is shown: `'HomeScreen'`, `'HomeScreenAndCallControls'`, `'CallControls'`, `'ControlPanel'`, `'Hidden'` |
| `icon` | `'Lightbulb'` | Built-in RoomOS icon of the button |
| `settings` | all six | The settings on the panel and their order: `'ColorSaturation'`, `'ExposureCompensation'`, `'Brightness'`, `'Whitebalance'`, `'Gamma'`, `'Backlight'`. Unknown entries are dropped with a warning. An empty list means all |
| `cameras` | `[]` | The camera ids to tune, for example `['1', '2']`. `[]` = every connected camera. A camera that is not connected is skipped with a warning |
| `paths` | `{}` | Paths that replace the ones the macro finds, per setting. `{n}` is the camera id, for example `{ Brightness: 'Cameras Camera {n} Brightness DefaultLevel' }`. The device must document the path (a value space). Otherwise the setting is skipped with a warning, and the macro doesn't fall back to the paths it would find. With more than one camera, a path without `{n}` belongs to the camera of its index (`Cameras Camera 2 ...`), or to the first camera when it has no index. The other cameras use the paths found on the device (one warning). A path that ends in `DefaultLevel` or `Level` finds its Mode as well |
| `looks` | `[]` | Looks of the administrator, at most 6: `{ name: 'Bright' \| { en, de }, values: { Brightness: 24, Gamma: 'Auto', Backlight: 'On' } }`, see "My settings" |
| `userLooks` | `3` | Slots for looks the users save (0 to 6) |
| `resetOnStandby` | `true` | When the device goes into standby, every camera that differs from its baseline goes back to it |
| `language` | `'auto'` | `'auto'` follows the device language: German for German, English otherwise. `'en'` / `'de'` forces one |
| `texts` | `{ en: {}, de: {} }` | Overrides of single texts: `panelName`, `pageImage`, `pageLooks`, `rowCamera`, `rowColorSaturation`, `rowExposureCompensation`, `rowBrightness`, `rowWhitebalance`, `rowGamma`, `rowBacklight`, `rowBw`, `rowReset`, `camera` (uses `{id}`), `auto`, `look` (uses `{n}`), `apply`, `save`, `reset`, `statusSaved` (`{n}`), `statusApplied` (`{name}`), `statusEmpty` (`{n}`), `statusReset`, `statusResetFailed`, `statusSaveFailed` (`{n}`), `statusSetFailed`, `statusUnavailable` |

## How the paths are found

For every camera and setting, the macro asks `xapi.doc` for the value space of these paths and takes the first one that fits:

1. `Cameras Camera <n> <setting> DefaultLevel` (the Room series names the brightness this way: `Brightness DefaultLevel`)
2. `Cameras Camera <n> <setting> Level` (for example `Whitebalance Level`, `Gamma Level`)
3. `Cameras Camera <n> <setting>`
4. to 6. the same three without the index, only with exactly one camera (the Desk series uses `Cameras Camera ColorSaturation Level` and `Cameras Camera ExposureCompensation Level`)

A level fits with an Integer value space, or a Literal one with at least two values. Backlight tries `Backlight DefaultMode`, `Backlight Mode` and `Backlight` (with the index, then without) and needs a Literal with `On` and `Off`. Next to a level, `<path without DefaultLevel or Level> Mode` counts as its Mode when it is a Literal with `Auto` and `Manual`.

A camera without any setting is left out. When cameras are connected but none has a setting, the macro writes an info line, removes a panel of an earlier start and does nothing else.

The cameras are the entries of `Status Cameras Camera` with `Connected: True`, the same discovery as Camera_Control. Where that can't be read, the device counts as one with camera 1 (a warning), so a device that documents the paths without an index still works.

When the status lists no connected camera (or none of `cameras`), a panel of an earlier start stays. The macro logs a warning and looks again every 5 minutes, at most 12 times. It goes on with the normal start as soon as a camera with settings is connected. When `xapi.doc` doesn't answer (an error or a timeout), the panel of an earlier start is kept too, a warning is logged, and the cameras are looked up again the same way. Without `xapi.doc` the macro stops with a warning. A camera that is connected later, for example one that was switched off at the start, gets its rows within a few seconds.

UNVERIFIED, to check on a device (Collection_Probe Q38 to Q45 and Q141, and the device tests below):

- A setting that is documented without the camera index (`Cameras Camera ExposureCompensation` on a Desk Pro) is also the path to get and set (device test 13).
- A level is named `DefaultLevel`, `Level` or not suffixed, as listed above. `Backlight DefaultMode` is a Literal with `On` and `Off` (Q141, device test 6).
- The Mode decides whether the Level has an effect. With `Auto` the camera chooses, and a Level is kept but not used (device test 5).
- A Spinner sends `clicked` with `increment` or `decrement` (device tests 3 and 15).

The device profiles of the tests (`scripts/simulator/devices/common.js`) give the Room-series cameras `Brightness DefaultLevel`, `Whitebalance Level` and `Gamma Level`, each with its Mode, and `Backlight DefaultMode`. They give the Desk Pro and Board Pro `ColorSaturation Level` (-20 to 20, as in the Instacam sample) and `ExposureCompensation Level` (-3 to 3) without an index. These are approximations, not dumps of a device.

## Baseline and reset

At every start, after the memory of black and white is loaded, the macro reads the value of every path (Level, Mode, Backlight) of every camera that has no value in the baseline yet, and keeps it in `Image_Tuning_Storage` (key `baseline`, `{ "<camera id>": { "<path>": <value> } }`). A value that is kept already is never replaced. A value that can't be read is taken at the next start. While black and white is on (its memory exists) and the saturation has no baseline yet, the remembered saturation becomes the baseline, not the minimum. A baseline that can't be stored is logged and used for this run.

Reset (page "My settings") reads the values of the selected camera and writes what differs from its baseline. A setting whose baseline Mode is Manual gets `Mode Manual` and then the Level. One whose baseline Mode is Auto gets the Level and then `Mode Auto`. Reset also drops the memory of black and white. If the baseline could not be read from the storage at the start, Reset reads it again first; when that fails too, nothing is written and the status says "Reset failed, the saved values cannot be read" (the reset on standby is skipped).

With resetOnStandby, every camera is read and reset the same way when `Status Standby State` becomes `Standby`. Nothing is written when nothing differs.

To recapture the baseline (for example after a new camera or after the room got new default values), set the camera as wanted, then delete the entry `"baseline"` inside `"Image_Tuning"` in the macro `Image_Tuning_Storage` (Macro Editor). Save it and restart the macro (or the macro runtime). The current values become the new baseline. Deleting the whole entry `"Image_Tuning"` also forgets the user looks, black and white and the hash of the panel, so the panel is saved once more.

## Black and white

Switching black and white on keeps the current saturation (`Image_Tuning_Storage`, key `bw.<camera id>`) and writes the minimum of the range (-20 on a Desk Pro).

Switching it off writes the kept saturation back. Without one, it writes the baseline, and where that is the minimum too, the middle of the range (0 on a Desk Pro). The memory is then dropped.

The toggle is on exactly when the saturation is the minimum, also when it was set elsewhere. A press of the saturation spinner, a look with a saturation or a reset ends black and white and drops the kept value. The kept value survives a restart of the macro.

## Looks

### Looks of the administrator

`looks` holds at most 6; more are cut with a warning. A level is a number of the range or a value of the list. `'Auto'` switches the Mode to Auto, only where the setting has a Mode. `Backlight` is `'On'` or `'Off'`.

At the start every value is checked against the value spaces of every camera. An unknown key, a camera without the setting, or a value that doesn't fit is skipped with a warning; nothing is clamped. A look without a name or without values is skipped. "Apply" reads the values of the selected camera and writes what differs. A level that is not Auto gets `Mode Manual` first.

### User looks

There are `userLooks` slots, 0 to 6. "Save" keeps the values of the selected camera (a level, `'Auto'` where the Mode is Auto, Backlight) in `Image_Tuning_Storage`, key `looks.u<slot>`. "Apply" writes only the settings the selected camera has, since the look may come from another camera. An empty slot shows "Memory 2 is empty". A look (of the administrator or a user) with none of the settings of the selected camera writes nothing and shows "Not available for this camera".

Apply, Save and Reset use the camera that was selected when the button was tapped, also when another camera is selected while the values are read.

## Storage

`Image_Tuning_Storage`, entry `Image_Tuning`:

| Key | Content |
|---|---|
| `baseline` | `{ "<camera id>": { "<path>": <value> } }`, the values of the first start |
| `bw.<camera id>` | The saturation before black and white (`null` when there is none) |
| `looks.u<slot>` | A user look: `{ "<setting>": <value> }` |
| `panelHash.prjIMG_panel` | The hash of the saved panel |

If the storage can't be created, the macro logs an error and still works. The baseline is kept for this run only, black and white is kept in memory, and the user looks are left out. The panel is then saved only when it is missing.

## Device test

Room 55 (one camera):

| # | Check | Expected | Result |
|---|---|---|---|
| 1 | Install and enable the macro | Button "Image" in the control panel; page "Image" with Brightness, White balance and Gamma (each with Auto) and Backlight compensation; page "My settings" with Look 1 to 3 and Reset; no warnings in the log | |
| 2 | Compare the values on the panel with `Configuration Cameras Camera 1 ...` in the web interface (`Brightness DefaultLevel`, `Whitebalance Level`, `Gamma Level`, `Backlight DefaultMode`) | The same values | |
| 3 | Press + and - of a spinner several times | One step per press; note in the log whether the spinner sends `clicked` with `increment` / `decrement` | |
| 4 | Brightness on Auto, press + | The Auto toggle goes off, `Brightness Mode` becomes Manual, then the Level changes; the picture follows | |
| 5 | Set a Level while the Mode is Auto (web interface), then switch Auto off | With Auto the Level has no visible effect; with Manual it has | |
| 6 | Switch Backlight compensation on and off; read the value space of `Configuration Cameras Camera 1 Backlight DefaultMode` | The picture changes against a bright window; the value space is On / Off | |
| 7 | Change a value in the web interface, then open the panel | The panel shows the new value | |
| 8 | Save Memory 1, change some values, apply Memory 1 | The values of Memory 1 come back; the status line says so | |
| 9 | Change values, tap Reset | The values of the first start come back (Manual settings: Mode first, Auto settings: Level first) | |
| 10 | Change values, let the device go to standby | The values of the first start come back; without changes nothing is written | |
| 11 | Restart the macro after changing values | The baseline in `Image_Tuning_Storage` is unchanged | |
| 12 | Device language German | Button "Bild", pages "Bild" and "Eigene Werte" | |

Desk Pro or Board Pro (camera documented without an index):

| # | Check | Expected | Result |
|---|---|---|---|
| 13 | Open the panel, press the spinners of Colour and Exposure | The values change on `Cameras Camera ColorSaturation Level` and `Cameras Camera ExposureCompensation Level` (paths without an index); the picture follows | |
| 14 | Black and white on, restart the macro, black and white off | The picture goes grey; after the restart the old saturation comes back | |

Every device:

| # | Check | Expected | Result |
|---|---|---|---|
| 15 | Hold a spinner button | Note whether a long press sends repeated `clicked` events (each one is one step) | |
| 16 | Codec with two cameras: select Camera 2, press a spinner | The values of camera 2 are shown and changed; camera 1 is not touched | |
| 17 | `looks` with a value outside the range | A warning at the start; Apply leaves that setting out | |
| 18 | Start the macro right after a device reboot, while the panel cannot be saved yet | The log says the panel could not be installed; about a minute later the button "Image" appears | |
| 19 | Open the panel with its button | The values are read once (one read warning per unreadable setting, not two) | |
