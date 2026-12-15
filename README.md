# pi-toolkit

**English** | [简体中文](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/README.zh-CN.md)

[![npm version](https://img.shields.io/npm/v/@maxiaochao/pi-toolkit)](https://www.npmjs.com/package/@maxiaochao/pi-toolkit)
[![Pi compatibility](https://img.shields.io/badge/Pi-%3E%3D1.3.0-blue)](https://pi.dev)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/package.json)

Batteries-included [Pi](https://pi.dev) coding-agent distribution: one install enables 6 core packages, `/btw` side chat, 12h OpenAI prompt cache, Night Owl theme, global `AGENTS.md`, and 7 skills.

**Why:** Pi ships minimal by design. `pi-toolkit` bundles visible multi-agent panes, Claude Code–style background shells, Codex `apply_patch`, cache diagnostics, live Git worktrees, and workflow skills into one tested distribution—no manual assembly required.

![pi-toolkit all-in-one overview: 6 bundled packages, toolkit-only built-ins, and 3 optional companions](docs/screenshot.png)

<details>
<summary>Watch 5-chapter all-in-one showcase (GIF)</summary>

![pi-toolkit 5-chapter overview reel](docs/demo.gif)

</details>

## Install & Update

Requires **Pi 1.3.0+**.

```bash
pi install npm:@maxiaochao/pi-toolkit
pi update npm:@maxiaochao/pi-toolkit   # restart Pi afterwards
```

> **Do not mix full toolkit with bundled child packages:** the 6 packages below are embedded inside `@maxiaochao/pi-toolkit` and would register twice if installed separately. The 3 optional companions are **not** bundled and can be installed freely alongside the toolkit. Use `pi config` to toggle individual bundled resources.

## Bundled Packages (Enabled by Default)

Each package is also published standalone on npm and `pi.dev/packages`.

| Package | Summary | Why |
|---|---|---|
| [`@maxiaochao/pi-herdr-subagents`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/herdr-subagents/README.md) | Parallel/serial Pi subagents in clickable Herdr panes with Personas & Fleet navigation | Replaces black-box headless subagents with live, inspectable terminals |
| [`@maxiaochao/pi-background-tasks`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/background-tasks/README.md) | Non-blocking local shells with footer counter, `Alt+J` inspector & idle cache warming | Matches Claude Code CLI's background shell experience from TUI to execution |
| [`@maxiaochao/pi-codex-edit`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/codex-edit/README.md) | Model-aware `apply_patch` routing (`editor: apply_patch` for Codex, `edit` for others) | Improves edit reliability on Codex models without affecting non-Codex models |
| [`@maxiaochao/pi-cache-export`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/cache-export/README.md) | `/cache_export` single-file offline HTML prompt-cache dashboard | Makes cache hit rates, drops, and compactions visible in one command |
| [`@maxiaochao/pi-worktree`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/worktree/README.md) | `pi-worktree` CLI + `/worktree start` live session switching | Gives branch isolation without restarting Pi or losing conversation context |
| [`@maxiaochao/pi-scheduler`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/scheduler/README.md) | Session-scoped recurring `/schedule` prompts with live widget | Automates CI/deploy polling at safe turn boundaries with zero daemon cleanup |

## Optional Companion Packages

Not bundled in `@maxiaochao/pi-toolkit`—install individually alongside the toolkit:

| Package | Summary & Why | Install |
|---|---|---|
| [`@maxiaochao/pi-acp`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/acp/README.md) | Connect `agy` over ACP as a full agent (T3 Code adapter pattern)—native tool cards & `ask_question` inside Pi (Pi 1.10+) | `pi install npm:@maxiaochao/pi-acp` |
| [`@maxiaochao/pi-claude-cage`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/claude-cage/README.md) | Linux Cage VM + `pi-claude-code` for a host-equivalent Claude Code experience—credentials in VM, all tools on host (Pi 1.6+) | `pi install npm:@maxiaochao/pi-claude-cage` |
| [`@maxiaochao/pi-openai-account-pool`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/openai-account-pool/README.md) | Multi-account ChatGPT Plus/Pro pool behind `openai-codex` with automatic quota/auth failover | `pi install npm:@maxiaochao/pi-openai-account-pool` |

> **Security note (Pi ACP):** launches `agy` with `--dangerously-skip-permissions`; use only in trusted workspaces.

## Toolkit-Only Built-ins

- **`/btw` Side Chat**: read-only overlay (`read`, `grep`, `find`, `ls`) sharing the main prompt cache without polluting conversation history; optional summary on close (disabled on external ACP agents).
- **OpenAI 12h Prompt Cache**: set `PI_CACHE_RETENTION=long` to upgrade GPT-6 OpenAI Responses payloads from `30m` to `12h` TTL (leaves `openai-codex` and non-GPT-6 models untouched).
- **Night Owl Theme, Prompt Box & Global `AGENTS.md`**: `postinstall` copies `global/AGENTS.md` to `~/.pi/agent/AGENTS.md` (and registers it in AGY `rules.json` if present), defaults to `nightowl` when no theme is set, frames user prompts in a bordered Markdown box, and installs `pi-worktree`.

## Bundled Skills

| Skill | Purpose |
|---|---|
| [`anti-slop-comments`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/skills/anti-slop-comments/SKILL.md) | Enforce [`antislop-code`](https://github.com/miqdadbadjuber/anti-slop/blob/main/skills/antislop-code/SKILL.md) comment hygiene |
| [`code-review`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/skills/code-review/SKILL.md) | Correctness / Standards / Spec diff review |
| [`instruction-audit`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/skills/instruction-audit/SKILL.md) | Audit agent instructions for stale facts and contradictions |
| [`prune-redundant-logic`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/skills/prune-redundant-logic/SKILL.md) | Remove redundant guards and dead fallbacks |
| [`web-browser`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/skills/web-browser/SKILL.md) | Automate an isolated Chrome/Chromium session over CDP |
| [`herdr`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/skills/herdr/SKILL.md) | Control Herdr workspaces, tabs, panes, and agents |
| [`tapd`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/skills/tapd/SKILL.md) | Inspect and operate on TAPD work items |

## Development

Workspace guidelines, test suites, media regeneration, and release rules live in [AGENTS.md](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/AGENTS.md).
