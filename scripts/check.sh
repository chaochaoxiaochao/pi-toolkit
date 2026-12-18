#!/usr/bin/env bash
# Fast local gate for unattended Pi runs, the settle hook and every push (CI runs no tests). Exits non-zero on any failure.
# Works from a fresh clone on Ubuntu with Node 22 and a global Pi install
# (tests resolve @earendil-works/* from the installed Pi; see .npmrc).
set -euo pipefail

ROOT_DIR=$(cd "$(dirname "$0")/.." && pwd)
cd "$ROOT_DIR"

command -v pi >/dev/null || { echo "check.sh: pi is not on PATH; tests need the installed Pi" >&2; exit 1; }

# .npmrc sets omit=peer and the lock file has no peer entries, so plain `npm ci` refuses.
# --ignore-scripts keeps the root postinstall from overwriting ~/.pi/agent/AGENTS.md.
if [[ ! -e node_modules/@maxiaochao/pi-toolkit-core ]]; then
  npm ci --ignore-scripts --legacy-peer-deps --no-audit --no-fund
fi

npm test
if compgen -G "tests/acceptance/*.mjs" >/dev/null; then
  for test in tests/acceptance/*.mjs; do node --experimental-strip-types "$test"; done
fi
node scripts/pack-package.mjs . --dry-run >/dev/null

# The guard allows `git push` only when this file names the current, clean HEAD.
if [[ -z "$(git status --porcelain)" ]]; then
  git rev-parse HEAD > "$(git rev-parse --git-path pi-check-ok)"
fi
echo "check.sh: all checks passed"
