# SIP_Join

Joins SIP video conferences such as DFNconf, Pexip or a generic bridge from the touch panel of a Cisco RoomOS device. A button asks for the provider (only when there are several), the meeting number and an optional PIN. The macro then dials the SIP address that the provider's template builds from the number, and sends the PIN as DTMF once the call is connected. English and German texts.

An original macro (MIT License, Copyright (c) 2026 Sebastian J. Spicker, see the banner). Requires RoomOS 11.28+. Not supported by Cisco TAC.

The basics:

- Without a valid provider there is no button. The button `prjSIP_join` is saved only when at least one provider is valid. An invalid provider is skipped with a warning. Without a valid one an earlier button is removed, and the log says once: `No valid provider is configured, the SIP_Join button is not shown`.
- Cancel means nothing is dialled. Dismissing any step, or Cancel, ends the flow. The macro drops an answer to a step that is no longer on the screen.
- Nothing is stored. `SIP_Join_Storage` holds only the hash of the saved button. The macro never stores meeting numbers or PINs (the numbers of favourites are in the configuration you wrote).

## Install

1. Build or take `dist/SIP_Join.js`.
2. In the Macro Editor, create a macro with the name `SIP_Join` and paste the content of the file.
3. Edit the configuration block at the top, right below the banner (the providers). Save and enable the macro.
4. Set `Configuration > SIP > DefaultTransport` of the device to `TCP`, `TLS` or `Auto` (see below).

The macro creates its storage macro `SIP_Join_Storage` itself.

## The flow

1. Tap the button "Other meeting (SIP)" (German: "Anderes Meeting (SIP)").
2. With more than one provider, a prompt asks which one (at most 4, plus Cancel). With one provider this step is skipped.
3. A numeric text input asks for the meeting number. It must be digits only, within `numberDigits`. Anything else is asked again with an error text.
4. With `pin.ask` other than `'never'`, a text input of type PIN asks for the PIN. `'optional'` accepts an empty entry (no PIN is sent). `'required'` asks again.
5. The macro dials and shows "Connecting …" for 5 seconds.
6. When the call is connected, the macro sends the PIN as DTMF after `delaySeconds`, silently (`Feedback: Silent`).
   A call that has not connected after 120 seconds is hung up and the macro shows "dial failed", so a late call never
   runs without the PIN or keeps its history entry.

The flow is reset after 5 minutes without input, at standby or halfwake, and when the last call ends.

## Configuration

At the top of the macro. Values edited on the device take effect after you save the macro. An invalid provider is skipped with a warning. Any other wrong value falls back to the default with a warning.

