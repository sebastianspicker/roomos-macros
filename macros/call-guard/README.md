# Call_Guard

A call policy for a Cisco RoomOS device. Outgoing calls are allowed only to destinations on a list: domains, exact numbers and number prefixes. The macro hangs up any other outgoing call at once and shows an alert in German or English. Emergency numbers are never blocked. Optionally it rejects incoming calls from other remotes too. With a PIN in the configuration, a button lets an administrator allow every call for a limited time.

An original macro (MIT License, Copyright (c) 2026 Sebastian J. Spicker, see the banner). Requires RoomOS 11.28+. Not supported by Cisco TAC.

How Call_Guard decides:

- With an empty `allow` there is no guard. The macro writes one warning (`There is no allow list, Call_Guard does nothing`) and hangs up nothing.
- **Emergency numbers are never blocked.** The macro checks `alwaysAllow` (default `'112'`, `'110'`) before the list and the bypass. It takes exact numbers and matches a bare number only (`112`, `tel:112`), never `112@host`, `1.1.2` or `11/2`. Extend it for your country, and add the forms your exchange needs, such as `'0112'` with an outside line.
- The macro decides each call once, by its CallId, at the first non-empty remote number. It forgets a call that is gone. **The decision is final.** If the number changes later (a transfer, a redirect, a number the device corrects), the call is not judged again. A call that the bypass allowed stays up when the bypass ends.
- An address that isn't clear is not allowed. The macro never allows an address with more than one `@`, a `maddr` parameter, a `%` in the parameters, a `?header`, a scheme other than `sip`, `sips`, `h323` and `tel`, an IPv6 address, or a host name that isn't plain ASCII. A call without any number follows `unknownAction`. Write an international domain name in punycode (`xn--...`) in `allow`.
- A restart leaves a gap. While the macros restart, or the macro is saved, nothing is checked. On the next start the macro checks the calls that are running. The bypass does not survive a restart.
- The macro judges a SIP address by its host only. The number entry `+49341` does not allow `+49341@evil.example`. List the gateway host instead.
- The bypass lives in memory: a restart of the macros ends it. It ends early in standby.

## Install

1. Build or take `dist/Call_Guard.js`.
2. In the Macro Editor, create a macro with the name `Call_Guard` and paste the content of the file.
3. Edit the configuration block at the top, right below the banner (at least `allow`). Save and enable the macro.

The macro creates its storage macro `Call_Guard_Storage` itself, only when a valid `bypass.pin` is set. It holds the lockout state of the PIN and the hash of the button. Without a PIN the macro saves no panel and no storage.

## Configuration

At the top of the macro. A wrong value falls back to the default with a warning. An invalid entry in a list is dropped with a warning that names its index, never its content.

| Option | Default | Meaning |
|---|---|---|
| `allow` | `[]` | The permitted destinations (up to 200), see "Entries". Empty or missing: the guard is inactive. A list whose entries are all invalid, or a value that is not a list (a text, `null`), is not empty: every call is blocked except `alwaysAllow` and the bypass, with an error in the log |
| `alwaysAllow` | `['112', '110']` | Never blocked. Exact numbers only, also with an outside line: `'112'` does not cover `0112` or `00112`. A number without quotes works. Other entries are dropped with a warning; if none is left, the default is used and an error is logged. 112 and 110 stay allowed whatever else is listed; only an empty list means none. Add the emergency numbers of your country, for example `'911'` or `'999'` |
| `blockIncoming` | `false` | `true`: incoming calls from remotes that are not allowed are rejected (while ringing) or disconnected. **The caller ID can be spoofed.** This is no protection against a caller who chooses the number he shows |
| `numberWaitMs` | `5000` | 500 to 30000. How long to wait for the remote number (and the direction) of a call that shows none |
| `unknownAction` | `'allow'` | `'allow'` or `'disconnect'`. What happens to a call whose number is still unknown after `numberWaitMs` or when it connects. `'allow'` logs a warning for each such call. **With `'disconnect'`, an emergency call whose number the device never reports would be hung up.** Use it only when you have checked that the device always reports the number |
| `bypass.pin` | `''` | 4 to 8 digits as text. Without a valid PIN there is no button. An invalid PIN logs an error |
| `bypass.minutes` | `10` | 1 to 60 |
| `bypass.location` | `'HomeScreenAndCallControls'` | `'HomeScreen'`, `'HomeScreenAndCallControls'`, `'CallControls'` or `'ControlPanel'` |
| `language` | `'auto'` | `'auto'`, `'en'` or `'de'` |
| `texts` | `{ en: {}, de: {} }` | Overrides of single texts (keys in `texts.js`) |

