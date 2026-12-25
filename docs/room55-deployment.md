# Deploying to the Room 55

This guide puts the macros onto the lecture room with the Cisco Room 55 and the INOGENI 4KX-PLUS, one stage at a time.
The script `scripts/deploy-room55.sh` does the work. Every stage first shows a plan of what would change, and writes to
the device only after you type `yes`.

None of these macros has run on a real device before, so this is also their first real test. Take notes as you go,
keep the way back (step 9) at hand, and plan half a day on a day without lectures. The USB Mode device test alone
takes about an hour.

## What you need

- A computer with macOS or Linux (on Windows, use WSL), with git and Node.js 22.15 or later. It must reach the device
  over HTTPS.
- This repository, cloned and installed:

  ```
  git clone https://github.com/sebastianspicker/roomos-macros.git
  cd roomos-macros
  npm ci
  ```

- A user on the device with the admin or integrator role, and its password.
- The room: a Room 55 Single with RoomOS 11.28 or later (the Room 55 gets no RoomOS 26) and the INOGENI 4KX-PLUS wired as shown at the top of the
  [USB Mode device test](usb-mode-device-test.md). A laptop with Zoom or Teams, its HDMI adapter and the USB extension.
- Cisco's USB Mode package with the line drawings and the setup guide. It is not part of this repository.

Every stage restarts the macros on the device once. For a few seconds the custom buttons disappear, so deploy while the
room is free.

## 1. Prepare the computer

```
scripts/deploy-room55.sh init
```

This creates two files in `deploy-rooms/`, a folder that git ignores and that only you can read:

- `room55.env` holds the connection settings. Fill in `HOST` with the host name or IP address of the Room 55. The
  password never goes into this file; the script asks for it.
- `room55.json` holds settings that the deploy writes into the macros, such as a PIN or a domain. It starts with the
  Zoom X settings of Join_Zoom (`sipDomain: zoomcrc.com`, `extraDomains: lej.zmeu.us`). Steps 6 and 7 say what else
  can go in. The script stops when the file is missing or names a macro that doesn't exist, so that no PIN is left out
  unnoticed. For a room without such settings, set `ROOM_CONFIG=` in `room55.env`.

Then check everything:

```
scripts/deploy-room55.sh check
```

It checks the Node.js version, runs the whole test suite (about 15 seconds) and reads your settings. Don't go on
until it ends with "All checks passed".

You can also run each step as `npm run deploy:room55 -- <step>`.

## 2. Back up the device by hand

The deploy backs up every macro it overwrites, but take your own copy first. It's the only one that also has the
settings of the device.

1. In the Macro Editor, copy the content of every macro into text files: at least `USB_Mode_Version_2` if it exists,
   `Memory_Storage`, and the Join Zoom macros.
2. Note or photograph the settings listed in step 0.1 of the [USB Mode device test](usb-mode-device-test.md), and the
   RoomOS version.
3. Do step 0.3 of the device test as well: update the INOGENI firmware and set its audio input to the analog MIC/LINE
   input only.

## 3. Pin the certificate

A Room 55 usually has a self-signed certificate, which no computer trusts on its own. Pin it instead:

```
scripts/deploy-room55.sh fingerprint
```

The script shows the SHA-256 fingerprint of the certificate the device presents. Open `https://<HOST>` in a browser,
open the certificate details from the address bar and compare the SHA-256 fingerprint there. Type `yes` only if they
are the same. From then on every step checks this fingerprint before it sends anything. If the device has a certificate
from your own CA, set `CA` in `room55.env` to the CA file instead.

## 4. Look at the plan

```
scripts/deploy-room55.sh plan
```

This writes nothing. It lists what each macro of the room would get:

| Plan line | Meaning |
| --- | --- |
| `create` | The macro is new on the device |
| `update` | The device has an older or different copy; its settings block is kept |
| `unchanged` | The device already has exactly this version and these settings |
| `blocked` | This macro can't be deployed as it is; the reason follows. See [When the plan is blocked](#when-the-plan-is-blocked) |

