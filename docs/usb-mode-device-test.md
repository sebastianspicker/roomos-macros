# Device test: Room 55 + INOGENI 4KX-PLUS

One test session of about 60 minutes on the real Room 55 answers the questions the offline tests cannot. Texts of the
touch panel are given in English / German. Run **Part A**
(Cisco's native "Call from laptop") first, then **Part B** (the USB Mode macro). Never run both at the same time: they would fight over the outputs and Do Not Disturb.

Wiring, from the Cisco drawing "Room 55 Single and Inogeni 4KX-PLUS" (page 6 of "Inogeni 4KX-PLUS Line Drawings Version 2", in Cisco's USB Mode package):

| From | To |
|---|---|
| Laptop HDMI (through its adapter) | Room 55 HDMI input (the one `Video Presentation DefaultSource` points to) |
| Room 55 HDMI output 2 | Inogeni HDMI in |
| Room 55 Line Out (3.5 mm) | Inogeni MIC/LINE in (Part B; check in Part A whether it is needed) |
| Inogeni USB 3.0 (USB-B) | Laptop, through a 5 m active USB 3.0 extension |
| Inogeni POWER (mini USB) | Its own power supply |

## 0. Before you start

1. **Back up** everything, so you can put it back later:
   - Macro Editor: copy the content of `Memory_Storage` and, if present, `USB_Mode_Storage` into text files.
   - Web interface → Settings: note or photograph Video → Monitors, Video → Output → Connector 2 (MonitorRole, HorizontalOffset,
     Resolution), Video → Presentation → DefaultSource, Audio → Output → Line 1 (Mode, OutputType), Audio → Output → HDMI
     and UserInterface → Features → HideAll.
2. **RoomOS**: note the version (Settings → About). Part A needs the RoomOS 11 UI experience.
3. **INOGENI 4KX-PLUS**: update the firmware. In the INOGENI Control App, set the audio input to the **analog MIC/LINE
   input only** (no HDMI audio). Otherwise the 4KX-PLUS mixes the HDMI audio into its USB microphone, and the far end
   can hear itself.
4. **Diagnostics**: in the Macro Editor, create a macro `USB_Mode_Diagnostics` with the content of
   `dist/USB_Mode_Diagnostics.js` and enable it. It only reads values and logs events, in lines that start with `[diag]`. It never
   changes anything.
   - Every read has a timeout. A read that hangs is given up after 5 seconds, the content of a storage macro after 15 seconds,
     and the run goes on.
   - Values that identify the device are redacted: serial numbers, IP and MAC addresses, SIP and Webex addresses.
   - Copy its log after every step below that says "log".
   - Check that the `[diag] UserInterface Extensions List` line has a `Visibility` field for every panel. USB mode needs it to
     hide and show the other panels.
   - The `[diag] Check` lines (PASS or WARN) end with one `[diag] Summary: n PASS, m WARN` line. They cover the platform,
     `Video Monitors`, `HideAll`, `Audio Output HDMI 2 Mode`, `Audio Output Line 1 OutputType`, native HDMI Passthrough, the
     signal and resolution of the `DefaultSource` input, whether `USB_Mode_Version_2` is installed and Active, and whether
     `USB_Mode_Storage` has keys. `[diag] Storage USB_Mode_Storage` lists the keys, never the values.
   - `[diag] Macros Runtime Status` shows the state of the macro runtime as the device returns it.
   - The events (`[diag] Event ...` and `[diag] Status ...` lines) are logged for 30 minutes, at most 20 lines per kind. Then
     `[diag] Events end` follows and the macro logs nothing more. Both limits are in the configuration block at the top of the
     macro (`eventMinutes`, `maxEventsPerKind`). For a longer step-by-step test, raise `eventMinutes` or restart the macro.

## Part A: Cisco native "Call from laptop"

Cisco documents this for the Room 55 (Single) with an HDMI-to-USB converter and recommends the INOGENI 4KX-PLUS
(help.webex.com, "Call from laptop using your Cisco device as a web camera").

1. If the macro `USB_Mode_Version_2` is installed: if USB mode is on, end it first with "End laptop mode" / "Laptop-Modus beenden". Then deactivate the macro and restart the macros.
2. Web interface or Control Hub → Video → Output → HDMI → Passthrough:
   - `Allowed: True`
   - `OutputConnector: 2`
   - `AutoDisconnect: Enabled`, with a `Delay` that suits your meetings (default 120 minutes)
3. A **"Call from laptop"** button appears on the touch panel. Tap it. Then, in Zoom/Teams on the laptop, choose the Inogeni as
   camera and microphone and the Room 55 as speaker.

| # | Check | Expected | Result |
|---|---|---|---|
| A1 | Camera in Zoom/Teams | Room 55 camera picture, 1080p | |
| A2 | Microphone, **with** the Line Out cable | The far end hears the room clearly | |
| A3 | Microphone, **without** the Line Out cable | Tells whether the Room 55 sends its microphones over HDMI in this mode | |
| A4 | Echo: the far end talks for 30 s | The far end does not hear itself | |
| A5 | Room 55 mute button / touch mute | Mutes the microphone the laptop receives | |
| A6 | Laptop mirror ↔ extend, laptop sleeps 5 s | The picture comes back, the session continues | |
| A7 | Disconnect on the touch panel | Room back to normal, DND off | |
| A8 | Leave it running idle | Ends after the AutoDisconnect delay | |

If Part A passes, **use the native mode** and leave the macro deactivated. Note the RoomOS version in the results. Otherwise set `Allowed: False` again and continue with Part B.

## Part B: USB Mode macro (2-7-0 or later)

The macro stays idle while `Video Output HDMI Passthrough Allowed` is True.

1. Set up the Room 55 as in Cisco's "Web Interface Setup Guide" for USB Mode: `Video Monitors: Single`, and
   `Video Presentation DefaultSource` = the laptop's HDMI input. In the log, the `[diag] Check` line for DefaultSource must be PASS
   with the laptop connected, and show its resolution. The macro saves these settings as the defaults of the room when it
   starts, so they come first.
2. Paste `dist/USB_Mode_Version_2.js` as the macro `USB_Mode_Version_2`, enable it and restart the macros.

| # | Check | Expected | Result |
|---|---|---|---|
| B1 | First start | Alert "Setting up laptop mode" / "Laptop-Modus wird eingerichtet" for about 10 s, then the button "Meeting on my laptop" / "Meeting am Laptop", the first one on the home screen. `USB_Mode_Storage` exists afterwards, and the `[diag] Storage USB_Mode_Storage` line lists its keys. The log (debug level) shows `no storage Macro found, building "USB_Mode_Storage"` | |
| B2 | Tap "Meeting on my laptop" with **no** laptop connected | After about 10 s: "No HDMI signal" / "Kein HDMI-Signal", room back to normal | |
| B3 | The same with the laptop connected | Laptop picture full screen, prompt "Your laptop is connected" / "Ihr Laptop ist verbunden", Join Zoom button hidden, dark orange button "End laptop mode" / "Laptop-Modus beenden" | |
| B4 | Zoom/Teams: Inogeni camera and microphone | Room camera picture; the far end hears the room | |
| B5 | Echo: the far end talks for 30 s | The far end does not hear itself. Log: the `[diag] Check` line of `Audio Output HDMI 2 Mode`. Without that setting USB mode still works and restores without an alert, and only the INOGENI's analog-only input keeps the room playback out | |
| B6 | Room microphones muted before you tap "Meeting on my laptop" | USB mode unmutes them; muting in Zoom works | |
| B7 | Laptop mirror ↔ extend; laptop sleeps 5 s | USB mode continues, the picture returns within a few seconds, and the INOGENI shows the room camera again in Zoom/Teams. Log: the `Cause` of PresentationPreviewStopped. With a Cause other than `noSignal`, the grace period still applies when the input has no signal | |
| B8 | Unplug the laptop HDMI for 15 s | After about 10 s: "No HDMI signal" / "Kein HDMI-Signal", room back to normal | |
| B9 | Meeting longer than the standby delay, without touching the panel | USB mode continues, or note when it ends (log: Standby State). If the device goes to standby, USB mode ends (as in 2-2-12). Note the time: it decides whether the macro must keep the device awake | |
| B10 | "End laptop mode" / "Laptop-Modus beenden" | Everything is back: touch UI, Join Zoom button, Line Out, self-view, DND. The Join Zoom data in `Memory_Storage` is unchanged. The button "Zoom controls" / "Zoom-Steuerung" is not visible afterwards (no Zoom call) | |
| B11 | Power off/on during USB mode | Comes back with the normal screen, not stuck in USB mode | |
| B12 | Save any macro during USB mode, for example USB_Mode_Diagnostics (this restarts the macros) | USB mode continues. With Room_Reset and Scheduler installed, neither resets the room nor puts it into standby while USB mode is on (end a booking or wait for an idle trigger) | |
| B13 | PIN on (`pinProtection.enabled: true`, PIN as a string): 5 wrong entries | "Too many wrong PIN entries" / "Zu viele falsche PIN-Eingaben", locked for 60 s | |
| B14 | Camera LED during USB mode | Note whether the camera LED shows that the camera is in use | |
| B15 | During any step: the alert "Laptop mode could not start" / "Laptop-Modus konnte nicht starten" | Should not appear. If it does, USB mode was set back because the device refused a setting it needs. Copy the log line "USB mode cannot work without these settings"; it names the setting | |
| B16 | Soft_Mute installed with `privacy.enabled: true`: switch privacy on, then tap "Meeting on my laptop" | Alert "Privacy is on" / "Privatsphäre ist an", USB mode stays off; after privacy off it starts | |

## What to send back

- The result columns above.
- The `[diag]` log lines from the start and from the steps marked "log". They contain no stored values, only settings,
  statuses and event payloads.
- The RoomOS version.

## Rolling back

If USB mode is on, end it first with "End laptop mode" / "Laptop-Modus beenden": a macro that is stopped before leaves the
user interface hidden and the outputs changed. Then deactivate `USB_Mode_Version_2` and set the settings back from your notes or photos (step 0.1). If the `Memory_Storage`
and `USB_Mode_Storage` backups were changed, paste them back (the macro only reads `Memory_Storage`). Deactivate `USB_Mode_Diagnostics` when you are done.
