# Pi Worktree

[English](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/worktree/README.md) | **简体中文**

[![npm version](https://img.shields.io/npm/v/@maxiaochao/pi-worktree)](https://www.npmjs.com/package/@maxiaochao/pi-worktree)
[![Pi compatibility](https://img.shields.io/badge/Pi-%3E%3D1.3.0-blue)](https://pi.dev)
[![Bundled](https://img.shields.io/badge/pi--toolkit-included-purple)](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/README.zh-CN.md)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/worktree/package.json)

提供 `pi-worktree` CLI、bash 补全、`/worktree` 扩展与技能，可一键新建隔离 Git worktree 并将当前 Pi 会话连同完整上下文无缝切过去。

**为什么做：** 并行开发时手动建 worktree、重启 Pi、重喂上下文非常割裂；直接从当前会话派生并切换，让分支隔离与对话连续兼得。

![/worktree start 实时切换分支并保留完整上下文](docs/screenshot.png)

## 安装与更新

已**默认内嵌**在 `@maxiaochao/pi-toolkit` 中，请二选一安装（`postinstall` 自动安装 `~/.local/bin/pi-worktree` 与 bash 补全）：

```bash
pi install npm:@maxiaochao/pi-worktree
pi update npm:@maxiaochao/pi-worktree
```

## 演示与会话内切换

<details>
<summary>查看 /worktree start 实时切换动图（GIF）</summary>

![Pi Worktree 会话实时切换演示](docs/demo.gif)

</details>

- **用户命令：** `/worktree start <name> [--base <ref>]` 将当前持久化会话派生到 `<repo>/.worktrees/<name>` 并立即切换，原会话文件保持不变。
- **Agent 工具（`enter_worktree`）：** 复用 `pi-worktree create --json`，在当前回合结束后自动切换；已在目标 worktree 中时（`already-active`）直接继续不中断。详见 [`skills/pi-worktree/SKILL.md`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/worktree/skills/pi-worktree/SKILL.md)。
- **Antigravity（Pi ACP）：** 响应 Pi ACP 的 `worktree:acp-request`，交出同一个 `enter_worktree`，让 AGY 像其他模型一样切换 Pi 会话。创建、复用和切换走同一段代码。
- **模型恢复：** 如果 Pi 切换了服务商或模型，Worktree 会刷新一次原服务商并尝试恢复原模型。失败时会话停在新 worktree，不自动发起下一轮。请用 `/model` 选择模型后继续。

## CLI 命令

```bash
pi-worktree create [--base <ref>] [--json] <name>
pi-worktree list
pi-worktree info <name>
pi-worktree out
pi-worktree remove [--force|-f] <name> [<name> ...]
pi-worktree prune
```

- `create` 在主仓库或任意子 worktree 中均幂等，统一创建在 `<main>/.worktrees/<name>` 下，避免嵌套。
- `remove` 对脏目录或未合入 `main` 的分支逐一确认；`--force` 跳过确认但仍严格保护主目录、当前目录与锁定 worktree。

## 测试

详见 [TESTING.md](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/worktree/TESTING.md)。
