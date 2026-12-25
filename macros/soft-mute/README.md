# Soft_Mute

A button on the home screen mutes and unmutes the microphones of a Cisco device **outside calls**. Its name and colour always show the live state: red "Mic is off", green "Mic is on". Options: keep the microphones muted after a call, mute when the device wakes up, and a privacy mode.

Rewrite of the "Soft Mute" sample from [CiscoDevNet/roomdevices-macros-samples](https://github.com/CiscoDevNet/roomdevices-macros-samples) by Tore Bjolseth (MIT License, Copyright (c) 2018 Cisco Systems). The macro's banner holds the licence text. Unlike the sample, it reads the state from the device instead of hardcoding it, and uses the value of the status event, so a change needs no extra read. It awaits button updates and runs them one at a time. It has texts in English and German, and the options below.

Requires RoomOS 11.28+. Not supported by Cisco TAC.

## Install

1. Build or take `dist/Soft_Mute.js`.
2. In the Macro Editor of the device, create a macro named `Soft_Mute` and paste the file into it.
3. Optionally edit the configuration block at the top, right below the banner. Save and enable the macro.

The macro creates its storage macro `Soft_Mute_Storage` and the button `prjMUTE_button`. With privacy mode it also creates `prjMUTE_privacy`.

## Configuration

The settings are at the top of the macro. Changes on the device take effect when you save it. The flags `keepMutedAfterCall`, `muteOnWake`, `muteOnCallStart` and `removeUpstreamPanel` must be `true` or `false`; anything else falls back to the default with a warning.

| Option | Default | Meaning |
|---|---|---|
| `location` | `'HomeScreen'` | `'HomeScreenAndCallControls'` also shows the button during calls |
| `colors` | `{ muted: '#d43b52', unmuted: '#148579' }` | Button colours as `#RRGGBB`; an invalid value falls back to the default with a warning |
| `keepMutedAfterCall` | `false` | Mute again after a call that ended with the microphones muted |
| `muteOnWake` | `false` | Mute when the device wakes up from standby or halfwake |
| `privacy` | `{ enabled: false, muteVideo: true, doNotDisturb: true, endOnStandby: true }` | Privacy mode, see below |
| `muteOnCallStart` | `false` | Mute when a call connects, unless the microphones are muted already (for example by privacy mode) |
| `muteGuard` | `{ enabled: false, onlyInCall: true, levelThreshold: 30, holdSeconds: 2, cooldownSeconds: 30, connectors: 'auto', offerUnmute: true }` | Mute_Guard, see below |
| `removeUpstreamPanel` | `true` | At start, remove the button `soft-mute` of the upstream sample (only this exact PanelId) |
| `language` | `'auto'` | `'auto'` follows the device language (German gives German, anything else English); `'en'` or `'de'` forces one |
| `texts` | `{ en: {}, de: {} }` | Overrides of single texts: `muted`, `unmuted`, `privacyOn`, `privacyOff`, `alertTitle`, `muteFailedText`, `inCallOnlyText`, `privacyFailedText`, `privacyNoMicText`, `guardText`, `guardStay`, `guardUnmute` |

If the upstream sample is still installed as a macro, deactivate it, because it saves its button again at every start.

## Behaviour with the RoomOS mute settings

### Muting outside calls

`Audio Microphones Mute Enabled` must be `True`. With `InCallOnly` the button cannot mute outside calls, and the macro logs one warning at start: enable it with `xConfiguration Audio Microphones Mute Enabled: True`. A tap outside a call shows an alert ("Muting outside calls is disabled on this device.") instead of sending a command. An alert also appears when `ToggleMute` fails. The macro never changes the device configuration.

### Unmute after a call

When `Conference MicUnmuteOnDisconnect Mode` is `On`, RoomOS unmutes the microphones at the end of a call. It can do that just before or just after `SystemUnit State NumberOfActiveCalls` drops to 0. With `keepMutedAfterCall: true` the macro therefore counts a call as ended muted if the microphones are muted at that moment, or were unmuted in the 3 seconds before.

If the microphones are already unmuted, the macro mutes them once, straight away. If they are still muted, it waits up to 5 seconds for the device to unmute them and then mutes once more. The catch: if someone unmutes on purpose in those few seconds, they are muted again.

Without a macro, use `xConfiguration Conference MicUnmuteOnDisconnect Mode: Off`. The device then keeps the mute itself, and you don't need `keepMutedAfterCall`.

### Changes made elsewhere

Mute changes on the touch panel, the remote or the call controls update the button; the macro follows the status event.

### muteOnWake

muteOnWake sends `Audio Microphones Mute` when `Standby State` changes from `Standby` or `Halfwake` to `Off`. It doesn't while USB mode is active (`usb-mode/state` on the bus): the room microphones then belong to the laptop, and HideAll hides the mute button.

## Privacy mode

`privacy.enabled: true` adds a second button, `prjMUTE_privacy` ("Privacy is off" / "Privacy is on").

Privacy on mutes the microphones, mutes the video with `muteVideo` (`Video Input MainVideo Mute`), and with `doNotDisturb` activates Do Not Disturb for 24 hours (`Conference DoNotDisturb Activate`). While privacy stays on, the macro sends the Activate again every 23 hours, so Do Not Disturb does not run out.

Muting the microphones is not optional. If they cannot be muted, nothing else is switched, the button stays off and an alert says so.

A status that cannot be read counts as not set: the step is sent. A missing `muteVideo` or `doNotDisturb` is `true`.

Privacy off undoes only what privacy changed itself. A Do Not Disturb that was already active, or microphones already muted, stay as they were. If a step cannot be undone, the rest still is, and an alert says so. The button shows off as soon as the microphones are live, even when the video or Do Not Disturb is still set; the macro tries to undo those again after 10 seconds, 1 minute and 5 minutes and at the next start. Only while the microphones could not be unmuted does the button stay on, and the next tap tries again.

With `endOnStandby: true` (the default) privacy also ends when the device goes into standby (not in halfwake, where people may still sit in the room). With `false`, privacy that somebody forgot stays on overnight: the next person starts with muted microphones, and Room_Reset leaves the room alone.

`Soft_Mute_Storage` (key `privacy`) keeps the state and what privacy changed, so privacy still ends correctly after a restart of the macros.

### Restart

If privacy was active, the start reapplies each step privacy owns that the device no longer shows: it mutes the microphones, or sends Video Mute. Do Not Disturb is always activated again, so its 24 hours start anew. This also covers a restart in the middle of switching privacy on.

### While privacy is active

When somebody unmutes the microphones, privacy ends. The macro undoes the video mute and Do Not Disturb that privacy set (info log), and the privacy button shows off.

When the device unmutes them because a call ended (`Conference MicUnmuteOnDisconnect Mode: On`), privacy stays on and the macro mutes them again. It can't see who unmuted, so it goes by the time: an unmute within 8 seconds after the end of a call, or within 3 seconds before it, counts as one of the device. That is why privacy ends 3 seconds late when somebody unmutes with the button of the device during a call. The mute button of this macro always ends privacy at once.

If Do Not Disturb ends (for example because someone switches it off), or someone unmutes the video from outside, only that step is cleared. Privacy leaves it alone when it ends, and stays on for the other steps.

### Bus, failures and retiring

The macro publishes the state on the bus as `privacy/state`, `{ active }`, retained, so another macro such as Room_Reset can query it. It is published again when privacy ends, whoever ends it.

If the microphones cannot be muted, privacy stays off and nothing else is switched. If another step fails, the others still run and the failed step is not undone later. Both show an alert. After a restart of the macros, privacy that was on mutes the microphones again; if that fails three times it ends, camera and Do Not Disturb included, with an alert.

With `privacy.enabled: false` the macro ends a privacy mode that is still active, removes the button `prjMUTE_privacy` and publishes `{ active: false }` once. If undoing fails, it keeps the stored state for the next start to try again, logs an error and shows the alert. The button goes anyway.

`privacy` must be an object. Anything else switches privacy off with a warning. The macro starts the mute button first, so the button works even if privacy fails.

## Mute_Guard: "Your microphone is muted"

Set `muteGuard.enabled: true`. Mute_Guard runs while the microphones are muted (`Audio Microphones Mute` is `On`) and, with `onlyInCall`, a call is active. It then starts `Audio VuMeter Start` (`ConnectorType: Microphone`) on the chosen connectors and listens to the level events.

When the level stays at or above `levelThreshold` for `holdSeconds`, the macro shows the prompt "Your microphone is muted" ("Ihr Mikrofon ist stummgeschaltet"), at most once per `cooldownSeconds`. Its first option "Stay muted" ("Stumm bleiben") changes nothing, "Unmute" ("Stummschaltung aufheben") unmutes. With `offerUnmute: false` the macro shows an alert without the option.

### levelThreshold

Default 30, valid 1 to 69, anything else gives 30. The VuMeter scale is 0 to 70. Room noise and fans mostly stay below 20, speech at a table microphone mostly above 30. Raise it in a noisy room, lower it for quiet speakers. Unverified on a device.

### connectors

`'auto'` uses the connectors listed in `Status Audio Input Connectors Microphone`. The device must offer `Audio VuMeter Start`; the macro checks this once and otherwise switches Mute_Guard off with a warning. A list such as `[1, 2]` skips the lookup. Invalid values fall back to the defaults with a warning. If no meter could be started on the connectors found, the guard tries again every 60 seconds while it is wanted (not when there is no connector).

### When the meters stop

The meters stop when the microphones are unmuted, the call ends (`onlyInCall`), the device goes to standby or halfwake, or privacy is on. A Stop that fails stays due and is tried again, at the latest after 60 seconds.

The started connectors are kept in `Soft_Mute_Storage` (key `guardMeters`). At start the macro stops meters left over from an earlier run, deferred while USB mode is active. With `muteGuard.enabled` off, the macro still stops the meters left in the storage once at start. It stops connector 2 only when USB mode answered; a Stop that has to wait for USB mode stays stored and runs at the next start. Apart from that it sends nothing.

### Watchdog

A started meter that delivers no level event for 10 seconds is started once more. If there is still nothing 10 seconds later, one warning names the connector. This also reveals a wrong event path (see device test 33). The first level event goes to the log once (info), so you can read the real field names.

### Prompt and privacy mode

While privacy is active there is no hint at all, neither prompt nor alert. The meters are stopped, and a late answer to an earlier prompt never unmutes. Turning privacy on removes a prompt that is on screen.

The prompt uses the device's single prompt slot, so it replaces another macro's prompt on screen, and another prompt can replace it. Unmuting anywhere clears it.

### USB mode

USB mode starts and stops `Audio VuMeter` on microphone connector 2 itself. While it is active (bus topic `usb-mode/state`, `{ active: true }`), Mute_Guard sends no VuMeter command at all and ignores levels. A Stop due meanwhile is sent after USB mode ends. Mute_Guard then waits 15 seconds, since USB mode stops its meter during its teardown, and restarts its meters if the microphones are still muted. It never changes USB mode itself.

At start the macro asks for the state up to three times. Without an answer it reads the list of macros. If there is no macro named `USB_Mode_Version_2`, USB mode counts as not active (one info line), and connector 2 is metered like the others. If that macro exists but isn't running, or the list cannot be read, the macro logs a warning and neither starts nor stops connector 2 until a `usb-mode/state` message arrives. While a meter is started, the macro asks for the state again every 60 seconds.

### muteOnCallStart

This works without Mute_Guard. When `NumberOfActiveCalls` goes from 0 to more, the macro mutes the microphones, unless they are muted already or USB mode is active. A call already running when the macro starts is left alone.

The VuMeter event path and fields, the connector list and the behaviour of a repeated Start are assumptions (`ASSUMPTION` in `guard.js`), see `docs/collection-probe.md`.

## Device test (Room 55)

| # | Check | Expected | Result |
|---|---|---|---|
| 1 | Install and enable the macro | Button "Mic is on" (green) on the home screen; `Soft_Mute_Storage` exists | |
| 2 | Tap the button | Microphones muted, button "Mic is off" (red), mute LED/touch panel shows mute | |
| 3 | Tap again | Unmuted, button green | |
| 4 | Mute with the touch panel / remote | Button follows within a second | |
| 5 | Restart the macros while muted | Button red, no second button, no log warnings | |
| 6 | `Audio Microphones Mute Enabled: InCallOnly`, restart the macro | One warning in the log, configuration unchanged | |
| 7 | Device language German / change it live | Button "Mikrofon ist an" / "Mikrofon ist aus"; changes without restart | |
| 8 | `keepMutedAfterCall: true`: mute in a call, end the call | Device unmutes, macro mutes again within a few seconds (log) | |
| 9 | `keepMutedAfterCall: true`: unmuted at call end | Stays unmuted | |
| 10 | `muteOnWake: true`: standby, wake with the touch panel | Microphones muted after waking | |
| 11 | Upstream macro installed, button `soft-mute` present, start `Soft_Mute` | Button `soft-mute` removed (log), other buttons such as `panel_1` untouched | |
| 12 | `privacy.enabled: true`: tap "Privacy is off" | Microphones muted, video muted, Do Not Disturb active, button "Privacy is on" | |
| 13 | Tap again | All undone; both buttons green | |
| 14 | Do Not Disturb active before privacy, then privacy on/off | Do Not Disturb still active afterwards | |
| 15 | Privacy on, restart the macros, privacy off | Button stayed "Privacy is on"; everything undone | |
| 16 | Old RoomOS build where Panel Update does not accept Name: tap the button | One warning, the button is saved again and still follows the state | |
| 17 | `Audio Microphones Mute Enabled: InCallOnly`, tap the button outside a call | Alert "Muting outside calls is disabled on this device.", no mute; in a call the tap toggles | |
| 18 | `keepMutedAfterCall: true`: mute in a call, end the call; repeat and watch whether the device unmutes before or after the call ends (log timestamps) | Muted again within a few seconds in both orders; one `Audio Microphones Mute` | |
| 19 | `keepMutedAfterCall: true`: unmuted during the whole call, end the call | Stays unmuted, no mute command | |
| 20 | `location: 'HomeScreenAndCallControls'`, start a call | Button also visible in the call controls | |
| 21 | `privacy.muteVideo: false` / `doNotDisturb: false`, privacy on and off | Only the microphones (and the other enabled step) change | |
| 22 | Make a privacy step fail (for example `Conference DoNotDisturb Activate` rejected), privacy on and off | Alert; the other steps run; the failed step is not undone. If it is the microphones that fail: alert, nothing else is switched, the button stays off | |
| 23 | Privacy on / off, watch the message bus (`Message Send` events) | `privacy/state` with `{ active: true }` / `{ active: false }` | |
| 24 | Privacy on, set `privacy.enabled: false`, save the macro | Privacy ended (everything undone), button removed, one `{ active: false }` message | |
| 25 | Privacy on, tap the mute button | Microphones unmuted, video and Do Not Disturb undone, privacy button shows off | |
| 26 | Privacy on, end Do Not Disturb manually | Privacy stays on; ending privacy does not call Deactivate | |
| 27 | Stop the macro runtime while privacy is on, change a step by hand (unmute / unmute video / end Do Not Disturb), start it | The missing steps are applied again, button "Privacy is on" | |
| 28 | `muteOnWake: true`: halfwake, then wake with the touch panel | Muted after Halfwake -> Off | |
| 29 | `muteGuard.enabled: true`, join a call, mute, speak for 3 seconds | Prompt "Your microphone is muted" with "Unmute"; log shows `Audio VuMeter Start` per microphone connector | |
| 30 | Same, but clap once or cough briefly | No prompt | |
| 31 | Keep speaking while muted | Next prompt not before `cooldownSeconds` | |
| 32 | Tap "Unmute" in the prompt | Microphones unmuted, button green, `Audio VuMeter Stop` per connector | |
| 33 | Log the VuMeter events (Macro Editor, `xFeedback Register Event/Audio/Input/Connectors/Microphone`) | Fields `id` and `VuMeter` (or `LevelA`) as assumed; note the real names and the level of speech and of room noise | |
| 34 | Privacy on, in a call, speak | No prompt and no alert; microphones stay muted | |
| 35 | End the call / unmute / enter standby while muted | `Audio VuMeter Stop` sent each time, no prompt afterwards | |
| 36 | USB mode on (USB_Mode macro), muted in a call, speak | No prompt, no `Audio VuMeter Stop` from Soft_Mute in the log; USB mode keeps its meter | |
| 37 | USB mode off again, still muted in a call, speak | Meters started again, prompt after 2 seconds of speech | |
| 38 | `muteOnCallStart: true`, start a call | Microphones muted when the call connects; with privacy on before the call no second mute | |
| 39 | Mute_Guard on, no USB_Mode macro installed | One warning "USB mode did not answer"; meters only on the microphone connectors other than 2 | |
| 40 | Mute_Guard on, muted in a call, no speech for 30 seconds | A second `Audio VuMeter Start` after 10 seconds and one warning after 20 seconds only if no level event arrives at all | |
| 41 | `muteOnWake: true`, USB mode on, let the device go to halfwake and wake it | The microphones stay unmuted (log: "The device woke up during USB mode") | |
| 42 | Privacy on while `Status Video Input MainVideoMute` cannot be read (busy device) | Video still muted and Do Not Disturb active; no false "Privacy is on" with a live camera | |
| 43 | `muteOnWake: 'false'` (text) | Warning "muteOnWake must be true or false"; the device does not mute on wake | |
| 44 | Mute_Guard on, `Audio VuMeter Start` rejected at the mute, accepted later | The Start is sent again after 60 seconds | |
| 45 | Privacy on, wait 23 hours (or set the device clock forward) | `Conference DoNotDisturb Activate` sent again, Do Not Disturb still active after 24 hours | |
