# ACP usage

[README](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/acp/README.md) · [Configuration](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/acp/docs/configuration.md) · [Example JSON](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/examples/personal-setup/acp.json)

## Try it

Only use trusted repositories. Except under a supervisor (below), the adapter adds `--dangerously-skip-permissions`, even under `pi --no-approve`. Check that `agy models` works in the terminal that starts Pi. When the model lists files, expand one tool card with `Ctrl+O`. The card describes the external action; Pi does not run it a second time.

1. Run `/model` and select an `agy/...` model (`Shift+Tab` cycles reasoning effort).
2. Press `Ctrl+O` to expand native Pi tool cards projected from ACP events (zero double execution).
3. For `ask_question`, move with ↑/↓ and toggle choices with Space. **Other…** accepts a write-in alongside checked items. ←/→ switches questions without losing answers. Enter advances or submits; Esc cancels the whole form without submitting any answers.

## Key Behavior & Herdr Integration

- **Sessions & handoff:** Matching sessions use `session/resume` (`session/load` on older servers). In the same workspace, AGY 1.5.28+ can fork at a verified reply via `session/fork`—including after cancelling a turn with Esc, so the next prompt forks from the last confirmed reply and omits the cancelled turn (without rolling back workspace changes). Without a matching step, Pi starts a new session with up to ~32k characters of visible history instead and warns after a cancelled turn. `acp-sessions/` stores local session and step IDs with fingerprints, not message text.
- **Account switching:** After the optional `pi-agy-account-pool` saves or switches a Linux login, the default `agy` provider checks `~/.gemini/pi-agy-generation` on the next turn, restarts `agy acp`, and starts a new native session instead of resuming or forking the old account's session. The new account receives up to ~32k characters of recent text; run `/new` first to avoid sharing history across accounts.
- **Compaction:** After an AGY reply, `/compact` works even when Pi’s local history is short. Only this provider bypasses Pi’s `keepRecentTokens` check, without changing saved settings. AGY keeps the summary; Pi retains local history. Pi warns and omits trailing instructions because AGY would execute them as a new task.
- **Model and effort:** Before a session exists, Pi uses the cached `agy models` list. Once connected, the adapter prefers ACP `models` and uses `configOptions` to select the model and `thought_level` for that session. Older servers without a model selector use `session/set_model`. If Pi considers a failure retryable, the adapter blocks automatic replay because AGY may already have run tools.
- **Boundaries:** AGY handles automatic compaction. Pi auto-compaction and `/btw` are disabled on ACP models. One persistent `agy acp` process closes on `/reload`, `/new`, `/resume`, fork, exit, or turn failure.
- **Herdr Subagents:** Add `"packages": ["@maxiaochao/pi-acp"]` to a Persona in `~/.pi/agent/herdr-subagents.json`. Child sessions expose an attempt-scoped `subagent_report` loopback MCP bridge (read roles get `read_file` only; workers get edit/command tools).

- **Steering:** Enter queues a message in Pi without cancelling AGY. With no tools, the current response finishes first. When the last known tool finishes, Pi sends the queued message as another `session/prompt` on the same live session. AGY can already have started its next step. Alt+Enter waits for the whole turn; Esc cancels. Herdr child sessions do not use this handoff.
- **Usage:** The window starts at 1M tokens until AGY reports `usage_update.size` for the selected model. Pi reads input plus cache reads as the context size and would start overflow compaction above the window. AGY's turn totals sum many model calls, so Pi ACP reports AGY's last context size as input, with zero cache counts; Pi therefore shows no AGY cache hit rate. The turn totals stay on the message as `acpTurnUsage`. A truncated AGY turn (`max_tokens`) keeps Pi's truncation notice but is not compacted and retried.
- **Supervisor:** An extension that answers `acp:host-request` on `pi.events` can add tools for AGY over loopback MCP and decide about its commands, without a time limit. Pi Bot uses this for `task_report`, `task_ask` and held pushes. With `readOnly` AGY starts as an agent whose only native tool is `read_file`; a session that could write is not resumed for it, because AGY keeps the tools a session began with. AGY ends its turn after a refused command; the adapter then tells it what happened and lets it go on in the same Pi turn. Without a supervisor nothing changes.
- **Worktrees:** With the worktree extension loaded (complete toolkit, or `@maxiaochao/pi-worktree` 0.5.2 or later), the main conversation gives AGY one bridged tool, `enter_worktree`, over a loopback MCP server. After the call, Pi ACP ends the AGY turn and Pi switches to a forked session in the worktree, as with other models. The next turn starts a new AGY session there with a bounded history handoff: an AGY session cannot change directory, so the first turn after a switch sends AGY's system prompt and the handoff uncached once. Without the extension AGY sees no such tool. Herdr children never get it.

## Troubleshooting

If no models appear, check the executable on `PATH`, the external sign-in and the configuration. Run `/reload` after fixing them. If a turn is interrupted, inspect the files before retrying: the external agent may already have changed them.
