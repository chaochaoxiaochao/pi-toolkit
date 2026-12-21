# Pi Claude Cage

**English** | [简体中文](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/claude-cage/README.zh-CN.md)

[![npm version](https://img.shields.io/npm/v/@maxiaochao/pi-claude-cage)](https://www.npmjs.com/package/@maxiaochao/pi-claude-cage)
[![Pi compatibility](https://img.shields.io/badge/Pi-%3E%3D1.6.0-blue)](https://pi.dev)
[![Standalone](https://img.shields.io/badge/pi--toolkit-optional%20companion-teal)](https://github.com/chaochaoxiaochao/pi-toolkit#optional-integrations)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/claude-cage/package.json)

Bridge Claude Code inside a **Linux Cage VM** into Pi over persistent stdio while executing all file edits, Bash commands, and 1-hour cache warming natively on the host. *(Experimental optional provider.)*

**Why:** Combines a Linux Cage VM with pinned [pi-claude-code](https://github.com/earendil-works/pi-claude-code/tree/0665b571fe36e4faa894a57c20c2c0be047f3e11) to deliver a host-equivalent Claude Code experience—credentials stay isolated inside the VM while every file, tool, and build runs natively on host Pi.

![Pi Claude Cage architecture: Linux Cage VM + pi-claude-code for host-equivalent Pi](docs/architecture.png)

## Install & Configure

**Requirements:** Host Pi **1.6.0+**, Node.js **22.19+**, `tar`; running Linux Cage VM (`cage` **0.2.1-wired.2+** with Workbench); Guest Node.js **22.19+**, npm, Git, and official `claude` CLI. Not bundled in `@maxiaochao/pi-toolkit`.

```bash
pi install npm:@maxiaochao/pi-claude-cage
pi update npm:@maxiaochao/pi-claude-cage
```

## Demo

![Status and host read tool over Claude Cage stdio bridge](docs/screenshot.png)

<details>
<summary>Watch interactive walkthrough (GIF)</summary>

![Claude Cage architecture, status, and host tool call](docs/demo.gif)

</details>

## Quick start

Set the three paths in `claude-cage.json` first. Then use `/reload`, `/claude-cage-setup` and `/claude-cage-status` in Pi.

[Usage & troubleshooting](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/claude-cage/docs/usage.md) · [Configuration](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/claude-cage/docs/configuration.md) · [Example JSON](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/examples/personal-setup/claude-cage.json)

## Docs & Testing

See [guest/SETUP.md](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/claude-cage/guest/SETUP.md), [guest/upstream.json](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/claude-cage/guest/upstream.json), and [TESTING.md](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/claude-cage/TESTING.md).
