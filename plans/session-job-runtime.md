# Session Job Runtime and Asynchronous Herdr Runs

## Context

`background_task` already owns session-scoped detached work for shell commands, including independent cancellation, completion delivery, result consumption, progress notices, and shutdown. Herdr Subagents owns a separate foreground-only lifecycle around `runHerdrSubagentsBatch()`. Older Herdr releases implemented background queues, detach, blocked responses, and resume, but that design coupled async execution to a second scheduler and recovery system and was removed in v0.5.0.

The intended outcome is a shared finite-job lifecycle without restoring the retired Herdr queue/respond/resume model:

- Shell commands and Herdr batches use one Job Runtime contract.
- Foreground and background Herdr runs use the same execution path; only caller attachment differs.
- The complete toolkit contains one runtime copy and one runtime instance.
- Standalone public packages remain self-contained.
- Pi core is not modified.

## Approach

### Private source Core

Add a private, source-only package at `common/toolkit-core/` named `@maxiaochao/pi-toolkit-core`. It is not a Pi package, registers no extension or tool, and is not published independently. Its first deep Module is `session-jobs`.

Add `common/*` to the root workspaces and update the exact workspace assertion in `tests/package-layout.mjs`. Use one exact private Core version in the root and dependent child manifests; do not publish `workspace:` or `file:` dependency specifications.

Public package source imports it by package name:

```ts
import { getSessionJobRuntime } from "@maxiaochao/pi-toolkit-core/session-jobs";
```

The root toolkit, Background Tasks, and Herdr Subagents declare the same private dependency and list it in `bundledDependencies`. A deterministic pack helper materializes the Core package under the target tarball's `node_modules/@maxiaochao/pi-toolkit-core/` before `npm pack` or `npm publish`:

- the full toolkit tarball contains one Core copy;
- each standalone child tarball contains one Core copy;
- Core is never published separately;
- embedded child `package.json` files in the root tarball are inert, so they do not add nested copies.

Do not depend on `prepack`: the existing standalone and post-release verification intentionally use `npm pack --ignore-scripts`. Update those paths to call the deterministic pack helper explicitly. `publish-if-needed.sh` must publish the staged tarball rather than publishing directly from the package directory. The staged root tarball must exclude every `packages/*/node_modules` path so it contains only the root-bundled Core copy.

Core is bundled, not separately released. A Core change therefore requires all affected consumer tests, but the existing one-child release rule remains: standalone Background Tasks and Herdr updates are released sequentially, each with its own root release.

### Session Job Runtime

Use one public Job status model, following OMP:

```ts
type JobStatus = "running" | "completed" | "failed" | "cancelled";
```

Pi loads every extension through a fresh jiti loader with `moduleCache: false`, so shared module identity cannot provide the singleton. Store a protocol-versioned broker on:

```ts
globalThis[Symbol.for("pi-toolkit-core/session-jobs/v1")]
```

The broker owns session-keyed runtime instances. Both separately loaded Adapters attach to the same active session runtime. A mismatched bundled Core protocol version fails visibly instead of silently creating another runtime. `session_shutdown` disposes the active runtime and invalidates stale Adapter bindings; `/reload` creates fresh bindings without retaining an old ExtensionAPI handle. Root tests verify shared behavior, not JavaScript module identity.

The runtime owns:

- session/owner identity;
- job IDs and kind;
- job-owned `AbortController` and Promise;
- start/get/list/cancel/wait/consume/shutdown;
- progress snapshots;
- foreground completion suppression;
- pending/delivered/consumed completion state;
- safe Pi boundary delivery and idle wake-up;
- session-generation fencing and shutdown.

The runtime does not own Shell logs, Herdr records, panes, Personas, worker scheduling, or Fleet UI. Those remain Adapter details.

A job is always finite. Foreground versus background is an attachment policy:

- foreground: wait for the Job, bind the tool signal according to the current contract, consume the result, and suppress automatic delivery;
- background: return after durable acceptance, detach the tool signal, and auto-deliver the terminal result.

Long-lived Partner identity is out of scope. A future Agent Registry can own persistent sessions, while each turn remains a Job.

### Shell Adapter

Refactor Background Tasks onto the Job Runtime without changing its model-facing contract:

