#!/usr/bin/env bash
# Deploys the macros of the lecture room with the Room 55 and the INOGENI, one stage at a time.
# Every stage shows the plan of scripts/deploy.js first (a dry run) and writes to the device only after you type "yes".
# The walk-through is docs/room55-deployment.md.
#
# Runs with the bash of macOS (3.2) and of Linux. Needs Node.js 22.15 or later and `npm ci` in this repository.

set -euo pipefail

usage() {
  cat <<'EOF'
Usage: scripts/deploy-room55.sh <step> [arguments] [-- options for scripts/deploy.js]

Steps, in the order of docs/room55-deployment.md:
  init              create deploy-rooms/room55.env and deploy-rooms/room55.json (once, never overwrites)
  check             check this computer, the repository and the settings
  fingerprint       read the certificate of the device and pin its fingerprint
  plan              dry run of every macro of the room; writes nothing
  diagnostics       Collection_Probe and USB_Mode_Diagnostics
  usb               USB_Mode_Version_2
  zoom              Join_Zoom
  macros A,B,...    other macros of the collection, for example Soft_Mute,Room_Reset
  restore DIR       put back the macros of a backup in deploy-backups/

Everything after "--" goes to scripts/deploy.js unchanged, for example:
  scripts/deploy-room55.sh usb -- --fresh-config USB_Mode_Version_2

Settings come from deploy-rooms/room55.env (another file: ROOM55_ENV=path). The password is asked for and never stored;
ROOMOS_USER and ROOMOS_PASSWORD in the environment are used when they are set.
EOF
}

say() { printf '%s\n' "$*"; }
step() { printf '\n== %s ==\n' "$*"; }
warn() { printf 'warning: %s\n' "$*" >&2; }
die() {
  printf 'error: %s\n' "$*" >&2
  exit 1
}

# Paths below are relative to the repository root
cd "$(dirname "$0")/.."

ENV_FILE=${ROOM55_ENV:-deploy-rooms/room55.env}
DIAGNOSTICS_MACROS=Collection_Probe,USB_Mode_Diagnostics
USB_MACROS=USB_Mode_Version_2
ZOOM_MACROS=Join_Zoom

HOST=
FINGERPRINT=
CA=
FILE_USER=
ROOM_CONFIG=deploy-rooms/room55.json
EXTRA_MACROS=

# The settings file is read line by line, never sourced: it can only set these keys
load_settings() {
  [ -f "$ENV_FILE" ] || die "$ENV_FILE is missing. Run: scripts/deploy-room55.sh init"
  local line key value number=0
  while IFS= read -r line || [ -n "$line" ]; do
    number=$((number + 1))
    case "$line" in
      '' | '#'*) continue ;;
      *=*) ;;
      *) die "$ENV_FILE line $number: expected KEY=value" ;;
    esac
    key=${line%%=*}
    value=${line#*=}
    # Surrounding blanks and one pair of quotes are dropped
    value=$(printf '%s' "$value" | sed -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//' -e 's/^"\(.*\)"$/\1/' -e "s/^'\(.*\)'$/\1/")
    case "$key" in
      HOST) HOST=$value ;;
      FINGERPRINT) FINGERPRINT=$value ;;
      CA) CA=$value ;;
      ROOMOS_USER) FILE_USER=$value ;;
      ROOM_CONFIG) ROOM_CONFIG=$value ;;
      EXTRA_MACROS) EXTRA_MACROS=$value ;;
      *) die "$ENV_FILE line $number: unknown setting $key" ;;
    esac
  done <"$ENV_FILE"
  [ -n "$HOST" ] || die "HOST is empty in $ENV_FILE"
  if [ -n "$FINGERPRINT" ] && [ -n "$CA" ]; then
    die "$ENV_FILE sets both FINGERPRINT and CA; keep one"
  fi
}

