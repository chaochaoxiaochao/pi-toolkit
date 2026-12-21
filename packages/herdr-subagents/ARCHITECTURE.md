# Herdr Subagents architecture

## Goal

Herdr owns terminal presentation and pane operations. The package owns scheduling and durable state. Pi children own only their attempt result.

The implementation deliberately stays small: one task state machine, one run aggregation rule, and one bounded worker pool. Serial and read-only parallel dispatch share the same path. A shared Session Job Runtime owns parent attachment, cancellation and completion delivery for both foreground and background calls; it does not add a second Herdr scheduler or business state machine.

## State machines

Task:

```mermaid
stateDiagram-v2
    [*] --> queued
    queued --> running: worker slot available
    queued --> cancelled: parent cancellation
    queued --> cancelled: earlier task hard-failed
    running --> completed: valid completed report
    running --> failed: valid failed report or process exits without report
    running --> cancelled: parent cancellation
    completed --> [*]
    failed --> [*]
    cancelled --> [*]
```

The three terminal states are immutable. Follow-up work creates a new task or run.

Run:

```mermaid
stateDiagram-v2
    [*] --> running
    running --> completed: every task completed
    running --> failed: at least one failed and none completed
    running --> cancelled: every task cancelled
    running --> partial: completed plus failed or cancelled
    completed --> [*]
    failed --> [*]
    cancelled --> [*]
    partial --> [*]
```

Run state is derived from task state. `partial` means at least one task completed while another failed or was cancelled.

Scheduler and arbitration:

```mermaid
flowchart TD
    Q[Queued tasks] -->|FIFO, free worker slot| S[Start Pi in Herdr pane]
    S --> P[Deliver prompt exactly once]
    P --> R{Attempt report exists?}
    R -->|yes| V[Validate attempt and report]
    V --> O{Report status}
    O -->|completed| T[Commit completed task]
    O -->|failed| F[Commit failed task]
    R -->|no| L{Child Pi process alive?}
    L -->|yes| W[Herdr wait wake-up]
    W --> R
    L -->|no| C{Final disk reconciliation}
    C -->|report found| V
    C -->|no report| F
    T --> Q
    F --> X[Cancel unclaimed queued tasks]
    X --> A[Wait for already-running siblings]
```

Herdr `idle`, `blocked`, and `done` never transition a business task; they only wake the reconciliation loop.

`waiting_interaction` is runtime state on a still-`running` task. A final Provider error writes that runtime state and its diagnostic, but no terminal report. A new child prompt returns the runtime state to `working`.

Legacy readers still accept old `starting` and `blocked` values so existing archives can be inspected and cleaned up. New execution does not produce them.

## Scheduling

A run uses a bounded worker pool:

1. Tasks begin FIFO.
2. With concurrency one, the next task cannot start until the previous task is terminal.
3. With concurrency N, at most N tasks own live child processes.
4. A hard failure stops new tasks from starting and cancels unclaimed queued tasks.
5. Tasks already claimed by another worker continue to a terminal result.
6. Parallel execution is rejected if any task is write-capable.
7. A foreground caller remains attached until all tasks are terminal or the caller cancels.
8. A background caller detaches only after the run and task records are durable. Background mode is read-only and one parent session owns at most one active Herdr batch.

There is no global dispatcher, persisted background queue, blocked response lane, historical resume, or failure-triggered early detach.

## Parent attachment and Job Runtime

One Herdr batch is one finite Session Job. The Job has the shared status `running`, `completed`, `failed`, or `cancelled`; Herdr keeps its richer run aggregate, task states and runtime telemetry in Job details.

- Foreground mode waits for the Job, binds Esc to cancellation, consumes the result and suppresses automatic completion delivery.
- Background mode waits only for the first durable `starting` update, removes the initiating tool signal, and returns the stable `runId`.
- A terminal background result is delivered exactly once through the shared completion inbox.
- `waiting_interaction` remains nonterminal. Background mode sends one notice per task attempt and suppresses an unread notice if the run recovers and settles first.
- Explicit control cancellation consumes the pending automatic completion. A valid atomic child report remains authoritative when it races cancellation.

## Child boundary

`@maxiaochao/pi-toolkit-core/agent-report` handles publication, attempt checks and the single durable reminder for both Herdr and Goal. Herdr owns the report schema, MCP bridge, pane state, provider recovery and cancellation grace.

Each task owns one Herdr pane and one single-task Pi process. Herdr first starts and detects the interactive Pi, then submits the prompt exactly once. At Pi’s final `agent_settled` boundary, the child extension records settled state but leaves the interactive process alive. The atomic report remains the authoritative task result. Early-finishing children remain visible while sibling tasks continue. Once the whole run settles, the orchestrator closes an unfocused owned tab immediately and defers a focused tab until the user leaves it, so Pi can restore the terminal normally.

Before creating records or panes, the parent resolves the selected Persona against its own enabled resource catalog. It never installs or resolves a source for the child. Selected packages expand into their enabled Extensions, Skills, prompt templates, and themes. Individual Extensions and effective Skills resolve to absolute local paths. The child disables automatic resources, built-in tools, and MCP, then receives only those paths, any parent default extension that answers `provider-instructions:extension-request` on `pi.events`, and the selected built-in tools. `task.json` preserves the Persona selectors, package identities and versions, resolved loadout paths, and project-trust decision for continuation and diagnosis.

A completed round without a terminal report gets one child-side reminder at `agent_before_settle`. The marker is written before continuation. Another omission publishes an unconfirmed `missing_report` diagnostic. A final Provider error writes `waiting_interaction` and keeps the attempt alive; a new round returns it to `working`. A user abort (Esc) skips that boundary. `agent_settled(aborted)` starts a grace timer (`abortGraceSeconds`, default 30); a new round (`before_agent_start`) or session shutdown clears it, otherwise it publishes `child_aborted`. Existing terminal reports are not replaced. None of this adds a parent monitoring loop.

The child writes:

- `attempt-results/<attempt-id>.md`
- `attempts/<attempt-id>.json` (`working`, `waiting_interaction`, or `settled`)
- `attempts/<attempt-id>.reminded` (one durable reminder budget)
- `reports/<attempt-id>.json`

These files are attempt-scoped. The report is published with atomic rename. The orchestrator validates it, verifies the attempt identity, and promotes it to `report.json`.

The orchestrator writes:

- `task.json`
- `run.json`
- promoted `report.json`

## Completion arbitration

1. Check for a valid attempt report.
2. If present, the report wins, including against a concurrent cancellation observation.
3. Otherwise inspect child process liveness.
4. While the process is alive, keep waiting. Herdr agent states only wake reconciliation.
5. If the process has exited, check disk once more and fail only when no report exists.

There is no fixed drain delay and no transcript parsing. Pi retries are internal to the same one-shot process, so transient provider or transport errors cannot create a premature terminal task.

Writing the same report again is idempotent. A conflicting replacement is rejected.

## Cancellation and shutdown

Foreground caller cancellation aborts its Job. An accepted background run is detached from that tool signal and is cancelled only through control or parent-session shutdown. Cancellation marks nonterminal tasks cancelled and closes the Herdr tab owned by that session. A new Pi session never scans, mutates, resumes, or closes historical runs during startup. If Pi is terminated before shutdown handlers run, surviving Subagent tabs remain for explicit inspection or cleanup.

## Tool exposure

The extension reads optional `exposure` once before registering its two tools. When omitted, the extension also omits the registration field and delegates to Pi's default. Global or project configuration can select Pi's `model-only` or `direct` exposure explicitly. Changing this registration-time setting requires `/reload` or a Pi restart; the extension does not re-register tools during a session.
