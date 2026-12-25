# Deploy to a device (`scripts/deploy.js`)

`npm run deploy -- --host <device>` copies the built macros in `dist/` to one RoomOS 11.28+ device over the HTTPS xAPI
(`/putxml`). It keeps the configuration that the admin edited on the device. The script uses Node built-ins and one
other package: `parseAst` of `rollup`, which reads the configuration blocks without running them. `npm ci` installs
it, so run that first.

For the Room 55 lecture room, `scripts/deploy-room55.sh` wraps this tool in stages with a confirmation before every
write; see [room55-deployment.md](room55-deployment.md).

It is a dry run unless you add `--apply`. Run the dry run first and read the plan.

## Setup

1. Run `npm ci` and `npm run build` (the script reads `dist/`).
2. You need a device user with a role that may use `Macros Macro Save`, `Macros Macro Activate` and
   `Macros Runtime Restart`: an **admin** or **integrator** user. HTTPS must be enabled on the device. It is on by
   default, and the web interface uses it.
3. The script asks for the user and the password in a terminal and doesn't echo the password. It never accepts them as
   arguments and never prints, logs or stores them.

For a run without a terminal, put them into the environment. Read the password in, so that it doesn't end up in the
history of the shell:

```
export ROOMOS_USER=admin
read -rs ROOMOS_PASSWORD; export ROOMOS_PASSWORD
```

Without a terminal and without the variables it exits with a message. The script reads the two variables once and removes them from its own environment
right away, so no child process (the build check below) inherits them.

### `dist/` must be current

Before any request to a device, the script runs the same check as `npm run build:check`. It runs as a child process
with an environment of its own: `PATH` only, no credentials. When `dist/` differs from what the sources build, the run
ends with exit code 1 and nothing is sent. Run `npm run build` then. `--print-fingerprint` and `--restore` do not use
`dist/` and skip the check.

## Certificate

TLS is always verified, and there is no `--insecure`. The script also refuses to start (exit 2) when
`NODE_TLS_REJECT_UNAUTHORIZED=0` is set in the environment, because that switches certificate validation off for the
whole Node process. Unset it and use `--ca` or `--fingerprint`.

By default the certificate must be valid for the host name (or IP) and chain to the system CAs. `--ca FILE` adds a PEM
CA file, for example your own CA.

For a device with a self-signed certificate, pin the certificate. Read the fingerprint once, compare it with the one in
the device's web interface (certificate details) and pass it:

```
node scripts/deploy.js --host room55.example.com --print-fingerprint
node scripts/deploy.js --host room55.example.com --fingerprint AA:BB:...
```

`--print-fingerprint` connects without credentials, prints the SHA-256 fingerprint and the common name, and sends
nothing. It also reminds you to verify the fingerprint out of band, in the certificate details of the device's web
interface, before you use it with `--fingerprint`. The connection that printed it was not validated, so an attacker on
the network could have presented another certificate.

`--fingerprint` takes the SHA-256 of the leaf certificate (hex, with or without colons, any case) and replaces the CA
validation. The script opens the TLS connection first and compares the fingerprint. Only then does it make the HTTP
request, on that very connection. A mismatch is an error, and no HTTP byte and no Authorization header was sent. A pin
cannot be combined with `--ca`.

The script uses only `https`, on port 443 unless you give `--host name:port`.

## Use

```
npm run deploy -- --host room55.example.com --only Soft_Mute,Scheduler             # dry run
npm run deploy -- --host room55.example.com --only Soft_Mute,Scheduler --apply     # write
npm run deploy -- --host room55.example.com --only Soft_Mute --apply --activate Soft_Mute
npm run deploy -- --host room55.example.com                                        # dry run of all macros
```

