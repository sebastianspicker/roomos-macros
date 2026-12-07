# Roadmap

> Historical. The repository is archived, and none of these steps will be carried out.

What would have come next, roughly in this order. Known problems are listed in [known-issues.md](known-issues.md).

## 1. Verify everything on a real Room 55

The macros have only run against the simulator so far. The next step is a session on a Room 55 with an INOGENI
4KX-PLUS:

1. Run Collection_Probe and work through the checklist for its event window. Correct every assumption that the device
   contradicts. [collection-probe.md](collection-probe.md) says what to change for each answer.
2. Run the [USB Mode device test](usb-mode-device-test.md): Part A tries Cisco's native "Call from laptop", Part B the
   macro. Step B9 decides whether USB Mode has to keep the device awake.
3. Deploy once: a dry run, then `--only` with one macro, then `--restore`. This confirms the answers the deploy tool
   expects from the device (the ASSUMPTIONS in [deploy.md](deploy.md)).
4. Work through the device test tables of the macros the room uses.

[room55-deployment.md](room55-deployment.md) walks through this session step by step.

## 2. Check what newer RoomOS versions do natively

Cisco lists these features for RoomOS 11. Whether a Room 55 still receives these versions needs checking on the device.

| Version | Native feature | Affects |
|---|---|---|
| 11.32.1.3 | PIN lock per user, the same PIN across devices (search snippet only) | Settings_Pro, the PIN on USB Mode |
| 11.36 | Active meeting timeout, 0–30 min | the idle trigger of Room_Reset |
| 11.37 | Lock for "About this device" in the settings menu | Settings_Pro |
| 11.33 | Macro library moved to jsxapi 6.0.0 | the deploy script, only if it ever uses jsxapi (it uses putxml) |
| unknown | Admin passphrase needed on first sign-in to the web interface and xAPI | the device user of the deploy script |

There is no native replacement for the nightly reboot when the room is idle, standby schedules, webhooks for alerts,
USB capture through the INOGENI as a presentation source, or the DTMF tools for Zoom and DFNconf.

## 3. Ideas

- Microphone level and automatic gain control in Room_Control's lecture scenes, once the configuration paths are
  verified on the Room 55.
- A `call/state` topic on the message bus, so that Room_Reset, Call_Feedback and Room_Usage stop reading the call status
  each on their own.
- Check the settings of each macro before deploy with the macro's own validation, so that an invalid PIN or URL is
  caught before it reaches the device. Today deploy only compares the keys.
- A queue per notification target, so that one failing webhook no longer holds up the others.
- A test that runs several macros together on one simulated device.
- Move code that several macros still repeat into `macros/shared/`: the alert wrappers, `runCommand`, `listen()`, the
  text and flag checks in the `validate.js` files, the three `peers.js`, and USB Mode's own texts, PIN and panel code.
  One family at a time, and only where `npm run size` shows that no bundle grows by more than about 0.5 KB.
- Name Collection_Probe's modules `late.js`, `assumptions.js` and `round2.js` after the sections they hold (E, F and G)
  with the next version of the probe.
- A QR code per Quick_Help topic that points to the campus help page. This waits for an image widget or a QR encoder
  on the device; neither exists today.

Join_Zoom is close to its size budget (148.7 of 150 KB). Growth in the shared join or delivery code needs a budget per
module, or Join_Zoom has to give up a feature.
