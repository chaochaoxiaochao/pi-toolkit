#!/usr/bin/env bash
# The final-content release gate. Child releases validate their target packages plus
# shared package layout and the root tarball; root-only releases validate the suite.
set -euo pipefail

ROOT_DIR=$(cd "$(dirname "$0")/.." && pwd)
SLUGS=("$@")

cd "$ROOT_DIR"
declare -A TARGET_SLUGS=()
for slug in "${SLUGS[@]}"; do
  if [[ -z "$slug" || ! -f "packages/$slug/package.json" ]]; then
    echo "unknown child package: $slug" >&2
    exit 1
  fi
  if [[ -n "${TARGET_SLUGS[$slug]:-}" ]]; then
    echo "duplicate child package: $slug" >&2
    exit 1
  fi
  TARGET_SLUGS[$slug]=1
done

has_slug() {
  [[ -n "${TARGET_SLUGS[$1]:-}" ]]
}

run() {
  printf '+'
  printf ' %q' "$@"
  printf '\n'
  if [[ "${RELEASE_CHECK_DRY_RUN:-0}" != 1 ]]; then
    "$@"
  fi
}

has_package_script() {
  node -e 'const fs=require("node:fs"); const p=JSON.parse(fs.readFileSync(process.argv[1], "utf8")); process.exit(p.scripts?.[process.argv[2]] ? 0 : 1)' "$1/package.json" "$2"
}

BASE_TAG="${RELEASE_CHECK_BASE_TAG:-$(git describe --tags --match 'v[0-9]*' --abbrev=0 HEAD 2>/dev/null || true)}"
CORE_CHANGED=0
if [[ -z "$BASE_TAG" ]] || ! git diff --quiet "$BASE_TAG" -- common/toolkit-core || [[ -n "$(git status --porcelain -- common/toolkit-core)" ]]; then
  CORE_CHANGED=1
fi

if [[ "${#SLUGS[@]}" -gt 0 ]]; then
  echo "==> release check: shared package layout"
  run node tests/package-layout.mjs

  for SLUG in "${SLUGS[@]}"; do
    PACKAGE_DIR="packages/$SLUG"

    echo "==> release check: target package tests: $SLUG"
    run npm --prefix "$PACKAGE_DIR" test

    if has_package_script "$PACKAGE_DIR" load-test; then
      echo "==> release check: target package load checks: $SLUG"
      run npm --prefix "$PACKAGE_DIR" run load-test
    fi

    if [[ "$SLUG" == claude-cage ]]; then
      run npm --prefix "$PACKAGE_DIR" run test:upstream
      run npm --prefix "$PACKAGE_DIR" run test:wired
    fi

    echo "==> release check: child package contents: $SLUG"
    run node scripts/pack-package.mjs "./$PACKAGE_DIR" --dry-run
  done
else
  echo "==> release check: root-owned tests"
  run npm run test:root

  echo "==> release check: root-owned extension load checks"
  run npm run load-test:root
fi

if [[ "$CORE_CHANGED" == 1 ]]; then
  echo "==> release check: shared toolkit Core and consumers"
  if [[ "${#SLUGS[@]}" -gt 0 ]]; then
    run npm --prefix common/toolkit-core test
  fi
  if ! has_slug background-tasks; then
    run npm --prefix packages/background-tasks test
    run npm --prefix packages/background-tasks run load-test
  fi
  if ! has_slug herdr-subagents; then
    run npm --prefix packages/herdr-subagents test
    run npm --prefix packages/herdr-subagents run load-test
  fi
fi

if [[ "$CORE_CHANGED" == 1 ]] || has_slug background-tasks || has_slug herdr-subagents; then
  echo "==> release check: shared runtime integration"
  if [[ "${#SLUGS[@]}" -gt 0 ]]; then
    run node tests/bundled-core.mjs
    run node --experimental-strip-types --import ./packages/background-tasks/tests/runtime.mjs tests/shared-session-runtime.mjs
  fi
  run npm --prefix packages/background-tasks run load-test -- --toolkit
fi

RUN_REAL_HERDR=0
if has_slug herdr-subagents || [[ "$CORE_CHANGED" == 1 ]]; then
  RUN_REAL_HERDR=1
else
  if ! git diff --quiet "$BASE_TAG" -- packages/herdr-subagents || [[ -n "$(git status --porcelain -- packages/herdr-subagents)" ]]; then
    RUN_REAL_HERDR=1
  fi
fi

if [[ "$RUN_REAL_HERDR" == 1 ]]; then
  echo "==> release check: real Herdr child Agent smoke"
  run npm --prefix packages/herdr-subagents run test:real-herdr
else
  echo "==> release check: real Herdr child Agent smoke skipped (Herdr is unchanged)"
fi

echo "==> release check: root package contents"
run node scripts/pack-package.mjs . --dry-run
