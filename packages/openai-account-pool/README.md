# Pi OpenAI Account Pool

**English** | [简体中文](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/openai-account-pool/README.zh-CN.md)

[![npm version](https://img.shields.io/npm/v/@maxiaochao/pi-openai-account-pool)](https://www.npmjs.com/package/@maxiaochao/pi-openai-account-pool)
[![Pi compatibility](https://img.shields.io/badge/Pi-%3E%3D1.3.0-blue)](https://pi.dev)
[![Standalone](https://img.shields.io/badge/pi--toolkit-optional%20companion-teal)](https://github.com/chaochaoxiaochao/pi-toolkit#optional-companion-packages)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/openai-account-pool/package.json)

Pool multiple ChatGPT Plus/Pro OAuth accounts behind Pi's built-in `openai-codex` provider (`/codex_pool`) with automatic quota and auth failover.

**Why:** Heavy Codex sessions frequently hit single-account limits mid-task. Storing your own authorized accounts side by side in `auth.json` lets Pi fail over automatically before output begins—same session, same model, zero replayed text.

![Real /codex_pool status colored panel with cooldown and preferred markers](docs/screenshot.png)

## Install & Update

Not bundled in `@maxiaochao/pi-toolkit`—install freely alongside it. Stays inactive until you enroll an account via `/codex_pool`.

```bash
pi install npm:@maxiaochao/pi-openai-account-pool
pi update npm:@maxiaochao/pi-openai-account-pool
```

## Commands & Demo

<details>
<summary>Watch /codex_pool status & account switch walkthrough (GIF)</summary>

![/codex_pool status and use interactive demo](docs/demo.gif)

</details>

```text
/codex_pool            Interactive enrollment wizard (migrates existing login on first run)
/codex_pool status     Show status panel & fetch 5h/weekly quota in background (★preferred, ●session)
/codex_pool use [n]    Set global preferred account (`use auto` restores numeric order)
/codex_pool remove     Remove an account (`remove 2` or `remove email`)
/codex_pool off        Restore native single-account login before uninstalling
```

## Failover & Credential Boundaries

- **Strict failover:** Rotates **only** on structured `usage_limit_reached` or proven auth failure (`invalid_grant`, `401` after forced refresh), and **only before any outward output** starts. Generic `429`, `5xx`, and network errors never trigger rotation.
- **Credential authority:** `~/.pi/agent/auth.json` stays the sole credential store (the primary `openai-codex` entry keeps only a non-secret reference). Shared cooldowns and 30s single-probe recovery leases live in `~/.pi/agent/openai-account-pool/state.json`.
- **Sticky routing:** Active sessions stay pinned to their current account to preserve prompt-cache affinity; expired tokens refresh under a lock once across concurrent processes.

## Testing

See [TESTING.md](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/openai-account-pool/TESTING.md).
