# Quick_Help

A help button for the touch panel of a Cisco RoomOS device. Each topic is one page with a few short lines of text, and
a topic can have a button that opens a guide web page. The texts are in English and German. The language follows the
device and changes live.

An original macro (MIT License, Copyright (c) 2026 Sebastian J. Spicker, see the banner). Requires RoomOS 11.28+. Not supported by Cisco TAC.

## Install

1. Build or take `dist/Quick_Help.js`.
2. In the Macro Editor of the device, create a macro with the name `Quick_Help` and paste the content of the file.
3. Optionally, edit the configuration block at the top, right below the banner. Save and enable the macro.

The macro creates the storage macro `Quick_Help_Storage` automatically. It holds only the hash of the saved panel, so
after a restart the macro saves the panel again only when its XML changed.

## Panel

- One button `prjQH_panel` at `location`, with the icon `Info` and the name "Instructions" ("Anleitung").
- Each topic has one page `prjQH_page_<id>`, named after the topic title. Each line is a row with a Text widget
  `prjQH_text_<id>_<n>`.
- A topic with a valid `url` shows its address as the **last text line** of the page (`prjQH_text_<id>_url`, see
  `showUrl`). It also gets a row with "Open web page" (`prjQH_guide_<id>`). If the device has
  `UserInterface WebView Clear`, that row also holds "Close web page" (`prjQH_close_<id>`).
- The texts are part of the XML, so there are no widget values to update. When the language changes, the macro builds
  the panel again and saves it only if the XML differs from the saved one.
- Widget events are matched exactly: the full id and the type `clicked`.

## Configuration

The configuration is at the top of the macro. Values edited on the device take effect after saving the macro. A wrong
value falls back to the default with a warning in the log. An invalid topic is skipped with a warning.

| Option | Default | Meaning |
|---|---|---|
| `location` | `'HomeScreen'` | Where the button is shown: `'HomeScreen'`, `'HomeScreenAndCallControls'` or `'ControlPanel'` |
| `builtInTopics` | `true` | Adds the built-in topics (see below) |
| `hideTopics` | `[]` | Ids of built-in topics to leave out. It hides only built-in topics, not your own: `usbmode`, `zoom`, `sip`, `report`, `reset`, `laptop`, `contact` |
| `topics` | `[]` | Your own topics, at most 8: `{ id, title: { en, de }, lines: { en: [...], de: [...] }, url?, webViewTarget? }`. A topic with the id of a built-in one replaces it |
| `contact` | all empty | The topic "Who to call": `{ name, phone, email, hours: { en, de } }`. Empty fields are left out. If all are empty, the topic is omitted |
| `showUrl` | `true` | Shows the address of a topic's guide as the last text line of its page, so people can type it on a phone. It is shown without `https://` and cut to 60 characters, counted as code points so that a character outside the BMP is never split. The 60th is `…` when cut. The "Open web page" button stays. A wrong value falls back to `true` with a warning |
| `webViewTarget` | `''` | Target of the guide web page: `''` (device default), `'Controller'` or `'OSD'`. A topic can override it, see below |
| `language` | `'auto'` | `'auto'` follows the device language (German gives German, anything else English). `'en'` / `'de'` forces one |
| `texts` | `{ en: {}, de: {} }` | Overrides of single texts: `panelName`, `openGuide`, `closeGuide` |

Topics:

- `id`: 1 to 20 characters of `a-z`, `0-9` and `_`, unique. It is part of the page and widget ids.
- `title`: text in `en` and/or `de`. A missing language shows the other one. `lines` works the same way, with an array
  of text per language. At least one language needs one line.
- There are at most 8 topics, own and built-in together. Own topics have priority. Built-in topics that come after
  the free slots are used up are left out with a warning.
- A topic has at most 8 lines. A line is cut after 200 characters, with one warning per cut topic.
- `url` (optional): `https` only, at most 500 characters, no spaces, a host, and no user information (`user:pw@`). A
  wrong URL drops the button with a warning, and the topic stays.
- `webViewTarget` (optional): `''`, `'Controller'` or `'OSD'`, validated like the global one. It applies to
  "Open web page" and "Close web page" of this topic and wins over the global `webViewTarget`. Here `''` means the device default,
  also when the global one is set. A wrong value is ignored with a warning, and the global one is used.
