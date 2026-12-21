# Pi Worktree

**English** | [简体中文](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/worktree/README.zh-CN.md)

[![npm version](https://img.shields.io/npm/v/@maxiaochao/pi-worktree)](https://www.npmjs.com/package/@maxiaochao/pi-worktree)
[![Pi compatibility](https://img.shields.io/badge/Pi-%3E%3D1.3.0-blue)](https://pi.dev)
[![Bundled](https://img.shields.io/badge/pi--toolkit-included-purple)](https://github.com/chaochaoxiaochao/pi-toolkit#standalone-packages)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/worktree/package.json)

Git worktree CLI (`pi-worktree`), bash completion, `/worktree` extension, and agent skill—fork and switch your live Pi session into an isolated branch without losing context.

**Why:** Creating a worktree manually, restarting Pi, and re-explaining context breaks flow. Live session switching gives branch isolation with zero context loss.

![Live /worktree start session switch preserving full conversation history](docs/screenshot.png)

## Install & Update

Already **bundled and enabled** in `@maxiaochao/pi-toolkit`—install one or the other, not both (`postinstall` installs `~/.local/bin/pi-worktree` and bash completion):

```bash
pi install npm:@maxiaochao/pi-worktree
pi update npm:@maxiaochao/pi-worktree
```

## Demo & In-Session Switching

<details>
<summary>Watch /worktree start live session switch (GIF)</summary>

![Pi Worktree live session switch demo](docs/demo.gif)

</details>

## Quick start

In a persistent Pi session inside a Git repository, enter `/worktree start docs-demo`.

[Usage & troubleshooting](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/worktree/docs/usage.md)

## Testing

See [TESTING.md](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/worktree/TESTING.md).
