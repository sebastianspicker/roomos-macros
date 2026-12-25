# USB Mode Version 2

Read all of the documentation before you install the USB Mode Version 2 macro.

USB Mode Version 2 only works with specific hardware in a specific configuration. The line drawings and setup guides come with Cisco's USB Mode Version 2 package and are not part of this repository.

The macro USB Mode Version 2 is **NOT** supported by Cisco TAC.

If you have any questions, join the community through this link:

https://eurl.io/#L6Rcn39Rn

## What it does

A lecturer connects their laptop and taps "Meeting on my laptop" ("Meeting am Laptop"). The room camera and the room microphones then arrive in Zoom, Teams or any other app on the laptop as a USB camera and a USB microphone, and the laptop picture fills the screen of the room. "End laptop mode" ("Laptop-Modus beenden") puts the settings of the room back. The code and the log call this USB mode.

## What you need

- An HDMI-to-USB converter between a video output of the codec and the laptop. The wiring, the setup and the [device test](../../docs/usb-mode-device-test.md) of this repository are written for the **Room 55 Single with an INOGENI 4KX-PLUS** on output 2.
- RoomOS 11.28 or later. Cisco's release notes for RoomOS 26 list the Room 55, Room Kit, Room Kit Plus and Room 70 with RoomOS 11 only.
- `Video Monitors` set by hand, `Single` on a Room 55 Single. With `Auto` the macro switches itself off with an alert.
- `Video Presentation DefaultSource` set to the HDMI input of the laptop.

| Codec | State |
|---|---|
| Room 55 | Documented here, tested on the simulator |
| Room Kit, Codec Plus, Room 55D, Room 70D and 70S; Codec Pro, Room 70D G2 and 70S G2, Room Panorama and 70 Panorama; SX80, MX700, MX800 | The macro has settings for them, taken over from Cisco's version 2-2-12. Tested on the simulator only; the wiring is in Cisco's package |
| Desk Pro, Room Kit Mini, Room USB | They have a USB connection of their own, the macro stays off |
| SX10, SX20, DX70, DX80, MX200 G2, MX300 G2, Board 55 to 85 | Not supported, the macro stays off |

## Install

1. Set up the codec as above and wire the converter ([drawing of the connections](../../docs/usb-mode-device-test.md)). Note the settings of step 0.1 of the device test, so you can put them back.
2. In the Macro Editor, create a macro named `USB_Mode_Version_2` with the content of `dist/USB_Mode_Version_2.js`, adjust the settings at the top, save it and switch it on.
3. The first start takes about 10 seconds and shows an alert. The macro then saves the settings of the room in `USB_Mode_Storage` and shows its button.
4. Go through the [device test](../../docs/usb-mode-device-test.md).

