# Known issues

What doesn't work yet, what hasn't been proven, and what to do about it. If you run into something that isn't listed
here, please [report it](#reporting-a-problem).

## Nothing has run on a real device yet

Every macro is tested thoroughly against a simulated Cisco device, but none has run on a real one. The macros rely on
the device answering in particular ways, for example on the names of settings and the fields of events. Where a real
device answers differently, a feature can stay silent or fail.

- Start with the two diagnostic macros, Collection_Probe and USB_Mode_Diagnostics. They only read and change nothing.
  Their logs show where a device differs from what the macros expect.
- Try USB Mode in a quiet hour first, with the [device test sheet](usb-mode-device-test.md), not in front of a class.
- The deploy tool hasn't talked to a real device either. Start with a dry run, then deploy one macro at a time
  (`--only`).
- Each macro is tested on its own. How they work together is tested through the messages they exchange, not with all
  of them running on one device. If two macros get in each other's way, please report it.

## USB Mode

- Standby ends USB mode. If the device goes to standby during a USB session, USB mode ends, as it did in Cisco's
  original macro. We don't know yet whether a Room 55 with a running laptop picture goes to standby at all. If it
  happens, touch the panel to wake the device and start USB mode again, and tell us when it happened.
- If the device refuses a setting that USB mode can't work without, USB mode ends with the alert "USB Mode Could Not
  Start" ("USB-Modus konnte nicht starten") and the room is set back. Please send the log line that names the setting.

## Zoom and SIP calls

- Join_Zoom recognises the Zoom calls it dials itself, even when Zoom X shows another address for them. Calls from the
  call history, and calls that were running while the macros restarted, are only recognised when the Zoom X address is
  in `extraDomains`. Use the exact address the device shows, `lej.zmeu.us`.
- Call_Guard on a Zoom X room needs both `zoomcrc.com` and `zmeu.us` in `allow`. With `zoomcrc.com` alone, a running
  Zoom call is hung up the next time the macros restart.
- A call that was allowed through Call_Guard's PIN button is hung up if the macros restart during that call, for
  example when someone saves a macro. Don't save macros while such a call is running.
- If you join a Zoom meeting as host without a host key, you join as a participant, but the panel still shows the host
  buttons such as "End meeting". They don't work for a participant.
- A typo in Join_Zoom's `clearCallHistory` setting keeps the call history, and with it the passcode in the recent
  calls. Check the setting after editing it.
- A failed call now writes its cause to the log, in a line "The call could not be set up" with `Cause_Type` and
  `Cause_Value`. Please include that line when you report a call that didn't connect.

## Panels and room settings

- Once Settings_Pro's "Hide all UI" has hidden the whole user interface, there is no way back on the touch panel. Set
  the configuration `UserInterface Features HideAll` back to `False` in the web interface of the device.
- Room_Reset catches up on a reset it skipped while privacy mode or USB mode was on as soon as that mode ends, even
  hours later, and stops a running presentation. End privacy mode before the next lecture starts, or check the room
  afterwards.
- Soft_Mute's privacy mode ends by itself after a call if the device unmutes the microphones when a call ends. Switch
  privacy mode on again after the call.
- If the storage macro of Image_Tuning or Audio_Tuning is deleted, the tuned values become the new starting point, and
  "Reset" then changes nothing although it reports success. Don't delete those storage macros.
- If `xapi.doc` doesn't answer when Image_Tuning or Audio_Tuning starts, the panel stays as it was and the settings are
  looked up again every 5 minutes. The panel works once that succeeds; the log says so. If the device answers only part
  of the lookup, the audio panel can show fewer rows than it should. Switch the macro off and on again in the Macro
  Editor when the room is free.

## Messages to a webhook, Webex or Teams

This concerns Help_Button, Call_Feedback, Health_Monitor and Room_Usage.

- The device's HTTP client has to be on (`HttpClient Mode: On`). Messages wait until it is, and are sent as soon as you
  switch it on.
- If one of several targets fails for a long time, the others wait too. Use one target per macro for now.
- Health_Monitor's example for the INOGENI watches a video input, but the INOGENI is connected to a video output. Don't
  copy that example as it is.
- Room_Usage's figures name nobody, but they can point to a person: a people count of 1 or 2 in a small room at a
  known time is enough. The optional no-show message gives the times of one booking, which tells who booked the room.
  It is off by default. Talk to your data protection officer before you switch it on.

## Storage on the device

All the macros together almost fill the macro storage of a device. Install only what the room needs; deactivated
macros still use storage. The two diagnostic macros can be deleted after the device tests.

## Reporting a problem

[Open an issue](https://github.com/sebastianspicker/roomos-macros/issues/new/choose) with the bug report template. Please include:

1. The device model (for example Room 55) and the RoomOS version. The web interface of the device shows both.
2. The macro and its version, from the second line of the macro in the Macro Editor (for example `Join_Zoom 1-0-3`).
3. What you did, what happened and what you expected, with the time to the minute.
4. The log lines around that time, copied from the log in the Macro Editor. The macros don't log PINs, passcodes or
   phone numbers, but check before you post.
5. The settings block at the top of the macro if you changed it, with PINs, passwords, tokens and webhook addresses
   removed.
6. For USB Mode: the device test sheet with your notes, and the USB_Mode_Diagnostics log if you ran it.

Please don't post security problems in a public issue; see [SECURITY.md](../SECURITY.md).
