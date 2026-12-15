# pi-toolkit

[English](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/README.md) | **简体中文**

[![npm version](https://img.shields.io/npm/v/@maxiaochao/pi-toolkit)](https://www.npmjs.com/package/@maxiaochao/pi-toolkit)
[![Pi compatibility](https://img.shields.io/badge/Pi-%3E%3D1.3.0-blue)](https://pi.dev)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/package.json)

开箱即用的 [Pi](https://pi.dev) 工具套件：一次安装启用 6 个核心子包、`/btw` 侧聊、OpenAI 12h 缓存、Night Owl 主题、全局 `AGENTS.md` 与 7 个技能。

![pi-toolkit 总览](docs/screenshot.png)

<details>
<summary>查看演示动图（GIF）</summary>

![pi-toolkit 演示](docs/demo.gif)

</details>

## 安装

要求 **Pi 1.3.0+**。

```bash
pi install npm:@maxiaochao/pi-toolkit
pi update npm:@maxiaochao/pi-toolkit
```

> 完整工具包与下方已内嵌子包二选一，避免重复注册；可选扩展未内嵌，可自由共存。

## 默认子包

默认启用，也可单独安装：

| 子包 | 简介 |
|---|---|
| [`@maxiaochao/pi-herdr-subagents`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/herdr-subagents/README.zh-CN.md) | 可点击 Herdr 分屏中的串行/并行 Pi 子 Agent |
| [`@maxiaochao/pi-background-tasks`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/background-tasks/README.zh-CN.md) | 对齐 Claude Code CLI 的后台 Shell（`Alt+J`、底栏计数、缓存保活） |
| [`@maxiaochao/pi-codex-edit`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/codex-edit/README.zh-CN.md) | Codex 模型自动切换 `apply_patch` |
| [`@maxiaochao/pi-cache-export`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/cache-export/README.zh-CN.md) | `/cache_export` 单文件离线 HTML 缓存看板 |
| [`@maxiaochao/pi-worktree`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/worktree/README.zh-CN.md) | `pi-worktree` CLI 与 `/worktree start` 实时分支切换 |
| [`@maxiaochao/pi-scheduler`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/scheduler/README.zh-CN.md) | 会话级周期提醒 `/schedule` |

## 可选扩展

未内嵌，按需单独安装：

| 子包 | 简介 | 安装 |
|---|---|---|
| [`@maxiaochao/pi-acp`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/acp/README.zh-CN.md) | 通过 ACP 在 Pi 内运行 `agy`（Pi 1.10+；启用 `--dangerously-skip-permissions`） | `pi install npm:@maxiaochao/pi-acp` |
| [`@maxiaochao/pi-claude-cage`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/claude-cage/README.zh-CN.md) | 基于 Cage 虚拟机 + `pi-claude-code` 实现宿主机一致体验（Pi 1.6+） | `pi install npm:@maxiaochao/pi-claude-cage` |
| [`@maxiaochao/pi-openai-account-pool`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/openai-account-pool/README.zh-CN.md) | `openai-codex` 多账号池与配额自动切换 | `pi install npm:@maxiaochao/pi-openai-account-pool` |

## 其他内置

- **主包能力**：`/btw` 只读侧聊、OpenAI 12h 缓存（`PI_CACHE_RETENTION=long`）、Night Owl 主题、消息边框、全局 `AGENTS.md`。
- **内置技能**：[`anti-slop-comments`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/skills/anti-slop-comments/SKILL.md)、[`code-review`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/skills/code-review/SKILL.md)、[`instruction-audit`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/skills/instruction-audit/SKILL.md)、[`prune-redundant-logic`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/skills/prune-redundant-logic/SKILL.md)、[`web-browser`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/skills/web-browser/SKILL.md)、[`herdr`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/skills/herdr/SKILL.md)、[`tapd`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/skills/tapd/SKILL.md)。
- **开发与发布**：见 [AGENTS.md](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/AGENTS.md)。