| Option | Meaning |
| --- | --- |
| `--host name\|ip[:port]` | The device (required unless `--hosts` is given). |
| `--only A,B` | Only these macros of `scripts/collection.js` (default: all). |
| `--apply` | Write to the device. Without it, the script only reads. |
| `--activate A,B` | Activate these macros. Otherwise new macros stay off, and existing macros keep their Active state. Storage macros are refused. |
| `--no-restart` | Do not restart the macro runtime at the end. |
| `--restart` | Restart the macro runtime at the end even when this run changes nothing. Use it after a run that saved macros but whose restart failed or was left out: the next run finds nothing to change and would not restart. Excludes `--no-restart`. |
| `--fresh-config A,B` | Use the default configuration of `dist/` for these macros instead of the one on the device. |
| `--backup-dir DIR` | Backup directory (default `deploy-backups/<host>/<time>/`). With `--hosts` every room gets `DIR/<host>/<time>/`. An existing directory that group or others can write to (mode `& 022`) is refused. |
| `--hosts FILE` | Several rooms, see Several rooms. Cannot be combined with `--host`. |
| `--continue` | With `--hosts --apply`: go on with the next room after a failing one. |
| `--room-config FILE` | Settings per room, see Room settings. |
| `--profile NAME` | Device profile of the preflight: `room55` (default), `deskPro`, `codecProDualPtz`, `boardPro`. |
| `--strict` | Preflight errors, and configuration blocks the preflight reports as `not checkable`, block the macro. |
| `--allow-downgrade` | Install a macro whose version in `dist/` is older than the one on the device, or where either version is unknown. Without it, such a macro is blocked. |
| `--no-preflight` | Do not check the configuration before sending. |
| `--ca FILE`, `--fingerprint SHA256`, `--print-fingerprint` | See Certificate. |
| `--restore DIR` | Put back the macros of a backup (see Restore). |
| `--force-host` | With `--restore`: accept a backup that was taken from another host. |
| `--timeout-ms N` | Timeout per request, default 30000. Save and reading the macro list get twice as long. |
| `--limit-kb N` | Assumed macro storage of the device, default 2048. A run is blocked only when it increases the usage and ends above the limit. A device that is already over the limit and does not get worse only gets a warning. |

Unknown options, and macro names that are not in `scripts/collection.js`, end with exit code 2 and the usage. Exit code
1 means the run failed or was blocked.

### The plan

The plan lists every selected macro with one of these states:

- `create`: not on the device.
- `update`: on the device and different after the configuration merge. When the version is the same but the code outside
  the settings differs, a warning says so: somebody edited the macro on the device, and the edit is replaced.
- `unchanged`: same SHA-256 after the merge. Nothing is sent.
- `blocked`: with the reason, for example a macro whose content the device did not send. While one selected macro is blocked, nothing at all is written.

`unchanged` ignores a difference in line endings alone (CRLF against LF). The plan also shows the sizes (UTF-8 bytes)
and the macro storage of the device before and after. That is the sum of all macros on the device, checked against the
assumed limit; going over the limit blocks. The plan also shows the activations and whether the macro runtime is
restarted. It never prints configuration values, only the names of keys.

#### Versions

Every `create`, `update` and `unchanged` line also shows the version of the macro: `(device 1-0-0 -> repo 1-1-0)`, or
`(new, repo 1-0-0)` for a macro that is not on the device. A version that cannot be read shows as `unknown`.

The versions come from the banner of the file. In a bundle of this collection that is line 2, `<Name> <a-b-c>`. For
`USB_Mode_Version_2` it is the `Version:` line of its first comment block. The script reads them with
`macros/shared/version.js`, from the content on the device (which the plan fetches anyway) and from `dist/<name>.js`.
It takes only text of the form `1-0-0` from either file. A device copy that was edited by hand and lost its banner
shows `unknown`.

When the repository is older than the device (`dist/` has `1-0-0`, the device `1-1-0`), the `update` is `blocked` with
the reason `DOWNGRADE, dist/ has 1-0-0 but the device has 1-1-0` (`blocked ... DOWNGRADE ...`). Since one blocked
macro stops all writing, nothing is written then. With `--allow-downgrade` the plan prints only a warning line
`WARNING: <name>: DOWNGRADE, dist/ has 1-0-0 but the device has 1-1-0 ...`, and `--apply` sends the older macro.
Usually the right fix is a current `dist/` (`npm run build`) or a newer checkout.

An `update` is also `blocked` (reason `version unknown, ...`) when either version cannot be read. `unknown` comes from
a banner that was edited away on the device, or from a `dist/` file without a banner. A downgrade cannot be ruled out
then. `--allow-downgrade` turns it into a warning line `WARNING: <name>: version unknown ...`. A `create` and an
`unchanged` macro are not affected.

