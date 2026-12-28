# Pi Background Tasks

**English** | [简体中文](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/background-tasks/README.zh-CN.md)

[![npm version](https://img.shields.io/npm/v/@maxiaochao/pi-background-tasks)](https://www.npmjs.com/package/@maxiaochao/pi-background-tasks)
[![Pi compatibility](https://img.shields.io/badge/Pi-%3E%3D1.3.0-blue)](https://pi.dev)
[![Bundled](https://img.shields.io/badge/pi--toolkit-included-purple)](https://github.com/chaochaoxiaochao/pi-toolkit#standalone-packages)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/background-tasks/package.json)

Run non-blocking local shells inside Pi with unified `bash` (`run_in_background` + seamless 120s/`Alt+G`/steer promotion), a clickable footer counter, `Alt+J` inspector, live output tail, process-tree cleanup, and idle prompt-cache warming.

**Why:** Match Claude Code CLI's background shell experience end to end—from single-entry `bash` execution and lossless foreground-to-background handoff to footer TUI inspection (count, list, details, one-key stop), bounded logs, and clean process-tree teardown.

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

## Quick start

Ask Pi: “Run `npm test` in the background and tell me the exit code when it finishes.” Press `Alt+G` to move a running foreground `bash` command to the background, or `Alt+J` to inspect active and completed shells.

Configure optional settings in `~/.pi/agent/background-tasks.json`, then run `/reload` (or restart Pi):

- **Raise the 2-hour timeout cap:** set `{"maxTimeout": 14400}` (4 hours; tasks still default to 30 minutes).
- **Remap or disable shortcuts:** set `{"shortcuts": {"togglePanel": "alt+b", "moveToBackground": "alt+m"}}`, or use `null` / `[]` to disable a shortcut (the footer counter remains clickable).

[Usage & troubleshooting](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/background-tasks/docs/usage.md)

## Testing

See [TESTING.md](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/background-tasks/TESTING.md).
