# Pi Background Tasks

Run shell commands in the background, then notify the main agent of completion and the captured log location. These are local processes, not subagents.

![Real Pi shell details with aligned Status, Runtime and Command](docs/screenshot.png)

![Real Pi list of background shells](docs/shell-list.png)

![Real Pi shell counter, list, live details, cancellation and history](docs/demo.gif)

The frames come from the production extension in a real Pi PTY, displayed in Chrome with xterm.js. An offline fixture starts two actual local jobs; real browser clicks and keyboard events exercise the UI. No paid model or user credentials are used.

## Why

A command such as `sleep 60; python3 ...` can spend most of its time waiting to check a build log. A normal Bash call keeps waiting for that command. This package returns a task ID immediately so the main agent can do other work.

It uses Pi's public `createLocalBashOperations()` backend for shell execution and process-group cancellation. It adds session ownership, bounded logs, status, and completion messages. It neither replaces Bash nor starts another model. The shell counter and local details panel follow the compact interaction shown in the supplied reference screenshots. No terminal multiplexer is required.

Session ownership, cancellation, completion consumption and safe-boundary delivery come from the toolkit's private Session Job Runtime. Background Tasks remains the Shell Adapter: command validation, process execution, logs, timeouts, output limits and UI stay package-local. The private runtime is bundled into this standalone tarball and is not installed as a separate Pi package.