| Option | Default | Meaning |
|---|---|---|
| `providers` | DFNconf | The list of providers. 1 to 4 are used, more are left out with a warning. Keys below |
| `providers[].id` | | A unique short name: letters, digits, `_`, `-` (1 to 32). Used in the log |
| `providers[].name` | | The text of the button in the provider prompt and in the titles (1 to 40 characters) |
| `providers[].verified` | | `true` or `false`. `false` is only noted in the log, once at the start. The touch panel doesn't show it |
| `providers[].dialTemplate` | | The SIP address to dial, see "Template rules" |
| `providers[].numberDigits` | | `{ min, max }`: how many digits a meeting number has (1 to 20, min not above max) |
| `providers[].pin.ask` | | `'never'`, `'optional'` or `'required'`. Without `pin` the provider never asks |
| `providers[].pin.digits` | | `{ min, max }`: how many digits the PIN has (1 to 20) |
| `providers[].pin.dtmfTemplate` | | What is sent as DTMF after connecting: only `{pin}` and `0-9 * #`, e.g. `'{pin}#'`. `''` sends nothing (for a `{pin}` in the `dialTemplate`) |
| `providers[].pin.delaySeconds` | | How long after the call connected the DTMF is sent (0 to 60) |
| `favourites` | `[]` | Up to 6 buttons for meetings that are dialled often, see "Favourites". Keys: `id`, `name`, `provider`, `number` |
| `favourites[].id` | | A unique short name: letters, digits, `_`, `-` (1 to 20), unique without regard to case. The button is `prjSIP_fav_<id>`. The log names a favourite only by this id. Neither the id nor the name may contain the number or a run of 4 or more digits |
| `favourites[].name` | | The text of the button: a text or `{ en: '...', de: '...' }` (1 to 40 characters each) |
| `favourites[].provider` | | The `id` of a valid provider |
| `favourites[].number` | | The meeting number as a text of digits, within `numberDigits` of that provider |
| `location` | `'HomeScreen'` | `'HomeScreen'`, `'HomeScreenAndCallControls'`, `'CallControls'` or `'ControlPanel'` |
| `icon` | `'Briefing'` | Icon of the button (a built-in RoomOS icon) |
| `clearCallHistory` | `'auto'` | Deletes the call-history entry of a SIP_Join call when its number has the host of the provider. This happens after the call ended, and after a dial that failed. Before the dial the macro reads the newest id, for 3 seconds at most, and deletes only a newer entry. If it can't read it, it deletes the newest entry when that has the host of the provider, logged at info. `'auto'`: for providers with `{pin}` in the `dialTemplate` and for every call of a favourite. `true`: for every SIP_Join call. `false`: never, not for favourites either |
| `language` | `'auto'` | `'auto'` follows the device language (German gives German, anything else English). `'en'` / `'de'` forces one |
| `texts` | `{ en: {}, de: {} }` | Overrides of single texts (the keys are in `texts.js`) |

### Example: DFNconf

This is the default. DFN documents the address form `KONFERENZ-ID@conf.dfn.de` (example `97912345@conf.dfn.de`, test call `9791@conf.dfn.de`): <https://www.conf.dfn.de/dfnconf/anleitungen-und-dokumentation/pexip/zugangswege/sip-und-h-323/>.

```js
{
  id: 'dfnconf', name: 'DFNconf', verified: true,
  dialTemplate: '{number}@conf.dfn.de',
  numberDigits: { min: 4, max: 12 },
  pin: { ask: 'optional', digits: { min: 4, max: 10 }, dtmfTemplate: '{pin}#', delaySeconds: 4 }
}
```

**UNVERIFIED: the PIN handling.** DFN only says that the host PIN (Veranstalter-PIN) is entered in the waiting room (Eingangsbereich). PIN entry via DTMF `{pin}#` is Pexip's usual behaviour, not stated by DFN. Check it on the first real call. Guests join without a PIN, so the PIN is `'optional'`.

DFNconf needs SIP over TCP or TLS (UDP does not work) and no SIP registration. This macro does **not support** H.323 (`0049100979xxxx` with a gatekeeper).

### Example: a generic Pexip bridge

```js
{
  id: 'pexip', name: 'Pexip', verified: false,
  dialTemplate: '{number}@<your-bridge>',   // e.g. '{number}@meet.example.com'
  numberDigits: { min: 4, max: 12 },
  pin: { ask: 'optional', digits: { min: 4, max: 10 }, dtmfTemplate: '{pin}#', delaySeconds: 4 }
}
```

Replace `<your-bridge>` with the host name of the bridge. The admin of a Pexip installation sets its alias and PIN handling. Set `verified: true` once you have checked them. A bridge that takes the PIN in the address (`number*pin@host`) uses `{pin}` in the `dialTemplate`, `pin.ask: 'required'` and `dtmfTemplate: ''`.

For several providers, add several entries to the list. The order of the list is the order in the prompt.

## Favourites

A favourite is a button for a meeting that is dialled often (a standing lecture, a weekly seminar). With at least one valid favourite, the button of the macro opens a page with one button for each favourite (at most 6, each in a row of its own, as a row holds 4 columns) and a button "Enter a number" (German: "Nummer eingeben") that starts the normal flow. Without favourites the button starts the flow at once, as before.

