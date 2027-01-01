# Changelog

## 2027-01-01 - v0.9.1

- Release what changed since each package's last version; see the entries below
- Bundle the current shared session runtime, which can tell other extensions whether background jobs are still active.

## 2026-12-28 - v0.9.0

- Allow remapping or disabling shortcuts in background-tasks.json (#40)

## 2026-12-28 - v0.8.0

- Configure longer background runs without changing the 30-minute default timeout
- Allow users to raise the background timeout cap with `maxTimeout` in `background-tasks.json` (#38).

## 2026-12-24 - v0.7.1

- mark bash sequential to prevent write/edit + bash same-turn races

## 2026-12-24 - v0.7.0

- align bash with Claude Code background shell model, add lossless foreground promotion, remove start/wait, and raise concurrency to 4
- Align with Claude Code's shell/background model: wrap native `bash` with `run_in_background` and `description`, add lossless foreground-to-background promotion (120s auto-background, `Alt+G` shortcut, 5s `steer` promotion), remove `background_task` `start`/`wait`, raise concurrency limit from 2 to 4, and keep Codemode/print/read-only sessions strictly native and synchronous.

## 2026-12-23 - v0.6.3

- default wait/cancel to sole running task, return task list on unknown/ambiguous ID, and fix unhandled rejection on unknown wait ID

## 2026-12-23 - v0.6.2

- fix edge-case bugs and prune redundant logic

## 2026-12-22 - v0.6.1

- Tell the agent to reply to a user message in text before it waits again

## 2026-12-22 - v0.6.0

- Add wait to block until a task ends or the user steers, and return only new output on repeat reads
- Add a `wait` action that blocks until a task ends, the user sends a steering message, or 4 minutes pass, and returns the result directly. Models previously guessed this action, got a validation error and fell back to Bash `sleep`.
- Return only new output when the agent reads a running task again, or say that nothing is new and how long the task has been quiet.

## 2026-12-15 - v0.5.6

- polish pi.dev metadata, bilingual README, and HiDPI demo

## 2026-12-11 - v0.5.5

- Refresh the idle parent's prompt cache while tasks run; drop 30-minute progress turns
- Keep the idle parent's prompt cache warm with hidden refreshes while tasks run, and stop waking the parent every 30 minutes: running tasks now never wake the model, only completion does. The refresh resends the parent's last request with the smallest output cap, at 90% of the model's declared cache lifetime, and adds nothing to the conversation.

## 2026-12-10 - v0.5.4

- Keep the automatic-completion waiting policy in a tool-scoped prompt rule and prevent foreground polling after start
- Move the automatic-completion waiting policy into a persistent tool-scoped prompt rule, limit `list` and `output` guidance to current decisions, and keep the post-start result focused on the immediate next step.

## 2026-12-03 - v0.5.3

- Move shell jobs to the shared Session Job Runtime and bundle private Core
- Move session-owned job cancellation, completion consumption and safe-boundary delivery into the private toolkit Core while preserving the Shell tool, logs, UI, limits and notification contract.

## 2026-11-27 - v0.5.2

- Add concise pre-call guidance for long-running shell commands and waits
- Add a concise default tool-list entry and distinguish finite commands expected to exceed 30 seconds or long one-shot waits from quick Bash commands, without adding prompt guidelines or duplicating the post-start anti-polling reminder.

## 2026-11-26 - v0.5.1

- Compose footer statuses safely and prevent foreground waiting after background starts
- Restore an explicit post-start guard: automatic completion resumes the agent, while Bash sleeps, log tails, and `list`/`output` calls used only to wait are prohibited.
- Publish shell counts through Pi's keyed status interface and keep the clickable footer as a best-effort decorator.
- Compose arbitrary peer statuses without extension-specific rules, drop the shortcut hint before truncating peer state, and keep shell counts visible on narrow rows.
- Degrade safely when another extension owns or replaces the footer; preserve Alt+J access and never clear a later footer during reload or shutdown.
- Remove the unnecessary one-second TUI repaint timer while tasks are only running.

## 2026-11-25 - v0.5.0

- Add 30-minute aggregate progress turns and concise automatic-completion guidance
- Keep the start reminder action-oriented: continue independent work or end the turn while automatic completion delivery handles the wait. Remove the running-query prompt that encouraged status polling.
- Add one combined progress turn after every 30 idle minutes while background tasks remain active.
- Report task status, elapsed time, timeout, description, captured bytes and byte growth without injecting log contents.
- Reset progress timing around parent runs, preserve interrupt suppression and completion precedence, and keep `promptGuidelines` undefined.
- Put long-running-command selection guidance in the concise model-visible tool description.

## 2026-11-17 - v0.4.2

- Keep multiline shell previews compact without changing script execution
- Fold script line breaks and indentation into a compact, width-wrapped command preview, so setup lines do not hide the actual command. Keep the executed script unchanged.

## 2026-11-16 - v0.4.1

- Fix bottom-footer shell controls and hide the footer during task inspection
- Move the clickable shell count to the bottom footer status row, beside editor status when present; preserve Pi's native path, usage and model rendering.
- Hide the entire footer while the shell list or details panel is open, and restore it on close.
- Verify bottom-row placement and clean panels with real Chrome clicks, both with and without Codex Edit. Keep capture browsers isolated from existing browser sessions.

## 2026-11-13 - v0.4.0

- Replace Herdr task views and /bg commands with a local shell counter and details panel
- Show `1 shell` / `N shells` below the editor. Click or press Alt+J to open local shell details or a selectable list. Align Status, Runtime and Command; refresh a bounded Output tail every second.
- Support arrows, Enter, Escape, Space and `x` to inspect, return, dismiss and stop without a model call. Keep finished history accessible with Alt+J.
- Remove all `/bg` commands and Herdr tab/pane creation, log-following processes, focus and cleanup code. Task execution, timeouts, log budgets and completion delivery stay local and unchanged.
- Replace the retired Herdr suite/media flow with deterministic panel tests and real Pi PTY interaction in Chrome.

## 2026-11-05 - v0.3.1

- Use descriptive task views and clarify captured logs and automatic completion waiting
- Name Herdr tabs `BG · <task description>` and panes `<number> · <task description>`, following Herdr Subagents. Update the shared tab name on start/watch/completion, retain task numbers across pane reuse/reopening, and print the task name above the command so it is visible with one pane.
- Clarify in the command parameter that stdout/stderr are saved to a unique per-task log and the path is reported on completion.
- Tighten the start reminder: when nothing else remains, end the turn instead of sleeping, tailing logs or querying just to wait.

## 2026-11-03 - v0.3.0

- Report completion status and log paths for progressive inspection with bounded explicit output
- Send only terminal status, timestamps, reason and captured log paths on completion, with guidance to search relevant terms or read bounded ranges progressively as needed. Do not automatically read, summarize or inject stdout/stderr.
- Keep a defensive 16-KiB model-visible status/path batch cap and retain overflow tasks for later boundaries; remove the automatic log-preview pipeline and its separate output budget.
- Keep a short task-specific completion-notification reminder separate from the capability/lifecycle declaration. Preserve running-task list/output inspection; remove start-text log paths and the redundant structured guidance field.
- Preserve consumption filtering, interrupt/compaction behavior and synchronous send-failure retention. Verify that missing logs are not opened during notification and explicit inspections diagnose them independently.
- Use one 100-line/8-KiB tail for explicit model and structured output, with truncation metadata and targeted full-log access; retire the separate 1-MiB program view.

## 2026-10-29 - v0.2.0

- Add live read-only Herdr task views, exact widget navigation and real two-task terminal media
- Re-record the real Pi/Herdr walkthrough with two live jobs, widget-row clicks focusing each pane, command headers, streaming progress, terminal results and automatic tab cleanup. Publish parent/task-pane screenshots, an animated GIF and the full WebM; use isolated offline fixtures without credentials.
- Inside Herdr, show each background task in a read-only pane of one per-session **Background tasks** tab: command header, live log via `tail -f`, and a final result line. Execution, logs, limits and notifications are unchanged.
- Open the tab without focus on the first start, reuse finished panes, and close the tab when no task runs, waiting while the user looks at it. Close it immediately on session shutdown, reload and replacement.
- Add `/bg watch <id>`, and in fullscreen mode a click on a widget task row, to reopen a closed pane and focus that task's pane. Closing a pane never cancels its task. Herdr subagent children and non-Herdr sessions open no view; Herdr failures warn once and leave tasks running.

## 2026-10-26 - v0.1.2

- restrict background tasks to model-only and use concise automatic-notification guidance
- Fix `background_task` exposure to `model-only`; reject Codemode and other nested callers without adding a configuration file.
- Use concise English startup guidance emphasizing automatic notification without sleep or polling.

## 2026-10-22 - v0.1.1

- batch unread completions at tool boundaries, preserve interrupted runs, and provide non-polling startup guidance
- Include the approved non-polling startup guidance in the tool description, model-visible start result and Codemode's structured result. Keep ordinary output reads separate from waiting.
- Follow OMP's user-interrupt semantics: retain pending and later results without restarting the stopped agent, then hand unread results to the next user-message run. Do not confuse manual-compaction cancellation with an agent interrupt; add no switch or waiting tool.
- Cover direct native tool batches as well as Codemode, and real user interrupts before/after shell completion. Determine native compaction cancellation from lifecycle state instead of error wording.
- Deliver pending completions together after the current tool batch, before the next model request, instead of queuing one follow-up turn per task after the final report. Idle completions still wake the main agent automatically.
- Consume pending reminders when tool callers read terminal output, show actual completion times, and clear pending notification timers on session changes. Keep process/subagent execution and global queue settings unchanged; add no notification pause switch.
- Add a real-Pi four-completion queue regression with direct nested/Codemode reads, alongside deterministic busy/idle, consumption and abort/error checks.
- Back off busy-session notification checks through 1/2/4/8/16/30-second intervals, capped at 30 seconds without a retry limit or unread-result expiry. Tool boundaries still deliver immediately; fresh batches reset the delay. Keep the generic idle check instead of subscribing to individual busy-operation events.
- Verify native Pi manual compaction success, summary failure and cancellation with real shell jobs finishing during an offline summary request; pending results wake the main agent once after compaction, without another user prompt.

## 2026-10-20 - v0.1.0

- bundle background shell tasks with runtime limits, bounded logs, completion notifications and /bg controls
- Bundle and enable this package in the complete toolkit by default while retaining standalone installation as an alternative.

- Add session-scoped background shell tasks with two concurrent slots, finite runtime limits, private bounded logs, Bash-aligned output views, and explicit cancellation.
- Add completion followUps, `/bg` controls, and an above-editor widget with five-second finished rows. Reuse Pi's native shell backend without subagents or extra system-prompt rules.
