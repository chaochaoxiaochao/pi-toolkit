#!/usr/bin/env bash
set -euo pipefail

# Three similarly timed groups. Keep each group's diagnostics together and
# wait for all groups even when one fails, so no fixtures outlive npm test.
logs=$(mktemp -d)
trap 'rm -rf "$logs"' EXIT
(
  npm --prefix packages/goal test
  npm --prefix packages/acp test
  npm --prefix packages/claude-cage test
  npm --prefix packages/scheduler test
  npm --prefix packages/agy-account-pool test
) >"$logs/goal" 2>&1 &
goal=$!
(
  npm --prefix packages/herdr-subagents test
  npm --prefix packages/background-tasks test
  npm --prefix packages/worktree test
  npm --prefix packages/pi-bot test
) >"$logs/herdr" 2>&1 &
herdr=$!
(
  node tests/agy-rules.mjs
  npm run test:root
  # The root tarball check reads the reports that Codex Edit regenerates.
  npm --prefix packages/codex-edit test
  npm --prefix packages/openai-account-pool test
  npm --prefix packages/cache-export test
) &
root=$!

status=0
wait "$root" || status=$?
wait "$goal" || status=$?
cat "$logs/goal"
wait "$herdr" || status=$?
cat "$logs/herdr"
exit "$status"
