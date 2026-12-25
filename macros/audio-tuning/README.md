# Audio_Tuning

A touch panel for the audio settings of a Cisco device. It covers:

- default and ring volume
- the levels of the microphones, inputs and outputs per connector
- noise reduction and dereverberation per microphone, noise removal, and music mode (in a call)
- the equalizer of a connector, and an optional equalizer editor (bass, presence, treble)
- looks of the administrator and of the users
- a reset to the values of the first start, and an optional reset when the device goes into standby

Every setting is found on the device (`xapi.doc`), so the panel shows what the device has. Risky settings are offered only with a PIN, and every change to them asks for it. English and German texts.

It does for audio what [Image_Tuning](../image-tuning/README.md) does for the camera image and uses the same engine (`macros/shared/tuningState.js`).

Requires RoomOS 11.28+. Not supported by Cisco TAC.

## Install

1. Build or take `dist/Audio_Tuning.js`.
2. In the Macro Editor of the device, create a macro with the name `Audio_Tuning` and paste the content of the file.
3. Edit the configuration block at the top, right below the banner (optional). Save and enable the macro.

The macro creates its storage macro `Audio_Tuning_Storage` and the panel `prjAUD_panel` itself.

## What the panel shows

The button "Audio" (in the control panel by default) opens up to five pages. A page without rows is left out.

- "Output" / "Ausgabe": default volume, ring volume, line out and HDMI out levels. With a PIN: ultrasound maximum, internal speaker, line out on/off.
- "Microphones" / "Mikrofone": level, noise reduction and dereverberation per microphone, USB microphone level, microphone mode (Desk series: Focused / Wide), noise removal, music mode. With a PIN: microphone on/off, echo control, phantom power, automatic gain and the noise removal mode.
- "Inputs" / "Eingänge": HDMI input levels. With a PIN: HDMI input on/off and the USB-C input level.
- "Equalizer": the bands of the equalizer editor (when it is on), then equalizer on/off and equalizer number per microphone and line out. Only Codec Pro, Codec EQ, Room 70 G2 and Panorama have them; a Room 55 has no equalizer page.
- "My settings" / "Eigene Werte": one row per look of the administrator ("Apply"), one row per user look ("Memory 1" with "Apply" and "Save"), "Original values" with "Reset", and a status line.

A connector row is named after its connector, "Microphone 2: Level" / "Mikrofon 2: Pegel", or after its name in `connectorNames`. The default names stay within 30 characters. The rows follow the order of `settings`. A setting with connectors has one row per connector, in the order of the connectors. A risky row shows the text "(PIN)" in front of its widget. A page has at most 20 rows. More are left out with a warning (choose fewer settings or connectors).

A spinner (a level or a choice) steps the value on a press. A range up to 40 steps by 1 (a dB level of 0 to 24 or -24 to 0, an equalizer number). A wider range steps by a twentieth of the range (volumes 0 to 100 by 5, a microphone level of 0 to 70 by 4). A choice steps to the next or previous value of the device (Focused / Wide, Off / On / UltrasoundOnly). A level with a unit shows it ("14 dB"). A press beyond the limit writes nothing. A toggle holds an On / Off setting.

Writes run one at a time. A path that is still waiting gets the newer value in its place, so quick presses end in few writes and the last value wins. A failed write is logged with the path and the value. The value is read again and shown, and the status line says "A value could not be set".

Values changed elsewhere are read again when a page of the panel opens (`PageOpened`) or the panel button is tapped (`Panel Clicked`). The panel is saved only when its XML changed (the hash is kept in the storage), and never while one of its pages is open.

## Settings

