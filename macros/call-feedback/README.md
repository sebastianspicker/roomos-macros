# Call_Feedback

After a call, a Cisco RoomOS device shows a short question on the screen: how were the audio and video quality, from 1 to 5? A poor rating (1 or 2) can be followed by a second question about the kind of problem (audio, video, connection, content sharing, other). The macro sends the answer as JSON to a webhook, or to Webex or Microsoft Teams, without a name or call details. It contains the rating, the length of the call and the name of the room. There is at most one question per cooldown, and none after a short call, while another call runs, in standby, in USB mode or in privacy mode. An answer that cannot be delivered is kept and sent again later. Texts in English and German.

An original macro (MIT License, Copyright (c) 2026 Sebastian J. Spicker, see the banner). Requires RoomOS 11.28+. Not supported by Cisco TAC.

The basics:

- The macro has no button. Without a usable notification target it asks nothing, and the log says once: `No notification target is configured, no question is asked`.
- The payload never holds the number or address of the remote side, the protocol of the call, or anything about the participants (see "Security and privacy").
- A question that is dismissed or times out sends nothing. The one exception: if the rating was given and only the follow-up question about the problem is left unanswered, the rating is sent without a problem.
- Only the answer to the open question counts. Answers carry the FeedbackId `prjCF_rating` or `prjCF_problem`. The macro drops an answer with another id, an answer when no question is open, a second answer to the same question, and an option that is not 1 to 5.
- The macro changes no device setting. An admin has to set up `HttpClient` (see below).

## Install

1. Build or take `dist/Call_Feedback.js`.
2. In the Macro Editor of the device, create a macro named `Call_Feedback` and paste the file into it.
3. In the configuration block at the top, right below the banner, put your webhook into `targets`. Save and enable the macro.
4. Set up the HttpClient (see "HttpClient setup").

The macro creates its storage macro `Call_Feedback_Storage` itself.

## When the question comes

The macro follows the calls. A call counts from Connected until it ends, and only if it reached Connected. A call that was never answered doesn't count, also with `minCallMinutes: 0`. The length that counts is that of the **longest connected call since the room was last idle**. A short consult call at the end of a long call therefore doesn't suppress the question, and a declined call doesn't replace a long one.

When the last call has ended and no other call is running, the macro waits `askAfterSeconds` (default 2). It asks only if all of this is true:

- The longest call lasted at least `minCallMinutes` (default 5). The length is measured from Connected to the end. The macro uses the `Duration` of the `CallDisconnect` event instead only when it is plausible: 0 to 24 hours, and not more than two minutes above the measured length, unless the call was already running when the macro started. A `Duration` that arrives after the status reported the end improves the length by the same rule, but only until the question was decided. After that it can't help.
- No other call is running. The macro checks both `Status Call` and `SystemUnit State NumberOfActiveCalls`. If the device still counts a call, or the count can't be read, it looks again once after 10 seconds and then gives up.
- `Standby State` reads exactly `Off`. Anything else (`Standby`, `Halfwake`), or a failed read, means no question (fail closed).
- Neither USB mode nor privacy mode is active (the bus topics `usb-mode/state` and `privacy/state`). No answer to the first query counts as not active.
- The last question was at least `cooldownMinutes` ago (default 60). The time is kept in `Call_Feedback_Storage`, so a restart doesn't reset it. It is stored when the device took the question. A time in the future, after the clock was set back, counts as now and is corrected in the storage.
- No question is open.

A new call that begins while the macro waits cancels the question for the call that ended. The macro looks at no other cause: whether the other side hung up, an error ended the call, or someone ended it by hand makes no difference.

## The questions

1. The rating question (FeedbackId `prjCF_rating`) asks "How was the call?" with five options: `1 – very poor`, `2 – poor`, `3 – okay`, `4 – good`, `5 – very good` (German: `1 – sehr schlecht` ... `5 – sehr gut`). It stays on the screen for `promptSeconds` (default 45).
2. The problem question (FeedbackId `prjCF_problem`) comes only after 1 or 2 and with `askProblem: true`. It asks "What was the problem?" with `Audio`, `Video`, `Connection`, `Content sharing`, `Other` (sent as `audio`, `video`, `connection`, `sharing`, `other`).
3. With `thanks: true`, a short alert "Thank you for your feedback." follows a complete answer.

The macro takes a Clear event within 500 ms of showing a question for the echo of its own action, not for a dismissal.

## Configuration

The settings are at the top of the macro. Changes on the device take effect when you save it. A wrong value falls back to the default with a warning in the log. An unknown option also warns and is ignored.

