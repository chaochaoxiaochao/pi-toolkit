## Unreleased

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
