# Help_Button

A "Request help" button on the home screen of a Cisco RoomOS device. A tap asks for a category, and optionally for a description of the problem and a contact. The macro sends the request as JSON to a webhook, or to Webex or Microsoft Teams, with the room name, software, active calls, diagnostics warnings and the state of USB mode. A request that cannot be delivered is kept and sent again later. A pause between requests and a limit per hour keep the button from being flooded. Texts in English and German.

An original macro (MIT License, Copyright (c) 2026 Sebastian J. Spicker, see the banner). Requires RoomOS 11.28+. Not supported by Cisco TAC.

The basics:

- Without a target there is no button. The macro saves the button `prjHELP_panel` only when at least one notification target is usable. Otherwise it removes an earlier button and logs once: `No notification target is configured, the Help button is not shown`.
- Cancel sends nothing. Cancel, or dismissing any step, ends the request. An answer to a step no longer on the screen is dropped.
- The log holds nothing private. It shows the category and the result (`sent`, `queued` or `failed`), never the description or the contact. Of a URL it shows only the scheme and the host (`https://example.com/…`), never a path, a query or a header.
- The macro changes no device setting. An admin has to set up `HttpClient` (see below).

## Install

1. Build or take `dist/Help_Button.js`.
2. In the Macro Editor of the device, create a macro named `Help_Button` and paste the file into it.
3. In the configuration block at the top, right below the banner, put your webhook into `targets` (see below). Save and enable the macro.
4. Set up the HttpClient (see "HttpClient setup").

The macro creates its storage macro `Help_Button_Storage` itself.

## The flow

1. Someone taps the button "Request help" (German: "Hilfe anfordern"). If the pause or the hourly limit is not over, an alert says so and nothing else happens.
2. A prompt offers up to four categories and "Cancel". The defaults are Audio/video, Display/laptop, Call/meeting, Other (German: Audio/Video, Bildschirm/Laptop, Anruf/Meeting, Sonstiges). Its FeedbackId is `prjHELP_fb_category_<n>`, where `<n>` is the number of the request. The other steps use `prjHELP_fb_description_<n>` and `prjHELP_fb_contact_<n>`. Only the ids of the current request count, so a late answer to an earlier request is dropped.
3. With `askDescription` (default on) a text input "Describe the problem" follows (`prjHELP_fb_description_<n>`). The answer may be empty.
4. With `askContact` (default off) a text input asks for name, phone number or e-mail (`prjHELP_fb_contact_<n>`). The answer may be empty.
5. The macro sends, and an alert says "Thanks, the request was sent." If the request is kept because it could not be delivered right now, or delivery takes longer than 12 seconds and goes on in the background, it says "Thanks, the request is saved. It will be sent as soon as the connection works." If it was refused for good (for example HTTP 404): "Not sent. Please call AV/IT support."

A request left without an answer for `flowTimeoutSeconds` (default 300) is dropped, and what it still shows is taken down.

The macro reads the device state (active calls, diagnostics, USB mode, device info) when the button is tapped, not when it sends, so the request shows what the person saw.

## Configuration

The settings are at the top of the macro. Changes on the device take effect when you save it. A wrong value falls back to the default with a warning in the log. An unknown option also warns and is ignored.

| Option | Default | Meaning |
|---|---|---|
| `targets` | one webhook with an empty `url` | The list of targets (see below). An empty `url` or `token` is the placeholder: it is not a target and gives no warning |
| `allowHttp` | `false` | `true` also allows `http://` URLs (unencrypted; trusted networks only) |
| `categories` | the four above | 1 to 4 entries: a text, or `{ en: 'Audio/video', de: 'Audio/Video' }` (1 to 40 characters). The English text is what is sent |
| `askDescription` | `true` | Ask for a description |
| `askContact` | `false` | Ask for name, phone or e-mail. This is personal data (see "Security and privacy") |
| `cooldownSeconds` | `120` | 0 to 3600. The pause between two requests |
| `maxPerHour` | `6` | 1 to 100. At most this many requests within one hour |
| `flowTimeoutSeconds` | `300` | 30 to 3600. An abandoned request is dropped after this time |
| `language` | `'auto'` | `'auto'` follows the device language (German -> German, otherwise English), `'en'` / `'de'` forces one |
| `texts` | `{ en: {}, de: {} }` | Overrides of single texts: `panelName`, `categoryTitle`, `categoryText`, `optionCancel`, `descriptionTitle`, `descriptionText`, `descriptionPlaceholder`, `contactTitle`, `contactText`, `contactPlaceholder`, `next`, `send`, `alertTitle`, `alertSent`, `alertQueued`, `alertFailed`, `alertCooldown` (`{seconds}`), `alertHourly` (`{minutes}`), `messageTitle` (`{category}`) |

### Targets

`targets` is a list. The request goes to every usable target.

```js
targets: [
  // A generic JSON webhook (documented first, see the payload below)
  { type: 'webhook', url: 'https://example.com/hooks/help', headers: { 'Authorization': 'Bearer <token>' } },
  // Webex: a bot token and a room (or a person)
  { type: 'webex', token: '<bot token>', roomId: '<room id>' },          // or toPersonEmail: 'name@example.com'
  // Microsoft Teams: the URL of a Workflows (Power Automate) webhook
  { type: 'teams', url: 'https://...' }
]
```