| Key | Path (RoomOS 11.5 API reference) | Page | Risky |
|---|---|---|---|
| `DefaultVolume` | `Audio DefaultVolume` | Output | |
| `RingVolume` | `Audio SoundsAndAlerts RingVolume` | Output | |
| `LineLevel` | `Audio Output Line [n] Level` (dB) | Output | |
| `OutputHdmiLevel` | `Audio Output HDMI [n] Level` (dB) | Output | |
| `MicLevel` | `Audio Input Microphone [n] Level` (dB) | Microphones | |
| `MicNoiseReduction` | `Audio Input Microphone [n] EchoControl NoiseReduction` | Microphones | |
| `MicDereverberation` | `Audio Input Microphone [n] EchoControl Dereverberation` | Microphones | |
| `UsbMicLevel` | `Audio Input USBMicrophone [n] Level` (dB) | Microphones | |
| `MicrophoneMode` | `Audio Input MicrophoneMode` | Microphones | |
| `NoiseRemoval` | `Status Audio Microphones NoiseRemoval`, `Audio Microphones NoiseRemoval Activate` / `Deactivate` | Microphones | |
| `MusicMode` | `Status Audio Microphones MusicMode`, `Audio Microphones MusicMode Start` / `Stop` | Microphones | |
| `HdmiLevel` | `Audio Input HDMI [n] Level` (dB) | Inputs | |
| `MicEqualizerMode`, `MicEqualizerId` | `Audio Input Microphone [n] Equalizer Mode` / `ID` | Equalizer | |
| `LineEqualizerMode`, `LineEqualizerId` | `Audio Output Line [n] Equalizer Mode` / `ID` | Equalizer | |
| `UltrasoundMaxVolume` | `Audio Ultrasound MaxVolume` | Output | yes |
| `InternalSpeakerMode` | `Audio Output InternalSpeaker Mode` | Output | yes |
| `LineMode` | `Audio Output Line [n] Mode` | Output | yes |
| `MicMode` | `Audio Input Microphone [n] Mode` | Microphones | yes |
| `MicEchoControl` | `Audio Input Microphone [n] EchoControl Mode` | Microphones | yes |
| `UsbMicEchoControl` | `Audio Input USBMicrophone [n] EchoControl Mode` | Microphones | yes |
| `PhantomPower` | `Audio Microphones PhantomPower` | Microphones | yes |
| `AGC` | `Audio Microphones AGC` | Microphones | yes |
| `NoiseRemovalMode` | `Audio Microphones NoiseRemoval Mode` | Microphones | yes |
| `HdmiMode` | `Audio Input HDMI [n] Mode` | Inputs | yes |
| `UsbcLevel` | `Audio Input USBC [n] Level` (dB) | Inputs | yes |

A setting is offered when `xapi.doc` gives it a value space. An Integer becomes a spinner, a Literal of exactly On and Off a toggle, and any other Literal a spinner through its values.

A setting with `[n]` is looked for on every connector from 1 to `maxConnectors` on its own, because the ranges differ per setting. On a Room 55, Microphone 2 and 3 have a Level and Microphone 1 to 3 a Mode. The connectors of one setting are asked at the same time, and a connector left out by `connectors` is not asked.

The search stops after 60 seconds with a warning (a device whose `xapi.doc` hangs), and the panel shows what was found so far. If `xapi.doc` doesn't answer at all (an error or a timeout on a path every device has), the macro keeps the panel of an earlier start, logs a warning and looks the settings up again every 5 minutes, at most 12 times. Without `xapi.doc` the macro stops with a warning.

The key of a connector setting in looks and in the storage is `<Key>.<n>`, for example `MicLevel.2`.

Settings_Pro also manages the ultrasound and the USB-C input level. Don't manage them in both macros.

Noise removal is a runtime state, not a configuration. It is read from `Status Audio Microphones NoiseRemoval` (On / Off) and switched with the commands `Activate` and `Deactivate`. It is offered when the status exists and the command is documented. It is hidden while `Configuration Audio Microphones NoiseRemoval Mode` is `Disabled`, and the row comes back when the mode changes. It is part of the baseline, the looks and the reset.

Music mode works only in a call and ends with it, so it isn't part of the baseline, the looks or the reset. Outside a call (`SystemUnit State NumberOfActiveCalls` 0), switching it on writes nothing and the status line says "Only during a call". Switching it off always sends `Stop`. The toggle follows the status, so it goes off when the call ends.

## PIN for the risky settings

A risky setting is offered only when it is listed in `settings` and `pin` is 4 to 8 digits as text. Otherwise it is left out with a warning. The PIN is never logged.

Every change of a risky row asks for the PIN (shared PIN prompt, FeedbackId `prjAUD_pin`). After a right PIN the change is applied (the one step, or the value of the toggle), and further risky changes within `unlockMinutes` need no PIN. A wrong or cancelled PIN changes nothing, and the widget shows the real value again.

The unlock window ends when you leave the panel, one second after the last of its pages closed. Switching between its pages keeps it. It also ends when the device goes to halfwake or standby. A PIN prompt still open then is closed, and its change is not applied. Five wrong entries lock the prompt for 1 minute, doubling up to 15 minutes. The lockout is kept in the storage and survives a restart.

Everyday rows never ask. A look that would change a risky setting asks once for the whole look, and without the PIN nothing of it is written. A look whose risky values are already set writes only its everyday values, without a PIN, so a risky value is never written without one.

Reset and the reset on standby restore only the everyday settings. A risky setting changes only through a change confirmed with the PIN, so it is never undone silently.

