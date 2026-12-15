# Pi Background Tasks

**English** | [简体中文](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/background-tasks/README.zh-CN.md)

[![npm version](https://img.shields.io/npm/v/@maxiaochao/pi-background-tasks)](https://www.npmjs.com/package/@maxiaochao/pi-background-tasks)
[![Pi compatibility](https://img.shields.io/badge/Pi-%3E%3D1.3.0-blue)](https://pi.dev)
[![Bundled](https://img.shields.io/badge/pi--toolkit-included-purple)](https://github.com/chaochaoxiaochao/pi-toolkit#bundled-packages-enabled-by-default)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/background-tasks/package.json)

Run non-blocking local shells inside Pi with a clickable footer counter, `Alt+J` inspector, live output tail, process-tree cleanup, and idle prompt-cache warming.

**Why:** Match Claude Code CLI's background shell experience end to end—from footer TUI inspection (count, list, details, one-key stop) to execution semantics (native Bash output parity, bounded logs, and clean process-tree teardown).

![Real Pi shell details with aligned Status, Runtime, and Command](docs/screenshot.png)

## Install & Update

Requires **Pi 1.3.0+**. Already **bundled and enabled** in `@maxiaochao/pi-toolkit`—install one or the other, not both:

```bash
# Standalone
pi install npm:@maxiaochao/pi-background-tasks
pi update npm:@maxiaochao/pi-background-tasks
```

## Demo

![Real Pi background shell list](docs/shell-list.png)

<details>
<summary>Watch interactive walkthrough (GIF)</summary>

![Footer counter, list, live details, cancellation, and history](docs/demo.gif)

</details>

## Agent Tool (`background_task`)

Exposed as `model-only` (not callable through Codemode). Max **2** concurrent running tasks; default timeout **1800s** (range `1`–`7200`, no unlimited).

```text
background_task({ action: "start", command: "npm test", description: "Run test suite", timeout: 600 })
background_task({ action: "output", id: "<task-id>" })
background_task({ action: "list" })
background_task({ action: "cancel", id: "<task-id>" })
```

## User Controls & Status

Click **`1 shell` / `N shells`** on the bottom footer status row or press **`Alt+J`**:

- **1 active shell:** opens **Shell details** directly. **Multiple:** opens **Background** list (`↑`/`↓`, `Enter`, or click; shows active + latest 20 finished).
- **Keys:** `←` back to list, `Esc` close, `x` cancel selected running shell. Opening a panel hides the footer cleanly and restores it on close.
- Runs locally via Pi's `createLocalBashOperations()`—no `/bg` command and no terminal multiplexer required.

## Completion, Cache Warming & Limits

- **Safe-boundary delivery:** Completions wake the agent only when finished, sending **status and private log path only** (never auto-injecting raw stdout/stderr). Reading `output` on a finished task consumes its pending reminder.
- **Idle cache warming:** While waiting on running tasks, Toolkit Core sends hidden refreshes at 90% of cache TTL (`toolkit-cache-refresh`, zero conversation history); stops automatically on miss or new user turn. See [cache-renewal.md](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/docs/cache-renewal.md).
- **Limits & cleanup:** `output` returns the last **100 lines / 8 KiB**; disk logs cap at **32 MiB/task** and **256 MiB/session** (`0700`/`0600` temp files). Exit, `/new`, `/resume`, `/fork`, and `/reload` kill process groups and delete temp logs.

## Testing

See [TESTING.md](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/background-tasks/TESTING.md).
