# pi-toolkit

[English](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/README.md) | **简体中文**

[![npm version](https://img.shields.io/npm/v/@maxiaochao/pi-toolkit)](https://www.npmjs.com/package/@maxiaochao/pi-toolkit)
[![Pi compatibility](https://img.shields.io/badge/Pi-%3E%3D1.3.0-blue)](https://pi.dev)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/package.json)

[pi.dev 商店页](https://pi.dev/packages/@maxiaochao/pi-toolkit) · [npm](https://www.npmjs.com/package/@maxiaochao/pi-toolkit) · [更新日志](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/CHANGELOG.md)

开箱即用的 [Pi](https://pi.dev) 编码 Agent 发行版：一次安装默认启用 6 个核心子包、`/btw` 侧聊、OpenAI 12h 缓存、按模型家族补充指南、Night Owl 主题、消息边框、全局 `AGENTS.md` 与 9 个常用技能。

Pi 默认设计极简；`pi-toolkit` 把可见多 Agent 分屏、Claude Code 风格后台 Shell、Codex `apply_patch`、缓存诊断、实时 Git Worktree 与日常技能打包为一个统一测试的发行版。

![pi-toolkit 全家桶总览](docs/screenshot.png)

<details>
<summary>查看 5 章节总览演示（GIF）</summary>

![pi-toolkit 5 章节总览演示](docs/demo.gif)

</details>

## 安装

要求 **Pi 1.3.0+**。

```bash
pi install npm:@maxiaochao/pi-toolkit
pi update npm:@maxiaochao/pi-toolkit   # 更新后重启 Pi
```

> **完整工具包与已内嵌子包二选一：** 下方 6 个默认子包已直接内嵌在 `@maxiaochao/pi-toolkit` 中，请勿再单独安装以免重复注册。3 个可选扩展**未内嵌**，可自由与完整工具包同时安装。

### 首次安装自动完成什么

`postinstall` 会自动初始化以下本机配置（不会覆盖你已选择的主题）：

| 目标路径 | 自动初始化内容 |
|---|---|
| `~/.pi/agent/AGENTS.md` | 同步内置全局行为准则（`global/AGENTS.md`，更新时强制覆盖同步） |
| `~/.pi/agent/providers/*.md` | 同步按模型家族划分的补充指南（`openai.md`、`anthropic.md`、`google.md`），按单次请求注入（更新时强制覆盖同步） |
| `~/.pi/agent/settings.json` | 仅在尚未设置主题时写入 `"theme": "nightowl"` |
| `~/.local/bin/pi-worktree` | 安装 `pi-worktree` CLI 及 bash 自动补全 |
| `~/.gemini/config/rules.json` | 若存在 `~/.gemini/config`，自动将 `~/.pi/agent/AGENTS.md` 与 `~/.pi/agent/providers/google.md` 登记为 AGY 全局规则 |

## 快速上手

安装后无需额外配置，即可直接使用以下高频入口：

```text
/btw 这个函数在什么条件下返回 null？       # 复用主会话 Prompt Cache 的只读侧聊
/worktree start feat-login                 # 保留上下文切换 worktree，仅用原模型自动续跑
/cache_export --open                       # 导出并打开离线 HTML 缓存命中率看板
/schedule add 5m 检查 CI 构建状态           # 会话级定时跟进（退出自动清理）
/herdr-subagents active                    # 查看并发子 Agent 分屏（子 pane 按 Alt+P 返回父会话）
```

- **后台 Shell：** 点击最底栏 `1 shell` 计数或按 `Alt+J` 打开面板查看实时输出与日志（按 `x` 终止任务）。
- **Codex 编辑路由：** 切换到 Codex 模型（`gpt-5.6-*`）时，左下角状态自动由 `editor: edit` 切为 `editor: apply_patch`。

## 默认启用的 6 个子包

每个子包也均独立发布，点击对应包名查看完整文档、架构图与测试说明：

| 子包 | 核心能力 | 主要入口 |
|---|---|---|
| [`@maxiaochao/pi-herdr-subagents`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/herdr-subagents/README.zh-CN.md) | 在可点击的 Herdr 终端分屏运行串行/并行 Pi 子 Agent，支持 Persona 与 Fleet 导航 | `herdr_subagents`、`/herdr-subagents` |
| [`@maxiaochao/pi-background-tasks`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/background-tasks/README.zh-CN.md) | 对齐 Claude Code CLI 的非阻塞后台 Shell：实时尾随、进程树清理与等待期缓存保活 | `background_task`、`Alt+J` |
| [`@maxiaochao/pi-codex-edit`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/codex-edit/README.zh-CN.md) | 按模型自动切换 `apply_patch` 与内存预检（非 Codex 模型保持原生 `edit`） | 按模型自动路由 |
| [`@maxiaochao/pi-cache-export`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/cache-export/README.zh-CN.md) | 导出单文件离线 Tau 风格 HTML 缓存诊断看板，支持 AGY 整轮累计用量 | `/cache_export [--open]` |
| [`@maxiaochao/pi-worktree`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/worktree/README.zh-CN.md) | `pi-worktree` CLI、bash 补全、Agent 工具与会话内实时切换分支 | `/worktree start`、`pi-worktree` |
| [`@maxiaochao/pi-scheduler`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/scheduler/README.zh-CN.md) | 会话级周期提醒，仅在安全回合边界通过 `followUp` 投递 | `/schedule`、`schedule` |
| [`@maxiaochao/pi-goal`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/goal/README.zh-CN.md) | 检查脚本和独立评判都通过才算完成。可选分类模型或必须提交判决的只读评审 Agent。暂停后可保留 Git 基准继续。 | `/goal`、`goal_block` |

## 可选扩展（未内嵌，可与主包共存）

| 子包 | 核心能力 | 安装命令 |
|---|---|---|
| [`@maxiaochao/pi-acp`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/acp/README.zh-CN.md) | 通过 ACP 在 Pi 内运行 `agy`，支持原生续跑与分叉、插话、工具卡片、问答自填与 `/compact`（Pi 1.10+；启用 `--dangerously-skip-permissions`，仅限受信任工作区） | `pi install npm:@maxiaochao/pi-acp` |
| [`@maxiaochao/pi-claude-cage`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/claude-cage/README.zh-CN.md) | 基于 Linux Cage 虚拟机 + `pi-claude-code` 实现与宿主机一致的 Claude Code 体验——凭据在 VM，工具在宿主机（Pi 1.6+） | `pi install npm:@maxiaochao/pi-claude-cage` |
| [`@maxiaochao/pi-openai-account-pool`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/openai-account-pool/README.zh-CN.md) | 在 `openai-codex` 后接入多个 ChatGPT Plus/Pro 账号，配额耗尽/授权失效时自动切号 | `pi install npm:@maxiaochao/pi-openai-account-pool` |

## 基础配置

默认零配置即可运行，按需调整以下常见项：

- **按需开关单个内置资源：** 运行 `pi config` 即可单独启用或禁用任意内嵌扩展、技能或主题，无需卸载主包。
- **开启 OpenAI 12h Prompt Cache（主包内置）：** 启动时设置 `PI_CACHE_RETENTION=long`，自动将 `openai`（`openai-responses`）GPT-6 请求的缓存 TTL 从 `30m` 升至 `12h`（不影响 `openai-codex` 与其他模型；同时为 `pi-claude-cage` 自适应思考模型开启 1h 缓存保活）：
  ```bash
  PI_CACHE_RETENTION=long pi
  ```
- **Codex Edit 模型匹配规则**（`~/.pi/agent/codex-edit.json`，修改后执行 `/reload`）：
  ```json
  {
    "enabled": true,
    "models": ["gpt-5.6-*"]
  }
  ```
- **Herdr Subagents 并发与 Persona**（全局 `~/.pi/agent/herdr-subagents.json` 或项目 `.pi/herdr-subagents.json`，自定义 Persona Markdown 放在 `herdr-subagents/agents/<name>.md`）：
  ```json
  {
    "defaultConcurrency": 2,
    "maxConcurrency": 4,
    "personas": {
      "worker": { "extensions": ["@maxiaochao/pi-codex-edit:codex-edit"] }
    }
  }
  ```
- **主包独有内置项：** `/btw` 只读侧聊（`read`/`grep`/`find`/`ls`，外部 ACP Agent 禁用）、按模型家族请求期指令（`extensions/provider-instructions`，与 `/btw` 及 Herdr 子 Agent 共享）、Night Owl 主题（`themes/nightowl.json`）、用户消息边框与全局 `AGENTS.md`。
- **可选扩展配置入口：** `pi-claude-cage` 使用 `~/.pi/agent/claude-cage.json`（见[配置文档](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/claude-cage/README.zh-CN.md)）；`pi-openai-account-pool` 通过 `/codex_pool` 管理账号池（见[使用文档](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/openai-account-pool/README.zh-CN.md)）；`pi-acp` 可选 `~/.pi/agent/acp.json`（见[配置文档](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/packages/acp/README.zh-CN.md)）。

## 内置技能（9 个）

| 技能 | 用途 |
|---|---|
| [`anti-slop-comments`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/skills/anti-slop-comments/SKILL.md) | 执行 [`antislop-code`](https://github.com/miqdadbadjuber/anti-slop/blob/main/skills/antislop-code/SKILL.md) 注释规范 |
| [`architecture-audit`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/skills/architecture-audit/SKILL.md) | 按功能只读排查耦合、SSOT 违反与可维护性债务 |
| [`code-review`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/skills/code-review/SKILL.md) | 按正确性 / 规范 / 需求三维度审查 diff |
| [`instruction-audit`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/skills/instruction-audit/SKILL.md) | 审计 Agent 指令中的过时事实与矛盾规则 |
| [`prune-redundant-logic`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/skills/prune-redundant-logic/SKILL.md) | 合并重复逻辑，删除无用代码，用不变式消除冗余防御 |
| [`web-browser`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/skills/web-browser/SKILL.md) | 通过 CDP 启动并自动化隔离 Chrome/Chromium 会话 |
| [`android-ui`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/skills/android-ui/SKILL.md) | 通过 adb 以文字读取 Android 屏幕并给出点击坐标，必要时回退截图 |
| [`herdr`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/skills/herdr/SKILL.md) | 控制 Herdr 工作区、标签页、分屏与 Agent |
| [`tapd`](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/skills/tapd/SKILL.md) | 查询与操作 TAPD 需求、缺陷与附件 |

## 开发与许可

工作区规范、测试套件、媒体录制与发版流程见 [AGENTS.md](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/AGENTS.md)。基于 [MIT License](https://github.com/chaochaoxiaochao/pi-toolkit/blob/main/LICENSE) 开源。