## Equalizer editor

Turn it on with `eqEditor: { equalizerId: 1 to 8, sections: [1, 2, 3] }` on devices that document `Command Audio Equalizer Update` (Codec Pro, Codec EQ, Room 70 G2, Panorama). It has three spinners from -12 to 12 dB, step 1:

| Band | Filter | Frequency | Q |
|---|---|---|---|
| Bass | lowshelf | 120 Hz | 0.7 |
| Presence | peaking | 2500 Hz | 1.0 |
| Treble | highshelf | 8000 Hz | 0.7 |

Each step sends `Audio Equalizer Update` with `EqualizerId`, the `Section` of the band, `FilterType`, `Frequency`, `Gain` and `Q` as texts, and `Enabled: 'True'` (`'False'` for a gain of 0). Only the command counts as the write; the value is stored afterwards.

The answer of `Audio Equalizer List` is not documented, so the macro doesn't read the equalizer back. The value of a band is the one it wrote last (`Audio_Tuning_Storage`, key `eq.<equalizer>.<section>`), else 0. A change in the Audio Console isn't seen. The baseline of a band is 0, or its stored value at the first start.

Use an equalizer number that the Audio Console doesn't use, and assign it to the connectors with the rows "EQ number" ("EQ-Nummer") and "Equalizer" (Equalizer ID and Mode).

## Configuration

The options are at the top of the macro. A wrong value falls back to the default, with a warning in the log.

| Option | Default | Meaning |
|---|---|---|
| `location` | `'ControlPanel'` | Where the button is shown: `'HomeScreen'`, `'HomeScreenAndCallControls'`, `'CallControls'`, `'ControlPanel'`, `'Hidden'` |
| `icon` | `'Media'` | Built-in RoomOS icon of the button |
| `settings` | the everyday settings | The settings and their order (keys above). Unknown entries are dropped with a warning. A risky one needs `pin` |
| `pin` | `''` | 4 to 8 digits as text; needed for the risky settings |
| `unlockMinutes` | `5` | Minutes without a new PIN after a right PIN (0 to 60; 0 asks every time) |
| `maxConnectors` | `8` | Connector settings are looked for on the connectors 1 to this (1 to 16) |
| `connectors` | `{ Microphone: [], USBMicrophone: [], HDMI: [], Line: [], OutputHDMI: [], USBC: [] }` | The connector numbers to offer per type (1 to 16, no leading zero), for example `Microphone: [2, 3]`. `[]` = all found. Keep every type in the list, otherwise the deploy tool refuses to update the macro. HDMI is the HDMI input, Line the line out, OutputHDMI the HDMI output, USBC the USB-C input |
| `connectorNames` | `{}` | Names of single connectors (the types of `connectors`): `{ 'Microphone.2': { en: 'Lectern', de: 'Pult' } }` or a text for both languages |
| `eqEditor` | `{ equalizerId: 0, sections: [1, 2, 3] }` | The equalizer editor, see above. 0 = off. The sections are three different numbers from 1 to 6 |
| `looks` | `[]` | Looks of the administrator, at most 6: `{ name: 'Lecture' \| { en, de }, values: { DefaultVolume: 60, 'MicLevel.2': 18, NoiseRemoval: 'On' } }` |
| `userLooks` | `3` | Slots for looks the users save (0 to 6) |
| `resetOnStandby` | `true` | When the device goes into standby, the settings that differ from the baseline go back to it |
| `language` | `'auto'` | `'auto'` follows the device language, `'en'` / `'de'` forces one |
| `texts` | `{ en: {}, de: {} }` | Overrides of single texts: `panelName`, `pageOutput`, `pageMics`, `pageInputs`, `pageEq`, `pageLooks`, `row<Key>` (for example `rowMicLevel`, `rowEqBass`), `rowReset`, `connMicrophone`, `connUSBMicrophone`, `connHDMI`, `connLine`, `connOutputHDMI`, `connUSBC` (use `{connector}`), `pinHint`, `look` (`{n}`), `apply`, `save`, `reset`, `statusSaved` (`{n}`), `statusApplied` (`{name}`), `statusEmpty` (`{n}`), `statusReset`, `statusResetFailed`, `statusSaveFailed` (`{n}`), `statusSetFailed`, `statusUnavailable`, `statusCallOnly`, and the PIN texts (`pinTitle`, ...) |

## Baseline, reset and looks

