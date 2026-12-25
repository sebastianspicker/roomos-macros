# How the repository works

A map for newcomers: what runs where, what happens when someone presses a button or runs a deploy, and where the code
for each part lives. The rules and conventions are in [CONTRIBUTING.md](../CONTRIBUTING.md); this page explains how the
parts fit together.

## In one paragraph

The repository has two halves that never run in the same place. The **macros** run on a Cisco RoomOS device, inside its
QuickJS macro runtime, and talk to the device only through the `xapi` object. Everything else runs on a **computer**
with Node.js: Rollup bundles each macro's modules into one file in `dist/`, an offline simulator boots those files for
the tests, and the deploy tool copies them to devices over HTTPS. `dist/` is the product: it is what an admin pastes
into the Macro Editor or what `npm run deploy` sends.

## System overview

What runs where, and what crosses the boundary between the computer and the device:

```mermaid
flowchart LR
  subgraph computer [Computer, Node.js 22.15+]
    src["macros/&lt;slug&gt;/ + macros/shared/"]
    build["scripts/build.js<br/>(Rollup)"]
    dist[("dist/&lt;Name&gt;.js")]
    sim["scripts/simulator/<br/>(xapi mock)"]
    tests["test/ (node --test)"]
    deploy["scripts/deploy.js"]
  end
  subgraph device [RoomOS device]
    editor[Macro Editor]
    runtime["Macro runtime<br/>(QuickJS)"]
    storage[("&lt;Name&gt;_Storage<br/>macros")]
    panel[Touch panel]
  end
  admin((Admin))
  src -->|bundle| build
  build -->|write| dist
  dist -->|boot| sim
  tests -->|drive| sim
  dist -->|read| deploy
  deploy -->|"HTTPS POST /putxml"| runtime
  admin -->|paste dist file| editor
  editor -->|save + activate| runtime
  runtime <-->|"Macros Macro Get/Save"| storage
  runtime <-->|"UI extensions, events"| panel
  classDef focus fill:#F7B500,stroke:#000000,color:#000000
  class dist focus
```

`dist/` is highlighted because both halves meet there. The build writes it, the tests boot exactly those files (not the
sources), and the deploy tool refuses to run when `dist/` does not match what the build would produce now. There are two
ways onto a device: the admin pastes a file into the Macro Editor by hand, or `npm run deploy` saves it through the
device's XML API. Once on the device, a macro keeps its data in a storage macro of its own and draws its buttons and
panels on the touch panel.

Where in the code:

- [scripts/collection.js](../scripts/collection.js): the list of the 22 macros (device name, folder, build and test options)
- [scripts/build.js](../scripts/build.js), [scripts/bundle.js](../scripts/bundle.js): `npm run build` and `build:check`
- [scripts/simulator/run.js](../scripts/simulator/run.js): `bootMacro`, used by the tests and the deploy preflight
- [scripts/deploy.js](../scripts/deploy.js), [scripts/deploy/](../scripts/deploy/): the deploy tool

## How a macro runs on the device

Every macro is event driven. It starts once, installs its panels, then reacts to what the device reports:

```mermaid
flowchart LR
  xapi["xapi<br/>(device API)"]
  widgets["shared/widgets.js"]
  listen["shared/listen.js"]
  logic["macros/&lt;slug&gt;/*.js"]
  bus["shared/bus.js"]
  store["shared/storage.js"]
  storage[("&lt;Name&gt;_Storage")]
  other[Other macros]
  xapi -.->|"Widget Action,<br/>Panel Clicked"| widgets
  xapi -.->|"Status / Event .on"| listen
  widgets -->|handler| logic
  listen -->|handler| logic
  logic -->|"Command, Config set<br/>(attempt, withTimeout)"| xapi
  logic -->|read / write| store
  store -->|"Macros Macro Get/Save"| storage
  logic -->|publish| bus
  bus -.->|"Message Send<br/>JSON envelope"| other
  classDef focus fill:#F7B500,stroke:#000000,color:#000000
  class logic focus
```

A macro's `main.js` checks its configuration block (wrong values fall back to defaults with a warning), opens its
storage, loads the English or German texts and installs its panel. From then on the shared modules route events to the
macro's own modules: `widgets.js` subscribes to the touch panel events and calls the handler registered for a widget ID,
`listen.js` wraps `Status` and `Event` subscriptions. Every command the macro sends goes through `attempt()` or
`withTimeout()` from [macros/shared/xapi.js](../macros/shared/xapi.js), so a device that does not answer cannot hang the
macro.

