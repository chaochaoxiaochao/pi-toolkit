#!/usr/bin/env bash
# Release one or more children and the root bundle from the same commit.
# Usage: ./scripts/release-package.sh <slug[,slug...]> <child-level> "note" [root-level]
# Each item in <slug[,slug...]> may also specify <slug>:<level> to override <child-level>.
# Levels: child = initial|patch|minor|major; root = patch|minor|major (default: patch).
set -euo pipefail

ROOT_DIR=$(cd "$(dirname "$0")/.." && pwd)
SLUGS_ARG="${1:-}"
DEFAULT_CHILD_LEVEL="${2:-patch}"
NOTE="${3:-release maintenance updates}"
ROOT_LEVEL="${4:-patch}"

[[ -n "$SLUGS_ARG" ]] || {
  echo "Usage: ./scripts/release-package.sh <slug[,slug...]> <initial|patch|minor|major> \"note\" [root-level]" >&2
  exit 1
}
[[ "$DEFAULT_CHILD_LEVEL" =~ ^(initial|patch|minor|major)$ ]] || {
  echo "child level must be initial, patch, minor, or major" >&2
  exit 1
}
[[ "$ROOT_LEVEL" =~ ^(patch|minor|major)$ ]] || {
  echo "root level must be patch, minor, or major" >&2
  exit 1
}

IFS=',' read -r -a RAW_SPECS <<< "$SLUGS_ARG"
if [[ "$SLUGS_ARG" == *, ]]; then
  echo "invalid empty child package in: $SLUGS_ARG" >&2
  exit 1
fi

SLUGS=()
CHILD_LEVELS=()
METADATA_FILES=(package.json package-lock.json CHANGELOG.md)
declare -A SEEN_SLUGS=()

for spec in "${RAW_SPECS[@]}"; do
  [[ -n "$spec" ]] || {
    echo "invalid empty child package in: $SLUGS_ARG" >&2
    exit 1
  }
  if [[ "$spec" == *:* ]]; then
    slug="${spec%%:*}"
    level="${spec#*:}"
  else
    slug="$spec"
    level="$DEFAULT_CHILD_LEVEL"
  fi
  [[ -n "$slug" && -f "$ROOT_DIR/packages/$slug/package.json" ]] || {
    echo "unknown child package: $slug" >&2
    exit 1
  }
  [[ "$level" =~ ^(initial|patch|minor|major)$ ]] || {
    echo "child level for $slug must be initial, patch, minor, or major" >&2
    exit 1
  }
  [[ -z "${SEEN_SLUGS[$slug]:-}" ]] || {
    echo "duplicate child package: $slug" >&2
    exit 1
  }
  SEEN_SLUGS[$slug]=1
  SLUGS+=("$slug")
  CHILD_LEVELS+=("$level")
  METADATA_FILES+=("packages/$slug/package.json" "packages/$slug/CHANGELOG.md")
done

cd "$ROOT_DIR"
[[ "$(git branch --show-current)" == main ]] || {
  echo "coordinated releases must run on main" >&2
  exit 1
}
[[ -z "$(git status --porcelain)" ]] || {
  echo "working tree must be clean before a coordinated release" >&2
  exit 1
}

ROLLBACK_RELEASE_METADATA=1
rollback_release_metadata() {
  if [[ "$ROLLBACK_RELEASE_METADATA" == 1 ]]; then
    git restore -- "${METADATA_FILES[@]}"
  fi
}
trap rollback_release_metadata ERR

echo "==> 1/6 version bumps (children: ${SLUGS[*]}, root: $ROOT_LEVEL)"
CHILD_VERSIONS=()
CHILD_TAGS=()
SUMMARY_PARTS=()
for i in "${!SLUGS[@]}"; do
  slug="${SLUGS[$i]}"
  level="${CHILD_LEVELS[$i]}"
  if [[ "$level" != initial ]]; then
    npm version "$level" --workspace "packages/$slug" --no-git-tag-version --ignore-scripts --legacy-peer-deps
  fi
  ver=$(node -p "require('./packages/$slug/package.json').version")
  tag="$slug-v$ver"
  git rev-parse --verify --quiet "refs/tags/$tag" >/dev/null && {
    echo "tag already exists: $tag" >&2
    exit 1
  }
  CHILD_VERSIONS+=("$ver")
  CHILD_TAGS+=("$tag")
  SUMMARY_PARTS+=("$slug v$ver")
done

npm version "$ROOT_LEVEL" --no-git-tag-version --ignore-scripts --legacy-peer-deps
ROOT_VERSION=$(node -p "require('./package.json').version")
ROOT_TAG="v$ROOT_VERSION"
git rev-parse --verify --quiet "refs/tags/$ROOT_TAG" >/dev/null && {
  echo "tag already exists: $ROOT_TAG" >&2
  exit 1
}

CHILD_SUMMARY="${SUMMARY_PARTS[0]}"
for ((i = 1; i < ${#SUMMARY_PARTS[@]}; i++)); do
  CHILD_SUMMARY+=", ${SUMMARY_PARTS[$i]}"
done

echo "==> 2/6 child changelogs"
for i in "${!SLUGS[@]}"; do
  slug="${SLUGS[$i]}"
  ver="${CHILD_VERSIONS[$i]}"
  node scripts/update-release-changelog.mjs "$ROOT_DIR/packages/$slug/CHANGELOG.md" "$ver" "$NOTE"
done

echo "==> 3/6 root changelog"
node scripts/update-release-changelog.mjs CHANGELOG.md "$ROOT_VERSION" "$CHILD_SUMMARY: $NOTE"

echo "==> 4/6 release checks against final package versions"
./scripts/release-check.sh "${SLUGS[@]}"
declare -A ALLOWED_METADATA=()
for file in "${METADATA_FILES[@]}"; do
  ALLOWED_METADATA[$file]=1
done
while IFS= read -r line; do
  path=${line:3}
  if [[ -z "${ALLOWED_METADATA[$path]:-}" ]]; then
    echo "release checks changed unexpected file: $path" >&2
    false
  fi
done < <(git status --porcelain)
ROLLBACK_RELEASE_METADATA=0

echo "==> 5/6 one commit, $(( ${#CHILD_TAGS[@]} + 1 )) tags"
git add "${METADATA_FILES[@]}"
git commit -m "release ${CHILD_SUMMARY} and toolkit v${ROOT_VERSION}"
for tag in "${CHILD_TAGS[@]}"; do
  git tag "$tag"
done
git tag "$ROOT_TAG"

echo "==> 6/6 push commit and tags"
# GitHub skips push workflows when a single push creates more than 3 tags.
# Push main and child metadata tags atomically first, then push the triggering root tag alone.
git push --atomic origin main "${CHILD_TAGS[@]}"
trap - ERR
git push origin "$ROOT_TAG" || {
  echo "main and child tags are pushed, but $ROOT_TAG push failed. Retry: git push origin $ROOT_TAG && npm run release:check -- $ROOT_TAG" >&2
  exit 1
}
echo "${CHILD_TAGS[*]} and $ROOT_TAG point to the same commit"
echo "publish.yml will verify once and publish all npm packages idempotently"
echo "If verification fails, do not release again. Retry only: npm run release:check -- $ROOT_TAG"
npm run release:check -- "$ROOT_TAG"
