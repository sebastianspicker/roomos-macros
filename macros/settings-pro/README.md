# Settings_Pro

A PIN-protected admin panel for a Cisco device. One button, by default in the settings area (`ControlPanel`), opens up to four pages:

- General: ultrasound, hide all UI, disable halfwake, SpeakerTrack diagnostics.
- Audio: USB-C input level, share audio always.
- Immersive Share: position, size and opacity of the foreground (the presenter in front of the shared content).
- Web: open a web page (address or search), recent pages, keep web data, clear web data, remote debugging.

A row is in the panel only when the device has the xAPI behind it. The macro checks this at start with `xapi.doc()`, or by reading the path when `xapi.doc` is missing. Rows the device doesn't have are left out of the XML.

Rewrite of the "Settings Pro" sample from [CiscoDevNet/roomdevices-macros-samples](https://github.com/CiscoDevNet/roomdevices-macros-samples) (MIT License, Copyright (c) 2018 Cisco Systems). The licence text is in the banner of the macro. Instead of the sample's external `ui.js` library, the panel is built with the shared panel kit of this collection.

Requires RoomOS 11.28+. Not supported by Cisco TAC.

## Security model

This macro changes settings that matter: remote access to the web engine, the whole user interface, audio. Read this first.

### The PIN

**A PIN is required.** `pin` must be 4 to 8 digits as text. Without a valid PIN **the panel is not installed** (a panel from an earlier start is removed) and no widget handler is registered. A missing PIN is logged as a warning, an invalid one as an error; both explain how to set it. There is no "no PIN" mode. The PIN is stored in the macro itself (the configuration block), as in the other macros of this collection. Anyone who can edit macros on the device can read it.

Every change goes through the PIN gate. A widget action of any kind (toggle, button, slider, preset) first waits for the gate. If the PIN is wrong, cancelled, locked out or times out, **nothing is applied**, and the widget is written back to the value of the device. Reading and showing values never needs the PIN.

### Unlock window

A correct PIN keeps the panel unlocked for `unlockMinutes` (default 5, 1 to 60). The panel locks when the user leaves it, and when the device leaves the awake state (`Status Standby State` not `Off`). Moving between the pages of the panel doesn't lock it. On `PageClosed` of a `prjSP_page_*` the panel locks only if none of its pages has opened within one second, so the closed and opened events can come in either order. The macro never saves the panel on the device while one of its pages is open or was closed less than a second ago. Locking also takes down a PIN prompt on the screen (a PIN entered for it afterwards is ignored) and forgets an open web address question.

Some actions are risky and need a fresh PIN every time, also inside the unlock window: switching remote debugging **on**, switching **Hide all UI on**, and **Clear web data**. A correct entry opens or renews the window as usual. Switching remote debugging **off** needs no PIN, because it is fail-safe.

### Lockout

5 wrong entries lock the gate for 1 minute, doubling per lockout up to 15 minutes. The state is kept in `Settings_Pro_Storage`, so a restart of the macros doesn't reset it. If the storage can't be read, the gate stays closed (fail-closed).

### Remote debugging

**Remote debugging (`WebEngine RemoteDebugging`) gives access to everything in the web engine.** Turning it on needs a fresh PIN, shows a warning alert and logs a warning with the end time. It **switches itself off after `remoteDebuggingMinutes`** (default 30, 5 to 240). The macro stores the end (`remoteDebuggingUntil`) before it switches debugging on, so a restart, even after the end has passed, still switches it off. A restart never extends a stored end: the macro keeps it, or shortens it to now plus `remoteDebuggingMinutes`. Remote debugging that is on without this macro having set it (web interface, left on over a restart) gets the same countdown. If the device refuses to switch it off, the macro asks again every minute. If the macro itself is switched off or deleted while remote debugging is on, nothing switches it off any more. Switch it off first (`xConfiguration WebEngine RemoteDebugging: Off`).

This enforcement always runs, also when the capability probe found no row for it, and also without a valid PIN. There is then no panel and nobody can switch debugging on through this macro, but whatever is on, at the start or later, is still switched off after the time.

It fails safe when the state can't be read at the start. With a stored end, the macro switches debugging off, and asks again every minute until the device took it, logging a warning. Without one, it reads again after a minute, follows the state if it can read it now, and switches debugging off if it still can't. An admin who wants it switches it on again and gets the time limit. The macro closes the countdown only when it knows the device is off.

### Hide all UI

**HideAll can lock you out of the panel's button.** Switching **Hide all UI on** needs a fresh PIN and then asks once more. The question says how to undo it. Its first option cancels, only "Hide all" hides the UI, and after 60 seconds without an answer the toggle goes back. To undo it, go to the web interface of the device, `UserInterface` > `Features` > `HideAll`, or run `xConfiguration UserInterface Features HideAll: False`.

### Logs and web history

**Logs never contain the PIN, query strings or typed addresses beyond the host.** The macro logs a typed or opened address as scheme and host only (`https://example.com`), not even the first path segment. It never logs typed search terms. It logs errors of `WebView Display` with `redactText(message)` only.

**The web history can hold a link that is a secret by itself.** It lives in `Settings_Pro_Storage` (`webHistory`) and keeps scheme, host and path of the addresses that were opened, newest first. It holds **no user name or password, no query, no fragment**, and **never a search**: search results are not remembered at all. The macro cuts entries to that form again when it reads them. The path stays, so a sharing link (for example of a cloud drive) can be opened again by anyone who unlocks the panel or reads the storage macro. **Clear web data** also empties the history.

### Web addresses

The macro opens only `http` and `https` addresses (see Web rules) and refuses an address with `user:password@`. With `webAllowedHosts` set, the panel opens only those hosts. It does not limit where a link inside the page leads: from an allowed page a user can reach any other one.

Late answers are checked again. The answers to the web address question and to the Recent question ask the PIN gate again before anything is opened: free inside the unlock window, a PIN prompt after it. Both questions carry `Duration` (ASSUMED for the address question, see below), so the dialog goes away when the macro stops listening. An answer that still arrives late gets the alert "The input expired".

The macros don't talk to the network themselves. The device shows the web view.

## Install

1. Build or take `dist/Settings_Pro.js`.
2. In the Macro Editor of the device, create a macro with the name `Settings_Pro` and paste the content of the file.
3. **Set `pin`** in the configuration block at the top, right below the banner. Save and enable the macro.
4. If the upstream "Settings Pro" sample is installed, disable or delete that macro and remove its panel by hand (UI Extensions Editor). This macro doesn't touch panels of other macros.

The macro creates its storage macro `Settings_Pro_Storage` and the panel `prjSP_panel` itself. The storage holds the hash of the saved panel, the PIN lockout state and the keys `ultrasoundOn`, `foreground`, `webHistory`, `hideAllDuringCall`, `hideAllByPanel`, `remoteDebuggingUntil` and `support`. `support` is what the device offered when a capability probe last gave a definite answer. When a later probe gives none (a timeout), that answer is used, so rows don't come and go and the panel isn't saved again for nothing. Without a valid PIN the macro still creates the storage macro, because it keeps the remote debugging end there.

## Configuration

At the top of the macro. Values edited on the device take effect after you save the macro. A wrong value falls back to the default with a warning in the log, except `pin`.

| Option | Default | Meaning |
|---|---|---|
| `pin` | `''` | **Required.** 4 to 8 digits as text, for example `'4711'` |
| `unlockMinutes` | `5` | How long a correct PIN unlocks the panel, 1 to 60 |
| `remoteDebuggingMinutes` | `30` | Remote debugging switches itself off after this many minutes, 5 to 240 |
| `location` | `'ControlPanel'` | `'ControlPanel'` (settings area), `'HomeScreen'`, `'HomeScreenAndCallControls'` or `'CallControls'` |
| `icon` | `'Sliders'` | The RoomOS icon of the button |
| `searchUrl` | `'https://duckduckgo.com/?q={q}'` | Where text that is not a web address is searched. It must start with `https://` or `http://` and have a host without `user:password@`. `{q}` must come after the host (after the first `/`, `?` or `#`). Otherwise the default is used with a warning |
| `webAllowedHosts` | `[]` | Empty: any http(s) address can be opened. Otherwise the panel opens only these hosts (links inside a page are not limited): `'example.com'` (exactly that host) or `'.example.com'` (every host below it, not `example.com` itself). Others are refused with an alert. A search uses the host of `searchUrl`, which must be in the list too. A list without a usable entry allows no address (fail-closed) |
| `showUiDuringCalls` | `false` | See HideAll during calls |
| `restoreUiOnStandby` | `false` | `true`: a user interface that was hidden with "Hide all UI" of this panel is shown again when the device goes into standby. What somebody else hid (USB mode, the web interface) stays hidden |
| `language` | `'auto'` | `'auto'` follows the device language (German gives German, anything else English). `'en'` / `'de'` forces one |
| `texts` | `{ en: {}, de: {} }` | Overrides of single texts, see below |

Keys of `texts`: `panelName`, `pageGeneral`, `pageAudio`, `pageImmersive`, `pageWeb`, `rowUltrasound`, `rowHideAll`, `rowHalfwake`, `rowSpeakerTrack`, `rowUsbc`, `rowShareAudio`, `rowPreset`, `rowScale`, `rowX`, `rowY`, `rowOpacity`, `rowWeb`, `rowKeepWebData`, `rowClearWebData`, `rowDebugging`, `buttonStart`, `buttonStop`, `buttonOpen`, `buttonRecent`, `buttonClear`, `presetCenter`, `presetBottomLeft`, `presetBottomRight`, `alertTitle`, `commandFailedText` (`{what}`), `urlTitle`, `urlText`, `urlPlaceholder`, `urlSubmit`, `webViewTitle`, `invalidTitle`, `invalidText`, `openFailedText`, `hostRefusedText`, `inputExpiredText`, `recentTitle`, `recentText`, `recentEmptyText`, `clearedText`, `clearFailedText`, `debuggingTitle`, `debuggingText` (`{minutes}`), `debuggingFailedText`, `hideAllTitle`, `hideAllCancel`, `hideAllConfirm`, `hideAllText`, `hideAllStandbyText` and the PIN texts (`pinTitle`, `pinText`, `pinPlaceholder`, `pinSubmit`, `pinFailTitle`, `pinLockedTitle`, `pinLockedText`, `pinConfigInvalidTitle`, `pinConfigInvalidText`).

## Rows

Every row follows the configuration of the device: the macro reads it at start and follows the change events of the setting. The immersive share rows have no status at all and follow the values kept in the storage. A row exists where its path is documented or readable. The last column names the devices where this is expected (ASSUMPTIONS, see below). The tests use the profiles Room 55, Desk Pro, Codec Pro and Board Pro.

| Page | Row | Widget | Changes | Expected on |
|---|---|---|---|---|
| General | Ultrasound | `prjSP_ultrasound` (toggle) | `Configuration Audio Ultrasound MaxVolume`. Off remembers the current level in the storage (`ultrasoundOn`, unless it is 0) and sets 0. On sets the remembered level, or the maximum of the value space when nothing is remembered. The toggle shows On when the level is above 0 | devices with proximity |
| General | Hide all UI | `prjSP_hideall` (toggle) | `Configuration UserInterface Features HideAll` `True` (fresh PIN, then a question) / `False` | all with the setting |
| General | Disable halfwake | `prjSP_halfwake` (toggle) | `Configuration Standby Halfwake Mode`: On = `Manual`, Off = `Auto` | devices with halfwake |
| General | SpeakerTrack diagnostics | `prjSP_st_start`, `prjSP_st_stop` (buttons) | Commands `Cameras SpeakerTrack Diagnostics Start` / `Stop`, only when both commands exist | devices with SpeakerTrack |
| Audio | USB-C input level | `prjSP_usbc` (slider), `prjSP_usbc_text` | `Configuration Audio Input USBC 1 Level`, range from the value space (integer), sent at most every 200 ms. The text shows the rounded level in dB (`Math.round`) | Desk Pro and other devices with a USB-C audio input |
| Audio | Share audio always | `prjSP_shareaudio` (toggle) | `Configuration Audio Input HDMI 1 VideoAssociation MuteOnInactiveVideo`: On (always share) = `Off`, Off = `On` | devices with HDMI input 1 |
| Immersive Share | Position / Scale / X / Y / Opacity | `prjSP_fg_preset` (GroupButton center, bottom left, bottom right), `prjSP_fg_scale`, `prjSP_fg_x`, `prjSP_fg_y`, `prjSP_fg_opacity` (sliders) | Command `Cameras Background ForegroundParameters Set` (X, Y, Scale, Opacity), only when the command exists. Sent at most every 200 ms, and only after a slider actually changed: a touch that leaves the value alone sends nothing. The ranges come from `xapi.doc()` of the command where it has them, else 0 to 100 (Scale: 1 to 100). There is no status for these values. The sliders start from the last values in the storage (`foreground`), with defaults (scale 40, x 50, y 50, opacity 100). The storage holds what was last sent and accepted, written when a preset was chosen, or when a drag has ended after an accepted PIN (also when the finger left the slider while the PIN prompt was open) and the last send is done | devices with background segmentation |
| Web | Open... / Recent | `prjSP_web_open`, `prjSP_web_recent` (buttons) | `UserInterface Message TextInput Display` (FeedbackId `prjSP_url`, `Duration` 120 s), then, after the gate was asked again, `UserInterface WebView Display`. `Recent` shows a `Prompt` (FeedbackId `prjSP_recent`, `Duration` 120 s) | all |
| Web | Keep web data | `prjSP_keepwebdata` (toggle) | `Configuration RoomCleanup AutoRun ContentType WebData`: On (keep) = `Off`, Off = `Daily`. Only when the value space has both values | devices with the setting |
| Web | Clear web data | `prjSP_web_clear` (button) | Command `WebEngine DeleteStorage` (fresh PIN), and the web history is emptied. The alert ("deleted" or "could not be deleted") comes after the result. If `xapi.doc()` of the command has a `Type` parameter with a value space, the value that contains `All` is sent, else the first value, which is logged once. Otherwise no arguments | devices with the command |
| Web | Remote debugging | `prjSP_debugging` (toggle) | `Configuration WebEngine RemoteDebugging` `On` (fresh PIN) / `Off` (no PIN), with the safeguards above | devices with a web engine |

After a failed command the widget shows the value of the device again (read from the device; for immersive share, the last values the device accepted).

## Web rules

The macro handles what is typed into "Open..." like this:

1. A text that starts with a scheme (`name:`) must be `http:` or `https:`. Anything else (`javascript:`, `file:`, `data:`, `ftp:`, ...) is **refused with an alert**, and nothing is opened. `host:port` (`localhost:8080`, `example.com:8080/x`) is not a scheme.
2. A text that contains a `.` and no spaces, or that is `host:port` (`localhost:8080`), is an address. Without a scheme it gets `https://` (`youtube.com` becomes `https://youtube.com`).
3. Anything else is a search: `searchUrl` with `{q}` replaced by `encodeURIComponent(text)` (`a b` becomes `https://duckduckgo.com/?q=a%20b`).
4. An empty entry does nothing. The macro refuses control characters, addresses without a host, addresses longer than 2000 characters, addresses with `user:password@` and addresses with a backslash or `%` in the host part, with the "cannot open this" alert.
5. With `webAllowedHosts` set, a host that is not in the list is refused with an alert. This applies to a search too when the host of `searchUrl` is not in the list, and to an entry of "Recent" whose host was removed from the list.

The history keeps typed addresses (not searches) that were shown successfully, in `Settings_Pro_Storage` (`webHistory`) as scheme, host and path only, without user name, password, query or fragment. Newest first, without duplicates, at most 5, over restarts. "Recent" shows the entries as options of a prompt. Choosing one opens it again and moves it to the front. "Clear web data" empties the list.

## HideAll during calls

This applies with `showUiDuringCalls: true`. When the number of active calls (`Status SystemUnit State NumberOfActiveCalls`) goes above 0 and `UserInterface Features HideAll` is `True`, the macro sets it to `False` and remembers that in the storage (`hideAllDuringCall`). When the calls drop to 0, it sets `True` again. A restart in the middle of a call still restores it, and the macro also handles a call that is already running when it starts. If someone changes HideAll during the call (web interface, or the toggle of this panel), the macro doesn't touch it afterwards. If the macro can't restore it, the restore stays pending and is tried again at the next change of the calls. With `false` (default) the macro never changes HideAll because of a call (the upstream sample forced it to `False` for good).

The toggle of this panel counts as the user's decision only after its write worked. A failed write leaves the restore pending. Switching HideAll on in the panel needs a fresh PIN.

Known limit: the macro stores the flag before it switches HideAll off. If it restarts exactly between the two, it finds the flag set and HideAll still on, and can't tell that from someone who switched it on again. It then leaves HideAll on for the rest of that call, so the UI stays hidden, and clears the flag when the calls end. A stored flag is also restored after the call when `showUiDuringCalls` has been set to `false` in the meantime (it undoes what the macro switched off).

## Differences to the upstream sample

- Every change needs a PIN (upstream: none, also for remote debugging, HideAll and clear web data). Remote debugging switches itself off.
- The listener for the non-existent widget `settingspro-selfview` is gone. Widgets are matched by their exact id (`prjSP_...`).
- HideAll is no longer forced to `False` for good on a call. It is restored (option `showUiDuringCalls`).
- Ultrasound is restored to the previous level, not to 70.
- `On`/`Off` of the device and `on`/`off` of the widgets are mapped in one place.
- No unhandled rejections: every xAPI call is awaited and guarded.
- URLs: `https://` is added, search terms are encoded, only http(s), history in the storage, not in memory.
- The "web data deleted" alert is shown after the result.
- Slider commands are throttled (200 ms) with the last value sent.
- The immersive share sliders are initialised, and there is an opacity slider.
- No `parseInt` truncation in the dB text (`Math.round`).
- Rows only where the device has the xAPI (USB-C, HDMI 1 audio, SpeakerTrack, background segmentation).
- English and German texts.

## ASSUMPTIONS, to verify on a device

- These paths are taken from the upstream sample and from the RoomOS documentation as remembered: `Configuration Standby Halfwake Mode` (`Auto` / `Manual`), `Configuration RoomCleanup AutoRun ContentType WebData` (`Off` / `Daily`), `Configuration WebEngine RemoteDebugging` (`On` / `Off`), `Configuration Audio Input USBC 1 Level` (integer), `Configuration Audio Ultrasound MaxVolume` (integer) and `Configuration Audio Input HDMI 1 VideoAssociation MuteOnInactiveVideo` (`On` / `Off`). The macro leaves a row out when `xapi.doc()` or a read says the path does not exist.
- `Command Cameras Background ForegroundParameters Set` takes the arguments `X`, `Y`, `Scale` and `Opacity` as whole numbers 0 to 100.
- `Command WebEngine DeleteStorage` works without arguments, or with a `Type` that `xapi.doc()` lists. `Command UserInterface WebView Display` takes `Url` and `Title`.
- The shape of `xapi.doc('Command ...')` is `{ Parameters: { Name: { ValueSpace } } }`, or the parameters at the top level. The ValueSpace is like that of a configuration (`Integer` with `Min`/`Max`, `Literal` with `Value`). It is used for the ranges of `ForegroundParameters Set` and the `Type` of `DeleteStorage`; where it doesn't fit, the defaults apply (0 to 100, Scale 1 to 100, no arguments).
- `Command UserInterface Message TextInput Display` accepts `Duration` (seconds), as the alert and the prompt do. If it doesn't, the dialog stays until it is answered or closed, and a late answer gets the alert "The input expired".
- `PageClosed` / `PageOpened` events carry the `PageId`. When the user moves between the pages of the panel, they come in either order (closed then opened, or opened then closed), and the panel stays unlocked.
- When `UserInterface Features HideAll` is `True`, the button of the panel may not be reachable on the device. Switch it off in the web interface.

## Device test (Room 55)

| # | Check | Expected | Result |
|---|---|---|---|
| 1 | Install and enable the macro with `pin: ''` | No panel; a warning in the log says to set `pin`; no panel `prjSP_panel` on the device | |
| 2 | Set `pin: '4711'`, save | Button "AV settings" with the Sliders icon in the settings area; `Settings_Pro_Storage` exists | |
| 3 | Open the button | Pages General, Audio (only if the device has the USB-C input level or HDMI 1 audio association), Immersive Share (only if the command exists) and Web; rows show the real state; no PIN asked | |
| 4 | Toggle "Hide all UI" | PIN prompt. Wrong PIN: the toggle goes back, nothing changes. Right PIN and "Hide all": HideAll changes (switch it back off at once) | |
| 5 | Close the PIN prompt without an entry | The toggle goes back to the device state | |
| 6 | Toggle another setting within 5 minutes | No new PIN prompt | |
| 7 | Close the panel, open it, toggle something | PIN prompt again (locked on page close) | |
| 8 | Unlock, send the device to standby, wake it, toggle something | PIN prompt again | |
| 9 | Enter 5 wrong PINs, then restart the macros and try again | Alert "Too many wrong PIN entries"; still locked after the restart; works again after 1 minute | |
| 10 | Ultrasound off, check `xStatus`/`xConfiguration Audio Ultrasound MaxVolume`, ultrasound on | Off sets 0; On restores the previous level (not 70) | |
| 11 | Ultrasound on without a stored level (delete `ultrasoundOn` from the storage, level 0) | Sets the maximum of the value space | |
| 12 | Disable halfwake on / off | `Standby Halfwake Mode` is `Manual` / `Auto` | |
| 13 | SpeakerTrack diagnostics Start / Stop | Diagnostics start and stop (Room 55 has SpeakerTrack) | |
| 14 | Share audio always on / off | `MuteOnInactiveVideo` is `Off` / `On` | |
| 15 | Immersive share: preset, then the four sliders | The foreground moves; the sliders don't jump back; after a restart the sliders show the last values | |
| 16 | Open... `youtube.com` | Web view with `https://youtube.com` | |
| 17 | Open... `a b` | Web view with a DuckDuckGo search for `a b` | |
| 18 | Open... `javascript:alert(1)` and `file:///etc/passwd` | Alert "Only http and https..."; nothing opens | |
| 19 | Recent after opening 7 different pages | The last 5, newest first; a choice opens the page; the list survives a restart of the macros | |
| 20 | Keep web data on / off | `RoomCleanup AutoRun ContentType WebData` is `Off` / `Daily` | |
| 21 | Clear web data | The alert comes after the command finished; "deleted" on success | |
| 22 | Remote debugging on | Warning alert; `WebEngine RemoteDebugging` is `On`; the log shows a warning with the end time | |
| 23 | Wait `remoteDebuggingMinutes` (or set 5) | The toggle goes off by itself and the setting is `Off` | |
| 24 | Remote debugging on, restart the macros, wait for the end | Still off on time after the restart | |
| 25 | `showUiDuringCalls: true`, HideAll on, start a call, end it | HideAll off during the call, on again after | |
| 26 | Same, restart the macros in the middle of the call, end the call | HideAll is restored | |
| 27 | Same, switch HideAll on by hand during the call, end the call | HideAll stays on; the macro doesn't touch it | |
| 28 | Look through the log for the PIN and for URLs with `?` | Neither appears | |
| 29 | Device language German | Texts in German ("Technik-Einstellungen", "Allgemein") | |
| 30 | Restart the macros | No second button; no warnings in the log; widgets show the real state | |
| 31 | Desk Pro: Audio page, move the USB-C slider | The level and the dB text follow; one PIN for the whole drag; the setting follows the slider | |
| 32 | A device without USB-C input level and without SpeakerTrack | No USB-C row (and no Audio page if HDMI 1 audio is missing too) and no SpeakerTrack row in the panel | |
| 33 | Unlock with the PIN, then switch between the pages of the panel (General, Audio, Web) | No new PIN prompt; closing the panel and opening it again asks for the PIN | |
| 34 | Change the device language while the panel is open, then close the panel | The panel is saved again only after it is closed (texts in the new language afterwards) | |
| 35 | Unlock, then switch remote debugging on, Hide all UI on, and Clear web data | Each asks for the PIN again (fresh PIN) although the panel is unlocked; remote debugging off needs no PIN | |
| 36 | Switch Hide all UI on | A question with the way back. "Cancel", or no answer for 60 seconds: the toggle goes back. "Hide all": the UI is hidden. Undo it in the web interface (`UserInterface` -> `Features` -> `HideAll`) or with `xConfiguration UserInterface Features HideAll: False` | |
| 37 | Switch remote debugging on in the web interface of the device, wait `remoteDebuggingMinutes` | The macro switches it off after that time; the log shows a warning with the end time | |
| 38 | Same with `pin: ''` (no panel) | It is switched off after the time as well; remote debugging that was on when the macro started is switched off too | |
| 39 | Open..., wait more than 2 minutes, then answer the address question (if it is still on the screen) | The dialog goes away by itself; a late answer shows "The input expired" and opens nothing | |
| 40 | Open... `example.com/a?token=1#x`, then Recent | The page opens with the full address; the Recent list shows `https://example.com/a` (no query, fragment or search) | |
| 41 | Open... `https://user:pass@example.com` | Alert "Only http and https web addresses can be opened"; nothing opens | |
| 42 | Set `webAllowedHosts: ['example.com']`, open `example.com`, `www.example.com` and a search | Only `example.com` opens; the others show the "not on the list of allowed hosts" alert | |
| 43 | Clear web data | The web history is empty afterwards (Recent shows the hint) | |
