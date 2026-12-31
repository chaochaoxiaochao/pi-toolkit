# pi-toolkit

**English** | [简体中文](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/README.zh-CN.md)

[![npm version](https://img.shields.io/npm/v/@maxiaochao/pi-toolkit)](https://www.npmjs.com/package/@maxiaochao/pi-toolkit)
[![Pi compatibility](https://img.shields.io/badge/Pi-%3E%3D1.3.0-blue)](https://pi.dev)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/package.json)

[pi.dev package](https://pi.dev/packages/@maxiaochao/pi-toolkit) · [npm](https://www.npmjs.com/package/@maxiaochao/pi-toolkit) · [Changelog](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/CHANGELOG.md)

Extend [Pi](https://pi.dev) with background tasks, independent goal reviews, multi-agent panes and Git worktrees. Install the [full toolkit](#full-toolkit) or [pick individual packages](#standalone-packages) for just the features you need. [Five integrations](#optional-integrations) are always separate.

![pi-toolkit overview](docs/screenshot.png)

<details>
<summary>Watch 5-chapter overview demo (GIF)</summary>

![pi-toolkit 5-chapter overview demo](docs/demo.gif)

</details>

[Usage guide](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/docs/usage.md) · [Configuration](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/docs/configuration.md) · [Example setup](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/examples/personal-setup/README.md)

## Full toolkit

Requires **Pi 1.3.0+**. One install gives you all [seven packages below](#standalone-packages), [workflow skills](#featured-skills), and the following toolkit-only features:

- `/btw` opens a read-only side chat without interrupting the main task. It is unavailable with external ACP agents.
- Night Owl theme and a border around your messages make prompts easier to spot.
- Global agent instructions and model-specific guidance apply across projects.
- Opt in to 12-hour prompt caching for supported OpenAI GPT-6 requests.

> **Back up custom instructions first.** Installing or updating the full toolkit overwrites `~/.pi/agent/AGENTS.md` and the bundled files under `~/.pi/agent/providers/`. If you manage those files yourself, choose standalone packages instead.

```bash
pi install npm:@maxiaochao/pi-toolkit
```

Already have the toolkit? Use `pi config` to turn extensions, skills or themes on and off. **Do not reinstall the seven bundled packages**: Pi would register them twice.

<details>
<summary>Files changed by the full installer</summary>

| Target | What `pi-toolkit` sets up |
|---|---|
| `~/.pi/agent/AGENTS.md` | Syncs the bundled global agent instructions (`global/AGENTS.md`; overwritten on update) |
| `~/.pi/agent/providers/*.md` | Syncs per-family model guidance (`openai.md`, `anthropic.md`, `google.md`) applied per request (overwritten on update) |
| `~/.pi/agent/settings.json` | Sets `"theme": "nightowl"` only if no theme is configured yet |
| `~/.local/bin/pi-worktree` | Installs the `pi-worktree` CLI and bash completion |
| `~/.gemini/config/rules.json` | Registers `~/.pi/agent/AGENTS.md` and `~/.pi/agent/providers/google.md` for AGY if `~/.gemini/config` exists |

</details>

## Standalone packages

The full toolkit includes all seven packages below. If you prefer a smaller setup, skip the toolkit and run only the commands you need. Each name links to its setup guide.

| Package & guide | What it does | Standalone install |
|---|---|---|
| [Goal](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/goal/README.md) | Set criteria with `/goal <task>`. Standard checks use fresh copies and get independent review. The next interview clears the completion badge; `/goal status` still shows the result and log paths. `/goal resume` continues a paused or stopped run. | `pi install npm:@maxiaochao/pi-goal` |
| [Background Tasks](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/background-tasks/README.md) | Unified `bash` with `run_in_background`, seamless 120s/`Alt+G`/steer promotion, up to 4 concurrent shells, configurable timeout cap and shortcuts, and `Alt+J` inspector. | `pi install npm:@maxiaochao/pi-background-tasks` |
| [Herdr Subagents](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/herdr-subagents/README.md) | Run agents in visible serial or parallel panes. Requires Herdr. Use `/herdr-subagents`. | `pi install npm:@maxiaochao/pi-herdr-subagents` |
| [Worktree](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/worktree/README.md) | Use `/worktree start <name>` to switch branches in an isolated Git worktree. Includes the CLI and skill. | `pi install npm:@maxiaochao/pi-worktree` |
| [Scheduler](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/scheduler/README.md) | Schedule recurring prompts for this session with `/schedule`. | `pi install npm:@maxiaochao/pi-scheduler` |
| [Codex Edit](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/codex-edit/README.md) | Switch matching models to `apply_patch` with preflight checks. Other models keep `edit`. | `pi install npm:@maxiaochao/pi-codex-edit` |
| [Cache Export](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/cache-export/README.md) | Use `/cache_export --open` to inspect cache hits and misses in an offline HTML report. | `pi install npm:@maxiaochao/pi-cache-export` |

## Optional integrations

These packages are **not included** in the full toolkit. Install them on their own or alongside either option above.

| Package & guide | What it does | Standalone install |
|---|---|---|
| [ACP](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/acp/README.md) | Run an authenticated `agy` in Pi. Requires Pi 1.10+ and Node.js 22.19+. **Trusted workspaces only**: passes `--dangerously-skip-permissions`. | `pi install npm:@maxiaochao/pi-acp` |
| [AGY Account Pool](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/agy-account-pool/README.md) | Switch Linux `agy` logins manually with `agy-pool` or `/agy_pool`. Pi ACP reconnects on the next turn. | `pi install npm:@maxiaochao/pi-agy-account-pool` |
| [Claude Cage](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/claude-cage/README.md) | Run Claude Code in a Linux Cage VM with tools on the host. Requires Pi 1.6+ and Node.js 22.19+. See the VM setup guide before installing. | `pi install npm:@maxiaochao/pi-claude-cage` |
| [OpenAI Account Pool](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/openai-account-pool/README.md) | Enroll ChatGPT Plus/Pro accounts with `/codex_pool` for automatic `openai-codex` failover. Check quota and subscription expiry with `/codex_pool status`. | `pi install npm:@maxiaochao/pi-openai-account-pool` |
| [Pi Bot](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/pi-bot/README.md) | One bot for all your projects: say a sentence on your phone, it gives each thing to a visible Pi agent of its own, checks the work and asks you only to decide. Requires Linux, Herdr and Heeler for Android. Start with `/pi-bot install`. | `pi install npm:@maxiaochao/pi-bot` |

## Update or switch installations

Update what you installed, then restart Pi. For a standalone install, replace the package name in the example with the one you use.

```bash
# Full toolkit, including its seven packages
pi update npm:@maxiaochao/pi-toolkit

# Standalone example: Goal
pi update npm:@maxiaochao/pi-goal
```

Switching to the full toolkit? Run `pi list` and remove any standalone copies of the seven bundled packages first. For example: `pi remove npm:@maxiaochao/pi-goal`. Keep any optional integrations.

## Try it in Pi

Enter these commands in Pi after installing the corresponding features. The last example requires a Herdr session.

```text
/btw What does this function return?       # Read-only side chat sharing the main prompt cache
/goal Add tests for the login form         # Agree on acceptance criteria before starting
/worktree start feat-login                 # Switch worktrees; auto-continue only on the original model
/cache_export --open                       # Export & open the offline HTML prompt-cache dashboard
/schedule add 5m Check CI status           # Session-scoped recurring prompt (clears on exit)
/herdr-subagents agents                    # List available Personas in Herdr
```

- **Background shells:** press `Alt+G` to move a running foreground `bash` command to the background without killing it; click `1 shell` in the bottom footer or press `Alt+J` to inspect output and stop jobs (`x` to cancel).
- **Codex editing:** switch to a Codex model (`gpt-5.6-*`) and watch the bottom-left footer change from `editor: edit` to `editor: apply_patch`.

## Guides

- [Usage guide](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/docs/usage.md) — run a small task, review the result and recover from a pause.
- [Configuration](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/docs/configuration.md) — find a setting, its scope and when it takes effect.
- [Example setup](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/examples/personal-setup/README.md) — combine a theme, model routing, review and optional integrations without copying private settings.

## Featured skills

Skills marked `(manual)` use `disable-model-invocation: true` and run only when invoked explicitly with `/skill:<name>`.

### Tools & environment

| Skill | Purpose |
|---|---|
| [`web-browser`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/skills/web-browser/SKILL.md) | Automate an isolated Chrome/Chromium session over CDP |
| [`android-ui`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/skills/android-ui/SKILL.md) | Read an Android screen over adb as text, with tap coordinates and a screenshot fallback |
| [`herdr`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/skills/herdr/SKILL.md) | Control Herdr workspaces, tabs, panes, and agents |
| [`tapd`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/skills/tapd/SKILL.md) | Inspect and operate on TAPD work items |
| [`pi-worktree`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/worktree/skills/pi-worktree/SKILL.md) | Create, enter and clean up Git worktrees (also included with standalone Worktree) |

### Code design, review & health

| Skill | Purpose |
|---|---|
| [`codebase-design`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/skills/codebase-design/SKILL.md) `(manual)` | Design deep modules, decide seam placement, deepen shallow clusters, or compare interfaces with Design It Twice |
| [`code-review`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/skills/code-review/SKILL.md) `(manual)` | Correctness / Standards / Spec diff review |
| [`architecture-audit`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/skills/architecture-audit/SKILL.md) `(manual)` | Feature-by-feature read-only audit for coupling, SSOT violations, and maintainability debt |
| [`prune-redundant-logic`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/skills/prune-redundant-logic/SKILL.md) `(manual)` | Remove redundant checks, pass-through wrappers, unused legacy shims, duplicate helpers, and tautological tests using verified guarantors |
| [`prune-tests`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/skills/prune-tests/SKILL.md) `(manual)` | Audit and purge slow, flaky, or low-value unit tests with 10x flake baselines, 30-day failure evidence, parallel triage, and CI wall-time fixes |
| [`anti-slop-comments`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/skills/anti-slop-comments/SKILL.md) `(manual)` | Enforce [`antislop-code`](https://github.com/miqdadbadjuber/anti-slop/blob/main/skills/antislop-code/SKILL.md) comment hygiene |

### Repo setup & guardrails

| Skill | Purpose |
|---|---|
| [`setup-repo`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/skills/setup-repo/SKILL.md) `(manual)` | Set up a repository for long unattended Pi runs: instructions, checks, a stop condition and review; `verify` writes only its verify skill |
| [`shift-left`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/skills/shift-left/SKILL.md) `(manual)` | Fix a caught mistake and move the check as early as possible (type, lint, contract test, or spec), proving red then green |
| [`react-guardrails`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/skills/react-guardrails/SKILL.md) `(manual)` | Set up deterministic React + TypeScript guardrails (ESLint 9, strict TS, Knip) or ratchet review mistakes into lint rules |

### Agent & harness audit

| Skill | Purpose |
|---|---|
| [`instruction-audit`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/skills/instruction-audit/SKILL.md) `(manual)` | Audit agent instructions and harness code for stale facts, contradictions, and unenforced rules |
| [`tool-latency-audit`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/skills/tool-latency-audit/SKILL.md) `(manual)` | Measure time spent waiting on slow tool calls in Pi session history and rank 10x speedups by impact and risk |

## Development

Workspace conventions, test suites, media capture, and release scripts live in [AGENTS.md](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/AGENTS.md). Released under the [MIT License](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/LICENSE).