- The address line is an extra row: a topic with 8 lines and a `url` has 9 text rows.
- All text is escaped for the XML, so `<`, `>` and `&` are safe.

### Example

```js
export const config = {
  location: 'HomeScreen',
  builtInTopics: true,
  hideTopics: ['reset'],
  topics: [
    {
      id: 'printer',
      title: { en: 'Printing', de: 'Drucken' },
      lines: {
        en: ['The printer is in room 2.14.', 'Badge: hold your card on the reader.'],
        de: ['Der Drucker steht in Raum 2.14.', 'Ausweis: Karte an den Leser halten.']
      },
      url: 'https://intranet.example.com/printing'
    }
  ],
  contact: { name: 'IT service desk', phone: '+49 123 456', email: 'it@example.com', hours: { en: 'Mon-Fri 8-17', de: 'Mo-Fr 8-17 Uhr' } },
  webViewTarget: '',
  language: 'auto',
  texts: { en: {}, de: {} }
};
```

## Not included

There is no QR code for the guide. RoomOS 11 panels (UI extensions) have no image widget, and the collection has no QR
encoder. The address is shown as text instead (`showUrl`), so people can type it on their phone.

## Built-in topics

A topic for another macro is shown only when that macro is **active** **and** its button exists. The macro checks the
first with `Macros Macro Get` (names and `Active`, no content) and the second with `UserInterface Extensions List`. A
macro that is switched off gives no topic, and neither does one that saves no button (for example Help_Button without a
notification target). Room_Reset is the exception. Its topic needs only the active macro, and the sentence about the
"Reset room" button is added only when its button `prjRR_panel` exists.

Other macros may save their buttons after Quick_Help started, so the macro looks at the macros and buttons again
60 seconds after the start and then every 10 minutes. It builds the panel again only when the topics changed, and saves
it only when its XML changed. A look that fails changes nothing.

| Id | Title (en / de) | Shown when |
|---|---|---|
| `usbmode` | Meeting on my laptop / Meeting am Laptop | `USB_Mode_Version_2` is active and `prjUSB_widget_disabled` or `prjUSB_widget_enabled` exists |
| `zoom` | Join a Zoom meeting / Zoom-Meeting beitreten | `Join_Zoom` is active and `prjZOOM_join` exists |
| `sip` | Join a SIP meeting / SIP-Meeting beitreten | `SIP_Join` is active and `prjSIP_join` exists |
| `report` | Report a problem / Problem melden | `Help_Button` is active and `prjHELP_panel` exists |
| `reset` | After the meeting / Nach dem Meeting | `Room_Reset` is active (see above) |
| `laptop` | Laptop / HDMI | always |
| `contact` | Who to call / Wen anrufen | `contact` has at least one field |

The texts are short and generic. They name the buttons the other macros show ('Meeting on my laptop' / 'End laptop mode',
'Join Zoom', 'Other meeting (SIP)', 'Request help', 'Reset room'), with the German names in the German texts. A test compares them
with the default names in the sources of those macros. The texts promise nothing the macro was not asked to do. If you
renamed a button with the `texts` of that macro, replace the topic with your own (same id). The button is called
"Instructions" ("Anleitung") so that it does not clash with "Request help" of Help_Button.

## Web view

The "Open web page" button runs `UserInterface WebView Display { Url, Target? }`. "Close web page" runs
`UserInterface WebView Clear`, which clears all web views of the target. The user can also close the page on the
device.

The buttons are shown only when all of this holds (checked once at start):

- the command `UserInterface WebView Display` exists (`xapi.doc` answers for it; without `xapi.doc` the macro assumes it does not),
- `Configuration WebEngine Mode` is not `Off` (a value that cannot be read counts as on),
- the topic has a valid URL.

"Close web page" also needs the command `UserInterface WebView Clear`.

## ASSUMPTIONS, to verify on a device

Nothing below was seen on a Room 55. The tests use the mock.

