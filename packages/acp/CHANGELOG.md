## 2026-12-14 - v0.1.0

- add Antigravity ACP provider with Pi-native tools, questions, context handoff, and Herdr integration
- Add `--dangerously-skip-permissions` exactly once to every AGY session launch, including custom argument lists and Herdr children.
- Route pending AGY `ask_question` calls through Pi dialogs. Support ordered multiple questions and multi-select answers, then continue AGY inside the same Pi turn so the tool completes instead of appearing interrupted.
- Initial optional ACP provider for the local Antigravity CLI, with Pi tool cards, bounded context handoff and an attempt-scoped Herdr report bridge.
- Keep auxiliary requests out of the active conversation. Restore tool cards during reload, preserve live status and truncation notices, and show filtered CLI failure diagnostics.
