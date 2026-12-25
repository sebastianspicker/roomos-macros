<h1><img src="docs/assets/header.svg" width="100%" alt="roomos-macros: Macros for Cisco RoomOS devices in lecture rooms"></h1>

> **Archived proof of concept.** This repository is no longer maintained and is provided "as is", without warranty or support. This project shows that the Cisco RoomOS device already in a lecture room can serve hybrid teaching with open-source macros: USB mode for the lecturer's laptop, Zoom and SIP join, call restrictions, room reset and monitoring, instead of a commercial media-control system. **Alternatives:** [Cisco RoomOS macro gallery](https://roomos.cisco.com/macros), [Zoom on Cisco Board, Desk and Room Series](https://help.webex.com/en-us/article/zai3j4), [CiscoDevNet/roomdevices-macros-samples](https://github.com/CiscoDevNet/roomdevices-macros-samples). See [Alternatives](#alternatives).

Macros for Cisco RoomOS video devices, written for hybrid teaching in university lecture rooms.

> _Claude was used to polish and proof-read the code and documentation of this repository._

<details>
<summary>Status and limitations</summary>

**Project status: archived proof of concept.** This project shows that the Cisco RoomOS device already
in a lecture room can serve hybrid teaching with open-source macros, instead of a commercial media-control system. It
is no longer maintained and is provided "as is". Review and test it before reuse; you are responsible for adapting it
to your room. Developed independently alongside my main professional work. Every macro has offline simulator coverage
(about 3,000 tests in all), but none has run on a real device: the Room 55 device tests in
[docs/usb-mode-device-test.md](docs/usb-mode-device-test.md) and [docs/collection-probe.md](docs/collection-probe.md)
were never carried out. The repository started as the QuickJS fix for the Join Zoom 4-1-1 suite; that fix is kept in
[macros/join-zoom/legacy/](macros/join-zoom/legacy/).

**Disclaimer.** Simulator tests do not establish device compatibility or dependable
lecture-room operation. Install only the macros you need, retain room-configuration backups
and complete the documented device checks before relying on them during teaching. You are
responsible for device changes and operations. Read [the known issues](docs/known-issues.md)
before installing.

</details>

The centrepiece is USB Mode. It turns a Cisco Room 55 with an INOGENI 4KX-PLUS converter into a USB camera and microphone
for the lecturer's laptop, so a Zoom or Teams meeting on the laptop uses the room's camera and microphones. Around it are
21 smaller macros for joining calls, running the room, resetting it after a lecture and reporting problems. Everything
on the touch panel is available in English and German.

<img src="docs/assets/home-screen.svg" width="100%" alt="Drawing of the home screen with the buttons Meeting on my laptop, Join Zoom, Mic is on, Camera and Request help">

_Buttons on the home screen of a room, as a drawing. Colour shows a state, and the button changes its name with it._

The development and installation path separates offline checks from room validation:

```mermaid
flowchart LR
    A[Macro sources and shared modules] --> B[Versioned single-file bundles]
    B --> C[Offline simulator and contract checks]
    C --> D[Admin selects and configures macros]
    D --> E[Validate on the actual room device]
```

## The macros

Each macro is a single file in [`dist/`](dist/) that you paste into the Macro Editor of the device. Its README lists the
settings and ends with a test sheet for the real device.

### USB mode

| &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | Macro | What it does |
| --- | --- | --- |
| <img src="docs/assets/pictograms/usb-mode.svg" width="32" height="32" alt=""> | [USB_Mode_Version_2](macros/usb-mode/README.md) | Lends the room's camera and microphones to a laptop over USB, through an INOGENI 4KX-PLUS. Made and documented for the Room 55. |
| <img src="docs/assets/pictograms/usb-diagnostics.svg" width="32" height="32" alt=""> | [USB_Mode_Diagnostics](macros/usb-mode/README.md) | Read-only checks for the [USB Mode device test](docs/usb-mode-device-test.md). |

### Calls