Completion delivery follows [oh-my-pi's yield-queue approach](https://github.com/can1357/oh-my-pi/blob/3a2758b68f7c8e6bdf22c3a76b86c8675e5e0c9e/packages/coding-agent/src/session/yield-queue.ts): retain results, combine them at a safe boundary, and filter consumed results before delivery. This package uses Pi's public extension API, not patched host code; a local idle retry covers busy operations that expose no final agent boundary. Prompt timing is informed by [OMP’s background-start notice](https://github.com/can1357/oh-my-pi/blob/256b3211bca7458391866a8bcc9369902664be55/packages/tui/src/tools/bash.ts#L36-L48), but delivery is deliberately different: this package sends status and log paths only, not OMP-style automatic command-output injection. Agents inspect captured logs progressively when needed.

## Install and update

Requires Pi **1.3.0 or later**.

```bash
pi install npm:@maxiaochao/pi-background-tasks
pi update npm:@maxiaochao/pi-background-tasks
```

The complete `@maxiaochao/pi-toolkit` package **bundles and enables Background Tasks by default**. Choose either the toolkit or this standalone package; do not install both, because the tool and shortcut would be registered twice.

## Agent tool

```text
background_task({ action: "start", command: "sleep 60; printf 'checks complete\\n'", description: "Delayed check", timeout: 120 })
```

The tool is fixed to `exposure: "model-only"`: the model calls it directly; Codemode and other tools cannot call it. There is no exposure setting.

The default system prompt lists the tool as:

> Run long-running shell commands or one-shot waits without blocking

The model-visible tool description is:

> Use for finite commands expected to exceed 30 seconds (for example, full builds or test suites) or long one-shot waits; use bash for quick commands. Runs up to two concurrent tasks with automatic completion notifications. Tasks and logs are session-scoped and do not survive reload or exit.

While the tool is active, its tool-scoped system rule is:

> After starting background_task, continue only work independent of its result. If none remains, end the turn; completion resumes the agent automatically. Use background_task list or output only when needed for a current decision, never to poll for completion. Do not use Bash sleep or log-tail commands as a substitute.

Each accepted start returns only its task data and this short, task-specific reminder:

> Completion will resume you automatically. Continue independent work if any remains; otherwise end the turn now.

The waiting policy stays in `promptGuidelines`; the start result only gives the immediate next step. Neither is duplicated in a `structuredContent.guidance` field. Start text does not advertise a full-log path; structured task metadata still retains `log_path`.

Inspect a running or finished task whenever its output is needed; no completion or timeout notification is required:

```text
background_task({ action: "output", id: "<returned-task-id>" })
```

Use `list` only when the current task status is needed for a decision. These actions are agent-callable. After completion, use the reported log path to search relevant terms or read selected ranges; avoid loading the entire log by default. The tool also supports cancellation:

```text
background_task({ action: "list" })
background_task({ action: "cancel", id: "<returned-task-id>" })
```

Start returns a running task's ID and runtime limit, not the command's final output. An invalid start is rejected before execution. A later execution error becomes a failed task.

- `command`: unchanged multi-line shell script; only for start. Stdout/stderr are saved to a unique per-task log; its path is reported on completion.
- `description`: optional display label, shortened to 200 characters.
- `cwd`: optional directory, resolved relative to the current session directory.
- `timeout`: integer seconds, **1800 by default**, from 1 through 7200. Zero and unlimited mode are rejected.
- `id`: required for output and cancel. IDs belong only to their originating session.

At most **two** tasks run at once. A third request fails immediately; it is not queued. Cancelling waits for process cleanup. Cancelling an already-ended task returns its status without another completion notification.

List shows running tasks and the latest 20 finished tasks, with total and omitted counts. Older logs remain queryable by their IDs until the session closes.

## User controls and status

A compact **`1 shell` / `N shells`** counter sits on the **bottom footer status row**, beside `editor: apply_patch` or any other extension statuses. The counter is always published through Pi's keyed status interface. A best-effort footer decorator keeps peer statuses in stable key order, pins the shell count after them, and adds click handling without naming specific extensions. Without another status, the count occupies that row alone. The existing native path, usage and model rows stay unchanged. Click the count in fullscreen mode, or press **Alt+J** in either terminal mode. One active task opens **Shell details** directly; multiple tasks open **Background**. With no active tasks, Alt+J still opens retained history.

- **List:** ↑/↓ selects a shell, Enter opens its details, and clicking a task row opens that task. Running tasks appear first, followed by **Earlier in this session**. At most eight task rows are visible; selection scrolls the retained history (latest 20 finished tasks).
- **Details:** `Status:`, `Runtime:` and `Command:` share a fixed value column. The command preview folds script line breaks and indentation into spaces, then wraps continuously to the panel width, up to three visual lines with an ellipsis. This is a display-only summary; the executed script is unchanged. **Output:** shows the last ten captured lines, clipped to the current width, refreshed every second. Empty output says `No output available`; truncated tails show the log path for further inspection. Finished tasks also show their exit code, reason and incomplete-capture warning when applicable.
- **Controls:** ← returns to the list. Esc closes either view; Enter or Space also closes details. `x` stops only the selected running shell. While either panel is open, the entire footer is hidden: path, usage, model, extension statuses and shell count. Closing restores the current footer and leaves the task running. Inspecting output in the panel does not add model messages or consume a pending completion reminder.
- **Counter:** recently finished tasks add `N done` for five seconds. Hiding the counter does not delete history. RPC receives an active count; print/JSON mode has no UI timer.
- **No `/bg` commands or Herdr integration:** the extension creates no tabs, panes or log-following processes, including when Pi itself runs inside Herdr. Task execution always uses the same local backend.

The preview is intentionally bounded, not a full log viewer. Use the retained log path for earlier output or long lines. Commands have no TTY, so TTY-only colour and progress rendering may be absent. Other extensions' widgets remain intact.

The extension wraps Pi's exported native `FooterComponent`, found through the public TUI container tree; it does not copy usage accounting or patch host methods. A temporary zero-line widget captures that component before `setFooter()` clears its container, then is removed. Pi has no public footer-composition getter, so the decorator is optional rather than authoritative. If another extension already owns the footer, Background Tasks keeps publishing its keyed status and leaves that footer untouched. If another extension replaces the decorator later, disposal releases ownership so reload or shutdown cannot clobber the new footer. `Alt+J` remains available in both cases. Click handling and hiding the whole footer while the panel is open require the decorator; a foreign footer that ignores Pi extension statuses may also omit the counter. A host-provided OMP-style keyed status-item interface with priority and click actions would remove this remaining constraint.

## Idle waits

Running tasks never wake the parent model. Only completion does, as described below. While the parent is idle and a task is still running, Toolkit Core keeps the parent's prompt cache warm with a hidden refresh: it resends the parent's last request with the smallest output cap the provider accepts, at 90% of the model's declared cache lifetime. It records the usage as a `toolkit-cache-refresh` session entry and adds nothing to the conversation. If Pi's own idle warming still covers a refresh, Pi goes first.

Refreshing applies only to models that declare a cache lifetime and whose last request Pi can replay safely; Claude Cage's adaptive-thinking models qualify. It stops when a refresh misses the cache, when the refreshes have cost as much as one cache miss, when a refresh is due after the cache has likely expired, or when the parent starts a new run. The next real request starts it again. See [prompt cache renewal](../../docs/cache-renewal.md).

## Completion delivery

Completion, failure, cancellation, timeout and output-limit termination update the widget immediately. The extension holds pending completion metadata until it can deliver it safely:

- While the main agent is busy, completions are combined into a bounded message after the current tool batch returns, before the next model request. This includes waiting for a synchronous Herdr subagent; it does not cancel or interrupt that subagent.
- While idle, pending completions are combined on the next event-loop tick and wake the main agent once. Oversized metadata batches remain pending for later safe boundaries rather than being dropped. Jobs that finish after that batch can produce another notification. Pi's global steering/follow-up queue settings are unchanged.
- If another operation such as manual compaction keeps the session busy without an agent boundary, one local timer retries after 1, 2, 4, 8, 16, then 30 seconds, staying at 30 seconds thereafter. There is no retry-count limit or expiry that discards unread results. This does not call a model or poll shell output.
- Normal tool/settlement boundaries still deliver immediately, without waiting for the retry timer. Without a boundary, an idle session can wait up to the current retry interval (at most 30 seconds, subject to native timer delays). Once a batch is delivered or fully consumed, the next batch starts with an immediate check and fresh backoff.
- A successful tool `output` read of a finished task consumes its pending reminder, including failed tasks. A running snapshot, `list`, a failed log read, or a user panel inspection does not consume the main agent's reminder. Consumption does not mean the task passed validation.
- Aborted/error boundaries do not request continuation or replay a previously scheduled wake. An error does not suppress later completions.
- A user interrupt keeps the agent stopped: accepted jobs still run, but even later completions cannot restart it. Unread results remain queryable and are handed to the next user-message run before its first model request. Another extension's custom wake does not release this interrupt state; a new user-message run or session replacement does. This adds no notification pause switch.
- Cancelling manual compaction is separate from interrupting the agent. Pending completions still wake an otherwise-idle session after compaction succeeds, fails or is cancelled.

Pi's public interrupted-run event does not include the abort reason. In particular, starting `/compact` during an active run first interrupts that run. This package preserves that interruption until the next user-message run; it does not infer that compaction grants permission to restart the agent. Compaction started while already idle does not create this interrupted-run state.

Each completion message includes task status, exit code when available, actual end time, reason when applicable and **the captured log path**, followed by:

> Inspect logs progressively as needed: search for relevant terms or read bounded ranges; avoid loading the whole log by default.

No stdout/stderr body, automatic preview or generated log summary is included. Building a notification does not open the log file. Agents may filter the reported file directly or call `output` for a bounded snapshot; no notification is required for running-task inspection either. Missing log files are reported only when an inspection is requested, not by silently changing task status during notification.

Status/path batches have a defensive **16-KiB model-visible text cap**. Tasks that cannot fit remain pending for the next safe boundary; this is a metadata backlog guard, not a log-preview allowance. There is no automatic log-output budget because no log bodies are attached. Captured files remain until session cleanup.

Completions that arrive near final settlement are checked again before the run settles. No per-task `followUp` messages are left behind the main agent’s final report.

Pi reports asynchronous message/run-start failures through its extension error channel. This extension does not automatically replay a message after such a failure; task metadata and captured logs remain queryable for the lifetime of the session.

## Output and safety limits

| View | Limit |
| --- | --- |
| Model-visible output body | Last 100 lines or 8 KiB, whichever is reached first |
| `structuredContent.output` | The same bounded tail; no separate 1 MiB program view |
| Automatic completion log bodies | None; only status, log paths and progressive-inspection guidance |
| Completion status/path text | 16 KiB defensive batch cap; remaining tasks stay pending |
| Disk capture | 32 MiB per task, 256 MiB total per session |

Preview truncation does **not** stop the command. Disk limits **do** stop the overflowing task with `output_limit`; a full session budget rejects new starts. Nothing silently evicts old logs.

Output includes a log path for further reads. `truncated` describes the shared preview, not disk capture. The preview includes omission information and total lines/bytes; the task includes captured byte count and a full-log path for targeted follow-up reads. A smaller preview can miss an earlier root cause; use a focused search when it does. `task.capture_complete` is false while running or when log data was lost. The states are `running`, `succeeded`, `failed`, `cancelled`, `timed_out` and `output_limit`.

Output streams to private temporary logs (directory 0700, files 0600 on Unix), with bounded memory and range-limited reads. Log errors stop the task and are reported. Stdout and stderr are merged; strict ordering across the two streams is not promised. Logs and command arguments can contain secrets: avoid commands that print credentials or other sensitive data, and inspect captured content only when needed.

## Bash and background execution

Use Bash for quick commands. Use `background_task` for finite commands expected to exceed 30 seconds or long one-shot waits. Continue only work that is independent of a running task; otherwise end the turn until completion notifies the model automatically. Inspect status with `list` or logs with `output` on demand, including while running and before any notification; do not add sleep or repeated polling to wait for completion.

Codemode cannot call this model-only tool. Starting an unawaited Bash call in Codemode is not a substitute: Codemode cancels unfinished nested calls when its script ends.

The one-line tool-list entry and tool description are static. One tool-scoped `promptGuidelines` rule supplies the waiting policy only while `background_task` is active; the package adds no rule to `global/AGENTS.md`.

## Lifetime and scope

- Exit, new/resumed/forked sessions and reload terminate active tasks, remove the widget and timers, and delete this package's captured logs. Commands' own files are left alone. History is not restored.
- Aborting the main agent's current turn does not cancel an accepted job, but its completion cannot automatically restart the interrupted agent. Use the tool’s cancel action or `x` in the panel to stop the job itself.
- Cancellation and runtime limits stop the native shell process group. Scripts must wait for their own work. Daemonized/detached commands (`nohup`, `setsid`, self-backgrounding processes), existing PID adoption, PTYs and interactive stdin are not supported.
- This is a distinct **local execution** tool. A third-party sandbox or remote backend installed only for Bash does not automatically cover it. Enable it only where direct local shell execution is permitted.
- It is not an OS sandbox: CPU/memory quotas, cleanup after SIGKILL/power loss, automatic retries, deadline renewal and persistence are out of scope. Native signal delivery and timers are best-effort.
- Pending reminders, cache refresh timers and notification timers are cleared on session shutdown. Once a completion is delivered into conversation history, reading output does not erase that history. Messages queued by an older installed version cannot be selectively withdrawn by this version.

## Remove

For a standalone installation:

```bash
pi remove npm:@maxiaochao/pi-background-tasks
```

With the toolkit, disable its Background Tasks extension through `pi config` instead of removing a separate package.

For deterministic, real-process, real-TUI and media checks, see [TESTING.md](TESTING.md).