- `UserInterface WebView Display` takes `Url` and an optional `Target` (`Controller` or `OSD`).
  `UserInterface WebView Clear` takes an optional `Target`. A Room 55 with a Touch 10 may not show a web view on the
  controller at all (`Target: Controller`). The page may show on the main screen (`OSD`) only, or not at all.
  `webViewTarget: ''` leaves the choice to the device.
- `xapi.doc('Command UserInterface WebView Display')` resolves on devices that have the command and rejects with a
  "no match" error on others.
- `Configuration WebEngine Mode` exists, and its value `Off` means that no web view works.
- The guide sites must allow being opened in the web engine of the device: https, and no login that needs a keyboard.
  This is not checked.
- A Text widget shows at least 200 characters, and the macro cuts longer lines. A page with 8 rows (plus the guide row)
  fits on the Touch 10 with scrolling.
- The macro does not cut page names (the topic titles). The device may cut very long titles.
- The button names in the built-in texts are the default names of the macros of this collection. A test checks them
  against their sources.
- `Macros Macro Get` without `Content` answers `{ Macro: [{ Name, Active }] }`, with `Active` being `'True'` or
  `'False'`. A macro without `Active` counts as active. `UserInterface Extensions List` lists the panels of all macros,
  hidden ones included, with their `PanelId`.
- The USB camera and microphone of the room can be chosen in the laptop app while USB mode is on, and the sound plays
  on the room display. This is the text of USB Mode's own welcome message.
- Saving a panel while its page is open can close the page on the device. A language change while the help is open may
  close it.

## Device test (Room 55)

| # | Check | Expected | Result |
|---|---|---|---|
| 1 | Install and enable the macro with the default configuration | No warning in the log, button "Instructions" (icon Info) on the home screen, `Quick_Help_Storage` created | |
| 2 | Open the button | One page per topic; at least "Laptop / HDMI" | |
| 3 | Install and enable Join_Zoom (its button is saved) | Page "Join a Zoom meeting" is added within 10 minutes (or after a restart of Quick_Help) | |
| 4 | Switch Join_Zoom off, restart Quick_Help | The page is gone | |
| 5 | Restart Quick_Help without any change | The panel is not saved again (no `Panel Save` in the log of the device) | |
| 6 | Change the UI language to German | Button "Anleitung", German page names and lines | |
| 7 | Change it back | English again; one save per change | |
| 8 | `hideTopics: ['laptop']` | The page "Laptop / HDMI" is gone | |
| 9 | Fill in `contact` | Page "Who to call" with the filled fields only | |
| 10 | Empty `contact` again | The page is gone | |
| 11 | Own topic with the id `laptop` | It replaces the built-in page in the same place | |
| 12 | Own topic with the id `Bad-Id` | One warning, topic skipped | |
| 13 | Own topic with 10 lines, one of 250 characters | 8 lines, one cut, one warning | |
| 14 | Own text with `<`, `&` and `>` | Shown as typed | |
| 15 | Topic with `url: 'https://...'` | "Open web page" is shown only if the device has the web view | |
| 16 | Tap "Open web page" | The page opens (note where: controller or screen) | |
| 17 | Tap "Close web page" | The page closes | |
| 18 | `url: 'http://...'` | Warning, no button, page stays | |
| 19 | `WebEngine Mode` Off, restart Quick_Help | No guide button | |
| 20 | `webViewTarget: 'OSD'`, then `'Controller'` | Note which target works on the Room 55 | |
| 21 | `location: 'ControlPanel'` | The button moves to the control panel | |
| 22 | Topic with a long `url` (over 60 characters after `https://`) | The last text line shows it without `https://`, cut with `…` at 60 characters; "Open web page" opens the full address | |
| 23 | `showUrl: false` | No address line; the buttons stay | |
| 24 | Two topics, global `webViewTarget: 'OSD'`, one topic with `webViewTarget: 'Controller'` | Each guide opens on its own target (note which work on the Room 55) | |
| 25 | Make `Quick_Help_Storage` unavailable (full macro storage), restart the macro | The panel is saved again at the start (storage unreadable, so the hash is unknown) | |
| 26 | Open a topic page, change the UI language in the web interface while it is open | The page stays open; after closing it the button shows the new texts (one save) | |
