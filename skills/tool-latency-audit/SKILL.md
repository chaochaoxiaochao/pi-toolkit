---
name: tool-latency-audit
description: Audit Pi session history to measure time spent waiting on slow tool calls, identify 10x speedups, and rank improvements by impact and risk.
argument-hint: "[--days 30 | --all | pr]"
disable-model-invocation: true
---

# tool-latency-audit

Find where coding agents lose time waiting on tools, builds, tests, and scripts in this repository, then turn the biggest verified bottlenecks into ranked engineering wins.

## 1. Measure from session history

Run the deterministic analyzer against local Pi sessions instead of reading raw JSONL logs:

```bash
node <this skill's directory>/scripts/tool-latency.mjs --cwd "$PWD" --days 30
```

- Pass `--all` when the user asks to audit across all repositories.
- Adjust `--days <N>` or `--top <N>` if the user specifies a window or wants a deeper tail.
- Pass `--json` if you need structured numbers for further filtering.

The script reports: total tool-wait time vs. active session time, time lost to failing tool calls, per-tool totals (count, total wait, P50, P95, max), normalized `bash` command groups, and the slowest individual calls.

## 2. Diagnose root causes in the codebase

For the top bottlenecks (focusing on groups that dominate total wait time, not one-off anomalies):

1. Inspect the exact scripts, build configs, test runners, or extension tools each slow command invokes.
2. Separate **agent-behavior waste** (running a full suite when a targeted check exists, repeated cold installs, polling/sleeps) from **repository tooling bottlenecks** (missing build/test caches, serial execution that can parallelize, slow startup/import graphs, redundant file copies or fixture setup).
3. Verify each suspected bottleneck with a real timed run when safe and local (no deploy, publish, or destructive writes).

Look specifically for **10x opportunities**: incremental or cached checks, parallel test/build execution, shared test fixtures, faster targeted commands advertised in `AGENTS.md`, or eliminating unnecessary setup work.

## 3. Rank wins by impact and risk

Present a concise report first:

1. **Wait-time summary**: sessions scanned, total tool-wait time, share of active session time, and time spent in failing calls.
2. **Top bottlenecks**: the slowest tool and `bash` command groups with counts, total time, and P95.
3. **Ranked wins** (ordered by expected time saved, highest first):

| Win | Estimated speedup / time saved | Risk | Root cause & proposed change | Target files |
|---|---|---|---|---|
| short title | e.g. `10x (~18m / 30d)` | `low` / `medium` / `high` | concrete diagnosis and fix | `path` |

- **Low risk**: caching, parallelizing independent read-only checks, targeted test scripts, avoiding redundant installs.
- **Medium risk**: refactoring test fixtures, changing build/test runner flags, modifying shared scripts.
- **High risk**: altering CI/release gates, changing public CLI/tool semantics, or weakening test isolation.

## 4. Implement or open PRs (only when requested)

Stop after the ranked report unless the user asked to implement fixes or open PRs. When implementing:

- Tackle one cohesive win per branch/PR so low-risk wins land without waiting on high-risk ones.
- Record **before and after** wall-clock timings on the exact command to prove the win.
- Run the repository's full verification command before proposing or opening each PR.
- When opening PRs, place `TOOL CALL WINS` at the top of every PR description along with the measured before/after timing, win rank, and risk level (`low`, `medium`, or `high`).