A target may have an `id` (text or number). Waiting requests refer to a target by its place in the list, or its `id`. With an `id` you can move a target without dropping its waiting requests.

A target with an unknown type, `http://` without `allowHttp`, a missing token or headers that are not text is not usable. It is left out with a warning that names it by its place in the list (`targets[1]`) and never shows its values.

### The webhook payload

The webhook gets a `POST` with `Content-Type: application/json`, the `headers` of the target, and this body. The field names are English in any device language. `title` follows the language, and the category is its English text.

```json
{
  "title": "Help request: Audio/video – Room 55",
  "text": "The projector shows nothing",
  "severity": "warning",
  "fields": {
    "Category": "Audio/video",
    "Contact": "Anna, 1234",
    "Active calls": 0,
    "Diagnostics warnings and errors": 1,
    "Diagnostics": "The camera is not connected",
    "USB mode": "inactive"
  },
  "device": {
    "name": "Room 55",
    "productId": "Cisco Webex Room 55",
    "softwareVersion": "11.28.1.2 d1f9a4c7a1e"
  }
}
```

- `text` is the description, or an empty text if none was given. `Contact` is left out if none was given.
- `Active calls` is `SystemUnit State NumberOfActiveCalls`.
- `Diagnostics warnings and errors` counts the messages of `Status Diagnostics Message` with the level Warning, Error or Critical. `Diagnostics` shows the descriptions of the first three. Both are left out when the status cannot be read.
- `USB mode` is `active` or `inactive` as USB_Mode_Version_2 reports it on the macro bus, or `unknown` when no macro answers within 2 seconds.
- `device` comes from the shared notifier: name, product, software version, IP address and uptime, whatever can be read.
- The shared notifier shortens long texts: title 200, text 2000, each field 300 characters, the whole body 8000. It escapes the user's text for Webex and Teams, which get their own body (markdown, adaptive card) with the same content.

## HttpClient setup

The macro sends with `xapi.Command.HttpClient`. **The macro does not change these settings itself.** An admin sets them:

- `xConfiguration HttpClient Mode: On`
- `xConfiguration HttpClient AllowHTTP: True` **only** if a target uses `http://` and `allowHttp: true` is set. Prefer `https://`.
- `xConfiguration HttpClient AllowInsecureHTTPS: Off`. The macro never asks for untrusted certificates, so the endpoint needs a certificate the device trusts.

Switching `HttpClient Mode` to On sends the waiting messages at once.

You can't know beforehand whether a device may reach the endpoint at all (firewall, proxy, DNS), so the macro copes without it:

- At start the log says once what is wrong with the setup, for example `HttpClient Mode is "Off", so no HTTP request is sent. Fix: xConfiguration HttpClient Mode: On`.
- A request that fails (no connection, timeout, HTTP 429 or 5xx) stays in the outbox in `Help_Button_Storage`. It is tried again after 5 minutes, then after 15, then every 60 minutes, also after a restart of the macro. A retry in the background is a single attempt. The person sees "saved, it will be sent as soon as the connection works", also when delivery takes longer than 12 seconds. While the endpoint is known to be down, a new request gets one try, because somebody is waiting for the answer. Each target has its own queue and its own pauses, so one that is down does not hold up the others.
- **Queued data is kept until it is delivered or until it expires after 24 hours.** An expired request is dropped with one warning in the log (only the count).
- A request the server refuses for good (other 4xx, for example 404 or 401) is dropped. The outbox logs an error, and the person sees the error alert.
- The outbox keeps at most 20 requests. When it is full, the oldest are dropped.
- The log stays quiet during an outage. The first failure gives one warning (host, reason, number waiting, next retry), then one warning per hour ("N message(s) waiting since HH:MM"). When delivery works again, one info line follows ("delivered N after X min"). The single tries log at debug level.

## Pause and limit

There is a pause of `cooldownSeconds` (default 120) between two requests, and at most `maxPerHour` (default 6) within one hour. The times of the requests are kept in `Help_Button_Storage`, so a restart of the macro doesn't reset them. Every submitted request counts, whether it was sent, queued or refused by the server. A cancelled one doesn't. If the device clock is set back, times in the future count as now. A tap that is not allowed shows an alert instead of the prompt: "A request was just sent, please wait 95 seconds." or "Please wait about 12 min, then try again. Urgent? Call AV/IT support."

## Security and privacy

