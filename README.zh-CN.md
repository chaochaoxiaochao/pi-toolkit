# pi-toolkit

[English](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/README.md) | **简体中文**

[![npm version](https://img.shields.io/npm/v/@maxiaochao/pi-toolkit)](https://www.npmjs.com/package/@maxiaochao/pi-toolkit)
[![Pi compatibility](https://img.shields.io/badge/Pi-%3E%3D1.3.0-blue)](https://pi.dev)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/package.json)

开箱即用的 [Pi](https://pi.dev) 个人工作流全家桶：一次安装默认启用 6 个核心子包、`/btw` 侧聊、OpenAI 12h 缓存、Night Owl 主题、全局 `AGENTS.md` 与 7 个常用技能。

**为什么做：** Pi 默认极简；`pi-toolkit` 把可见多 Agent 分屏、Claude Code 风格后台 Shell、Codex `apply_patch`、缓存诊断、实时 Git Worktree 与日常技能整合为一套统一测试的发行版，免去逐个拼装与版本对齐。

![pi-toolkit 全家桶总览：6 个默认子包、主包独有能力与 3 个可选扩展](docs/screenshot.png)

<details>
<summary>查看 5 章节全功能总览动图（GIF）</summary>

![pi-toolkit 5 章节总览动图](docs/demo.gif)

</details>

## 安装与更新

要求 **Pi 1.3.0+**。

```bash
pi install npm:@maxiaochao/pi-toolkit
pi update npm:@maxiaochao/pi-toolkit   # 更新后重启 Pi
```

> **完整工具包与已内嵌子包二选一：** 下方 6 个默认子包已直接内嵌在 `@maxiaochao/pi-toolkit` 中，请勿再单独安装以免重复注册。3 个可选扩展**未内嵌**，可自由与完整工具包同时安装。可通过 `pi config` 按需开关单个内置资源。

## 默认启用的 6 个子包

每个子包也可在 npm 与 `pi.dev/packages` 单独安装。

| 子包 | 做什么 | 为什么做 |
|---|---|---|
| [`@maxiaochao/pi-herdr-subagents`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/herdr-subagents/README.zh-CN.md) | 在可点击的 Herdr 终端分屏运行串行/并行 Pi 子 Agent，支持 Persona 与 Fleet | 解决无头子 Agent 黑盒问题，让子任务全程可见、可随时接管 |
| [`@maxiaochao/pi-background-tasks`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/background-tasks/README.zh-CN.md) | 非阻塞后台 Shell：底部计数点击、`Alt+J` 面板、日志尾随与等待期缓存保活 | 对齐 Claude Code CLI 的后台 Shell 体验，从 TUI 到实际执行全面拉齐 |
| [`@maxiaochao/pi-codex-edit`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/codex-edit/README.zh-CN.md) | 按模型自动切换 `editor: apply_patch`（Codex）与原生 `edit`（其他模型） | 顺应 Codex 补丁训练习惯，提高编辑成功率且不影响非 Codex 模型 |
| [`@maxiaochao/pi-cache-export`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/cache-export/README.zh-CN.md) | `/cache_export` 导出单文件离线 HTML 缓存诊断看板 | 一条命令看清 Prompt Cache 命中率、掉命中原因与上下文分段 |
| [`@maxiaochao/pi-worktree`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/worktree/README.zh-CN.md) | `pi-worktree` CLI 与 `/worktree start` 实时会话切换 | 一键隔离分支并保留完整对话上下文，无需重启 Pi |
| [`@maxiaochao/pi-scheduler`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/scheduler/README.zh-CN.md) | 会话级周期提醒 `/schedule` 与顶部实时状态栏 | 在安全回合边界自动定时跟进 CI/部署，退出即清理 |

## 可选扩展（未内嵌，可与主包共存）

| 子包 | 做什么 & 为什么做 | 安装 |
|---|---|---|
| [`@maxiaochao/pi-acp`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/acp/README.zh-CN.md) | 参考 T3 Code ACP 适配器将 `agy` 作为完整 Agent 接入 Pi，保留原生工具卡片与 `ask_question`（Pi 1.10+） | `pi install npm:@maxiaochao/pi-acp` |
| [`@maxiaochao/pi-claude-cage`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/claude-cage/README.zh-CN.md) | 基于 Cage 虚拟机 + `pi-claude-code` 实现与宿主机一致的 Claude Code 体验——凭据在 VM，工具在宿主机（Pi 1.6+） | `pi install npm:@maxiaochao/pi-claude-cage` |
| [`@maxiaochao/pi-openai-account-pool`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/openai-account-pool/README.zh-CN.md) | 在 `openai-codex` 后接入多个 ChatGPT Plus/Pro OAuth 账号，配额耗尽/授权失效时自动切号 | `pi install npm:@maxiaochao/pi-openai-account-pool` |

> **安全提示（Pi ACP）：** 会以 `--dangerously-skip-permissions` 启动 `agy`，仅在受信任工作区使用。

## 主包独有能力

- **`/btw` 侧聊**：只读浮层（`read`/`grep`/`find`/`ls`），复用主会话上下文与 Prompt Cache 且不污染主历史；关闭时可选将结论汇总回主线程（外部 ACP Agent 禁用）。
- **OpenAI 12h Prompt Cache**：设置 `PI_CACHE_RETENTION=long` 自动将 GPT-6 OpenAI Responses 请求从 `30m` 升级至 `12h` TTL（不影响 `openai-codex` 与非 GPT-6 模型）。
- **Night Owl 主题、消息框与全局 `AGENTS.md`**：`postinstall` 自动同步 `~/.pi/agent/AGENTS.md`（若存在 `~/.gemini/config` 则登记至 AGY `rules.json`），未设主题时默认启用 `nightowl`，为输入消息添加边框，并安装 `pi-worktree`。

## 内置技能（7 个）

| 技能 | 用途 |
|---|---|
| [`anti-slop-comments`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/skills/anti-slop-comments/SKILL.md) | 执行 [`antislop-code`](https://github.com/miqdadbadjuber/anti-slop/blob/main/skills/antislop-code/SKILL.md) 注释规范 |
| [`code-review`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/skills/code-review/SKILL.md) | 按正确性 / 规范 / 需求三维度审查 diff |
| [`instruction-audit`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/skills/instruction-audit/SKILL.md) | 审计 Agent 指令中的过时事实与矛盾规则 |
| [`prune-redundant-logic`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/skills/prune-redundant-logic/SKILL.md) | 清理冗余防御、死分支与无意义兜底 |
| [`web-browser`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/skills/web-browser/SKILL.md) | 通过 CDP 启动并自动化隔离 Chrome/Chromium 会话 |
| [`herdr`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/skills/herdr/SKILL.md) | 控制 Herdr 工作区、标签页、分屏与 Agent |
| [`tapd`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/skills/tapd/SKILL.md) | 查询与操作 TAPD 需求、缺陷与附件 |

## 开发与发布

工作区规范、测试套件、媒体生成与发布流程见 [AGENTS.md](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/AGENTS.md)。
