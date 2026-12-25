# Language_Selector

Adds a button to the home screen that lists the languages of the device **in their own language** ("Deutsch", "English", "Français", ...). One tap on a language sets the UI language of the device (`Configuration UserInterface Language`). The active language is highlighted, also when someone changes it elsewhere (web interface, other macros). Optionally the macro asks for a confirmation, closes the panel after the selection, and goes back to a default language on standby, halfwake, at the end of a call or some minutes after the last selection. That helps in shared rooms, where a guest switches the room to their language and the next meeting should start in the usual one.

Rewrite of the "Language Selector" sample from [CiscoDevNet/roomdevices-macros-samples](https://github.com/CiscoDevNet/roomdevices-macros-samples) (MIT License, Copyright (c) 2018 Cisco Systems). The licence text is in the banner of the macro. Differences to the sample:

- Widgets are matched by their exact id (`prjLANG_list`). The sample reacted to every widget of every macro whose id started with `lang`, and an unknown key silently switched the device to English.
- The PanelId is `prjLANG_panel`. The sample's `panel_1` collided with other samples.
- A table of native names and a configurable list replace a 26-case switch and 7 hardcoded languages. Languages the device does not support are skipped, with a log line.
- The current language is highlighted even when the list was edited. No button is highlighted when the current language is not in the list.
- The revert goes back to a configured or remembered default language, not a hardcoded one. It has more triggers than standby and never closes a panel. On standby the sample called `Panel Close` without a PanelId, which closes whatever panel is open.
- Texts in English and German.

Requires RoomOS 11.28+. Not supported by Cisco TAC.

## Install

1. Build or take `dist/Language_Selector.js`.
2. In the Macro Editor of the device, create a macro named `Language_Selector` and paste the file into it.
3. Optionally edit the configuration block at the top, right below the banner. Save and enable the macro.
4. If the upstream "Language Selector" sample is installed, **disable (or delete) that macro and remove its panel `panel_1` by hand** (web interface, UI Extensions Editor). This macro doesn't touch `panel_1`, because other samples use the same id.

The macro creates its storage macro `Language_Selector_Storage` and the panel `prjLANG_panel`.

## Configuration

The settings are at the top of the macro. Changes on the device take effect when you save it.

| Option | Default | Meaning |
|---|---|---|
| `languages` | `['German', 'English']` | The languages offered, in this order, as RoomOS enum values (`English`, `EnglishUK`, `German`, `French`, `FrenchCanadian`, `Spanish`, `SpanishLatin`, `Italian`, `Dutch`, `Norwegian`, `Swedish`, `Danish`, `Finnish`, `Polish`, `Portuguese`, `PortugueseBrazilian`, `Russian`, `Turkish`, `Czech`, `Hungarian`, `Japanese`, `Korean`, `ChineseSimplified`, `ChineseTraditional`, `Arabic`, `Hebrew`, `Catalan`). Up to 4 languages use one column, more use two. A value without a native name in the table is shown as it is |
| `location` | `'HomeScreen'` | `'HomeScreen'`, `'HomeScreenAndCallControls'`, `'CallControls'`, `'ControlPanel'` or `'Hidden'`; an invalid value falls back to `'HomeScreen'` with a warning |
| `icon` | `'Language'` | The RoomOS icon of the button |
| `defaultLanguage` | `'auto'` | The language a revert goes back to, see below |
| `revert` | `{ onStandby: true, onHalfwake: false, onCallEnd: false, afterMinutes: 0 }` | When the language goes back to the default, see below |
| `closeAfterSelect` | `true` | Close the panel after a language was selected |
| `confirm` | `false` | Ask "Change the language to ...?" (OK / Cancel) before a language is set |
| `language` | `'auto'` | Language of the texts of this macro: `'auto'` follows the device language (German -> German, otherwise English), `'en'` / `'de'` forces one |
| `texts` | `{ en: {}, de: {} }` | Overrides of single texts: `panelName`, `confirmTitle`, `confirmText` (with `{language}`), `ok`, `cancel`, `alertTitle`, `failedText` (with `{language}`) |

### The list of languages

The macro asks the device which values `UserInterface Language` accepts. It logs configured entries that the device doesn't support once (warning) and skips them. It also skips a language listed twice and an entry that is not a text. If the device can't tell its value space, the macro uses the list as configured. A language the device rejects then shows an alert when it is tapped. If no language is left, the macro logs an error and installs no panel.

### Default language

With `'auto'` (the default), the default is the language that was active **when the macro first started on this device**. The macro stores it once in `Language_Selector_Storage` (key `defaultLanguage`, as `{ language, capturedAt }`; it also reads the older plain text). After that it keeps it, through restarts and when somebody changes the language later. The default in use is logged at every start. A stored default that the device doesn't support is replaced by the current language (warning). If the language can't be read at the first start, the first language event becomes the default.

The name of the macro is the key in the storage, so **renaming the macro captures the default again**. To make the current language the new default, or to forget the stored one, do this:

1. In the Macro Editor, delete the entry `defaultLanguage` of `Language_Selector` in the macro `Language_Selector_Storage`.
2. Set the device language you want.
3. Restart the macro (disable and enable it).

To start from scratch, delete the whole macro `Language_Selector_Storage` before the restart.

An explicit value such as `'German'` always wins, and nothing is stored. Like the list, it must be supported by the device. Otherwise the macro logs a warning and switches reverting off.

### Revert

The language goes back to the default when one of these happens; `revert` switches each on or off.

| Option | Trigger |
|---|---|
| `onStandby` | `Standby State` becomes `Standby` |
| `onHalfwake` | `Standby State` becomes `Halfwake` |
| `onCallEnd` | the number of active calls drops to 0 |
| `afterMinutes` | N minutes after the last selection made **with this panel** (0 = off; at most 10080). A selection restarts the time. If a call is active when the time is up, the revert waits for the call to end |

How a revert behaves:

- It happens only when the current language differs from the default.
- It never closes a panel and never shows a prompt.
- The deadline of `afterMinutes` is stored when the timer starts (`revertAt` in `Language_Selector_Storage`) and cleared when the revert is done. It survives a restart of the macro runtime or saving the macro. A deadline in the future arms the timer again. One in the past reverts at the start, or after the call if one is active. A language changed elsewhere (web interface, other macros) doesn't start the time.
- Tapping the language that is already active also counts as a selection. It closes the panel (with `closeAfterSelect`) and restarts the `afterMinutes` time.
- If the device rejects the revert, the macro tries again after 60 s, with at most 3 tries in all. It then logs an error, and the language stays as it is until the next trigger. A new selection with the panel drops a revert that is waiting for its retry.
- A selection, a revert and the re-install of the panel run one after the other, never at the same time.
- A revert to the default also changes the language of the other macros of the collection (see below).

## Interplay with other macros and `SettingsMenu Locked`

### Shared language

The other macros of this collection (Soft_Mute, ...) show their texts in the UI language of the device. When this panel switches the language, their panels follow. So does the panel of this macro: it is saved again with texts in the new language (German for a German UI, English otherwise), and the highlight is set again. The panel is never saved while its page is open, because saving may close it on the device. After a language change with the page open, it is saved when the page closes or another page opens. That makes `closeAfterSelect: false` reliable.

### Locking the settings menu

With `xConfiguration UserInterface SettingsMenu Mode: Locked`, users cannot change the language in the device settings. This macro is then their only way to change it, and only to the languages you list. The revert gives the next meeting the usual language again.

### Closing the panel

After a selection the macro sends `UserInterface Extensions Panel Close` only when its own page (`prjLANG_page`) is the open one. It tracks this with the `PageOpened` and `PageClosed` events. It never closes a panel of another macro.

### Confirmation

The prompt uses the FeedbackId `prjLANG_confirm_<Language>`. Only the answer to the question that is open now counts. Answers to other prompts and to older questions are ignored. The prompt expires after 30 s and then changes nothing, and a late answer is ignored. A revert or a newer selection also cancels the open question.

### Widgets

Events are matched by exact id. `prjLANG_list2`, `language` or any widget of another macro does nothing.

## Device test (Room 55, German UI)

Preparation: Room 55 with RoomOS 11.28+, `UserInterface Language: German`, default configuration, upstream sample disabled.

| # | Check | Expected | Result |
|---|---|---|---|
| 1 | Install and enable the macro | Button "Sprache / Language" with the language icon on the home screen; `Language_Selector_Storage` exists with `defaultLanguage: "German"` | |
| 2 | Open the button | Two buttons, "Deutsch" (highlighted) and "English" | |
| 3 | Tap "English" | Device switches to English, the panel closes, the button reads "Language / Sprache" | |
| 4 | Open the button | "English" highlighted | |
| 5 | Change the language in the web interface to French | No button is highlighted (French is not in the list) | |
| 6 | Change it back to English in the web interface | "English" highlighted again, without restarting the macro | |
| 7 | With English active, send the device to standby and wake it | Language is German again (revert to the stored default); log line "Standby state Standby: the language goes back to ..." | |
| 8 | German active, send the device to standby | No change, no log line about a revert | |
| 9 | Open the panel of this macro and close it with the X; change the language in the web interface; open another macro's panel (for example Soft_Mute); with `confirm: true` answer a prompt of this macro (tap a language first) | The other panel is not closed: the web interface change while the page was closed left no stale "page open" state, so the selection closes nothing | |
| 10 | Tap a language while the panel of this macro is open | Panel closes; with `closeAfterSelect: false` it stays open | |
| 11 | `confirm: true`, tap "English" | Prompt "Sprache auf English umstellen?" with OK and Abbrechen; Abbrechen changes nothing, OK switches | |
| 12 | `languages: ['German', 'Klingon', 'English']`, restart the macro | Log warning about "Klingon"; list shows German and English | |
| 13 | `languages: ['Klingon']`, restart the macro | Error "No language is left"; no panel is saved | |
| 14 | `defaultLanguage: 'English'`, switch to German through the panel, standby | Language is English after the standby | |
| 15 | `defaultLanguage: 'Klingon'` | Warning, no revert at standby | |
| 16 | `revert.onHalfwake: true`: select English, let the device go to halfwake | German again | |
| 17 | `revert.onCallEnd: true`: select English, start and end a call | German again after the call | |
| 18 | `revert.afterMinutes: 2`: select English, wait 2 minutes | German again after 2 minutes; a second selection restarts the time | |
| 19 | `revert.afterMinutes: 2`: select English, start a call before the 2 minutes are over, stay in it for longer | Language stays English during the call and goes back when the call ends | |
| 20 | `revert.afterMinutes: 2`: select English, disable and enable the macro within the 2 minutes | The revert still happens 2 minutes after the selection (the deadline is stored); wait longer than 2 minutes before enabling: it reverts at the start | |
| 21 | Upstream sample's `panel_1` still present, start the macro | `panel_1` is not touched | |
| 22 | `UserInterface SettingsMenu Mode: Locked` | The language cannot be changed in the settings, the button still works | |
| 23 | Restart the macro (disable and enable) | The panel does not flicker or close, the button stays on the home screen and the highlight is right | |
| 24 | Change the language with the web interface after the first start, then send the device to standby | The language goes back to the language of the first start (the stored default), not to the one set in the web interface | |
| 25 | Tap "English" and "Deutsch" quickly one after the other | The device ends on the language tapped last; the highlight shows it | |
| 26 | `confirm: true`, tap "English" and do not answer for 30 s | The prompt disappears. Answering is not possible any more; nothing changed | |
| 27 | `confirm: true`, tap "English" and let a revert happen (for example standby) while the prompt is open, then answer OK if it is still shown | The language does not change to English | |
| 28 | Open the panel of this macro and change the language in the web interface while it is open | The panel stays open (is not saved or closed); after closing it the button shows the texts of the new language | |
| 29 | `location: 'Hidden'`; `location: 'Nowhere'`; `icon: 'bad icon!'` | Hidden: no button on the screen; the invalid values log a warning and give the home screen and the `Language` icon | |
| 30 | `languages` with more than 4 entries | The buttons are in 2 columns | |
| 31 | `languages` with `Arabic`, `Hebrew`, `ChineseSimplified`, `Japanese`, `Korean` | The names are displayed correctly (right-to-left and CJK) | |
| 32 | `texts: { en: { panelName: 'Languages' } }`; `language: 'de'` on an English UI | The button reads "Languages"; with `language: 'de'` the texts are German although the UI is English | |
| 33 | Delete the entry `defaultLanguage` in `Language_Selector_Storage`, set another language, restart the macro | The new language is stored as the default (`{ language, capturedAt }`) and logged | |
| 34 | `closeAfterSelect: false`, German UI, open the panel and tap "English" | The panel stays open and is not saved while open; after closing it the button reads "Language / Sprache" and "English" is highlighted | |
| 35 | Make `Language_Selector_Storage` unavailable (full macro storage), change the panel (for example `icon`), restart the macro | The panel is saved again at the start; the log says "...the panel is saved on every start" |
