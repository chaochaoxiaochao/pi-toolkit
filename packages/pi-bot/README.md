# Pi Bot

**English** | [简体中文](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/pi-bot/README.zh-CN.md)

[![npm version](https://img.shields.io/npm/v/@maxiaochao/pi-bot)](https://www.npmjs.com/package/@maxiaochao/pi-bot)
[![Pi compatibility](https://img.shields.io/badge/Pi-%3E%3D1.10.0-blue)](https://pi.dev)
[![Standalone](https://img.shields.io/badge/pi--toolkit-standalone-orange)](https://github.com/chaochaoxiaochao/pi-toolkit#optional-integrations)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/pi-bot/package.json)

Say one sentence, and one bot finds the project, starts a visible Pi partner in its own worktree, checks the result, and asks you only when you must decide.

**Why:** Running several projects means switching directories, starting Pi and watching each one. Pi Bot does those three steps. It cannot merge or push: you do that with one tap.

![One sentence becomes a fixed, checked and reviewed branch that waits for you to merge](docs/screenshot.png)

The bot's conversation and messages are in Chinese.

## Requirements

- Linux with a systemd user session, Node.js 22.13+, Git 2.31+, Pi 1.10+ and [Herdr](https://herdr.dev) 0.9.5+
- [Herdr Subagents](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/herdr-subagents/README.md) or the full toolkit in Pi. Partners use its `reviewer`, and a small task without a review is sent back.
- For schedules and for the shell of read-only partners: [bubblewrap](https://github.com/containers/bubblewrap), for example `sudo apt install bubblewrap`
- A signed-in model for the bot. The default is `openai-codex/gpt-6.3-astra` with medium thinking.

## Install & Update

```bash
pi install npm:@maxiaochao/pi-bot
```

Then run these inside Pi:

```text
/pi-bot install
/pi-bot status
```

`install` writes a systemd user service and starts it. To keep it running while you are logged out, run `loginctl enable-linger` once.

Update with `pi update npm:@maxiaochao/pi-bot`, then run `/pi-bot install` again to restart the service. Running partners keep working.

## Demo

<details>
<summary>Watch one sentence become a merge (GIF)</summary>

![Pi Bot walkthrough](docs/demo.gif)

</details>

## Quick start

Open the bot with `herdr session attach bot`. First tell it which projects it may work in: “manage ~/code/shop”, or “start a new project called notes”. It never searches your computer. Then say what you want, for example “the coupon total in shop is wrong, take a look”. When a card waits for you, `/pending` lists it and `/merge 1` merges task 1 into your local `main`. Pushing is always a separate question.

You do not have to write a check command. The first partner that changes a project uses the one it finds, or adds one with a verify skill, and you see it on the merge card.

**On your phone:** add the computer once in [Heeler for Android](https://github.com/chaochaoxiaochao/HeelerAndroid) over SSH. A version with Bot support offers **Install Bot** when Pi and Herdr are there and the bot is not, then shows the bot at the top of the Agent page. No port is opened on the computer.

[Usage, settings & troubleshooting](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/pi-bot/docs/usage.md) · [Phone protocol](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/pi-bot/docs/protocol.md) · [Measurements](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/pi-bot/docs/measurements.md)

## How it works

```mermaid
flowchart LR
    You["You: phone or terminal"] -->|"chat"| Bot["Bot conversation: judges"]
    You -->|"merge, choose, stop"| Service["Bot service: records and runs"]
    Bot -->|"dispatch, answer, judge"| Service
    Service -->|"start, relay"| Partner["Partners: Pi in worktrees"]
    Partner -->|"report, ask"| Service
```

- **The bot service** is a plain program and the only writer of the ledger. It starts partners, reruns your check command, looks up the review, queues merges and runs schedules. It never calls a model.
- **The bot** is a Pi session that judges. A large task gets its own forked conversation, so tasks do not mix.
- **Partners** are full Pi sessions with your extensions and the project's `AGENTS.md`, at most three at a time.

Holding back pushes and recursive deletes stops mistakes. It is not a security sandbox.

## Testing

See [TESTING.md](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/pi-bot/TESTING.md).