### Several rooms

`--hosts FILE` takes a JSON array with one object per room. The file is strictly validated: unknown keys, duplicate
names or hosts and bad values end with exit code 2.

```json
[
  { "name": "Room 55", "host": "room55.example.com", "fingerprint": "AA:BB:...", "roomConfig": "room55.json" },
  { "name": "Board", "host": "10.0.0.7:8443", "ca": "ca.pem" },
  { "name": "Lab", "host": "lab.example.com", "roomConfig": { "Scheduler": { "reboot.enabled": true } } }
]
```

- `name` is the label in the output and the summary. `host` works like `--host`.
- `fingerprint` pins that room. `ca` adds a CA file for it; a relative path is relative to the directory of the hosts
  file. A global `--ca` is the default for the rooms without `fingerprint`. A global `--fingerprint` is not allowed
  with `--hosts`.
- `roomConfig` is a file name (relative to the hosts file) or the settings object itself. Without it, the rooms use
  `--room-config` if you give it.
- With `--apply` the script first prints the list of rooms (name, host, pinned yes or no), before it asks for or uses
  the credentials. You see a wrong file before anything is written.
- The rooms are planned one after the other, each under a heading `== Room <name> (<host>) ==`. The run ends with a
  table: room, number of create / update / unchanged / blocked macros, and restart yes or no. A dry run plans every
  room.
- `--apply` applies room by room and stops at the first room that fails or is blocked. The summary says which rooms
  are done, which failed and which were not run. With `--continue` the script goes on with the next room instead, and
  the exit code is still 1. Every room has its own plan, backup and restart. `--backup-dir DIR` becomes
  `DIR/<host>/<time>/`, like the default path.
- The **same** `ROOMOS_USER` and `ROOMOS_PASSWORD` are used for every room, and a terminal is asked once.
  `--print-fingerprint` prints the fingerprint of every room.
- `--restore` works on one device. Use `--host` for it.
- In the summary a room is `done`, `planned`, `blocked` (the plan had problems, nothing was written),
  `failed (0 of n written)`, `partial (k of n written)` (a failure after k macros were saved), or `not run`. If a
  failure happens before a room even starts (for example no transport), the run still ends with the summary.

### Room settings

`--room-config FILE` (or `roomConfig` of a room) sets values of the configuration block, for example a PIN or a webhook
URL per room:

```json
{
  "Scheduler": { "reboot.enabled": true, "reboot.days": "daily" },
  "Help_Button": { "targets": [{ "type": "webhook", "url": "https://hooks.example.com/PLACEHOLDER", "headers": {} }] },
  "Settings_Pro": { "pin": "0000" }
}
```

The format is `{ "<Macro>": { "<key.path>": <JSON value> } }`. The key paths are those of the plan, such as
`reboot.days`. For an object other than `config`, its name comes first: `texts.en`. After the configuration of the
device is merged in, the script finds the source range of each value with the parser. It replaces that range with the
JSON text of the value, indented to fit. You can set only keys that exist in the block. Values are JSON: text, number,
`true`/`false`, `null`, array or object. A key set this way is a change like any other. A macro whose block already has
the text is `unchanged`, any other is `update`.

A value that contains `Configuration Start]` or `Configuration End]` is refused (exit 2, with the key name), because it
could end or split the block that the next deploy reads. After the values are merged, the script finds the block again.
It requires the same single block, with unchanged text around it.

These cases are blocked, with the key name: a key that is not in the block, a macro that is not in the selection
(`--only`), a macro without a configuration block, a key and one of its parents in the same file, and a value for a
parent key that lacks some of its keys (give all of them, or set single keys such as `reboot.days`). The plan shows
`(room settings: pin, reboot.days)`, which means key names only, never values.

Room files hold PINs and webhook URLs. Keep them in `deploy-rooms/` (in `.gitignore`), and never commit them.

### Preflight

For every `create` and `update`, the script checks the configuration block that will be sent before anything is
written. The plan shows `preflight: ok`, `2 warnings`, `1 error` or `not checkable`.