# The options that tell scripts/deploy.js how to trust the certificate of the device
TLS_OPTIONS=()
tls_options() {
  TLS_OPTIONS=()
  if [ -n "$FINGERPRINT" ]; then
    TLS_OPTIONS=(--fingerprint "$FINGERPRINT")
  elif [ -n "$CA" ]; then
    TLS_OPTIONS=(--ca "$CA")
  fi
}

ask_credentials() {
  if [ -z "${ROOMOS_USER:-}" ]; then
    ROOMOS_USER=$FILE_USER
  fi
  if [ -z "${ROOMOS_USER:-}" ]; then
    read -r -p "Device user (admin or integrator role): " ROOMOS_USER || die "no user given"
  fi
  if [ -z "${ROOMOS_PASSWORD:-}" ]; then
    # IFS=: blanks at the start or the end belong to the password
    IFS= read -r -s -p "Password of $ROOMOS_USER on $HOST: " ROOMOS_PASSWORD || die "no password given"
    printf '\n'
  fi
  [ -n "$ROOMOS_USER" ] && [ -n "$ROOMOS_PASSWORD" ] || die "a device user and a password are needed"
  export ROOMOS_USER ROOMOS_PASSWORD
}

confirm() {
  local answer
  printf '\n%s\nType yes to go on, anything else stops: ' "$1"
  read -r answer || answer=
  [ "$answer" = yes ] || die "stopped, nothing was written in this step"
}

# A temporary copy of the room settings with only the macros of one stage: scripts/deploy.js refuses settings for macros
# that are not deployed. It can hold PINs, so it is private and removed when the script ends.
STAGE_CONFIG=
cleanup() {
  if [ -n "$STAGE_CONFIG" ] && [ -f "$STAGE_CONFIG" ]; then
    rm -f -- "$STAGE_CONFIG"
  fi
}
trap cleanup EXIT

stage_config() {
  local macros=$1
  cleanup
  STAGE_CONFIG=
  # An empty ROOM_CONFIG means: no room settings. A file that is missing is an error, or PINs would be left out without a word
  [ -n "$ROOM_CONFIG" ] || return 0
  [ -f "$ROOM_CONFIG" ] || die "$ROOM_CONFIG (ROOM_CONFIG in $ENV_FILE) does not exist. Correct the path, or set ROOM_CONFIG= to deploy without room settings"
  STAGE_CONFIG=$(umask 077 && mktemp "${TMPDIR:-/tmp}/room55-settings.XXXXXX")
  local status=0
  node --input-type=module -e '
    import fs from "node:fs";
    import { MACRO_NAMES } from "./scripts/deploy/names.js";
    const [file, list, out] = process.argv.slice(1);
    const read = () => {
      try {
        return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
      } catch {
        return undefined;
      }
    };
    const all = read();
    if (all === undefined || all === null || typeof all !== "object" || Array.isArray(all)) process.exit(4);
    const unknown = Object.keys(all).filter(name => !MACRO_NAMES.includes(name));
    if (unknown.length > 0) {
      console.error(`not a macro of the collection: ${unknown.map(name => JSON.stringify(name.slice(0, 64))).join(", ")}`);
      process.exit(5);
    }
    const names = list.split(",");
    const kept = Object.fromEntries(Object.entries(all).filter(([name]) => names.includes(name)));
    fs.writeFileSync(out, JSON.stringify(kept, null, 2) + "\n", { mode: 0o600 });
    process.exit(Object.keys(kept).length > 0 ? 0 : 3);
  ' "$ROOM_CONFIG" "$macros" "$STAGE_CONFIG" || status=$?
  if [ "$status" -ne 0 ]; then
    case "$status" in
      # The file has no settings for these macros
      3) ;;
      5) die "$ROOM_CONFIG has settings for the names above; correct them, or those settings would be left out" ;;
      *) die "$ROOM_CONFIG could not be read as one JSON object" ;;
    esac
    cleanup
    STAGE_CONFIG=
  fi
}