- preserve `background_task` actions and exposure;
- preserve the two-job cap, timeout range, log limits, output snapshots, footer, panel, and completion wording;
- keep `timeout`, `output_limit`, exit code, bytes, and capture state in Shell details;
- map normal completion/failure/cancellation onto the four Job statuses;
- consume a terminal result only after a successful model-facing `output` read;
- move the current completion inbox and Pi boundary delivery logic into Core.

### Herdr Adapter

Register every Herdr batch as one Job while retaining the existing batch implementation:

- keep `runHerdrSubagentsBatch()`, `promptLiveAgent()`, `subagent_report`, durable records, worker pool, fail-fast, cleanup, and Fleet behavior;
- route Job progress from existing batch updates;
- keep Herdr run outcome (`completed | partial | failed | cancelled`), task states, and runtime telemetry in Herdr details;
- preserve current foreground behavior first;
- then add `background?: boolean`, defaulting to `false`;
- allow background mode only for read-only Personas in the first release;
- allow at most one active Herdr batch per parent session because Fleet has a single active-batch model and there is no global Herdr queue;
- send one nonterminal notice when a background task first enters `waiting_interaction` for an attempt;
- reuse existing `status`, `focus`, and `cancel` controls.

Do not restore persisted submission queues, `respond`, historical resume, foreground failure handoff, startup adoption, or multiple active Herdr batches.

### State layering

Only Job status is shared. Domain state remains explicit:

- Shell detail: termination reason, timeout, output limit, exit code, log path, capture state.
- Herdr run detail: completed/partial/failed/cancelled aggregate and document paths.
- Herdr task detail: queued/running/completed/failed/cancelled for worker scheduling and Fleet rows.
- Herdr runtime detail: working/waiting_interaction/delivery_unknown for child liveness and recoverable Provider failures.
- Delivery state: pending/suppressed/consumed for exactly-once model delivery.

## Files to modify

### New private Core

- `common/toolkit-core/package.json`
- `common/toolkit-core/src/session-jobs/index.ts`
- `common/toolkit-core/src/session-jobs/runtime.ts`
- `common/toolkit-core/src/session-jobs/delivery.ts`
- `common/toolkit-core/tests/*.mjs`

### Packaging and release

- `package.json`
- `package-lock.json`
- `tests/package-layout.mjs`
- `scripts/pack-package.mjs` (new deterministic staging/materialization helper)
- `scripts/release-check.sh`
- `scripts/publish-if-needed.sh`
- `scripts/post-release-check.mjs`
- `.github/workflows/publish.yml` if its invocation or target verification must change after `publish-if-needed.sh` begins publishing staged tarballs
- package/release documentation that currently instructs direct `npm pack`

### Background Tasks Adapter

- `packages/background-tasks/package.json`
- `packages/background-tasks/extensions/background-tasks.ts`
- `packages/background-tasks/src/background-tasks.ts`
- related Background Tasks tests, README, TESTING, and CHANGELOG

### Herdr Adapter

- `packages/herdr-subagents/package.json`
- `packages/herdr-subagents/extensions/herdr-subagents.ts`
- `packages/herdr-subagents/src/parameters.ts`
- `packages/herdr-subagents/src/tool.ts`
- `packages/herdr-subagents/src/batch-runner.ts` only for an explicit durable-acceptance callback if existing updates cannot provide that boundary cleanly
- `packages/herdr-subagents/tests/extension-contract.ts`
- focused lifecycle/real-Herdr tests, README, ARCHITECTURE, TESTING, and CHANGELOG

### Root user-facing documentation

- `README.md`
- `CHANGELOG.md`
- `AGENTS.md` if the private Core and bundled-source packaging become repository rules
- `docs/verification.md`

## Reuse

- Shell execution, log capture, timeout, and limits: `packages/background-tasks/src/background-tasks.ts`, `packages/background-tasks/src/output.ts`.
- Safe completion batching, interruption gating, idle wake, and progress notices: `packages/background-tasks/extensions/background-tasks.ts`.
- Herdr batch execution and report arbitration: `packages/herdr-subagents/src/batch-runner.ts`, `packages/herdr-subagents/src/live-agent.ts`, `packages/herdr-subagents/extensions/subagent-report.ts`.
- Herdr cancellation and parent-session ownership: `packages/herdr-subagents/extensions/herdr-subagents.ts`, `packages/herdr-subagents/src/reconcile.ts`, `packages/herdr-subagents/src/ownership.ts`.
- Existing status/cancel/history controls and Fleet projection: `packages/herdr-subagents/src/tool.ts`, `packages/herdr-subagents/src/fleet-controller.ts`.
- Pi custom-message wake mechanism: `pi.sendMessage()` patterns in Background Tasks and Scheduler.
- Existing tarball integrity comparison: `scripts/post-release-check.mjs`.

