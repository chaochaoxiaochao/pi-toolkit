# Pi Bot

**English** | [简体中文](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/pi-bot/README.zh-CN.md)

[![npm version](https://img.shields.io/npm/v/@maxiaochao/pi-bot)](https://www.npmjs.com/package/@maxiaochao/pi-bot)
[![Pi compatibility](https://img.shields.io/badge/Pi-%3E%3D1.11.0-blue)](https://pi.dev)
[![Standalone](https://img.shields.io/badge/pi--toolkit-standalone-orange)](https://github.com/chaochaoxiaochao/pi-toolkit#optional-integrations)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/pi-bot/package.json)

Say one sentence on your phone, and one bot gets it done: it starts a visible Pi partner, checks the result, and asks you only when you must decide.

**Why:** Running several projects means switching directories, starting Pi and watching each one. Pi Bot does those three steps, also for small things that belong to no project. It cannot merge or push: you do that with one tap.

![A partner fixes a bug in its own worktree and reports; the branch then waits for you to merge](docs/screenshot.png)

The bot's conversation and messages are in Chinese.

## Requirements

- Linux with a systemd user session, Node.js 22.19+, Git 2.31+, Pi 1.11+ and [Herdr](https://herdr.dev) 0.9.5+
- [Heeler for Android (Bot UI)](https://github.com/chaochaoxiaochao/HeelerAndroid#bot) as the phone client for Pi Bot
- Optional: [Herdr Subagents](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/herdr-subagents/README.md) or the full toolkit in Pi, for tasks you want reviewed
- For schedules and for the shell of read-only partners: [bubblewrap](https://github.com/containers/bubblewrap), for example `sudo apt install bubblewrap`
- A model you are signed in to in Pi. The default is `openai-codex/gpt-6.3-astra` with medium thinking. Providers and account pools from your extensions work too.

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

**From 0.2.0 or earlier:** update the app as well; the two only work together, and each offers the update when the other is newer. Your persona files, projects and schedules stay. Tasks and the conversation start empty; the old files are kept in `~/.pi/agent/pi-bot/backup-0.2/`.

## Demo

<details>
<summary>Watch a partner work and its branch merge (GIF)</summary>

![Pi Bot walkthrough](docs/demo.gif)

</details>

## Quick start

Pi Bot's mobile UI lives in **[Heeler for Android (Bot)](https://github.com/chaochaoxiaochao/HeelerAndroid#bot)**. Add your computer once in Heeler over SSH; no port is opened on the computer. When Pi and Herdr are present and the bot is not, the app offers one-tap **Install Bot**, then pins the bot at the top of the Agent page.

- “Make a pelican riding a bicycle in HTML” is done right away. Tap the file to open it in Heeler's isolated in-app preview.
- “Manage ~/code/shop” puts a project on the bot's list. It never searches your computer. Then say “the coupon total in shop is wrong, take a look”.
- Say several unrelated things in one sentence. Each becomes a task with an agent of its own. The line below your words shows where they went; tap **改** to move them.
- An agent asks you directly on a card, with the reason and what each choice leads to. Merging into your local `main` and pushing need one tap each; typing “merge it” does nothing.
- “Make the background darker” goes on with the same task, also after it was finished. “Stop” without a name stops nothing and asks which one.
- “From now on, keep it short” is remembered for everything; “from now on, round buttons in Heeler” only for that project.

[Usage, settings & troubleshooting](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/pi-bot/docs/usage.md) · [Phone protocol](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/pi-bot/docs/protocol.md) · [Measurements](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/pi-bot/docs/measurements.md) · [Emulator log](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/pi-bot/docs/emulator-log.md)

## How it works

```mermaid
flowchart LR
    You["You: phone"] -->|"chat"| Bot["Bot: judges"]
    You -->|"merge, choose, stop"| Ledger["Service: records and runs"]
    subgraph One process
        Bot -->|"dispatch, pass on, judge"| Ledger
    end
    Ledger -->|"start, relay"| Partner["One agent per task: Pi in Herdr"]
    Partner -->|"report"| Ledger
    Partner -.->|"ask"| You
```

- **The service** is the only writer of the ledger. It starts partners, reruns your check command, queues merges and runs schedules. One table says how a task moves from state to state; the phone shows what the service says.
- **The bot** runs inside the service on [pi-durable](https://github.com/earendil-works/pi/tree/main/packages/durable). It stores every step first, so a crash in the middle of an answer loses and repeats nothing. It handles one message at a time, yours first, so two things never meet in one answer.
- **Partners** are the agents: one per task, a full Pi session with your extensions and the project's `AGENTS.md`, at most three at work. A project is a Herdr workspace, a task is a tab in it. Your words reach a partner without the bot in between, and its questions reach you the same way. You can watch and type along with `herdr session attach bot` or from the phone. AGY models work through [Pi ACP](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/acp/README.md) 0.2.0+.

Pushes, recursive deletes and every `gh` command that is not known to only read, such as a merge through `gh api`, wait for your tap. This stops mistakes. It is not a security sandbox: what a script written by a partner does is not seen.

## Testing

See [TESTING.md](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/pi-bot/TESTING.md).
