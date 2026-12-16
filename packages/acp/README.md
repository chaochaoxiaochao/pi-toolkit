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
3. Answer AGY `ask_question` prompts directly via Pi dialogs inside the same turn.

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

- **Sessions & handoff:** Resumes matching sessions via `session/load`; on first turn or branch switch, hands off up to ~32k chars of recent visible history (from `pi-antigravity-acp-provider`). Local checkpoints in `acp-sessions/` store IDs/fingerprints only.
- **Compaction:** In a main conversation with enough history for Pi to compact, `/compact` runs on the matching AGY session. AGY keeps the summary; Pi retains local history. Pi warns and omits trailing instructions because AGY would execute them as a new task.
- **Boundaries:** AGY handles automatic compaction. Pi auto-compaction and `/btw` are disabled on ACP models. One persistent `agy acp` process closes on `/reload`, `/new`, `/resume`, fork, exit, or turn failure.
- **Herdr Subagents:** Add `"packages": ["@maxiaochao/pi-acp"]` to a Persona in `~/.pi/agent/herdr-subagents.json`. Child sessions expose an attempt-scoped `subagent_report` loopback MCP bridge (read roles get `read_file` only; workers get edit/command tools).

- **Steering:** ACP cannot add a message to a running AGY turn. A steering message (Enter while AGY works) waits for AGY's running tools, then cancels the rest of the turn and goes to the same AGY session, which keeps the work done so far. Follow-ups (Alt+Enter) wait for the whole turn. Herdr children are not interrupted.
- **Usage:** Pi reads input plus cache reads as the context size and would start overflow compaction above the window. AGY's turn totals sum many model calls, so Pi ACP reports AGY's last context size as input, with zero cache counts; Pi therefore shows no AGY cache hit rate. The turn totals stay on the message as `acpTurnUsage`. A truncated AGY turn (`max_tokens`) keeps Pi's truncation notice but is not compacted and retried.
- **Worktrees:** With the worktree extension loaded (complete toolkit, or `@maxiaochao/pi-worktree` 0.5.2 or later), the main conversation gives AGY one bridged tool, `enter_worktree`, over a loopback MCP server. After the call, Pi ACP ends the AGY turn and Pi switches to a forked session in the worktree, as with other models. The next turn starts a new AGY session there with a bounded history handoff: an AGY session cannot change directory, so the first turn after a switch sends AGY's system prompt and the handoff uncached once. Without the extension AGY sees no such tool. Herdr children never get it.

## Testing

See [TESTING.md](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/acp/TESTING.md).