# "Soft_Mute, Room_Reset" -> "Soft_Mute,Room_Reset"
without_blanks() { printf '%s' "$1" | tr -d '[:space:]'; }

deploy() {
  node scripts/deploy.js --host "$HOST" ${TLS_OPTIONS[@]+"${TLS_OPTIONS[@]}"} "$@"
}

# Plans one stage, and applies it after a yes. The macros are activated, the others on the device keep their state.
run_stage() {
  local label=$1 macros
  macros=$(without_blanks "$2")
  shift 2
  load_settings
  tls_options
  ask_credentials
  stage_config "$macros"
  local settings=()
  if [ -n "$STAGE_CONFIG" ]; then
    settings=(--room-config "$STAGE_CONFIG")
    say "Room settings from $ROOM_CONFIG for: $macros"
  fi

  step "$label: plan (dry run, nothing is written)"
  if ! deploy --only "$macros" --activate "$macros" ${settings[@]+"${settings[@]}"} "$@"; then
    die "the plan above is blocked or failed, nothing was written. See \"When the plan is blocked\" in docs/room55-deployment.md"
  fi

  confirm "Write $macros to $HOST now? The macros runtime restarts once at the end, so do it while the room is free."
  step "$label: apply"
  deploy --only "$macros" --activate "$macros" ${settings[@]+"${settings[@]}"} --apply "$@"
  say ""
  say "Done. If a macro was overwritten, its old version is in the backup folder named above;"
  say "scripts/deploy-room55.sh restore <that folder> puts it back."
}

cmd_init() {
  mkdir -p deploy-rooms
  chmod 700 deploy-rooms
  if [ -f "$ENV_FILE" ]; then
    say "$ENV_FILE exists, left as it is"
  else
    (
      umask 077
      cat >"$ENV_FILE" <<'EOF'
# Settings of scripts/deploy-room55.sh. This file stays on your computer (deploy-rooms/ is in .gitignore).
# No password here: the script asks for it.

# Host name or IP address of the Room 55, optionally with :port
HOST=
# Filled in by: scripts/deploy-room55.sh fingerprint
FINGERPRINT=
# Instead of FINGERPRINT, when the device has a certificate of your own CA: the path of the CA file (PEM)
CA=
# A device user with the admin or integrator role
ROOMOS_USER=admin
# Settings per macro (PINs, domains, webhook URLs) that the deploy writes into the configuration blocks. Empty: none
ROOM_CONFIG=deploy-rooms/room55.json
# More macros of the room for the "plan" step, comma-separated, for example Soft_Mute,Room_Reset
EXTRA_MACROS=
EOF
    )
    say "Created $ENV_FILE. Fill in HOST."
  fi
  if [ -f "$ROOM_CONFIG" ]; then
    say "$ROOM_CONFIG exists, left as it is"
  else
    (
      umask 077
      cat >"$ROOM_CONFIG" <<'EOF'
{
  "Join_Zoom": { "sipDomain": "zoomcrc.com", "extraDomains": ["lej.zmeu.us"] }
}
EOF
    )
    say "Created $ROOM_CONFIG with the Zoom X settings of Join_Zoom. Adjust it to your room (see the guide)."
  fi
}

