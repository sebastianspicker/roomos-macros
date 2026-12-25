# Macro_Manager

A PIN-protected admin panel for the macros of a Cisco device. One button, by default in the settings area (`ControlPanel`), opens two pages:

- Overview shows the state of the macro runtime, how many macros are on, and the storage used by all macros ("X KB of Y KB (Z %)"), with a warning from `warnPercent`. It also shows the number of pending changes and the buttons Refresh and Apply changes.
- Macros has one row per macro with its version (when known) and size, for example `1-0-0 · 80.2 KB` (German: `80,2 KB`). Macros that may be switched have a toggle. The others show their state (`on`, `off` or `?`) as text.

A toggle only records the wish. Apply changes asks first, with the number of changes and a note that all macros restart. Then it switches the macros and restarts the macro runtime once.

Original macro for this collection. Requires RoomOS 11.28+. Not supported by Cisco TAC.

## Security model

### A PIN is required

`pin` must be 4 to 8 digits as text. Without a valid PIN **the panel is not installed**, and no widget handler is registered. A panel from an earlier start is removed. A missing PIN is logged as a warning, an invalid one as an error. There is no "no PIN" mode.

### Who can read the PIN

**The PIN is stored in the macro itself**, in the configuration block, as in the other macros of this collection. Anyone who can edit macros on the device (the Macro Editor, the web interface, the xAPI with a user that may use `Macros`) can read it, and can switch macros without this panel too. The PIN keeps people at the touch panel out. It is no protection against an administrator.

### The device is read only after the PIN

Opening the panel asks for the PIN first. Only then does the macro read the list, the sizes and the runtime state. It uses the PIN gate of Settings_Pro: an unlock window of `unlockMinutes`, a lockout after wrong entries, and a lock when the panel closes or on standby. Refresh and every toggle ask the gate (free inside the unlock window). **Apply changes always asks for a fresh PIN entry**, even inside the window. The answer "Apply" to the question uses the unlock window.

### What is visible without the PIN

The macro names of the last reading are rows of the saved panel (the panel XML), so anyone at the touch panel can see them without the PIN if the panel opens to that page. Sizes, states, the storage figures and the pending changes are not shown. When the panel locks (page closed, standby), those widgets are reset to a dash, and an open "Apply" question is taken down.

### Content and PIN

**The content of a macro is never logged, stored or shown.** It is read to measure its size and find its version, then dropped at once. Only names, sizes, versions and the Active state are used. **The PIN is never logged.**

## Switching rules

You can switch a macro on or off here **unless**

- it is Macro_Manager itself (its name on the device),
- its name ends in `_Storage` (every storage macro) or it is `Memory_Storage`,
- its name is in `protectedMacros`,
- its name is not a non-empty text, or the device did not report its Active state (shown as `?`).

Names are shown and logged cleaned up: control characters and lone surrogates become `?`, at most 64 characters. Commands use the real name. Both the shipped name `Macro_Manager` and the name the macro runs under are protected; if they differ, the macro warns at start.

Such rows show the state as text and have no toggle. The macro ignores a widget event for one of them (a stale or forged widget id).

Apply changes reads the list again first. It carries out a wish only for a macro that is still there, still switchable, whose state is known and is not in the wished state already. Each `Macros Macro Activate` / `Deactivate` and its result is logged (info). If at least one worked, the macro sends `Macros Runtime Restart` **once**. This restarts every macro, this one included, and the log line comes first. If none worked, an error alert is shown and the runtime is not restarted. Cancel, a question that ran out (120 s) or closing the panel changes nothing. Refresh drops all pending changes (after the PIN).

## Risks

**Any macro of the collection except USB_Mode_Version_2 and Settings_Pro is switchable by default**: Scheduler, Health_Monitor, Room_Reset, Meeting_End_Warning and so on. So is any other macro that is not a storage macro. **A deactivation survives macro runtime restarts and reboots** until someone switches the macro on again. List the safety-relevant macros in `protectedMacros`; USB_Mode_Version_2 is listed by default.

**Saving the panel closes it.** The panel on the screen is never saved while a page of it is open. When the list of macros has changed, the Overview shows "The list of macros changed. Close and open the panel again to see it." The same happens on the first opening after an install, when the panel has only a placeholder list. The panel is saved once every page of it is closed; open it again (with the PIN) to see the new rows. Until then the rows are those of the panel on the screen. A row whose macro is gone shows a dash and its toggle does nothing; the others are found by name.

## Install

1. Build or take `dist/Macro_Manager.js`.
2. In the Macro Editor of the device, create a macro named `Macro_Manager` and paste the file into it.
3. **Set `pin`** in the configuration block at the top, right below the banner. Save and enable the macro.

The macro creates its storage macro `Macro_Manager_Storage` (only with a valid PIN) and the panel `prjMM_panel`. The storage holds the hash of the saved panel, the PIN lockout state and the names of the panel rows (`rows`, no content).

