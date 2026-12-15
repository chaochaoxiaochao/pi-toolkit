# Pi Claude Cage

**English** | [简体中文](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/claude-cage/README.zh-CN.md)

[![npm version](https://img.shields.io/npm/v/@maxiaochao/pi-claude-cage)](https://www.npmjs.com/package/@maxiaochao/pi-claude-cage)
[![Pi compatibility](https://img.shields.io/badge/Pi-%3E%3D1.6.0-blue)](https://pi.dev)
[![Standalone](https://img.shields.io/badge/pi--toolkit-optional%20companion-teal)](https://github.com/chaochaoxiaochao/pi-toolkit#optional-companion-packages)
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

Create `~/.pi/agent/claude-cage.json` (absolute paths; `executable`/`config` on host, `servicePath` in guest):

```json
{
  "executable": "/home/alex/.local/opt/claude-cage-wired/0.2.1-wired.2/cage",
  "config": "/home/alex/.claude-cage-wired/config.json",
  "servicePath": "/home/guest/.local/share/pi-claude-cage/service.mjs"
}
```

Then inside Pi (sign in via Cage Workbench, not `/login`):

```text
/reload
/claude-cage-setup
/claude-cage-status
/model
```

## Demo

![Status and host read tool over Claude Cage stdio bridge](docs/screenshot.png)

<details>
<summary>Watch interactive walkthrough (GIF)</summary>

![Claude Cage architecture, status, and host tool call](docs/demo.gif)

</details>

## Key Behavior

- **Persistent stdio, zero LAN ports:** Each Pi runtime lazily owns one `cage run --claude-account auto` child (≤ 256 MiB framed NDJSON). Sends full transcript once, then incremental appends.
- **1-hour prompt-cache warming:** Start with `PI_CACHE_RETENTION=long pi` to enable verified `long: 3600` cache retention on adaptive-thinking models. User turns immediately preempt active warming without replay.
- **Strict isolation & fail-closed updates:** Credentials never leave the VM (`CLAUDE_CONFIG_DIR` / `ANTHROPIC_BASE_URL` stay guest-local). After package updates, run `/reload` and `/claude-cage-setup`; protocol or revision drift fails closed.
- **Failure handling:** Provider/billing/5-hour-limit errors keep the connection usable without replay; protocol corruption or process loss closes the connection cleanly (run `/reload` to reconnect).

## Docs & Testing

See [guest/SETUP.md](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/claude-cage/guest/SETUP.md), [guest/upstream.json](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/claude-cage/guest/upstream.json), and [TESTING.md](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/claude-cage/TESTING.md).