Below the list you see how much macro storage the device uses before and after, and whether the macros will restart.

On this room, expect `create` for Collection_Probe, USB_Mode_Diagnostics and Join_Zoom. If the device still has
Cisco's USB Mode 2-2-12, expect `blocked` for USB_Mode_Version_2; step 6 explains what to do.

## 5. Stage 1: the diagnostics

```
scripts/deploy-room55.sh diagnostics
```

This installs and starts Collection_Probe and USB_Mode_Diagnostics. Both only read from the device and change nothing.

- Collection_Probe runs at once. Follow "How to run it" in [collection-probe.md](collection-probe.md): wait for
  `[probe] Done`, go through the checklist during the 30-minute event window, then copy the whole log.
- USB_Mode_Diagnostics logs lines that start with `[diag]`. Read the `[diag] Summary` line: every WARN is something the
  room does differently from what the macros expect. Copy the log.

When the probe's event window is over (`[probe] Events end`), deactivate and delete Collection_Probe in the Macro
Editor. That frees about 35 KB. Keep USB_Mode_Diagnostics until the USB Mode device test is done.

## 6. Stage 2: USB Mode

Before you start:

- If you want to try Cisco's native "Call from laptop" (Part A of the [device test](usb-mode-device-test.md)), do it
  now. Afterwards set `Video Output HDMI Passthrough Allowed` back to `False`: while it is `True`, USB Mode stays idle.
- Check the Macro Editor for an older USB Mode macro.
  - If it has a different name than `USB_Mode_Version_2`, deactivate it. Two USB Mode macros would fight over the
    outputs.
  - If it is Cisco's `USB_Mode_Version_2` 2-2-12, the deploy updates it, but it can't read the old settings block (the
    plan says "cannot be read"). Copy any setting you changed there, such as the PIN, into `room55.json`, and run the
    stage with `--fresh-config` as shown below.

Settings for USB Mode in `room55.json` look like this; the keys are those of the settings block at the top of the
macro, and its [README](../macros/usb-mode/README.md) explains them:

```json
{
  "USB_Mode_Version_2": { "pinProtection.enabled": true, "pinProtection.pin": "4711", "captureOutputResolution": "1920_1080_60" },
  "Join_Zoom": { "sipDomain": "zoomcrc.com", "extraDomains": ["lej.zmeu.us"] }
}
```

Write the PIN in quotes, otherwise it loses its leading zeros. Then:

```
scripts/deploy-room55.sh usb
scripts/deploy-room55.sh usb -- --fresh-config USB_Mode_Version_2    # when the plan says "cannot be read"
```

The plan may show the warning "First Time Setup Initiated". That comes from the check in the offline simulator, which
starts USB Mode for the first time, and is expected. On its first start on the device, USB Mode copies its entry from
`Memory_Storage` into its own `USB_Mode_Storage` and never changes `Memory_Storage`.

Now run Part B of the [USB Mode device test](usb-mode-device-test.md), rows B1 to B16, and copy the
USB_Mode_Diagnostics log where a row asks for it. Row B16 and the second half of B12 need Soft_Mute, Room_Reset and
Scheduler: come back to them after step 8. Row B9 decides whether USB Mode has to keep the device awake during a
session: note what happens.

## 7. Stage 3: Join_Zoom

Join_Zoom replaces the old Join Zoom 4-1-1 suite. Before you start, deactivate the old macros in the Macro Editor:
`JoinZoom_Main_4-1-1`, `JoinZoom_Config_4-1-1` and `JoinZoom_JoinText_4-1-1`. Each of them saves its panels again when
it starts. Keep `Memory_Storage`: with the personal room enabled, Join_Zoom copies the old personal room from it once, and USB
Mode reads it too.

`room55.json` already has the Zoom X settings. Then:

```
scripts/deploy-room55.sh zoom
```