Without a PIN the macro installs no panel and creates no storage, but the start check (below) still logs.

## Configuration

The settings are at the top of the macro. Changes on the device take effect when you save it. A wrong value falls back to the default with a warning in the log, except for `pin`.

| Option | Default | Meaning |
|---|---|---|
| `pin` | `''` | **Required.** 4 to 8 digits as text, for example `'4711'` |
| `unlockMinutes` | `5` | How long a correct PIN unlocks the panel, 1 to 60 |
| `location` | `'ControlPanel'` | `'ControlPanel'` (settings area), `'HomeScreen'`, `'HomeScreenAndCallControls'` or `'CallControls'` |
| `icon` | `'Disc'` | The RoomOS icon of the button |
| `storageLimitKb` | `2048` | **ASSUMPTION:** about 2 MB for all macros together. Only decides the percentage and the warning; nothing is enforced. Whole number 1 to 1048576 |
| `warnPercent` | `80` | The warning (panel) and the warning log line (start check) start at this percentage, 1 to 100 |
| `protectedMacros` | `['USB_Mode_Version_2', 'Settings_Pro']` | Names that are listed but never switchable. USB_Mode_Version_2 is protected by default: switching USB mode off during a USB session leaves the room configured for USB mode. Settings_Pro is protected because it switches remote debugging off after a while; without it, remote debugging stays on. Set `[]` to switch both too. A single name as text is added to the default |
| `startupCheck` | `true` | One check 60 s after the start that only logs (see below) |
| `maxRows` | `30` | At most this many macros are rows (1 to 100), the switchable macros first, then the others, each group sorted by name (case-insensitive). The others are named in the log; their size still counts in the total |
| `language` | `'auto'` | `'auto'` follows the device language (German -> German, otherwise English), `'en'` / `'de'` forces one |
| `texts` | `{ en: {}, de: {} }` | Overrides of single texts, see below |

Keys of `texts`: `panelName`, `pageOverview`, `pageMacros`, `rowRuntime`, `rowCount`, `rowUsage`, `rowStatus`, `rowPending`, `rowNotice`, `buttonRefresh`, `buttonApply`, `unknown`, `noRowsText`, `stateOn`, `stateOff`, `countText`, `countUnknownText`, `hiddenText`, `usageText`, `usageAtLeastText`, `usageOkText`, `usageWarnText`, `pendingNone`, `pendingOne`, `pendingMany`, `alertTitle`, `readFailedText`, `nothingToApplyText`, `nothingChangedText`, `partlyFailedText`, `restartFailedText`, `applyTitle`, `applyText`, `applyMoreText`, `listChangedText`, `applyOption`, `cancelOption`, `inputExpiredText` and the PIN texts (`pinTitle`, `pinText`, `pinPlaceholder`, `pinSubmit`, `pinFailTitle`, `pinLockedTitle`, `pinLockedText`, `pinConfigInvalidTitle`, `pinConfigInvalidText`). Variables in `{braces}` must be kept.

## Versions

A row shows the version of the macro in front of its size. The macro reads it from the banner (`macros/shared/version.js`). For a bundle of this collection that is line 2 (`<Name> <a-b-c>`, for example `Call_Guard 1-0-0`). For USB_Mode_Version_2 it is the `Version:` line of its first comment block.

