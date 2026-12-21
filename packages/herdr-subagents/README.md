# Herdr Subagents

**English** | [简体中文](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/herdr-subagents/README.zh-CN.md)

[![npm version](https://img.shields.io/npm/v/@maxiaochao/pi-herdr-subagents)](https://www.npmjs.com/package/@maxiaochao/pi-herdr-subagents)
[![Pi compatibility](https://img.shields.io/badge/Pi-%3E%3D1.3.0-blue)](https://pi.dev)
[![Bundled](https://img.shields.io/badge/pi--toolkit-included-purple)](https://github.com/chaochaoxiaochao/pi-toolkit#bundled-packages-enabled-by-default)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/herdr-subagents/package.json)

Run serial or parallel Pi subagent batches in visible, clickable [Herdr](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/skills/herdr/SKILL.md) terminal panes with Personas, Fleet navigation, and compact parent reports.

**Why:** Headless subagents are black boxes you cannot inspect or steer when they stall. Real Herdr panes keep every worker live and interactive while returning one structured report per task to the parent session.

![Herdr Subagents running three live interactive Pi subagent panes in parallel](docs/screenshot.png)

## Demo

https://github.com/user-attachments/assets/8ddf3ae6-a11a-492b-9cae-d9496ba65b67

Full release recording is packaged at [`docs/demo.webm`](docs/demo.webm).

## Install & Update

Run Pi inside a **Herdr workspace**. Already **bundled and enabled** in `@maxiaochao/pi-toolkit`—install one or the other, not both:

```bash
pi install npm:@maxiaochao/pi-herdr-subagents
pi update npm:@maxiaochao/pi-herdr-subagents
```

## Execution & Navigation

- **Explicit Personas required:** Every task specifies `agent` (`explorer`, `reviewer`, `worker`, or a custom Persona). Write batches run sequentially in foreground (`concurrency: 1`); read-only batches support `concurrency: N` and `background: true` (with Toolkit Core idle prompt-cache warming—see [cache-renewal.md](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/docs/cache-renewal.md)).
- **Live panes & Fleet:** Click any Fleet row in Pi 1.4+ fullscreen mode (or `/herdr-subagents focus <n>`) to jump into that pane; press `Alt+P` or `/parent` inside a child pane to jump back. Unfocused finished tabs auto-close.
- **Structured reporting:** Children finish by calling `subagent_report` (persisted under `.pi/herdr-subagents/runs/<run-id>/`). One clean omission gets at most one persisted reminder; a second omission records an unconfirmed `missing_report`. Final provider errors pause in `waiting_interaction` until fixed in the pane; user `Esc` waits `abortGraceSeconds` (default 30s) before recording `child_aborted`.
- **Antigravity children:** With [Pi ACP](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/acp/README.md) enabled, add `"packages": ["@maxiaochao/pi-acp"]` and an `agy/...` model to a Persona.

```json
{
  "label": "review",
  "concurrency": 2,
  "background": true,
  "tasks": [
    { "name": "api", "prompt": "Review the API boundary.", "agent": "reviewer" },
    { "name": "tests", "prompt": "Find missing test coverage.", "agent": "explorer" }
  ]
}
```

## Tools & Commands

- **`herdr_subagents`**: dispatch `tasks[]` (`name`, `prompt`, `agent`, optional `model`/`thinking`, `label`, `concurrency`, `background`).
- **`herdr_subagents_control`**: `list` (Personas), `status` (`runId`), `history` (cursor-paged, default 10, max 50), `cancel` (`runId`), `cleanup` (`runId`).
- **`/herdr-subagents`**: `active`, `history [cursor]`, `focus <n>`, `agents`, `models`, `settings`.

## Configuration & Personas

Settings merge `project (.pi/herdr-subagents.json)` → `global (~/.pi/agent/herdr-subagents.json)` → defaults (`exposure`, `defaultConcurrency`, `maxConcurrency`, `stalledWarningSeconds`, `abortGraceSeconds`, `defaultModel`, `defaultThinking`, `personas`). Custom Persona Markdown lives in `.pi/herdr-subagents/agents/<name>.md` or `~/.pi/agent/herdr-subagents/agents/<name>.md`.

| Built-in Persona | Access | Intended use |
|---|---|---|
| `worker` | `write` | Foreground, self-contained file-changing implementation |
| `explorer` | `read` | Read-only codebase investigation with `file:line` evidence |
| `reviewer` | `read` | Independent diff/design review ranked blocker to low |

### Parent Resource Loadouts

The parent Pi installation is the sole resource authority—children receive absolute local paths only and never fetch packages independently:

- `packages`: exact installed parent package names (including nested packages like `@maxiaochao/pi-codex-edit`). Includes all parent-enabled extensions, skills, prompts, and themes. Provider packages (`@maxiaochao/pi-claude-cage`, `@maxiaochao/pi-acp`) must be listed explicitly.
- `extensions`: individual enabled units (`<package-name>:<extension-id>` or bare standalone ID).
- `skills`: effective parent skill names (e.g., `web-browser`).

Selectors reject `npm:`, `git:`, URLs, versions, and filesystem paths; disabled or ambiguous selectors fail before creating a pane. Inspect configured Persona loadouts with `/herdr-subagents agents`. Children also inherit parent trust (`--approve` / `--no-approve`) and any parent extension that answers `provider-instructions:extension-request` on `pi.events`.

## Testing & Architecture

Herdr and Goal share the bundled Core report protocol. An idle child is not a result: only the current attempt's validated report counts.

See [TESTING.md](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/herdr-subagents/TESTING.md) and [ARCHITECTURE.md](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/herdr-subagents/ARCHITECTURE.md).