| &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | Macro | What it does |
| --- | --- | --- |
| <img src="docs/assets/pictograms/join-zoom.svg" width="32" height="32" alt=""> | [Join_Zoom](macros/join-zoom/README.md) | Join a Zoom meeting from the touch panel with meeting ID, passcode and host key. Zoom's DTMF controls on a panel during the call, and an optional personal room. Replaces the Join Zoom 4-1-1 suite. |
| <img src="docs/assets/pictograms/sip-join.svg" width="32" height="32" alt=""> | [SIP_Join](macros/sip-join/README.md) | Join a SIP conference such as DFNconf or Pexip: choose the provider, enter the meeting number and PIN. Favourite buttons for standing meetings. |
| <img src="docs/assets/pictograms/call-guard.svg" width="32" height="32" alt=""> | [Call_Guard](macros/call-guard/README.md) | Allows outgoing calls only to listed domains and numbers and hangs up anything else. Emergency numbers always go through. A PIN unlocks all calls for a while. |
| <img src="docs/assets/pictograms/call-feedback.svg" width="32" height="32" alt=""> | [Call_Feedback](macros/call-feedback/README.md) | After a call, asks for a rating of audio and video from 1 to 5 and sends it to a webhook, Webex or Teams. |

### Room and touch panel

| &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | Macro | What it does |
| --- | --- | --- |
| <img src="docs/assets/pictograms/room-control.svg" width="32" height="32" alt=""> | [Room_Control](macros/room-control/README.md) | A room panel for volume, selfview, standby, SpeakerTrack and scenes, including lecture scenes. |
| <img src="docs/assets/pictograms/camera-control.svg" width="32" height="32" alt=""> | [Camera_Control](macros/camera-control/README.md) | Camera presets, pan, tilt and zoom, choice of camera, and an optional combined picture of two cameras. |
| <img src="docs/assets/pictograms/image-tuning.svg" width="32" height="32" alt=""> | [Image_Tuning](macros/image-tuning/README.md) | Camera image settings such as saturation, exposure, brightness, white balance and backlight, with saved looks and a reset. |
| <img src="docs/assets/pictograms/audio-tuning.svg" width="32" height="32" alt=""> | [Audio_Tuning](macros/audio-tuning/README.md) | Levels, noise reduction, equalizer and more, with saved looks and a reset. Risky settings sit behind a PIN. |
| <img src="docs/assets/pictograms/soft-mute.svg" width="32" height="32" alt=""> | [Soft_Mute](macros/soft-mute/README.md) | A mute button that also works outside calls, with an optional privacy mode. |
| <img src="docs/assets/pictograms/language-selector.svg" width="32" height="32" alt=""> | [Language_Selector](macros/language-selector/README.md) | Switches the language of the touch panel, and back to a default after the meeting. |
| <img src="docs/assets/pictograms/quick-help.svg" width="32" height="32" alt=""> | [Quick_Help](macros/quick-help/README.md) | A room guide on the touch panel: short help pages in English and German. |

### After the lecture

| &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | Macro | What it does |
| --- | --- | --- |
| <img src="docs/assets/pictograms/room-reset.svg" width="32" height="32" alt=""> | [Room_Reset](macros/room-reset/README.md) | Puts the room back to its defaults after use. Never during a call, USB mode or privacy mode. |
| <img src="docs/assets/pictograms/meeting-end-warning.svg" width="32" height="32" alt=""> | [Meeting_End_Warning](macros/meeting-end-warning/README.md) | Warns before the booking ends and can offer to end the call. |
| <img src="docs/assets/pictograms/scheduler.svg" width="32" height="32" alt=""> | [Scheduler](macros/scheduler/README.md) | A nightly reboot, standby at fixed times and timed configuration profiles. Does nothing until you set it up. |

### Reporting