The macro takes only text of the form `1-0-0` from the content, and looks only at the first 2000 characters. The content must start with a comment; a BOM and leading blank space are ignored. A macro without such a banner (a storage macro, someone else's macro, one whose banner was edited) shows only its size, as does a macro whose content could not be read. Health_Monitor lists the same versions in its daily summary. The version is not stored but read again with the sizes, whenever the list is read.

## Sizes and the storage

The macro reads sizes for at most 60 s in total. After the first timeout, or when the time is used up, the remaining sizes are unknown ("at least").

The size of a macro is the number of **UTF-8 bytes** of its content. It is computed by hand: `ä` is 2 bytes, an emoji 4. Sizes are read one macro after the other (`Macros Macro Get { Name, Content: 'True' }`).

A size that cannot be read is **unknown** (`?`), never 0, and the total is shown as "at least X KB of Y KB". The total is the sum of the known sizes, the storage macros included. The percentage is rounded down. The warning appears when the exact value is `warnPercent` or more.

### Start check

With `startupCheck: true` the macro reads the list and the sizes once, 60 s after the start. The log gets an info line with the total and percentage, or a warning from `warnPercent`. It never asks for the PIN, shows nothing and doesn't touch the panel; its only command is `Macros Macro Get`.

## The panel

At start the macro saves the panel from the rows it remembered last time (`rows` in the storage), so a restart with nothing changed saves nothing. After a first start the panel has one text row until it has been opened, closed and opened again.

When the first page of the panel is opened and the PIN is right, the macro reads the list. If it differs from the panel rows (a macro added or removed, or one that became or stopped being switchable), the panel is saved after it was closed (see Risks), and the new rows show the next time it opens.

The widget ids are index-based (`prjMM_macro_<i>`, `prjMM_size_<i>`). The macro keeps the map from index to name in memory and rebuilds it with the panel. A change of the language saves the panel again, but not while a page of it is open.

## ASSUMPTIONS, to verify on a device

Everything below is a guess from documentation, not seen on a Room 55. The tests use the mock. Collection_Probe asks `Command Macros Runtime Status` (section E, the last question).

- `Macros Macro Get` without arguments answers `{ Macro: [{ Name, Active: 'True' | 'False' }] }`. A macro whose `Active` is missing or something else has an unknown state (`?`, no toggle).
- `Macros Macro Activate` and `Macros Macro Deactivate` take `{ Name }`. `Macros Runtime Restart` takes no argument and restarts every macro.
- `Macros Runtime Status` answers a text or an object. The macro shows a text as it is. Otherwise it shows the field `Status` or `State`, or else the simple fields as `name: value` (for example `Running`).
- `Macros Macro Get { Name, Content: 'True' }` returns the content as it was saved, so the banner is still line 2 of a macro of this collection (the version is read from there).
- About 2 MB (`storageLimitKb`, 2048) is the size for all macros together, the storage macros included.
- `Prompt Display` takes `Duration` (the question goes away by itself after 120 s), as in Settings_Pro.
- The `PageOpened` and `PageClosed` events of a page of the panel are fired when the panel is opened or closed (Collection_Probe Q25, Q26).
- The icon `Disc` exists.

## Device test (Room 55)

| # | Check | Expected | Result |
|---|---|---|---|
| 1 | Install and enable the macro with `pin: ''` | No panel; a warning tells to set `pin`; no `Macro_Manager_Storage`; after 60 s one info line "Macro storage: ..." | |
| 2 | Set `pin: '4711'`, save | Button "Macros (AV/IT)" in the settings area; `Macro_Manager_Storage` exists | |
| 3 | Open the button | PIN prompt first; after the right PIN the Overview shows the runtime state, the macro count, the storage and the note to close and open the panel again. Check what `Macros Runtime Status` shows | |
| 4 | Compare "Storage used" with the sizes in the Macro Editor | Same order of magnitude; compare a macro with `ä`, `€` or an emoji against its byte size | |
| 5 | Close the panel, open it again with the PIN, open the Macros page | One row per macro with its size; toggles for the others; Macro_Manager and the `_Storage` macros show `<size>, on` and have no toggle | |
| 6 | Check that every macro that is on shows `on` | If a state shows `?`, `Macros Macro Get` does not report `Active` as assumed | |
| 7 | Add a macro in the Macro Editor, open the panel, press Refresh, close and open it again | The note appears; the panel is saved only after it was closed; the new macro is a row | |
| 8 | Switch a test macro off with its toggle | Toggle off, Overview "1 change pending"; the macro is still on in the Macro Editor | |
| 9 | Apply changes (a PIN prompt comes first, also inside the unlock window), Cancel | Nothing changes, no restart | |
| 10 | Apply changes, Apply | The macro is off in the Macro Editor, the macro runtime restarts once (all macros restart, the log shows the Deactivate line first) | |
| 11 | After the restart open the panel | PIN prompt (the gate is new); the row shows the macro off; the panel was not saved again | |
| 12 | Switch the test macro on again and apply | Activate works, one restart | |
| 13 | Stage a change, press Refresh | Pending changes are dropped | |
| 14 | Stage a change, then deactivate the macro in the Macro Editor by hand, then Apply | The macro is skipped (already in the state), no restart, "There is nothing to change." | |
| 15 | Set `protectedMacros: ['<test macro>']` and save | The row has no toggle | |
| 16 | Wrong PIN, five times | Locked with an alert; nothing was read | |
| 17 | `storageLimitKb: 100` | Overview shows the warning; after a restart and 60 s the log has a warning line | |
| 18 | `maxRows: 3` | Three rows; the log names the others; the total still counts all macros | |
| 19 | Set the device language to German | German texts after the panel is saved again | |
| 20 | Run Collection_Probe | The answer of `Command Macros Runtime Status` matches the assumption above | |
| 21 | Open the Macros page | Each macro of this collection shows its version before the size (`1-0-0 · 80.2 KB`), compare with the banner in the Macro Editor; USB_Mode_Version_2 shows the version of the `Version:` line in its header; storage macros and macros of others show only the size | |
| 22 | With all macros of the collection installed, open the Macros page | The switchable macros are the first rows (USB_Mode_Version_2 is not among them); `_Storage` macros come last; with `maxRows` too small the log names the macros left out | |
| 23 | Default `protectedMacros`, find USB_Mode_Version_2 and Settings_Pro | The rows are listed without a toggle | |