Before you stop the macro, end laptop mode: see [Stopping or removing a macro](../../README.md#stopping-or-removing-a-macro).

## Configuration

At the top of the macro.

| Setting | Default | Meaning |
|---|---|---|
| `language` | `'auto'` | `'auto'` follows the language of the device (German gives German, anything else English). `'en'` or `'de'` forces one |
| `welcomePrompt.enabled`, `.duration` | `true`, `15` | The message at the start that says which camera, microphone and speaker to choose, and how many seconds it stays |
| `missingSourcePrompt.duration` | `20` | Seconds the alert "No HDMI signal" stays |
| `sourceLossGracePeriod` | `10` | Seconds the macro waits for a lost HDMI signal (a laptop that wakes up or changes its screens) before laptop mode ends. `0` ends it at once |
| `pinProtection.enabled`, `.pin`, `.promptDuration` | `false`, `'0000'`, `30` | Ask for a PIN of 4 to 8 digits before laptop mode starts. Write the PIN in quotes and choose your own: `0000` is public, and the log warns about it. After 5 wrong entries the button is locked for 60 seconds, then longer each time, up to 15 minutes |
| `hideCustomPanels.inUsbMode` | `'all'` | Buttons of other macros that are hidden in laptop mode: `'all'`, or a list of panel IDs |
| `hideCustomPanels.inDefaultMode` | `[]` | Panel IDs that are hidden while laptop mode is off |
| `screenShareMode` | `'standard'` | `'standard'` shows the input of `Video Presentation DefaultSource`, `'auto'` the input that has a picture already |
| `continuousShare` | `false` | `true` keeps the laptop picture on the screen after laptop mode has ended |
| `sx80_Mx700_800_selfviewOutput` | `'Third'` | SX80, MX700 and MX800 only: the monitor role that carries the camera picture, `'Second'` or `'Third'` |
| `touchAvatarCorrection` | `true` | In a room with `Video Monitors: Single`: gives output 2 the role `First` and the offset 0 while laptop mode is off, so that the avatar on the touch panel appears on the correct screen. `false` leaves both alone |
| `captureOutputResolution` | `''` | Resolution of the output to the converter in laptop mode, for example `'1920_1080_60'`. Set it when the picture flickers or the converter locks to 4K. Empty leaves the output alone |

The texts are in the same block (`texts`), in English and German. A deploy keeps the block of the device, so a room keeps the names it has until you change them there or deploy once with `--fresh-config USB_Mode_Version_2`.

## Storage and migration

The macro keeps its data, the stored state and the saved defaults, in its own macro `USB_Mode_Storage`. It creates that macro on the first start. Earlier versions used the shared macro `Memory_Storage`, which Join Zoom also uses. On the first start of this version, the macro copies the USB Mode entry from `Memory_Storage` into `USB_Mode_Storage`, but only if `USB_Mode_Storage` has no entry yet. It never changes or cleans up `Memory_Storage` itself; you can delete the USB Mode entry there by hand later. If `Memory_Storage` cannot be read, the macro logs a warning and starts like a fresh install.

## Cisco's native "Call from laptop"

Where it works for the room, Cisco's own "Call from laptop" (Video > Output > HDMI > Passthrough > Allowed: True) is the preferred option. See [docs/usb-mode-device-test.md](../../docs/usb-mode-device-test.md), Part A. It uses the same converter and outputs, so the USB Mode macro stays idle while it is enabled: both panels are hidden and nothing is changed. If you switch it on while USB mode is running, USB mode ends and the settings are restored. After you switch it off again, restart the macros to use USB mode.

## State on the message bus

USB mode publishes its state as a message (`Message Send`, topic `usb-mode/state`, data `{ active: true }` or `{ active: false }`). It does so when it starts and whenever it is switched on or off, and it answers a query for that topic. Other macros of this collection, e.g. [Room_Reset](../room-reset/README.md), use it to leave the room alone while USB mode is on. Nothing else changes. A device or macro that does not listen is not affected. If a message cannot be sent, the macro logs a warning and USB mode carries on.

USB mode also listens for the privacy state of [Soft_Mute](../soft-mute/README.md) (topic `privacy/state`, asked for once at the start). While privacy mode is on, the button shows the alert `privacyActiveTitle` / `privacyActiveText` and USB mode stays off: it would otherwise store privacy's muted microphones and Do Not Disturb as the room defaults and put them back after USB mode. Without Soft_Mute nothing changes.

USB mode does not start while a call runs, rings or is being dialled. The button then shows the alert `callActiveTitle` / `callActiveText`: USB mode unmutes the microphones and presents the laptop, and both would go into the call.

If the device cannot show the camera picture on the capture output (two tries), USB mode ends with the alert `usbFailedTitle` / `usbFailedText`, because the laptop would get no picture.

## Diagnostics macro

`dist/USB_Mode_Diagnostics.js` is a separate, read-only macro for the device test ([docs/usb-mode-device-test.md](../../docs/usb-mode-device-test.md)). It changes nothing. It logs lines that start with `[diag]`:

- configuration and status reads, each with a timeout;
- PASS/WARN checks with one `Summary` line;
- the macro runtime status;
- the keys of the storage macros, never their values;
- events, for a limited time (`eventMinutes`, `maxEventsPerKind`).

It is not built from `macros/usb-mode/`. Its source is `macros/usb-diagnostics/`, which uses the library `macros/shared/probe.js` that `Collection_Probe` uses too. You don't need it for normal operation.

## Development (optional, not needed on the device)

The macro source lives in `macros/usb-mode/` as small ES modules:

```
config.js, constants.js            the configuration and texts, shared constants
profiles.js, state.js              platform profiles and settings, runtime state
xapiUtils.js, i18n.js, storage.js  xAPI helpers, texts, USB_Mode_Storage
ui.js                              panels, alerts and prompts
usbMode.js, sourceLoss.js          enabling/disabling USB mode, HDMI dropouts
lifecycle.js, main.js              start-up and first time setup, entry point and events
```

`npm run build` bundles them into `dist/USB_Mode_Version_2.js`. That generated file is the one you deploy to the device; don't edit it by hand in this repository. The tests run it offline in Node 22.15+ against a mocked xapi. The simulator needs `module.registerHooks`, which Node has since 22.15.

```
npm ci
npm run build
npm run check     # ESLint + tests; the tests first check that the build is up to date
```

The tests fail when `dist/USB_Mode_Version_2.js` is stale, so run `npm run build` after you change `macros/usb-mode/`.

`npm run hooks` (once per clone) makes `.githooks/pre-commit` run `npm run check` before every commit.

The macro's own log output is hidden during tests. Set `USB_MODE_DEBUG=1` to see it.

`test/usb-mode/parity.test.js` compares the device configuration that the current macro produces with the original 2-2-12 version (`test/usb-mode/fixtures`), for every supported codec profile.
