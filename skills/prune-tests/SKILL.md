---
name: prune-tests
description: Audit and purge slow, flaky, or low-value unit tests with 10x flake baselines, 30-day failure evidence, parallel triage, and CI wall-time fixes.
argument-hint: "[audit | <scope>]"
disable-model-invocation: true
---

# prune-tests

Purge slow, flaky, and low-value unit tests while keeping every test that catches real regressions. Deliver one PR-ready branch with before/after timing, flake, and CI wall-time numbers. In `audit` mode, stop after Step 3 and report without editing files.

For a large repository, run this skill inside `/goal` so the 10x flake loops and CI fixes run unattended to a verified stop condition.

## 1. Measure the baseline

Measure before editing any test or workflow:

1. **Test inventory:** count test files and test cases in scope, and identify the slowest files/tests.
2. **10x flake run:** run the full test suite **10 times** sequentially (or with the repo's exact CI test command). Record pass/fail count, median and p95 wall time, and every test that fails intermittently.
3. **CI wall time and noise rate:** inspect the last 30 days of CI runs on the default branch and PRs (e.g. `gh run list --limit 100 --json databaseId,conclusion,workflowName,event,createdAt,updatedAt` or the repo's CI CLI). Record median/p95 CI wall time and how often CI failed for non-code reasons (flakes, timeouts, infra). If CI history is inaccessible, state why and use local measurements.

**Done when:** you have a written baseline table covering test counts, 10x pass/fail counts, flaky test names, local median/p95 duration, and CI wall time + spurious failure rate.

## 2. Hunt 30-day failures and pin _good tests_

Find tests that actually caught mistakes or prevented regressions in the last 30 days:

1. **CI PR failures:** inspect failed PR runs (e.g. `gh run list --status failure` and `gh run view <id> --log-failed`) where a test failed and a subsequent commit fixed production code to make it pass.
2. **Local agent history:** scan the last 30 days of local agent sessions for this repo — Pi (`~/.pi/agent/sessions/`), AGY logs, or local test logs — for tests that went _red_ and turned green after a production edit.
3. **Contract and acceptance suites:** identify acceptance, integration, security, and layout/guardrail suites (e.g. `tests/acceptance/`, layout checks).

Flag every test backed by 30-day real-failure evidence as a **_good test_**, and keep _good tests_ and contract/acceptance suites protected from deletion.

**Done when:** every _good test_ and protected suite is listed with its source (PR/run ID, session, or contract role).

## 3. Triage remaining tests in parallel

Partition remaining unit-test files into balanced batches and dispatch small, cheap, read-only reviewers in parallel:

- **AGY:** use `run_workflow` to fan out `flash_lite` / `flash` read-only agents across batches.
- **Pi:** use `herdr-subagents` with a fast, cheap model; if subagents are unavailable, batch through directories in the main session.

Reviewers inspect test files against the production code they target, edit nothing, and return one verdict per test (`file:line`, `keep` | `trim` | `delete`, category, evidence):

- **`delete`** (every deletion must fit one category with verified evidence):
  - **Cannot fail:** missing or vacuous assertions, tautologies, asserting on mock return values it just hardcoded, or swallowed errors.
  - **Type-proven:** only checks shapes, nullability, or enum variants that the compiler, strict typechecker, or runtime schema already guarantees.
  - **Tests the framework or mock:** asserts library internals, ORM/router plumbing, or mock call choreography instead of our behavior.
  - **Dead-feature tombstone:** checks that a removed feature stays gone or pins retired behavior no caller relies on.
  - **Exact duplicate:** tests the same behavior and failure mode as another stronger or faster test (name the covering test).
- **`trim`**: catches a real failure mode but drags down the suite with slow fixtures, arbitrary sleeps, redundant matrix permutations, or noisy assertions; narrow or speed it up without losing the failure mode.
- **`keep`**: exercises real production logic, boundary behavior, or a regression not covered elsewhere, or is a pinned _good test_.

The main session verifies every `delete` and `trim` verdict against production code and the _good test_ list, rejecting unproven claims or hidden coverage losses.

**Done when:** every test file in scope has a verified verdict and zero _good tests_ or contract suites are queued for deletion. In `audit` mode, output the report and stop here.

## 4. Prune, eliminate flakes, and fix CI bottlenecks

1. **Apply edits:** execute verified deletions and trims. Remove test helpers, fixtures, mocks, and `package.json` / runner entries made unused by the deletions.
2. **Fix flakes:** fix root causes of every flake caught in Step 1 (shared temp paths, wall-clock timers, port collisions, order dependence). Do not hide flakes with blind retries unless an external dependency genuinely requires it and the user agrees.
3. **10x verification run:** run the full test suite **10 times** again and record after-prune pass/fail counts and median/p95 wall time. Every run must pass (`10/10`).
4. **Cut CI wall time:** inspect CI workflow definitions and step timings (missing dependency/build caches, serial jobs that can run in parallel, duplicate installs, heavy setup per file, unsharded slow jobs). If CI wall time will not drop meaningfully from test pruning alone, fix the dominant CI bottleneck too and verify the workflow config.

**Done when:** the suite passes `10/10` locally, project check commands pass, and any non-test CI wall-time bottleneck is fixed (or explicitly documented if outside repo control).

## 5. Deliver one PR-ready summary

Keep all changes on a single dedicated branch. Follow repository approval rules before pushing or opening a PR (`gh pr create`). Present:

1. **Before / After metrics table:** test files & cases, local suite wall time (median/p95 over 10 runs), flake count (`X/10` → `0/10`), CI wall time, and CI spurious failure rate.
2. **Pinned _good tests_:** count and evidence sources (30-day CI PR failures and local agent sessions).
3. **Change breakdown:** deleted, trimmed, and kept counts by category, plus CI workflow optimizations.
4. **Verification:** exact commands run (including the 10x after-run) and their results.

## Related skills

- Prune dead production code and redundant runtime guards: use `prune-redundant-logic`.
- Set up fast `scripts/check.sh`, CI, and `/goal` stop conditions: use `setup-repo`.