Macros on the same device do not share memory. They talk through `bus.js`: a JSON envelope `{ v: 1, from, topic, data }`
sent with `Message Send` and received by every macro as a `Message Send` event. Retained topics (USB mode, privacy
and whether the room is occupied) answer a `$query`, so a macro that starts later still learns the current state. The topics and who uses them are
listed in [CONTRIBUTING.md](../CONTRIBUTING.md#the-message-bus).

Where in the code:

- [macros/soft-mute/main.js](../macros/soft-mute/main.js): a small, typical `init()`
- [macros/shared/widgets.js](../macros/shared/widgets.js), [macros/shared/listen.js](../macros/shared/listen.js): event routing
- [macros/shared/panel.js](../macros/shared/panel.js): installing and removing panels (`installPanel`, `createPanelKit`)
- [macros/shared/storage.js](../macros/shared/storage.js): `createStorage`, the storage macro
- [macros/shared/bus.js](../macros/shared/bus.js): `createBus`, `TOPICS`; [macros/shared/peers.js](../macros/shared/peers.js): the USB and privacy state other macros report

USB Mode is the exception to the shared library: it keeps its own modules (`bus.js`, `storage.js`, `xapiUtils.js`) in
[macros/usb-mode/](../macros/usb-mode/), because it grew out of Cisco's USB Mode Version 2 macro. It is also the only
macro bundled without tree-shaking.

## User journey: ending a lecture scene

One button press that crosses two macros. A lecturer taps **End** on a lecture scene of Room_Control, and Room_Reset puts
the room back to its defaults:

```mermaid
sequenceDiagram
  autonumber
  actor L as Lecturer
  participant panel as Touch panel
  participant rc as Room_Control
  participant dev as xapi
  participant rr as Room_Reset
  L->>panel: Tap End
  panel-)rc: Widget Action (sceneEnd, clicked)
  rc->>dev: Stop presentation, DND off
  rc-)rr: Message Send room-reset/request
  rc->>panel: Alert "scene ended"
  rr->>rr: accept(): rate limit, debounce
  rr->>dev: Status NumberOfInProgressCalls
  alt a call, USB mode or privacy is on
    rr->>rr: skip (deferred for peers)
  else room is free
    rr->>dev: Reset steps (presentation, camera, volume...)
    rr-)dev: Message Send room-reset/done
  end
```

Steps 2 to 5 are `lecture.end()` in Room_Control, wired to the `sceneEnd` widget in `ui.js`. Room_Control never resets
anything itself: it only publishes a request (step 4), so the room is reset by the same code whatever started it (a call
ending, standby, the end of a booking, its own button or another macro). Room_Reset treats bus data as untrusted, accepts at most one request in
a short interval (step 6) and checks the state twice, before and after reading the call count, because a USB mode or
privacy message may arrive in between (step 7). A reset refused because USB mode or privacy is on is remembered and runs
when that peer reports `active: false`.

Where in the code:

- [macros/room-control/ui.js](../macros/room-control/ui.js) (`widgets.on(W.sceneEnd, ...)`), [macros/room-control/lecture.js](../macros/room-control/lecture.js) (`end()`)
- [macros/room-reset/requests.js](../macros/room-reset/requests.js) (`accept()`), [macros/room-reset/reset.js](../macros/room-reset/reset.js) (`request()`, `verdict()`), [macros/room-reset/actions.js](../macros/room-reset/actions.js) (the steps)

## User journey: deploying to a room

What `npm run deploy -- --host <device> --apply` does. Without `--apply` it stops after printing the plan (step 9):

```mermaid
sequenceDiagram
  autonumber
  actor A as Admin
  participant cli as deploy.js
  participant eng as deploy/engine.js
  participant sim as simulator
  participant dev as Device /putxml
  participant bak as deploy-backups/
  A->>cli: npm run deploy --apply
  cli->>cli: verifyDist() (build.js --check)
  cli->>eng: runRoom()
  eng->>dev: Macros Macro Get (all, with content)
  dev-->>eng: macros on the device
  eng->>eng: mergeConfig, version check
  eng->>sim: preflightEntry() boots merged config
  sim-->>eng: warnings and errors
  eng->>A: Print the plan
  eng->>bak: writeBackup() of overwritten macros
  loop each create or update
    eng->>dev: Macros Macro Save
    eng->>dev: Macros Macro Get (verify SHA-256)
  end
  eng->>dev: Macros Runtime Restart
```

The deploy keeps the settings an admin edited on the device: `mergeConfig` (step 6) takes the configuration block from
the device's copy and puts it into the new bundle, and a newer version on the device blocks the macro as a downgrade.
The preflight (steps 7 and 8) reads that block with a literal-only evaluator, never by running it, and boots the bundle
with it on the simulator to catch configuration warnings before anything is sent. Every save is read back and compared
by SHA-256 (step 12); before overwriting a macro, the engine also checks that nobody changed it on the device since the
plan was made. Storage macros (`*_Storage`) are never written. Room lists (`--hosts`), per-room settings and
`--restore` are in [docs/deploy.md](deploy.md).

Where in the code:

- [scripts/deploy.js](../scripts/deploy.js) (`main`, `verifyDist`), [scripts/deploy/args.js](../scripts/deploy/args.js), [scripts/deploy/rooms.js](../scripts/deploy/rooms.js)
- [scripts/deploy/engine.js](../scripts/deploy/engine.js) (`deploy`, `finish`, `apply`, `restore`)
- [scripts/deploy/configMerge.js](../scripts/deploy/configMerge.js), [scripts/deploy/preflight.js](../scripts/deploy/preflight.js), [scripts/deploy/backup.js](../scripts/deploy/backup.js)
- [scripts/deploy/device.js](../scripts/deploy/device.js) (the XML commands), [scripts/deploy/transport.js](../scripts/deploy/transport.js) (HTTPS, certificate pin)
- [scripts/deploy/names.js](../scripts/deploy/names.js): which macros deploy may write

## Where state lives

There is no database. All state is on the device, in plain macros:

| Store | Holds | Written by |
| --- | --- | --- |
| The macro itself (`<Name>`) | Code and the configuration block between `[<Name> Configuration Start]` and `End` | The admin (Macro Editor) or deploy |
| `<Name>_Storage` | The macro's runtime data (saved looks, privacy state, panel hashes, outbox) as JSON | The macro, through `createStorage` |
| Device configuration and status | Everything the macros change (volume, cameras, UI language...) | The macros, through `xapi` |
| `deploy-backups/` (computer, gitignored) | Copies of the macros a deploy overwrote, for `--restore` | `scripts/deploy/backup.js` |

The configuration block has one format, defined in [scripts/configBlock.js](../scripts/configBlock.js): the build checks
that it reaches `dist/` word for word, deploy merges it, and the tests use it to boot configuration variants.

## Build and test

How a change gets from the sources to a checked `dist/`:

```mermaid
flowchart LR
  src["macros/"]
  build["npm run build"]
  dist[("dist/")]
  check["build:check"]
  lint["eslint"]
  tests["node --test<br/>(about 3000 tests)"]
  hook["pre-commit hook"]
  ci["GitHub CI<br/>(pull requests, manual)"]
  src --> build
  build -->|"commit with sources"| dist
  dist --> check
  check -->|pretest| tests
  hook -->|npm run check| lint
  hook -->|npm run check| check
  ci -->|lint, test, audit| check
```

`npm run check` is `lint` plus `npm test`, and `npm test` first runs `build:check`, which fails when `dist/` is stale,
missing a file or has an extra one. The tests then boot the files in `dist/` on the simulator: `test/<slug>/` per macro,
and `test/collection/` boots every macro but USB_Mode_Version_2, which has its own contract tests, on every device profile
(Room 55, Desk Pro, Codec Pro, Board Pro) and checks the contract, the texts, the buttons, the banners and the size budgets. The pre-commit hook (`npm run hooks`) runs `npm run check`
and refuses files that may hold secrets. The general CI workflow runs for pull requests and by manual
dispatch; nothing in CI deploys to a device.

Where in the code:

- [package.json](../package.json): the scripts
- [scripts/simulator/](../scripts/simulator/): the xapi mock ([xapiMock.js](../scripts/simulator/xapiMock.js)), the device profiles ([devices/](../scripts/simulator/devices/)), the virtual clock ([clock.js](../scripts/simulator/clock.js)) and the `xapi` import hook ([loader.js](../scripts/simulator/loader.js))
- [test/support/macro-harness.js](../test/support/macro-harness.js): `bootReady`, `createBooter`
- [test/collection/contract.test.js](../test/collection/contract.test.js): the checks over every macro
- [.githooks/pre-commit](../.githooks/pre-commit), [.github/workflows/](../.github/workflows/)

## Code map

The full table of paths is in [CONTRIBUTING.md](../CONTRIBUTING.md#layout). A reading order for a first visit:

1. [scripts/collection.js](../scripts/collection.js): what the 22 macros are called and where they live.
2. [macros/soft-mute/](../macros/soft-mute/): a small macro, from `config.js` to `main.js`.
3. [macros/shared/](../macros/shared/): `xapi.js`, `widgets.js`, `storage.js`, `bus.js`, then whatever a macro imports.
4. [test/soft-mute/](../test/soft-mute/) and [scripts/simulator/run.js](../scripts/simulator/run.js): how a macro is booted offline.
5. [scripts/deploy/engine.js](../scripts/deploy/engine.js): how the files reach a device.
