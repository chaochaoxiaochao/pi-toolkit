# pi-toolkit

**English** | [简体中文](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/README.zh-CN.md)

[![npm version](https://img.shields.io/npm/v/@maxiaochao/pi-toolkit)](https://www.npmjs.com/package/@maxiaochao/pi-toolkit)
[![Pi compatibility](https://img.shields.io/badge/Pi-%3E%3D1.3.0-blue)](https://pi.dev)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/package.json)

All-in-one [Pi](https://pi.dev) coding-agent toolkit: 6 bundled packages, `/btw` side chat, 12h OpenAI cache, Night Owl theme, global `AGENTS.md`, and 7 skills.

![pi-toolkit overview](docs/screenshot.png)

<details>
<summary>Watch demo (GIF)</summary>

![pi-toolkit demo](docs/demo.gif)

</details>

## Install

Requires **Pi 1.3.0+**.

```bash
pi install npm:@maxiaochao/pi-toolkit
pi update npm:@maxiaochao/pi-toolkit
```

> Install either `pi-toolkit` or individual bundled packages—not both. Optional companions can be installed freely alongside `pi-toolkit`.

## Bundled Packages

Enabled by default (also published standalone):

| Package | What it does |
|---|---|
| [`@maxiaochao/pi-herdr-subagents`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/herdr-subagents/README.md) | Visible parallel/serial Pi subagents in Herdr panes |
| [`@maxiaochao/pi-background-tasks`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/background-tasks/README.md) | Claude Code–style background shells (`Alt+J`, footer counter, cache warming) |
| [`@maxiaochao/pi-codex-edit`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/codex-edit/README.md) | Model-aware `apply_patch` routing for Codex models |
| [`@maxiaochao/pi-cache-export`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/cache-export/README.md) | `/cache_export` offline HTML prompt-cache dashboard |
| [`@maxiaochao/pi-worktree`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/worktree/README.md) | `pi-worktree` CLI + `/worktree start` live branch switching |
| [`@maxiaochao/pi-scheduler`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/scheduler/README.md) | Session-scoped recurring `/schedule` prompts |

## Optional Companions

Not bundled—install separately if needed:

| Package | What it does | Install |
|---|---|---|
| [`@maxiaochao/pi-acp`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/acp/README.md) | Run `agy` inside Pi over ACP (Pi 1.10+; uses `--dangerously-skip-permissions`) | `pi install npm:@maxiaochao/pi-acp` |
| [`@maxiaochao/pi-claude-cage`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/claude-cage/README.md) | Host-equivalent Claude Code via Linux Cage VM + `pi-claude-code` (Pi 1.6+) | `pi install npm:@maxiaochao/pi-claude-cage` |
| [`@maxiaochao/pi-openai-account-pool`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/openai-account-pool/README.md) | Multi-account `openai-codex` pool with quota failover | `pi install npm:@maxiaochao/pi-openai-account-pool` |

## Also Included

- **Built-ins**: `/btw` read-only side chat, OpenAI 12h prompt cache (`PI_CACHE_RETENTION=long`), Night Owl theme, bordered user prompt, global `AGENTS.md`.
- **Skills**: [`anti-slop-comments`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/skills/anti-slop-comments/SKILL.md), [`code-review`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/skills/code-review/SKILL.md), [`instruction-audit`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/skills/instruction-audit/SKILL.md), [`prune-redundant-logic`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/skills/prune-redundant-logic/SKILL.md), [`web-browser`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/skills/web-browser/SKILL.md), [`herdr`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/skills/herdr/SKILL.md), [`tapd`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/skills/tapd/SKILL.md).
- **Development**: see [AGENTS.md](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/AGENTS.md).