### Entries

| Entry | Matches |
|---|---|
| `'zoomcrc.com'` | `zoomcrc.com`, `user@zoomcrc.com`, `user@x.zoomcrc.com`. Not `zoomcrc.com.evil.example`, not `evil-zoomcrc.com`. A domain needs a dot and plain ASCII letters, otherwise the entry is dropped with a warning |
| `'.uni.example'` | Only subdomains: `user@room.uni.example`, not `user@uni.example` |
| `'10.1.2.3'` | An IPv4 address: that address only, with no subdomain rule. An IP address is never a number |
| `'+493413355'` | Exactly this number |
| `'prefix:+49341'` | Every number that starts with it (at least 2 digits) |

#### Zoom X by Telekom (and other redirecting services)

You dial `...@zoomcrc.com`, but the device can show the connected call as `...@lej.zmeu.us`. Call_Guard judges a call at its first non-empty number, and judges the running calls again whenever it starts (after a macro is saved, a deploy or a restart of the macros). With `zoomcrc.com` alone, a running Zoom call is hung up at the next start, and a call whose number shows only once connected is hung up at once. List both: `allow: ['zoomcrc.com', 'zmeu.us']`. The entry `'zmeu.us'` matches `lej.zmeu.us` too. Before you go live, check the domain your device shows (Join_Zoom device test, row 6).

#### How addresses are compared

Before comparing, the macro strips the address of its scheme (`sip:`, `sips:`, `h323:`, `tel:`). Any other scheme makes the address not allowed, with one debug line naming the scheme. It also drops `;parameters`, `>` and what follows, and `:port`, checks the host name as plain ASCII and lower-cases the rest. The host is what stands after the one `@`. An `@` anywhere after `;` or `>`, any `?header` (such as `Route`, which can steer the call) and a `%` in the parameters (an escaped `maddr`) make the address unclear (not allowed, not an emergency call). An emergency number with any `;parameter` (`tel:112;phone-context=...`) is not an emergency call. A host name without `@` is compared like a SIP host.

Numbers are compared with digits and a leading `+` only. Spaces, hyphens and brackets are ignored, a dot or a slash is not: `1.2.3.4` is an IP address, not the number `1234`. `+49...` and `0049...` are different texts: write the form the device shows, or both.

## What happens to a call

1. The macro watches `Status Call` and `Event OutgoingCallIndication`, and looks at the calls running when it starts.
2. The remote number is `RemoteNumber`, or `CallbackNumber` when that is empty. A dialled call often shows its number only a moment later, so the macro decides at the first non-empty number. Without a number, `unknownAction` applies after `numberWaitMs`, or at once when the call is `Connected`. A call that `'allow'` let through is judged again when its number shows up while it is still being set up, and is ended when it isn't allowed. Once the call is `Connected` it goes on and the log gets a warning: the number could be the one of an emergency centre in a form that no list has. If that is too open for a room, set `unknownAction: 'disconnect'`.
3. An allowed call (emergency, bypass, on the list) is left alone with an info line `Call allowed`. A call that is not allowed gets `Call Disconnect`. An incoming ringing call gets `Call Reject` instead. If it was answered meanwhile, or the Reject fails, it gets `Call Disconnect`. Then the room sees an alert for 10 seconds: "Call not allowed" / "Anruf nicht erlaubt". The alert never shows a number. For a SIP address it names the host.
4. If the hang-up fails, the macro tries up to 3 times (pauses of 1 s and 2 s). After the last attempt it logs the error and shows no alert, because a call that continues must not be announced as ended. While the call is still listed, the next update of `Status Call` starts another round.
5. Every call is handled on its own: a slow hang-up of one call does not delay another. The macro doesn't wait for the alert and shows at most one alert in 3 seconds.
6. A call without a `Direction` waits for `numberWaitMs`. If it isn't incoming by then, the macro treats it as outgoing. A `Status Call` that can't be read is retried and never decides a call: `unknownAction` applies only on real data.

**Not covered:** calls of native meeting apps (Teams, Zoom or Webex apps on the device) may not appear in `Status Call` at all and then go unseen (ASSUMPTION below). The guard sees an outgoing call only after the device created it, so a blocked call can connect for a moment before it is hung up.

USB mode needs no special case: a call in USB mode is a call.

## Bypass

