# Pi ACP

**English** | [简体中文](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/acp/README.zh-CN.md)

[![npm version](https://img.shields.io/npm/v/@maxiaochao/pi-acp)](https://www.npmjs.com/package/@maxiaochao/pi-acp)
[![Pi compatibility](https://img.shields.io/badge/Pi-%3E%3D1.10.0-blue)](https://pi.dev)
[![Standalone](https://img.shields.io/badge/pi--toolkit-optional%20companion-teal)](https://github.com/chaochaoxiaochao/pi-toolkit#optional-companion-packages)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/acp/package.json)

Connect official [Antigravity CLI (`agy`)](https://antigravity.google/docs/cli/acp/) to Pi over ACP stdio with native tool-card projection, in-turn `ask_question` dialogs, and Herdr reporting.

**Why:** Inspired by T3 Code's ACP adapter, Pi ACP embeds `agy` as a full agent rather than a model proxy—Pi keeps the TUI, editor, and session tree, while AGY keeps its native inference, tools, rules, skills, and MCP.

![Pi ACP architecture: T3 Code ACP adapter + AGY full agent](docs/architecture.png)

> **Security notice:** Every session launches `agy` with `--dangerously-skip-permissions` (not disabled by `pi --no-approve`). Use only in trusted workspaces.

## Install & Update

Requires **Pi 1.10.0+**, **Node.js 22.19+**, and an authenticated `agy` on `PATH`. Not bundled in `@maxiaochao/pi-toolkit`—install freely alongside it.

```bash
pi install npm:@maxiaochao/pi-acp
pi update npm:@maxiaochao/pi-acp
```

## Demo & Quick Start

![Expanded Pi tool cards rendered from ACP events](docs/screenshot.png)

<details>
<summary>Watch interactive walkthrough (GIF)</summary>

![Pi ACP tool cards, Ctrl+O, and ask_question dialogs](docs/demo.gif)

</details>

1. Run `/model` and select an `agy/...` model (`Shift+Tab` cycles reasoning effort).
2. Press `Ctrl+O` to expand native Pi tool cards projected from ACP events (zero double execution).
3. For `ask_question`, move with ↑/↓ and toggle choices with Space. **Other…** accepts a write-in alongside checked items. ←/→ switches questions without losing answers. Enter advances or submits; Esc cancels the whole form without submitting any answers.

## Configuration

Works zero-config out of the box (caches `agy models` in `models-store.json` and refreshes in the background). Optional override at `~/.pi/agent/acp.json`:

```json
{
  "agents": {
    "agy": { "adapter": "antigravity", "command": "agy", "args": ["acp"] }
  }
}
```

## Key Behavior & Herdr Integration

- **Sessions & handoff:** Matching sessions use `session/resume` (`session/load` on older servers). In the same workspace, AGY 1.5.28+ can fork at a verified reply via `session/fork`. Without a matching step, Pi sends up to ~32k characters of visible history instead. `acp-sessions/` stores local session and step IDs with fingerprints, not message text.
- **Compaction:** After an AGY reply, `/compact` works even when Pi’s local history is short. Only this provider bypasses Pi’s `keepRecentTokens` check, without changing saved settings. AGY keeps the summary; Pi retains local history. Pi warns and omits trailing instructions because AGY would execute them as a new task.
- **Model and effort:** Before a session exists, Pi uses the cached `agy models` list. Once connected, the adapter prefers ACP `models` and uses `configOptions` to select the model and `thought_level` for that session. Older servers without a model selector use `session/set_model`. If Pi considers a failure retryable, the adapter blocks automatic replay because AGY may already have run tools.
- **Boundaries:** AGY handles automatic compaction. Pi auto-compaction and `/btw` are disabled on ACP models. One persistent `agy acp` process closes on `/reload`, `/new`, `/resume`, fork, exit, or turn failure.
- **Herdr Subagents:** Add `"packages": ["@maxiaochao/pi-acp"]` to a Persona in `~/.pi/agent/herdr-subagents.json`. Child sessions expose an attempt-scoped `subagent_report` loopback MCP bridge (read roles get `read_file` only; workers get edit/command tools).

- **Steering:** Enter queues a message in Pi without cancelling AGY. With no tools, the current response finishes first. When the last known tool finishes, Pi sends the queued message as another `session/prompt` on the same live session. AGY can already have started its next step. Alt+Enter waits for the whole turn; Esc cancels. Herdr child sessions do not use this handoff.
- **Usage:** The window starts at 1M tokens until AGY reports `usage_update.size` for the selected model. Pi reads input plus cache reads as the context size and would start overflow compaction above the window. AGY's turn totals sum many model calls, so Pi ACP reports AGY's last context size as input, with zero cache counts; Pi therefore shows no AGY cache hit rate. The turn totals stay on the message as `acpTurnUsage`. A truncated AGY turn (`max_tokens`) keeps Pi's truncation notice but is not compacted and retried.
- **Worktrees:** With the worktree extension loaded (complete toolkit, or `@maxiaochao/pi-worktree` 0.5.2 or later), the main conversation gives AGY one bridged tool, `enter_worktree`, over a loopback MCP server. After the call, Pi ACP ends the AGY turn and Pi switches to a forked session in the worktree, as with other models. The next turn starts a new AGY session there with a bounded history handoff: an AGY session cannot change directory, so the first turn after a switch sends AGY's system prompt and the handoff uncached once. Without the extension AGY sees no such tool. Herdr children never get it.

## Testing

See [TESTING.md](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/acp/TESTING.md).
