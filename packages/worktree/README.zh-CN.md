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

## 快速开始

在 Git 仓库的持久化 Pi 会话中输入 `/worktree start docs-demo`。

[用法与排错](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/worktree/docs/usage.zh-CN.md)

## 测试

详见 [TESTING.md](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/worktree/TESTING.md)。