| Option | Default | Meaning |
|---|---|---|
| `targets` | one webhook with an empty `url` | The list of targets (as in Help_Button). An empty `url` or `token` is the placeholder: it is not a target and gives no warning |
| `allowHttp` | `false` | `true` also allows `http://` URLs (unencrypted; trusted networks only) |
| `minCallMinutes` | `5` | 0 to 1440. Shorter calls are not asked about |
| `cooldownMinutes` | `60` | 0 to 10080. At most one question in this time, also across a restart |
| `askAfterSeconds` | `2` | 0 to 60. The wait after the last call ended |
| `promptSeconds` | `45` | 10 to 300. The question disappears without an answer after this time |
| `askProblem` | `true` | Ask for the kind of problem after a rating of 1 or 2 |
| `thanks` | `true` | Show a short thank-you alert after an answer |
| `language` | `'auto'` | `'auto'` follows the device language (German -> German, otherwise English), `'en'` / `'de'` forces one |
| `texts` | `{ en: {}, de: {} }` | Overrides of single texts: `ratingTitle`, `ratingText`, `rating1` to `rating5`, `problemTitle`, `problemText`, `problem1` to `problem5`, `alertTitle`, `alertThanks`, `messageTitle` |

### Targets

`targets` is a list. The answer goes to every usable target.

```js
targets: [
  // A generic JSON webhook (documented first, see the payload below)
  { type: 'webhook', url: 'https://example.com/hooks/feedback', headers: { 'Authorization': 'Bearer <token>' } },
  // Webex: a bot token and a room (or a person)
  { type: 'webex', token: '<bot token>', roomId: '<room id>' },          // or toPersonEmail: 'name@example.com'
  // Microsoft Teams: the URL of a Workflows (Power Automate) webhook
  { type: 'teams', url: 'https://...' }
]
```

A target may have an `id` (text or number). A waiting answer refers to its target by the place in the list, or the `id`. With an `id` you can move a target without dropping its waiting answers. A target that is not usable is left out with a warning that names it by its place in the list and never shows its values.

### The webhook payload

The webhook gets a `POST` with `Content-Type: application/json`, the `headers` of the target, and this body. A `Content-Type` header of the target, in any case, is dropped with one warning. The body comes from the shared notifier, so the rating is in `fields`. The field names are English in any device language, and `title` follows the language.

```json
{
  "title": "Call feedback",
  "text": "",
  "severity": "info",
  "fields": {
    "type": "call-feedback",
    "rating": 2,
    "problem": "audio",
    "callMinutes": 12,
    "at": "2026-10-21T09:14:00Z"
  },
  "device": {
    "name": "Room 55",
    "productId": "Cisco Webex Room 55"
  }
}
```

- `rating` is a number from 1 to 5.
- `problem` is present only after a poor rating whose problem question was answered.
- `callMinutes` is the length of the call, rounded to whole minutes.
- `at` is the time of the answer, rounded down to the minute (UTC, ISO 8601).
- `device` holds the room name (`xConfiguration SystemUnit Name`) and the product ID, whatever can be read. It leaves out on purpose the IP address, serial number, software version and uptime that Help_Button sends. A rating needs to know the room, not the network.
- Webex and Teams get their own body (markdown, adaptive card) with the same content.

## HttpClient setup

The macro sends with `xapi.Command.HttpClient`. **The macro does not change these settings itself.** An admin sets them:

- `xConfiguration HttpClient Mode: On`
- `xConfiguration HttpClient AllowHTTP: True` **only** if a target uses `http://` and `allowHttp: true` is set. Prefer `https://`.
- `xConfiguration HttpClient AllowInsecureHTTPS: Off`. The macro never asks for untrusted certificates.

Switching `HttpClient Mode` to On sends the waiting answers at once.

The shared delivery handles an answer that cannot be delivered like a Help_Button request:

- At start the log says once what is wrong with the setup, for example `HttpClient Mode is "Off", so no HTTP request is sent. Fix: xConfiguration HttpClient Mode: On`.
- An answer that fails (no connection, timeout, HTTP 429 or 5xx) stays in the outbox in `Call_Feedback_Storage`. It is tried again after 5 minutes, then after 15, then every 60 minutes, also after a restart of the macro. **Queued answers are kept until they are delivered or until they expire after 24 hours** (one warning with the count).
- An answer the server refuses for good (other 4xx) is dropped, and the outbox logs an error.
- Each target has its own queue and its own pauses, so one that is down does not hold up the others.
- The outbox keeps at most 20 answers. When it is full, the oldest are dropped.
- During an outage the log shows one warning at the first failure, one per hour, and one line when delivery works again.

## Security and privacy