| &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | Macro | What it does |
| --- | --- | --- |
| <img src="docs/assets/pictograms/help-button.svg" width="32" height="32" alt=""> | [Help_Button](macros/help-button/README.md) | A Help button that sends a request with the device details to a webhook, Webex or Teams. |
| <img src="docs/assets/pictograms/health-monitor.svg" width="32" height="32" alt=""> | [Health_Monitor](macros/health-monitor/README.md) | Sends an alert when something breaks, such as a disconnected touch panel, a lost registration or nearly full macro storage, and an optional daily summary. |
| <img src="docs/assets/pictograms/room-usage.svg" width="32" height="32" alt=""> | [Room_Usage](macros/room-usage/README.md) | Sends how the room was used every 15 minutes: minutes occupied, people, noise, calls and bookings. No names. |

### Administration

| &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | Macro | What it does |
| --- | --- | --- |
| <img src="docs/assets/pictograms/settings-pro.svg" width="32" height="32" alt=""> | [Settings_Pro](macros/settings-pro/README.md) | An admin panel behind a PIN for settings such as ultrasound, hiding the UI, halfwake, the web view and remote debugging. |
| <img src="docs/assets/pictograms/macro-manager.svg" width="32" height="32" alt=""> | [Macro_Manager](macros/macro-manager/README.md) | An admin panel behind a PIN that lists the macros with version and size, shows the storage in use and switches macros on and off. |
| <img src="docs/assets/pictograms/collection-probe.svg" width="32" height="32" alt=""> | [Collection_Probe](docs/collection-probe.md) | Read-only. Checks the device behaviour these macros take for granted and logs a report to send back. |

## Requirements

- RoomOS 11.28 or later. Cisco's release notes for RoomOS 26 list the Room 55, Room Kit, Room Kit Plus and Room 70 with
  RoomOS 11 only, so these devices stay on RoomOS 11.