1. A literal-only evaluator over the syntax tree evaluates the top-level `const x = { ... }` objects of the block. It
   accepts objects, arrays, text, number, `true`/`false`/`null`, minus or plus before a number, and template literals
   without `${}`. Anything else (a function call, an operator, a variable, a spread, a statement next to the objects)
   makes that macro `not checkable`, with a warning. **Code from a device is never executed.**
2. The script starts the macro's own bundle from `dist/` in the offline simulator (`scripts/simulator/`, the device
   profiles of the tests). The default block is replaced by the generated `const <name> = <JSON>;` declarations, and
   the bundle runs on `--profile` (default `room55`) for 5 seconds of virtual time. The warnings and errors it logs at
   start are the `checkConfig()` findings of the macro, for example "personal.pin must be a text". They are listed as
   `WARNING: preflight ...` lines.
3. `--strict` blocks a macro with preflight errors and a macro whose block is `not checkable`, also when the check
   itself failed. Without `--strict` they are only shown. `--no-preflight` skips all of this. Warnings that the default
   configuration produces too (for example "No PIN is set") are shown as well.

The preflight needs no network and writes nothing, because the bundle is handed to the simulator in memory. The
messages come from the macro and can quote part of a value, so the script **redacts** them before it prints them.
Quoted text becomes `"<n chars>"`, URLs become `<url>` and every run of digits becomes `<digits>`. The plan says so when
it shows such messages. Only the objects that the default block of `dist/` declares are generated. Non-finite numbers
(`1e999`) make a macro not checkable.

Text from the device is checked before it reaches the parser. A block longer than 256 KB or nested deeper than 200
brackets is `blocked` ("cannot be read"). A key path that two properties or objects produce blocks the macro, for
example `texts.en` from `config.texts` and from `const texts`. Values from a room file must be finite and at most 100
levels deep (exit 2, with the key name). U+2028 and U+2029 are escaped in every JSON text that is written into a block.

### Configuration of the device is kept