## Steps

- [ ] Add the private `common/toolkit-core` source package, add `common/*` to workspaces, and add the deterministic package-staging helper. Prove that the root tarball contains one Core copy and each standalone child tarball is self-contained.
- [ ] Implement and deterministically test `SessionJobRuntime` and its completion-delivery Module with fake clocks and fake Pi boundaries.
- [ ] Add the protocol-versioned `globalThis` broker so separately loaded Extension modules share one session runtime despite Pi's disabled jiti module cache; cover reload disposal and version mismatch.
- [ ] Migrate Background Tasks to the Shell Adapter with no user-visible behavior change. Remove the lifecycle/delivery logic made redundant in the extension.
- [ ] Migrate foreground Herdr batches to the same Job Runtime while preserving tool results, Esc cancellation, shutdown cleanup, Fleet updates, and report-first arbitration.
- [ ] Add `background?: boolean` to Herdr Subagents. Return only after durable run acceptance, detach the initiating tool signal, and deliver the compact terminal result automatically.
- [ ] Enforce first-release background safety: read-only Personas and one active Herdr batch per parent session.
- [ ] Add one-time `waiting_interaction` notification and exactly-once terminal delivery/consumption behavior.
- [ ] Update control cancellation so explicit cancellation consumes/suppresses duplicate automatic delivery while preserving a concurrently published authoritative report.
- [ ] Update package manifests, pack/publish verification, standalone tests, documentation, and media where the visible Herdr flow changes. Make `publish-if-needed.sh` publish the staged tarball.
- [ ] Make Core changes trigger both consumer suites and the real-Herdr smoke in `release-check.sh`; retain sequential one-child releases for standalone package publication.
- [ ] Deliver the work in reviewable stages: Core/packing, Background Tasks migration, foreground Herdr migration, then asynchronous Herdr behavior.

## Verification

### Core and packaging

- Unit-test acceptance, foreground suppression, background delivery, progress, cancel, consume, owner isolation, delivery batching, interruption gating, generation changes, and idempotent shutdown.
- Pack root, Background Tasks, and Herdr Subagents through the new helper. Install each tarball into a clean temporary prefix with registry access disabled, then load its Extension from the installed path. This proves the never-published bundled Core dependency is actually installable, not merely present after unpacking.
- Assert that the root tarball contains one `node_modules/@maxiaochao/pi-toolkit-core` and no `packages/*/node_modules` copies.
- Keep byte-for-byte post-release tarball verification by using the same deterministic staging helper for expected source tarballs.

### Background Tasks

- Run `npm --prefix packages/background-tasks test`.
- Run its documented load test and standalone/root-toolkit load fixtures.
- Verify start still returns immediately, completion resumes once, output consumption suppresses duplicates, cancel/shutdown stop the process tree, and logs/limits are unchanged.
- Run its dry-run pack through the new helper.

### Herdr Subagents

- Run `npm --prefix packages/herdr-subagents test` and `npm --prefix packages/herdr-subagents run load-test`.
- Add deterministic tests for unchanged foreground behavior, including Esc cancellation with pane cleanup and no automatic completion delivery; background acceptance before completion; signal detachment after acceptance; read-only enforcement; active-run rejection; one-time waiting-interaction notice; completion/cancel races; and no cross-session delivery.
- Run `npm --prefix packages/herdr-subagents run test:real-herdr` and exercise a real flow where Main continues independent work while a read-only child batch runs and later resumes Main exactly once.
- Run standalone pack/lifecycle tests through the new helper.

### Root

- Run `npm test`, `npm run load-test`, and root dry-run packing through the new helper.
- Verify the complete toolkit registers each public tool once and both Adapters share the same session Job Runtime behaviorally, for example by observing both Adapter kinds through the common runtime registry. Do not assert JavaScript module identity.
- Regenerate/check package media if the visible async Herdr workflow is documented in the release media.
