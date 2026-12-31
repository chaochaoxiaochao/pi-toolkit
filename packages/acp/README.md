# Pi ACP

**English** | [简体中文](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/acp/README.zh-CN.md)

[![npm version](https://img.shields.io/npm/v/@maxiaochao/pi-acp)](https://www.npmjs.com/package/@maxiaochao/pi-acp)
[![Pi compatibility](https://img.shields.io/badge/Pi-%3E%3D1.10.0-blue)](https://pi.dev)
[![Standalone](https://img.shields.io/badge/pi--toolkit-optional%20companion-teal)](https://github.com/chaochaoxiaochao/pi-toolkit#optional-integrations)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/acp/package.json)

Connect official [Antigravity CLI (`agy`)](https://antigravity.google/docs/cli/acp/) to Pi over ACP stdio with native tool-card projection, in-turn `ask_question` dialogs, and Herdr reporting.

**Why:** Inspired by T3 Code's ACP adapter, Pi ACP embeds `agy` as a full agent rather than a model proxy—Pi keeps the TUI, editor, and session tree, while AGY keeps its native inference, tools, rules, skills, and MCP.

![Pi ACP architecture: T3 Code ACP adapter + AGY full agent](docs/architecture.png)

> **Security notice:** Every session launches `agy` with `--dangerously-skip-permissions` (not disabled by `pi --no-approve`). Use only in trusted workspaces. Under a supervisor such as Pi Bot 0.2+ the flag is left out: AGY asks before each command, and the supervisor allows it, or holds a push or delete for you. AGY's own file tools never ask.

## Install & Update

Requires **Pi 1.10.0+**, **Node.js 22.19+**, and an authenticated `agy` on `PATH`. Not bundled in `@maxiaochao/pi-toolkit`—install freely alongside it.

```bash
pi install npm:@maxiaochao/pi-acp
pi update npm:@maxiaochao/pi-acp
```

## Demo

![Expanded Pi tool cards rendered from ACP events](docs/screenshot.png)

<details>
<summary>Watch interactive walkthrough (GIF)</summary>

![Pi ACP tool cards, Ctrl+O, and ask_question dialogs](docs/demo.gif)

</details>

## Quick start

In a trusted scratch repository, select `agy/…` with `/model`. Ask “Which files are at the root? Do not edit anything.”

[Usage & troubleshooting](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/acp/docs/usage.md) · [Configuration](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/acp/docs/configuration.md) · [Example JSON](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/examples/personal-setup/acp.json)

## Testing

See [TESTING.md](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/acp/TESTING.md).