```js
favourites: [
  { id: 'lecture', name: { en: 'Lecture room', de: 'Hörsaal' }, provider: 'dfnconf', number: '97912345' },
  { id: 'seminar', name: 'Seminar', provider: 'dfnconf', number: '97954321' }
],
```

### The PIN is asked as for a typed number

A tap on a favourite shows the PIN input when the provider's `pin.ask` is `'optional'` or `'required'`. With `'never'` it dials at once. Everything after that (DTMF, `clearCallHistory`, alerts, the reset at standby) is the normal flow.

### A favourite never holds a PIN

An entry may have the keys `id`, `name`, `provider` and `number` and nothing else. A key that looks like a PIN (`pin`, `passcode`, `password`, `dtmf`, not case sensitive) is skipped with a warning that says PINs belong only on the touch panel. Any other extra key is skipped with a warning that names the key. Don't append a PIN to the number either. The number is dialled as it is, and the PIN is asked on the touch panel.

### Invalid entries are skipped

The macro skips an entry when its `id`, `name`, `provider` or `number` is not valid, when its `id` is used already (not case sensitive), or when its `id` or `name` contains the number or any run of 4 or more digits. The warning names the index (`favourites[2] is skipped: ...`) and the reason, never the number. An entry beyond the 6th is left out with one warning that has no index (`At most 6 favourites are used, the others are left out`).

### The meeting number is sensitive

The macro doesn't log the number at all, not even in masked form. The log says `Dialling dfnconf favourite lecture`, and for a typed number `Dialling dfnconf a typed meeting`. The number is not shown on the button and not in the XML of the panel. The macro doesn't store it, neither in `SIP_Join_Storage` nor anywhere else.

### Where the numbers are anyway

In the configuration, which everyone who can open the macro can read, and so in every copy of it: backups of the macros, the `deploy-backups/` directory of the deploy script, room-config files (`deploy-rooms/`) and any edited `config.js` in a repository. Keep those private and don't commit them. The dialled address, with the number, is visible in the call UI during the call.

### The call history is cleared by default

With `clearCallHistory: 'auto'` the macro deletes the entry of every favourite call after the call (also for DFNconf, which has no `{pin}` in the address), because the number of a favourite is the sensitive case. Only `clearCallHistory: false` keeps it. Typed numbers follow the old rule of `'auto'`.

## Template rules

- `dialTemplate` contains `{number}` exactly once, `{pin}` at most once, and otherwise only the literal characters `A-Z a-z 0-9 . @ _ + * # -`. It has exactly one `@` with a user part in front. Both placeholders stand in front of the `@`. The part after the `@` is a valid host name: letters, digits, hyphens and dots, with no hyphen at the ends of a label. Anything else makes the provider invalid, for example a space, `/`, `:`, `;`, a second `@`, a placeholder in the host, a bad host name or `{Number}`.
- With `{pin}` in the `dialTemplate`, `pin.ask` must be `'required'`.
- A PIN that is asked for must be used, in the `dialTemplate` or in a non-empty `dtmfTemplate`.
- `dtmfTemplate` contains `{pin}` at least once and only `0-9 * #`, at most 64 characters when built. `''` sends nothing.
- At start the macro tries the longest possible entries. A template that can't give a valid `user@host` is invalid.

## Security