- Some macros need particular hardware or device settings. USB Mode needs an HDMI-to-USB converter: the wiring and the
  device test are written for a Room 55 with an INOGENI 4KX-PLUS, and other codecs are only covered by the simulator
  ([list](macros/usb-mode/README.md#what-you-need)). The macros that send messages need the device's HTTP client
  switched on. Each README says what its macro needs.
- Node.js 22.15 or later, but only on a computer, to build, test or deploy. The device doesn't need it.

## Installing a macro

Read the [known issues](docs/known-issues.md) first.

1. Open the web interface of the device and go to the Macro Editor.
2. Create a macro with the file name from `dist/` without `.js`, for example `USB_Mode_Version_2`, and paste in the
   content of the file.
3. Adjust the settings block at the top if you need to, save, and switch the macro on.

The macro creates its panels and its storage macro (`<Name>_Storage`) by itself.

Mind the storage. The whole collection takes about 1670 KB, and a device is assumed to have 2048 KB of macro storage
(this still has to be confirmed on a device). That leaves little room for the storage macros and for anything else on
the device, and deactivated macros count too. Install what the room needs rather than everything. Collection_Probe and
USB_Mode_Diagnostics, about 52 KB together, can be deleted once the device tests are done. Macro_Manager and
Health_Monitor show how much storage is in use. The deploy tool refuses to go over the limit; pasting by hand is not
checked.

## Stopping or removing a macro

Some macros change the room while something is switched on, and only the running macro changes it back. So end these
first, on the touch panel:

| Macro | Before you stop it | Otherwise |
| --- | --- | --- |
| USB_Mode_Version_2 | Tap "End laptop mode" | The user interface stays hidden, and monitors, audio output and Do Not Disturb stay changed. Switch the macro on again and end laptop mode then |
| Soft_Mute | Switch privacy off | Microphones, video and Do Not Disturb stay as privacy set them |
| Room_Control | Tap the End button of a lecture scene | Presentation and Do Not Disturb stay on |
| Settings_Pro | Switch remote debugging and "Hide all UI" off | Nothing switches remote debugging off after its time |
| Camera_Control | Wait until "Follow speaker" is back on | SpeakerTrack stays off |
| Audio_Tuning, Image_Tuning | Tap "Reset" on the page "My settings" if you want the original values | The tuned values stay |

Then switch the macro off in the Macro Editor. To remove it for good, delete the macro and its storage macro
(`<Name>_Storage`) there, and its button in the UI Extensions Editor: a macro that stops doesn't take its button away.

## Deploying from a computer

`npm run deploy` copies the macros in `dist/` to a device over HTTPS and keeps the settings that someone edited on the
device. Without `--apply` it only shows what it would do. With `--apply` it backs up what it overwrites, checks every
save and restarts the macro runtime once.

```sh
git clone https://github.com/sebastianspicker/roomos-macros.git
cd roomos-macros
npm ci
npm run deploy -- --host room55.example.com --only Soft_Mute,Room_Reset            # dry run
npm run deploy -- --host room55.example.com --only Soft_Mute,Room_Reset --apply
```

The tool asks for the user and the password of the device. Without `--only` it copies every macro of the collection,
which nearly fills the storage.

The certificate is always verified. For a device with a self-signed certificate, pin it with `--fingerprint`. Several
rooms, per-room settings, backups and restoring are covered in [docs/deploy.md](docs/deploy.md).

For the lecture room with the Room 55 and the INOGENI, `scripts/deploy-room55.sh` runs the deploy in stages with a
confirmation before every write. [docs/room55-deployment.md](docs/room55-deployment.md) walks you through it.

## Development

```sh
git clone https://github.com/sebastianspicker/roomos-macros.git
cd roomos-macros
npm ci
npm run build     # bundles macros/ into dist/
npm run check     # lint, build check and tests
npm run hooks     # once per clone: run the check before every commit
```

`dist/` is built from `macros/` and committed, because it is what goes onto the devices. Don't edit it by hand.
[docs/architecture.md](docs/architecture.md) shows with diagrams how the parts fit together, from a button press on the
device to a deploy. [CONTRIBUTING.md](CONTRIBUTING.md) explains the layout, the conventions and how to add a macro, and
[docs/roadmap.md](docs/roadmap.md) lists what was planned before the project was archived.

The repository is archived, so its GitHub workflows and Dependabot no longer run. Run `npm run check` locally.

## Alternatives

These cover related ground and are maintained.

| Project | What it is | Type | Link |
| --- | --- | --- | --- |
| Cisco RoomOS macro gallery | Cisco's macros and UI extensions for RoomOS devices, including the original USB Mode Version 2, installable from the browser | vendor | [roomos.cisco.com](https://roomos.cisco.com/macros) |
| Zoom on Cisco devices | Native Zoom join (guest mode, signed-in mode, CRC or SIP) and One Button to Push on Board, Desk and Room Series | vendor feature | [help.webex.com](https://help.webex.com/en-us/article/zai3j4) |
| CiscoDevNet/roomdevices-macros-samples | Cisco's open-source macro samples that several of these macros were rewritten from | open source (MIT) | [github.com](https://github.com/CiscoDevNet/roomdevices-macros-samples) |

## Licence

The repository is under the [MIT License](LICENSE), with these exceptions, each stated in the banner at the top of the
macro:

- USB_Mode_Version_2 is Cisco's USB Mode Version 2 macro (Copyright 2022 Cisco and/or its affiliates) with changes, under
  the [Cisco Sample Code License 1.1](https://developer.cisco.com/docs/licenses).
- Soft_Mute, Language_Selector, Room_Control, Camera_Control, Image_Tuning and Settings_Pro are rewrites of samples from
  [CiscoDevNet/roomdevices-macros-samples](https://github.com/CiscoDevNet/roomdevices-macros-samples) (MIT, Copyright 2018
  Cisco Systems) and credit them.
- Join_Zoom rewrites the Join Zoom 4-1-1 suite by Robert McGonigle Jr, Harvard University Information Technology (MIT).
  The original suite is kept in [macros/join-zoom/legacy/](macros/join-zoom/legacy/) with its licence.

The macros are not supported by Cisco TAC.
