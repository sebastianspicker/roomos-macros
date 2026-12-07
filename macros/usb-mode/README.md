# USB Mode Version 2

Read all of the documentation before you install the USB Mode Version 2 macro.

USB Mode Version 2 only works with specific hardware in a specific configuration. The line drawings and setup guides come with Cisco's USB Mode Version 2 package and are not part of this repository.

The macro USB Mode Version 2 is **NOT** supported by Cisco TAC.

If you have any questions, join the community through this link:

https://eurl.io/#L6Rcn39Rn

## Storage and migration

The macro keeps its data, the stored state and the saved defaults, in its own macro `USB_Mode_Storage`. It creates that macro on the first start. Earlier versions used the shared macro `Memory_Storage`, which Join Zoom also uses. On the first start of this version, the macro copies the USB Mode entry from `Memory_Storage` into `USB_Mode_Storage`, but only if `USB_Mode_Storage` has no entry yet. It never changes or cleans up `Memory_Storage` itself; you can delete the USB Mode entry there by hand later. If `Memory_Storage` cannot be read, the macro logs a warning and starts like a fresh install.

## Cisco's native "Call from laptop"

Where it works for the room, Cisco's own "Call from laptop" (Video > Output > HDMI > Passthrough > Allowed: True) is the preferred option. See [docs/usb-mode-device-test.md](../../docs/usb-mode-device-test.md), Part A. It uses the same converter and outputs, so the USB Mode macro stays idle while it is enabled: both panels are hidden and nothing is changed. If you switch it on while USB mode is running, USB mode ends and the settings are restored. After you switch it off again, restart the macros to use USB mode.

## State on the message bus

USB mode publishes its state as a message (`Message Send`, topic `usb-mode/state`, data `{ active: true }` or `{ active: false }`). It does so when it starts and whenever it is switched on or off, and it answers a query for that topic. Other macros of this collection, e.g. [Room_Reset](../room-reset/README.md), use it to leave the room alone while USB mode is on. Nothing else changes. A device or macro that does not listen is not affected. If a message cannot be sent, the macro logs a warning and USB mode carries on.

USB mode also listens for the privacy state of [Soft_Mute](../soft-mute/README.md) (topic `privacy/state`, asked for once at the start). While privacy mode is on, Enable shows the alert `privacyActiveTitle` / `privacyActiveText` and USB mode stays off: it would otherwise store privacy's muted microphones and Do Not Disturb as the room defaults and put them back after USB mode. Without Soft_Mute nothing changes.

## Diagnostics macro

`dist/USB_Mode_Diagnostics.js` is a separate, read-only macro for the device test ([docs/usb-mode-device-test.md](../../docs/usb-mode-device-test.md)). It changes nothing. It logs lines that start with `[diag]`:

- configuration and status reads, each with a timeout;
- PASS/WARN checks with one `Summary` line;
- the macro runtime status;
- the keys of the storage macros, never their values;
- events, for a limited time (`eventMinutes`, `maxEventsPerKind`).

It is not built from `macros/usb-mode/`. Its source is `macros/usb-diagnostics/`, which uses the library `macros/shared/probe.js` that `Collection_Probe` uses too. You don't need it for normal operation.

## Optional: captureOutputResolution

If the capture device flickers or locks to 4K, set `captureOutputResolution` at the top of the macro, e.g. to `'1920_1080_60'` (or `'Auto'`). It is empty by default, which leaves the output untouched.

## Development (optional, not needed on the device)

The macro source lives in `macros/usb-mode/` as small ES modules:

```
config.js, constants.js            the configuration and texts, shared constants
profiles.js, state.js              platform profiles and settings, runtime state
xapiUtils.js, i18n.js, storage.js  xAPI helpers, texts, USB_Mode_Storage
ui.js                              panels, alerts and prompts
usbMode.js, sourceLoss.js          enabling/disabling USB mode, HDMI dropouts
lifecycle.js, main.js              start-up and first time setup, entry point and events
```

`npm run build` bundles them into `dist/USB_Mode_Version_2.js`. That generated file is the one you deploy to the device; don't edit it by hand in this repository. The tests run it offline in Node 22.15+ against a mocked xapi. Node 22.15 is needed for the test file glob in `package.json`.

```
npm install
npm run build
npm run check     # ESLint + tests; the tests first check that the build is up to date
```

The tests fail when `dist/USB_Mode_Version_2.js` is stale, so run `npm run build` after you change `macros/usb-mode/`.

`npm run hooks` (once per clone) makes `.githooks/pre-commit` run `npm run check` before every commit.

The macro's own log output is hidden during tests. Set `USB_MODE_DEBUG=1` to see it.

`test/usb-mode/parity.test.js` compares the device configuration that the current macro produces with the original 2-2-12 version (`test/usb-mode/fixtures`), for every supported codec profile.
