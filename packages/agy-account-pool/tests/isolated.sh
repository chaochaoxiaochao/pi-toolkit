#!/usr/bin/env bash
set -euo pipefail
home=$(mktemp -d)
trap 'rm -rf "$home"' EXIT
export HOME="$home" XDG_RUNTIME_DIR="$home" PI_CODING_AGENT_DIR="$home/agent" PATH="$home:$PATH"
unset SSH_CONNECTION SSH_CLIENT SSH_TTY XDG_DATA_HOME XDG_CONFIG_HOME GNOME_KEYRING_CONTROL
export POOL_CLI="$(realpath "$(dirname "$0")/../bin/agy-pool")"
dbus-run-session -- bash -eu -c '
  printf test | gnome-keyring-daemon --unlock --components=secrets >/dev/null
  /usr/bin/python3 -I "$1"
  shift
  "$@"
' isolated "$(dirname "$0")/seed.py" "$@"
