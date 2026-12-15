# Pi Worktree

**English** | [简体中文](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/worktree/README.zh-CN.md)

[![npm version](https://img.shields.io/npm/v/@maxiaochao/pi-worktree)](https://www.npmjs.com/package/@maxiaochao/pi-worktree)
[![Pi compatibility](https://img.shields.io/badge/Pi-%3E%3D1.3.0-blue)](https://pi.dev)
[![Bundled](https://img.shields.io/badge/pi--toolkit-included-purple)](https://github.com/chaochaoxiaochao/pi-toolkit#bundled-packages-enabled-by-default)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/worktree/package.json)

Git worktree CLI (`pi-worktree`), bash completion, `/worktree` extension, and agent skill—fork and switch your live Pi session into an isolated branch without losing context.

**Why:** Creating a worktree manually, restarting Pi, and re-explaining context breaks flow. Live session switching gives branch isolation with zero context loss.

![Live /worktree start session switch preserving full conversation history](docs/screenshot.png)

## Install & Update

Already **bundled and enabled** in `@maxiaochao/pi-toolkit`—install one or the other, not both (`postinstall` installs `~/.local/bin/pi-worktree` and bash completion):

```bash
pi install npm:@maxiaochao/pi-worktree
pi update npm:@maxiaochao/pi-worktree
```

## Demo & In-Session Switching

<details>
<summary>Watch /worktree start live session switch (GIF)</summary>

![Pi Worktree live session switch demo](docs/demo.gif)

</details>

- **User command:** `/worktree start <name> [--base <ref>]` forks the current persistent session into `<repo>/.worktrees/<name>` and switches immediately (original session file stays untouched).
- **Agent tool (`enter_worktree`):** calls `pi-worktree create --json`, finishes the turn, and switches cleanly after `agent_settled`; `already-active` continues without forking. See [`skills/pi-worktree/SKILL.md`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/worktree/skills/pi-worktree/SKILL.md).
- **Antigravity (Pi ACP):** answers Pi ACP's `worktree:acp-request` with the same `enter_worktree`, so AGY switches the Pi session like other models. Creation, reuse and switching run the same code.
- **Model recovery:** If Pi switches to another provider or model, Worktree refreshes the original provider once and tries to restore the selection. If that fails, you stay in the new worktree without an automatic turn. Use `/model` before continuing.

## CLI Reference

```bash
pi-worktree create [--base <ref>] [--json] <name>
pi-worktree list
pi-worktree info <name>
pi-worktree out
pi-worktree remove [--force|-f] <name> [<name> ...]
pi-worktree prune
```

- `create` is idempotent from main or linked worktrees (always places worktrees under `<main>/.worktrees/<name>`, never nested).
- `remove` prompts on dirty worktrees or branches unmerged into `main`; `--force` skips prompts while still protecting main, current, and locked worktrees.

## Testing

See [TESTING.md](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/worktree/TESTING.md).