For every macro with `//[<Name> Configuration Start]` and `//[<Name> Configuration End]` markers, the script keeps the
text between the markers from the copy on the device, word for word. Everything around it comes from `dist/`. The
script parses the two blocks (it doesn't execute them) and compares their key paths:

- Keys in the new default but not on the device: `blocked`. Add them on the device, or use `--fresh-config <Name>`. A new
  version that brings a new option stops here once per room.
- Keys only on the device: a warning. They are kept.
- A device copy without markers, or with a block that cannot be parsed: `blocked` unless you use
  `--fresh-config <Name>`.
- A block that declares a name the macro uses itself: `blocked`, because the macro would not start.
- `--fresh-config <Name>` uses the default block of `dist/`. The settings of that macro on the device (for example its
  PIN) are replaced. The backup keeps them.

The script compares only key **names**, never values, and it prints only names, because configurations hold PINs,
webhook URLs and passwords. It compares every top-level `const x = { ... }` object of the block, not only `config`. The
keys of another object such as `texts` are written `texts.en.key`.

The block also keeps what an admin never touched: a new default icon, and the texts of USB Mode, which are part of its
block, only reach a room with `--fresh-config`.

Below a `texts` node (the user maps with text overrides, at any depth), keys that exist only on the device give no
warning. Default keys that the device lacks there still block, because a missing text shows as an empty label.

If the device block uses one line ending (CRLF or LF) and `dist/` the other, the script converts the block to the line
ending of `dist/` when it puts it in. A block with mixed endings is kept as it is. The script parses the merged file as
a whole. A parse error blocks that macro, and the message never quotes the source.

Macros without markers (for example `USB_Mode_Diagnostics`) are replaced as they are.

### What `--apply` does

1. Backs up every macro that will be overwritten to the backup directory.
2. Saves each macro and reads it back. A different SHA-256 stops the run, with no restart. A new macro is saved with
   `Overwrite False`: if somebody created it in the meantime, the device refuses, and the run stops with a hint to run
   it again. Before an existing macro is overwritten (`Overwrite True`), the script reads it again. If its SHA-256
   differs from the one the plan and the backup were made from, the run stops before saving it
   ("changed on the device since the plan, run again"). All saves use `Transpile False`.
3. Activates the macros named in `--activate`.
4. Unless `--no-restart` is given, restarts the macro runtime once if a saved macro is active, a macro was activated or `--restart` is given.
5. Prints a summary.

On a failure the script prints:

- what is certain: the macros saved and verified, and the macros activated;
- which macro is in an unknown state ("possibly written": a Save request was sent and not confirmed or verified);
- whether the macro runtime may have restarted (the failure happened during the restart request) or was not restarted;
- the backup directory and the command to go back, for example
  `npm run deploy -- --host room55.example.com --restore deploy-backups/...` (a dry run; add `--apply`).

A restore does not remove macros that the failed run created. The script says "nothing was written" only when no
change request was sent.

The script never touches a macro whose name is not in `scripts/collection.js`, and never a `*_Storage` or
`Memory_Storage` macro. It never deletes or deactivates anything.

## Size

`npm run size` prints, for every bundled macro, its size against the budget of 135 KB and its five largest modules. It
also prints the total of `dist/` against 1740 KB, which leaves about 300 KB of the assumed 2 MB device storage for the
storage macros. It exits with 1 when a macro or the total is over its budget. The collection total is meant to fit one
device (assumed 2 MB of macro storage, storage macros included). The deploy plan checks the real total of the target
device: the macros already there plus the change, against `--limit-kb`.

## Backups and restore

A backup directory that this run creates has mode 0700, and its files get 0600. An existing directory given with
`--backup-dir` keeps its mode. It is refused before anything is written, though, when group or others can write to it.
`--restore DIR` refuses such a directory too, because its files would decide what is written to the device. The script
warns when the backup directory is inside the repository but not under `deploy-backups/`, because it is not ignored
there.

The backup holds `<Name>.js` (mode 0600) per overwritten macro and a `manifest.json` with the version, host and time,
and per macro the name, file, SHA-256, size and Active. **The files contain whatever the macros contain, including
PINs, webhook URLs and passwords.** `deploy-backups/` is in `.gitignore`. Keep every backup private and delete it when
you no longer need it.

```
npm run deploy -- --host room55.example.com --restore deploy-backups/room55.example.com/2026-10-22T10-11-12.000Z
npm run deploy -- --host room55.example.com --restore deploy-backups/... --apply
```

A backup taken from another host than `--host` is blocked unless you give `--force-host`. The restore directory is
trusted input: its files are written to the device as they are. They are checked against the SHA-256 in the manifest
first, but a person with write access to the directory can change that too. Only restore directories that you made
yourself and keep private.

`--restore` reads the manifest strictly: exact keys, names from `scripts/collection.js`, no storage macros, and every
file must match its SHA-256. It shows the plan. With `--apply` it saves those contents as they are, with the same
checks, a backup of the current state and the same restart rule. `--only` narrows it. The Active state is not changed.

## ASSUMPTIONS

The script was written without a device at hand. Check these on the first run (dry run, then one macro with `--only`):

1. `POST /putxml` with `Macros Macro Get` (no `Name`, `Content True`) returns every macro as `<MacroGetResult status="OK"><Macro item="n"><Name>..</Name><Active>True|False</Active><Content>..</Content></Macro>...`, and the content is exactly what was stored. With `Name` the same for one macro.
2. Errors are an element with `status="Error"` and a `<Reason>` child. Any status other than OK, or an answer without any status, stops the run. A `Get` of a name the device lacks answers with such an error. Answers are capped at 16 MB and 100 levels of nesting.
3. `Macros Macro Save` takes `Name`, `Overwrite True`, `Transpile False` and the content as `<body>`, and does not change Active. A newly saved macro is inactive. `Overwrite False` makes the device refuse a Save of a name that exists.
4. `Macros Macro Activate` takes `Name`; `Macros Runtime Restart` takes no parameters.
5. The macro storage is 2048 KB and the sum of the macro sizes (`--limit-kb`).
6. The content is escaped in XML (`&`, `<`, `>`; a carriage return as `&#13;`) and decoded on read; characters XML cannot carry (control characters) block the macro.
7. The configuration block can be told apart by the markers and a `const config = { ... }` object literal; only its keys are compared.
8. A Save of an existing macro that is active keeps it active and needs one restart of the macro runtime to run the new code.