cmd_check() {
  local problems=0
  step "This computer"
  if ! command -v node >/dev/null 2>&1; then
    die "Node.js is not installed (22.15 or later is needed)"
  fi
  if node -e 'const [a, b] = process.versions.node.split(".").map(Number); process.exit(a > 22 || (a === 22 && b >= 15) ? 0 : 1)'; then
    say "Node.js $(node -p process.versions.node): ok"
  else
    warn "Node.js $(node -p process.versions.node) is too old, 22.15 or later is needed"
    problems=$((problems + 1))
  fi
  if [ "${NODE_TLS_REJECT_UNAUTHORIZED:-}" = 0 ]; then
    warn "NODE_TLS_REJECT_UNAUTHORIZED=0 is set; the deploy refuses to run with it. Unset it."
    problems=$((problems + 1))
  fi
  [ -d node_modules ] || die "node_modules is missing. Run: npm ci"

  step "The repository"
  if command -v git >/dev/null 2>&1 && git rev-parse --git-dir >/dev/null 2>&1; then
    say "Commit $(git rev-parse --short HEAD) on $(git rev-parse --abbrev-ref HEAD)"
    if [ -n "$(git status --porcelain -- macros dist)" ]; then
      warn "macros/ or dist/ has uncommitted changes; what you deploy then has no commit to point to"
    fi
  fi
  say "Running npm run check (lint, build check and tests, about 15 seconds) ..."
  if npm run --silent check >/dev/null 2>&1; then
    say "npm run check: ok"
  else
    warn "npm run check failed. Run it on its own to see why, and don't deploy until it passes."
    problems=$((problems + 1))
  fi

  step "The settings"
  load_settings
  say "Device: $HOST"
  if [ -n "$FINGERPRINT" ]; then
    say "Certificate: pinned fingerprint"
  elif [ -n "$CA" ]; then
    [ -f "$CA" ] || { warn "the CA file $CA does not exist"; problems=$((problems + 1)); }
    say "Certificate: checked against $CA"
  else
    warn "no FINGERPRINT and no CA: the certificate must chain to a CA of this computer. A Room 55 usually has a self-signed certificate; run the fingerprint step."
  fi
  if [ -z "$ROOM_CONFIG" ]; then
    say "Room settings: none (ROOM_CONFIG is empty)"
  elif [ -f "$ROOM_CONFIG" ]; then
    if node -e 'JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"))' "$ROOM_CONFIG" 2>/dev/null; then
      say "Room settings: $ROOM_CONFIG"
    else
      warn "$ROOM_CONFIG is not valid JSON"
      problems=$((problems + 1))
    fi
  else
    warn "the room settings $ROOM_CONFIG do not exist; set ROOM_CONFIG= in $ENV_FILE to deploy without them"
    problems=$((problems + 1))
  fi
  case "$(ls -ld deploy-rooms 2>/dev/null)" in
    d???r* | d??????r*) warn "deploy-rooms/ can be read by other users of this computer; run: chmod 700 deploy-rooms" ;;
  esac

  if [ "$problems" -gt 0 ]; then
    die "$problems problem(s) above; fix them before you deploy"
  fi
  say ""
  say "All checks passed."
}

cmd_fingerprint() {
  load_settings
  step "Certificate of $HOST"
  local output found answer
  output=$(node scripts/deploy.js --host "$HOST" --print-fingerprint) || die "could not read the certificate of $HOST"
  printf '%s\n' "$output"
  found=$(printf '%s\n' "$output" | sed -n 's/^SHA-256 fingerprint: //p')
  [ -n "$found" ] || die "no fingerprint in the answer above"
  say ""
  say "Open the web interface of the device, show the details of its certificate and compare the SHA-256 fingerprint."
  printf 'Is it the same? Type yes to pin it in %s: ' "$ENV_FILE"
  read -r answer || answer=
  [ "$answer" = yes ] || die "not pinned"
  local updated
  updated=$(umask 077 && mktemp "$ENV_FILE.XXXXXX")
  awk -v fp="$found" '
    /^FINGERPRINT=/ { print "FINGERPRINT=" fp; done = 1; next }
    { print }
    END { if (!done) print "FINGERPRINT=" fp }
  ' "$ENV_FILE" >"$updated"
  mv -- "$updated" "$ENV_FILE"
  say "Pinned. The deploy steps now check this fingerprint before they send anything."
}

cmd_plan() {
  load_settings
  tls_options
  ask_credentials
  local macros="$DIAGNOSTICS_MACROS,$USB_MACROS,$ZOOM_MACROS"
  if [ -n "$EXTRA_MACROS" ]; then
    macros="$macros,$(without_blanks "$EXTRA_MACROS")"
  fi
  stage_config "$macros"
  local settings=()
  if [ -n "$STAGE_CONFIG" ]; then
    settings=(--room-config "$STAGE_CONFIG")
  fi
  step "Plan for $macros (dry run, nothing is written)"
  deploy --only "$macros" ${settings[@]+"${settings[@]}"} "$@"
}