- The macro doesn't log the meeting number, not even partly masked. The log says `Dialling dfnconf a typed meeting` or `Dialling dfnconf favourite lecture`. It never logs the PIN, the dial string or the DTMF string. The PIN shows nowhere except in the input, which masks it (PIN input type).
- The macro checks each entry as a whole: digits only, within the configured ranges. It rejects a `.`, `@`, space or letter, so an entry can't change the structure of the dial string.
- The macro builds the dial string from the template by replacing the placeholders once (the entries are not scanned for placeholders again). It then checks the dial string again as a whole: `user@host`, a valid host name, the host of the template. It builds and checks the DTMF the same way.
- The dial string and the DTMF go to the device only in `Dial` and `Call DTMFSend`. The macro logs errors of these two commands, and of a dial that fails before it is sent, with their code and a cleaned message. It first cuts the dial string, its user part and the DTMF sequence out of the message. Then anything that looks like an address (`name@host`) becomes `<uri>`, and every run of digits is replaced by `•••`.
- **A PIN in the dial address is visible.** With `{pin}` in the `dialTemplate`, the PIN is part of the remote number of the call. It shows in the call UI while the call runs, and in Recents (the call history) afterwards. Prefer `pin.dtmfTemplate`, which sends the PIN as DTMF and keeps it out of the address. If a bridge needs the PIN in the address, `clearCallHistory` deletes the entry after the call. The default `'auto'` does so for those providers, with one warning for each of them at start. The entry is found by the host of the provider and deleted shortly after the call ended. The PIN stays visible during the call. Room_Reset's `deleteCallHistory` is an alternative that deletes the whole history.
- **Use TLS when a PIN is used.** Set `SIP DefaultTransport` to `TLS`, and `Conference Encryption` to a mode that encrypts, so the PIN and the meeting number are not sent in clear text. The macro reads `SIP DefaultTransport` only at start and warns about `UDP`. It doesn't notice a later change.
- **The macro never changes `Config SIP`** or any other configuration. It only reads `SIP DefaultTransport`.
- **Toll fraud.** The `dialTemplate` fixes the host, so a panel user can only dial `digits@host`. A template that points at a PSTN or SIP trunk gateway (for example `{number}@gateway.example.com`) lets any user of the touch panel dial arbitrary telephone numbers on your account. Use hosts of conference bridges only, and limit outbound calls at the gateway.
- Everyone who can open the macro can read the configuration (templates, hosts). The macro stores nothing else.

## ASSUMPTIONs

To verify on a device (`ASSUMPTION` in the sources):

- A row of a panel page holds at most 4 columns. A row with one `size=4` button is therefore valid, and the panel with the favourites is saved. The contract tests check that no row of the collection is wider.
- The buttons of a panel with a page send `Event UserInterface Extensions Widget Action { WidgetId, Type: 'clicked' }`. The prompt or input of the flow shows on top of the open page.
- `UserInterface Message TextInput Response` has `{ FeedbackId, Text }`, and `Prompt Response` has `{ FeedbackId, OptionId }`. `Prompt Cleared` / `TextInput Clear` have `{ FeedbackId }` and come when the user dismisses it. They also come as an echo of an answer or display, which the macro ignores for 500 ms.
- A call that the user ends before it connected reports `CauseType` `LocalDisconnect`. No "call failed" alert is shown then. A call that could not be set up is logged once (info for `LocalDisconnect`, else a warning) with `Reason`, `Cause_Type` and `Cause_Value`.
- `Status Call` has `{ id, Status, RemoteNumber, CallType }`, and `Event CallDisconnect` has `{ CallId, CauseType }` (as in `shared/join.js`).
- `Call DTMFSend` accepts `Feedback: Silent`. A device that refuses the argument gets the DTMF again without it.
- A DTMF that was not sent while the call still exists counts as failed and shows "The PIN could not be sent, enter it with the keypad".
- PIN entry via DTMF `{pin}#` is Pexip's usual behaviour, not stated by DFN.
- `CallHistory Get { Limit: 1 }` answers `{ Entry: [{ CallHistoryId, CallbackNumber }] }` with the newest call first, and `CallHistory DeleteEntry` takes `CallHistoryId` (as in Join_Zoom). The macro looks for the entry for about 5 seconds after the call ended. It never deletes an entry with the id that was the newest before the dial.
- If the answer of `Dial` has no `CallId`, the macro takes the first new call as the dialled one, but only when its remote number is empty or contains the user part of the dialled number.
- `Config SIP DefaultTransport` can be read; if not, only a debug line is logged.

## SIP transport

