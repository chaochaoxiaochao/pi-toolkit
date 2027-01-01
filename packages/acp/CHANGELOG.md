## 2027-01-01 - v0.2.1

- Pi Bot rebuilt: one agent per task, phone protocol 3, models and context settings on the phone; AGY does read-only tasks
- Let a supervisor such as Pi Bot ask for a read-only session: AGY then starts as an agent whose only native tool is `read_file`, next to the tools the supervisor gives it. A session that could write is never resumed for it.

## 2026-12-31 - v0.2.0

- Pi Bot 0.2 on pi-durable with persona files, swipe-to-delete and openai-cache-12h, ACP startup model fix and supervisor mode, Goal live log widget and background-job check deferral
- Start with the configured AGY model every time. Pi sometimes took another provider's model at startup or after `/new`, because it did not know AGY's login or models yet. The first start without a stored model list now waits for `agy models`.
- Let an extension that supervises the session, such as Pi Bot, add tools for AGY and decide about its commands. Only then AGY starts without `--dangerously-skip-permissions`. It goes on after a refused command, and a decision may take as long as it needs.

## 2026-12-28 - v0.1.9

- Keep ACP tools alive across text updates, pause watchdog during ask_question, show running tasks in Pi TUI, and drop the 60m tool cap interactively

## 2026-12-23 - v0.1.8

- fix edge-case bugs and prune redundant logic

## 2026-12-21 - v0.1.7

- Reconnect default agy provider on next turn after manual agy-pool account switch
- Reconnect the default `agy` provider on the next turn after a manual account switch (`~/.gemini/pi-agy-generation`), without resuming or forking the old account's native session.

## 2026-12-16 - v0.1.6

- Default omitted is_multi_select in ask_question to single-select

## 2026-12-16 - v0.1.5

- Improve native AGY session continuity, interactive answers and safe recovery
- Pi ACP: resume without replay, fork at verified steps, allow write-in answers with multi-select, and compact short local transcripts.
- Pi ACP: use session model and effort settings and the reported context window, avoid stale tool timers, and prevent automatic replay after disconnects.
- Pi ACP: keep reasoning and tools running when Enter queues a message. Use AGY steering instead of cancelling the active prompt.

## 2026-12-16 - v0.1.4

- Fix Pi /compact on ACP models and preserve the active AGY session
- Pi ACP: run manual `/compact` in the current AGY conversation without replaying Pi history.

## 2026-12-15 - v0.1.3

- Deliver steering mid-turn, stop false overflow compaction, and switch Pi sessions into worktrees via enter_worktree
- Expose the worktree extension's `enter_worktree` to AGY in the main conversation, so AGY moves the Pi session into the worktree like other models instead of running `git worktree add` while Pi stays in the main checkout. Requires the worktree extension; without it nothing changes.
- Stop false "Auto-compaction cancelled" notices. AGY's per-turn input and cache-read totals sum many model calls and could exceed the 1M window, so Pi started overflow compaction that Pi ACP then cancelled. Usage input now carries AGY's last context size and cache counts are zero; the turn totals move to `acpTurnUsage`. Pi no longer shows AGY's cache hit rate.
- Record a truncated AGY turn (`max_tokens`) as a normal stop for Pi, so Pi does not try to compact and retry it. The TUI still shows the truncation notice.
- Deliver steering messages during long AGY turns. A queued steer used to wait for the whole AGY turn. It now cancels the turn after the running native tools finish, and AGY continues in the same session with the earlier work kept.

## 2026-12-15 - v0.1.2

- polish pi.dev metadata, bilingual README, architecture diagram, and HiDPI demo

## 2026-12-14 - v0.1.1

- Report the real context size, keep the idle AGY process open, and start Pi from the cached model catalog. Root postinstall registers the global AGENTS.md as an AGY rule.
- Fix the context percentage. It used AGY's usage total for all model calls in a turn, so it could exceed 100%. It now uses AGY's last reported context size.
- Keep the AGY process open while Pi is idle. The 5-minute idle shutdown is removed.
- Start Pi without waiting for `agy models` (about 3 seconds). The model catalog is stored by Pi and refreshed in the background in interactive mode. Only the first start without a stored catalog waits.

## 2026-12-14 - v0.1.0

- add Antigravity ACP provider with Pi-native tools, questions, context handoff, and Herdr integration
- Add `--dangerously-skip-permissions` exactly once to every AGY session launch, including custom argument lists and Herdr children.
- Route pending AGY `ask_question` calls through Pi dialogs. Support ordered multiple questions and multi-select answers, then continue AGY inside the same Pi turn so the tool completes instead of appearing interrupted.
- Initial optional ACP provider for the local Antigravity CLI, with Pi tool cards, bounded context handoff and an attempt-scoped Herdr report bridge.
- Keep auxiliary requests out of the active conversation. Restore tool cards during reload, preserve live status and truncation notices, and show filtered CLI failure diagnostics.