cmd_restore() {
  local dir=${1:-}
  [ -n "$dir" ] || die "which backup? scripts/deploy-room55.sh restore deploy-backups/<host>/<time>"
  [ -d "$dir" ] || die "$dir is not a directory"
  shift
  load_settings
  tls_options
  ask_credentials
  step "Restore from $dir: plan (dry run, nothing is written)"
  deploy --restore "$dir" "$@" || die "the restore plan above is blocked or failed, nothing was written"
  confirm "Put these macros back on $HOST now? The macros runtime restarts once at the end."
  step "Restore: apply"
  deploy --restore "$dir" --apply "$@"
}

[ $# -gt 0 ] || {
  usage
  exit 2
}
command=$1
shift

# Arguments of the step come first, then "--" and the options for scripts/deploy.js
STEP_ARGS=()
PASS=()
while [ $# -gt 0 ]; do
  if [ "$1" = -- ]; then
    shift
    PASS=("$@")
    break
  fi
  STEP_ARGS+=("$1")
  shift
done

# The script itself applies, after the plan and a yes. In the options it would skip both
for option in ${PASS[@]+"${PASS[@]}"}; do
  case "$option" in
    --apply | --apply=*) die "leave out --apply: every step shows its plan and asks before it writes" ;;
  esac
done

# How many arguments the step takes (before "--"), and whether it takes options for scripts/deploy.js
expect() {
  [ ${#STEP_ARGS[@]} -le "$1" ] || die "unexpected argument for $command: ${STEP_ARGS[$1]} (options for scripts/deploy.js come after --)"
  [ "$2" = options ] || [ ${#PASS[@]} -eq 0 ] || die "$command takes no options for scripts/deploy.js"
}
case "$command" in
  init | check | fingerprint) expect 0 none ;;
  plan | diagnostics | usb | zoom) expect 0 options ;;
  macros | restore) expect 1 options ;;
esac

case "$command" in
  -h | --help | help) usage ;;
  init) cmd_init ;;
  check) cmd_check ;;
  fingerprint) cmd_fingerprint ;;
  plan) cmd_plan ${PASS[@]+"${PASS[@]}"} ;;
  diagnostics) run_stage "Diagnostics" "$DIAGNOSTICS_MACROS" ${PASS[@]+"${PASS[@]}"} ;;
  usb)
    say "Before this step: Cisco's native \"Call from laptop\" (Video Output HDMI Passthrough Allowed) must be off, and an"
    say "older USB Mode macro under another name must be deactivated. See the guide."
    run_stage "USB Mode" "$USB_MACROS" ${PASS[@]+"${PASS[@]}"}
    ;;
  zoom)
    say "Before this step: deactivate the macros of the old Join Zoom 4-1-1 suite (JoinZoom_Main_4-1-1,"
    say "JoinZoom_Config_4-1-1, JoinZoom_JoinText_4-1-1) in the Macro Editor. Keep Memory_Storage."
    run_stage "Join_Zoom" "$ZOOM_MACROS" ${PASS[@]+"${PASS[@]}"}
    ;;
  macros)
    [ ${#STEP_ARGS[@]} -eq 1 ] || die "which macros? scripts/deploy-room55.sh macros Soft_Mute,Room_Reset"
    run_stage "Macros" "${STEP_ARGS[0]}" ${PASS[@]+"${PASS[@]}"}
    ;;
  restore) cmd_restore ${STEP_ARGS[@]+"${STEP_ARGS[@]}"} ${PASS[@]+"${PASS[@]}"} ;;
  *)
    usage >&2
    die "unknown step: $command"
    ;;
esac
