# pi-toolkit

**English** | [简体中文](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/README.zh-CN.md)

[![npm version](https://img.shields.io/npm/v/@maxiaochao/pi-toolkit)](https://www.npmjs.com/package/@maxiaochao/pi-toolkit)
[![Pi compatibility](https://img.shields.io/badge/Pi-%3E%3D1.3.0-blue)](https://pi.dev)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/package.json)

[pi.dev package](https://pi.dev/packages/@maxiaochao/pi-toolkit) · [npm](https://www.npmjs.com/package/@maxiaochao/pi-toolkit) · [Changelog](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/CHANGELOG.md)

Batteries-included [Pi](https://pi.dev) coding-agent distribution: one install enables 6 core packages, `/btw` side chat, OpenAI 12h prompt cache, per-family provider guidance, Night Owl theme, bordered user prompts, global `AGENTS.md`, and 9 workflow skills.

Pi ships minimal by design. `pi-toolkit` assembles visible multi-agent panes, Claude Code–style background shells, Codex `apply_patch`, cache diagnostics, live Git worktrees, and everyday skills into one tested package.

![pi-toolkit overview](docs/screenshot.png)

<details>
<summary>Watch 5-chapter overview demo (GIF)</summary>

![pi-toolkit 5-chapter overview demo](docs/demo.gif)

</details>

## Install

Requires **Pi 1.3.0+**.

```bash
pi install npm:@maxiaochao/pi-toolkit
pi update npm:@maxiaochao/pi-toolkit   # restart Pi after updating
```

> **Do not mix full toolkit with bundled packages:** the 6 default packages below are embedded directly in `@maxiaochao/pi-toolkit` and would register twice if installed separately. The 3 optional companions are **not** bundled and install freely alongside the toolkit.

### What happens on first install

`postinstall` configures these host defaults automatically without overwriting your existing theme:

| Target | What `pi-toolkit` sets up |
|---|---|
| `~/.pi/agent/AGENTS.md` | Syncs the bundled global agent instructions (`global/AGENTS.md`; overwritten on update) |
| `~/.pi/agent/providers/*.md` | Syncs per-family model guidance (`openai.md`, `anthropic.md`, `google.md`) applied per request (overwritten on update) |
| `~/.pi/agent/settings.json` | Sets `"theme": "nightowl"` only if no theme is configured yet |
| `~/.local/bin/pi-worktree` | Installs the `pi-worktree` CLI and bash completion |
| `~/.gemini/config/rules.json` | Registers `~/.pi/agent/AGENTS.md` and `~/.pi/agent/providers/google.md` for AGY if `~/.gemini/config` exists |

## Quick Start

Try these right after installing (no extra config required):

```text
/btw What does this function return?       # Read-only side chat sharing the main prompt cache
/worktree start feat-login                 # Switch worktrees; auto-continue only on the original model
/cache_export --open                       # Export & open the offline HTML prompt-cache dashboard
/schedule add 5m Check CI status           # Session-scoped recurring prompt (clears on exit)
/herdr-subagents active                    # Inspect live subagent panes (Alt+P returns to parent)
```

- **Background shells:** click `1 shell` in the bottom footer or press `Alt+J` to inspect output and stop jobs (`x` to cancel).
- **Codex editing:** switch to a Codex model (`gpt-5.6-*`) and watch the bottom-left footer change from `editor: edit` to `editor: apply_patch`.

## Bundled Packages (Enabled by Default)

Every bundled package is also published standalone—click any package for full docs, architecture, and testing details:

| Package | What it adds | Primary entry |
|---|---|---|
| [`@maxiaochao/pi-herdr-subagents`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/herdr-subagents/README.md) | Visible serial/parallel Pi subagents in clickable Herdr panes with Personas & Fleet navigation | `herdr_subagents`, `/herdr-subagents` |
| [`@maxiaochao/pi-background-tasks`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/background-tasks/README.md) | Claude Code–style non-blocking background shells with live tail, process-tree cleanup & idle cache warming | `background_task`, `Alt+J` |
| [`@maxiaochao/pi-codex-edit`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/codex-edit/README.md) | Model-aware `apply_patch` routing with in-memory preflight (`edit` stays active on non-Codex models) | Automatic by model |
| [`@maxiaochao/pi-cache-export`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/cache-export/README.md) | Offline Tau-style HTML cache dashboard with AGY whole-turn usage | `/cache_export [--open]` |
| [`@maxiaochao/pi-worktree`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/worktree/README.md) | `pi-worktree` CLI, bash completion, agent tool & live in-session branch switching | `/worktree start`, `pi-worktree` |
| [`@maxiaochao/pi-scheduler`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/scheduler/README.md) | Session-scoped recurring prompts delivered at safe turn boundaries (`followUp`) | `/schedule`, `schedule` |
| [`@maxiaochao/pi-goal`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/goal/README.md) | Require a check and an independent judge. Choose a classifier or a read-only reviewer with a mandatory verdict. Resume a blocked goal without resetting its Git baseline. | `/goal`, `goal_block` |

## Optional Companion Packages

Not bundled in `@maxiaochao/pi-toolkit`—install individually alongside the toolkit:

| Package | What it adds | Install |
|---|---|---|
| [`@maxiaochao/pi-acp`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/acp/README.md) | Run `agy` inside Pi over ACP with native resume and fork, steering, tool cards, write-in answers and `/compact` (Pi 1.10+; passes `--dangerously-skip-permissions`, trusted workspaces only) | `pi install npm:@maxiaochao/pi-acp` |
| [`@maxiaochao/pi-claude-cage`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/claude-cage/README.md) | Host-equivalent Claude Code via Linux Cage VM + `pi-claude-code`—credentials in VM, tools on host (Pi 1.6+) | `pi install npm:@maxiaochao/pi-claude-cage` |
| [`@maxiaochao/pi-openai-account-pool`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/openai-account-pool/README.md) | Multi-account ChatGPT Plus/Pro pool behind `openai-codex` with automatic quota/auth failover | `pi install npm:@maxiaochao/pi-openai-account-pool` |

## Configuration

Everything works with zero setup; customize only what you need:

- **Enable/disable individual resources:** run `pi config` to toggle any bundled extension, skill, or theme without uninstalling `pi-toolkit`.
- **OpenAI 12h prompt cache (built-in):** start Pi with `PI_CACHE_RETENTION=long` to upgrade `openai` (`openai-responses`) GPT-6 payloads from `30m` to `12h` TTL (leaves `openai-codex` and other models untouched; also enables 1h cache warming on `pi-claude-cage` adaptive-thinking models):
  ```bash
  PI_CACHE_RETENTION=long pi
  ```
- **Codex Edit routing** (`~/.pi/agent/codex-edit.json`, run `/reload` after editing):
  ```json
  {
    "enabled": true,
    "models": ["gpt-5.6-*"]
  }
  ```
- **Herdr Subagents & Personas** (`~/.pi/agent/herdr-subagents.json` or project `.pi/herdr-subagents.json`, plus custom Persona Markdown in `herdr-subagents/agents/<name>.md`):
  ```json
  {
    "defaultConcurrency": 2,
    "maxConcurrency": 4,
    "personas": {
      "worker": { "extensions": ["@maxiaochao/pi-codex-edit:codex-edit"] }
    }
  }
  ```
- **Toolkit-only built-ins:** `/btw` read-only overlay (`read`/`grep`/`find`/`ls`, disabled on external ACP agents), per-family provider instructions (`extensions/provider-instructions`, applied per request and shared with `/btw` and Herdr children), Night Owl theme (`themes/nightowl.json`), bordered user prompt box, and global `AGENTS.md`.
- **Optional companion configs:** `~/.pi/agent/claude-cage.json` for `pi-claude-cage` ([setup guide](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/claude-cage/README.md)); `/codex_pool` for `pi-openai-account-pool` ([pool guide](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/openai-account-pool/README.md)); optional `~/.pi/agent/acp.json` for `pi-acp` ([ACP guide](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/acp/README.md)).

## Bundled Skills

| Skill | Purpose |
|---|---|
| [`anti-slop-comments`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/skills/anti-slop-comments/SKILL.md) | Enforce [`antislop-code`](https://github.com/miqdadbadjuber/anti-slop/blob/main/skills/antislop-code/SKILL.md) comment hygiene |
| [`architecture-audit`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/skills/architecture-audit/SKILL.md) | Feature-by-feature read-only audit for coupling, SSOT violations, and maintainability debt |
| [`code-review`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/skills/code-review/SKILL.md) | Correctness / Standards / Spec diff review |
| [`instruction-audit`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/skills/instruction-audit/SKILL.md) | Audit agent instructions for stale facts and contradictions |
| [`prune-redundant-logic`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/skills/prune-redundant-logic/SKILL.md) | Consolidate duplicate logic, remove dead code, and use invariants to eliminate redundant checks |
| [`web-browser`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/skills/web-browser/SKILL.md) | Automate an isolated Chrome/Chromium session over CDP |
| [`android-ui`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/skills/android-ui/SKILL.md) | Read an Android screen over adb as text, with tap coordinates and a screenshot fallback |
| [`herdr`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/skills/herdr/SKILL.md) | Control Herdr workspaces, tabs, panes, and agents |
| [`tapd`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/skills/tapd/SKILL.md) | Inspect and operate on TAPD work items |

## Development

Workspace conventions, test suites, media capture, and release scripts live in [AGENTS.md](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/AGENTS.md). Released under the [MIT License](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/LICENSE).