With a valid `bypass.pin` the macro saves a button "Allow call (PIN)" / "Anruf freigeben (PIN)" (`prjCG_bypass`). Tap it and enter the PIN (always asked, also right after an earlier bypass), and every call is allowed for `bypass.minutes`. During the bypass the button shows the minutes left ("Calls allowed: 7 min"). A tap during the bypass shows a prompt with the minutes left and the options "Close" and "End now".

The macro counts the time in 5-second ticks of a timer, not by the clock. A clock that is set back or jumps forward ends the bypass; it can never make it longer. The bypass ends when the time is over, when the device goes to standby, or with "End now", and the macro logs an info line. A call that the bypass allowed stays allowed.

The PIN uses the shared PIN gate: 5 wrong entries lock it for 1 minute, doubling to 15 minutes. The lockout survives a restart (`Call_Guard_Storage`). While `Call_Guard_Storage` cannot be read, the bypass stays locked; the macro tries to read it again after each minute of lockout.

## Privacy

Log lines name the decision, the direction and the kind of destination (number, SIP URI or other). No part of the address is logged: no number, user name, host, booking or PIN. The alert shows no number.

## ASSUMPTIONS, to verify on a device

- `Status Call` answers a list of `{ id, Direction, Status, RemoteNumber, CallbackNumber }`, or one object for a single call. `Direction` is `Outgoing` or `Incoming`. For a dialled call, `RemoteNumber` (else `CallbackNumber`) holds the dialled address. A call without `Direction` is treated as outgoing only when `OutgoingCallIndication` announced it.
- `Event OutgoingCallIndication` has `{ CallId }`.
- `Call Reject { CallId }` rejects a ringing incoming call, and `Call Disconnect { CallId }` ends any call. An incoming call that rings has the `Status` `Ringing`.
- Calls of native meeting apps (Teams, Zoom, Webex) may not be listed in `Status Call` (pending question).
- `Event UserInterface Message Prompt Response` has `{ FeedbackId, OptionId }` (the "End now" prompt).
- `UserInterface Extensions Panel Update` takes `Name` and changes the label of the button without saving the panel again. If not, the button keeps its name and the alert on tap still shows the time.
- Standby: `Status Standby State` is `Standby` or `EnteringStandby`, as in the other macros.
- `Event CallDisconnect` has `{ CallId }`. `UserInterface Message TextInput` events work as in the shared PIN gate.

## Device test (Room 55)

| # | Check | Expected | Result |
|---|---|---|---|
| 1 | Install with `allow: []` | One warning "There is no allow list"; every call works | |
| 2 | `allow: ['zoomcrc.com']`, dial `123456@zoomcrc.com` | The call is not touched | |
| 3 | Dial `test@example.org` | The call ends at once; alert "Calls to example.org are not allowed here. The call was ended. ..." | |
| 4 | Dial a number that is not listed | Ended; alert without a number | |
| 5 | Dial `112` (or, in the lab, call a colleague's phone with the number `110`) | Never blocked. Also dial it the way people in the building do, for example `0112`: that form must be in `alwaysAllow` | |
| 6 | Dial an address whose number shows up late | Decided when the number shows; no early hang-up. A call that is connected by then goes on, with a warning in the log | |
| 7 | A call that never shows a number | With the default `unknownAction: 'allow'`: left alone after about 5 s, one warning. With `'disconnect'`: ended | |
| 8 | `blockIncoming: true`, call the room from a number that is not listed | Rejected while ringing; alert | |
| 9 | A call is already running when the macro starts | Checked at the start | |
| 10 | Set `bypass.pin`, tap the button, enter the PIN | The button shows the minutes left; a blocked destination can be called | |
| 11 | Wait for the end of the bypass, dial the blocked destination | Ended again | |
| 12 | Start the bypass, send the device to standby | The bypass is over | |
| 13 | Enter 5 wrong PINs | Locked alert; still locked after a restart of the macros | |
| 14 | Switch the device language to German | Alert and button in German | |
| 15 | Read the macro log after the calls | No part of a number or address, no PIN | |
| 16 | Zoom X room, `allow: ['zoomcrc.com', 'zmeu.us']`: join a Zoom meeting, then save Call_Guard during the call | The call stays up after the restart (log: `Call allowed`) | |
| 17 | Dial `zoomcrc.com;a@example.org` with `zoomcrc.com` allowed | Ended at once | |
| 18 | `allow: ['zoomcrc']` (invalid entry only), dial anything | Ended; error "Every entry of allow is invalid" in the log; `112` still works | |
