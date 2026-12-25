# Join_Zoom

Join_Zoom joins Zoom meetings from the touch panel of a Cisco device, with one macro. A button opens a
form (or step-by-step prompts) for the meeting ID, passcode, role and host key. It then dials the Zoom SIP
address `id.passcode.options.hostkey@domain`. During a Zoom call the panel "Zoom controls" sends Zoom's DTMF controls
(record, lock, mute all, waiting room, layout, ...). Optional: a personal room that starts as host with one tap (PIN
protected), and clearing the call history after Zoom calls. Texts in English and German.

The macro is a rewrite of the Join Zoom 4-1-1 suite (Cisco Room Device Macro Projects by Robert McGonigle Jr, Harvard
University Information Technology, MIT License, Copyright (c) 2018 Cisco Systems; QuickJS fix by Sebastian J. Spicker).
The licence text is in the banner of the macro. The old suite is kept in [legacy/](legacy/) with a few
fixes (see [Legacy suite](#legacy-suite)). Its LICENSE was completed with the full upstream MIT text, and JoinZoom_Config, JoinZoom_JoinText, the panel
XMLs and UPSTREAM-README were added from upstream.

Requires RoomOS 11.28+. Not supported by Cisco TAC.

## When to use it instead of the native Zoom button

Use the native RoomOS Zoom button when joining with meeting ID and passcode is enough. Use this macro when you need:

- the host key, to start a meeting as host or to claim the host role;
- the Zoom controls with DTMF controls during the call;
- a personal room that starts as host with one tap;
- custom domains (`sipDomain`, `extraDomains`), advanced Zoom options and the dual stream option;
- the call history cleared after Zoom calls.

## Install

1. Build or take `dist/Join_Zoom.js`.
2. In the Macro Editor, create a macro with the name `Join_Zoom` and paste the content of the file.
3. Optionally, edit the configuration block at the top, right below the banner. Save and enable the macro.
4. **Deactivate the legacy macros** `JoinZoom_Main_4-1-1`, `JoinZoom_Config_4-1-1` and `JoinZoom_JoinText_4-1-1`.
   They save their panels again every time they start.

The macro creates its storage macro `Join_Zoom_Storage` itself, and the panels `prjZOOM_join` (always) and
`prjZOOM_tools` (only during a Zoom call).

## Configuration

The configuration is at the top of the macro. Values edited on the device take effect after saving the macro. An
invalid value falls back to the default with a warning in the log. The exception is an invalid `personal.pin` (not a
text): it switches the personal functions off with an error in the log (fail closed).

| Option | Default | Meaning |
|---|---|---|
| `sipDomain` | `'zoomcrc.com'` | The Zoom SIP domain that the macro dials (a host name) |
| `extraDomains` | `[]` | More domains that count as Zoom for the Zoom controls and the call history. They are never dialled |
| `style` | `'panel'` | `'panel'`: a form with Meeting ID, Passcode, Role, Host key and Connect. `'prompts'`: the button asks step by step and ends with a confirmation |
| `location` | `'HomeScreen'` | `'HomeScreen'`, `'HomeScreenAndCallControls'`, `'CallControls'` or `'ControlPanel'` |
| `icon` | `'Handset'` | Icon of the button (a built-in RoomOS icon) |
| `meetingIdDigits` | `{ min: 5, max: 40 }` | Number of digits in a meeting ID (1 to 40, min not above max) |
| `passcodeRule` | `'digits'` | `'digits'` or `'alphanumeric'` (at most 32 characters). The host key is empty or 6 to 10 digits |
| `additionalFlavorText` | `''` | Text under the question for the meeting ID (at most 70 characters) |
| `errorSound` | `true` | Plays the sound `Binding` when the macro asks for an entry again |
| `formTimeoutSeconds` | `300` | Clears the form after this many seconds without input (10 to 86400), and at standby or halfwake, after dialling and when the last call ends |
| `dualScreen` | `'Auto'` | Zoom option 308 (dual stream): `'On'`, `'Off'`, or `'Auto'` when video outputs 1 and 2 are both connected |
| `advancedOptions` | see the file | `true` adds the code of a Zoom option to the dial string, in the order of the table in the file. 504 is on by default. 308 follows `dualScreen`. A key `enableDualStream` or an unknown key is ignored with a warning |
| `dtmfTools` | `true` | Shows the panel "Zoom controls" during a Zoom call |
| `dtmfFeedback` | `'Off'` | How the Zoom controls send DTMF. `'Off'`: silent. `'On'`: tones audible. `'Tone'`: a key tone and silent DTMF. `'Soften'`: tones at `softenVolume`, volume restored afterwards |
| `softenVolume` | `25` | Volume (0 to 100) that `'Soften'` lowers to. A volume that is already lower is not changed |
| `clearCallHistory` | `true` | Removes the call history entry after a Zoom call and after a dial that failed or ended before it connected, if its callback number has a Zoom domain or the meeting ID of that call. The entry holds the dial string with passcode and host key |
| `personal` | `{ enabled: false, pin: '' }` | Personal room page. `pin` (4 to 8 digits as text, `''` = none) protects storing, clearing and starting |
| `joinWebexButton` | `'keep'` | `'keep'` never writes `UserInterface Features Call JoinWebex`. `'Auto'` / `'Hidden'` write it only when it differs |
| `removeLegacyPanels` | `false` | Removes exactly the six panels of the legacy suite at start. A warning is logged either way |
| `legacyScriptName` | `''` | Name of the legacy main macro if it is not `JoinZoom_Main_4-1-1` (the key in `Memory_Storage` for the migration) |
| `language` | `'auto'` | `'auto'` follows the device language (German gives German, anything else English). `'en'` / `'de'` forces one |
| `texts` | `{ en: {}, de: {} }` | Overrides of single texts (the keys are in `texts.js`) |

### Zoom X by Telekom

Zoom X redirects calls, so the call history and the remote number of a connected call show another domain, for
example `...@lej.zmeu.us`, while you still dial `zoomcrc.com`. The macro recognises a call it dialled itself,
whatever domain the device shows. The Zoom controls and `clearCallHistory` work for it without settings.
You still need `extraDomains` for Zoom calls the macro did not dial: from Recents, from the device's own UI, or after
the macros restarted during the call. Keep the dialled domain and add the other one:

```js
sipDomain: 'zoomcrc.com',
extraDomains: ['lej.zmeu.us'],
```

## Dial string

The format is `id[.passcode[.options[.hostkey]]]@domain`. Empty fields at the end are left out. Empty fields in the
middle stay, so a host key without options gives `123456789.42..12345678@zoomcrc.com`. The default options field is
`504`. A participant never sends a host key.

## Zoom controls

The macro saves the Zoom controls panel when a call to a Zoom domain connects and removes it when the call ends. It never
saves the panel for any other call. Pages: Host, General and Video. Host appears only for a host call: dialled
with a host key, or a remote number with the host-key form. Without the key, Zoom lets a host in as a participant and
the host buttons would do nothing. A button sends `*<code>` to
the call that connected last when it is released. The Close buttons send `**`.

## Personal room

The personal room is available with `style: 'panel'` only. With `'prompts'` the macro logs a warning. With
`personal.enabled: true` the panel has a second page. It holds Start personal room (which dials as host), the status,
and buttons that store or clear the meeting ID, passcode and host key. When `personal.pin` is set, storing, clearing
and starting all need the PIN, every time. There is no unlock window, a wrong PIN does nothing, and repeated failures
lead to a lockout. If the stored room cannot be read at start, a store reads it again first. If it still cannot be read,
the macro shows "Not saved. Please try again or call AV/IT support." and writes nothing, so the other stored fields are never lost.

"Delete stored data" asks first (after the PIN, if one is set) and then deletes the meeting ID, the passcode and the host key.

### Migration from Memory_Storage

With the personal room enabled, the macro copies the room of the legacy suite once at start. The path is
`Memory_Storage` > `JoinZoom_Main_4-1-1` > `PMIInfo` (base64 keys and values) > `Join_Zoom_Storage`. Invalid values are
dropped, and an invalid meeting ID means nothing is migrated. An existing personal room is not overwritten. The marker
`migrated` prevents a second copy, also after "Delete stored data". If `Memory_Storage` cannot be read (missing or no answer), no
marker is set, and the next start looks again. The macro only reads `Memory_Storage` and never writes it.

## Security

- The passcode, host key, PIN and meeting ID are never logged, not even partly masked. The log names only the role.
- On the screen the passcode and host key are masked. The dial string and DTMF go to the device only in `Dial` and
  `Call DTMFSend`.
- Errors of these two commands are logged with their code and a message. The message has the dial string, its user
  part (with the passcode) and the DTMF sequence cut out. Anything that looks like an address becomes `<uri>`,
  and every run of digits becomes `•••`.
- The dial string, with passcode and host key, is the remote number of the call and its call history entry.
  `clearCallHistory` (on by default) removes the entry after the call and after failed dials.
- Before the call the macro reads the newest history id, waiting 3 seconds at most. Afterwards it removes only an entry
  with another id, and reads the history again a few times for about 5 seconds. So an older manual call is never removed. If the history cannot be read before the call, the macro uses the previous rule and logs this at info: it
  removes the newest entry after the call when its callback number has a Zoom domain. A port or parameters after the
  domain (`@zoomcrc.com:5061;transport=tls`) do not matter.
- A dial that has not connected after 120 seconds is hung up, and the user sees "Zoom could not be called. ...". So a late call never
  stays up with its entry left in the history.
- **The personal room is stored in clear text in `Join_Zoom_Storage`, readable by anyone with access to the macros.**
  The PIN protects only the touch panel, not the storage. `personal.pin` itself is in clear text in the macro
  configuration.
- A PIN entry also covers actions that are tapped while its prompt is open.
- The passcode is visible while it is typed. Only the host key and the PIN are masked.
- "Delete stored data" does not remove the copy of the legacy room in `Memory_Storage`. Remove that by hand.
- The macro checks each entry as a whole. It rejects `.`, `@`, spaces and letters in a digit passcode, so an entry
  cannot change the structure of the dial string.

## Parity with the legacy suite

| # | Legacy behaviour | Join_Zoom |
|---|---|---|
| 1 | Panel form: meeting ID, passcode, role, host key, Connect | Same. The widgets follow the entries |
| 2 | Invalid entry is asked again with an error text and the `Binding` sound | Same. The sound can be switched off with `errorSound` |
| 3 | Empty meeting ID is asked for; empty passcode: enter / join without / dismiss | Same |
| 4 | Dial string `id.pass.opts.hostkey@domain`, default options `504` | Same. **Upstream bug fixed:** with a host key and no options, the legacy suite dropped the empty options field. It is kept now. An empty passcode now dials `id@domain` (the legacy suite sent `id.@domain`) |
| 5 | "Connecting" prompt: 5 s for a host, 20 s for a participant | Same |
| 6 | Advanced options as codes in table order | Same. An unknown key and `enableDualStream` warn |
| 7 | `dualScreen` On / Off / Auto (outputs 1 and 2 connected) | Same. **Upstream bug fixed:** `'Off'` set 308. It doesn't now (fixed in the legacy suite as well) |
| 8 | Zoom controls panel during a Zoom call, host page for hosts, `*<code>` per button | Same. Saved on connect, removed on end. "End meeting for all" asks first |
| 9 | `dtmfFeedback` Off / On / Tone / Soften | Same |
| 10 | `clearCallHistory` after a Zoom call | Same, only the entry of that call: a Zoom domain, or the meeting ID of the call when the device shows another domain |
| 11 | Personal mode: store, clear, start as host, PIN | Same. The PIN is needed for every action |
| 12 | `joinWebexButton` | `'keep'` never writes. `'Hidden'` / `'Auto'` write only when it differs |
| 13 | Personal room in `Memory_Storage` | Copied once, read only. `legacyScriptName` |
| 14 | Panels of the legacy suite | One warning. Removed only with `removeLegacyPanels`, exactly the six ids |
| 15 | Style with prompts: ID, role, passcode, (host key), confirmation | Same. "Change ..." returns to the confirmation |

New in Join_Zoom: `sipDomain` / `extraDomains` and German texts. The form clears itself after dialling, at standby and
halfwake, when the last call ends and after the idle timeout. Answers to an input that is gone are dropped. There is no
alert when the user ends the call before it connects.

## Legacy suite

The old macros (`JoinZoom_Main_4-1-1`, `JoinZoom_Config_4-1-1`, `JoinZoom_JoinText_4-1-1`, `Memory_Functions`), their
panel XML, licence and README are in [legacy/](legacy/). The LICENSE was completed with
the full upstream MIT text. JoinZoom_Config, JoinZoom_JoinText, the panel XMLs and UPSTREAM-README were added from
upstream. The suite is not built. `test/join-zoom/legacy-suite.test.js` covers what was fixed in it:

- Only "Connect" in the confirmation dials. Before, every button did, "Cancel" too.
- The host key of one user is no longer dialled for the next one, or after a change of the role to participant.
- Passcode and host key are masked.
- `dualScreen: 'Off'` switches dual screen off.
- `securityMode` also finds entries with a `sip:` prefix and those of your own `sipPattern`.

## Unverified

Only checked against an offline mock so far:

- The Close buttons send `**`. If a device does not close the list with that, change `code` of the three entries in
  `TOOLS` (`constants.js`).
- Whether the device sends a `TextInput` Clear for an input that another input replaces. Dismissing the host key resets
  the role to participant, so a stray Clear would reset it.
- The items marked `ASSUMPTION, to verify on a device` in the sources: the `TextInput` Response / Clear and `Prompt`
  Response event fields, `PageOpened` / `PageClosed` with `PageId`, the shape of `Status Call` and `CallDisconnect`
  with `CauseType: 'LocalDisconnect'`, the sounds `KeyTone` and `Binding`, `Status Audio Volume` and
  `Audio Volume Set { Level }`, `Status Video Output Connector n Connected`, and the fields of `CallHistory Get` /
  `DeleteEntry`.

## Device test (Room 55)

| # | Check | Expected | Result |
|---|---|---|---|
| 1 | Install, enable, deactivate the legacy macros | Button "Join Zoom" on the home screen; `Join_Zoom_Storage` exists; no warnings | |
| 2 | Open the panel, enter a meeting ID and passcode, tap Connect to Zoom | Dials `id.passcode.504@domain`, prompt "Connecting" 20 s, form cleared | |
| 3 | Same as host with a host key | Prompt 5 s; Zoom controls show the Host page | |
| 4 | Enter an invalid meeting ID | Asked again with the error text and the sound | |
| 5 | Connect with an empty passcode | Choice: enter / join without / cancel | |
| 6 | RemoteNumber of a connected Zoom call (`lej.zmeu.us` or `zoomcrc.com`?) | Zoom controls panel appears for a call dialled by the macro, whatever the domain. For a call placed elsewhere, add the domain to `extraDomains` if not | |
| 7 | Press buttons of the Zoom controls (hand, participants list, Close) | Zoom reacts; Close closes the list | |
| 8 | `dtmfFeedback` Off / On / Tone / Soften | Silent / tones / key tone / tones at `softenVolume`, volume restored | |
| 9 | End the call | Zoom controls panel removed, form cleared | |
| 10 | Default `clearCallHistory`: call and end; also a dial that fails | The entry of that call removed (also after the failed dial), an older entry stays | |
| 11 | `dualScreen: 'Auto'` with two screens | Dial string contains 308 | |
| 12 | `style: 'prompts'`: button, ID, role, passcode, (host key), confirmation | Secrets masked in the confirmation; "Change ..." returns to it | |
| 13 | `personal.enabled: true`: store ID, passcode, host key, Start personal room | Dials as host; with a PIN, every action asks for it | |
| 14 | `Memory_Storage` of the legacy suite present, enable personal | Room copied once; `Memory_Storage` unchanged | |
| 15 | Legacy panels present, `removeLegacyPanels: true` | Exactly the six legacy panels removed | |
| 16 | Hang up while "Connecting" (before the call connects) | No "Zoom could not be called. ..." alert (`CauseType` `LocalDisconnect`?); the log has one info line "The call could not be set up" | |
| 16a | Dial a meeting that cannot be reached (or let a call fail) | Alert "Zoom could not be called. ..."; one warning "The call could not be set up" in the log with `Reason`, `Cause_Type` and `Cause_Value` (no meeting ID, passcode or `CauseString`) | |
| 16b | Dial a meeting whose bridge answers only after more than 120 s | After 120 s the call is hung up and "Zoom could not be called. ..." shows; no call stays up | |
| 16c | Call and end with `clearCallHistory`; read the `CallbackNumber` of the entry in Recents (port or `;transport=` after the domain?) | The entry is removed in either form | |
| 16d | `personal.enabled: true`, a room stored; restart while the storage macro cannot be read, make it readable again, store a new passcode | Meeting ID and host key are kept | |
| 16e | Join with a passcode, hang up, and right after let another device call this one and hang up (so its entry is newest) | The Zoom entry with the passcode is removed from Recents, the incoming call's entry stays | |
| 17 | Switch the device language to German | Panel and prompts in German without restart | |