Afterwards go through the device test table at the end of the [Join_Zoom README](../macros/join-zoom/README.md).
Row 6 is the important one for Zoom X: it shows which domain a connected call really has. If the old Zoom buttons are
still on the panel, set `removeLegacyPanels: true` in `room55.json` and run the stage again.

## 8. More macros

Install only what the room needs, because macro storage is tight (see the [README](../README.md#installing-a-macro)).
For example:

```
scripts/deploy-room55.sh macros Soft_Mute,Room_Reset
```

Read each macro's README first and put its settings into `room55.json`. The macros that send messages (Help_Button,
Call_Feedback, Health_Monitor, Room_Usage) need `HttpClient Mode: On` on the device. Talk to your data protection
officer before you switch on Room_Usage. On a Zoom X room, Call_Guard needs both `zoomcrc.com` and `zmeu.us` in
`allow`.

With Soft_Mute, Room_Reset or Scheduler installed, go through rows B12 and B16 of the USB Mode device test now.

If you add the chosen macros to `EXTRA_MACROS` in `room55.env`, the `plan` step includes them.

## 9. If something goes wrong

To stop a macro, end what it has switched on (laptop mode, privacy, a lecture scene), then deactivate it in the Macro
Editor. [Stopping or removing a macro](../README.md#stopping-or-removing-a-macro) says what stays behind otherwise.

To put back the macros a stage overwrote, use the backup folder the deploy named, for example:

```
scripts/deploy-room55.sh restore deploy-backups/room55.example.com/2026-10-24T12-55-45.858Z
```

The restore shows its plan first, like every stage. It puts back the macros of that backup and nothing else. It
doesn't deactivate or delete macros that were new, so do that in the Macro Editor. To undo the settings that USB Mode
changed on the device, follow "Rolling back" in the [USB Mode device test](usb-mode-device-test.md).

The backups contain the full macros, including PINs and tokens. Keep `deploy-backups/` private and don't commit it.

## When the plan is blocked

A blocked plan writes nothing. The reason is on the `blocked` line:

| The plan says | What to do |
| --- | --- |
| the configuration block on the device for `<Macro>` cannot be read, or has no (single) configuration block between its markers | Copy the settings you need from the macro on the device into `room55.json`, then run the stage with `-- --fresh-config <Macro>`. The backup keeps the old block. |
| configuration of `<Macro>` lacks: `<keys>` | The macro on the device is older and misses settings. Either add those keys to its settings block in the Macro Editor, or use `-- --fresh-config <Macro>` as above. |
| DOWNGRADE, or version unknown | The device has a newer or unknown version. Check that this repository is up to date (`git pull`). Use `-- --allow-downgrade` only if you mean to go back. |
| the macro storage would be over the assumed limit | Delete macros the room doesn't need, such as Collection_Probe after the probe. |
| room settings for `<Macro>`: unknown key | A typo in `room55.json`. The key has to exist in the settings block of that macro. |
| room settings for `<Macro>`: the new value of `<key>` lacks `<keys>` | The value replaces a whole group of settings. Give every key of the group, or set the single key, such as `"privacy.enabled": true`. |
| the configuration block on the device for `<Macro>` declares `<name>`, which the macro uses itself | Somebody added code to the settings block. Take it out in the Macro Editor. |
| the certificate of the device does not match --fingerprint | The device presents another certificate than the one you pinned. Stop and find out why before you pin the new one. |
| the device refused the user (HTTP 401 or 403) | Wrong password, or the user lacks the admin or integrator role. |
| dist/ does not match the sources | Run `npm run build`, or check out a clean state of the repository. |

[deploy.md](deploy.md) describes every option of the deploy tool.

## What to send back

- The logs of Collection_Probe and USB_Mode_Diagnostics.
- The filled-in device test tables of USB Mode and Join_Zoom, and of any other macro you installed.
- The plan output of each stage, if something looked wrong.

Never send passwords, PINs, tokens, `room55.json` or the backups.