- **The URL and the token are in the macro.** Anyone who can open the macro in the Macro Editor can read them. Use a webhook with a token that can do nothing but receive these requests. Rotate it if the macro was shared.
- **The description and the contact may be personal data.** People write names, phone numbers and e-mail addresses. They go to the webhook, which should be under the control of your organisation. `askContact` is off by default.
- **A request that waits for delivery is stored in `Help_Button_Storage`**, including its description and contact, until it is delivered or expires after 24 hours (at most 20 requests). The URL and the credentials are not stored. A stored request refers to the target in the configuration by its place in the list (or `id`) and the host. If only the path or the token of a target on the same host changed, the request goes to the changed URL or token. If the host, the type or the place changed, it is dropped. Anyone with macro access can read the storage macro.
- **The payload carries device data:** the device name, IP address, software version, uptime and the texts of the diagnostics messages. Send it only to a receiver you trust.
- **The receiver must treat `title`, `text` and `fields` as untrusted text**, because they contain what a person typed. Escape them before rendering them in HTML, markdown or a chat. The shared notifier escapes markdown for Webex and Teams only.
- The log shows only the category and the result. The shared HTTP module shortens URLs to scheme and host (`https://host/…`), never a path segment, and hides header values. The storage writes only the length of what it stores.
- A `http://` target sends everything unencrypted.

## ASSUMPTIONS, to verify on a device

Everything below is a guess from documentation, not seen on a Room 55. The tests use the mock.

- `Event UserInterface Message Prompt Response` has `{ FeedbackId, OptionId }`. `OptionId` is the number of the option, and Cancel is the last one.
- `Event UserInterface Message TextInput Response` has `{ FeedbackId, Text }`, and an empty submit gives an empty `Text`.
- `Event UserInterface Message Prompt Cleared` and `Event UserInterface Message TextInput Clear` have `{ FeedbackId }` and come when the user dismisses the prompt or the input. The macro takes a Clear event within 500 ms of showing or answering for the echo of its own action.
- `UserInterface Message TextInput Display` accepts `Placeholder`, `SubmitText`, `InputType: SingleLine`, `KeyboardState: Open` and `Duration: 0`, and `Prompt Display` accepts `Duration: 0` and up to five options.
- `UserInterface Message Prompt Clear` and `TextInput Clear` with a `FeedbackId` take the prompt or the input down.
- `Status Diagnostics Message` is a list of `{ Type, Level, Description }` with the levels `Info`, `Warning`, `Error`, `Critical`.
- The built-in icon `Helpdesk` exists for the button.
- `HttpClient Post` takes `Url`, `Header`, `AllowInsecureHTTPS`, `Timeout` and `ResultBody` (see the shared HTTP module).
- The USB mode macro answers a bus query for `usb-mode/state` with `{ active: boolean }`. The real size limit of `Message Send` is unverified.

## Device test (Room 55)

| # | Check | Expected | Result |
|---|---|---|---|
| 1 | Install and enable the macro without a target | One warning "No notification target is configured, the Help button is not shown"; no button; `Help_Button_Storage` exists | |
| 2 | Put the webhook into `targets`, save the macro | Button "Request help" (German: "Hilfe anfordern") on the home screen; no warning | |
| 3 | `HttpClient Mode` is Off, restart the macro | One log line with the fix `xConfiguration HttpClient Mode: On` | |
| 3a | `HttpClient Mode` is Off, send a request (it is queued), then switch `HttpClient Mode` to On | The request is delivered to the webhook within seconds, not after 5 minutes | |
| 4 | `HttpClient Mode: On`, tap the button, choose a category | The description input appears | |
| 5 | Type a description, send | Alert "Thanks, the request was sent."; the webhook got the JSON of the example above | |
| 6 | Tap again at once | Alert "A request was just sent, please wait ... seconds." and no prompt | |
| 7 | Wait for the pause, tap, choose Cancel | Nothing is sent | |
| 8 | Tap, choose a category, dismiss the description input | Nothing is sent, no alert | |
| 9 | Tap, choose a category and wait 5 minutes | The input disappears; answering it later does nothing | |
| 10 | `askContact: true`, send a request with a contact | The contact is in `fields.Contact`; with an empty contact the field is missing | |
| 11 | `askDescription: false` | The request is sent right after the category | |
| 12 | Make the endpoint unreachable (wrong host, block it on the firewall), send a request | After at most 12 seconds the alert "saved, it will be sent as soon as the connection works" (earlier when the connection is refused at once); the log shows one warning with the host only | |
| 13 | Make the endpoint reachable again, wait for the next retry (5, 15, then 60 minutes after the first failure) | The request arrives (the description as it was typed); `Help_Button_Storage` holds no outbox entry afterwards | |
| 14 | Queue a request, restart the macro | The request is sent after the restart | |
| 15 | Send 6 requests with `cooldownSeconds: 0`, then a 7th | Alert "too many requests in the last hour" | |
| 16 | Restart the macro right after a request | The pause still applies | |
| 17 | Start a call, tap the button, send | `fields["Active calls"]` is at least 1 | |
| 18 | Enable USB mode (USB_Mode_Version_2), send | `fields["USB mode"]` is `active`; without the macro `unknown` | |
| 19 | Unplug the camera, send | `fields["Diagnostics warnings and errors"]` is at least 1 with the camera message | |
| 20 | Search the macro log for the description, the contact, the URL and the token | Not found | |
| 21 | Enter invalid values (`cooldownSeconds: -1`, a category of 50 characters, a target with `http://`) | One warning each, defaults used | |
| 22 | Remove the target again | The button is removed, one warning | |
| 23 | Restart the macros with a target | The panel is not saved again, no warning | |