At every start the macro reads and keeps the value of every setting that has none in the baseline yet (`Audio_Tuning_Storage`, key `baseline`, `{ "device": { "<path>": <value> } }`). Noise removal is kept as `command:NoiseRemoval`, a band as `eq:<equalizer>.<section>`. A kept value is never replaced. A value that can't be read is taken at the next start.

Reset reads the values and writes only the everyday settings that differ from the baseline. It leaves risky settings alone, and noise removal while its mode is Disabled. resetOnStandby does the same when `Status Standby State` becomes `Standby`. If the baseline could not be read from the storage at the start, Reset reads it again first; when that fails too, nothing is written and the status says "Reset failed, the saved values cannot be read" (the reset on standby is skipped). While that mode is Disabled, noise removal gets no baseline either, looks leave it alone, and a saved look holds no value for it.

To recapture the baseline, delete the entry `"baseline"` inside `"Audio_Tuning"` in `Audio_Tuning_Storage` and restart the macro.

Looks of the administrator are checked when they are applied. A key the device doesn't have, or a value that doesn't fit, is skipped with a warning; nothing is clamped. A look without a name or values is skipped at the start. "Apply" reads the values and writes what differs.

For user looks, "Save" keeps the values of every setting except music mode in `looks.u<slot>`. "Apply" writes the settings this device has. An empty slot says so, and a look with none of the settings says "Not available on this device".

## Storage

`Audio_Tuning_Storage`, entry `Audio_Tuning`, holds `baseline`, `looks.u<slot>`, `eq.<equalizer>.<section>`, `pinState` (the lockout of the PIN prompt) and `panelHash.prjAUD_panel`. Without the storage the macro logs an error and still works. The baseline is kept for this run only, the bands in memory, the PIN lockout isn't kept and there are no user looks.

When the device has none of the settings of the configuration, the macro writes an info line, removes a panel of an earlier start and does nothing else.

UNVERIFIED, to check on a device (Collection_Probe Q142 and Q143, and the device tests below):

- A connector setting exists for exactly the connectors whose path is documented, and every setting has its own range (Q142).
- The noise removal status is On / Off and the commands switch it while the mode is not Disabled (Q142, device test 5).
- Music mode cannot be started outside a call (device test 6).
- The answer of `Audio Equalizer List` (Q143) and the string parameters of `Audio Equalizer Update` (device test 9).

The device profiles of the tests (`scripts/simulator/devices/audio.js`, opt-in with `audio: true`) follow the reference. The Room 55 has exactly the settings of its summary (no equalizer, AGC, USB-C, output levels). The Desk Pro has microphone mode, USB microphone, USB-C and HDMI 1. The Codec Pro has eight microphones with 0 to 70 and the equalizer. These are approximations, not dumps of a device.

## Device test

| # | Check | Expected | Result |
|---|---|---|---|
| 1 | Install and enable the macro on the Room 55 | Button "Audio"; pages Output, Microphones, Inputs, My settings (no Equalizer); no warnings | |
| 2 | Compare the values with the web interface (`Audio DefaultVolume`, `Audio Input Microphone 2 Level`, ...) | The same values, levels with "dB" | |
| 3 | Press + and - of the default volume and of a microphone level | 5 and 1 per press; the device follows | |
| 4 | Change a value in the web interface, open the panel | The panel shows the new value | |
| 5 | Noise removal on and off; set `Audio Microphones NoiseRemoval Mode` to Disabled | The status follows; the row disappears while the mode is Disabled | |
| 6 | Music mode outside a call, then in a call, then end the call | Outside: "Only during a call", nothing changes; in the call it switches on; after the call it is off | |
| 6a | With `pin`: enter the PIN, close the panel, wait a second and change a risky row again | The PIN is asked again; switching between the pages of the panel does not ask | |
| 7 | With `pin` and `MicMode` in `settings`: switch a microphone off, enter a wrong PIN, then the right one | Wrong: nothing changes and the toggle shows the real value; right: the microphone goes off; within 5 minutes no new PIN | |
| 8 | Save Memory 1, change values, apply it; change values, Reset; change values, go to standby | The values come back each time; without changes nothing is written | |
| 9 | Codec Pro with `eqEditor`: press Bass + and assign the equalizer to a microphone | The sound changes; note whether `Audio Equalizer Update` accepts the texts | |
| 10 | Device language German | Button "Audio", pages "Ausgabe", "Mikrofone", "Eingänge", "Eigene Werte" | |
| 11 | Start the macro right after a device reboot, while the panel cannot be saved yet | The log says the panel could not be installed; about a minute later the button "Audio" appears | |
| 12 | Open the panel with its button | The values are read once (one read warning per unreadable setting, not two) | |