DFNconf requires TCP or TLS. UDP does not work, and TLS is recommended when a PIN is used. At start, and only then, the macro reads `Configuration SIP DefaultTransport` and logs one warning when it is `UDP`. Set it to `TCP`, `TLS` or `Auto` (device web interface: Setup > Configuration > SIP > DefaultTransport).

## Device test (Room 55)

| # | Check | Expected | Result |
|---|---|---|---|
| 1 | Install, enable | Button "Other meeting (SIP)" on the home screen; `SIP_Join_Storage` exists; no warnings; an info line only for each provider with `verified: false` | |
| 2 | Set `SIP DefaultTransport` to `UDP`, restart the macro | One warning about UDP. Set `TCP`, restart: no warning | |
| 3 | Tap the button | Numeric text input "DFNconf: meeting number" (with several providers, a prompt first) | |
| 4 | Enter `abc`, `12`, `97 91` | Asked again with the error text each time; nothing dialled | |
| 5 | Dial the DFN test call: number `9791`, empty PIN | Dials `9791@conf.dfn.de`; "Connecting …"; connects, the instructions are heard, ends after about 20 s | |
| 6 | Dial a real DFNconf room as a guest (no PIN) | Connects; the guest reaches the room or the waiting room | |
| 7 | Dial as a host with the host PIN | After 4 s the PIN is sent silently (no tones in the room). Check that DFN accepts it (UNVERIFIED) | |
| 8 | Same, hang up before 4 s | No DTMF, no alert | |
| 9 | Hang up while "Connecting" | No "call could not be set up" alert (`CauseType` `LocalDisconnect`?) | |
| 10 | Dial an unreachable address | Alert "The call could not be set up. Check the meeting number and try again."; the log has one warning "The call could not be set up" with `Reason`, `Cause_Type` and `Cause_Value` (no number, PIN or `CauseString`) | |
| 11 | Tap again while a call is being set up, enter a number | Alert "A call is already being set up, please wait." | |
| 12 | Dismiss each step (prompt, number, PIN) | The flow ends, nothing is dialled | |
| 13 | Leave the input for 5 minutes | The input is taken down | |
| 14 | Open the input, send the device to standby | The input is taken down | |
| 15 | Two providers: the provider prompt | Names and Cancel; the number input shows the chosen name | |
| 16 | Generic Pexip preset with the bridge host | Dials `number@host`; the PIN follows as `PIN#` | |
| 17 | Switch the device language to German | Button and texts in German without restart | |
| 18 | Read the macro log after the calls | No number (not even masked), no PIN, no dial string, no DTMF | |
| 19 | `{pin}` in a `dialTemplate`, `clearCallHistory: 'auto'`: join, end the call | One warning at start; a few seconds after the call ended, the call history has no entry of it | |
| 20 | H.323 (`0049100979xxxx`) | Not supported by this macro | |
| 21 | One favourite (DFN test call `9791`), restart the macro | The button opens a page "Other meeting (SIP)" with the favourite and "Enter a number"; no warning | |
| 22 | Tap the favourite | The PIN input appears at once (no number input). Leave it empty, connect: dials `9791@conf.dfn.de` | |
| 23 | Tap "Enter a number" | The normal flow with the number input | |
| 24 | Favourite with an optional PIN: tap it, enter the host PIN | The PIN follows as DTMF after `delaySeconds`, as in row 7 | |
| 25 | Favourite with `pin: '1234'` or a number that does not fit `numberDigits` | Skipped with a warning that names the index and the reason; the number is not in the warning | |
| 26 | Read the macro log after favourite calls | `favourite <id>` only; neither the number nor the PIN, not even masked | |
| 27 | Switch the device language to German | The names of the favourites follow (`{ en, de }`) | |
| 28 | Dial a bridge that answers only after more than 120 s | After 120 s the call is hung up and "dial failed" shows; no call stays up | |
| 29 | Join with a `{pin}` provider, hang up, and right after let another device call this one and hang up (so its entry is newest) | The entry with the PIN is removed from Recents, the incoming call's entry stays | |
