# Herdr Subagents

**English** | [简体中文](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/herdr-subagents/README.zh-CN.md)

[![npm version](https://img.shields.io/npm/v/@maxiaochao/pi-herdr-subagents)](https://www.npmjs.com/package/@maxiaochao/pi-herdr-subagents)
[![Pi compatibility](https://img.shields.io/badge/Pi-%3E%3D1.3.0-blue)](https://pi.dev)
[![Bundled](https://img.shields.io/badge/pi--toolkit-included-purple)](https://github.com/chaochaoxiaochao/pi-toolkit#standalone-packages)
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

## Quick start

Inside Herdr, run `/herdr-subagents agents`. Ask for two independent read-only reviews of a diff.

[Usage & troubleshooting](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/herdr-subagents/docs/usage.md) · [Configuration](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/herdr-subagents/docs/configuration.md) · [Example JSON](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/examples/personal-setup/herdr-subagents.json) · [Example tool arguments: review.json](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/herdr-subagents/docs/examples/review.json)

## Testing & Architecture

Herdr and Goal share the bundled Core report protocol. An idle child is not a result: only the current attempt's validated report counts.

See [TESTING.md](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/herdr-subagents/TESTING.md) and [ARCHITECTURE.md](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/herdr-subagents/ARCHITECTURE.md).
