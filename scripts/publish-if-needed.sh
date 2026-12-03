#!/usr/bin/env bash
# Publish one package directory, or succeed when that exact version already exists.
set -euo pipefail

PACKAGE_DIR="${1:-.}"
NAME=$(node -p "require('./$PACKAGE_DIR/package.json').name")
VERSION=$(node -p "require('./$PACKAGE_DIR/package.json').version")

if PUBLISHED_VERSION=$(npm view "$NAME@$VERSION" version 2>/dev/null) && [[ "$PUBLISHED_VERSION" == "$VERSION" ]]; then
  echo "$NAME@$VERSION already exists; skipping publish"
  exit 0
fi

echo "publishing $NAME@$VERSION"
TEMP_DIR=$(mktemp -d)
trap 'rm -rf "$TEMP_DIR"' EXIT
PACK_JSON=$(node scripts/pack-package.mjs "$PACKAGE_DIR" --json --pack-destination "$TEMP_DIR")
PACK_FILE=$(node -e 'const [pack]=JSON.parse(process.argv[1]); process.stdout.write(pack.filename)' "$PACK_JSON")
npm publish "$TEMP_DIR/$PACK_FILE"