- **No name, no call details.** The payload holds the rating, the optional kind of problem, the length of the call in whole minutes, the time of the answer, and the name and product of the room. It never holds the remote number or URI, the call protocol or type, the call history, names or any information about the participants. The macro reads `Status Call` only for the call id and its status. It keeps neither the number nor the address.
- **A rating is not strictly anonymous in a small room.** With the room name, the time and the length of the call, someone with access to the booking system may be able to guess who was in the room. **Tell the users that the question exists and what is sent**, for example on the booking page or the door of the room. Let your data protection officer look at it.
- **DSGVO / GDPR note.** The macro sends no data that identifies a person on its own. But the combination of room, time and length can become personal data when it is joined with other data (calendar, access system). Treat the receiver as a processor of such data. Put it under the control of your organisation, define a deletion period, and mention it in the records of processing activities where your rules require it. The macro asks no question that allows free text, so people cannot type personal data into the answer.
- **The URL and the token are in the macro.** Anyone who can open the macro in the Macro Editor can read them. Use a webhook with a token that can do nothing but receive these answers.
- **An answer that waits for delivery is stored in `Call_Feedback_Storage`** (rating, problem, minutes, time) until it is delivered or expires after 24 hours. The URL and the credentials are not stored. A stored answer refers to the target by its place in the list (or `id`) and the host.
- **The receiver must treat `title`, `text` and `fields` as untrusted text.**
- The log shows only that a question was asked, that it was not answered, and the result of the delivery (`sent`, `queued` or `failed`). It never shows the rating, the payload or the call. The shared HTTP module shortens URLs to scheme and host and hides header values. The storage writes only the length of what it stores.
- A `http://` target sends everything unencrypted.

## ASSUMPTIONS, to verify on a device

Everything below is a guess from documentation, not seen on a Room 55. The tests use the mock. The source marks each one `ASSUMPTION, to verify on a device`.

- `Status Call` answers with a list of `{ id, Status }`. For a single call it is one object. Without a call it is an error "No match on address expression" or an empty answer. `Status` is `Connected` (or `OnHold`) once the call is up. The feedback reports a call that ended as `{ id, ghost: 'True' }` (`calls.js`).
- `Event CallDisconnect` has `{ CallId, Duration }`, `Duration` in seconds (`calls.js`).
- `Status Standby State` is `Off`, `Halfwake` or `Standby`. Only `Off` allows a question (`ask.js`).
- CallIds are not reused within an uptime of the device. The macro remembers an ended call by its id for 60 seconds (`calls.js`).
- `Event UserInterface Message Prompt Response` has `{ FeedbackId, OptionId }`, where `OptionId` is the number of the option. `Prompt Cleared` has `{ FeedbackId }` and comes when the user dismisses the prompt (`main.js`).
- `UserInterface Message Prompt Display` accepts `Duration` and five options.
- `HttpClient Post` takes `Url`, `Header`, `AllowInsecureHTTPS`, `Timeout` and `ResultBody` (see the shared HTTP module).
- The USB mode macro answers a bus query for `usb-mode/state` (and a privacy macro for `privacy/state`) with `{ active: boolean }`. The real size limit of `Message Send` is unverified.

## Device test (Room 55)

| # | Check | Expected | Result |
|---|---|---|---|
| 1 | Install and enable the macro without a target | One warning "No notification target is configured, no question is asked"; `Call_Feedback_Storage` exists | |
| 2 | Put the webhook into `targets`, save the macro, make a call of 6 minutes and hang up | About 2 seconds later the question "How was the call?" with five options | |
| 3 | Choose `4 - good` | Alert "Thank you for your feedback."; the webhook got `fields.rating` 4, `callMinutes` 6, no `problem` | |
| 4 | Make another call of 6 minutes at once | No question (cooldown 60 minutes) | |
| 5 | Restart the macro, make a call of 6 minutes | Still no question | |
| 6 | Set `cooldownMinutes: 0`, make a call of 2 minutes | No question (shorter than `minCallMinutes`) | |
| 7 | Make a call of 6 minutes, choose `2 - poor` | The question "What was the problem?" appears; choose `Video`; the webhook got `rating` 2 and `problem` `video` | |
| 8 | Make a call of 6 minutes, dismiss the question | Nothing is sent, no alert | |
| 9 | Make a call of 6 minutes and wait 50 seconds | The question disappears; nothing is sent | |
| 10 | Rating 1, leave the problem question unanswered | After `promptSeconds` the rating is sent without a `problem` | |
| 11 | Two calls at the same time, end one | No question; after the second ends, the question comes | |
| 12 | End a call and put the device into standby within 2 seconds | No question | |
| 13 | Enable USB mode (USB_Mode_Version_2) during and after a call | No question while it is active | |
| 14 | Enable privacy mode (a macro that reports `privacy/state`) | No question while it is active | |
| 15 | `askProblem: false`, rating 1 | Sent at once, no second question | |
| 16 | `HttpClient Mode: Off`, answer a question | The log says "Call feedback: queued"; after `HttpClient Mode: On` and the retry the webhook gets it | |
| 17 | Search the webhook payload, the macro log and `Call_Feedback_Storage` for the number or address of the remote side | Not found | |
| 18 | Set the language to German | The texts are German | |
| 19 | Enter invalid values (`minCallMinutes: -1`, `promptSeconds: 1`) | One warning each, defaults used | |
